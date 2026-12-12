import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const compiled = await build({
  entryPoints: ["packages/core/src/incident/projection.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const { projectIncident, trailSegments, SIGNAL_LOSS_TOLERANCE } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`
);

const T0 = Date.parse("2026-12-12T12:00:00.000Z");
const at = (second) => new Date(T0 + second * 1000).toISOString();
const INTERVAL = 5;

function logBuilder() {
  const events = [];
  const add = (type, payload, { recordedSecond, actor } = {}) => {
    const event = {
      type,
      eventId: `e${events.length + 1}`,
      incidentId: "incident-1",
      organisationId: "org-1",
      sequence: events.length + 1,
      recordedAt: at(recordedSecond ?? 0),
      actor: actor ?? { kind: "system", id: "test" },
      source: "test",
      payload,
    };
    events.push(event);
    return event;
  };
  add("incident.opened", {
    title: "Test incident",
    vehicle: { label: "TEST 001", description: "White SUV" },
    expectedReportIntervalSeconds: INTERVAL,
  });
  const report = (deviceSecond, receiptSecond = deviceSecond, lon = 28.05) => ({
    deviceId: "tracker-1",
    deviceTimestamp: at(deviceSecond),
    serverReceiptTimestamp: at(receiptSecond),
    coordinates: [lon, -26.1],
    accuracyMetres: 10,
    headingDegrees: 90,
    speedKmh: 40,
  });
  const vehicle = (deviceSecond, receiptSecond = deviceSecond) =>
    add(
      "vehicle.device_report",
      report(deviceSecond, receiptSecond, 28.05 + deviceSecond / 1e4),
      {
        recordedSecond: receiptSecond,
        actor: { kind: "device", id: "tracker-1" },
      },
    );
  return { events, add, report, vehicle };
}

test("replay shows only reports received by the display time", () => {
  const log = logBuilder();
  log.vehicle(0);
  log.vehicle(5, 12); // produced at 5s, but the server only received it at 12s
  const before = projectIncident(log.events, at(10));
  assert.equal(before.lastConfirmedReport.deviceTimestamp, at(0));
  assert.equal(
    before.reportAgeSeconds,
    10,
    "age is display time minus device time",
  );
  const after = projectIncident(log.events, at(12));
  assert.equal(after.lastConfirmedReport.deviceTimestamp, at(5));
  assert.equal(after.lastConfirmedReport.serverReceiptTimestamp, at(12));
  assert.equal(after.reportAgeSeconds, 7);
});

test("signal loss keeps the last confirmed position and ages it", () => {
  const log = logBuilder();
  for (const second of [0, 5, 10]) log.vehicle(second);
  const lossAfter = 10 + INTERVAL * SIGNAL_LOSS_TOLERANCE;
  const connected = projectIncident(log.events, at(lossAfter));
  assert.equal(connected.connectivity, "connected");
  const lost = projectIncident(log.events, at(lossAfter + 1));
  assert.equal(lost.connectivity, "signal_lost");
  assert.deepEqual(lost.lastConfirmedReport, connected.lastConfirmedReport);
  assert.equal(lost.reportAgeSeconds, lossAfter + 1 - 10);
});

test("trails never join across missing reports; resumed reports start a new segment", () => {
  const log = logBuilder();
  for (const second of [0, 5, 10, 60, 65]) log.vehicle(second);
  const view = projectIncident(log.events, at(70));
  assert.equal(view.trail.length, 2);
  assert.deepEqual(
    view.trail.map((segment) => segment.reports.map((r) => r.deviceTimestamp)),
    [
      [at(0), at(5), at(10)],
      [at(60), at(65)],
    ],
  );
  assert.equal(view.connectivity, "connected");
});

test("a late-arriving report takes its place by device time", () => {
  const log = logBuilder();
  log.vehicle(0);
  log.vehicle(10);
  log.vehicle(5, 20); // delayed delivery of an earlier report
  const view = projectIncident(log.events, at(20));
  assert.equal(view.lastConfirmedReport.deviceTimestamp, at(10));
  assert.deepEqual(
    view.trail[0].reports.map((r) => r.deviceTimestamp),
    [at(0), at(5), at(10)],
  );
});

test("a sighting never moves the vehicle marker and appears once received", () => {
  const log = logBuilder();
  log.vehicle(0);
  log.add(
    "sighting.reported",
    {
      sightingId: "s1",
      reporter: { kind: "unit", unitId: "unit-1" },
      observedAt: at(40),
      approximateLocation: [28.07, -26.11],
      uncertaintyMetres: 75,
      description: "5th Street, heading north",
    },
    { recordedSecond: 42, actor: { kind: "unit", id: "unit-1" } },
  );
  assert.equal(projectIncident(log.events, at(41)).sightings.length, 0);
  const view = projectIncident(log.events, at(42));
  assert.equal(view.sightings.length, 1);
  assert.equal(view.sightings[0].observedAt, at(40));
  assert.equal(view.sightings[0].receivedAt, at(42));
  assert.deepEqual(view.lastConfirmedReport.coordinates, [28.05, -26.1]);
  assert.equal(view.connectivity, "signal_lost");
});

test("orders are acknowledged, and a new order replaces a unit's active order", () => {
  const log = logBuilder();
  const operator = { kind: "operator", id: "op-1", name: "Operator One" };
  log.add("unit.joined", { unitId: "unit-1", name: "Unit 01" });
  log.add(
    "unit.device_report",
    { ...log.report(1), unitId: "unit-1" },
    { recordedSecond: 1 },
  );
  const objective = {
    name: "5th Street × Park Lane",
    coordinates: [28.06, -26.1],
  };
  log.add(
    "order.issued",
    { orderId: "o1", unitId: "unit-1", objective },
    { recordedSecond: 2, actor: operator },
  );
  log.add(
    "order.acknowledged",
    { orderId: "o1" },
    { recordedSecond: 4, actor: { kind: "unit", id: "unit-1" } },
  );
  let view = projectIncident(log.events, at(4));
  assert.equal(view.units[0].activeOrder.status, "acknowledged");
  assert.equal(view.units[0].activeOrder.issuedBy, "Operator One");
  assert.equal(view.units[0].reportAgeSeconds, 3);
  log.add(
    "order.issued",
    { orderId: "o2", unitId: "unit-1", objective },
    { recordedSecond: 9, actor: operator },
  );
  view = projectIncident(log.events, at(9));
  assert.equal(view.units[0].activeOrder.orderId, "o2");
  assert.equal(
    view.orders.find((order) => order.orderId === "o1").status,
    "cancelled",
  );
});

test("a log must start with incident.opened", () => {
  assert.throws(() => projectIncident([], at(0)), /incident\.opened/);
});

test("trail segments split exactly beyond the tolerance", () => {
  const report = (second) => ({
    deviceId: "d",
    deviceTimestamp: at(second),
    serverReceiptTimestamp: at(second),
    coordinates: [0, 0],
    accuracyMetres: 5,
    headingDegrees: null,
    speedKmh: null,
  });
  const limit = INTERVAL * SIGNAL_LOSS_TOLERANCE;
  assert.equal(trailSegments([report(0), report(limit)], INTERVAL).length, 1);
  assert.equal(
    trailSegments([report(0), report(limit + 1)], INTERVAL).length,
    2,
  );
});
