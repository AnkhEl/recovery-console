import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
const web = JSON.parse(readFileSync("apps/web/package.json", "utf8"));
assert(web.dependencies.cesium, "Cesium must be package-managed");
for (const file of [
  "apps/web/index.html",
  "apps/web/src/main.tsx",
  "apps/web/src/components/CesiumMap.tsx",
  "apps/web/vite.config.ts",
  "apps/web/public/route.json",
  "apps/web/public/coordination-graph.json",
  "packages/core/src/model.ts",
  "packages/core/src/scenario.ts",
  "package-lock.json",
])
  assert(existsSync(file), `Missing ${file}`);
assert(
  JSON.parse(readFileSync("apps/web/public/route.json", "utf8")).coordinates
    .length > 2,
);
assert(existsSync("apps/web/public/CESIUM-LICENSE.md"));
assert(existsSync("apps/web/public/CESIUM-THIRD-PARTY.json"));
assert(!existsSync("dist") && !existsSync("apps/web/dist"));
console.log("PASS: package-managed Cesium, source, route, and lockfile.");
