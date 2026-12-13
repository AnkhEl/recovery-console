// The incident event log: the single, append-only record every view is
// projected from. See docs/architecture.md.
import type { Coordinates } from "../model";

/** ISO 8601 timestamp with time zone, e.g. "2026-12-12T14:32:05.000Z". */
export type IsoTime = string;

export type Actor =
  | { kind: "device"; id: string }
  | { kind: "operator"; id: string; name: string }
  /** A machine credential for a unit (for example an in-vehicle tracker). */
  | { kind: "unit"; id: string }
  /** A person signed in on the field app, acting for the unit they staff. */
  | {
      kind: "crew";
      id: string;
      name: string;
      unitId: string;
      unitName: string;
    }
  | { kind: "system"; id: string };

/** The unit an actor acts for, if any: a unit itself, or a crew member's unit. */
export const actingUnitId = (actor: Actor): string | null =>
  actor.kind === "unit"
    ? actor.id
    : actor.kind === "crew"
      ? actor.unitId
      : null;

/** How the activity log names who did something. */
export const actorLabel = (actor: Actor): string =>
  actor.kind === "operator"
    ? actor.name
    : actor.kind === "crew"
      ? `${actor.name} (${actor.unitName})`
      : actor.id;

/** Fields every event carries. `sequence` and `recordedAt` are server-assigned. */
type EventBase<Type extends string, Payload> = {
  type: Type;
  eventId: string;
  incidentId: string;
  organisationId: string;
  /** Position in this incident's log, starting at 1, assigned on append. */
  sequence: number;
  /** When the server appended the event. */
  recordedAt: IsoTime;
  actor: Actor;
  /** Which adapter or client produced it, e.g. "simulator" or "field-app". */
  source: string;
  payload: Payload;
};

/** A position a tracking device actually produced. */
export type DeviceReport = {
  deviceId: string;
  /** When the device produced the report. */
  deviceTimestamp: IsoTime;
  /** When our ingestion API received it. Set by the server, never a device. */
  serverReceiptTimestamp: IsoTime;
  coordinates: Coordinates;
  accuracyMetres: number;
  /** Null when the device did not report a heading. */
  headingDegrees: number | null;
  speedKmh: number | null;
};

export type Objective = {
  name: string;
  coordinates: Coordinates;
};

export type IncidentOpened = EventBase<
  "incident.opened",
  {
    title: string;
    vehicle: { label: string; description: string };
    /** Normal seconds between vehicle reports, used to detect signal loss. */
    expectedReportIntervalSeconds: number;
  }
>;
export type IncidentClosed = EventBase<"incident.closed", { reason: string }>;
export type VehicleDeviceReported = EventBase<
  "vehicle.device_report",
  DeviceReport
>;
export type UnitJoined = EventBase<
  "unit.joined",
  { unitId: string; name: string }
>;
export type UnitDeviceReported = EventBase<
  "unit.device_report",
  DeviceReport & { unitId: string }
>;
export type OrderIssued = EventBase<
  "order.issued",
  { orderId: string; unitId: string; objective: Objective }
>;
export type OrderAcknowledged = EventBase<
  "order.acknowledged",
  { orderId: string }
>;
export type OrderCancelled = EventBase<
  "order.cancelled",
  { orderId: string; reason: string }
>;
/**
 * Someone saw the vehicle. An approximate place with its uncertainty, never a
 * GPS report: it does not move the vehicle marker.
 */
export type SightingReported = EventBase<
  "sighting.reported",
  {
    sightingId: string;
    reporter:
      | { kind: "unit"; unitId: string }
      | { kind: "operator" }
      | { kind: "public" };
    observedAt: IsoTime;
    approximateLocation: Coordinates;
    uncertaintyMetres: number;
    /** Road or area description, e.g. "5th Street, heading north". */
    description: string;
  }
>;
export type NoteAdded = EventBase<"note.added", { text: string }>;

export type IncidentEvent =
  | IncidentOpened
  | IncidentClosed
  | VehicleDeviceReported
  | UnitJoined
  | UnitDeviceReported
  | OrderIssued
  | OrderAcknowledged
  | OrderCancelled
  | SightingReported
  | NoteAdded;

export type IncidentEventType = IncidentEvent["type"];

/**
 * When the system came to know an event. Device reports count from their
 * server receipt; everything else from when it was recorded.
 */
export const knownAt = (event: IncidentEvent): IsoTime =>
  event.type === "vehicle.device_report" || event.type === "unit.device_report"
    ? event.payload.serverReceiptTimestamp
    : event.recordedAt;
