// A directed road network for routing: one-way streets are edges in one
// direction only. Built from the frozen OpenStreetMap extract
// (coordination-graph.json) until a routing engine (OSRM/Valhalla) replaces it.
import type { Coordinates } from "../model";

export type RoadGraphFile = {
  nodes: [string, number, number][];
  edges: [string, string, string, number][];
};

export type RoadEdge = {
  id: string;
  from: string;
  to: string;
  name: string;
  speedKmh: number;
  lengthMetres: number;
  /** Compass bearing of travel along the edge, degrees from north. */
  bearing: number;
};

const RAD = Math.PI / 180;

export function metresBetween(a: Coordinates, b: Coordinates): number {
  const dy = (b[1] - a[1]) * RAD;
  const dx = (b[0] - a[0]) * RAD;
  const h =
    Math.sin(dy / 2) ** 2 +
    Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dx / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function bearingBetween(a: Coordinates, b: Coordinates): number {
  const y = Math.sin((b[0] - a[0]) * RAD) * Math.cos(b[1] * RAD);
  const x =
    Math.cos(a[1] * RAD) * Math.sin(b[1] * RAD) -
    Math.sin(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.cos((b[0] - a[0]) * RAD);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

/** Smallest angle between two bearings, 0–180. */
export const turnAngle = (a: number, b: number) =>
  Math.abs(((((b - a) % 360) + 540) % 360) - 180);

/** Where a reported position sits on the network. */
export type Placement = {
  edge: RoadEdge;
  /** 0 at edge.from, 1 at edge.to. */
  fraction: number;
  offRoadMetres: number;
};

export class RoadNetwork {
  readonly nodes = new Map<string, Coordinates>();
  readonly edges: RoadEdge[] = [];
  readonly outgoing = new Map<string, RoadEdge[]>();
  readonly incoming = new Map<string, RoadEdge[]>();

  constructor(file: RoadGraphFile) {
    for (const [id, lon, lat] of file.nodes) this.nodes.set(id, [lon, lat]);
    for (const [from, to, name, speedKmh] of file.edges) {
      const a = this.nodes.get(from);
      const b = this.nodes.get(to);
      if (!a || !b) continue;
      const lengthMetres = metresBetween(a, b);
      if (lengthMetres < 0.1) continue;
      const edge: RoadEdge = {
        id: `${from}:${to}`,
        from,
        to,
        name,
        speedKmh,
        lengthMetres,
        bearing: bearingBetween(a, b),
      };
      this.edges.push(edge);
      this.outgoing.set(from, [...(this.outgoing.get(from) ?? []), edge]);
      this.incoming.set(to, [...(this.incoming.get(to) ?? []), edge]);
    }
  }

  coordinates(nodeId: string): Coordinates {
    return this.nodes.get(nodeId)!;
  }

  /** Distinct neighbouring nodes in either direction: 3 or more is a junction. */
  neighbourCount(nodeId: string): number {
    const neighbours = new Set([
      ...(this.outgoing.get(nodeId) ?? []).map((edge) => edge.to),
      ...(this.incoming.get(nodeId) ?? []).map((edge) => edge.from),
    ]);
    return neighbours.size;
  }

  /** A readable name for a node: the roads that meet there. */
  junctionName(nodeId: string): string {
    const names = [
      ...new Set(
        [
          ...(this.outgoing.get(nodeId) ?? []),
          ...(this.incoming.get(nodeId) ?? []),
        ]
          .map((edge) => edge.name)
          // OSM road types ("residential", "tertiary") are not street names.
          .filter((name) => name && !/^[a-z_ ]+$/.test(name)),
      ),
    ];
    if (names.length >= 2) return `${names[0]} × ${names[1]}`;
    return names[0] ?? "Unnamed junction";
  }

  /**
   * Place a position on the directed edge it most plausibly travels along.
   * With a heading, edges pointing the other way are penalised, so a vehicle
   * on a two-way road is placed in its direction of travel and never against
   * a one-way street.
   */
  place(
    point: Coordinates,
    headingDegrees: number | null,
    maxOffRoadMetres = 60,
  ): Placement | null {
    let best: (Placement & { cost: number }) | null = null;
    for (const edge of this.edges) {
      const a = this.coordinates(edge.from);
      const b = this.coordinates(edge.to);
      // Local flat projection is accurate enough over a few hundred metres.
      const kx = Math.cos(point[1] * RAD) * 111320;
      const ky = 110540;
      const ax = (a[0] - point[0]) * kx;
      const ay = (a[1] - point[1]) * ky;
      const bx = (b[0] - point[0]) * kx;
      const by = (b[1] - point[1]) * ky;
      const dx = bx - ax;
      const dy = by - ay;
      const t = Math.max(
        0,
        Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)),
      );
      const offRoadMetres = Math.hypot(ax + t * dx, ay + t * dy);
      if (offRoadMetres > maxOffRoadMetres) continue;
      const headingPenalty =
        headingDegrees === null
          ? 0
          : (turnAngle(headingDegrees, edge.bearing) / 180) * 40;
      const cost = offRoadMetres + headingPenalty;
      if (!best || cost < best.cost)
        best = { edge, fraction: t, offRoadMetres, cost };
    }
    return best
      ? {
          edge: best.edge,
          fraction: best.fraction,
          offRoadMetres: best.offRoadMetres,
        }
      : null;
  }

  /**
   * Fastest legal travel times from a placement to every node within
   * `maxSeconds`, following one-way streets. `speedFactor` scales road
   * speeds (1 = the road's typical speed).
   */
  travelTimes(
    start: Placement,
    maxSeconds: number,
    speedFactor = 1,
  ): { seconds: Map<string, number>; previous: Map<string, RoadEdge> } {
    const edgeSeconds = (edge: RoadEdge) =>
      edge.lengthMetres / ((edge.speedKmh * speedFactor) / 3.6);
    const seconds = new Map<string, number>();
    const previous = new Map<string, RoadEdge>();
    const firstNode = start.edge.to;
    const firstSeconds = edgeSeconds(start.edge) * (1 - start.fraction);
    seconds.set(firstNode, firstSeconds);
    const queue: [number, string][] = [[firstSeconds, firstNode]];
    while (queue.length) {
      // Small graphs: a sorted array is simple and fast enough.
      queue.sort((a, b) => b[0] - a[0]);
      const [time, node] = queue.pop()!;
      if (time !== seconds.get(node)) continue;
      for (const edge of this.outgoing.get(node) ?? []) {
        const next = time + edgeSeconds(edge);
        if (next > maxSeconds) continue;
        if (next < (seconds.get(edge.to) ?? Infinity)) {
          seconds.set(edge.to, next);
          previous.set(edge.to, edge);
          queue.push([next, edge.to]);
        }
      }
    }
    return { seconds, previous };
  }

  /** Coordinates of the fastest route found by travelTimes, start to node. */
  routeTo(
    start: Placement,
    previous: Map<string, RoadEdge>,
    nodeId: string,
    from: Coordinates,
  ): Coordinates[] {
    const points: Coordinates[] = [];
    let cursor = nodeId;
    while (cursor !== start.edge.to) {
      points.push(this.coordinates(cursor));
      const edge = previous.get(cursor);
      if (!edge) break;
      cursor = edge.from;
    }
    points.push(this.coordinates(start.edge.to), from);
    return points.reverse();
  }
}
