// Compile-time checks only: `npm run typecheck` fails if any @ts-expect-error
// below stops being an error. Nothing imports this file at runtime.
import {
  isConfirmedDeviceReport,
  type ConfirmedDeviceReport,
  type PositionEstimate,
  type PositionEvidence,
  type ScenarioSnapshot,
} from "./model";

declare const estimate: PositionEstimate;
declare const evidence: PositionEvidence;

// An estimate can never be used where a GPS report is required.
// @ts-expect-error PositionEstimate is not a ConfirmedDeviceReport
const asReport: ConfirmedDeviceReport = estimate;
const snapshot: Pick<ScenarioSnapshot, "lastConfirmedReport"> = {
  // @ts-expect-error an estimate cannot be the last confirmed vehicle report
  lastConfirmedReport: estimate,
};

// An estimate has no device or receipt time to substitute for display time.
// @ts-expect-error PositionEstimate has no deviceTimestamp
void estimate.deviceTimestamp;
// @ts-expect-error PositionEstimate has no serverReceiptTimestamp
void estimate.serverReceiptTimestamp;

// Mixed evidence must be narrowed before it is treated as a device report.
// @ts-expect-error PositionEvidence may be an estimate
const unchecked: ConfirmedDeviceReport = evidence;
const checked: ConfirmedDeviceReport | null = isConfirmedDeviceReport(evidence)
  ? evidence
  : null;

export const typeChecks = [asReport, snapshot, unchecked, checked];
