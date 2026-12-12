import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { build } from "esbuild";

const compiled = await build({
  stdin: {
    contents:
      'export * from "./packages/core/src/ranking.ts"; export * from "./packages/core/src/coordination.ts"; export * from "./packages/core/src/scenarioAnalysis.ts";',
    resolveDir: process.cwd(),
    sourcefile: "ranking-test-entry.ts",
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
const model = JSON.parse(
  readFileSync("packages/core/src/generated/ranking-model.v3.json", "utf8"),
);
const run = {
  id: "test",
  name: "test",
  seed: 27,
  actions: [],
  outages: [],
};

test("ranker uses only operator-visible input and excludes unavailable units", () => {
  const snapshot = source.snapshot(65, run);
  const visible = {
    displaySecond: snapshot.displaySecond,
    displayTimestamp: snapshot.displayTimestamp,
    reportAgeSeconds: snapshot.reportAgeSeconds,
    connectivity: snapshot.connectivity,
    lastConfirmedReport: snapshot.lastConfirmedReport,
    units: snapshot.units,
    objectives: snapshot.objectives,
    assignedUnitIds: snapshot.assignedUnitIds,
    unitObjectives: snapshot.unitObjectives,
    observations: snapshot.observations,
    trafficSegments: snapshot.trafficSegments,
  };
  assert.deepEqual(
    engine.rankingCandidates(snapshot, graph),
    engine.rankingCandidates(visible, graph),
  );
  assert.deepEqual(
    engine.rankingCandidates(visible, graph),
    engine.rankingCandidates(
      {
        ...visible,
        hiddenVehiclePosition: [0, 0],
        futureTraffic: [2, 2, 2],
        internalBranchScores: [100],
        unitStatuses: { "unit-1": "on_post" },
      },
      graph,
    ),
  );
  const missing = {
    ...visible,
    units: visible.units.map((unit) =>
      unit.unitId === "unit-2" ? { ...unit, currentReport: null } : unit,
    ),
  };
  assert(
    engine
      .rankingCandidates(missing, graph)
      .every((candidate) => candidate.unitId !== "unit-2"),
  );
  const estimatedUnit = {
    ...visible,
    units: visible.units.map((unit) =>
      unit.unitId === "unit-2"
        ? {
            ...unit,
            currentReport: { ...unit.currentReport, kind: "estimate" },
          }
        : unit,
    ),
  };
  assert(
    engine
      .rankingCandidates(estimatedUnit, graph)
      .every((candidate) => candidate.unitId !== "unit-2"),
  );
  const staleUnit = {
    ...visible,
    units: visible.units.map((unit) =>
      unit.unitId === "unit-2"
        ? {
            ...unit,
            currentReport: {
              ...unit.currentReport,
              deviceTimestamp: source.snapshot(0, run).displayTimestamp,
              serverReceiptTimestamp: source.snapshot(0, run).displayTimestamp,
            },
          }
        : unit,
    ),
  };
  assert(
    engine
      .rankingCandidates(staleUnit, graph)
      .every((candidate) => candidate.unitId !== "unit-2"),
  );
  assert.equal(engine.adviceEligibility(snapshot), true);
  assert.equal(
    engine.adviceEligibility({
      ...visible,
      lastConfirmedReport: {
        ...visible.lastConfirmedReport,
        kind: "estimate",
      },
    }),
    false,
  );
  assert.equal(
    engine.adviceEligibility(
      source.snapshot(95, { ...run, outages: [{ start: 45, end: 105 }] }),
    ),
    false,
  );
});

test("versioned model scores deterministically and rejects feature drift", () => {
  const candidate = engine.rankingCandidates(source.snapshot(0, run), graph)[0];
  const score = engine.modelScore(model, candidate);
  assert(Number.isFinite(score));
  assert.equal(score, engine.modelScore(model, candidate));
  const probability = engine.modelProbability(model, candidate);
  assert(probability >= 0 && probability <= 1);
  assert.throws(() =>
    engine.modelScore({ ...model, version: "unknown" }, candidate),
  );
});

test("Unit 03's zero-second Sandton Drive route starts at that junction", () => {
  const scenario = {
    ...run,
    seed: 273,
    actions: [
      {
        id: "prior-273",
        second: 0,
        unitId: "unit-3",
        objectiveId: "junction-3",
        kind: "assign",
      },
    ],
  };
  const view = source.snapshot(0, scenario);
  const junction = view.objectives.find((item) => item.id === "junction-8");
  const unit = view.units.find((item) => item.unitId === "unit-3");
  assert.deepEqual(unit.currentReport.coordinates, junction.coordinates);
  const candidate = engine
    .rankingCandidates(view, graph)
    .find(
      (item) => item.unitId === "unit-3" && item.objectiveId === "junction-8",
    );
  assert.equal(candidate.action, "retask");
  assert.equal(candidate.trafficRouteSeconds, 0);
  assert.equal(candidate.features[0], 0);
});

test("Scenario analysis shows distinct baseline alternatives and checks current replay state", () => {
  const view = source.snapshot(0, run);
  const options = engine.baselineAlternatives(view, graph);
  assert(options.length > 0 && options.length <= 3);
  assert.equal(
    new Set(options.map((item) => item.unitId)).size,
    options.length,
  );
  assert(
    options.every(
      (item) =>
        item.baselineScore ===
        engine
          .rankingCandidates(view, graph)
          .find(
            (candidate) =>
              candidate.unitId === item.unitId &&
              candidate.objectiveId === item.objectiveId,
          ).baselineScore,
    ),
  );
  const review = engine.createScenarioReview(view, options[0], run.id);
  assert.equal(
    engine.revalidateScenarioReview(review, view, graph, run.id).status,
    "current",
  );
  assert.equal(
    engine.revalidateScenarioReview(
      review,
      source.snapshot(1, run),
      graph,
      run.id,
    ).status,
    "refreshed",
  );
  const travelOption = engine
    .rankingCandidates(view, graph)
    .find((candidate) => candidate.trafficRouteSeconds > 0);
  assert(travelOption);
  const travelReview = engine.createScenarioReview(view, travelOption, run.id);
  const destination = view.objectives.find(
    (objective) => objective.id === travelOption.objectiveId,
  );
  const movedUnit = {
    ...view,
    units: view.units.map((unit) =>
      unit.unitId === travelOption.unitId
        ? {
            ...unit,
            currentReport: {
              ...unit.currentReport,
              coordinates: destination.coordinates,
            },
          }
        : unit,
    ),
  };
  const movedReview = engine.revalidateScenarioReview(
    travelReview,
    movedUnit,
    graph,
    run.id,
  );
  assert.equal(movedReview.status, "refreshed");
  assert.equal(movedReview.review.candidate.trafficRouteSeconds, 0);
  assert.equal(
    engine.revalidateScenarioReview(review, view, graph, "other-run").status,
    "refreshed",
  );
  assert.equal(
    engine.revalidateScenarioReview(
      review,
      {
        ...view,
        trafficSegments: view.trafficSegments.map((segment) => ({
          ...segment,
          level: 2,
        })),
      },
      graph,
      run.id,
    ).status,
    "refreshed",
  );
  assert.equal(
    engine.revalidateScenarioReview(
      review,
      {
        ...view,
        objectives: view.objectives.map((objective) =>
          objective.id === options[0].objectiveId
            ? { ...objective, name: `${objective.name} updated` }
            : objective,
        ),
      },
      graph,
      run.id,
    ).status,
    "refreshed",
  );
  assert.equal(
    engine.revalidateScenarioReview(
      review,
      {
        ...view,
        units: view.units.map((unit) =>
          unit.unitId === options[0].unitId
            ? { ...unit, currentReport: null }
            : unit,
        ),
      },
      graph,
      run.id,
    ).status,
    "unavailable",
  );
  assert.equal(
    engine.baselineAlternatives(
      source.snapshot(86, { ...run, seed: 27 }),
      graph,
    ).length,
    0,
  );
});
