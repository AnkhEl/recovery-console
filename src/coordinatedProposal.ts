import type { Coordinates } from "./model";
import type {
  CoordinationGraph,
  CoordinationSnapshot,
  ScenarioRun,
} from "./coordination";
import { currentTrafficRoutes } from "./ranking";
import {
  assessOperatorPlan,
  planBaseRun,
  type PlanChoice,
  type PlanReview,
} from "./operatorPlan";
import { distance, DURATION } from "./scenario";
import { validUnitPosition } from "./unitPosition";

export type ProposalRoute = {
  unitId: string;
  unitName: string;
  objectiveId: string;
  objectiveName: string;
  role: string;
  previewKind: "proposal" | "draft";
  etaSeconds: number;
  coordinates: Coordinates[];
};

export type CoordinatedProposal = {
  choices: PlanChoice[];
  routes: ProposalRoute[];
  review: PlanReview;
  evidence: string;
  explanation: string;
  signalLost: boolean;
  vehicleReportAgeSeconds: number;
  evidenceAgeSeconds: number | null;
};

type Candidate = {
  unitId: string;
  unitName: string;
  objectiveId: string;
  objectiveName: string;
  routeSeconds: number;
  route: Coordinates[];
  approaches: string[];
  evidenceStrength: number;
  score: number;
};

const freshUnitReport = (
  unit: CoordinationSnapshot["units"][number],
  displayMillis: number,
) => {
  const report = unit.currentReport;
  if (!report || !validUnitPosition(unit)) return false;
  const produced = Date.parse(report.deviceTimestamp);
  const received = Date.parse(report.serverReceiptTimestamp);
  return (
    report.kind === "confirmed_device_report" &&
    Number.isFinite(produced) &&
    Number.isFinite(received) &&
    produced <= received &&
    received <= displayMillis &&
    (displayMillis - produced) / 1000 <= 10
  );
};

// This proposes useful junction posts from information already delivered to
// the operator. It never runs the simulator forward or reads vehicle motion.
export function coordinatedResponseProposal(
  view: CoordinationSnapshot,
  graph: CoordinationGraph,
  run: ScenarioRun,
): CoordinatedProposal | null {
  const now = Date.parse(view.displayTimestamp);
  const report = view.lastConfirmedReport;
  const reportTime = Date.parse(report.deviceTimestamp);
  const receiptTime = Date.parse(report.serverReceiptTimestamp);
  const validVehicleReport =
    report.kind === "confirmed_device_report" &&
    reportTime <= receiptTime &&
    receiptTime <= now &&
    view.reportAgeSeconds >= 0;
  if (!validVehicleReport) return null;

  const latestMobile = view.mobileObservations
    .filter((item) => item.availableSecond <= view.displaySecond)
    .sort((a, b) => b.availableSecond - a.availableSecond)[0];
  const latestPosted = view.observations
    .filter((item) => item.availableSecond <= view.displaySecond)
    .sort((a, b) => b.availableSecond - a.availableSecond)[0];
  const recentMobile =
    latestMobile && view.displaySecond - latestMobile.availableSecond <= 20
      ? latestMobile
      : null;
  const recentPosted =
    latestPosted && view.displaySecond - latestPosted.availableSecond <= 20
      ? latestPosted
      : null;
  if (view.reportAgeSeconds > 45 && !recentMobile && !recentPosted) return null;

  const deadline = Math.min(view.displaySecond + 90, DURATION);
  const validEdgeIds = new Set(graph.edges.map((edge) => edge.id));
  const edgeNames = new Map(graph.edges.map((edge) => [edge.id, edge.name]));
  const candidates: Candidate[] = [];
  for (const unit of view.units) {
    if (!freshUnitReport(unit, now)) continue;
    if (
      run.actions.some(
        (order) =>
          order.second === view.displaySecond && order.unitId === unit.unitId,
      )
    )
      continue;
    const routes = currentTrafficRoutes(
      graph,
      unit.currentReport!.coordinates,
      view.objectives,
      view.trafficSegments,
    );
    for (const objective of view.objectives) {
      if (view.unitObjectives[unit.unitId]?.id === objective.id) continue;
      const route = routes.get(objective.id);
      if (
        !route ||
        route.seconds < 8 ||
        Math.ceil(view.displaySecond + route.seconds + 5) > deadline
      )
        continue;
      const approaches = (objective.visibleApproachEdgeIds ?? []).filter((id) =>
        validEdgeIds.has(id),
      );
      const incomingNames = new Set(approaches.map((id) => edgeNames.get(id)));
      const mobileMatch = Boolean(
        recentMobile && incomingNames.has(recentMobile.roadName),
      );
      const postedMatch = Boolean(
        recentPosted && incomingNames.has(recentPosted.approachName),
      );
      const evidenceStrength =
        (mobileMatch ? 1.7 : 0) + (postedMatch ? 1.4 : 0);
      const gpsReliability = Math.max(0, 1 - view.reportAgeSeconds / 45);
      const gpsDistance = distance(report.coordinates, objective.coordinates);
      // A configured approach count alone is insufficient evidence for a
      // remote junction. A fresh report supports only nearby alternatives.
      if (
        !(gpsReliability > 0 && gpsDistance <= 200) &&
        !mobileMatch &&
        !postedMatch
      )
        continue;
      const gpsContext = gpsReliability * Math.max(0, 1 - gpsDistance / 650);
      candidates.push({
        unitId: unit.unitId,
        unitName: unit.unitName,
        objectiveId: objective.id,
        objectiveName: objective.name,
        routeSeconds: route.seconds,
        route: route.coordinates,
        approaches,
        evidenceStrength,
        score:
          evidenceStrength +
          gpsContext * 1.3 +
          approaches.length * 0.16 -
          route.seconds / 85 -
          (view.unitObjectives[unit.unitId] ? 0.35 : 0),
      });
    }
  }

  const incumbent = new Map(
    view.units.flatMap((unit) => {
      const objective = view.unitObjectives[unit.unitId];
      if (!objective) return [];
      const confirmed =
        freshUnitReport(unit, now) &&
        distance(unit.currentReport!.coordinates, objective.coordinates) <= 20;
      return [
        [
          unit.unitId,
          {
            approaches: (objective.visibleApproachEdgeIds ?? []).filter((id) =>
              validEdgeIds.has(id),
            ),
            confirmed,
          },
        ] as const,
      ];
    }),
  );
  const selectionScore = (selected: readonly Candidate[]) => {
    const targetEdges = selected.flatMap((item) => item.approaches);
    const targetSet = new Set(targetEdges);
    const selectedUnitIds = new Set(selected.map((item) => item.unitId));
    const retained = new Set(
      [...incumbent.entries()]
        .filter(([id]) => !selectedUnitIds.has(id))
        .flatMap(([, post]) => post.approaches),
    );
    const before = new Set(
      [...incumbent.values()].flatMap((post) => post.approaches),
    );
    const after = new Set([...retained, ...targetSet]);
    const gained = [...after].filter((id) => !before.has(id)).length;
    const lost = [...before].filter((id) => !after.has(id));
    const lostConfirmed = lost.filter((edgeId) =>
      [...incumbent.entries()].some(
        ([unitId, post]) =>
          selectedUnitIds.has(unitId) &&
          post.confirmed &&
          post.approaches.includes(edgeId),
      ),
    ).length;
    return (
      selected.reduce((sum, item) => sum + item.score, 0) +
      gained * 0.5 -
      (targetEdges.length - targetSet.size) * 0.9 -
      lostConfirmed * 1.8 -
      (lost.length - lostConfirmed) * 0.7
    );
  };
  const selected: Candidate[] = [];
  while (true) {
    const currentScore = selectionScore(selected);
    const options = candidates
      .filter(
        (item) =>
          !selected.some(
            (chosen) =>
              chosen.unitId === item.unitId ||
              chosen.objectiveId === item.objectiveId,
          ),
      )
      .map((item) => ({
        item,
        gain: selectionScore([...selected, item]) - currentScore,
      }))
      .sort(
        (a, b) =>
          b.gain - a.gain ||
          a.item.unitId.localeCompare(b.item.unitId) ||
          a.item.objectiveId.localeCompare(b.item.objectiveId),
      );
    if (!options.length || options[0].gain <= 0.75) break;
    selected.push(options[0].item);
  }
  if (!selected.length) return null;
  const ordered = [...selected].sort(
    (a, b) =>
      b.evidenceStrength - a.evidenceStrength ||
      b.score - a.score ||
      a.unitId.localeCompare(b.unitId),
  );
  const choices: PlanChoice[] = ordered.map((item) => ({
    unitId: item.unitId,
    objectiveId: item.objectiveId,
  }));
  const draft = {
    runId: run.id,
    second: view.displaySecond,
    name: `Coordinated response ${view.displaySecond}s`,
    choices,
    revisionPlanId: null,
  };
  const review = assessOperatorPlan(
    view,
    graph,
    draft,
    planBaseRun(run, view.displaySecond, null),
  );
  if (review.issues.length) return null;
  const routes = ordered.map((item, index) => ({
    unitId: item.unitId,
    unitName: item.unitName,
    objectiveId: item.objectiveId,
    objectiveName: item.objectiveName,
    role:
      index === 0
        ? item.evidenceStrength > 0
          ? ("Sighting-corridor post" as const)
          : ("Report-adjacent post" as const)
        : ("Complementary approach post" as const),
    previewKind: "proposal" as const,
    etaSeconds: item.routeSeconds,
    coordinates: item.route,
  }));
  const approachRoads = ordered.map((item) =>
    [...new Set(item.approaches.map((id) => edgeNames.get(id)))].join(" / "),
  );
  const evidence = recentMobile
    ? `Mobile sighting on ${recentMobile.roadName}, observed ${recentMobile.observedSecond}s and available ${recentMobile.availableSecond}s into replay; approximate corridor only.`
    : recentPosted
      ? `Posted-junction sighting of ${recentPosted.approachName}, observed ${recentPosted.observedSecond}s and available ${recentPosted.availableSecond}s into replay; approximate approach only.`
      : `Last confirmed vehicle device report is ${view.reportAgeSeconds}s old; no recent unit sighting is available.`;
  return {
    choices,
    routes,
    review,
    evidence,
    explanation: `${ordered.map((item, index) => `${item.unitName} would post for configured ${approachRoads[index]} approaches`).join("; ")}. Together they gain ${review.coverage.gained.length} directed approaches, overlap on ${review.coverage.targetOverlap.length}, and relinquish ${review.coverage.lostConfirmed.length} confirmed plus ${review.coverage.lostUncertain.length} uncertain post approaches. Configured coverage does not show where the vehicle will travel; no post promises a sighting.`,
    signalLost: view.connectivity === "signal_lost",
    vehicleReportAgeSeconds: view.reportAgeSeconds,
    evidenceAgeSeconds: recentMobile
      ? view.displaySecond - recentMobile.availableSecond
      : recentPosted
        ? view.displaySecond - recentPosted.availableSecond
        : null,
  };
}
