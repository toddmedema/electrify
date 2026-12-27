import { expect, test } from "./fixtures";
import type { MapCanvas } from "../src/components/base/territory-3d/Types";
import type { Locator, Page } from "@playwright/test";
import type { GameType } from "../src/Types";
import { readSavedGame } from "./save-fixture";
import {
  openMapProjectCatalogue,
  panToTerritoryMapTile,
  returnToTerritoryMap,
  selectTerritoryMapTile,
  setMapProjectCapacity,
  showMapFacilityStatus,
} from "./layout";
import {
  regionalMapViews,
  regionalProjectSites,
} from "../src/helpers/RegionalMap";
import { currentTick } from "../src/helpers/GameSelectors";
import { reviewScreenshot } from "./review-screenshot";
import { loadSimData } from "../src/testing/SimData";
import {
  projectCatalogue,
  projectReview,
  projectSiteQuote,
  selectProject,
} from "../src/helpers/ProjectBuild";
import { formatPurchasePrice } from "../src/helpers/Format";

const theme = "dark";

/** Across the Valley on Burlington's regional board. */
async function start(page: Page, theme: "light" | "dark") {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((mode) => {
    localStorage.setItem("theme", mode);
    localStorage.setItem("audioEnabled", "false");
    // The board places Burlington's plants from the run's seed, which decides what its opening
    // wiring already borders. Pin the seed so every run starts from the same board.
    Math.random = () => 0.25;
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

/** Paid connections, in the order they were bought. */
const connectionReceipts = (game: GameType) => game.regionalConnections ?? [];

const hexDistance = (
  a: { q: number; r: number },
  b: { q: number; r: number },
) =>
  Math.max(
    Math.abs(a.q - b.q),
    Math.abs(a.r - b.r),
    Math.abs(a.q + a.r - b.q - b.r),
  );

/**
 * Plots beside a city sit under its name and logo, which take a pointer aimed at their center.
 * A test that needs a real pointer chooses a plot clear of every city.
 */
const clearOfCities = (game: GameType) => {
  const cities = regionalMapViews(game)
    .filter(({ tile }) => tile.city)
    .map(({ tile }) => tile);
  return (tile: { q: number; r: number }) =>
    cities.every((city) => hexDistance(city, tile) > 1);
};

/** Vacant land Burlington already owns and has wired: where a regional project can stand. */
const windSites = (game: GameType) =>
  regionalProjectSites(regionalMapViews(game), { name: "Wind", fuel: "Wind" });

/** A connected site clear of every city for a real pointer, and another site beside it. */
function twoWindSites(game: GameType) {
  const sites = windSites(game);
  const clear = clearOfCities(game);
  const pointer = sites.find(clear) ?? sites[1];
  return [sites.find((site) => site !== pointer)!, pointer!] as const;
}

test("keeps project actions reachable on a short landscape display", async ({
  page,
}) => {
  await page.setViewportSize({ width: 640, height: 320 });
  await start(page, "light");
  const [site] = windSites((await readSavedGame(page))!);
  expect(site).toBeDefined();
  const catalogue = await openMapProjectCatalogue(page);
  await setMapProjectCapacity(catalogue, false, "10");
  await catalogue.getByRole("button", { name: "Select site for Wind" }).click();
  await selectTerritoryMapTile(page, site);
  const surface = page.getByRole("dialog", { name: "20MW Wind" });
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
  // A rural river can carry a connection but cannot host Solar.
  const rejected = regionalMapViews(game).find(
    ({ tile, reserved, owned }) =>
      !reserved &&
      !owned &&
      !tile.urbanRiver &&
      tile.terrain === "river" &&
      clearOfCities(game)(tile),
  )!.tile;
  const catalogue = await openMapProjectCatalogue(page, map);
  await setMapProjectCapacity(catalogue, false, "12");
  await catalogue
    .getByRole("button", { name: /^(Choose sites|Select site) for Solar$/ })
    .click();
  const planner = page.locator(".tileWorkspaceProject:visible");
  await expect(
    planner.getByRole("heading", { name: "40MW Solar" }),
  ).toBeVisible();

  const target = await panToTerritoryMapTile(page, rejected, map);
  await target.focus();
  const tooltip = map.locator(".territoryMapTooltip");
  const reason = "Unavailable for this project";
  await expect(target).toHaveAccessibleName(new RegExp(reason));
  await target.evaluate((element) => element.blur());
  await expect(tooltip).toBeHidden();
  if (isMobile) await target.tap();
  else await target.hover();
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText(reason);
  await expect(planner.getByText("Choose a highlighted site.")).toBeVisible();
});

/** The label sits inside the button it names, not past its edge. */
const labelFits = (button: Locator) =>
  button.evaluate((element) => {
    const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        node.textContent?.trim() &&
        !node.parentElement?.closest("svg, [aria-hidden='true']")
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT,
    });
    const text = texts.nextNode();
    if (!text) return false;
    const range = document.createRange();
    range.selectNode(text);
    const label = range.getBoundingClientRect();
    const bounds = element.getBoundingClientRect();
    return label.left >= bounds.left && label.right <= bounds.right;
  });

test.describe(() => {
  test(`plans on connected land, retains size across sites, and builds the exact site · ${theme}`, async ({
    page,
  }, testInfo) => {
    const network = await start(page, theme);
    const before = (await readSavedGame(page))!;
    await expect(network.locator(".territoryFacilityStatusLayer")).toHaveCount(
      0,
    );
    await showMapFacilityStatus(network);
    await expect(
      network.getByRole("button", { name: "Build", exact: true }),
    ).toHaveCount(0);
    await expect(
      network.getByRole("button", { name: "Rapid connection mode" }),
    ).toHaveCount(0);
    const catalogue = await openMapProjectCatalogue(page);
    const surface = page.locator(".tileWorkspaceSurface");
    const peakW = 30e6;
    const projectTitle = "30MW Wind";
    await setMapProjectCapacity(catalogue, false, "11");
    await catalogue
      .getByRole("button", { name: /^(Choose sites|Select site) for Wind$/ })
      .click();
    await expect(
      surface.getByRole("heading", { name: projectTitle, exact: true }),
    ).toBeVisible();
    await expect(
      surface.getByText("Choose a highlighted site.", { exact: true }),
    ).toBeVisible();
    await expect(
      network.locator('[data-project-site="owned"]').first(),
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
    const [first, second] = twoWindSites(before);
    expect(first && second, "two connected sites for the project").toBeTruthy();
    const owned = await selectTerritoryMapTile(page, first, network);
    const ownedQuote = projectSiteQuote(before, project, first.id);
    expect(ownedQuote.facility).toBeDefined();
    if (!ownedQuote.facility)
      throw new Error("Connected site has no project quote");
    await expect(owned.locator(".territoryTilePrice b")).toHaveText(
      formatPurchasePrice(ownedQuote.facility.buildCost),
    );
    await expect(owned).toHaveAccessibleName(/Available site/);
    await expect(
      surface.getByRole("heading", { name: projectTitle, exact: true }),
    ).toBeVisible();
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
    const title = surface.getByRole("heading", { name: projectTitle });
    const titleLeft = await title.evaluate((heading) => {
      const text = Array.from(heading.childNodes).find(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
      )!;
      const range = document.createRange();
      range.selectNode(text);
      return range.getBoundingClientRect().left;
    });
    const onlineDate = surface.getByText("Online date", { exact: true });
    const total = comparison.getByRole("rowheader", {
      name: "Total",
      exact: true,
    });
    expect(
      Math.abs((await onlineDate.boundingBox())!.x - titleLeft),
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs((await total.boundingBox())!.x - titleLeft),
    ).toBeLessThanOrEqual(1);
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

    // The size carries to another site, which is priced and reviewed on its own.
    const target = await selectTerritoryMapTile(page, second, network);
    const targetQuote = projectSiteQuote(before, project, second.id);
    expect(targetQuote.facility).toBeDefined();
    if (!targetQuote.facility)
      throw new Error("Second connected site has no project quote");
    expect(targetQuote.facility.peakW).toBe(peakW);
    await expect(target.locator(".territoryTilePrice")).toContainText(
      formatPurchasePrice(targetQuote.facility.buildCost),
    );
    await expect(target).toHaveAccessibleName(/Available site/);
    await expect(
      surface.getByRole("heading", { name: projectTitle, exact: true }),
    ).toBeVisible();
    await expect(
      surface.getByText("Online date", { exact: true }),
    ).toBeVisible();
    // Connected land carries no connection charge into the project.
    await expect(
      surface.getByText("Transmission connection", { exact: true }),
    ).toHaveCount(0);
    const explored = (await readSavedGame(page))!;
    expect(currentTick(explored)!.cash).toBe(currentTick(before)!.cash);
    expect(connectionReceipts(explored)).toEqual(connectionReceipts(before));
    const cash = surface.getByRole("button", { name: "Cash", exact: true });
    await expect(cash).toBeEnabled();
    await expect(cash).toBeInViewport();
    await expect(loanButton).toBeEnabled();
    await expect(loanButton).toBeInViewport();
    if (page.viewportSize()!.width < 741) {
      const sheet = (await surface.boundingBox())!;
      const map = (await network.locator(".territoryMap").boundingBox())!;
      expect(sheet.y - map.y).toBeGreaterThanOrEqual(88);
      await target.click({ trial: true });
      expect(await labelFits(loanButton)).toBe(true);
      expect(await labelFits(cash)).toBe(true);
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
      `[data-status-tile="${second.id}"][data-facility-status="construction"]`,
    );
    await expect(badge).toHaveCount(0);
    const review = projectReview(before, targetQuote, true);
    if (page.viewportSize()!.width === 360) {
      await expect
        .poll(async () => {
          const [methods, action] = await Promise.all([
            cash.boundingBox(),
            loanButton.boundingBox(),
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
    await expect(
      comparison
        .getByRole("row", { name: /^Due now/ })
        .getByRole("cell")
        .last(),
    ).toHaveText(formatPurchasePrice(review.required));
    await loanButton.click();
    await expect(page.locator(".tileWorkspaceProject")).toHaveCount(0);
    await selectTerritoryMapTile(page, second);
    const inspector = page.locator(".tileWorkspaceInspector").filter({
      has: page.getByRole("heading", { name: /^Wind/ }),
    });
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
    // The new plant is drawn wired into the grid at the exact site.
    await expect
      .poll(() =>
        network.locator("canvas.territory3DCanvas").evaluate(
          (canvas: MapCanvas, id) =>
            canvas.map3DDiagnostics!(true)
              .scene?.flatMap((instance) => instance.connections ?? [])
              .filter(({ from, to }) => from === id || to === id).length,
          second.id,
        ),
      )
      .toBeGreaterThan(0);
    const built = (await readSavedGame(page))!;
    const facility = built.facilities.find(
      (facility) => facility.tileId === second.id,
    );
    expect(facility).toMatchObject({
      name: "Wind",
      peakW,
      minuteCreated: before.date.minute,
    });
    expect(facility?.loanAmountLeft).toBeGreaterThan(0);
    // The site was already wired, so building on it buys no connection.
    expect(connectionReceipts(built)).toEqual(connectionReceipts(before));
    expect(currentTick(built)!.cash).toBeCloseTo(
      currentTick(before)!.cash - review.required,
      5,
    );
    await reviewScreenshot(network, {
      path: testInfo.outputPath(`project-construction-${theme}.png`),
    });
  });
});

test("reviews a connection and project from the same tile", async ({
  page,
}) => {
  await start(page, "dark");
  const game = (await readSavedGame(page))!;
  const view = regionalMapViews(game).find(
    ({ tile, route }) =>
      (route?.tileIds.length ?? 0) > 1 && tile.terrain === "hills",
  )!;
  const site = view.tile;
  loadSimData(game.location);
  const offer = projectSiteQuote(
    game,
    { name: "Wind", fuel: "Wind", peakW: 20e6 },
    site.id,
  );
  if (!offer.facility || !offer.connection)
    throw new Error("Expected a remote Wind site");
  const { connection } = offer;
  await selectTerritoryMapTile(page, site);
  const surface = page.locator(".tileWorkspaceSurface:visible");
  const combined = surface.getByRole("button", {
    name: "Connect & build",
    exact: true,
  });
  const duration = surface.getByText(/to connect$/);
  await expect(duration).toBeInViewport({ ratio: 1 });
  const timing = (await duration.boundingBox())!;
  for (const action of [
    surface.getByRole("button", { name: /^Connect \(/ }),
    combined,
  ]) {
    await expect(action).toBeInViewport({ ratio: 1 });
    expect((await action.boundingBox())!.y).toBeGreaterThanOrEqual(
      timing.y + timing.height,
    );
  }
  await combined.click();
  await surface
    .getByRole("button", { name: "Review purchase of Wind", exact: true })
    .click();
  await expect(
    surface.getByRole("heading", { name: /MW Wind \+ Connection$/ }),
  ).toBeVisible();
  const summaryLine = surface.locator(".projectSiteEstimate").first();
  await expect(summaryLine).toContainText(
    `${connection.purchases.length} tiles`,
  );
  expect(connection.buildMonths).toBe(1);
  await expect(summaryLine).toContainText("1 month to connect");
  await expect(summaryLine).toContainText(
    formatPurchasePrice(connection.price),
  );
  await expect(surface.locator(".projectImpact .uplot")).toHaveCSS(
    "background-color",
    "rgba(0, 0, 0, 0)",
  );
  const forecast = surface.locator(".projectImpact table");
  await expect(forecast).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(forecast.locator("td").last()).toHaveCSS(
    "background-color",
    "rgba(0, 0, 0, 0)",
  );
  expect(
    await forecast.evaluate(
      (table) => table.scrollWidth - table.parentElement!.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
  const cash = surface.getByRole("button", { name: "Cash", exact: true });
  await expect(cash).toBeVisible();
  await expect(cash).toBeEnabled();
  await expect(page.locator(`[data-map-target="${site.id}"]`)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await cash.click();
  await expect(page.locator(".tileWorkspaceProject")).toHaveCount(0);
  await selectTerritoryMapTile(page, site);
  const summary = surface.getByRole("group", { name: "Under construction" });
  const step = "under-construction actions stay in view";
  await test.step(step, async () => {
    await expect(summary.getByText("Facility online")).toBeInViewport();
    await expect(summary.getByText("Transmission online")).toBeInViewport();
    await expect(
      surface.getByRole("button", { name: "Cancel construction of Wind" }),
    ).toBeInViewport({ ratio: 0.98 });
    await test.info().attach(`repair-proof:${step}`, {
      body: "passed",
      contentType: "text/plain",
    });
  });
});

test("plans a project from a connected tile inspector", async ({ page }) => {
  const network = await start(page, "light");
  const game = (await readSavedGame(page))!;
  // Unconnected land needs a connection before a standalone build.
  const unconnected = regionalMapViews(game).find(
    ({ tile, reserved, connectable }) =>
      !reserved && connectable && clearOfCities(game)(tile),
  )!.tile;
  const surface = page.locator(".tileWorkspaceSurface");
  await selectTerritoryMapTile(page, unconnected);
  await expect(
    surface.getByRole("button", { name: /^Connect \(/ }),
  ).toBeVisible();
  await expect(
    surface.getByRole("button", { name: "Build here", exact: true }),
  ).toHaveCount(0);

  const [tile] = windSites(game);
  expect(tile).toBeDefined();
  await selectTerritoryMapTile(page, tile);
  const rail = network.getByRole("complementary", { name: "Build facilities" });
  const desktop = await rail.isVisible();
  if (!desktop)
    await surface.getByRole("button", { name: "Build here" }).click();
  const catalogue = desktop ? rail : surface;
  await setMapProjectCapacity(catalogue, false, "10");
  // Measure before the worker can reply, even on a fast machine.
  await page.evaluate(() => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args) {
      if (message.kind === "buildComparison") {
        const panel = document.querySelector<HTMLElement>(".projectImpact")!;
        panel.dataset.pendingTop = String(
          document
            .querySelector(".projectCandidateActions")!
            .getBoundingClientRect().top,
        );
        panel.dataset.pendingHeight = String(
          panel.getBoundingClientRect().height,
        );
        Worker.prototype.postMessage = send;
      }
      return Reflect.apply(send, this, [message, ...args]);
    };
  });
  await catalogue
    .getByRole("button", {
      name: desktop ? "Choose sites for Wind" : "Review purchase of Wind",
      exact: true,
    })
    .click();
  await expect(
    surface.getByRole("heading", { name: "20MW Wind" }),
  ).toBeVisible();
  await expect(
    surface.getByRole("button", { name: "With cash", exact: true }),
  ).toBeHidden();
  await expect(surface.locator(".projectImpact .uplot")).toHaveCSS(
    "background-color",
    "rgba(0, 0, 0, 0)",
  );
  const impact = surface.locator(".projectImpact");
  expect((await impact.boundingBox())!.height).toBe(
    Number(await impact.getAttribute("data-pending-height")),
  );
  expect(
    (await surface.locator(".projectCandidateActions").boundingBox())!.y,
  ).toBe(Number(await impact.getAttribute("data-pending-top")));
  const forecast = surface.getByText("Month-end cash", { exact: true });
  await forecast.click();
  await expect(
    surface.getByRole("button", { name: "With cash", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(surface.getByText("With project (cash)")).toBeVisible();
  await surface.getByRole("button", { name: "With loan", exact: true }).click();
  await expect(
    impact.getByRole("table", { name: /forecast · Financed/ }),
  ).toBeVisible();
  await expect(surface.getByText("With project (loan)")).toBeVisible();
  await forecast.click();
  await expect(surface.getByText("With project (loan)")).toBeHidden();
  await expect(
    surface.getByRole("button", { name: "Cash", exact: true }),
  ).toBeVisible();
  await expect(
    network.locator(`[data-map-target="${tile.id}"]`),
  ).toHaveAttribute("aria-pressed", "true");
});
