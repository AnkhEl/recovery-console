// Sending unit reports: order, offline queue, retries and stopping.
import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const compiled = await build({
  entryPoints: [new URL("../src/reportSender.ts", import.meta.url).pathname],
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const {
  ReportSender,
  failureFor,
  reportIntervalMs,
  ACTIVE_REPORT_INTERVAL_MS,
  SAVING_REPORT_INTERVAL_MS,
} = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`
);

const report = (second) => ({
  deviceTimestamp: new Date(Date.UTC(2026, 11, 14, 8, 0, second)).toISOString(),
});
class HttpError extends Error {
  constructor(status) {
    super(`status ${status}`);
    this.status = status;
  }
}
const statusOf = (error) => error.status ?? 0;
const settle = () => new Promise((resolve) => setImmediate(resolve));

function server() {
  const received = [];
  let failWith = null;
  return {
    received,
    fail(status) {
      failWith = status;
    },
    async send(r) {
      if (failWith !== null) throw new HttpError(failWith);
      received.push(r.deviceTimestamp);
    },
  };
}

test("sends reports in order, once each", async () => {
  const s = server();
  const sender = new ReportSender(s.send, statusOf);
  sender.offer(report(1));
  sender.offer(report(2));
  sender.offer(report(2)); // same fix again
  sender.offer(report(1)); // older than one already offered
  await settle();
  assert.deepEqual(
    s.received,
    [report(1), report(2)].map((r) => r.deviceTimestamp),
  );
  assert.equal(sender.current.queued, 0);
  assert.notEqual(sender.current.lastSentAt, null);
});

test("holds reports without signal and sends them later with their own times", async () => {
  const s = server();
  const sender = new ReportSender(s.send, statusOf);
  s.fail(0);
  sender.offer(report(1));
  sender.offer(report(2));
  await settle();
  assert.equal(sender.current.queued, 2);
  assert.match(sender.current.problem, /status 0/);
  s.fail(null);
  sender.offer(report(3));
  await settle();
  assert.deepEqual(
    s.received,
    [1, 2, 3].map((n) => report(n).deviceTimestamp),
  );
  assert.equal(sender.current.problem, "");
});

test("a full queue drops the oldest reports and counts them", async () => {
  const s = server();
  const sender = new ReportSender(s.send, statusOf, undefined, 3);
  s.fail(503);
  for (const n of [1, 2, 3, 4, 5]) sender.offer(report(n));
  await settle();
  assert.equal(sender.current.queued, 3);
  assert.equal(sender.current.dropped, 2);
  s.fail(null);
  await sender.flush();
  assert.deepEqual(
    s.received,
    [3, 4, 5].map((n) => report(n).deviceTimestamp),
  );
});

test("a refused report is dropped and sharing carries on", async () => {
  const s = server();
  const sender = new ReportSender(s.send, statusOf);
  s.fail(422);
  sender.offer(report(1));
  await settle();
  assert.equal(sender.current.queued, 0);
  assert.equal(sender.current.stopped, null);
  s.fail(null);
  sender.offer(report(2));
  await settle();
  assert.deepEqual(s.received, [report(2).deviceTimestamp]);
});

test("a closed incident or ended session stops sharing", async () => {
  const s = server();
  const changes = [];
  const sender = new ReportSender(s.send, statusOf, (state) =>
    changes.push(state),
  );
  s.fail(403);
  sender.offer(report(1));
  sender.offer(report(2));
  await settle();
  assert.match(sender.current.stopped, /status 403/);
  assert.equal(sender.current.queued, 0);
  s.fail(null);
  sender.offer(report(3));
  await settle();
  assert.deepEqual(s.received, []);
  assert(changes.some((state) => state.stopped));
});

test("failures are classified", () => {
  assert.equal(failureFor(0), "retry");
  assert.equal(failureFor(502), "retry");
  assert.equal(failureFor(429), "retry");
  assert.equal(failureFor(401), "stop");
  assert.equal(failureFor(403), "stop");
  assert.equal(failureFor(400), "drop");
  assert.equal(failureFor(422), "drop");
});

test("reports less often on a low battery without a charger", () => {
  assert.equal(
    reportIntervalMs({ level: 0.8, charging: false }),
    ACTIVE_REPORT_INTERVAL_MS,
  );
  assert.equal(
    reportIntervalMs({ level: 0.1, charging: false }),
    SAVING_REPORT_INTERVAL_MS,
  );
  assert.equal(
    reportIntervalMs({ level: 0.1, charging: true }),
    ACTIVE_REPORT_INTERVAL_MS,
  );
  assert.equal(
    reportIntervalMs({ level: null, charging: false }),
    ACTIVE_REPORT_INTERVAL_MS,
  );
});
