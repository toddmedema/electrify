import { expect, type Locator, type Page, test } from "./fixtures";
import {
  panToTerritoryMapTile,
  readTerritoryMapCamera,
  openAvailableInterties,
  openBuild,
  openCustomSetup,
  openFacilityInspectorDetails,
  selectRegionalMapFacility,
  selectTerritoryMapTile,
  setMapProjectCapacity,
  showMapFacilityStatus,
} from "./layout";
import { wToSliderTick } from "../src/helpers/BuildSizing";
import {
  stageConstruction,
  editSavedGame,
  readSavedGame,
  waitForSavedGame,
} from "./save-fixture";
import { hexRadius } from "../src/data/RegionalGeography";
import {
  HEX_WIDTH,
  hexCenter,
} from "../src/components/base/TerritoryHexGeometry";
import { currentTick } from "../src/helpers/GameSelectors";
import {
  purchaseRegionalConnection,
  regionalConnectionQuotes,
} from "../src/helpers/RegionalConnections";
import { regionalMapViews } from "../src/helpers/RegionalMap";
import { loadSimData } from "../src/testing/SimData";
import { reviewScreenshot } from "./review-screenshot";

const regionalMap = (page: Page) =>
  page.getByRole("region", { name: "Regional map workspace", exact: true });

const regionalDock = (page: Page) =>
  page.getByRole("navigation", { name: "Game actions", exact: true });

const vacantSites = (map: Locator) =>
  map.locator(
    '[data-map-target][data-build-site="true"][data-owned="true"]:not([data-map-facility])',
  );

async function startRegionalGame(page: Page, scenario = 100) {
  await page.addInitScript(() => {
    localStorage.setItem("audioEnabled", "false");
  });
  await page.goto(`/?scenario=${scenario}`);
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const pause = page.getByRole("button", { name: "pause", exact: true });
  await expect(pause).toBeVisible();
  if ((await pause.getAttribute("aria-pressed")) !== "true")
    await pause.click();
  await expect(regionalMap(page)).toBeVisible();
}

test("starts a Bengaluru map by searching for Bangalore @phone @minimum-phone", async ({
  page,
}) => {
  await openCustomSetup(page);

  const search = page.getByRole("combobox", { name: "Search playable cities" });
  await search.fill("Bangalore");
  await page
    .getByRole("option", { name: "Bengaluru (Bangalore), India", exact: true })
    .click();
  await expect(search).toHaveValue("Bengaluru (Bangalore), India");

  const start = page
    .locator("#topbar")
    .getByRole("button", { name: "Start", exact: true });
  await expect(start).toBeEnabled({ timeout: 30000 });
  await start.click();
  await expect(regionalMap(page)).toBeVisible();
  await waitForSavedGame(
    page,
    (game) =>
      game.location?.id === "Bengaluru" &&
      game.location.name === "Bengaluru, India",
    "the custom game saves its canonical Bengaluru location",
  );
});

test("builds a named hydro project and saves its dam identity @minimum-phone", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await startRegionalGame(page);
  const build = await openBuild(page);
  await setMapProjectCapacity(build, false, String(wToSliderTick(20e6)));
  await build
    .getByRole("button", { name: /^(Choose sites for|Select site for) Hydro$/ })
    .click();
  const project = page.getByRole("dialog", {
    name: "20MW Hydro + Connection",
    exact: true,
  });
  const before = (await readSavedGame(page))!;
  loadSimData(before.location);
  const unionValley = regionalMapViews(before).find(
    (view) => view.tile.hydroSiteId === "union-valley-us",
  )!.tile;
  const route = regionalConnectionQuotes(before).get(unionValley.id)!;
  await selectTerritoryMapTile(page, unionValley, regionalMap(page));
  await expect(project.locator(".projectSiteEstimate")).toContainText(
    "to connect " + route.purchases.length + " tile",
  );
  await expect(
    project.getByRole("columnheader", { name: "Cash", exact: true }),
  ).toBeInViewport({ ratio: 1 });
  const timing = project.locator(".projectQuoteTiming");
  await expect(timing.locator("dt")).toHaveText(["Online date"]);
  await expect(timing.locator("dd")).toHaveText(/\w+ \d{4}/);
  const label = (await timing.locator("dt").boundingBox())!;
  const date = (await timing.locator("dd").boundingBox())!;
  expect(date.y).toBeCloseTo(label.y, 0);
  expect(date.x).toBeGreaterThan(label.x + label.width);
  await expect(timing.locator("dd")).toHaveCSS("text-align", "right");
  await expect(project.getByText(/uses the whole site/)).toHaveCount(0);
  await expect(
    project.getByRole("button", { name: "Choose another site", exact: true }),
  ).toHaveCount(0);
  await expect(
    project.getByRole("heading", { name: "20MW Hydro + Connection" }),
  ).toBeFocused();
  await expect(
    project.getByRole("table", { name: "Cash and loan comparison" }),
  ).toBeVisible();
  if (process.env.REVIEW_SCREENSHOT_DIR) {
    await page.mouse.move(0, 0);
    await expect(project.getByText(/Estimating this choice/)).toBeHidden();
  }
  await reviewScreenshot(project, {
    path: info.outputPath("dam-price.png"),
    animations: "disabled",
  });
  await project.getByRole("button", { name: "Cash", exact: true }).click();
  await expect(project).toHaveCount(0);
  await waitForSavedGame(
    page,
    (game) =>
      game.facilities.some(
        (facility) =>
          facility.hydroSiteId === "union-valley-us" &&
          facility.peakW === 20e6 &&
          facility.tileId === unionValley.id,
      ),
    "the saved plant occupies Union Valley",
  );
  const views = regionalMapViews((await readSavedGame(page))!);
  for (const { tileId } of route.purchases) {
    const { tile } = views.find((v) => v.tile.id === tileId)!;
    const target = await panToTerritoryMapTile(page, tile, regionalMap(page));
    await expect(target).toHaveAttribute("data-owner", "you");
  }
  if (process.env.REVIEW_SCREENSHOT_DIR) {
    await expect(
      page.getByText(/Connection and Hydro construction started/),
    ).toBeHidden();
    await regionalMap(page).locator(".territoryMapViewport").hover();
    await page.mouse.wheel(0, 1500);
    await page.mouse.move(0, 0);
    await reviewScreenshot(page, {
      path: info.outputPath("dam-route.png"),
      animations: "disabled",
    });
  }
});

test("the facility card balances its actions and aligns expanded sections", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await startRegionalGame(page, 108);
  await selectRegionalMapFacility(regionalMap(page), "Natural Gas CC");
  const inspector = page.getByRole("dialog", {
    name: "Natural Gas CC",
    exact: true,
  });
  const body = inspector.locator(".tileWorkspaceBody");
  const pauseName = "Pause Natural Gas CC";
  const pause = inspector.getByRole("button", { name: pauseName, exact: true });
  const details = inspector.getByRole("button", {
    name: "Details",
    exact: true,
  });
  await expect(pause).toBeInViewport({ ratio: 1 });
  await expect(details).toBeInViewport({ ratio: 1 });
  // The inspector can move in the viewport between Playwright calls.
  const { bodyBox, pauseBox, detailsBox } = await body.evaluate(
    (element, label) => {
      const measure = (node: Element) => {
        const { x, y, height } = node.getBoundingClientRect();
        return { x, y, height };
      };
      return {
        bodyBox: measure(element),
        pauseBox: measure(
          element.querySelector(`button[aria-label="${label}"]`)!,
        ),
        detailsBox: measure(
          element.querySelector("button.tileFacilityDetailToggle")!,
        ),
      };
    },
    pauseName,
  );
  const spaceAbove = pauseBox.y - bodyBox.y;
  const spaceBelow = bodyBox.y + bodyBox.height - pauseBox.y - pauseBox.height;
  expect(spaceAbove).toBeGreaterThanOrEqual(8);
  expect(Math.abs(spaceAbove - spaceBelow)).toBeLessThanOrEqual(1);
  expect(pauseBox.y).toBeCloseTo(detailsBox.y, 0);
  expect(pauseBox.height).toBeCloseTo(detailsBox.height, 0);

  const size = () =>
    inspector.evaluate((element) => {
      const panel = element.getBoundingClientRect();
      const workspace = element.closest(".gameStage")!;
      const map = workspace
        .querySelector(".territoryMapViewport")!
        .getBoundingClientRect();
      const body = element.querySelector(".tileWorkspaceBody")!;
      const dock = workspace
        .closest(".gameWorkspace")
        ?.querySelector(".gameActionDock");
      const availableBottom = Math.min(
        map.bottom,
        dock?.getBoundingClientRect().top ?? map.bottom,
      );
      return {
        height: panel.height,
        bottom: panel.bottom,
        top: panel.top,
        mapTop: map.top,
        availableBottom,
        contentHeight: panel.height - body.clientHeight + body.scrollHeight,
      };
    });
  const collapsed = await size();
  await openFacilityInspectorDetails(inspector);
  const expanded = await size();
  expect(expanded.height).toBeGreaterThan(collapsed.height);
  expect(expanded.top).toBeGreaterThanOrEqual(expanded.mapTop - 1);
  expect(expanded.bottom).toBeLessThanOrEqual(expanded.availableBottom + 1);
  // A bordered inspector can leave up to 8px of breathing room above the dock.
  const fullHeight = Math.min(
    expanded.contentHeight,
    expanded.availableBottom - expanded.top,
  );
  expect(expanded.height).toBeGreaterThanOrEqual(fullHeight - 9);
  const aligned = await inspector.evaluate((element) => {
    const sections = ["Operation", "Economics", "Facility actions"].map(
      (label) => {
        const section = element.querySelector(`[aria-label="${label}"]`)!;
        const { x, y, height } = section.getBoundingClientRect();
        return {
          x,
          height,
          inset:
            (section.querySelector("h3")?.getBoundingClientRect().top ?? y) - y,
        };
      },
    );
    return sections;
  });
  expect(aligned.every(({ height }) => height > 0)).toBe(true);
  expect(aligned[0].x).toBeCloseTo(pauseBox.x, 0);
  expect(aligned[1].x).toBeCloseTo(aligned[0].x, 0);
  expect(aligned[2].x).toBeCloseTo(aligned[0].x, 0);
  expect(aligned[0].inset).toBeCloseTo(aligned[1].inset, 0);
  await expect(
    inspector
      .getByRole("group", { name: "Facility actions" })
      .getByRole("button", { name: "Sell Natural Gas CC" }),
  ).toBeVisible();
  await reviewScreenshot(inspector, {
    path: info.outputPath("expanded-facility-details.png"),
    animations: "disabled",
  });
});

test("the selected storage card keeps its output and energy gauge together", async ({
  page,
}, info) => {
  await startRegionalGame(page, 108);
  await selectRegionalMapFacility(regionalMap(page), "Battery");
  const inspector = page.getByRole("dialog", { name: "Battery", exact: true });
  const heading = inspector.getByRole("heading", { name: "Battery" });
  const energy = inspector.getByRole("meter", { name: "Stored energy" });
  await expect(heading).toBeInViewport();
  await expect(energy).toBeInViewport();
  await expect(energy).toHaveAttribute("aria-valuetext", /Wh$/);
  await expect(inspector.getByText(/\S+\/\S+Wh stored$/)).toBeInViewport();
  await expect(inspector.locator(".tileFacilityOutput")).toHaveText(
    /\S+\/\S+W$/,
  );
  const energyBox = (await energy.boundingBox())!;
  const headingBox = (await heading.boundingBox())!;
  expect(energyBox.height).toBeGreaterThan(energyBox.width);
  expect(energyBox.x + energyBox.width).toBeLessThan(headingBox.x);
  const close = inspector.getByRole("button", { name: "Close tile" });
  await expect(close).toBeInViewport();
  await expect(
    inspector.getByRole("button", { name: "Pause Battery" }),
  ).toBeInViewport({ ratio: 1 });
  expect(
    await inspector
      .locator(".tileWorkspaceFacilityReadout")
      .evaluate((readout) => {
        const header = readout.parentElement!;
        const close = header.querySelector("button")!.getBoundingClientRect();
        return (
          readout.scrollWidth <= readout.clientWidth &&
          readout.getBoundingClientRect().top >= close.bottom
        );
      }),
  ).toBe(true);
  await reviewScreenshot(inspector, {
    path: info.outputPath("map-storage-output.png"),
    animations: "disabled",
  });
  await close.click();
  await expect(inspector).toBeHidden();
});

test("city demand hover shows all rows outside the chart @phone @minimum-phone", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await startRegionalGame(page);
  const city = regionalMap(page).getByRole("button", {
    name: "Inspect San Francisco on map",
  });
  await city.focus();
  await city.click();
  const chart = page
    .getByRole("dialog", { name: "San Francisco", exact: true })
    .locator(".uplot");
  await chart.locator(".u-over").hover();
  const tooltip = chart.locator(".chartTooltip");
  await expect(tooltip).toContainText("Transportation:");
  const plot = (await chart.boundingBox())!;
  const tip = (await tooltip.boundingBox())!;
  expect(
    tip.y >= plot.y + plot.height || tip.y + tip.height <= plot.y,
    "tooltip clears the plot",
  ).toBe(true);
  expect(tip.y).toBeGreaterThanOrEqual(0);
  expect(tip.y + tip.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  expect(
    await tooltip.evaluate((el) => [
      el.scrollWidth - el.clientWidth,
      el.scrollHeight - el.clientHeight,
    ]),
  ).toEqual([0, 0]);
});

test("regional map starts with two connected sites and keeps Fleet and intertie builds reachable", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await startRegionalGame(page);
  const map = regionalMap(page);
  const canvas = map.locator("canvas.territory3DCanvas");
  await expect(canvas).toHaveAttribute("data-renderer", "ready");
  // Every map prices connections, not only Across the Valley.
  await expect(
    map.getByRole("button", { name: "Rapid connection mode" }),
  ).toHaveCount(0);
  const layers = map.getByRole("button", { name: "Map layers" });
  await expect(layers).toBeInViewport();
  const before = (await readSavedGame(page))!;
  // A neighbor of the grid keeps the city near enough to focus afterward.
  const connectionSite = regionalMapViews(before).find(
    ({ tile, route, owned }) =>
      route?.tileIds.length === 1 && !owned && !tile.city,
  )!.tile;
  await selectTerritoryMapTile(page, connectionSite, map);
  const surface = page.locator(".tileWorkspaceSurface");
  await expect(surface).toBeVisible();
  await expect(
    surface.getByRole("button", { name: /^Connect \(/ }),
  ).toBeVisible();
  await surface.getByRole("button", { name: "Close tile" }).click();
  await expect(surface).toBeHidden();
  const city = map.getByRole("button", {
    name: "Inspect San Francisco on map",
    exact: true,
  });
  const cityDetails = page.getByRole("dialog", {
    name: "San Francisco",
    exact: true,
  });
  // Inspecting the connection site can leave the city behind the phone app bar.
  // Let map focus reveal the tile, then open its inspector with a real click.
  await city.focus();
  await expect(cityDetails).toBeHidden();
  await city.click();
  await expect(
    cityDetails.getByRole("heading", { name: "Demand by use" }),
  ).toBeVisible();
  await expect(
    cityDetails.getByText("Grid demand", { exact: true }),
  ).toBeVisible();
  const closeTile = cityDetails.getByRole("button", { name: "Close tile" });
  const closeBox = (await closeTile.boundingBox())!;
  const titleBox = (await cityDetails
    .getByRole("heading", { level: 3 })
    .boundingBox())!;
  expect(closeBox.x).toBeGreaterThan(titleBox.x + titleBox.width);
  expect(closeBox.y).toBeLessThan(titleBox.y + titleBox.height);
  await closeTile.click();
  await expect(cityDetails).toHaveCount(0);
  await expect(city).toBeFocused();

  await city.press("Enter");
  await expect(cityDetails).toBeVisible();
  const stacked = (await cityDetails.getAttribute("data-game-tool")) === "TILE";
  await cityDetails.getByRole("heading", { level: 3 }).press("Escape");
  await expect(cityDetails).toHaveCount(0);
  await expect(city).toHaveAttribute("aria-pressed", "false");
  // Escape returns to the map's entry control, the same one the Valley uses.
  await expect(stacked ? city : layers).toBeFocused();

  if (page.viewportSize()!.width >= 1000) {
    const plant = map.locator('[data-map-facility][data-owned="true"]').first();
    const plantName = (await plant.getAttribute("aria-label"))!
      .replace(/^Inspect /, "")
      .replace(/ on map$/, "");
    await plant.press("Enter");
    const plantDetails = page.getByRole("dialog", {
      name: plantName,
      exact: true,
    });
    await expect(plantDetails.locator(".tileFacilityStatus")).toBeVisible();
    await expect(plantDetails).not.toContainText("Pacific Gas and Electric");
    const pausePlant = plantDetails.getByRole("button", {
      name: `Pause ${plantName}`,
      exact: true,
    });
    await pausePlant.click();
    await plantDetails
      .getByRole("button", { name: `Resume ${plantName}`, exact: true })
      .click();
    await expect(pausePlant).toBeVisible();
    await plantDetails.getByRole("button", { name: "Close tile" }).click();
  }

  const dock = regionalDock(page);
  await dock.getByRole("button", { name: "Fleet", exact: true }).click();
  await expect(
    page.locator("#facilitiesPane #chartSupplyDemand"),
  ).toBeVisible();
  await expect(canvas).toHaveAttribute("data-renderer", "ready");
  await dock.getByRole("button", { name: "Fleet", exact: true }).click();
  await expect(page.locator("#facilitiesPane")).toBeHidden();
  await expect(canvas).toBeVisible();
  const plots = vacantSites(map);
  await expect.poll(() => plots.count()).toBeGreaterThanOrEqual(2);
  const plot = plots.first();
  const plotId = await plot.getAttribute("data-map-target");
  expect(plotId).toBeTruthy();
  await plot.press("Enter");
  const site = page.getByRole("dialog").filter({
    has: page.getByRole("button", { name: "Build here", exact: true }),
  });
  await expect(site).toBeVisible();
  await reviewScreenshot(page, {
    path: info.outputPath("connected-opening-site.png"),
    animations: "disabled",
  });
  await site
    .getByRole("button", { name: "Build here", exact: true })
    .press("Enter");
  const build = page.getByRole("region", { name: "Build", exact: true });
  const review = build.getByRole("button", {
    name: "Review purchase of Solar",
    exact: true,
  });
  await expect(review).toHaveText("Review");
  await expect(
    build.getByRole("button", { name: /^Select site for/ }),
  ).toHaveCount(0);
  await reviewScreenshot(build, {
    path: info.outputPath("build-here-review.png"),
    animations: "disabled",
  });
  await expect(
    build.getByRole("heading", { name: "Build", exact: true }),
  ).toBeFocused();
  await build.getByRole("tab", { name: "Generators", exact: true }).click();
  await setMapProjectCapacity(build, false, "11");
  await review.click();
  const quote = page.getByRole("dialog", { name: "30MW Solar", exact: true });
  await quote.getByRole("button", { name: "Loan", exact: true }).click();
  await expect(quote).toHaveCount(0);
  const inspector = page.getByRole("dialog", { name: "Solar", exact: true });
  await expect(
    inspector.getByRole("heading", { name: "Solar", exact: true }),
  ).toBeVisible();
  await inspector.getByRole("button", { name: "Close tile" }).click();
  const available = await openAvailableInterties(page);
  await expect(
    available.getByRole("button", {
      name: "Review purchase of Pacific Northwest intertie",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Close Agreements", exact: true })
    .click();
  await expect(map).toBeVisible();
  await expect(map.locator(`[data-map-target="${plotId}"]`)).toHaveAttribute(
    "data-map-facility",
    "Solar",
  );
  await waitForSavedGame(
    page,
    (game) =>
      game.facilities.some(
        ({ name, peakW, tileId }) =>
          name === "Solar" && peakW === 30e6 && tileId === plotId,
      ),
    "Build here saves the Solar project on the original site",
  );
});

test("Build here stays reachable on a short City parcel", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 390 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() =>
    localStorage.setItem("interfaceScale", "1.25"),
  );
  await startRegionalGame(page, 111);
  const city = vacantSites(regionalMap(page))
    .and(regionalMap(page).locator('[data-terrain="city"]'))
    .first();
  await city.press("Enter");
  const buildHere = page.getByRole("button", {
    name: "Build here",
    exact: true,
  });
  const inspector = page.getByRole("dialog").filter({ has: buildHere });
  await expect(buildHere).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() =>
      inspector.evaluate((tile) => tile.scrollHeight - tile.clientHeight),
    )
    .toBe(0);

  await page.setViewportSize({ width: 640, height: 320 });
  await expect
    .poll(() =>
      inspector.evaluate((tile) => {
        const stage = tile.closest(".gameStage")!;
        return (
          tile.getBoundingClientRect().bottom -
          stage.getBoundingClientRect().bottom
        );
      }),
    )
    .toBeLessThanOrEqual(0);
  await inspector.hover();
  await page.mouse.wheel(0, 400);
  await expect(buildHere).toBeInViewport({ ratio: 1 });
  await buildHere.click();
  await expect(
    page.getByRole("region", { name: "Build", exact: true }),
  ).toBeVisible();
});

test("a Los Angeles City site keeps the land charge out of the project summary", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await startRegionalGame(page, 111);
  const catalogue = await openBuild(page);
  await setMapProjectCapacity(catalogue, false, "0");
  await catalogue
    .getByRole("button", { name: "Select site for Solar" })
    .click();
  const project = page.getByRole("dialog", { name: "1MW Solar" });
  const city = regionalMap(page)
    .getByRole("button", {
      name: /^Inspect City · Building site · Total project cost/,
    })
    .first();
  const tileId = await city.getAttribute("data-map-target");
  expect(tileId).toBeTruthy();

  await city.press("Enter");
  await expect(project.getByText("Online date")).toBeVisible();
  await expect(project.getByText("Land included", { exact: true })).toHaveCount(
    0,
  );
  const due = await project
    .getByRole("row", { name: /^Due now/ })
    .getByRole("cell")
    .first()
    .innerText();
  await expect(page.locator(".buildPayment")).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // A busy runner may return from press after the payment has disappeared.
  const captured = await page.evaluateHandle(() => {
    let sample: {
      text: string | null;
      duration: unknown;
      end: unknown;
    } | null = null;
    const capture = (event: AnimationEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || !target.matches(".buildPayment"))
        return;
      document.removeEventListener("animationstart", capture);
      const effect = target.getAnimations()[0]?.effect;
      if (!(effect instanceof KeyframeEffect)) return;
      const frames = effect.getKeyframes();
      sample = {
        text: target.textContent,
        duration: effect.getTiming().duration,
        end: frames[frames.length - 1].transform,
      };
    };
    document.addEventListener("animationstart", capture);
    return () => sample;
  });
  await project
    .getByRole("button", { name: "Cash", exact: true })
    .press("Enter");
  await expect
    .poll(() => captured.evaluate((read) => read()))
    .toEqual({
      text: "−" + due,
      duration: 1700,
      end: "translateY(35px)",
    });
  await captured.dispose();
  const payment = page.locator(".buildPayment");
  await expect(payment).toHaveCount(0);
  await waitForSavedGame(
    page,
    (game) =>
      game.facilities.some(
        (facility) =>
          facility.name === "Solar" &&
          facility.peakW === 1e6 &&
          facility.tileId === tileId,
      ),
    "the city Solar project is purchased at the selected parcel",
  );
});

test("Build offers adjacent regional land with the connection price included", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await startRegionalGame(page, 111);
  const catalogue = await openBuild(page);
  await setMapProjectCapacity(catalogue, false, "0");
  await catalogue
    .getByRole("button", { name: "Select site for Solar" })
    .click();
  const project = page.getByRole("dialog", { name: "1MW Solar" });
  const tile = regionalMap(page)
    .getByRole("button", { name: /Connection included · 1 tile ·/ })
    .first();
  await expect(tile).toHaveAccessibleName(
    /Total project cost.*Connection included/,
  );
  const tileId = await tile.getAttribute("data-map-target");
  await tile.press("Enter");

  await expect(project).toHaveAccessibleName("1MW Solar + Connection");
  await expect(project.getByRole("radio")).toHaveCount(0);
  const actions = project
    .locator(".projectCandidateActions")
    .getByRole("button");
  await expect(actions).toHaveText(["Cancel", "Cash", "Loan"]);
  for (const button of await actions.all())
    await expect(button).toBeInViewport({ ratio: 1 });
  await expect(project).not.toContainText(
    /Total project cost|Facility construction|Transmission connection|Both start together/,
  );
  const due = await project
    .getByRole("row", { name: /^Due now/ })
    .getByRole("cell")
    .last()
    .innerText();
  await project.getByRole("button", { name: "Loan", exact: true }).click();
  await expect(page.locator(".buildPayment")).toHaveText("−" + due);
  await expect(project).toHaveCount(0);
  await waitForSavedGame(
    page,
    (game) =>
      !!game.regionalConnections?.some(
        (receipt) => receipt.tileId === tileId && receipt.price > 0,
      ) &&
      game.facilities.some(
        (facility) =>
          facility.name === "Solar" &&
          facility.peakW === 1e6 &&
          facility.tileId === tileId,
      ),
    "the selected site receives both a paid connection and the solar project",
  );
});

test("the regional Build dock selects a real site and saves the chosen construction", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await startRegionalGame(page);
  const before = await readSavedGame(page);
  const build = await openBuild(page);
  await setMapProjectCapacity(build, false, "11");
  const solar = build.getByRole("button", {
    name: "Select site for Solar",
    exact: true,
  });
  await expect(solar).toHaveText("Select site");
  await solar.click();
  const project = page.getByRole("dialog", {
    name: "30MW Solar",
    exact: true,
  });
  await expect(project.getByText("Choose a highlighted site.")).toBeVisible();
  const site = regionalMap(page).locator('[data-project-site="owned"]').first();
  const id = await site.getAttribute("data-map-target");
  expect(id).toBeTruthy();
  await site.press("Enter");
  await expect(project.getByText("Online date")).toBeVisible();
  const trackers = project.getByRole("checkbox", { name: /Solar trackers/i });
  if (await trackers.count()) await trackers.check();
  const due = await project
    .getByRole("row", { name: /^Due now/ })
    .getByRole("cell")
    .last()
    .innerText();
  const loan = project.getByRole("button", { name: "Loan", exact: true });
  if (info.project.use.hasTouch) await loan.tap();
  else await loan.click();
  const payment = page.locator(".buildPayment");
  await expect(payment).toHaveText("−" + due);
  await expect(payment).toHaveCSS("pointer-events", "none");
  await expect(payment).toHaveCSS("animation-name", "none");
  await expect(payment).toBeInViewport({ ratio: 1 });
  const bounds = (await payment.boundingBox())!;
  const header = (await page.locator("#topbar").boundingBox())!;
  expect(bounds.y - header.y - header.height).toBeCloseTo(4, 0);
  await expect(payment).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(payment).toHaveCSS("color", "rgb(255, 149, 144)");
  await expect(project).toHaveCount(0);
  const approval = page
    .getByRole("alert")
    .filter({ hasText: /Construction started: solar plant/ });
  await expect(approval).toContainText("Paid " + due);
  const toast = (await approval.boundingBox())!;
  expect(
    toast.x >= bounds.x + bounds.width || toast.y >= bounds.y + bounds.height,
  ).toBe(true);
  await expect(approval).toBeVisible();
  const viewEvents = approval.getByRole("button", { name: "View events" });
  await expect(viewEvents.locator('svg[aria-hidden="true"]')).toBeVisible();
  await expect(viewEvents).toHaveAccessibleDescription(
    /Construction started: solar plant/,
  );
  await expect(approval.getByText("View events", { exact: true })).toHaveCount(
    0,
  );
  await reviewScreenshot(approval, {
    path: info.outputPath("construction-receipt-eye.png"),
    animations: "disabled",
  });
  if (info.project.use.hasTouch) {
    // The phone notification has no close button; swipe the message as a player would.
    const message = approval.getByText(/Construction started: solar plant/);
    const box = (await message.boundingBox())!;
    const x = box.x + box.width / 3;
    const y = box.y + box.height / 2;
    const touch = await page.context().newCDPSession(page);
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y }],
    });
    for (const dx of [32, 64, 96]) {
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: x + dx, y }],
      });
    }
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await touch.detach();
  } else {
    await approval
      .getByRole("button", { name: "Dismiss notification" })
      .click();
  }
  await expect(approval).toBeHidden();
  const oldIds = new Set(before?.facilities.map(({ id }) => id));
  await waitForSavedGame(
    page,
    (game) =>
      game.facilities.some(
        (facility) =>
          facility.name === "Solar" &&
          facility.peakW === 30e6 &&
          facility.tileId === id &&
          !oldIds.has(facility.id),
      ),
    "the purchased Solar project keeps the site selected on the map",
  );
  const map = regionalMap(page);
  await showMapFacilityStatus(map);
  const marker = map.locator(
    `[data-facility-status="construction"][data-status-tile="${id}"]`,
  );
  await expect(marker.locator("text")).toHaveText(/^\d+m$/);
  const tileBounds = (await map
    .locator(`[data-map-target="${id}"]`)
    .boundingBox())!;
  const viewport = page.viewportSize()!;
  const x = Math.max(0, tileBounds.x - 25);
  const y = Math.max(0, tileBounds.y - 25);
  await reviewScreenshot(page, {
    path: info.outputPath("construction-months.png"),
    clip: {
      x,
      y,
      width: Math.min(tileBounds.width + 50, viewport.width - x),
      height: Math.min(tileBounds.height + 50, viewport.height - y),
    },
    animations: "disabled",
    scale: "css",
  });
});

test("tapping a construction completion centers and highlights the facility without Events", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    // Start with the soon-to-complete plant near the edge of the phone map.
    Math.random = () => 1570188083 / 2 ** 32;
  });
  await startRegionalGame(page, 108);
  const map = regionalMap(page);
  // Resume a saved game just before commissioning instead of waiting out years of construction.
  await editSavedGame(page, ({ game }) => {
    const plant = game.facilities.find(
      ({ name }) => name === "Natural Gas CC",
    )!;
    stageConstruction(plant, 0.00005);
  });
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const completion = page.getByRole("region", {
    name: "Construction complete",
  });
  await expect(completion).toHaveCount(0);
  const header = page.locator("#appbar:visible");
  await expect(header).toBeVisible();
  const target = await selectRegionalMapFacility(map, "Natural Gas CC");
  const inspector = page.getByRole("dialog", {
    name: "Natural Gas CC",
    exact: true,
  });
  await expect(inspector).toBeVisible();
  await page.getByRole("button", { name: "normal speed", exact: true }).click();
  const row = completion.getByRole("button", {
    name: "Show Natural Gas CC on map",
  });
  await expect(row).toBeVisible();
  await expect(completion).toContainText("Natural Gas CC complete");
  const notification = page.locator(".gameNotification");
  await expect(notification).toHaveCSS("position", "fixed");
  await expect(notification).toHaveClass(/MuiSnackbar-anchorOriginTopCenter/);
  const popup = (await notification.boundingBox())!;
  const headerBounds = (await header.boundingBox())!;
  expect(popup.y).toBeGreaterThanOrEqual(headerBounds.y + headerBounds.height);
  await inspector
    .getByRole("button", { name: "Close tile" })
    .click({ trial: true });
  expect(popup.x + popup.width / 2).toBeCloseTo(
    page.viewportSize()!.width / 2,
    0,
  );
  const headline = completion.getByText("Natural Gas CC complete", {
    exact: true,
  });
  if (info.project.use.hasTouch) await headline.tap();
  else await headline.click();
  const tileId = await target.getAttribute("data-map-target");
  expect(tileId).toBeTruthy();
  const flash = map.locator(`[data-completion-tile="${tileId}"]`);
  await expect(flash).toHaveCount(1);
  const centerError = await target.evaluate((element) => {
    const tile = element.getBoundingClientRect();
    const viewport = element
      .closest(".territoryMapViewport")!
      .getBoundingClientRect();
    return Math.hypot(
      tile.x + tile.width / 2 - viewport.x - viewport.width / 2,
      tile.y + tile.height / 2 - viewport.y - viewport.height / 2,
    );
  });
  expect(centerError).toBeLessThan(2);
  await expect(flash).toHaveCount(0);
  await expect(page.locator(".eventLog:visible")).toHaveCount(0);
  const resume = completion.getByRole("button", {
    name: "Resume",
    exact: true,
  });
  const dismiss = completion.getByRole("button", {
    name: "Dismiss notification",
  });
  await expect(resume).toBeVisible();
  await expect(resume).toHaveClass(/MuiButton-outlined/);
  expect((await resume.boundingBox())!.x).toBeLessThan(
    (await dismiss.boundingBox())!.x,
  );
  const build = await openBuild(page);
  // Wait for the real catalogue to replace its lazy-loading panel.
  await expect(
    build.getByRole("list", { name: "Generator options" }),
  ).toBeVisible();
  const closeBuild = build.getByRole("button", {
    name: "Close Build",
    exact: true,
  });
  const buildHeader = build.locator(".gameToolHeader");
  await expect
    .poll(async () => {
      const popup = await completion.boundingBox();
      const header = await buildHeader.boundingBox();
      return popup && header ? popup.y - header.y - header.height : -1;
    })
    .toBeGreaterThanOrEqual(0);
  await closeBuild.click();
  const headerBefore = (await header.boundingBox())!;
  const mapBefore = (await map.boundingBox())!;
  await dismiss.click();
  await expect(completion).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "pause", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const headerAfter = (await header.boundingBox())!;
  const mapAfter = (await map.boundingBox())!;
  expect(headerAfter.height).toBeCloseTo(headerBefore.height, 0);
  expect(mapAfter.y).toBeCloseTo(mapBefore.y, 0);
});

test("the regional desktop rail opens the same site picker as the Build dock", async ({
  page,
}, { project }) => {
  test.skip(project.use.hasTouch || page.viewportSize()!.width < 900);
  await startRegionalGame(page);
  const rail = regionalMap(page).getByRole("complementary", {
    name: "Build facilities",
  });
  const dockBuild = regionalDock(page).getByRole("button", {
    name: "Build",
    exact: true,
  });
  await expect(dockBuild).toBeVisible();
  await expect(rail).toHaveCount(0);
  await dockBuild.click();
  await expect(rail).toBeVisible();
  await expect(
    rail.getByRole("button", { name: "Build", exact: true }),
  ).toHaveCount(0);
  await setMapProjectCapacity(rail, false, "11");
  await rail
    .getByRole("button", { name: "Choose sites for Solar", exact: true })
    .click();
  const projectPicker = page.getByRole("dialog", {
    name: "30MW Solar",
    exact: true,
  });
  await expect(
    projectPicker.getByText("Choose a highlighted site."),
  ).toBeVisible();
  await expect(dockBuild).toHaveAttribute("aria-expanded", "true");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(rail).toHaveCount(0);
  await projectPicker.getByRole("button", { name: "Close project" }).focus();
  await page.keyboard.press("Escape");
  await expect(projectPicker).toHaveCount(0);
  await expect(dockBuild).toBeFocused();
  await expect(dockBuild).toHaveCSS("outline-style", "solid");
});

test("regional fleet and map details remain reachable without WebGL2", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      contextId: string,
      options?: unknown,
    ) {
      if (contextId === "webgl2") return null;
      return getContext.call(this, contextId, options);
    } as typeof getContext;
  });
  await startRegionalGame(page);
  const map = regionalMap(page);
  await expect(map.getByRole("status", { name: "3D map" })).toHaveText(
    "The 3D map is unavailable. WebGL2 is required.",
  );
  await map
    .getByRole("button", { name: "Inspect San Francisco on map", exact: true })
    .press("Enter");
  await expect(
    page.getByRole("dialog", { name: "San Francisco", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await regionalDock(page)
    .getByRole("button", { name: "Fleet", exact: true })
    .click();
  await expect(
    page.locator("#facilitiesPane .facilityDisclosure").first(),
  ).toBeVisible();
});

test("a new custom grid starts on the 3D map for the selected city", async ({
  page,
}) => {
  await openCustomSetup(page);
  const start = page
    .locator("#topbar")
    .getByRole("button", { name: "Start", exact: true });
  await expect(start).toBeEnabled();
  const search = page.getByRole("combobox", { name: "Search playable cities" });
  await search.fill("Paris");
  await page
    .getByRole("option", { name: "Paris, France", exact: true })
    .click();
  await expect(start).toBeEnabled();
  await start.click();

  const map = regionalMap(page);
  await expect(map.locator("canvas.territory3DCanvas")).toHaveAttribute(
    "data-renderer",
    "ready",
  );
  await expect(
    map.getByRole("button", { name: "Inspect Paris on map", exact: true }),
  ).toBeVisible();
  await expect.poll(() => vacantSites(map).count()).toBeGreaterThanOrEqual(2);
});

test("map layers align with the desktop dock and clear the floating phone dock", async ({
  page,
}) => {
  await startRegionalGame(page);
  const dock = regionalDock(page);
  const map = regionalMap(page);
  const layers = map.getByRole("button", { name: "Map layers", exact: true });
  await expect(layers).toBeInViewport();

  const bottom = (box: { y: number; height: number }) => box.y + box.height;
  const right = (box: { x: number; width: number }) => box.x + box.width;
  const width = page.viewportSize()!.width;
  const [mapBox, dockBox, layersBox] = await Promise.all([
    map.boundingBox(),
    dock.boundingBox(),
    layers.boundingBox(),
  ]);
  expect(right(mapBox!) - right(layersBox!)).toBeCloseTo(width < 600 ? 8 : 16);
  if (width < 700) {
    // A centered capsule inside the map, not a full-width bar below it.
    expect(dockBox!.x).toBeGreaterThan(mapBox!.x);
    expect(dockBox!.x - mapBox!.x).toBeCloseTo(
      right(mapBox!) - right(dockBox!),
      0,
    );
    expect(bottom(dockBox!)).toBeLessThan(bottom(mapBox!));
    expect(dockBox!.y - bottom(layersBox!)).toBeGreaterThanOrEqual(8);
  } else if (width >= 900) {
    expect(bottom(layersBox!)).toBeCloseTo(bottom(dockBox!));
    expect(layersBox!.x - right(dockBox!)).toBeGreaterThanOrEqual(8);
  } else {
    expect(dockBox!.y - bottom(layersBox!)).toBeGreaterThanOrEqual(8);
  }
  await layers.click();
  await expect(page.getByRole("dialog", { name: "Map layers" })).toBeVisible();
});

test("connecting outward grows the board to ring 18 and the map follows it", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  await startRegionalGame(page, 100);
  const opening = (await readSavedGame(page))!;
  loadSimData(opening.location);
  // Connect the farthest connectable land, as a player pushing outward does, until ring 18.
  const grown = structuredClone(opening);
  currentTick(grown)!.cash = 1e12;
  const ownedRing = () =>
    Math.max(
      ...regionalMapViews(grown)
        .filter(({ owned }) => owned)
        .map(({ tile }) => hexRadius(tile)),
    );
  while (ownedRing() < 18) {
    const quote = [...regionalConnectionQuotes(grown).values()].sort(
      (a, b) =>
        b.connectionDistance - a.connectionDistance ||
        a.tileId.localeCompare(b.tileId),
    )[0];
    expect(
      purchaseRegionalConnection(grown, {
        tileId: quote.tileId,
        quoteKey: quote.quoteKey,
      }),
    ).toBe(true);
  }
  const receipts = grown.regionalConnections!;
  const farthest = receipts.at(-1)!;
  await editSavedGame(page, ({ game }) => {
    game.regionalConnections = receipts;
    currentTick(game)!.cash = currentTick(grown)!.cash;
  });
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const map = regionalMap(page);
  await expect(map).toBeVisible();
  const saved = (await readSavedGame(page))!;
  expect(saved.regionalConnections).toEqual(receipts);
  const views = regionalMapViews(saved);
  expect(Math.max(...views.map(({ tile }) => hexRadius(tile)))).toBe(18);
  const edge = views.find(({ tile }) => tile.id === farthest.tileId)!.tile;
  const target = await panToTerritoryMapTile(page, edge, map);
  await expect(target).toHaveAttribute("data-owned", "true");
  await reviewScreenshot(map, {
    path: info.outputPath(`grown-board-${info.project.name}.png`),
  });
  // Nothing is drawn past ring 18, and the camera stops at the board's edge.
  const viewport = map.locator(".territoryMapViewport");
  const centers = views.map(({ tile }) => hexCenter(tile));
  const edgeX = Math.max(...centers.map(({ x }) => Math.abs(x)));
  const edgeY = Math.max(...centers.map(({ y }) => Math.abs(y)));
  const box = (await viewport.boundingBox())!;
  for (const direction of [-1, 1])
    for (let drag = 0; drag < 6; drag++) {
      const x = box.x + box.width / 2;
      const y = box.y + box.height * 0.35;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(
        x + direction * box.width * 0.3,
        y + direction * box.height * 0.2,
        { steps: 4 },
      );
      await page.mouse.up();
      const camera = await readTerritoryMapCamera(viewport);
      expect(Math.abs(camera.x)).toBeLessThanOrEqual(edgeX + HEX_WIDTH);
      expect(Math.abs(camera.y)).toBeLessThanOrEqual(edgeY + HEX_WIDTH);
    }
  const drawn = await map
    .locator("[data-map-target]")
    .evaluateAll((elements) =>
      elements.map((element) => element.getAttribute("data-map-target")!),
    );
  expect(
    drawn.filter((id) => {
      const [, q, r] = /^frontier:(-?\d+):(-?\d+)$/.exec(id) ?? [];
      return q !== undefined && hexRadius({ q: +q, r: +r }) > 18;
    }),
  ).toEqual([]);
});
