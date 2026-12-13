// Outcome and real-time measures computed from an incident log.
import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const compiled = await build({
  stdin: {
    contents: `export * from "./packages/core/src/metrics/incidentMetrics.ts";
      export { appendEventRequest } from "./packages/core/src/incident/schemas.ts";`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
  logLevel: "silent",
});
const {
  incidentMetrics,
  summarizeOutcomes,
  summarizeByMonth,
  metricsCsv,
  quantile,
  appendEventRequest,
} = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`
);

const T0 = Date.parse("2026-12-01T10:00:00Z");
const at = (seconds) => new Date(T0 + seconds * 1000).toISOString();
// Sandton; 0.001° of latitude is about 111 m.
const BASE = [28.0567, -26.1076];
const north = (metres) => [BASE[0], BASE[1] + metres / 111_000];

let sequence = 0;
function event(type, seconds, payload, source = "tracker-x") {
  sequence += 1;
  return {
    type,
    eventId: `e${sequence}`,
    incidentId: "inc-1",
    organisationId: "org",
    sequence,
    recordedAt: at(seconds),
    actor: { kind: "operator", id: "op", name: "Op" },
    source,
    payload,
  };
}
/** A device report taken at `taken` and received at `received` seconds. */
const report = (type, taken, received, coordinates, extra = {}) =>
  event(type, received, {
    deviceId: "d",
    deviceTimestamp: at(taken),
    serverReceiptTimestamp: at(received),
    coordinates,
    accuracyMetres: 10,
    headingDegrees: null,
    speedKmh: null,
    ...extra,
  });

function sampleLog({ source = "tracker-x", outcome } = {}) {
  sequence = 0;
  const log = [
    event(
      "incident.opened",
      0,
      {
        title: "Stolen bakkie",
        vehicle: { label: "CA 123", description: "" },
        expectedReportIntervalSeconds: 10,
      },
      source,
    ),
    report("vehicle.device_report", 8, 10, BASE), // 2 s delay
    event("unit.joined", 20, { unitId: "u1", name: "Unit 01" }),
    report("unit.device_report", 29, 30, north(2000), { unitId: "u1" }),
    event("order.issued", 40, {
      orderId: "o1",
      unitId: "u1",
      objective: { name: "Exit", coordinates: BASE },
    }),
    event("order.acknowledged", 52, { orderId: "o1" }), // 12 s
    report("vehicle.device_report", 55, 60, BASE), // 5 s delay
    // 400 m away, vehicle report 5 s old: near at 62 s.
    report("unit.device_report", 61, 62, north(400), { unitId: "u1" }),
  ];
  if (outcome)
    log.push(event("incident.closed", 120, { reason: "Done", outcome }));
  return log;
}

test("measures the key moments of an incident from its log", () => {
  const metrics = incidentMetrics(
    sampleLog({ outcome: { result: "recovered", recoveredAt: at(100) } }),
    at(500),
  );
  assert.equal(metrics.secondsToFirstVehicleReport, 10);
  assert.equal(metrics.secondsToFirstUnit, 20);
  assert.equal(metrics.secondsToFirstOrder, 40);
  assert.equal(metrics.secondsToFirstUnitNear, 62);
  assert.equal(metrics.secondsToRecovery, 100);
  assert.equal(metrics.durationSeconds, 120);
  assert.equal(metrics.result, "recovered");
  assert.equal(metrics.medianOrderAcknowledgementSeconds, 12);
  assert.equal(metrics.ordersIssued, 1);
  assert.equal(metrics.ordersAcknowledged, 1);
  assert.equal(metrics.simulated, false);
});

test("measures real-time delays and report intervals", () => {
  const metrics = incidentMetrics(sampleLog(), at(120));
  assert.deepEqual(metrics.vehicleReportDelay, {
    count: 2,
    medianSeconds: 2,
    p95Seconds: 5,
  });
  assert.equal(metrics.unitReportDelay.p95Seconds, 1);
  assert.equal(metrics.medianVehicleReportIntervalSeconds, 47);
});

test("a unit is only near when both positions are fresh", () => {
  sequence = 0;
  const log = sampleLog().slice(0, 4);
  // Unit next to the vehicle's position, but that report is 60 s old.
  log.push(report("unit.device_report", 69, 70, north(100), { unitId: "u1" }));
  assert.equal(incidentMetrics(log, at(120)).secondsToFirstUnitNear, null);
});

test("unit freshness counts only time with a recent position", () => {
  // Joined at 20 s; reports at 30 s (taken 29) and 62 s (taken 61), each
  // fresh for 30 s after it was taken; measured to 120 s.
  // Fresh: 30–59 and 62–91 = 29 + 29 = 58 s of 100 s.
  const metrics = incidentMetrics(sampleLog(), at(120));
  assert.ok(Math.abs(metrics.unitFreshShare - 0.58) < 1e-9);
});

test("an open incident is measured up to now", () => {
  const metrics = incidentMetrics(sampleLog(), at(300));
  assert.equal(metrics.closedAt, null);
  assert.equal(metrics.result, null);
  assert.equal(metrics.durationSeconds, 300);
});

test("recovery rate excludes false alarms and unrecorded outcomes", () => {
  const close = (result, recoveredAt = null) =>
    incidentMetrics(sampleLog({ outcome: { result, recoveredAt } }), at(500));
  const unrecorded = incidentMetrics(
    [...sampleLog(), event("incident.closed", 120, { reason: "Old close" })],
    at(500),
  );
  const summary = summarizeOutcomes([
    close("recovered", at(100)),
    close("recovered_apprehended", at(200)),
    close("lost"),
    close("false_alarm"),
    unrecorded,
    incidentMetrics(sampleLog(), at(500)), // still open
  ]);
  assert.equal(summary.incidents, 6);
  assert.equal(summary.open, 1);
  assert.equal(summary.closed, 5);
  assert.equal(summary.closedWithoutOutcome, 1);
  assert.equal(summary.recoveryRateBase, 3);
  assert.equal(summary.recoveryRate, 2 / 3);
  assert.equal(summary.medianSecondsToRecovery, 100);
  assert.equal(summary.byResult.false_alarm, 1);
});

test("an empty summary has no rate rather than zero", () => {
  const summary = summarizeOutcomes([]);
  assert.equal(summary.recoveryRate, null);
  assert.equal(summary.medianSecondsToRecovery, null);
});

test("simulated incidents are marked so callers keep them apart", () => {
  const metrics = incidentMetrics(sampleLog({ source: "simulator" }), at(60));
  assert.equal(metrics.simulated, true);
});

test("monthly summaries are newest first", () => {
  const december = incidentMetrics(sampleLog(), at(60));
  const november = { ...december, openedAt: "2026-11-15T08:00:00.000Z" };
  const months = summarizeByMonth([november, december]);
  assert.deepEqual(
    months.map((m) => m.month),
    ["2026-12", "2026-11"],
  );
});

test("the CSV export quotes text and blocks spreadsheet formulas", () => {
  const metrics = {
    ...incidentMetrics(sampleLog(), at(60)),
    title: '=HYPERLINK("x"), "quoted"',
  };
  const [header, row] = metricsCsv([metrics]).split("\r\n");
  assert.match(header, /^incident_id,title,vehicle,/);
  assert.match(row, /^inc-1,"'=HYPERLINK\(""x""\), ""quoted""",CA 123,/);
});

test("quantile uses the nearest rank", () => {
  assert.equal(quantile([], 0.5), null);
  assert.equal(quantile([3, 1, 2], 0.5), 2);
  assert.equal(quantile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95), 10);
});

test("a recovery time is required for, and only for, a recovery", () => {
  const close = (outcome) =>
    appendEventRequest.safeParse({
      type: "incident.closed",
      payload: { reason: "x", outcome },
    }).success;
  assert.equal(close({ result: "recovered", recoveredAt: at(1) }), true);
  assert.equal(close({ result: "recovered", recoveredAt: null }), false);
  assert.equal(close({ result: "lost", recoveredAt: at(1) }), false);
  assert.equal(close({ result: "lost", recoveredAt: null }), true);
  assert.equal(close(undefined), true);
});
