import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.argv[2] ?? "http://127.0.0.1:5175/";
const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox", "--use-gl=swiftshader", "--enable-webgl"],
});
const errors = [];

async function openSeed(seed, viewport = { width: 1500, height: 950 }) {
  const page = await browser.newPage({
    viewport,
    ignoreHTTPSErrors: true,
  });
  page.on("pageerror", (error) => errors.push(String(error)));
  const url = new URL(base);
  url.searchParams.set("scenarioSeed", String(seed));
  await page.goto(url.toString(), {
    waitUntil: "domcontentloaded",
    timeout: 90000,
  });
  return page;
}

async function confirmProposal(page) {
  const proposal = page.getByLabel("Coordinated response proposal");
  assert.match(await proposal.innerText(), /transparent scenario analysis/i);
  await proposal.locator("ol li").first().waitFor();
  const proposedCount = await proposal.locator("ol li").count();
  assert(proposedCount > 0);
  assert.match(await proposal.innerText(), /Current-traffic legal-route ETA/i);
  assert.equal(await page.locator(".activity-operator_action").count(), 0);
  await page.waitForFunction(
    () => document.querySelector("#globe")?.__recoveryViewer,
  );
  const routes = await page
    .locator("#globe")
    .evaluate((host) =>
      host.__recoveryViewer.entities.values
        .filter((entity) => entity.id.startsWith("coordinated-proposal-route-"))
        .map((entity) => entity.id),
    );
  assert.equal(routes.length, proposedCount);
  await proposal
    .getByRole("button", { name: "Review proposal in Operator plan" })
    .click();
  assert.equal(await page.locator(".activity-operator_action").count(), 0);
  await page.getByRole("button", { name: "Review combined plan" }).click();
  const review = page.getByRole("dialog", { name: "Review operator plan" });
  assert.match(
    await review.innerText(),
    new RegExp(`${proposedCount} simulated orders? at 00:00`),
  );
  assert.match(
    await review.innerText(),
    /does not reveal a future observation/i,
  );
  await review.getByRole("button", { name: "Confirm simulated plan" }).click();
  assert.equal(
    await page.locator(".activity-operator_action").count(),
    proposedCount,
  );
  return page.getByRole("slider", { name: "Scenario time in seconds" });
}

const seed2 = await openSeed(2);
const proposal2 = await seed2
  .getByLabel("Coordinated response proposal")
  .innerText();
assert.match(proposal2, /Unit 02 → 5th Street × Park Lane/);
assert.match(proposal2, /Unit 03 → 5th Street × Norwich Close/);
await seed2.screenshot({
  path: "/tmp/recovery-coordinated-proposal-before-confirmation.png",
  fullPage: true,
});
const slider2 = await confirmProposal(seed2);
await slider2.fill("5");
assert.match(
  await seed2.locator(".unit-card").nth(1).innerText(),
  /Responding/,
);
assert.match(
  await seed2.locator(".unit-card").nth(2).innerText(),
  /Responding/,
);
await slider2.fill("55");
const lastConfirmedAt55 = await seed2
  .locator(".location-box strong")
  .innerText();
await slider2.fill("61");
assert.equal(
  await seed2.locator(".location-box strong").innerText(),
  lastConfirmedAt55,
);
assert.match(
  await seed2.locator(".observation-overlay").innerText(),
  /Observed at 00:59; available at 01:01/,
);
await slider2.fill("0");
await seed2
  .getByRole("button", { name: "Save no-new-order reference at 00:00" })
  .click();
await slider2.fill("90");
const comparison2 = seed2.getByRole("region", { name: "Compare runs" });
assert.match(
  await comparison2.innerText(),
  /No valid observation available by the 01:30 deadline/,
);
await comparison2
  .getByRole("button", { name: /Replay Coordinated response 0s to 01:30/ })
  .click();
const compared2 = await comparison2.innerText();
assert.match(compared2, /posted-junction at 5th Street × Norwich Close/);
assert.match(compared2, /posted-junction at 5th Street × Park Lane/);
assert.match(compared2, /observed 00:42 · available 00:44/);
assert.match(compared2, /observed 00:59 · available 01:01/);
await seed2.screenshot({
  path: "/tmp/recovery-coordinated-seed2.png",
  fullPage: true,
});
await seed2.close();

const seed27 = await openSeed(27);
const slider27 = await confirmProposal(seed27);
await slider27.fill("90");
assert.match(
  await seed27.getByRole("region", { name: "Compare runs" }).innerText(),
  /No valid observation available by the 01:30 deadline/,
);
await seed27.screenshot({
  path: "/tmp/recovery-coordinated-seed27.png",
  fullPage: true,
});
await seed27.close();

const flexible = await openSeed(27);
const composer = flexible.locator(".operator-plan");
await composer
  .getByRole("button", { name: /Build unit plan at 00:00/ })
  .click();
await composer
  .getByRole("combobox", { name: "Plan order 1 unit" })
  .selectOption("unit-1");
await composer
  .getByRole("combobox", { name: "Plan order 1 junction" })
  .selectOption("junction-5");
await composer.getByRole("button", { name: "Add eligible unit" }).click();
await composer
  .getByRole("combobox", { name: "Plan order 2 unit" })
  .selectOption("unit-2");
await composer
  .getByRole("combobox", { name: "Plan order 2 junction" })
  .selectOption("junction-7");
await composer.getByRole("button", { name: "Add eligible unit" }).click();
await composer
  .getByRole("combobox", { name: "Plan order 3 unit" })
  .selectOption("unit-3");
assert.equal(
  await composer
    .getByRole("button", { name: "Review combined plan" })
    .isDisabled(),
  true,
);
assert.equal(await flexible.locator(".activity-operator_action").count(), 0);
await composer
  .getByRole("combobox", { name: "Plan order 3 junction" })
  .selectOption("junction-3");
assert.equal(
  await composer
    .getByRole("button", { name: "Add eligible unit" })
    .isDisabled(),
  true,
);
assert.match(await composer.innerText(), /Combined configured coverage/);
assert.match(await composer.innerText(), /Current-traffic route shown on map/g);
await flexible.waitForFunction(
  () =>
    document
      .querySelector("#globe")
      ?.__recoveryViewer?.entities.values.filter((entity) =>
        entity.id.startsWith("coordinated-proposal-route-"),
      ).length === 3,
);
await composer.getByRole("button", { name: "Review combined plan" }).click();
const allReview = flexible.getByRole("dialog", {
  name: "Review operator plan",
});
assert.match(await allReview.innerText(), /3 simulated orders at 00:00/);
assert.match(await allReview.innerText(), /ascending unit ID order/);
await allReview.getByRole("button", { name: "Confirm simulated plan" }).click();
assert.equal(await flexible.locator(".activity-operator_action").count(), 3);
await flexible
  .getByRole("slider", { name: "Scenario time in seconds" })
  .fill("90");
await flexible
  .getByRole("slider", { name: "Scenario time in seconds" })
  .fill("0");
await composer.getByRole("button", { name: /Revise Plan 1/ }).click();
await composer.getByRole("button", { name: "Remove plan order 3" }).click();
await composer.getByRole("button", { name: "Remove plan order 2" }).click();
assert.match(await composer.innerText(), /Order 1/);
await composer.getByRole("button", { name: "Review combined plan" }).click();
const oneReview = flexible.getByRole("dialog", {
  name: "Review operator plan",
});
assert.match(await oneReview.innerText(), /1 simulated order at 00:00/);
await oneReview.getByRole("button", { name: "Confirm simulated plan" }).click();
assert.equal(await flexible.locator(".activity-operator_action").count(), 1);
await flexible
  .getByRole("slider", { name: "Scenario time in seconds" })
  .fill("90");
assert.equal(await flexible.locator(".activity-operator_action").count(), 1);
assert.match(
  await flexible.getByRole("region", { name: "Compare runs" }).innerText(),
  /Plan 1/,
);
await flexible.screenshot({
  path: "/tmp/recovery-flexible-plan.png",
  fullPage: true,
});
await flexible.close();

const seed10 = await openSeed(10);
const slider10 = await confirmProposal(seed10);
await slider10.fill("0");
await seed10
  .getByRole("button", { name: "Save no-new-order reference at 00:00" })
  .click();
await slider10.fill("90");
const comparison10 = seed10.getByRole("region", { name: "Compare runs" });
assert.match(await comparison10.innerText(), /mobile following on 11th Street/);
assert.match(
  await comparison10.innerText(),
  /observed 01:28 · available 01:30/,
);
await comparison10
  .getByRole("button", { name: /Replay Coordinated response 0s to 01:30/ })
  .click();
assert.match(await comparison10.innerText(), /observation in the control only/);
await seed10.screenshot({
  path: "/tmp/recovery-coordinated-seed10.png",
  fullPage: true,
});
await seed10.close();

const mobile = await openSeed(2, { width: 390, height: 844 });
assert.equal(
  await mobile.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  ),
  true,
);
assert.equal(
  await mobile
    .getByLabel("Coordinated response proposal")
    .getByRole("button", { name: "Review proposal in Operator plan" })
    .count(),
  1,
);
await mobile.screenshot({
  path: "/tmp/recovery-coordinated-mobile.png",
  fullPage: true,
});
await mobile.close();

assert.deepEqual(errors, []);
console.log(
  "Coordinated proposal, no-sighting, and mobile control browser cases passed",
);
await browser.close();
