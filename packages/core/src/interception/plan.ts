// Coordinated interception, version 1: recommend a cut-off junction and route
// for each unit so that, together, the units close off as many of the
// vehicle's likely escape routes as possible ("the ghosts trap Pac-Man").
//
// How it works, and what it is not:
// - It samples plausible escape routes from the vehicle's LAST CONFIRMED
//   report on the road network: legal directions only (one-way streets
//   respected), preferring to continue straight and faster roads, with the
//   fleeing vehicle assumed faster than normal traffic.
// - A unit can cut off a route at a junction only if it can legally reach the
//   junction before the vehicle could, with a safety margin.
// - Units are assigned greedily: each next unit takes the junction that cuts
//   off the most routes not already covered, so units spread across different
//   escape routes instead of converging on one.
// - It is an ESTIMATE. It does not know the driver's intent or live traffic
//   (road speeds only), and it never moves the vehicle marker. Operators
//   decide; a recommendation becomes an order only when an operator issues it.
// - It positions units ahead of the vehicle (interception and containment),
//   so fewer units need to chase it directly. Pursuit itself is for crews
//   under their organisation's pursuit policy; this plan does not direct it.
import { formatAge } from "../format";
import type { Coordinates } from "../model";
import type { IncidentView } from "../incident/projection";
import {
  metresBetween,
  turnAngle,
  type Placement,
  type RoadEdge,
  type RoadNetwork,
} from "../routing/roadNetwork";

export const INTERCEPTION_SETTINGS = {
  /** Escape routes sampled per plan. */
  samples: 400,
  /** How far ahead (seconds after now) escape routes are followed. */
  horizonSeconds: 180,
  /** A fleeing vehicle is assumed this much faster than typical road speed. */
  vehicleSpeedFactor: 1.25,
  /** Units are assumed to drive at typical road speed. */
  unitSpeedFactor: 1,
  /** A unit must be in place at least this long before the vehicle could be. */
  safetyMarginSeconds: 10,
  /** No plan from a vehicle report older than this. */
  maxReportAgeSeconds: 150,
  /** Units whose own position report is older than this are left out. */
  maxUnitReportAgeSeconds: 30,
  /** Stop assigning when the next unit would add less than this share. */
  minimumGain: 0.03,
} as const;

export type UnitRecommendation = {
  unitId: string;
  unitName: string;
  role: "Cut off ahead" | "Close alternative route";
  target: { nodeId: string; name: string; coordinates: Coordinates };
  /** The unit's legal route to the target, from its last confirmed report. */
  route: Coordinates[];
  unitEtaSeconds: number;
  /** Earliest the vehicle could reach the target on a covered route, from now. */
  vehicleEarliestSeconds: number;
  /** Share of all sampled escape routes this unit closes off (0–1). */
  share: number;
  /** True when the unit's active order is already for this junction. */
  alreadyOrdered: boolean;
};

export type EscapeEdge = {
  from: Coordinates;
  to: Coordinates;
  /** Share of sampled escape routes using this road segment (0–1). */
  share: number;
};

export type InterceptionPlan =
  | {
      status: "ready";
      recommendations: UnitRecommendation[];
      /** Share of sampled escape routes closed off by all recommendations. */
      coverage: number;
      escapeEdges: EscapeEdge[];
      basedOn: {
        reportAgeSeconds: number;
        signalLost: boolean;
        horizonSeconds: number;
      };
      /** Units left out, and why. */
      unassigned: { unitId: string; unitName: string; reason: string }[];
    }
  | { status: "unavailable"; reason: string };

/** Deterministic random numbers, so the same inputs give the same plan. */
function seededRandom(seedText: string) {
  let seed = 2166136261;
  for (let i = 0; i < seedText.length; i++)
    seed = Math.imul(seed ^ seedText.charCodeAt(i), 16777619);
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Walk = { visits: Map<string, number>; edges: RoadEdge[] };

/** At a junction, how a fleeing driver might choose the next road. */
function choiceWeight(arrivedBy: RoadEdge, next: RoadEdge) {
  const angle = turnAngle(arrivedBy.bearing, next.bearing);
  const turn =
    angle < 30
      ? 1
      : angle < 60
        ? 0.7
        : angle < 120
          ? 0.45
          : angle < 160
            ? 0.15
            : 0;
  return turn * (0.5 + next.speedKmh / 60);
}

/** Sample escape routes forward from the vehicle's placement. */
function sampleEscapes(
  network: RoadNetwork,
  start: Placement,
  untilSeconds: number,
  random: () => number,
): Walk[] {
  const speed = (edge: RoadEdge) =>
    (edge.speedKmh * INTERCEPTION_SETTINGS.vehicleSpeedFactor) / 3.6;
  const walks: Walk[] = [];
  for (let i = 0; i < INTERCEPTION_SETTINGS.samples; i++) {
    const visits = new Map<string, number>();
    const edges: RoadEdge[] = [start.edge];
    let edge = start.edge;
    let time = (edge.lengthMetres * (1 - start.fraction)) / speed(edge);
    while (time <= untilSeconds) {
      if (!visits.has(edge.to)) visits.set(edge.to, time);
      const options = (network.outgoing.get(edge.to) ?? []).filter(
        (next) => next.to !== edge.from,
      );
      // A dead end allows turning back.
      const candidates = options.length
        ? options
        : (network.outgoing.get(edge.to) ?? []);
      if (!candidates.length) break;
      const weights = candidates.map((next) =>
        options.length ? choiceWeight(edge, next) + 0.01 : 1,
      );
      let pick = random() * weights.reduce((sum, w) => sum + w, 0);
      let chosen = candidates[0];
      for (let k = 0; k < candidates.length; k++) {
        pick -= weights[k];
        if (pick <= 0) {
          chosen = candidates[k];
          break;
        }
      }
      edge = chosen;
      edges.push(edge);
      time += edge.lengthMetres / speed(edge);
    }
    walks.push({ visits, edges });
  }
  return walks;
}

/** Legal travel times for a unit; a stopped unit may set off either way. */
function unitTravel(
  network: RoadNetwork,
  position: Coordinates,
  headingDegrees: number | null,
  moving: boolean,
  maxSeconds: number,
) {
  const placements: Placement[] = [];
  const primary = network.place(position, moving ? headingDegrees : null);
  if (!primary) return null;
  placements.push(primary);
  const reverse = network.edges.find(
    (edge) => edge.from === primary.edge.to && edge.to === primary.edge.from,
  );
  if (reverse && !moving)
    placements.push({
      ...primary,
      edge: reverse,
      fraction: 1 - primary.fraction,
    });
  const best: {
    seconds: Map<string, number>;
    routes: Map<string, () => Coordinates[]>;
  } = { seconds: new Map(), routes: new Map() };
  for (const placement of placements) {
    const result = network.travelTimes(
      placement,
      maxSeconds,
      INTERCEPTION_SETTINGS.unitSpeedFactor,
    );
    for (const [node, time] of result.seconds)
      if (time < (best.seconds.get(node) ?? Infinity)) {
        best.seconds.set(node, time);
        best.routes.set(node, () =>
          network.routeTo(placement, result.previous, node, position),
        );
      }
  }
  return best;
}

export function interceptionPlan(
  view: IncidentView,
  network: RoadNetwork,
): InterceptionPlan {
  const settings = INTERCEPTION_SETTINGS;
  const report = view.lastConfirmedReport;
  if (!report || view.reportAgeSeconds === null)
    return {
      status: "unavailable",
      reason: "Waiting for the vehicle's first confirmed report.",
    };
  if (view.status === "closed")
    return { status: "unavailable", reason: "The incident is closed." };
  const age = view.reportAgeSeconds;
  if (age > settings.maxReportAgeSeconds)
    return {
      status: "unavailable",
      reason: `The last confirmed report is ${formatAge(age)} old: too old to estimate escape routes. A new report or sighting is needed.`,
    };
  const moving = (report.speedKmh ?? 0) > 3;
  const start = network.place(
    report.coordinates,
    moving ? report.headingDegrees : null,
  );
  if (!start)
    return {
      status: "unavailable",
      reason:
        "The vehicle's last confirmed report is outside the mapped road network.",
    };

  const until = age + settings.horizonSeconds;
  const random = seededRandom(`${report.deviceTimestamp}|${report.deviceId}`);
  // A stopped vehicle, or one without a heading, may leave either way.
  const reverse = network.edges.find(
    (edge) => edge.from === start.edge.to && edge.to === start.edge.from,
  );
  const starts =
    !moving && reverse
      ? [start, { ...start, edge: reverse, fraction: 1 - start.fraction }]
      : [start];
  const walks = starts.flatMap((placement) =>
    sampleEscapes(network, placement, until, random).slice(
      0,
      Math.ceil(settings.samples / starts.length),
    ),
  );

  // Candidate cut-offs: junctions on sampled routes that the vehicle reaches
  // after now (earlier visits are in the past).
  const junctions = new Set<string>();
  for (const walk of walks)
    for (const [node, time] of walk.visits)
      if (time > age && network.neighbourCount(node) >= 3) junctions.add(node);

  type Option = {
    unitId: string;
    unitName: string;
    nodeId: string;
    unitEta: number;
    route: () => Coordinates[];
    intercepts: number[];
    vehicleEarliest: number;
  };
  const options: Option[] = [];
  const unassigned: { unitId: string; unitName: string; reason: string }[] = [];
  for (const unit of view.units) {
    const unitReport = unit.lastConfirmedReport;
    if (!unitReport || unit.reportAgeSeconds === null) {
      unassigned.push({
        unitId: unit.unitId,
        unitName: unit.name,
        reason: "No position reported yet.",
      });
      continue;
    }
    if (unit.reportAgeSeconds > settings.maxUnitReportAgeSeconds) {
      unassigned.push({
        unitId: unit.unitId,
        unitName: unit.name,
        reason: `Position is ${formatAge(unit.reportAgeSeconds)} old; left out until it reports again.`,
      });
      continue;
    }
    const travel = unitTravel(
      network,
      unitReport.coordinates,
      unitReport.headingDegrees,
      (unitReport.speedKmh ?? 0) > 3,
      settings.horizonSeconds,
    );
    if (!travel) {
      unassigned.push({
        unitId: unit.unitId,
        unitName: unit.name,
        reason: "Position is outside the mapped road network.",
      });
      continue;
    }
    for (const nodeId of junctions) {
      const eta = travel.seconds.get(nodeId);
      if (eta === undefined) continue;
      // Times on walks run from the report; the unit sets off now (age later).
      const ready = age + eta + settings.safetyMarginSeconds;
      const intercepts: number[] = [];
      let vehicleEarliest = Infinity;
      walks.forEach((walk, index) => {
        const time = walk.visits.get(nodeId);
        if (time !== undefined && time >= ready) {
          intercepts.push(index);
          vehicleEarliest = Math.min(vehicleEarliest, time - age);
        }
      });
      if (intercepts.length)
        options.push({
          unitId: unit.unitId,
          unitName: unit.name,
          nodeId,
          unitEta: eta,
          route: travel.routes.get(nodeId)!,
          intercepts,
          vehicleEarliest,
        });
    }
  }

  // Greedy coordinated assignment: each step adds the unit and junction that
  // close off the most escape routes not already closed off.
  const covered = new Set<number>();
  const chosen: (Option & { gain: number })[] = [];
  const currentTarget = new Map(
    view.units.flatMap((unit) => {
      const order = unit.activeOrder;
      if (!order || order.status === "cancelled") return [];
      const placed = network.place(order.objective.coordinates, null, 30);
      if (!placed) return [];
      const node = placed.fraction < 0.5 ? placed.edge.from : placed.edge.to;
      return [[unit.unitId, node] as const];
    }),
  );
  const assignedUnits = new Set<string>();
  while (true) {
    let best: (Option & { gain: number; weighted: number }) | null = null;
    for (const option of options) {
      if (assignedUnits.has(option.unitId)) continue;
      const gain = option.intercepts.filter((i) => !covered.has(i)).length;
      // Keep a unit on the junction it was already ordered to unless another
      // is clearly better, so issued plans do not churn as reports arrive.
      const weighted =
        gain * (currentTarget.get(option.unitId) === option.nodeId ? 1.25 : 1);
      if (
        !best ||
        weighted > best.weighted ||
        (weighted === best.weighted && option.unitEta < best.unitEta)
      )
        best = { ...option, gain, weighted };
    }
    if (!best || best.gain / walks.length < settings.minimumGain) break;
    chosen.push(best);
    assignedUnits.add(best.unitId);
    for (const index of best.intercepts) covered.add(index);
  }
  for (const unit of view.units)
    if (
      !assignedUnits.has(unit.unitId) &&
      !unassigned.some((item) => item.unitId === unit.unitId)
    )
      unassigned.push({
        unitId: unit.unitId,
        unitName: unit.name,
        reason:
          "Cannot reach an uncovered escape route before the vehicle could; keep available.",
      });

  const recommendations: UnitRecommendation[] = chosen.map((option, index) => {
    const coordinates = network.coordinates(option.nodeId);
    const active = view.units.find(
      (unit) => unit.unitId === option.unitId,
    )?.activeOrder;
    return {
      unitId: option.unitId,
      unitName: option.unitName,
      role: index === 0 ? "Cut off ahead" : "Close alternative route",
      target: {
        nodeId: option.nodeId,
        name: network.junctionName(option.nodeId),
        coordinates,
      },
      route: option.route(),
      unitEtaSeconds: Math.round(option.unitEta),
      vehicleEarliestSeconds: Math.round(option.vehicleEarliest),
      share: option.gain / walks.length,
      alreadyOrdered: Boolean(
        active &&
        active.status !== "cancelled" &&
        metresBetween(active.objective.coordinates, coordinates) <= 30,
      ),
    };
  });

  // Likely escape roads for the map: how many sampled routes use each edge
  // from now on.
  const edgeCounts = new Map<RoadEdge, number>();
  for (const walk of walks) {
    const seen = new Set<RoadEdge>();
    for (const edge of walk.edges) seen.add(edge);
    for (const edge of seen)
      edgeCounts.set(edge, (edgeCounts.get(edge) ?? 0) + 1);
  }
  const escapeEdges: EscapeEdge[] = [...edgeCounts]
    .map(([edge, count]) => ({
      from: network.coordinates(edge.from),
      to: network.coordinates(edge.to),
      share: count / walks.length,
    }))
    .filter((edge) => edge.share >= 0.04)
    .sort((a, b) => b.share - a.share);

  return {
    status: "ready",
    recommendations,
    coverage: covered.size / walks.length,
    escapeEdges,
    basedOn: {
      reportAgeSeconds: age,
      signalLost: view.connectivity === "signal_lost",
      horizonSeconds: settings.horizonSeconds,
    },
    unassigned,
  };
}
