// Integration tests for the incident API against a real PostgreSQL/PostGIS.
// Start the database first: `docker compose up -d db`. Skipped when unreachable.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { mkdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

mkdirSync("node_modules/.cache/recovery-tests", { recursive: true });
const compiled = await build({
  stdin: {
    contents: `export { buildApp } from "./apps/server/src/app.ts";
      export { createDatabase } from "./apps/server/src/db.ts";
      export { migrate } from "./apps/server/src/migrate.ts";
      export { issueToken } from "./apps/server/src/auth.ts";`,
    resolveDir: process.cwd(),
    sourcefile: "server-entry.ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  // Third-party packages resolve from node_modules; our TypeScript is bundled.
  external: ["fastify", "@fastify/websocket", "pg", "zod"],
  outfile: "node_modules/.cache/recovery-tests/server-entry.mjs",
  // migrate.ts locates migrations relative to its own file.
  define: {
    "import.meta.url": JSON.stringify(
      new URL("../apps/server/src/migrate.ts", import.meta.url).href,
    ),
  },
});
void compiled;
const { buildApp, createDatabase, migrate, issueToken } = await import(
  pathToFileURL("node_modules/.cache/recovery-tests/server-entry.mjs").href
);

const db = createDatabase(
  process.env.DATABASE_URL ??
    "postgres://recovery:recovery-dev-only@127.0.0.1:5433/recovery",
);
const available = await db.query("SELECT 1").then(
  () => true,
  () => false,
);
const it = available ? test : test.skip;

let app;
const tokens = {};
const orgA = `test-a-${randomUUID()}`;
const orgB = `test-b-${randomUUID()}`;

before(async () => {
  if (!available) return;
  await migrate(db);
  for (const org of [orgA, orgB])
    await db.query("INSERT INTO organisations (id, name) VALUES ($1, $1)", [
      org,
    ]);
  tokens.operator = await issueToken(
    db,
    orgA,
    { kind: "operator", id: "op-1", name: "Op One" },
    "console",
  );
  tokens.simulator = await issueToken(
    db,
    orgA,
    { kind: "system", id: "simulator" },
    "simulator",
  );
  tokens.unit1 = await issueToken(
    db,
    orgA,
    { kind: "unit", id: "unit-1" },
    "field-app",
  );
  tokens.otherOrg = await issueToken(
    db,
    orgB,
    { kind: "operator", id: "op-b", name: "Op B" },
    "console",
  );
  app = await buildApp(db);
});
after(async () => {
  await app?.close();
  await db.end();
});

const call = (token, method, url, body) =>
  app.inject({
    method,
    url,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    payload: body,
  });

async function openIncident() {
  const response = await call(tokens.simulator, "POST", "/v1/incidents", {
    title: "Simulated vehicle recovery",
    vehicle: { label: "DEMO 042 GP", description: "White SUV (simulated)" },
    expectedReportIntervalSeconds: 5,
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json().incidentId;
}

const report = (secondsAgo = 0) => ({
  deviceId: "tracker-1",
  deviceTimestamp: new Date(Date.now() - secondsAgo * 1000).toISOString(),
  coordinates: [28.0567, -26.1076],
  accuracyMetres: 12,
  headingDegrees: 90,
  speedKmh: 45,
});

it("requires a valid token", async () => {
  assert.equal((await call(null, "GET", "/v1/incidents")).statusCode, 401);
  assert.equal(
    (await call("rc_wrong", "GET", "/v1/incidents")).statusCode,
    401,
  );
  assert.equal((await call(null, "GET", "/health")).statusCode, 200);
});

it("the server sets receipt time, sequence and actor; clients cannot", async () => {
  const id = await openIncident();
  const forged = {
    ...report(2),
    serverReceiptTimestamp: "2000-01-01T00:00:00Z",
  };
  const response = await call(
    tokens.simulator,
    "POST",
    `/v1/incidents/${id}/events`,
    {
      type: "vehicle.device_report",
      payload: forged,
    },
  );
  assert.equal(response.statusCode, 201, response.body);
  const { event } = response.json();
  assert.equal(event.sequence, 2);
  assert.notEqual(event.payload.serverReceiptTimestamp, "2000-01-01T00:00:00Z");
  assert.equal(event.payload.serverReceiptTimestamp, event.recordedAt);
  assert.deepEqual(event.actor, { kind: "system", id: "simulator" });
  assert.equal(event.source, "simulator");
});

it("rejects a device report from the future", async () => {
  const id = await openIncident();
  const response = await call(
    tokens.simulator,
    "POST",
    `/v1/incidents/${id}/events`,
    {
      type: "vehicle.device_report",
      payload: report(-60),
    },
  );
  assert.equal(response.statusCode, 422);
});

it("rejects malformed events", async () => {
  const id = await openIncident();
  const response = await call(
    tokens.simulator,
    "POST",
    `/v1/incidents/${id}/events`,
    {
      type: "vehicle.device_report",
      payload: { ...report(), coordinates: [200, 0] },
    },
  );
  assert.equal(response.statusCode, 400);
});

it("only operators issue orders; units acknowledge only as themselves", async () => {
  const id = await openIncident();
  const order = {
    type: "order.issued",
    payload: {
      orderId: "o1",
      unitId: "unit-1",
      objective: {
        name: "5th Street × Park Lane",
        coordinates: [28.06, -26.1],
      },
    },
  };
  assert.equal(
    (await call(tokens.simulator, "POST", `/v1/incidents/${id}/events`, order))
      .statusCode,
    403,
  );
  assert.equal(
    (await call(tokens.operator, "POST", `/v1/incidents/${id}/events`, order))
      .statusCode,
    201,
  );
  const ack = await call(tokens.unit1, "POST", `/v1/incidents/${id}/events`, {
    type: "order.acknowledged",
    payload: { orderId: "o1" },
  });
  assert.equal(ack.statusCode, 201, ack.body);
  const spoof = await call(tokens.unit1, "POST", `/v1/incidents/${id}/events`, {
    type: "unit.device_report",
    payload: { ...report(), unitId: "unit-2" },
  });
  assert.equal(spoof.statusCode, 403);
  const view = (
    await call(tokens.operator, "GET", `/v1/incidents/${id}/view`)
  ).json().view;
  assert.equal(view.orders[0].status, "acknowledged");
  assert.equal(view.orders[0].issuedBy, "Op One");
});

it("another organisation cannot see or write an incident", async () => {
  const id = await openIncident();
  for (const [method, path, body] of [
    ["GET", `/v1/incidents/${id}/events`],
    ["GET", `/v1/incidents/${id}/view`],
    [
      "POST",
      `/v1/incidents/${id}/events`,
      { type: "note.added", payload: { text: "x" } },
    ],
  ])
    assert.equal(
      (await call(tokens.otherOrg, method, path, body)).statusCode,
      404,
    );
  const list = (await call(tokens.otherOrg, "GET", "/v1/incidents")).json();
  assert(!list.incidents.some((incident) => incident.incidentId === id));
});

it("the log is append-only in the database", async () => {
  const id = await openIncident();
  await assert.rejects(
    db.query("UPDATE incident_events SET type = 'x' WHERE incident_id = $1", [
      id,
    ]),
    /append-only/,
  );
  await assert.rejects(
    db.query("DELETE FROM incident_events WHERE incident_id = $1", [id]),
    /append-only/,
  );
});

it("a closed incident accepts no more events", async () => {
  const id = await openIncident();
  const close = await call(
    tokens.operator,
    "POST",
    `/v1/incidents/${id}/events`,
    {
      type: "incident.closed",
      payload: { reason: "Vehicle recovered (simulated)" },
    },
  );
  assert.equal(close.statusCode, 201);
  const late = await call(
    tokens.simulator,
    "POST",
    `/v1/incidents/${id}/events`,
    {
      type: "vehicle.device_report",
      payload: report(),
    },
  );
  assert.equal(late.statusCode, 403);
});

it("the view at an earlier display time shows only what was known then", async () => {
  const id = await openIncident();
  const first = (
    await call(tokens.simulator, "POST", `/v1/incidents/${id}/events`, {
      type: "vehicle.device_report",
      payload: report(1),
    })
  ).json().event;
  await new Promise((resolve) => setTimeout(resolve, 30));
  await call(tokens.simulator, "POST", `/v1/incidents/${id}/events`, {
    type: "vehicle.device_report",
    payload: { ...report(0), coordinates: [28.06, -26.11] },
  });
  const then = (
    await call(
      tokens.operator,
      "GET",
      `/v1/incidents/${id}/view?at=${encodeURIComponent(first.recordedAt)}`,
    )
  ).json().view;
  assert.deepEqual(then.lastConfirmedReport.coordinates, [28.0567, -26.1076]);
  const now = (
    await call(tokens.operator, "GET", `/v1/incidents/${id}/view`)
  ).json().view;
  assert.deepEqual(now.lastConfirmedReport.coordinates, [28.06, -26.11]);
});

it("the live stream sends the backlog, then new events, without gaps", async () => {
  const id = await openIncident();
  await app.listen({ port: 0, host: "127.0.0.1" });
  const { port } = app.server.address();
  const socket = new WebSocket(
    `ws://127.0.0.1:${port}/v1/incidents/${id}/stream?token=${tokens.operator}`,
  );
  const received = [];
  const live = new Promise((resolve, reject) => {
    socket.addEventListener("message", (message) => {
      const data = JSON.parse(message.data);
      if (data.type === "event") received.push(data.event.sequence);
      if (data.type === "live") resolve();
      if (data.type === "error") reject(new Error(data.error));
    });
  });
  await live;
  assert.deepEqual(received, [1]);
  const next = new Promise((resolve) =>
    socket.addEventListener("message", (message) => {
      if (JSON.parse(message.data).type === "event") resolve();
    }),
  );
  await call(tokens.simulator, "POST", `/v1/incidents/${id}/events`, {
    type: "vehicle.device_report",
    payload: report(),
  });
  await next;
  assert.deepEqual(received, [1, 2]);
  socket.close();
});

async function issueOrder(id, orderId, unitId) {
  const response = await call(
    tokens.operator,
    "POST",
    `/v1/incidents/${id}/events`,
    {
      type: "order.issued",
      payload: {
        orderId,
        unitId,
        objective: { name: "Rivonia Rd × 5th St", coordinates: [28.06, -26.1] },
      },
    },
  );
  assert.equal(response.statusCode, 201, response.body);
}
const acknowledge = (token, id, orderId) =>
  call(token, "POST", `/v1/incidents/${id}/events`, {
    type: "order.acknowledged",
    payload: { orderId },
  });

it("a feed acknowledges orders only for units it registered", async () => {
  const id = await openIncident();
  await call(tokens.simulator, "POST", `/v1/incidents/${id}/events`, {
    type: "unit.joined",
    payload: { unitId: "sim-unit", name: "Simulated unit" },
  });
  await call(tokens.operator, "POST", `/v1/incidents/${id}/events`, {
    type: "unit.joined",
    payload: { unitId: "crew-unit", name: "Crew unit" },
  });
  await issueOrder(id, "o-sim", "sim-unit");
  await issueOrder(id, "o-crew", "crew-unit");
  const own = await acknowledge(tokens.simulator, id, "o-sim");
  assert.equal(own.statusCode, 201, own.body);
  assert.deepEqual(own.json().event.actor, { kind: "system", id: "simulator" });
  assert.equal(
    (await acknowledge(tokens.simulator, id, "o-crew")).statusCode,
    403,
  );
});

it("a unit acknowledges only its own active order, once", async () => {
  const id = await openIncident();
  await issueOrder(id, "o-2", "unit-2");
  assert.equal((await acknowledge(tokens.unit1, id, "o-2")).statusCode, 403);
  assert.equal(
    (await acknowledge(tokens.unit1, id, "no-such-order")).statusCode,
    422,
  );
  await issueOrder(id, "o-1a", "unit-1");
  await issueOrder(id, "o-1b", "unit-1");
  // o-1a was replaced by o-1b.
  assert.equal((await acknowledge(tokens.unit1, id, "o-1a")).statusCode, 422);
  assert.equal((await acknowledge(tokens.unit1, id, "o-1b")).statusCode, 201);
  assert.equal((await acknowledge(tokens.unit1, id, "o-1b")).statusCode, 422);
  await issueOrder(id, "o-1c", "unit-1");
  await call(tokens.operator, "POST", `/v1/incidents/${id}/events`, {
    type: "order.cancelled",
    payload: { orderId: "o-1c", reason: "Not needed" },
  });
  assert.equal((await acknowledge(tokens.unit1, id, "o-1c")).statusCode, 422);
});
