// Pure projection of an incident log at a display time. Live view projects at
// "now"; replay and after-action review project at an earlier time.
import type { Coordinates } from "../model";
import {
  actorLabel,
  knownAt,
  type DeviceReport,
  type IncidentEvent,
  type IsoTime,
  type IncidentOutcome,
  type Objective,
} from "./events";

/** How many missed report intervals count as signal loss (and break a trail). */
export const SIGNAL_LOSS_TOLERANCE = 3;

export type Connectivity =
  "awaiting_first_report" | "connected" | "signal_lost";

export type TrailSegment = {
  /** Confirmed reports only; consecutive points are within the tolerance. */
  reports: DeviceReport[];
};

export type OrderView = {
  orderId: string;
  unitId: string;
  objective: Objective;
  status: "issued" | "acknowledged" | "cancelled";
  issuedAt: IsoTime;
  issuedBy: string;
};

export type UnitView = {
  unitId: string;
  name: string;
  lastConfirmedReport: DeviceReport | null;
  reportAgeSeconds: number | null;
  activeOrder: OrderView | null;
};

export type SightingView = {
  sightingId: string;
  /** Who saw it: the unit's name, or the kind of reporter (e.g. "public"). */
  reporter: string;
  observedAt: IsoTime;
  receivedAt: IsoTime;
  approximateLocation: Coordinates;
  uncertaintyMetres: number;
  description: string;
};

export type ClosureView = {
  closedAt: IsoTime;
  closedBy: string;
  reason: string;
  /** Null for incidents closed before outcomes were recorded. */
  outcome: IncidentOutcome | null;
};

export type IncidentView = {
  incidentId: string;
  displayTime: IsoTime;
  title: string;
  vehicleLabel: string;
  status: "open" | "closed";
  /** How and when the incident was closed; null while open. */
  closure: ClosureView | null;
  /** Latest vehicle device report received by the display time. */
  lastConfirmedReport: DeviceReport | null;
  /** Display time minus the last report's device time, in whole seconds. */
  reportAgeSeconds: number | null;
  connectivity: Connectivity;
  trail: TrailSegment[];
  units: UnitView[];
  orders: OrderView[];
  sightings: SightingView[];
  /** Events received by the display time, in log order, for the activity feed. */
  events: IncidentEvent[];
};

const seconds = (from: IsoTime, to: IsoTime) =>
  (Date.parse(to) - Date.parse(from)) / 1000;

const describeActor = (event: IncidentEvent) => actorLabel(event.actor);

/** Device reports in device-time order; a late arrival is placed where it belongs. */
const byDeviceTime = (a: DeviceReport, b: DeviceReport) =>
  Date.parse(a.deviceTimestamp) - Date.parse(b.deviceTimestamp);

/**
 * Split reports into trail segments. Consecutive reports join only when their
 * device times are within the loss tolerance; a gap starts a new segment, so
 * nothing is ever drawn across missing reports.
 */
export function trailSegments(
  reports: readonly DeviceReport[],
  expectedIntervalSeconds: number,
): TrailSegment[] {
  const maximumGap = expectedIntervalSeconds * SIGNAL_LOSS_TOLERANCE;
  const segments: TrailSegment[] = [];
  for (const report of [...reports].sort(byDeviceTime)) {
    const current = segments.at(-1);
    const previous = current?.reports.at(-1);
    if (
      current &&
      previous &&
      seconds(previous.deviceTimestamp, report.deviceTimestamp) <= maximumGap
    )
      current.reports.push(report);
    else segments.push({ reports: [report] });
  }
  return segments;
}

/**
 * Project an incident at `displayTime` from its log. Only events the system had
 * received by then are used, so replay shows what the operator could know.
 * Throws if the log does not start with `incident.opened`.
 */
export function projectIncident(
  log: readonly IncidentEvent[],
  displayTime: IsoTime,
): IncidentView {
  const display = Date.parse(displayTime);
  const known = [...log]
    .sort((a, b) => a.sequence - b.sequence)
    .filter((event) => Date.parse(knownAt(event)) <= display);
  const opened = log.find((event) => event.type === "incident.opened");
  if (!opened || opened.type !== "incident.opened")
    throw new Error("Incident log has no incident.opened event");
  const interval = opened.payload.expectedReportIntervalSeconds;

  const vehicleReports: DeviceReport[] = [];
  const units = new Map<string, { name: string; reports: DeviceReport[] }>();
  const orders = new Map<string, OrderView>();
  const sightings: SightingView[] = [];
  let status: IncidentView["status"] = "open";
  let closure: ClosureView | null = null;

  for (const event of known) {
    switch (event.type) {
      case "incident.opened":
      case "note.added":
        break;
      case "incident.closed":
        status = "closed";
        closure = {
          closedAt: event.recordedAt,
          closedBy: describeActor(event),
          reason: event.payload.reason,
          outcome: event.payload.outcome ?? null,
        };
        break;
      case "vehicle.device_report":
        vehicleReports.push(event.payload);
        break;
      case "unit.joined":
        units.set(event.payload.unitId, {
          name: event.payload.name,
          reports: units.get(event.payload.unitId)?.reports ?? [],
        });
        break;
      case "unit.device_report": {
        const unit = units.get(event.payload.unitId) ?? {
          name: event.payload.unitId,
          reports: [],
        };
        unit.reports.push(event.payload);
        units.set(event.payload.unitId, unit);
        break;
      }
      case "order.issued":
        // A new order for a unit replaces its previous active order.
        for (const order of orders.values())
          if (
            order.unitId === event.payload.unitId &&
            order.status !== "cancelled"
          )
            order.status = "cancelled";
        orders.set(event.payload.orderId, {
          orderId: event.payload.orderId,
          unitId: event.payload.unitId,
          objective: event.payload.objective,
          status: "issued",
          issuedAt: event.recordedAt,
          issuedBy: describeActor(event),
        });
        break;
      case "order.acknowledged": {
        const order = orders.get(event.payload.orderId);
        if (order?.status === "issued") order.status = "acknowledged";
        break;
      }
      case "order.cancelled": {
        const order = orders.get(event.payload.orderId);
        if (order) order.status = "cancelled";
        break;
      }
      case "sighting.reported":
        sightings.push({
          sightingId: event.payload.sightingId,
          reporter:
            event.payload.reporter.kind === "unit"
              ? (units.get(event.payload.reporter.unitId)?.name ??
                event.payload.reporter.unitId)
              : event.payload.reporter.kind,
          observedAt: event.payload.observedAt,
          receivedAt: event.recordedAt,
          approximateLocation: event.payload.approximateLocation,
          uncertaintyMetres: event.payload.uncertaintyMetres,
          description: event.payload.description,
        });
        break;
      default: {
        const unknown: never = event;
        throw new Error(`Unhandled event ${JSON.stringify(unknown)}`);
      }
    }
  }

  const latest = (reports: DeviceReport[]) =>
    reports.length ? [...reports].sort(byDeviceTime).at(-1)! : null;
  const age = (report: DeviceReport | null) =>
    report ? Math.floor(seconds(report.deviceTimestamp, displayTime)) : null;

  const lastConfirmedReport = latest(vehicleReports);
  const reportAgeSeconds = age(lastConfirmedReport);
  const orderList = [...orders.values()];

  return {
    incidentId: opened.incidentId,
    displayTime,
    title: opened.payload.title,
    vehicleLabel: opened.payload.vehicle.label,
    status,
    closure,
    lastConfirmedReport,
    reportAgeSeconds,
    connectivity:
      reportAgeSeconds === null
        ? "awaiting_first_report"
        : reportAgeSeconds > interval * SIGNAL_LOSS_TOLERANCE
          ? "signal_lost"
          : "connected",
    trail: trailSegments(vehicleReports, interval),
    units: [...units.entries()].map(([unitId, unit]) => {
      const report = latest(unit.reports);
      return {
        unitId,
        name: unit.name,
        lastConfirmedReport: report,
        reportAgeSeconds: age(report),
        activeOrder:
          orderList.find(
            (order) => order.unitId === unitId && order.status !== "cancelled",
          ) ?? null,
      };
    }),
    orders: orderList,
    sightings,
    events: known,
  };
}
