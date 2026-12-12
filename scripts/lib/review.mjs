// Shared helpers for the Playwright browser reviews in scripts/*review*.mjs.
import { chromium } from "playwright";

/**
 * The review target: the base URL passed as the first argument (default: the
 * dev server) plus any scenario parameters the review depends on, such as
 * `scenarioSeed`. Parameters are always applied, so a review cannot silently
 * run against the wrong scenario when only a base URL is given.
 */
export function reviewUrl(params = {}) {
  const url = new URL(process.argv[2] || "http://127.0.0.1:5173/");
  for (const [key, value] of Object.entries(params))
    url.searchParams.set(key, String(value));
  return url.href;
}

export const launchReviewBrowser = () =>
  chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--use-gl=swiftshader", "--enable-webgl"],
  });

/**
 * Wait until the map reports a final imagery state. Tiles come from external
 * providers and can take well over 30 seconds with software WebGL, so reviews
 * wait on the visible state instead of sleeping for a fixed time.
 */
export async function waitForMapMode(
  page,
  modes = ["STREET MAP"],
  timeout = 120000,
) {
  await page.waitForFunction(
    (expected) =>
      expected.includes(
        document.querySelector(".map-mode")?.textContent?.trim(),
      ),
    modes,
    { timeout },
  );
  return page.locator(".map-mode").innerText();
}
