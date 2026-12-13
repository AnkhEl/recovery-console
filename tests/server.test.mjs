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
      export { issueToken } from "./apps/server/src/auth.ts";
      export { createUser } from "./apps/server/src/users.ts";
      export { createUnit } from "./apps/server/src/units.ts";`,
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
const {
  buildApp,
  createDatabase,
  migrate,
  issueToken,
  createUser,
  createUnit,
} = await import(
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
const emails = {};
const PASSWORD = "correct horse battery";
const orgA = `test-a-${randomUUID()}`;
const orgB = `test-b-${randomUUID()}`;

before(async () => {
  if (!available) return;
  await migrate(db);
  for (const org of [orgA, orgB])
    await db.query("INSERT INTO organisations (id, name) VALUES ($1, $1)", [
      org,
    ]);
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
  app = await buildApp(db);
  // People sign in; their "tokens" here are session cookies.
  for (const [key, org, role, name] of [
    ["operator", orgA, "operator", "Op One"],
    ["supervisor", orgA, "supervisor", "Sup One"],
    ["otherOrg", orgB, "operator", "Op B"],
  ]) {
    const email = `${key}-${randomUUID()}@example.test`;
    emails[key] = email;
    await createUser(db, {
      organisationId: org,
      email,
      name,
      role,
      password: PASSWORD,
    });
    tokens[key] = await signIn(email, PASSWORD);
  }
});
after(async () => {
  await app?.close();
  await db.end();
});

/** Machine tokens go in the Authorization header; sessions in a cookie. */
const credentialHeaders = (token) =>
  !token
    ? {}
    : token.startsWith("session:")
      ? { cookie: `rc_session=${token.slice(8)}` }
      : { authorization: `Bearer ${token}` };

const call = (token, method, url, body, headers = {}) =>
  app.inject({
    method,
    url,
    headers: { ...credentialHeaders(token), ...headers },
    payload: body,
  });

async function signIn(email, password) {
  const response = await app.inject({
    method: "POST",
    url: "/v1/session",
    payload: { email, password },
  });
  assert.equal(response.statusCode, 200, response.body);
  const cookie = String(response.headers["set-cookie"]);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  return `session:${/rc_session=([^;]+)/.exec(cookie)[1]}`;
}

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

it("lists incidents with their vehicle, source, units and activity", async () => {
  const id = await openIncident();
  await call(tokens.simulator, "POST", `/v1/incidents/${id}/events`, {
    type: "unit.joined",
    payload: { unitId: "sim-unit", name: "Simulated unit" },
  });
  const list = (await call(tokens.simulator, "GET", "/v1/incidents")).json();
  const item = list.incidents.find((incident) => incident.incidentId === id);
  assert.equal(item.vehicleLabel, "DEMO 042 GP");
  assert.equal(item.status, "open");
  assert.equal(item.closedAt, null);
  assert.equal(item.source, "simulator");
  assert.equal(item.simulated, true);
  assert.equal(item.unitCount, 1);
  assert(Date.parse(item.lastActivityAt) >= Date.parse(item.openedAt));
});

it("people record an outcome when closing, with a sensible recovery time", async () => {
  const id = await openIncident();
  const close = (payload) =>
    call(tokens.supervisor, "POST", `/v1/incidents/${id}/events`, {
      type: "incident.closed",
      payload,
    });
  assert.equal((await close({ reason: "Done" })).statusCode, 422);
  const future = new Date(Date.now() + 10 * 60_000).toISOString();
  assert.equal(
    (
      await close({
        reason: "Done",
        outcome: { result: "recovered", recoveredAt: future },
      })
    ).statusCode,
    422,
  );
  assert.equal(
    (
      await close({
        reason: "Done",
        outcome: { result: "lost", recoveredAt: new Date().toISOString() },
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await close({
        reason: "Done",
        outcome: { result: "recovered", recoveredAt: new Date().toISOString() },
      })
    ).statusCode,
    201,
  );
});

it("reports outcomes with live and simulated incidents kept apart", async () => {
  const opened = await call(tokens.operator, "POST", "/v1/incidents", {
    title: "Live theft",
    vehicle: { label: "CA 1", description: "" },
    expectedReportIntervalSeconds: 10,
  });
  assert.equal(opened.statusCode, 201, opened.body);
  const liveId = opened.json().incidentId;
  const simulatedId = await openIncident();
  for (const [id, outcome] of [
    [liveId, { result: "recovered", recoveredAt: new Date().toISOString() }],
    [simulatedId, { result: "lost", recoveredAt: null }],
  ])
    assert.equal(
      (
        await call(tokens.supervisor, "POST", `/v1/incidents/${id}/events`, {
          type: "incident.closed",
          payload: { reason: "Closed", outcome },
        })
      ).statusCode,
      201,
    );

  const response = await call(tokens.operator, "GET", "/v1/metrics/outcomes");
  assert.equal(response.statusCode, 200, response.body);
  const report = response.json();
  const live = report.incidents.find((i) => i.incidentId === liveId);
  const simulated = report.incidents.find((i) => i.incidentId === simulatedId);
  assert.equal(live.simulated, false);
  assert.equal(live.result, "recovered");
  assert.equal(simulated.simulated, true);
  assert.equal(simulated.result, "lost");
  assert.equal(
    report.live.summary.incidents,
    report.incidents.filter((i) => !i.simulated).length,
  );
  assert.equal(
    report.simulated.summary.incidents,
    report.incidents.filter((i) => i.simulated).length,
  );
  assert(report.live.summary.byResult.recovered >= 1);
  assert(report.simulated.summary.byResult.lost >= 1);

  const csv = await call(tokens.operator, "GET", "/v1/metrics/outcomes.csv");
  assert.equal(csv.statusCode, 200);
  assert.match(csv.headers["content-type"], /text\/csv/);
  assert(csv.body.includes(liveId));
  assert(!csv.body.includes(simulatedId));
  const simCsv = await call(
    tokens.operator,
    "GET",
    "/v1/metrics/outcomes.csv?include=simulated",
  );
  assert(simCsv.body.includes(simulatedId));

  const none = await call(
    tokens.operator,
    "GET",
    "/v1/metrics/outcomes?from=2099-01-01&to=2099-01-31",
  );
  assert.equal(none.json().incidents.length, 0);
  assert.equal(none.json().live.summary.recoveryRate, null);
  assert.equal(
    (await call(tokens.operator, "GET", "/v1/metrics/outcomes?from=soon"))
      .statusCode,
    400,
  );
  // Machine tokens and other organisations see nothing of these.
  assert.equal(
    (await call(tokens.simulator, "GET", "/v1/metrics/outcomes")).statusCode,
    403,
  );
  const other = (
    await call(tokens.otherOrg, "GET", "/v1/metrics/outcomes")
  ).json();
  assert(!other.incidents.some((i) => i.incidentId === liveId));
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
    tokens.supervisor,
    "POST",
    `/v1/incidents/${id}/events`,
    {
      type: "incident.closed",
      payload: {
        reason: "Vehicle recovered (simulated)",
        outcome: { result: "recovered", recoveredAt: new Date().toISOString() },
      },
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
    `ws://127.0.0.1:${port}/v1/incidents/${id}/stream?token=${tokens.simulator}`,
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

it("signing in: wrong password, session, sign out", async () => {
  const wrong = await app.inject({
    method: "POST",
    url: "/v1/session",
    payload: { email: emails.operator, password: "not the password" },
  });
  assert.equal(wrong.statusCode, 401);
  const unknown = await app.inject({
    method: "POST",
    url: "/v1/session",
    payload: { email: "nobody@example.test", password: PASSWORD },
  });
  assert.equal(unknown.statusCode, 401);
  assert.equal(unknown.json().message, wrong.json().message);
  const session = await signIn(emails.operator.toUpperCase(), PASSWORD);
  const me = (await call(session, "GET", "/v1/session")).json().user;
  assert.equal(me.name, "Op One");
  assert.equal(me.role, "operator");
  assert.equal((await call(session, "DELETE", "/v1/session")).statusCode, 204);
  assert.equal((await call(session, "GET", "/v1/incidents")).statusCode, 401);
});

it("orders record the signed-in person; only supervisors close incidents", async () => {
  const id = await openIncident();
  const order = await call(
    tokens.operator,
    "POST",
    `/v1/incidents/${id}/events`,
    {
      type: "note.added",
      payload: { text: "Checking cameras" },
    },
  );
  assert.equal(order.statusCode, 201);
  assert.equal(order.json().event.actor.kind, "operator");
  assert.equal(order.json().event.actor.name, "Op One");
  assert.equal(order.json().event.source, "console");
  const close = {
    type: "incident.closed",
    payload: {
      reason: "Recovered",
      outcome: { result: "recovered", recoveredAt: new Date().toISOString() },
    },
  };
  assert.equal(
    (await call(tokens.operator, "POST", `/v1/incidents/${id}/events`, close))
      .statusCode,
    403,
  );
  assert.equal(
    (await call(tokens.supervisor, "POST", `/v1/incidents/${id}/events`, close))
      .statusCode,
    201,
  );
});

it("access tokens are for machines only", async () => {
  await assert.rejects(
    issueToken(
      db,
      orgA,
      { kind: "operator", id: "op-x", name: "X" },
      "console",
    ),
    /machines/,
  );
  // An operator token stored before sign-in existed is no longer accepted.
  const legacy = "rc_legacy-operator-token-" + randomUUID();
  const { createHash } = await import("node:crypto");
  await db.query(
    `INSERT INTO access_tokens (token_hash, organisation_id, actor, source)
     VALUES ($1, $2, $3, 'console')`,
    [
      createHash("sha256").update(legacy).digest("hex"),
      orgA,
      { kind: "operator", id: "op-legacy", name: "Legacy" },
    ],
  );
  assert.equal((await call(legacy, "GET", "/v1/incidents")).statusCode, 401);
});

it("a signed-in change from another site is refused", async () => {
  const id = await openIncident();
  const response = await call(
    tokens.operator,
    "POST",
    `/v1/incidents/${id}/events`,
    { type: "note.added", payload: { text: "x" } },
    { origin: "https://evil.example" },
  );
  assert.equal(response.statusCode, 403);
});

// ---- Crews on the field app ----

/** Field-app sign in from its own address, apart from the console tests. */
async function fieldSignIn(email, password = PASSWORD) {
  return app.inject({
    method: "POST",
    url: "/v1/field/session",
    payload: { email, password },
    remoteAddress: "10.0.0.7",
  });
}

async function crewSetup() {
  const units = {
    a: await createUnit(db, orgA, `Unit A-${randomUUID().slice(0, 6)}`),
    b: await createUnit(db, orgA, `Unit B-${randomUUID().slice(0, 6)}`),
    other: await createUnit(db, orgB, `Unit X-${randomUUID().slice(0, 6)}`),
  };
  const email = `crew-${randomUUID()}@example.test`;
  await createUser(db, {
    organisationId: orgA,
    email,
    name: "Thandi Crew",
    role: "crew",
    password: PASSWORD,
  });
  const signedIn = await fieldSignIn(email);
  assert.equal(signedIn.statusCode, 200, signedIn.body);
  const token = signedIn.json().token;
  assert.match(token, /^rcs_/);
  return { units, email, token };
}

it("crew sign in on the field app only; others use the console", async () => {
  const { email } = await crewSetup();
  const consoleTry = await app.inject({
    method: "POST",
    url: "/v1/session",
    payload: { email, password: PASSWORD },
    remoteAddress: "10.0.0.7",
  });
  assert.equal(consoleTry.statusCode, 403);
  assert.equal(consoleTry.headers["set-cookie"], undefined);
  const operatorTry = await fieldSignIn(emails.operator);
  assert.equal(operatorTry.statusCode, 403);
  assert.equal((await fieldSignIn(email, "wrong")).statusCode, 401);
});

it("a crew member starts a shift on one of their organisation's units", async () => {
  const { units, token } = await crewSetup();
  const id = await openIncident();
  assert.equal(
    (await call(token, "GET", "/v1/incidents")).statusCode,
    403,
    "nothing but shift set-up before a shift starts",
  );
  const listed = (await call(token, "GET", "/v1/units")).json().units;
  assert.ok(listed.some((unit) => unit.unitId === units.a));
  assert.ok(!listed.some((unit) => unit.unitId === units.other));
  const other = await call(token, "PUT", "/v1/field/shift", {
    unitId: units.other,
  });
  assert.equal(other.statusCode, 422);
  const started = await call(token, "PUT", "/v1/field/shift", {
    unitId: units.a,
  });
  assert.equal(started.statusCode, 200, started.body);
  assert.equal(started.json().user.shift.unitId, units.a);
  const session = (await call(token, "GET", "/v1/session")).json().user;
  assert.equal(session.shift.unitId, units.a);
  // The unit is not on this incident yet: the crew cannot see it.
  assert.equal(
    (await call(token, "GET", `/v1/incidents/${id}/events`)).statusCode,
    404,
  );
});

it("operators add registered units to an incident, once each", async () => {
  const { units } = await crewSetup();
  const id = await openIncident();
  const join = (unitId, name = "Whatever") =>
    call(tokens.operator, "POST", `/v1/incidents/${id}/events`, {
      type: "unit.joined",
      payload: { unitId, name },
    });
  assert.equal((await join("unt_missing")).statusCode, 422);
  assert.equal((await join(units.other)).statusCode, 422);
  const joined = await join(units.a);
  assert.equal(joined.statusCode, 201, joined.body);
  assert.match(joined.json().event.payload.name, /^Unit A-/);
  assert.equal((await join(units.a)).statusCode, 422);
});

it("crew act only for their own unit, on incidents it has joined", async () => {
  const { units, token } = await crewSetup();
  await call(token, "PUT", "/v1/field/shift", { unitId: units.a });
  const id = await openIncident();
  const hidden = await openIncident();
  const post = (credential, incident, body) =>
    call(credential, "POST", `/v1/incidents/${incident}/events`, body);
  for (const unitId of [units.a, units.b])
    await post(tokens.operator, id, {
      type: "unit.joined",
      payload: { unitId, name: "x" },
    });
  const incidents = (await call(token, "GET", "/v1/incidents")).json()
    .incidents;
  assert.ok(incidents.some((incident) => incident.incidentId === id));
  assert.ok(!incidents.some((incident) => incident.incidentId === hidden));

  const own = await post(token, id, {
    type: "unit.device_report",
    payload: { ...report(1), deviceId: "phone-1", unitId: units.a },
  });
  assert.equal(own.statusCode, 201, own.body);
  assert.equal(own.json().event.actor.kind, "crew");
  assert.equal(own.json().event.actor.name, "Thandi Crew");
  assert.equal(own.json().event.actor.unitId, units.a);
  assert.equal(own.json().event.source, "field-app");
  const asOther = await post(token, id, {
    type: "unit.device_report",
    payload: { ...report(1), deviceId: "phone-1", unitId: units.b },
  });
  assert.equal(asOther.statusCode, 403);
  const elsewhere = await post(token, hidden, {
    type: "unit.device_report",
    payload: { ...report(1), deviceId: "phone-1", unitId: units.a },
  });
  assert.equal(elsewhere.statusCode, 404);

  const order = (unitId) => ({
    type: "order.issued",
    payload: {
      orderId: randomUUID(),
      unitId,
      objective: { name: "Rivonia Rd", coordinates: [28.05, -26.1] },
    },
  });
  assert.equal((await post(token, id, order(units.a))).statusCode, 403);
  const forB = order(units.b);
  await post(tokens.operator, id, forB);
  const forA = order(units.a);
  await post(tokens.operator, id, forA);
  const ack = (orderId) =>
    post(token, id, { type: "order.acknowledged", payload: { orderId } });
  assert.equal((await ack(forB.payload.orderId)).statusCode, 403);
  assert.equal((await ack(forA.payload.orderId)).statusCode, 201);

  const sighting = await post(token, id, {
    type: "sighting.reported",
    payload: {
      sightingId: randomUUID(),
      reporter: { kind: "unit", unitId: units.a },
      observedAt: new Date(Date.now() - 2000).toISOString(),
      approximateLocation: [28.05, -26.1],
      uncertaintyMetres: 50,
      description: "White SUV heading north",
    },
  });
  assert.equal(sighting.statusCode, 201, sighting.body);
});

it("signing out of the field app ends the shift and the session", async () => {
  const { units, token } = await crewSetup();
  const { shiftId } = (
    await call(token, "PUT", "/v1/field/shift", { unitId: units.a })
  ).json().user.shift;
  assert.equal((await call(token, "DELETE", "/v1/session")).statusCode, 204);
  assert.equal((await call(token, "GET", "/v1/session")).statusCode, 401);
  const { rows } = await db.query(
    "SELECT ended_at FROM unit_shifts WHERE id = $1",
    [shiftId],
  );
  assert.ok(rows[0].ended_at, "the shift has an end time");
});

it("repeated failed sign-ins are slowed down", async () => {
  const email = `limit-${randomUUID()}@example.test`;
  const attempt = () =>
    app.inject({
      method: "POST",
      url: "/v1/session",
      payload: { email, password: "wrong password" },
      remoteAddress: `10.0.0.${Math.floor(Math.random() * 200)}`,
    });
  for (let i = 0; i < 10; i++) assert.equal((await attempt()).statusCode, 401);
  assert.equal((await attempt()).statusCode, 429);
});
