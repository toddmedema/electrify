import fs from "node:fs/promises";
import path from "node:path";
import { expect, Page, test } from "./fixtures";
import { openFleet, openMapProjectCatalogue, openPane } from "./layout";
import { shotAsset } from "./shot-asset";
import { readShotRequest, ShotRequest } from "./shot-request";

// Runner for `npm run shot`; see scripts/dev/shot.js. It starts the game and opens panes with
// the same helpers the specs use, then writes one small PNG per viewport and theme.
const request = readShotRequest();

const TOOL_LABELS = {
  trade: "Agreements",
  programs: "Programs",
  insights: "Insights",
  events: "Events",
  scenario: "Scenario",
} as const;

async function openView(page: Page, view: ShotRequest["view"]) {
  const map = page.getByRole("region", { name: "Regional map workspace" });
  if (view === "facilities") {
    await openFleet(page);
  } else if (view === "map") {
    await expect(map.locator('canvas[data-renderer="ready"]')).toBeVisible();
  } else if (view === "build") {
    await expect(map).toBeVisible();
    await openMapProjectCatalogue(page);
  } else {
    const label = TOOL_LABELS[view];
    await openPane(
      page.getByRole("region", { name: label, exact: true }),
      page.getByRole("button", { name: label, exact: true }),
    );
  }
}

test("capture", async ({ page, colorScheme }, info) => {
  const file = path.join(
    request.outDir,
    `${request.name}-${info.project.name}.png`,
  );
  // A failed repeat capture must not leave the previous run's image looking current.
  await fs.rm(file, { force: true });
  await page.addInitScript((mode) => {
    // The same preferences the specs set: a fixed theme and no audio.
    localStorage.setItem("theme", mode);
    localStorage.setItem("audioEnabled", "false");
  }, colorScheme ?? "light");
  if (request.buildDir) {
    const root = await fs.realpath(request.buildDir);
    await page.context().route(request.baseURL + "/**", async (route) => {
      const url = new URL(route.request().url());
      return route.fulfill(await shotAsset(root, url));
    });
  }
  const response = await page.goto(request.route);
  if (response && response.status() >= 400)
    throw new Error(`${request.route} returned HTTP ${response.status()}`);
  if (request.game) {
    const start = page.getByRole("button", { name: "Start game", exact: true });
    // An unknown scenario id loads a page without this button; say so instead of letting the
    // click run into the two-minute test timeout.
    await expect(
      start,
      `${request.route} shows no "Start game" button (is the scenario id valid?)`,
    ).toBeVisible();
    await start.click();
    await expect(page.getByText("Loading", { exact: true })).toBeHidden();
    // A new game starts paused already; make sure, so the capture cannot change mid-delay.
    const running = page
      .getByRole("button", { name: "pause", exact: true })
      .and(page.locator('[aria-pressed="false"]'));
    if (await running.count()) await running.first().click();
    await openView(page, request.view);
  }
  if (request.delay) await page.waitForTimeout(request.delay);

  await fs.mkdir(request.outDir, { recursive: true });
  const options = { animations: "disabled" as const };
  let note = "";
  let png: Buffer;
  if (request.clip) {
    const matches = page.locator(request.clip);
    await expect(
      matches.first(),
      `--clip ${request.clip} should match a visible element`,
    ).toBeVisible();
    const count = await matches.count();
    if (count > 1) note = `  (first of ${count} matches)`;
    png = await matches.first().screenshot(options);
  } else
    png = await page.screenshot({ ...options, fullPage: request.fullPage });

  await fs.writeFile(file, png);
  // PNG header: width and height are the first two big-endian words after the signature.
  console.log(
    `${file}  ${png.readUInt32BE(16)}x${png.readUInt32BE(20)}  ${Math.max(1, Math.round(png.length / 1024))} KB${note}`,
  );
});
