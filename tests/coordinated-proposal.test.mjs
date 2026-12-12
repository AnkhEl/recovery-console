import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { build } from "esbuild";

const compiled = await build({
  stdin: {
    contents:
      'export * from "./packages/core/src/coordination.ts"; export * from "./packages/core/src/coordinatedProposal.ts"; export * from "./packages/core/src/operatorPlan.ts"; export * from "./packages/core/src/sightLines.ts"; export * from "./packages/core/src/ranking.ts";',
    resolveDir: process.cwd(),
    sourcefile: "coordinated-proposal-entry.ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const engine = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`
);
const graph = new engine.CoordinationGraph(
  JSON.parse(readFileSync("apps/web/public/coordination-graph.json", "utf8")),
);
const source = new engine.CoordinatedIncidentSource(graph);
const run = (seed) => ({
  id: "original",
  name: "Original run",
  seed,
  actions: [],
  outages: [],
});

test("multi-destination current-traffic search preserves route ETAs", () => {
  const view = source.snapshot(0, run(2));
  for (const unit of view.units) {
    const routes = engine.currentTrafficRoutes(
      graph,
      unit.currentReport.coordinates,
      view.objectives,
      view.trafficSegments,
    );
    for (const objective of view.objectives) {
      const single = engine.currentTrafficRoute(
        graph,
        unit.currentReport.coordinates,
        objective,
        view.trafficSegments,
      );
      assert.equal(routes.get(objective.id)?.seconds, single.seconds);
    }
  }
});

test("seed 2 proposal is inert and selects eligible useful roles", () => {
  const original = run(2);
  const view = source.snapshot(0, original);
  const before = JSON.stringify(view);
  const proposal = engine.coordinatedResponseProposal(view, graph, original);
  assert(proposal);
  assert(proposal.routes.length > 0);
  assert(proposal.routes.length <= view.units.length);
  assert.equal(
    new Set(proposal.routes.map((item) => item.unitId)).size,
    proposal.routes.length,
  );
  assert.equal(
    new Set(proposal.routes.map((item) => item.objectiveId)).size,
    proposal.routes.length,
  );
  assert(proposal.routes.every((item) => item.etaSeconds >= 8));
  assert(proposal.routes.every((item) => item.coordinates.length >= 2));
  assert.equal(proposal.review.issues.length, 0);
  assert.equal(proposal.review.coverage.lostConfirmed.length, 0);
  assert.equal(proposal.review.coverage.targetOverlap.length, 0);
  assert.equal(JSON.stringify(view), before);
  assert.deepEqual(original.actions, []);
  const ordered = engine.linkedPlanOrders(proposal.review.items, 0, "p", "p");
  assert.deepEqual(
    ordered.map((item) => item.unitId),
    proposal.routes.map((item) => item.unitId).sort(),
  );
  const planned = source.snapshot(90, { ...original, actions: ordered });
  const duringLoss = source.snapshot(61, { ...original, actions: ordered });
  assert.equal(duringLoss.connectivity, "signal_lost");
  assert.equal(duringLoss.lastConfirmedReport.id, "vehicle-55");
  assert.equal(duringLoss.observations.at(-1)?.availableSecond, 61);
  const control = source.snapshot(90, original);
  assert.deepEqual(
    engine
      .comparisonObservations(planned, 0, 90)
      .map((item) => [item.source, item.observedSecond, item.availableSecond]),
    [
      ["posted", 42, 44],
      ["posted", 59, 61],
    ],
  );
  assert.deepEqual(engine.comparisonObservations(control, 0, 90), []);
});

test("seed 27 proposal can be reviewed without implying a future sighting", () => {
  const original = run(27);
  const proposal = engine.coordinatedResponseProposal(
    source.snapshot(0, original),
    graph,
    original,
  );
  assert(proposal);
  assert(proposal.routes.every((item) => item.objectiveId !== "junction-6"));
  const orders = engine.linkedPlanOrders(proposal.review.items, 0, "p", "p");
  assert.deepEqual(
    engine.comparisonObservations(
      source.snapshot(90, { ...original, actions: orders }),
      0,
      90,
    ),
    [],
  );
});

test("traffic and a confirmed incumbent order change the proposal and account for post losses", () => {
  const original = run(2);
  const initial = source.snapshot(0, original);
  const first = engine.coordinatedResponseProposal(initial, graph, original);
  assert(first);
  const congested = {
    ...initial,
    trafficSegments: initial.trafficSegments.map((segment) => ({
      ...segment,
      level: 2,
    })),
  };
  const updated = engine.coordinatedResponseProposal(
    congested,
    graph,
    original,
  );
  assert(updated);
  assert.notDeepEqual(updated.choices, first.choices);
  assert.notEqual(updated.review.basis, first.review.basis);

  const posted = {
    ...original,
    actions: [
      {
        id: "unit-2-post",
        second: 0,
        unitId: "unit-2",
        kind: "assign",
        objectiveId: "junction-7",
      },
    ],
  };
  const retask = engine.coordinatedResponseProposal(
    source.snapshot(10, posted),
    graph,
    posted,
  );
  assert(retask);
  assert.match(
    retask.explanation,
    new RegExp(
      `relinquish ${retask.review.coverage.lostConfirmed.length} confirmed`,
    ),
  );
  assert(
    retask.routes.every(
      (route) =>
        route.unitId !== "unit-2" ||
        retask.review.items.some(
          (item) => item.unitId === "unit-2" && item.relinquishedPostName,
        ),
    ),
  );
  const duringLoss = source.snapshot(63, posted);
  const outageProposal = engine.coordinatedResponseProposal(
    duringLoss,
    graph,
    posted,
  );
  assert(outageProposal);
  assert.equal(outageProposal.signalLost, true);
  assert.equal(duringLoss.lastConfirmedReport.id, "vehicle-55");
  assert.equal("vehicleCoordinates" in outageProposal, false);
});

test("available mobile evidence changes review basis without exposing hidden GPS", () => {
  const fixture = new engine.CoordinatedIncidentSource(
    graph,
    new Set(),
    engine.sightLineDataset(),
    "oncoming-clear",
  );
  const ordered = {
    ...run(4),
    actions: [
      {
        id: "u2-park",
        second: 0,
        unitId: "unit-2",
        kind: "assign",
        objectiveId: "junction-1",
      },
    ],
  };
  const before = fixture.snapshot(5, ordered);
  const available = fixture.snapshot(10, ordered);
  assert.equal(before.mobileObservations.length, 0);
  assert.equal(available.mobileObservations[0].availableSecond, 6);
  assert.equal(available.lastConfirmedReport.id, "vehicle-0");
  const proposal = engine.coordinatedResponseProposal(
    available,
    graph,
    ordered,
  );
  assert(proposal);
  assert.match(proposal.evidence, /Mobile sighting on Park Lane/);
  assert.equal(proposal.routes[0].role, "Sighting-corridor post");
  assert.match(proposal.review.basis, /mobile-observation-unit-2/);
  assert.equal("vehicleCoordinates" in available.mobileObservations[0], false);
  const modified = {
    ...available,
    mobileObservations: [],
  };
  assert.notEqual(
    engine.coordinatedResponseProposal(modified, graph, ordered)?.review.basis,
    proposal.review.basis,
  );
});

test("comparison distinguishes a mobile control sighting from no-sighting plan", () => {
  const original = run(10);
  const proposal = engine.coordinatedResponseProposal(
    source.snapshot(0, original),
    graph,
    original,
  );
  assert(proposal);
  const orders = engine.linkedPlanOrders(proposal.review.items, 0, "p", "p");
  assert.deepEqual(
    engine
      .comparisonObservations(source.snapshot(90, original), 0, 90)
      .map((item) => [
        item.source,
        item.encounterType,
        item.observedSecond,
        item.availableSecond,
      ]),
    [["mobile", "following", 88, 90]],
  );
  assert.deepEqual(
    engine.comparisonObservations(
      source.snapshot(90, { ...original, actions: orders }),
      0,
      90,
    ),
    [],
  );
});
