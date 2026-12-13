// Outcome and real-time measures for an organisation's incidents, computed
// from the event log with the shared core functions. Live and simulated
// incidents are always summarised apart.
import { z } from "zod";
import {
  incidentMetrics,
  summarizeByMonth,
  summarizeOutcomes,
  type IncidentMetrics,
  type OutcomesReport,
} from "@recovery-console/core/metrics/incidentMetrics";
import type { IncidentEvent } from "@recovery-console/core/incident/events";
import type { Database } from "./db";
import { toEvent, type EventRow } from "./eventStore";

/** At most this many incidents per request; narrow the dates for more. */
export const MAX_MEASURED_INCIDENTS = 1000;

export const outcomesQuery = z.object({
  /** First day included (UTC), e.g. 2026-01-01. Default: a year ago. */
  from: z.iso.date().optional(),
  /** Last day included (UTC). Default: today. */
  to: z.iso.date().optional(),
  /** For the CSV export: which incidents to include. Default: live. */
  include: z.enum(["live", "simulated", "all"]).optional(),
});

const DAY_MS = 86_400_000;

export function outcomesRange(
  query: z.infer<typeof outcomesQuery>,
  now = new Date(),
) {
  const to = query.to ?? now.toISOString().slice(0, 10);
  const from =
    query.from ??
    new Date(Date.parse(to) - 365 * DAY_MS).toISOString().slice(0, 10);
  return { from, to };
}

/** Measures for each incident opened in [from, to], newest first. */
export async function measureIncidents(
  db: Database,
  organisationId: string,
  range: { from: string; to: string },
  now = new Date(),
): Promise<{ incidents: IncidentMetrics[]; truncated: boolean }> {
  const { rows: incidents } = await db.query<{ id: string }>(
    `SELECT id FROM incidents
      WHERE organisation_id = $1 AND opened_at >= $2::date
        AND opened_at < $3::date + interval '1 day'
      ORDER BY opened_at DESC LIMIT $4`,
    [organisationId, range.from, range.to, MAX_MEASURED_INCIDENTS + 1],
  );
  const truncated = incidents.length > MAX_MEASURED_INCIDENTS;
  const ids = incidents.slice(0, MAX_MEASURED_INCIDENTS).map((row) => row.id);
  if (!ids.length) return { incidents: [], truncated };
  const { rows } = await db.query<EventRow>(
    `SELECT * FROM incident_events
      WHERE organisation_id = $1 AND incident_id = ANY($2)
      ORDER BY incident_id, sequence`,
    [organisationId, ids],
  );
  const logs = new Map<string, IncidentEvent[]>();
  for (const row of rows) {
    const log = logs.get(row.incident_id) ?? [];
    log.push(toEvent(row));
    logs.set(row.incident_id, log);
  }
  const at = now.toISOString();
  return {
    incidents: ids.flatMap((id) => {
      const log = logs.get(id);
      return log ? [incidentMetrics(log, at)] : [];
    }),
    truncated,
  };
}

export function outcomesReport(
  incidents: IncidentMetrics[],
  range: { from: string; to: string },
  truncated: boolean,
  now = new Date(),
): OutcomesReport {
  const live = incidents.filter((incident) => !incident.simulated);
  const simulated = incidents.filter((incident) => incident.simulated);
  return {
    generatedAt: now.toISOString(),
    range,
    truncated,
    live: { summary: summarizeOutcomes(live), months: summarizeByMonth(live) },
    simulated: {
      summary: summarizeOutcomes(simulated),
      months: summarizeByMonth(simulated),
    },
    incidents,
  };
}
