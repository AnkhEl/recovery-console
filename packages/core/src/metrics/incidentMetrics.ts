// Outcome and real-time measures for incidents, computed from the event log.
// Pure: the server uses it for the outcomes page and exports, and the same
// figures can be recomputed by anyone from the log.
//
// Times follow the log's rules: a device report counts from when the server
// received it (what the control room could know), its delay is receipt minus
// device time, and a recovery time is the time the person closing the incident
// reported. Simulated incidents are measured but always kept apart from live
// ones by the caller.
import type { Coordinates } from "../model";
import { metresBetween } from "../routing/roadNetwork";
import {
  knownAt,
  RECOVERED_RESULTS,
  type DeviceReport,
  type IncidentEvent,
  type IncidentResult,
  type IsoTime,
} from "../incident/events";

/** A unit within this distance of the vehicle's confirmed position is "near". */
export const NEAR_VEHICLE_METRES = 500;
/** Positions older than this are not compared for "near". */
export const PROXIMITY_MAX_REPORT_AGE_SECONDS = 30;
/** A unit position up to this old counts as fresh (matches the console). */
export const UNIT_FRESH_SECONDS = 30;

export type DelayStats = {
  /** Number of reports measured. */
  count: number;
  medianSeconds: number;
  p95Seconds: number;
};

export type IncidentMetrics = {
  incidentId: string;
  title: string;
  vehicleLabel: string;
  source: string;
  simulated: boolean;
  openedAt: IsoTime;
  closedAt: IsoTime | null;
  /** Null while open, or when closed before outcomes were recorded. */
  result: IncidentResult | null;
  recoveredAt: IsoTime | null;
  /** Seconds from opening; null when it has not happened. */
  secondsToFirstVehicleReport: number | null;
  secondsToFirstUnit: number | null;
  secondsToFirstOrder: number | null;
  secondsToFirstUnitNear: number | null;
  secondsToRecovery: number | null;
  /** Seconds from opening to closing, or to `now` while open. */
  durationSeconds: number;
  unitCount: number;
  ordersIssued: number;
  ordersAcknowledged: number;
  /** Median seconds from an order to its acknowledgement. */
  medianOrderAcknowledgementSeconds: number | null;
  /** Device-to-server delay of vehicle tracker reports. */
  vehicleReportDelay: DelayStats | null;
  /** Device-to-server delay of unit (phone or tracker) reports. */
  unitReportDelay: DelayStats | null;
  /** Median seconds between vehicle reports, by device time. */
  medianVehicleReportIntervalSeconds: number | null;
  /** Share of unit-time with a fresh position, 0 to 1; null without units. */
  unitFreshShare: number | null;
};

const seconds = (from: IsoTime, to: IsoTime) =>
  (Date.parse(to) - Date.parse(from)) / 1000;

/** The value at fraction `q` (0 to 1) of sorted values, by nearest rank. */
export function quantile(values: readonly number[], q: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil(q * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))]!;
}

const median = (values: readonly number[]) => quantile(values, 0.5);

function delayStats(values: number[]): DelayStats | null {
  if (!values.length) return null;
  return {
    count: values.length,
    medianSeconds: quantile(values, 0.5)!,
    p95Seconds: quantile(values, 0.95)!,
  };
}

/** Total length of the union of [start, end] intervals, in milliseconds. */
function unionLength(intervals: [number, number][]) {
  let total = 0;
  let current: [number, number] | null = null;
  for (const [start, end] of [...intervals].sort((a, b) => a[0] - b[0])) {
    if (end <= start) continue;
    if (current && start <= current[1]) current[1] = Math.max(current[1], end);
    else {
      if (current) total += current[1] - current[0];
      current = [start, end];
    }
  }
  if (current) total += current[1] - current[0];
  return total;
}

/**
 * Measures for one incident. `now` ends the measured period of an open
 * incident. Throws if the log has no `incident.opened` event.
 */
export function incidentMetrics(
  log: readonly IncidentEvent[],
  now: IsoTime,
): IncidentMetrics {
  const events = [...log].sort(
    (a, b) =>
      Date.parse(knownAt(a)) - Date.parse(knownAt(b)) ||
      a.sequence - b.sequence,
  );
  const opened = events.find((event) => event.type === "incident.opened");
  if (!opened || opened.type !== "incident.opened")
    throw new Error("Incident log has no incident.opened event");
  const openedAt = opened.recordedAt;
  const since = (time: IsoTime) => Math.max(0, seconds(openedAt, time));

  const closed = events.find((event) => event.type === "incident.closed");
  const closedAt =
    closed?.type === "incident.closed" ? closed.recordedAt : null;
  const outcome =
    closed?.type === "incident.closed"
      ? (closed.payload.outcome ?? null)
      : null;
  const end = closedAt ?? now;

  let firstVehicleReport: number | null = null;
  let firstUnit: number | null = null;
  let firstOrder: number | null = null;
  let firstUnitNear: number | null = null;
  const vehicleDelays: number[] = [];
  const unitDelays: number[] = [];
  const vehicleDeviceTimes: number[] = [];
  const orderIssuedAt = new Map<string, IsoTime>();
  const acknowledgementSeconds: number[] = [];
  const unitJoinedAt = new Map<string, number>();
  const unitFresh = new Map<string, [number, number][]>();

  // Latest confirmed position known so far, by device time.
  let vehicle: DeviceReport | null = null;
  const unitLatest = new Map<string, DeviceReport>();

  const fresh = (report: DeviceReport, at: IsoTime) =>
    seconds(report.deviceTimestamp, at) <= PROXIMITY_MAX_REPORT_AGE_SECONDS;
  const near = (a: Coordinates, b: Coordinates) =>
    metresBetween(a, b) <= NEAR_VEHICLE_METRES;
  const checkNear = (at: IsoTime) => {
    if (firstUnitNear !== null || !vehicle || !fresh(vehicle, at)) return;
    for (const unit of unitLatest.values())
      if (fresh(unit, at) && near(unit.coordinates, vehicle.coordinates)) {
        firstUnitNear = since(at);
        return;
      }
  };

  for (const event of events) {
    const at = knownAt(event);
    if (Date.parse(at) > Date.parse(end)) break;
    switch (event.type) {
      case "vehicle.device_report": {
        const report = event.payload;
        firstVehicleReport ??= since(at);
        vehicleDelays.push(
          Math.max(
            0,
            seconds(report.deviceTimestamp, report.serverReceiptTimestamp),
          ),
        );
        vehicleDeviceTimes.push(Date.parse(report.deviceTimestamp));
        if (
          !vehicle ||
          Date.parse(report.deviceTimestamp) >=
            Date.parse(vehicle.deviceTimestamp)
        )
          vehicle = report;
        checkNear(at);
        break;
      }
      case "unit.joined":
        firstUnit ??= since(at);
        if (!unitJoinedAt.has(event.payload.unitId))
          unitJoinedAt.set(event.payload.unitId, Date.parse(at));
        break;
      case "unit.device_report": {
        const report = event.payload;
        unitDelays.push(
          Math.max(
            0,
            seconds(report.deviceTimestamp, report.serverReceiptTimestamp),
          ),
        );
        const previous = unitLatest.get(report.unitId);
        if (
          !previous ||
          Date.parse(report.deviceTimestamp) >=
            Date.parse(previous.deviceTimestamp)
        )
          unitLatest.set(report.unitId, report);
        // Fresh from when it arrived until it is UNIT_FRESH_SECONDS old.
        const intervals = unitFresh.get(report.unitId) ?? [];
        intervals.push([
          Date.parse(at),
          Date.parse(report.deviceTimestamp) + UNIT_FRESH_SECONDS * 1000,
        ]);
        unitFresh.set(report.unitId, intervals);
        checkNear(at);
        break;
      }
      case "order.issued":
        firstOrder ??= since(at);
        orderIssuedAt.set(event.payload.orderId, at);
        break;
      case "order.acknowledged": {
        const issued = orderIssuedAt.get(event.payload.orderId);
        if (issued)
          acknowledgementSeconds.push(Math.max(0, seconds(issued, at)));
        break;
      }
      default:
        break;
    }
  }

  // Unit freshness, from each unit joining until the end of the incident.
  const endMs = Date.parse(end);
  let freshMs = 0;
  let unitMs = 0;
  for (const [unitId, joined] of unitJoinedAt) {
    if (endMs <= joined) continue;
    unitMs += endMs - joined;
    freshMs += unionLength(
      (unitFresh.get(unitId) ?? []).map(([start, stop]) => [
        Math.max(start, joined),
        Math.min(stop, endMs),
      ]),
    );
  }

  const sortedDeviceTimes = [...vehicleDeviceTimes].sort((a, b) => a - b);
  const intervals = sortedDeviceTimes
    .slice(1)
    .map((time, index) => (time - sortedDeviceTimes[index]!) / 1000)
    .filter((gap) => gap > 0);

  const recoveredAt =
    outcome && RECOVERED_RESULTS.includes(outcome.result)
      ? outcome.recoveredAt
      : null;

  return {
    incidentId: opened.incidentId,
    title: opened.payload.title,
    vehicleLabel: opened.payload.vehicle.label,
    source: opened.source,
    simulated: opened.source === "simulator",
    openedAt,
    closedAt,
    result: outcome?.result ?? null,
    recoveredAt,
    secondsToFirstVehicleReport: firstVehicleReport,
    secondsToFirstUnit: firstUnit,
    secondsToFirstOrder: firstOrder,
    secondsToFirstUnitNear: firstUnitNear,
    secondsToRecovery: recoveredAt ? since(recoveredAt) : null,
    durationSeconds: since(end),
    unitCount: unitJoinedAt.size,
    ordersIssued: orderIssuedAt.size,
    ordersAcknowledged: acknowledgementSeconds.length,
    medianOrderAcknowledgementSeconds: median(acknowledgementSeconds),
    vehicleReportDelay: delayStats(vehicleDelays),
    unitReportDelay: delayStats(unitDelays),
    medianVehicleReportIntervalSeconds: median(intervals),
    unitFreshShare: unitMs > 0 ? freshMs / unitMs : null,
  };
}

export type OutcomeSummary = {
  incidents: number;
  open: number;
  closed: number;
  /** Closed incidents by recorded result; unrecorded ones are counted apart. */
  byResult: Record<IncidentResult, number>;
  closedWithoutOutcome: number;
  /**
   * Recovered ÷ closed with a recorded result, false alarms excluded.
   * Null when there is nothing to divide by.
   */
  recoveryRate: number | null;
  /** The number the recovery rate is based on. */
  recoveryRateBase: number;
  medianSecondsToRecovery: number | null;
  medianSecondsToFirstUnitNear: number | null;
  medianSecondsToFirstOrder: number | null;
  medianOrderAcknowledgementSeconds: number | null;
  /** Medians of each incident's 95th-percentile delay. */
  vehicleReportDelayP95Seconds: number | null;
  unitReportDelayP95Seconds: number | null;
  medianUnitFreshShare: number | null;
};

const presentNumbers = (values: (number | null)[]) =>
  values.filter((value): value is number => value !== null);

/** Summary across incidents. Pass live and simulated incidents separately. */
export function summarizeOutcomes(
  incidents: readonly IncidentMetrics[],
): OutcomeSummary {
  const byResult: Record<IncidentResult, number> = {
    recovered: 0,
    recovered_apprehended: 0,
    lost: 0,
    called_off: 0,
    false_alarm: 0,
    other: 0,
  };
  let closed = 0;
  let closedWithoutOutcome = 0;
  for (const incident of incidents) {
    if (!incident.closedAt) continue;
    closed += 1;
    if (incident.result) byResult[incident.result] += 1;
    else closedWithoutOutcome += 1;
  }
  const recovered = RECOVERED_RESULTS.reduce(
    (total, result) => total + byResult[result],
    0,
  );
  const base = closed - closedWithoutOutcome - byResult.false_alarm;
  return {
    incidents: incidents.length,
    open: incidents.length - closed,
    closed,
    byResult,
    closedWithoutOutcome,
    recoveryRate: base > 0 ? recovered / base : null,
    recoveryRateBase: base,
    medianSecondsToRecovery: median(
      presentNumbers(incidents.map((i) => i.secondsToRecovery)),
    ),
    medianSecondsToFirstUnitNear: median(
      presentNumbers(incidents.map((i) => i.secondsToFirstUnitNear)),
    ),
    medianSecondsToFirstOrder: median(
      presentNumbers(incidents.map((i) => i.secondsToFirstOrder)),
    ),
    medianOrderAcknowledgementSeconds: median(
      presentNumbers(incidents.map((i) => i.medianOrderAcknowledgementSeconds)),
    ),
    vehicleReportDelayP95Seconds: median(
      presentNumbers(
        incidents.map((i) => i.vehicleReportDelay?.p95Seconds ?? null),
      ),
    ),
    unitReportDelayP95Seconds: median(
      presentNumbers(
        incidents.map((i) => i.unitReportDelay?.p95Seconds ?? null),
      ),
    ),
    medianUnitFreshShare: median(
      presentNumbers(incidents.map((i) => i.unitFreshShare)),
    ),
  };
}

/**
 * Summaries by calendar month of opening (UTC, "2026-12"), newest first.
 * Pass live and simulated incidents separately.
 */
export function summarizeByMonth(
  incidents: readonly IncidentMetrics[],
): { month: string; summary: OutcomeSummary }[] {
  const months = new Map<string, IncidentMetrics[]>();
  for (const incident of incidents) {
    const month = incident.openedAt.slice(0, 7);
    months.set(month, [...(months.get(month) ?? []), incident]);
  }
  return [...months.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([month, list]) => ({ month, summary: summarizeOutcomes(list) }));
}

export type MonthlySummary = { month: string; summary: OutcomeSummary };

/** The outcomes report the server returns for a date range. */
export type OutcomesReport = {
  generatedAt: IsoTime;
  /** First and last day included (UTC dates, e.g. "2026-12-01"). */
  range: { from: string; to: string };
  /** True when more incidents matched than were measured. */
  truncated: boolean;
  live: { summary: OutcomeSummary; months: MonthlySummary[] };
  /** Training and demo data, never mixed into the live figures. */
  simulated: { summary: OutcomeSummary; months: MonthlySummary[] };
  incidents: IncidentMetrics[];
};

const CSV_COLUMNS: [string, (m: IncidentMetrics) => string | number | null][] =
  [
    ["incident_id", (m) => m.incidentId],
    ["title", (m) => m.title],
    ["vehicle", (m) => m.vehicleLabel],
    ["source", (m) => m.source],
    ["simulated", (m) => (m.simulated ? "yes" : "no")],
    ["opened_at", (m) => m.openedAt],
    ["closed_at", (m) => m.closedAt],
    ["result", (m) => m.result],
    ["recovered_at_reported", (m) => m.recoveredAt],
    ["seconds_to_first_vehicle_report", (m) => m.secondsToFirstVehicleReport],
    ["seconds_to_first_unit", (m) => m.secondsToFirstUnit],
    ["seconds_to_first_order", (m) => m.secondsToFirstOrder],
    ["seconds_to_first_unit_within_500m", (m) => m.secondsToFirstUnitNear],
    ["seconds_to_recovery", (m) => m.secondsToRecovery],
    ["duration_seconds", (m) => m.durationSeconds],
    ["units", (m) => m.unitCount],
    ["orders_issued", (m) => m.ordersIssued],
    ["orders_acknowledged", (m) => m.ordersAcknowledged],
    [
      "median_order_acknowledgement_seconds",
      (m) => m.medianOrderAcknowledgementSeconds,
    ],
    [
      "vehicle_report_delay_median_seconds",
      (m) => m.vehicleReportDelay?.medianSeconds ?? null,
    ],
    [
      "vehicle_report_delay_p95_seconds",
      (m) => m.vehicleReportDelay?.p95Seconds ?? null,
    ],
    [
      "unit_report_delay_median_seconds",
      (m) => m.unitReportDelay?.medianSeconds ?? null,
    ],
    [
      "unit_report_delay_p95_seconds",
      (m) => m.unitReportDelay?.p95Seconds ?? null,
    ],
    [
      "median_vehicle_report_interval_seconds",
      (m) => m.medianVehicleReportIntervalSeconds,
    ],
    ["unit_fresh_share", (m) => m.unitFreshShare],
  ];

const csvCell = (value: string | number | null) => {
  if (value === null) return "";
  const text =
    typeof value === "number" ? String(Math.round(value * 1000) / 1000) : value;
  // Quote when needed, and stop spreadsheet formula injection.
  const safe =
    /^[=+\-@\t\r]/.test(text) && typeof value === "string" ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

/** One row per incident, for clients' own analysis. */
export function metricsCsv(incidents: readonly IncidentMetrics[]): string {
  const header = CSV_COLUMNS.map(([name]) => name).join(",");
  const rows = incidents.map((m) =>
    CSV_COLUMNS.map(([, value]) => csvCell(value(m))).join(","),
  );
  return [header, ...rows].join("\r\n") + "\r\n";
}
