// Coordinated interception v1: escape routes, legal unit routing, and
// coordinated assignment across different escape routes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { build } from "esbuild";

const compiled = await build({
  stdin: {
    contents: `export { interceptionPlan } from "./packages/core/src/interception/plan.ts";
      export { RoadNetwork } from "./packages/core/src/routing/roadNetwork.ts";`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const { interceptionPlan, RoadNetwork } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`
);

// A fork about 100 m per 0.001°: the vehicle drives east to junction J, which
// branches north and south; each branch reaches another junction (N2 / S2).
const NODES = {
  V0: [28.0, -26.1],
  V1: [28.002, -26.1],
  J: [28.004, -26.1],
  N1: [28.004, -26.098],
  N2: [28.004, -26.096],
  N3: [28.006, -26.096],
  N4: [28.002, -26.096],
  S1: [28.004, -26.102],
  S2: [28.004, -26.104],
  S3: [28.006, -26.104],
  S4: [28.002, -26.104],
  // Long roads onward (about 3 km), so no sampled route turns back in time.
  N3F: [28.036, -26.096],
  N4F: [27.972, -26.096],
  S3F: [28.036, -26.104],
  S4F: [27.972, -26.104],
};
function network({ northOneWayTowardsJ = false } = {}) {
  const twoWay = [
    ["V0", "V1"],
    ["V1", "J"],
    ["J", "S1"],
    ["S1", "S2"],
    ["S2", "S3"],
    ["S2", "S4"],
    ["N1", "N2"],
    ["N2", "N3"],
    ["N2", "N4"],
    ["N3", "N3F"],
    ["N4", "N4F"],
    ["S3", "S3F"],
    ["S4", "S4F"],
  ];
  const edges = twoWay.flatMap(([a, b]) => [
    [a, b, `${a}-${b} Road`, 40],
    [b, a, `${a}-${b} Road`, 40],
  ]);
  edges.push(["N1", "J", "J-N1 Road", 40]);
  if (!northOneWayTowardsJ) edges.push(["J", "N1", "J-N1 Road", 40]);
  return new RoadNetwork({
    nodes: Object.entries(NODES).map(([id, [lon, lat]]) => [id, lon, lat]),
    edges,
  });
}

const report = (coordinates, heading, speed) => ({
  deviceId: "tracker",
  deviceTimestamp: "2026-12-13T10:00:00.000Z",
  serverReceiptTimestamp: "2026-12-13T10:00:00.500Z",
  coordinates,
  accuracyMetres: 10,
  headingDegrees: heading,
  speedKmh: speed,
});
const unit = (unitId, coordinates) => ({
  unitId,
  name: unitId,
  lastConfirmedReport: report(coordinates, null, 0),
  reportAgeSeconds: 2,
  activeOrder: null,
});
const view = ({ age = 1, units }) => ({
  incidentId: "inc",
  status: "open",
  vehicleLabel: "TEST",
  lastConfirmedReport: report(NODES.V0, 90, 50),
  reportAgeSeconds: age,
  connectivity: age > 15 ? "signal_lost" : "connected",
  units,
  orders: [],
  sightings: [],
  trail: [],
  events: [],
});
const NEAR_N = [28.006, -26.0955];
const NEAR_S = [28.006, -26.1045];

test("two units close off the two different escape branches", () => {
  const plan = interceptionPlan(
    view({ units: [unit("north", NEAR_N), unit("south", NEAR_S)] }),
    network(),
  );
  assert.equal(plan.status, "ready");
  const targets = Object.fromEntries(
    plan.recommendations.map((r) => [r.unitId, r.target.nodeId]),
  );
  assert.deepEqual(targets, { north: "N2", south: "S2" });
  assert.ok(plan.coverage > 0.9, `coverage ${plan.coverage}`);
  for (const r of plan.recommendations) {
    assert.ok(
      r.unitEtaSeconds + 10 <= r.vehicleEarliestSeconds,
      "unit arrives first, with margin",
    );
    assert.ok(r.route.length >= 2);
  }
  assert.equal(plan.recommendations[0].role, "Cut off ahead");
});

test("one unit covers only one branch; coverage says so", () => {
  const plan = interceptionPlan(
    view({ units: [unit("north", NEAR_N)] }),
    network(),
  );
  assert.equal(plan.recommendations.length, 1);
  assert.equal(plan.recommendations[0].target.nodeId, "N2");
  assert.ok(
    plan.coverage > 0.25 && plan.coverage < 0.75,
    `coverage ${plan.coverage}`,
  );
});

test("one-way streets: the vehicle cannot escape the wrong way up a one-way", () => {
  const plan = interceptionPlan(
    view({ units: [unit("north", NEAR_N), unit("south", NEAR_S)] }),
    network({ northOneWayTowardsJ: true }),
  );
  assert.ok(
    !plan.recommendations.some((r) => r.target.nodeId === "N2"),
    "north branch is not an escape",
  );
  assert.ok(
    plan.recommendations.some(
      (r) => r.unitId === "south" && r.target.nodeId === "S2",
    ),
  );
  assert.ok(plan.coverage > 0.9);
});

test("during signal loss, junctions the vehicle may already have passed are not offered", () => {
  const plan = interceptionPlan(
    view({ age: 70, units: [unit("north", NEAR_N), unit("south", NEAR_S)] }),
    network(),
  );
  assert.equal(plan.status, "ready");
  assert.equal(plan.recommendations.length, 0);
  assert.ok(plan.unassigned.length === 2);
});

test("too old a report gives no plan, with the reason", () => {
  const plan = interceptionPlan(
    view({ age: 400, units: [unit("north", NEAR_N)] }),
    network(),
  );
  assert.equal(plan.status, "unavailable");
  assert.match(plan.reason, /too old/);
});

test("the same inputs give the same plan", () => {
  const input = view({ units: [unit("north", NEAR_N), unit("south", NEAR_S)] });
  assert.deepEqual(
    interceptionPlan(input, network()),
    interceptionPlan(input, network()),
  );
});

test("on the real Sandton road network, recommended routes are legal", () => {
  const file = JSON.parse(
    readFileSync("apps/web/public/coordination-graph.json", "utf8"),
  );
  const net = new RoadNetwork(file);
  const directed = new Set(net.edges.map((e) => `${e.from}:${e.to}`));
  const nodeAt = new Map([...net.nodes].map(([id, c]) => [c.join(","), id]));
  const roads = net.edges.filter(
    (e) => e.speedKmh >= 40 && e.lengthMetres > 60,
  );
  const vehicleEdge = roads[Math.floor(roads.length / 2)];
  const vehicleAt = net.coordinates(vehicleEdge.from);
  const live = view({ units: [] });
  live.lastConfirmedReport = report(vehicleAt, vehicleEdge.bearing, 45);
  const nodes = [...net.nodes.values()];
  live.units = [0.2, 0.5, 0.8].map((f, i) =>
    unit(`unit-${i + 1}`, nodes[Math.floor(nodes.length * f)]),
  );
  const plan = interceptionPlan(live, net);
  assert.equal(plan.status, "ready");
  assert.ok(plan.escapeEdges.length > 0);
  for (const r of plan.recommendations) {
    // After the unit's own position, every step is along a legal directed edge.
    const ids = r.route.slice(1).map((c) => nodeAt.get(c.join(",")));
    for (let i = 1; i < ids.length; i++)
      assert.ok(
        directed.has(`${ids[i - 1]}:${ids[i]}`),
        `illegal step ${ids[i - 1]} -> ${ids[i]}`,
      );
  }
});
