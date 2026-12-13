// Simulator feed: the first data adapter. It drives the pure simulator in
// packages/core and posts what it produces to the ingestion API, exactly as a
// tracker adapter or the field app would. All data is labelled simulated.
//
//   npm run feed:simulator -- --token rc_... [--server URL] [--seed 2] [--speed 1]
//
// Orders that operators issue on the incident are read from the live stream
// and applied to the simulated units, so the demo responds to real decisions.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  CoordinatedIncidentSource,
  CoordinationGraph,
  type Order,
  type ScenarioRun,
} from "@recovery-console/core/coordination";
import type { IncidentEvent } from "@recovery-console/core/incident/events";
import { DURATION, PLANNED_OUTAGE } from "@recovery-console/core/scenario";

const { values } = parseArgs({
  options: {
    server: { type: "string", default: "http://127.0.0.1:4000" },
    token: { type: "string" },
    seed: { type: "string", default: "2" },
    speed: { type: "string", default: "1" },
  },
});
if (!values.token) throw new Error("--token is required (see npm run seed)");
const server = values.server.replace(/\/$/, "");
const speed = Math.max(0.1, Number(values.speed));
const headers = {
  authorization: `Bearer ${values.token}`,
  "content-type": "application/json",
};

async function post(
  path: string,
  body: unknown,
): Promise<{ incidentId?: string }> {
  const response = await fetch(`${server}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (!response.ok)
    throw new Error(`${path} → ${response.status} ${await response.text()}`);
  return (await response.json()) as { incidentId?: string };
}

// Fail early with a clear message when the incident server is not running.
try {
  await fetch(`${server}/health`);
} catch {
  console.error(
    `The incident server is not reachable at ${server}.\nStart it in another terminal with \`npm run server\` (and the database with \`npm run db\`), then run the feed again.`,
  );
  process.exit(1);
}

const graph = new CoordinationGraph(
  JSON.parse(
    readFileSync(
      new URL("../../../web/public/coordination-graph.json", import.meta.url),
      "utf8",
    ),
  ),
);
const source = new CoordinatedIncidentSource(graph);
const run: ScenarioRun = {
  id: "live-feed",
  name: "Live simulator feed",
  seed: Number(values.seed),
  actions: [],
  outages: [PLANNED_OUTAGE],
};

const opened = await post("/v1/incidents", {
  title: `Simulated vehicle recovery · seed ${run.seed}`,
  vehicle: { label: "DEMO 042 GP", description: "White SUV (simulated)" },
  expectedReportIntervalSeconds: 5 / speed,
});
const incidentId = opened.incidentId!;
console.log(`Opened ${incidentId}`);

const initial = source.snapshot(0, run);
for (const unit of initial.units)
  await post(`/v1/incidents/${incidentId}/events`, {
    type: "unit.joined",
    payload: { unitId: unit.unitId, name: unit.unitName },
  });

// Operator orders → simulator actions, at the scenario second they arrive.
let second = 0;
/**
 * The simulator objective for an ordered location: a configured junction at
 * that spot when there is one (it has observation approaches), otherwise the
 * nearest road-network node, added as an ad-hoc objective so simulated units
 * can be sent anywhere on the map (for example recommended cut-offs).
 */
const objectiveFor = (name: string, coordinates: readonly [number, number]) => {
  const nodeId = graph.nearestNode([coordinates[0], coordinates[1]]);
  const existing =
    graph.objectives.find((o) => o.nodeId === nodeId) ??
    graph.objectives.find((o) => o.name === name);
  if (existing) return existing;
  const objective = {
    id: `node-${nodeId}`,
    name,
    nodeId,
    coordinates: graph.nodes.get(nodeId)!,
  };
  graph.objectives.push(objective);
  return objective;
};
const simulatedUnitIds = new Set(initial.units.map((unit) => unit.unitId));
const pendingAcks = new Map<
  string,
  { unitId: string; timer: ReturnType<typeof setTimeout> }
>();
const stream = new WebSocket(
  `${server.replace(/^http/, "ws")}/v1/incidents/${incidentId}/stream?token=${values.token}`,
);
stream.addEventListener("message", (message) => {
  const data = JSON.parse(String(message.data)) as {
    type: string;
    event?: IncidentEvent;
  };
  const event = data.event;
  if (data.type !== "event" || !event) return;
  if (event.type === "order.issued") {
    const { orderId, unitId } = event.payload;
    // Only this feed's own simulated units answer; others are not ours.
    if (!simulatedUnitIds.has(unitId)) return;
    const objective = objectiveFor(
      event.payload.objective.name,
      event.payload.objective.coordinates,
    );
    // A newer order replaces one that was not yet acknowledged.
    for (const [pendingId, pending] of pendingAcks)
      if (pending.unitId === unitId) {
        clearTimeout(pending.timer);
        pendingAcks.delete(pendingId);
      }
    // The crew reads the order and acknowledges after a few seconds; the
    // simulated unit starts moving only once it has acknowledged.
    const delayMs = ((3 + Math.random() * 3) * 1000) / speed;
    const timer = setTimeout(async () => {
      pendingAcks.delete(orderId);
      try {
        await post(`/v1/incidents/${incidentId}/events`, {
          type: "order.acknowledged",
          payload: { orderId },
        });
      } catch (error) {
        console.log(`order ${orderId} not acknowledged: ${String(error)}`);
        return;
      }
      const kind: Order["kind"] = run.actions.some(
        (action) => action.unitId === unitId,
      )
        ? "retask"
        : "assign";
      run.actions.push({
        id: orderId,
        second,
        unitId,
        kind,
        objectiveId: objective.id,
      });
      console.log(
        `${second}s ${unitId} acknowledged, ${kind} → ${objective.name}`,
      );
    }, delayMs);
    pendingAcks.set(orderId, { unitId, timer });
  }
  if (event.type === "order.cancelled") {
    const pending = pendingAcks.get(event.payload.orderId);
    if (pending) {
      clearTimeout(pending.timer);
      pendingAcks.delete(event.payload.orderId);
    }
    const order = run.actions.find(
      (action) => action.id === event.payload.orderId,
    );
    if (order)
      run.actions.push({
        id: `${order.id}-release`,
        second,
        unitId: order.unitId,
        kind: "release",
      });
  }
});

const posted = new Set<string>();
const report = (r: {
  coordinates: readonly [number, number];
  accuracyMetres: number;
  headingDegrees: number;
  speedKmh: number;
}) => ({
  deviceTimestamp: new Date().toISOString(),
  coordinates: r.coordinates,
  accuracyMetres: r.accuracyMetres,
  headingDegrees: Number.isFinite(r.headingDegrees)
    ? ((r.headingDegrees % 360) + 360) % 360
    : null,
  speedKmh: r.speedKmh,
});

for (second = 0; second <= DURATION; second++) {
  const view = source.snapshot(second, run);
  const vehicle = view.lastConfirmedReport;
  // Post only reports the simulated device actually produced; none in outages.
  if (!posted.has(vehicle.id)) {
    posted.add(vehicle.id);
    await post(`/v1/incidents/${incidentId}/events`, {
      type: "vehicle.device_report",
      payload: { deviceId: "sim-tracker-042", ...report(vehicle) },
    });
  }
  for (const unit of view.units) {
    const current = unit.currentReport;
    if (!current || posted.has(current.id)) continue;
    posted.add(current.id);
    await post(`/v1/incidents/${incidentId}/events`, {
      type: "unit.device_report",
      payload: {
        deviceId: `sim-${unit.unitId}`,
        unitId: unit.unitId,
        ...report(current),
      },
    });
  }
  const sightings = [
    ...view.observations.map((o) => ({
      id: o.id,
      unitId: o.unitId,
      availableSecond: o.availableSecond,
      observedSecond: o.observedSecond,
      location: o.junction.coordinates,
      uncertainty: 75,
      description: `Posted at ${o.junction.name}: approximate approach (simulated)`,
    })),
    ...view.mobileObservations.flatMap((o) => {
      const unit = view.units.find((u) => u.unitId === o.unitId);
      return unit?.currentReport
        ? [
            {
              id: o.id,
              unitId: o.unitId,
              availableSecond: o.availableSecond,
              observedSecond: o.observedSecond,
              location: unit.currentReport.coordinates,
              uncertainty: 150,
              description: `${o.encounterType === "oncoming" ? "Oncoming" : "Following"} on ${o.roadName}: approximate corridor (simulated)`,
            },
          ]
        : [];
    }),
  ];
  for (const sighting of sightings) {
    if (sighting.availableSecond > second || posted.has(sighting.id)) continue;
    posted.add(sighting.id);
    const observedAgo = ((second - sighting.observedSecond) * 1000) / speed;
    await post(`/v1/incidents/${incidentId}/events`, {
      type: "sighting.reported",
      payload: {
        sightingId: sighting.id,
        reporter: { kind: "unit", unitId: sighting.unitId },
        observedAt: new Date(Date.now() - observedAgo).toISOString(),
        approximateLocation: sighting.location,
        uncertaintyMetres: sighting.uncertainty,
        description: sighting.description,
      },
    });
  }
  await new Promise((resolve) => setTimeout(resolve, 1000 / speed));
}
for (const pending of pendingAcks.values()) clearTimeout(pending.timer);
console.log("Simulation finished; incident left open for review.");
stream.close();
