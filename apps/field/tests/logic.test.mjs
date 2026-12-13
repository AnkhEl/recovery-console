// Field app logic: device reports from GPS fixes, distances and directions.
import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const compiled = await build({
  entryPoints: [new URL("../src/logic.ts", import.meta.url).pathname],
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const { deviceReport, distanceText, formatAge, directionsUrl } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`
);

const fix = (coords, timestamp = Date.parse("2026-12-13T10:00:00.000Z")) => ({
  timestamp,
  coords: {
    latitude: -26.1076,
    longitude: 28.0567,
    accuracy: 8.4,
    heading: 91.6,
    speed: 12.5,
    ...coords,
  },
});

test("a report carries the fix's own time, never the sending time", () => {
  const report = deviceReport(fix({}), "unt_1", "phone-1");
  assert.equal(report.deviceTimestamp, "2026-12-13T10:00:00.000Z");
  assert.deepEqual(report.coordinates, [28.0567, -26.1076]);
  assert.equal(report.accuracyMetres, 8);
  assert.equal(report.headingDegrees, 92);
  assert.equal(report.speedKmh, 45);
  assert.equal(report.unitId, "unt_1");
});

test("unknown heading and speed are reported as unknown, not zero", () => {
  const report = deviceReport(
    fix({ heading: -1, speed: -1, accuracy: null }),
    "unt_1",
    "phone-1",
  );
  assert.equal(report.headingDegrees, null);
  assert.equal(report.speedKmh, null);
  assert.equal(report.accuracyMetres, 50);
});

test("distance and direction read naturally", () => {
  assert.equal(distanceText([28.0, -26.1], [28.0, -26.097]), "330 m N");
  assert.equal(distanceText([28.0, -26.1], [28.02, -26.12]), "3.0 km SE");
  assert.equal(formatAge(65), "1m 05s");
  assert.match(directionsUrl([28.05, -26.1]), /destination=-26.1,28.05/);
});
