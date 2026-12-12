export type Coordinates = readonly [longitude: number, latitude: number];
export type ConnectivityState = "connected" | "signal_lost";
export interface Incident {
  id: string;
  title: string;
  vehicleLabel: string;
  area: string;
  openedAt: string;
  source: "simulator";
}
/**
 * A position a tracking device actually produced. Only this type carries a
 * device timestamp and a server receipt timestamp, and only this type may be
 * drawn or described as a GPS report.
 */
export interface ConfirmedDeviceReport {
  kind: "confirmed_device_report";
  id: string;
  incidentId: string;
  /** When the device produced the report. */
  deviceTimestamp: string;
  /** When the server received the report. */
  serverReceiptTimestamp: string;
  coordinates: Coordinates;
  accuracyMetres: number;
  headingDegrees: number;
  speedKmh: number;
  connectivity: ConnectivityState;
}
/**
 * A position the system calculated, never one a device reported. It has no
 * device or receipt timestamp, so it cannot pass where a GPS report is needed.
 */
export interface PositionEstimate {
  kind: "estimate";
  id: string;
  incidentId: string;
  /** When the estimate was calculated. */
  estimatedAt: string;
  /** How it was calculated, shown to the operator (e.g. "dead reckoning"). */
  method: string;
  /** The confirmed device reports the estimate was derived from. */
  basisReportIds: readonly string[];
  coordinates: Coordinates;
  /** Radius of the uncertainty area around the estimate. */
  uncertaintyMetres: number;
}
/** Any vehicle position shown to an operator; switch on `kind` before use. */
export type PositionEvidence = ConfirmedDeviceReport | PositionEstimate;
export const isConfirmedDeviceReport = (
  evidence: PositionEvidence,
): evidence is ConfirmedDeviceReport =>
  evidence.kind === "confirmed_device_report";
export interface ResponseUnitReport extends ConfirmedDeviceReport {
  unitId: string;
  unitName: string;
}
export interface ResponseUnitState {
  unitId: string;
  unitName: string;
  currentReport: ResponseUnitReport | null;
}
export interface Assignment {
  id: string;
  incidentId: string;
  unitId: string;
  assigned: boolean;
  operatorTimestamp: string;
  scenarioSecond: number;
}
export interface ActivityEvent {
  id: string;
  incidentId: string;
  kind:
    | "device_report"
    | "signal_change"
    | "operator_action"
    | "incident"
    | "unit_observation"
    | "mobile_unit_observation"
    | "unit_status";
  displayTimestamp: string;
  deviceTimestamp?: string;
  text: string;
  scenarioSecond: number;
}
export interface Outage {
  start: number;
  end: number;
}
export interface InferredConnection {
  kind: "inferred_route_between_reports";
  fromReportId: string;
  toReportId: string;
  coordinates: Coordinates[];
}
export interface ScenarioSnapshot {
  displaySecond: number;
  displayTimestamp: string;
  reportAgeSeconds: number;
  connectivity: ConnectivityState;
  lastConfirmedReport: ConfirmedDeviceReport;
  units: ResponseUnitState[];
  confirmedReports: ConfirmedDeviceReport[];
  inferredConnections: InferredConnection[];
}
export interface IncidentDataSource {
  readonly incident: Incident;
  snapshot(second: number, manualOutages?: Outage[]): ScenarioSnapshot;
}
