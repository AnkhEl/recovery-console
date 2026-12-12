// Run the browser reviews against a dev server and report one result table.
//
//   npm run review                      start a dev server, run every review
//   npm run review -- trail camera      run reviews whose names contain a filter
//   npm run review -- --url http://127.0.0.1:5173/   use a running server
//
// Reviews need Chromium (`npx playwright install chromium`) and network access
// to the map tile providers. They run one at a time: several reviews replay
// minutes of scenario time with software WebGL and compete for CPU.
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";

const REVIEWS = readdirSync("scripts")
  .filter((name) => /review\.mjs$/.test(name) || name === "street-check.mjs")
  .filter((name) => name !== "review.mjs")
  .concat("full-replay.mjs")
  .sort();

const args = process.argv.slice(2);
const urlIndex = args.indexOf("--url");
const givenUrl = urlIndex >= 0 ? args[urlIndex + 1] : null;
const filters =
  urlIndex >= 0
    ? args.filter((_, index) => index !== urlIndex && index !== urlIndex + 1)
    : args;
const selected = REVIEWS.filter(
  (name) => !filters.length || filters.some((filter) => name.includes(filter)),
);
if (!selected.length) {
  console.error(`No review matches ${filters.join(", ")}`);
  process.exit(2);
}

const run = (command, commandArgs, options = {}) =>
  new Promise((resolve) => {
    const child = spawn(command, commandArgs, { stdio: "pipe", ...options });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output }));
  });

async function startServer() {
  const port = 5180;
  const server = spawn(
    "npx",
    ["vite", "--port", String(port), "--strictPort"],
    { cwd: "apps/web", stdio: "ignore", detached: true },
  );
  const url = `http://127.0.0.1:${port}/`;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      if ((await fetch(url)).ok) {
        // Warm the module graph so the first review does not time out on it.
        await fetch(`${url}src/main.tsx`);
        return { url, stop: () => process.kill(-server.pid) };
      }
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  process.kill(-server.pid);
  throw new Error(`Dev server did not start on port ${port}`);
}

const server = givenUrl
  ? { url: givenUrl, stop: () => {} }
  : await startServer();
const results = [];
try {
  for (const name of selected) {
    const started = Date.now();
    process.stdout.write(`${name} … `);
    const { code, output } = await run(
      "node",
      [`scripts/${name}`, server.url],
      { env: { ...process.env } },
    );
    const seconds = Math.round((Date.now() - started) / 1000);
    const passed = code === 0;
    console.log(`${passed ? "PASS" : "FAIL"} (${seconds}s)`);
    if (!passed) {
      const reason = output
        .split("\n")
        .filter((line) => !/^\s+at /.test(line))
        .find((line) => /Error|Expected|expected/.test(line));
      console.log(`    ${reason?.trim() ?? `exit code ${code}`}`);
    }
    results.push({ name, passed });
  }
} finally {
  server.stop();
}
const failed = results.filter((result) => !result.passed);
console.log(
  `\n${results.length - failed.length}/${results.length} browser reviews passed`,
);
process.exit(failed.length ? 1 : 0);
