// Appends to and reads from incident logs. This is the only code that writes
// incident_events; it assigns every server-owned field.
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import {
  actingUnitId,
  type IncidentEvent,
} from "@recovery-console/core/incident/events";
import {
  MAY_OPEN_INCIDENTS,
  mayAppend,
  PERMITTED_EVENT_TYPES,
  type AppendEventRequest,
  type IncidentSummary,
  type OpenIncidentRequest,
} from "@recovery-console/core/incident/schemas";
import type { Caller } from "./auth";
import type { PoolClient } from "pg";
import { transaction, type Database } from "./db";

export class ForbiddenError extends Error {}
export class NotFoundError extends Error {}
export class InvalidEventError extends Error {}

/** Device clocks drift; a report may claim to be at most this far ahead. */
const MAX_DEVICE_CLOCK_AHEAD_MS = 5000;

export type EventRow = {
  incident_id: string;
  sequence: number;
  event_id: string;
  organisation_id: string;
  type: IncidentEvent["type"];
  recorded_at: Date;
  actor: IncidentEvent["actor"];
  source: string;
  payload: IncidentEvent["payload"];
};

export const toEvent = (row: EventRow) =>
  ({
    type: row.type,
    eventId: row.event_id,
    incidentId: row.incident_id,
    organisationId: row.organisation_id,
    sequence: row.sequence,
    recordedAt: row.recorded_at.toISOString(),
    actor: row.actor,
    source: row.source,
    payload: row.payload,
  }) as IncidentEvent;

/** Slack for a recovery time entered to the minute, and for clock skew. */
const RECOVERY_TIME_TOLERANCE_MS = 60_000;

/** A reported recovery time falls between opening the incident and now. */
async function assertRecoveryTimeInRange(
  client: import("pg").PoolClient,
  incidentId: string,
  recoveredAt: string | null,
) {
  if (!recoveredAt) return;
  const { rows } = await client.query<{ opened_at: Date }>(
    "SELECT opened_at FROM incidents WHERE id = $1",
    [incidentId],
  );
  const recovered = Date.parse(recoveredAt);
  const opened = rows[0]?.opened_at.getTime() ?? 0;
  if (recovered < opened - RECOVERY_TIME_TOLERANCE_MS)
    throw new InvalidEventError(
      "The recovery time is before the incident was opened",
    );
  if (recovered > Date.now() + RECOVERY_TIME_TOLERANCE_MS)
    throw new InvalidEventError("The recovery time is in the future");
}

/** A unit, or a crew member for their unit, may only report or sight as that unit. */
function assertUnitActsAsItself(caller: Caller, request: AppendEventRequest) {
  const unitId = actingUnitId(caller.actor);
  if (!unitId) return;
  const payload = request.payload as {
    unitId?: string;
    reporter?: { kind: string; unitId?: string };
  };
  if (request.type === "unit.device_report" && payload.unitId !== unitId)
    throw new ForbiddenError("A unit may only report its own position");
  if (
    request.type === "sighting.reported" &&
    (payload.reporter?.kind !== "unit" || payload.reporter.unitId !== unitId)
  )
    throw new ForbiddenError("A unit may only report sightings as itself");
}

/** Crew see and act only on incidents their unit has been added to. */
async function crewUnitJoined(
  client: Queryable,
  caller: Caller,
  incidentId: string,
) {
  if (caller.actor.kind !== "crew") return true;
  const { rowCount } = await client.query(
    `SELECT 1 FROM incident_events
      WHERE incident_id = $1 AND type = 'unit.joined'
        AND payload->>'unitId' = $2`,
    [incidentId, caller.actor.unitId],
  );
  return Boolean(rowCount);
}

type Queryable = Pick<PoolClient, "query">;

/**
 * An order may be acknowledged once, while it is the unit's active order, by
 * the unit it is addressed to or by the system feed that registered that unit
 * (for example the simulator acting for its simulated crews). The log records
 * which of the two acknowledged it.
 */
async function assertMayAcknowledge(
  client: Queryable,
  caller: Caller,
  incidentId: string,
  orderId: string,
) {
  const order = await client.query<{ unit_id: string }>(
    `SELECT payload->>'unitId' AS unit_id FROM incident_events
      WHERE incident_id = $1 AND type = 'order.issued' AND payload->>'orderId' = $2`,
    [incidentId, orderId],
  );
  const unitId = order.rows[0]?.unit_id;
  if (!unitId) throw new InvalidEventError("No such order in this incident");
  const actingUnit = actingUnitId(caller.actor);
  if (actingUnit !== null && actingUnit !== unitId)
    throw new ForbiddenError("A unit may only acknowledge its own orders");
  if (caller.actor.kind === "system") {
    const joined = await client.query(
      `SELECT 1 FROM incident_events
        WHERE incident_id = $1 AND type = 'unit.joined'
          AND payload->>'unitId' = $2
          AND actor->>'kind' = 'system' AND actor->>'id' = $3`,
      [incidentId, unitId, caller.actor.id],
    );
    if (!joined.rowCount)
      throw new ForbiddenError(
        "A feed may only acknowledge orders for units it registered",
      );
  }
  const state = await client.query<{ latest: string | null; closed: boolean }>(
    `SELECT
       (SELECT payload->>'orderId' FROM incident_events
         WHERE incident_id = $1 AND type = 'order.issued'
           AND payload->>'unitId' = $3
         ORDER BY sequence DESC LIMIT 1) AS latest,
       EXISTS (SELECT 1 FROM incident_events
         WHERE incident_id = $1
           AND type IN ('order.cancelled', 'order.acknowledged')
           AND payload->>'orderId' = $2) AS closed`,
    [incidentId, orderId, unitId],
  );
  if (state.rows[0].latest !== orderId || state.rows[0].closed)
    throw new InvalidEventError(
      "The order is no longer active (replaced, cancelled or already acknowledged)",
    );
}

/**
 * Operators add the organisation's registered units to an incident, once
 * each. The unit's registered name is recorded, whatever the request said.
 */
async function registeredUnitJoining(
  client: Queryable,
  organisationId: string,
  incidentId: string,
  request: Extract<AppendEventRequest, { type: "unit.joined" }>,
): Promise<AppendEventRequest> {
  const unit = await client.query<{ name: string }>(
    `SELECT name FROM units
      WHERE id = $1 AND organisation_id = $2 AND disabled_at IS NULL`,
    [request.payload.unitId, organisationId],
  );
  if (!unit.rows[0])
    throw new InvalidEventError("No such unit in your organisation");
  const joined = await client.query(
    `SELECT 1 FROM incident_events
      WHERE incident_id = $1 AND type = 'unit.joined'
        AND payload->>'unitId' = $2`,
    [incidentId, request.payload.unitId],
  );
  if (joined.rowCount)
    throw new InvalidEventError("The unit is already part of this incident");
  return {
    type: "unit.joined",
    payload: { unitId: request.payload.unitId, name: unit.rows[0].name },
  };
}

export class EventStore {
  /** Emits "event" with each appended IncidentEvent (single-process stream). */
  readonly events = new EventEmitter();

  constructor(private readonly db: Database) {
    this.events.setMaxListeners(0);
  }

  async openIncident(caller: Caller, request: OpenIncidentRequest) {
    if (!MAY_OPEN_INCIDENTS.includes(caller.actor.kind))
      throw new ForbiddenError(`${caller.actor.kind} may not open incidents`);
    const incidentId = `inc_${randomUUID()}`;
    const event = await transaction(this.db, async (client) => {
      await client.query(
        `INSERT INTO incidents (id, organisation_id, title, opened_at)
         VALUES ($1, $2, $3, now())`,
        [incidentId, caller.organisationId, request.title],
      );
      return this.insert(client, caller, incidentId, {
        type: "incident.opened",
        payload: request,
      });
    });
    this.events.emit("event", event);
    return event;
  }

  async append(
    caller: Caller,
    incidentId: string,
    request: AppendEventRequest,
  ) {
    if (!PERMITTED_EVENT_TYPES[caller.actor.kind].includes(request.type))
      throw new ForbiddenError(
        `${caller.actor.kind} may not append ${request.type}`,
      );
    if (caller.role && !mayAppend(caller.role, request.type))
      throw new ForbiddenError(
        `A ${caller.role} may not append ${request.type}; ask a supervisor`,
      );
    assertUnitActsAsItself(caller, request);
    // People closing an incident record how it ended: the outcome measures
    // depend on it. Feeds such as the simulator may close without one.
    if (
      request.type === "incident.closed" &&
      !request.payload.outcome &&
      caller.actor.kind === "operator"
    )
      throw new InvalidEventError(
        "Record how the incident ended (its outcome) when closing it",
      );
    if (
      (request.type === "vehicle.device_report" ||
        request.type === "unit.device_report") &&
      Date.parse(request.payload.deviceTimestamp) >
        Date.now() + MAX_DEVICE_CLOCK_AHEAD_MS
    )
      throw new InvalidEventError(
        "deviceTimestamp is after the server received the report",
      );
    const event = await transaction(this.db, async (client) => {
      const { rows } = await client.query<{ closed_at: Date | null }>(
        `SELECT closed_at FROM incidents
          WHERE id = $1 AND organisation_id = $2 FOR UPDATE`,
        [incidentId, caller.organisationId],
      );
      // Another organisation's incident is indistinguishable from none.
      if (!rows[0]) throw new NotFoundError("Incident not found");
      if (!(await crewUnitJoined(client, caller, incidentId)))
        throw new NotFoundError("Incident not found");
      if (rows[0].closed_at) throw new ForbiddenError("Incident is closed");
      if (request.type === "unit.joined" && caller.actor.kind === "operator")
        request = await registeredUnitJoining(
          client,
          caller.organisationId,
          incidentId,
          request,
        );
      if (request.type === "order.acknowledged")
        await assertMayAcknowledge(
          client,
          caller,
          incidentId,
          request.payload.orderId,
        );
      if (request.type === "incident.closed")
        await assertRecoveryTimeInRange(
          client,
          incidentId,
          request.payload.outcome?.recoveredAt ?? null,
        );
      if (request.type === "incident.closed")
        await client.query(
          "UPDATE incidents SET closed_at = now() WHERE id = $1",
          [incidentId],
        );
      return this.insert(client, caller, incidentId, request);
    });
    this.events.emit("event", event);
    return event;
  }

  /** Events with sequence greater than `after`, oldest first. */
  async list(caller: Caller, incidentId: string, after = 0) {
    await this.assertVisible(caller, incidentId);
    const { rows } = await this.db.query<EventRow>(
      `SELECT * FROM incident_events
        WHERE incident_id = $1 AND sequence > $2 ORDER BY sequence`,
      [incidentId, after],
    );
    return rows.map(toEvent);
  }

  async listIncidents(caller: Caller) {
    // Crew see only incidents their unit has been added to.
    const crewUnit = caller.actor.kind === "crew" ? caller.actor.unitId : null;
    const { rows } = await this.db.query<{
      id: string;
      title: string;
      opened_at: Date;
      closed_at: Date | null;
      vehicle_label: string | null;
      source: string | null;
      unit_count: number;
      last_activity_at: Date | null;
    }>(
      `SELECT i.id, i.title, i.opened_at, i.closed_at,
              opened.payload->'vehicle'->>'label' AS vehicle_label,
              opened.source,
              (SELECT count(*)::int FROM incident_events u
                WHERE u.incident_id = i.id AND u.type = 'unit.joined') AS unit_count,
              (SELECT max(a.known_at) FROM incident_events a
                WHERE a.incident_id = i.id) AS last_activity_at
         FROM incidents i
         LEFT JOIN incident_events opened
           ON opened.incident_id = i.id AND opened.type = 'incident.opened'
        WHERE i.organisation_id = $1
          AND ($2::text IS NULL OR EXISTS (
            SELECT 1 FROM incident_events e
             WHERE e.incident_id = i.id AND e.type = 'unit.joined'
               AND e.payload->>'unitId' = $2))
        ORDER BY i.opened_at DESC LIMIT 100`,
      [caller.organisationId, crewUnit],
    );
    return rows.map((row): IncidentSummary => ({
      incidentId: row.id,
      title: row.title,
      vehicleLabel: row.vehicle_label ?? "Vehicle",
      status: row.closed_at ? "closed" : "open",
      openedAt: row.opened_at.toISOString(),
      closedAt: row.closed_at?.toISOString() ?? null,
      source: row.source ?? "unknown",
      simulated: row.source === "simulator",
      unitCount: row.unit_count,
      lastActivityAt: (row.last_activity_at ?? row.opened_at).toISOString(),
    }));
  }

  async assertVisible(caller: Caller, incidentId: string) {
    const { rowCount } = await this.db.query(
      "SELECT 1 FROM incidents WHERE id = $1 AND organisation_id = $2",
      [incidentId, caller.organisationId],
    );
    if (!rowCount || !(await crewUnitJoined(this.db, caller, incidentId)))
      throw new NotFoundError("Incident not found");
  }

  private async insert(
    client: import("pg").PoolClient,
    caller: Caller,
    incidentId: string,
    request: { type: IncidentEvent["type"]; payload: object },
  ): Promise<IncidentEvent> {
    const { rows } = await client.query<{ sequence: number; now: Date }>(
      `UPDATE incidents SET last_sequence = last_sequence + 1
        WHERE id = $1 RETURNING last_sequence AS sequence, now() AS now`,
      [incidentId],
    );
    const { sequence, now } = rows[0];
    const recordedAt = now.toISOString();
    // The server, never the device, states when a report was received.
    const isReport =
      request.type === "vehicle.device_report" ||
      request.type === "unit.device_report";
    const payload = isReport
      ? { ...request.payload, serverReceiptTimestamp: recordedAt }
      : request.payload;
    const location =
      "coordinates" in payload
        ? (payload.coordinates as [number, number])
        : "approximateLocation" in payload
          ? (payload.approximateLocation as [number, number])
          : null;
    const inserted = await client.query<EventRow>(
      `INSERT INTO incident_events
         (incident_id, sequence, event_id, organisation_id, type, recorded_at,
          known_at, actor, source, payload, location)
       VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9,
         CASE WHEN $10::float8 IS NULL THEN NULL
              ELSE ST_SetSRID(ST_MakePoint($10, $11), 4326)::geography END)
       RETURNING *`,
      [
        incidentId,
        sequence,
        `evt_${randomUUID()}`,
        caller.organisationId,
        request.type,
        recordedAt,
        caller.actor,
        caller.source,
        payload,
        location?.[0] ?? null,
        location?.[1] ?? null,
      ],
    );
    return toEvent(inserted.rows[0]);
  }
}
