import { expect, test } from "./fixtures";
import type { MapCanvas } from "../src/components/base/territory-3d/Types";
import type { Page } from "@playwright/test";
import { readSavedGame } from "./save-fixture";
import {
  openMapProjectCatalogue,
  panToTerritoryMapTile,
  returnToTerritoryMap,
  selectTerritoryMapTile,
  setMapProjectCapacity,
  showMapFacilityStatus,
} from "./layout";
import { getTerritoryTile } from "../src/helpers/TerritoryTiles";
import { territoryTileViews } from "../src/helpers/TerritoryMapState";
import { currentTick } from "../src/helpers/GameSelectors";
import { reviewScreenshot } from "./review-screenshot";
import { loadSimData } from "../src/testing/SimData";
import {
  projectCatalogue,
  projectReview,
  projectSiteCapitalCost,
  projectSiteQuote,
  selectProject,
} from "../src/helpers/ProjectBuild";
import { formatPurchasePrice } from "../src/helpers/Format";
import { TICK_MINUTES, TICK_MS } from "../src/Constants";
import { pauseBrowserClock } from "./browser-clock";

async function start(page: Page, theme: "light" | "dark") {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((mode) => {
    localStorage.setItem("theme", mode);
    localStorage.setItem("audioEnabled", "false");
  }, theme);
  await page.goto("/?scenario=116");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const pause = page.getByRole("button", { name: "pause", exact: true });
  await expect(pause).toBeVisible();
  if ((await pause.getAttribute("aria-pressed")) !== "true")
    await pause.click();
  const network = await returnToTerritoryMap(page);
  await expect(
    page.locator("#appbar:visible [data-save-state]").first(),
  ).toHaveAttribute("data-save-state", "saved");
  return network;
}

test("keeps project actions reachable on a short landscape display", async ({
  page,
}) => {
  await page.setViewportSize({ width: 640, height: 320 });
  await start(page, "light");
  const catalogue = await openMapProjectCatalogue(page);
  await setMapProjectCapacity(catalogue, false, "10");
  await catalogue.getByRole("button", { name: "Select site for Wind" }).click();
  await selectTerritoryMapTile(page, getTerritoryTile("champlain:site-13")!);
  const surface = page.getByRole("dialog", { name: "Wind · 20MW" });
  for (const name of ["Cash", "Loan", "Cancel"])
    await expect(
      surface.getByRole("button", { name, exact: true }),
    ).toBeInViewport({ ratio: 1 });
});

test("explains a rejected Solar site on hover or tap", async ({
  page,
  isMobile,
}) => {
  const map = await start(page, "dark");
  const game = (await readSavedGame(page))!;
  const mountain = territoryTileViews(game).find(
    ({ tile, reserved, connectable }) =>
      tile.terrain === "mountain" && !reserved && connectable,
  )!.tile;
  const catalogue = await openMapProjectCatalogue(page, map);
  await setMapProjectCapacity(catalogue, false, "12");
  await catalogue
    .getByRole("button", { name: /^(Choose sites|Select site) for Solar$/ })
    .click();
  const planner = page.locator(".tileWorkspaceProject:visible");
  await expect(
    planner.getByRole("heading", { name: "Solar · 40MW" }),
  ).toBeVisible();

  const target = await panToTerritoryMapTile(page, mountain, map);
  await target.focus();
  const tooltip = map.locator(".territoryMapTooltip");
  const reason = "Solar is too large for this site. Up to 25MW here.";
  await expect(target).toHaveAccessibleName(new RegExp("Up to 25MW here"));
  await target.evaluate((element) => element.blur());
  await expect(tooltip).toBeHidden();
  if (isMobile) await target.tap();
  else await target.hover();
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText(reason);
  await expect(planner.getByText("Choose a highlighted site.")).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`plans before connecting, retains size across sites, and builds the exact site · ${theme}`, async ({
    page,
  }, testInfo) => {
    await page.clock.install();
    await page.addInitScript(() => {
      Math.random = () => 2485206553 / 2 ** 32;
    });
    const network = await start(page, theme);
    const before = (await readSavedGame(page))!;
    await expect(network.locator(".territoryFacilityStatusLayer")).toHaveCount(
      0,
    );
    await showMapFacilityStatus(network);
    await expect(
      network.getByRole("button", { name: "Build", exact: true }),
    ).toHaveCount(0);
    await network
      .getByRole("button", { name: "Rapid connection mode", exact: true })
      .click();
    await expect(network.locator(".territoryMap")).toHaveAttribute(
      "data-buy-mode",
      "true",
    );
    const catalogue = await openMapProjectCatalogue(page);
    const surface = page.locator(".tileWorkspaceSurface");
    const peakW = 30e6;
    const projectTitle = "Wind · 30MW";
    await setMapProjectCapacity(catalogue, false, "11");
    await catalogue
      .getByRole("button", { name: /^(Choose sites|Select site) for Wind$/ })
      .click();
    await expect(network.locator(".territoryMap")).toHaveAttribute(
      "data-buy-mode",
      "false",
    );
    await expect(
      surface.getByRole("heading", { name: projectTitle, exact: true }),
    ).toBeVisible();
    await expect(
      surface.getByText("Choose a highlighted site.", { exact: true }),
    ).toBeVisible();
    await expect(
      network.locator('[data-project-site="owned"]').first(),
    ).toBeVisible();
    await expect(
      network.locator('[data-project-site="connection"]').first(),
    ).toBeVisible();
    if (page.viewportSize()!.width < 741) {
      const sheet = (await surface.boundingBox())!;
      const map = (await network.locator(".territoryMap").boundingBox())!;
      expect(sheet.height).toBeLessThanOrEqual(map.height * 0.55 + 1);
      expect(sheet.y - map.y).toBeGreaterThanOrEqual(160);
    }
    loadSimData(before.location);
    const project = selectProject(
      projectCatalogue(before, peakW, false).find(
        ({ name }) => name === "Wind",
      )!,
    );
    const owned = await selectTerritoryMapTile(
      page,
      getTerritoryTile("champlain:site-13")!,
    );
    const ownedQuote = projectSiteQuote(before, project, "champlain:site-13");
    expect(ownedQuote.facility).toBeDefined();
    if (!ownedQuote.facility)
      throw new Error("Owned site has no project quote");
    await expect(owned.locator(".territoryTilePrice b")).toHaveText(
      formatPurchasePrice(projectSiteCapitalCost(ownedQuote)),
    );
    await expect(owned).toHaveAccessibleName(/Already connected/);
    await expect(
      surface.getByRole("heading", { name: projectTitle, exact: true }),
    ).toBeVisible();
    await expect(surface.getByText("Connected", { exact: true })).toBeVisible();
    const loanButton = surface.getByRole("button", {
      name: "Loan",
      exact: true,
    });
    await expect(loanButton).toHaveAccessibleDescription(
      /\d+\.\d+%\/yr · \d+ yr/,
    );
    const comparison = surface.getByRole("table", {
      name: "Cash and loan comparison",
    });
    const cashColumn = comparison.getByRole("columnheader", { name: "Cash" });
    const loanColumn = comparison.getByRole("columnheader", { name: "Loan" });
    await expect(cashColumn).toBeInViewport();
    await expect(loanColumn).toBeInViewport();
    const cashHead = (await cashColumn.boundingBox())!;
    const loanHead = (await loanColumn.boundingBox())!;
    expect(Math.abs(cashHead.y - loanHead.y)).toBeLessThanOrEqual(1);
    expect(cashHead.x + cashHead.width).toBeLessThanOrEqual(loanHead.x + 1);
    await expect(
      comparison.getByRole("rowheader", { name: "Total", exact: true }),
    ).toBeInViewport({ ratio: 0.95 });
    await reviewScreenshot(surface, {
      path: testInfo.outputPath(`project-payments-${theme}.png`),
      animations: "disabled",
    });

    const target = await selectTerritoryMapTile(
      page,
      getTerritoryTile("green-uplands:site-1")!,
    );
    const connectionQuote = projectSiteQuote(
      before,
      project,
      "green-uplands:site-1",
    );
    expect(connectionQuote.facility).toBeDefined();
    if (
      !connectionQuote.facility ||
      !connectionQuote.connection ||
      !("connectionMinute" in connectionQuote.connection)
    )
      throw new Error("Adjacent site has no timed connection quote");
    expect(connectionQuote.connectionCost).toBeGreaterThan(0);
    expect(connectionQuote.facility.buildCost).not.toBe(
      ownedQuote.facility.buildCost,
    );
    await expect(target.locator(".territoryTilePrice")).toContainText(
      formatPurchasePrice(projectSiteCapitalCost(connectionQuote)),
    );
    await expect(target).toHaveAccessibleName(/Connection included/);
    await expect(target.locator(".territoryTileProduction")).toBeVisible();
    await expect(target).toHaveAccessibleName(
      /estimated output vs flat terrain/,
    );
    await expect(
      surface.getByRole("heading", { name: projectTitle, exact: true }),
    ).toBeVisible();
    for (const label of [
      "Transmission connection",
      "Facility construction",
      "Total project cost",
      "Estimated online",
    ])
      await expect(surface.getByText(label, { exact: true })).toBeVisible();
    await expect(
      surface.getByRole("button", { name: "Loan", exact: true }),
    ).toHaveCount(0);
    const explored = (await readSavedGame(page))!;
    expect(currentTick(explored)!.cash).toBe(currentTick(before)!.cash);
    expect(explored.territoryNetwork!.tilePurchases).toEqual(
      before.territoryNetwork!.tilePurchases,
    );
    const confirm = surface.getByRole("button", { name: /^Connect & build ·/ });
    await expect(confirm).toBeEnabled();
    await expect(confirm).toBeInViewport();
    if (page.viewportSize()!.width < 741) {
      const sheet = (await surface.boundingBox())!;
      const map = (await network.locator(".territoryMap").boundingBox())!;
      expect(sheet.y - map.y).toBeGreaterThanOrEqual(88);
      await target.click({ trial: true });
      expect(
        await confirm.evaluate((button) => {
          const text = Array.from(button.childNodes).find(
            (node) =>
              node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
          );
          if (!text) return false;
          const range = document.createRange();
          range.selectNode(text);
          const label = range.getBoundingClientRect();
          const bounds = button.getBoundingClientRect();
          return label.left >= bounds.left && label.right <= bounds.right;
        }),
      ).toBe(true);
    }
    const headerColor = await surface
      .locator(".gameToolHeader")
      .evaluate((header) => getComputedStyle(header).backgroundColor);
    await expect(surface.locator(".tileWorkspaceBody")).toHaveCSS(
      "background-color",
      headerColor,
    );
    await expect(surface.locator(".projectCandidateActions")).toHaveCSS(
      "background-color",
      headerColor,
    );
    await reviewScreenshot(network, {
      path: testInfo.outputPath(`project-candidate-${theme}.png`),
    });
    const badge = network.locator(
      '[data-status-tile="green-uplands:site-1"][data-connection-status="construction"]',
    );
    await expect(badge).toHaveCount(0);
    const review = projectReview(before, connectionQuote, true);
    const loan = surface.getByRole("radio", { name: "Loan", exact: true });
    if (page.viewportSize()!.width === 360) {
      await expect
        .poll(async () => {
          const [methods, action] = await Promise.all([
            surface
              .getByRole("radiogroup", { name: "Project payment" })
              .boundingBox(),
            confirm.boundingBox(),
          ]);
          return Boolean(
            methods &&
            action &&
            Math.abs(methods.y - action.y) < 2 &&
            methods.height >= 44 &&
            action.height >= 44,
          );
        })
        .toBe(true);
      await expect(
        comparison.getByRole("rowheader", { name: "Due now" }),
      ).toBeInViewport({ ratio: 0.95 });
    }
    await expect(loan).toBeInViewport();
    await loan.check();
    await expect(confirm).toHaveAccessibleName(
      `Connect & build · ${formatPurchasePrice(review.required)}`,
    );
    await expect(
      comparison
        .getByRole("row", { name: /^Due now/ })
        .getByRole("cell")
        .last(),
    ).toHaveText(formatPurchasePrice(review.required));
    await confirm.click();
    const inspector = page.locator(".tileWorkspaceInspector").filter({
      has: page.getByRole("heading", { name: /^Wind/ }),
    });
    await expect(inspector.getByRole("status")).toContainText(
      "Constructing transmission lines",
    );
    await expect(
      inspector.getByText("Under construction", { exact: true }),
    ).toBeVisible();
    const online = inspector.locator(".tileFacilityReading").filter({
      has: page.getByText("Expected online", { exact: true }),
    });
    await expect(online).toBeVisible();
    await expect(online).toContainText(
      `${review.online.month} ${review.online.year}`,
    );
    await expect(
      inspector.getByRole("progressbar", {
        name: "Facility construction",
        exact: true,
      }),
    ).toBeVisible();
    await expect(badge).toBeVisible();
    await expect(badge.locator("circle[pathLength]")).toHaveAttribute(
      "stroke-dasharray",
      "0 1",
    );
    const wireCount = () =>
      network.locator("canvas.territory3DCanvas").evaluate(
        (canvas: MapCanvas) =>
          canvas.map3DDiagnostics!(true)
            .scene?.flatMap((instance) => instance.connections ?? [])
            .filter(
              ({ from, to }) =>
                from === "green-uplands:site-1" ||
                to === "green-uplands:site-1",
            ).length,
      );
    await expect.poll(wireCount).toBe(0);
    const built = (await readSavedGame(page))!;
    const facility = built.facilities.find(
      (facility) => facility.tileId === "green-uplands:site-1",
    );
    expect(facility).toMatchObject({
      name: "Wind",
      peakW,
      minuteCreated: before.date.minute,
    });
    expect(facility?.loanAmountLeft).toBeGreaterThan(0);
    expect(built.territoryNetwork!.tilePurchases).toHaveLength(
      before.territoryNetwork!.tilePurchases!.length + 1,
    );
    expect(built.territoryNetwork!.tilePurchases!.at(-1)).toMatchObject({
      tileId: "green-uplands:site-1",
      minute: before.date.minute,
      connectionMinute: connectionQuote.connection.connectionMinute,
    });
    expect(currentTick(built)!.cash).toBeCloseTo(
      currentTick(before)!.cash - review.required,
      5,
    );
    await reviewScreenshot(network, {
      path: testInfo.outputPath(`project-construction-${theme}.png`),
    });
    const connectionMinute = connectionQuote.connection.connectionMinute;
    expect(connectionMinute).toBeLessThan(review.online.minute);
    await expect(target).toHaveAttribute("data-connection-building", "true");
    await pauseBrowserClock(page);
    await page.getByRole("button", { name: "fast speed", exact: true }).click();
    await expect(target).toHaveAttribute("data-owned", "true");
    const connectionMs = Math.round(
      ((connectionMinute - built.date.minute) / TICK_MINUTES) * TICK_MS.FAST,
    );
    // Advance the live reducer within its one-second frame-gap bound, then hold
    // the clock at energization while Playwright finds and clicks pause.
    for (let elapsed = 0; elapsed < connectionMs; elapsed += 1000)
      await page.clock.fastForward(Math.min(1000, connectionMs - elapsed));
    await expect(target).not.toHaveAttribute(
      "data-connection-building",
      "true",
      {
        timeout: 20_000,
      },
    );
    await page.getByRole("button", { name: "pause", exact: true }).click();
    await page.clock.resume();
    await expect(badge).toHaveCount(0);
    await expect.poll(wireCount).toBeGreaterThan(0);
    await expect(
      inspector.getByText("Under construction", { exact: true }),
    ).toBeVisible();
    const connected = (await readSavedGame(page))!;
    expect(connected.date.minute).toBe(connectionMinute);
    const connectedFacility = connected.facilities.find(
      ({ id }) => id === facility?.id,
    );
    expect(connectedFacility).toMatchObject({
      name: "Wind",
      peakW,
      minuteCreated: before.date.minute,
    });
    expect(connectedFacility?.minuteOperational).toBeUndefined();
  });
}

test("plans a project from a disconnected tile inspector", async ({ page }) => {
  const network = await start(page, "light");
  const tile = getTerritoryTile("green-uplands:site-1")!;
  await selectTerritoryMapTile(page, tile);
  const surface = page.locator(".tileWorkspaceSurface");
  await expect(
    surface.getByRole("button", { name: /^Connect \(/ }),
  ).toBeVisible();
  await surface.getByRole("button", { name: "Plan project here" }).click();
  const rail = network.getByRole("complementary", { name: "Build facilities" });
  const desktop = await rail.isVisible();
  const catalogue = desktop ? rail : surface;
  await setMapProjectCapacity(catalogue, false, "10");
  await catalogue
    .getByRole("button", {
      name: desktop ? "Choose sites for Wind" : "Review purchase of Wind",
      exact: true,
    })
    .click();
  await expect(
    surface.getByRole("heading", { name: "Wind · 20MW" }),
  ).toBeVisible();
  await expect(
    surface.getByRole("button", { name: /^Connect & build ·/ }),
  ).toBeVisible();
  await expect(
    network.locator(`[data-map-target="${tile.id}"]`),
  ).toHaveAttribute("aria-pressed", "true");
});
