import { acquisitionQuote } from "../src/helpers/Expansion";
import { TERRAIN_LABELS } from "../src/data/TerrainLabels";
import type { Locator, Page } from "@playwright/test";
import type { GameType, TerritoryTileId } from "../src/Types";
import type { MapCanvas } from "../src/components/base/territory-3d/Types";
import {
  TERRITORY_TILES,
  VALLEY_BOARD,
  isValleyWaterScenery,
} from "../src/data/TerritoryTiles";
import type { TerritoryTileDefinition } from "../src/data/TerritoryTiles";
import { GENERATORS, getBuildFacilityQuote } from "../src/data/Facilities";
import { TICK_MINUTES } from "../src/Constants";
import { tickState } from "../src/reducers/Game";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../src/helpers/DateTime";
import { currentTick } from "../src/helpers/GameSelectors";
import {
  formatMoneyConcise,
  formatMoneyStable,
  formatPurchasePrice,
  formatWattHours,
} from "../src/helpers/Format";
import { purchaseTile, tilePurchaseQuote } from "../src/helpers/Territories";
import {
  availableTerritoryTiles,
  getTerritoryTile,
  isAdjacentToOwnedTerritoryTile,
  ownedTerritoryTiles,
  ownsTerritoryTile,
  territoryHexDistance,
} from "../src/helpers/TerritoryTiles";
import { isLandTerritoryId } from "../src/data/Territories";
import { municipalUtilityAt } from "../src/data/MunicipalUtilities";
import { HEX_NEIGHBORS } from "../src/helpers/HexNeighbors";
import { getTerrainModifiers } from "../src/helpers/TerrainModifiers";
import { loadSimData } from "../src/testing/SimData";
import { territoryTileViews } from "../src/helpers/TerritoryMapState";
import { tileHasConstructionTechnology } from "../src/components/base/TerritoryTileFacts";
import { facilityConstructionStage } from "../src/components/base/FacilityMapStatus";
import { hexCenter } from "../src/components/base/TerritoryHexGeometry";
import { expect, test } from "./fixtures";
import { reviewScreenshot } from "./review-screenshot";
import { expectDialogToFit } from "./dialog-layout";
import {
  closeTileSurface,
  openFacilityInspectorDetails,
  openPane,
  readTerritoryMapCamera,
  returnToTerritoryMap,
  selectTerritoryMapTile,
  setMapProjectCapacity,
  showMapFacilityStatus,
  waitForTileConnection,
} from "./layout";
import { editSavedGame, readSavedGame, readSaveRecords } from "./save-fixture";

const tileSurface = (page: Page) => page.locator(".tileWorkspaceInspector");
const mapWorkspace = (page: Page) =>
  page.getByRole("region", { name: "Territory map workspace", exact: true });
const buildRail = (page: Page) =>
  mapWorkspace(page).getByRole("complementary", {
    name: "Build facilities",
    exact: true,
  });

async function openMap(page: Page) {
  return returnToTerritoryMap(page);
}

async function startMap(page: Page, theme: "light" | "dark") {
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
  const network = await openMap(page);
  await expect(network.locator("canvas.territory3DCanvas")).toHaveAttribute(
    "data-renderer",
    "ready",
  );
  // The map can render before the asynchronous save session has its first snapshot.
  const saveState = page.locator("#appbar:visible [data-save-state]").first();
  await expect(saveState).toHaveAttribute("data-save-state", "saved");
  await expect(saveState).toHaveAttribute("data-active-save-id", /\S+/);
  const saveId = await saveState.getAttribute("data-active-save-id");
  await expect
    .poll(async () =>
      (await readSaveRecords(page)).some(
        (record) => record.metadata.id === saveId && record.save !== undefined,
      ),
    )
    .toBe(true);
  return network;
}

/** Pan the actual camera rather than scrolling a virtualized tile into existence. */
async function panToTile(
  page: Page,
  tile: Pick<TerritoryTileDefinition, "q" | "r">,
) {
  const viewport = mapWorkspace(page).locator(".territoryMapViewport");
  const target = hexCenter(tile);
  for (let attempt = 0; attempt < 20; attempt++) {
    const camera = await readTerritoryMapCamera(viewport);
    const dx = (camera.x - target.x) * camera.scale;
    const dy = (camera.y - target.y) * camera.scale;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    const box = (await viewport.boundingBox())!;
    const step = Math.min(
      1,
      (box.width * 0.3) / Math.max(1, Math.abs(dx)),
      (box.height * 0.25) / Math.max(1, Math.abs(dy)),
    );
    const x = box.x + box.width / 2;
    const y = box.y + box.height * 0.35;
    await page.mouse.move(x, y);
    await page.mouse.down();
    // Cross the drag threshold even when the final camera correction is tiny.
    // Return within this gesture so mouseup cannot activate the tile underneath.
    await page.mouse.move(x + 12, y);
    await page.mouse.move(x + dx * step, y + dy * step, { steps: 4 });
    await page.mouse.up();
  }
  throw new Error(`Could not pan the map to ${tile.q},${tile.r}`);
}

async function inspectTile(page: Page, tile: TerritoryTileDefinition) {
  if (await tileSurface(page).isVisible())
    await closeTileSurface(tileSurface(page));
  await panToTile(page, tile);
  const target = mapWorkspace(page).locator(`[data-map-target="${tile.id}"]`);
  await target.click();
  await expect(target).toHaveAttribute("aria-pressed", "true");
  const surface = tileSurface(page);
  await expect(surface).toBeVisible();
  if (
    (await buildRail(page).isVisible()) &&
    tileHasConstructionTechnology(tile) &&
    (await target.getAttribute("data-owned")) === "true" &&
    (await target.getAttribute("data-connection-building")) !== "true" &&
    (await surface
      .getByRole("heading", { name: TERRAIN_LABELS[tile.terrain], exact: true })
      .count())
  )
    await expect(buildRail(page)).toBeFocused();
  else await expect(surface.locator(".tileWorkspaceHeading h3")).toBeFocused();
  await expectDialogToFit(surface);
  return surface;
}

/** Build the paid approach in the save so the browser can exercise the final connection. */
function connectFrontierToSite(game: GameType, tile: TerritoryTileDefinition) {
  const owned = ownedTerritoryTiles(game);
  const board = new Map(
    VALLEY_BOARD.map((site) => [`${site.q},${site.r}`, site]),
  );
  // The closest plot can be a dead end. Trace a connected approach around water
  // and the neighbors' territories before buying any of the fixture's land.
  const visited = new Set(owned.map(({ id }) => id));
  const queue = owned.map((site) => ({
    site,
    path: [] as TerritoryTileId[],
  }));
  let approach: TerritoryTileId[] | undefined;
  for (const { site, path } of queue) {
    if (territoryHexDistance(site, tile) === 1) {
      approach = path;
      break;
    }
    for (const [dq, dr] of HEX_NEIGHBORS) {
      const next = board.get(`${site.q + dq},${site.r + dr}`);
      if (
        !next ||
        visited.has(next.id) ||
        isValleyWaterScenery(next) ||
        next.city ||
        municipalUtilityAt(next)?.plant ||
        game.multiplayer?.tileOwners?.[next.id] ||
        !isLandTerritoryId(next.territoryId)
      )
        continue;
      visited.add(next.id);
      queue.push({ site: next, path: [...path, next.id] });
    }
  }
  expect(approach, `a purchasable frontier towards ${tile.id}`).toBeDefined();
  for (const tileId of approach!) {
    const next = getTerritoryTile(tileId)!;
    const quote = tilePurchaseQuote(game, tileId);
    expect(
      quote,
      `a quote for the connected approach at ${tileId}`,
    ).toBeDefined();
    expect(isAdjacentToOwnedTerritoryTile(game, next)).toBe(true);
    expect(
      purchaseTile(game, {
        tileId,
        quoteKey: quote!.quoteKey,
      }),
    ).toBe(true);
  }
  expect(tilePurchaseQuote(game, tile.id)).toBeDefined();
}

const EXPECTED_FADE_MIX = [0, 0.07, 0.14, 0.22];
const EXPECTED_FADE_SATURATION = [1, 0.9, 0.78, 0.66];

/** Every mounted tile is a truthful subset of the discovered map; offscreen cells are culled. */
async function expectPhysicalMap(network: Locator, game: GameType) {
  const views = territoryTileViews(game);
  await expect(network.locator("canvas.territory3DCanvas")).toHaveAttribute(
    "data-renderer",
    "ready",
  );
  // Resize/focus can move the camera between awaits. Compare one physical render.
  const { targets, viewport, scene } = await network.evaluate((element) => {
    const viewport = element
      .querySelector(".territoryMapViewport")!
      .getBoundingClientRect();
    const canvas = element.querySelector<MapCanvas>(
      "canvas.territory3DCanvas",
    )!;
    return {
      scene: canvas.map3DDiagnostics!(true).scene!,
      viewport: {
        x: viewport.x,
        y: viewport.y,
        width: viewport.width,
        height: viewport.height,
      },
      targets: Array.from(
        element.querySelectorAll<HTMLButtonElement>("button[data-map-target]"),
      ).map((button) => {
        const bounds = button.getBoundingClientRect();
        return {
          id: button.dataset.mapTarget!,
          territoryId: button.dataset.territory,
          terrain: button.dataset.terrain,
          owned: button.dataset.owned,
          width: bounds.width,
          height: bounds.height,
          x: bounds.x + bounds.width / 2,
          y: bounds.y + bounds.height / 2,
          selected: button.getAttribute("aria-pressed") === "true",
        };
      }),
    };
  });
  expect(targets.length).toBeGreaterThan(0);
  expect(targets.length).toBeLessThanOrEqual(views.length);
  expect(new Set(targets.map(({ id }) => id)).size).toBe(targets.length);
  const rendered = new Set(targets.map(({ id }) => id));
  for (const target of targets) {
    const view = views.find(({ tile }) => tile.id === target.id)!;
    expect(view, `discovered tile ${target.id}`).toBeDefined();
    expect(target.territoryId).toBe(view.tile.territoryId);
    expect(target.terrain).toBe(view.tile.terrain);
    expect(target.owned).toBe(String(view.owned));
    expect(target.width).toBeGreaterThanOrEqual(44);
    expect(target.height).toBeGreaterThanOrEqual(44);
    if (!target.selected) {
      // Artwork needs one hex of padding. The pan buffer allows another quarter
      // hex at the last cull position and a quarter hex of camera travel.
      const padding = 1.5 * target.width + 1;
      expect(target.x).toBeGreaterThanOrEqual(viewport.x - padding);
      expect(target.x).toBeLessThanOrEqual(
        viewport.x + viewport.width + padding,
      );
      expect(target.y).toBeGreaterThanOrEqual(viewport.y - padding);
      expect(target.y).toBeLessThanOrEqual(
        viewport.y + viewport.height + padding,
      );
    }
  }
  const terrain = scene.filter((instance) =>
    instance.id.startsWith("terrain:"),
  );
  expect(terrain.map((instance) => instance.id.slice(8)).sort()).toEqual(
    [...rendered].sort(),
  );
  const mounted = views.filter((view) => rendered.has(view.tile.id));
  const structures = mounted.filter(
    ({ tile, facility, developed }) =>
      tile.city ||
      facility ||
      (developed && !["lake", "river", "ocean"].includes(tile.terrain)),
  );
  expect(
    scene
      .filter((instance) => instance.id.startsWith("structure:"))
      .map((instance) => instance.id.slice(10))
      .sort(),
  ).toEqual(structures.map(({ tile }) => tile.id).sort());
  for (const instance of scene) {
    expect(instance.triangles).toBeGreaterThan(0);
    if (instance.id === "border:ownership") {
      expect(instance.max[1]).toBe(instance.min[1]);
      expect(instance.max[0]).toBeGreaterThan(instance.min[0]);
      expect(instance.max[2]).toBeGreaterThan(instance.min[2]);
    } else {
      expect(instance.max[1]).toBeGreaterThan(instance.min[1]);
    }
    if (!instance.id.startsWith("terrain:")) continue;
    const view = views.find(({ tile }) => tile.id === instance.id.slice(8))!;
    expect(instance.modelKey).toMatch(
      new RegExp(`^terrain:${view.tile.terrain}:`),
    );
    expect(instance.fog).toBe(view.visibilityDistance);
    expect(instance.fogMix).toBeCloseTo(
      EXPECTED_FADE_MIX[view.visibilityDistance],
    );
    expect(instance.saturation).toBeCloseTo(
      EXPECTED_FADE_SATURATION[view.visibilityDistance],
    );
  }
  const connections = scene.flatMap((instance) => instance.connections ?? []);
  const wires = connections.map(({ from, to }) => [from, to].sort().join("|"));
  const expectedWires = mounted.flatMap((from, index) =>
    mounted
      .slice(index + 1)
      .flatMap((to) =>
        from.developed &&
        to.developed &&
        from.ownerKey === to.ownerKey &&
        Math.max(
          Math.abs(from.tile.q - to.tile.q),
          Math.abs(from.tile.r - to.tile.r),
          Math.abs(from.tile.q + from.tile.r - to.tile.q - to.tile.r),
        ) === 1
          ? [[from.tile.id, to.tile.id].sort().join("|")]
          : [],
      ),
  );
  expect(wires.sort()).toEqual(expectedWires.sort());
  expect(new Set(wires).size).toBe(wires.length);
  for (const shape of connections) {
    const from = views.find(({ tile }) => tile.id === shape.from)!;
    const to = views.find(({ tile }) => tile.id === shape.to)!;
    const submerged = [from, to].some(({ tile, facility }) => {
      const stage = facilityConstructionStage(facility);
      return (
        !tile.city &&
        ["lake", "river", "ocean"].includes(tile.terrain) &&
        (!facility || (stage !== undefined && stage < 3))
      );
    });
    expect(shape.kind).toBe(submerged ? "submerged" : "overhead");
    expect(shape.start.every(Number.isFinite)).toBe(true);
    expect(shape.end.every(Number.isFinite)).toBe(true);
    if (submerged) expect(shape.lowY).toBeCloseTo(0.006);
    else {
      for (const [view, endpoint] of [
        [from, shape.start],
        [to, shape.end],
      ] as const) {
        const tileId = view.tile.id;
        const junction = scene.find(
          ({ id }) => id === `grid-junction:${tileId}`,
        );
        if (!junction) {
          const structure = scene.find(
            ({ id }) => id === `structure:${tileId}`,
          );
          expect(
            structure?.terminals,
            `permanent terminal at ${tileId} lands on a rendered cap`,
          ).toContainEqual(endpoint);
          continue;
        }
        expect(
          view.facility?.yearsToBuildLeft,
          `junction at ${tileId} serves a plant under construction`,
        ).toBeGreaterThan(0);
        // A temporary post ends at the top of its rendered junction.
        expect(
          endpoint[1],
          `junction terminal height at ${tileId}`,
        ).toBeCloseTo(junction.max[1], 5);
        for (const axis of [0, 2] as const) {
          expect(
            endpoint[axis],
            `junction terminal footprint at ${tileId}`,
          ).toBeGreaterThanOrEqual(junction.min[axis]);
          expect(
            endpoint[axis],
            `junction terminal footprint at ${tileId}`,
          ).toBeLessThanOrEqual(junction.max[axis]);
        }
      }
      const [startY, endY] = [shape.start[1], shape.end[1]];
      // A steep line can sag below its straight path while still climbing.
      expect((startY + endY) / 2 - shape.midY).toBeGreaterThan(0.001);
      expect(shape.lowY).toBeGreaterThan(0);
    }
  }
  for (const wire of wires) {
    const [a, b] = wire
      .split("|")
      .map((id) => views.find(({ tile }) => tile.id === id)!);
    expect(a.developed && b.developed).toBe(true);
    expect(a.ownerKey).toBe(b.ownerKey);
    expect(
      Math.max(
        Math.abs(a.tile.q - b.tile.q),
        Math.abs(a.tile.r - b.tile.r),
        Math.abs(a.tile.q + a.tile.r - b.tile.q - b.tile.r),
      ),
    ).toBe(1);
  }
  return scene;
}

async function openLockedBuild(page: Page) {
  const rail = buildRail(page);
  const desktop = await rail.isVisible();
  const build = desktop
    ? rail
    : page.getByRole("region", { name: "Build", exact: true });
  if (desktop) {
    await expect(
      rail.getByRole("region", { name: "Generator technologies", exact: true }),
    ).toBeVisible();
    await expect(
      rail.getByRole("region", { name: "Storage technologies", exact: true }),
    ).toBeVisible();
  } else {
    const buildHere = tileSurface(page).getByRole("button", {
      name: "Build here",
      exact: true,
    });
    const generators = build.getByRole("tab", {
      name: "Generators",
      exact: true,
    });
    await expect(buildHere.or(generators)).toBeVisible();
    if (await buildHere.isVisible()) await buildHere.click();
    await expect(generators).toBeVisible();
    await expect(
      build.getByRole("tab", { name: "Storage", exact: true }),
    ).toBeVisible();
  }
  await expect(
    build.getByRole("combobox", { name: /^Build (destination|tile)$/ }),
  ).toHaveCount(0);
  await expect(build).not.toContainText(/One building slot|company power pool/);
  return build;
}

/** Keep tile-first purchases on their exact inspected site in both build interfaces. */
async function reviewTileBuild(page: Page, name: string) {
  const project = page.locator(".tileWorkspaceProject");
  const rail = buildRail(page);
  if (await rail.isVisible()) {
    await rail
      .getByRole("button", { name: `Choose sites for ${name}`, exact: true })
      .click();
  } else {
    const build = await openLockedBuild(page);
    await build
      .getByRole("button", {
        name: `Review purchase of ${name === "Battery" ? "Lithium Battery" : name}`,
        exact: true,
      })
      .click();
  }
  await expect(
    project.getByRole("button", { name: "Cash", exact: true }),
  ).toBeVisible();
  return project;
}

async function confirmTileBuild(
  page: Page,
  review: Locator,
  tile: TerritoryTileDefinition,
  financed = false,
) {
  await review
    .getByRole("button", { name: financed ? "Loan" : "Cash", exact: true })
    .click();
  await expect(review).toHaveCount(0);
  await inspectTile(page, tile);
}

async function expectCityDemand(surface: Locator, showHeading = true) {
  const demand = surface.getByRole("region", {
    name: "City demand by use",
    exact: true,
  });
  const heading = demand.getByRole("heading", { name: "Demand by use" });
  if (showHeading) await expect(heading).toBeVisible();
  else await expect(heading).toHaveCount(0);
  await expect(demand).toContainText("Residential");
  await expect(demand).toContainText("Industrial");
  await expect(
    demand.getByRole("img", {
      name: /^Chart of predicted electricity demand by customer or use type/,
    }),
  ).toHaveAccessibleName(/latest [1-9]\d*(?:\.\d+)?\s?[kMGT]?W/);
  await expect(demand.locator("canvas").first()).toBeVisible();
}

for (const theme of ["dark"] as const) {
  test(`map persists beneath its tools in ${theme} @phone @minimum-phone`, async ({
    page,
  }, info) => {
    const network = await startMap(page, theme);
    const viewport = network.locator(".territoryMapViewport");
    const original = await viewport.elementHandle();
    await expect(
      page.getByRole("button", { name: "Map", exact: true }),
    ).toHaveCount(0);
    const tools = [
      "Fleet",
      "Trade",
      "Programs",
      "Insights",
      "Events",
      "Scenario",
    ];
    const widths =
      info.project.name === "desktop-chromium"
        ? [1280, 3840]
        : [page.viewportSize()!.width];
    for (const width of widths) {
      await page.setViewportSize({
        width,
        height: page.viewportSize()!.height,
      });
      await expect
        .poll(() =>
          viewport.evaluate((element) => element.getBoundingClientRect().width),
        )
        .toBe(width);
      const camera = await readTerritoryMapCamera(viewport);
      const floating = width >= 1024;
      for (const [index, name] of tools.entries()) {
        const trigger = page.getByRole("button", { name, exact: true });
        await trigger.click();
        const panel = page.getByRole("region", { name, exact: true });
        await expect(panel).toBeVisible();
        await expect(page.locator(".gameToolPanel:visible")).toHaveCount(
          floating ? index + 1 : 1,
        );
        await expect(panel).toHaveAttribute("data-map-window-front", "true");
        await expect(trigger).toHaveAttribute("aria-expanded", "true");
        await expect(network).toBeVisible();
        expect(
          await original!.evaluate(
            (element) =>
              element === document.querySelector(".territoryMapViewport"),
          ),
          "the same map stays mounted behind every tool",
        ).toBe(true);
        expect(
          await readTerritoryMapCamera(viewport),
          "opening a tool does not pan or zoom the map",
        ).toEqual(camera);
        await expect(page.locator(".mapPanelSlide-enter-active")).toHaveCount(
          0,
        );
        const geometry = await panel.evaluate((element) => {
          const box = element.getBoundingClientRect();
          const stage = element.closest(".gameStage")!.getBoundingClientRect();
          const body = element.querySelector(".gameToolBody")!;
          return {
            right: box.right,
            bottom: box.bottom,
            dockTop: document
              .querySelector("#navfooter")!
              .getBoundingClientRect().top,
            rightInset: parseFloat(
              getComputedStyle(element.closest(".gameToolTray")!).right,
            ),
            stageRight: stage.right,
            overflow: element.scrollWidth - element.clientWidth,
            bodyOverflow: body.scrollWidth - body.clientWidth,
            pageOverflow: document.documentElement.scrollWidth - innerWidth,
          };
        });
        if (!floating)
          expect(
            Math.abs(
              geometry.stageRight - geometry.right - geometry.rightInset,
            ),
            "the compact panel uses its actual right inset",
          ).toBeLessThanOrEqual(1);
        expect(
          geometry.bottom,
          "panel controls remain above the floating dock",
        ).toBeLessThanOrEqual(geometry.dockTop - 8);
        expect(geometry.overflow).toBeLessThanOrEqual(1);
        expect(geometry.bodyOverflow).toBeLessThanOrEqual(1);
        expect(geometry.pageOverflow).toBeLessThanOrEqual(1);
        if (name === "Fleet") {
          const chart = panel.locator(".facilitySupplyChart");
          await expect(chart.locator("canvas").first()).toBeVisible();
          await expect(
            chart.locator(".chartLegendLabel").first(),
          ).toBeVisible();
          const fit = await panel.evaluate((element) => {
            const box = element.getBoundingClientRect();
            return Array.from(
              element.querySelectorAll(
                ".facilitySupplyChart, .chartLegendLabel, .facilityDisclosure, .facilityDispatchHeader button",
              ),
            )
              .filter((item) => item.getClientRects().length > 0)
              .map((item) => {
                const rect = item.getBoundingClientRect();
                return {
                  text: item.textContent,
                  left: rect.left - box.left,
                  right: rect.right - box.right,
                  overflow: item.scrollWidth - item.clientWidth,
                };
              });
          });
          for (const item of fit) {
            expect(
              item.left,
              `${item.text} stays inside the Fleet panel`,
            ).toBeGreaterThanOrEqual(0);
            expect(
              item.right,
              `${item.text} stays inside the Fleet panel`,
            ).toBeLessThanOrEqual(0);
            expect(
              item.overflow,
              `${item.text} remains fully readable`,
            ).toBeLessThanOrEqual(1);
          }
        }
        if (name === "Fleet" && width === 360)
          await reviewScreenshot(page, {
            path: info.outputPath(`persistent-fleet-${width}-${theme}.png`),
            animations: "disabled",
            scale: "css",
          });
      }
      await page.keyboard.press("Escape");
      await expect(page.locator(".gameToolPanel")).toHaveCount(
        floating ? tools.length - 1 : 0,
      );
      await expect(
        page.getByRole("button", { name: "Scenario", exact: true }),
      ).toBeFocused();
      await returnToTerritoryMap(page);
      const game = (await readSavedGame(page))!;
      const city = getTerritoryTile("champlain:city")!;
      const surface = await inspectTile(page, city);
      await page.getByRole("button", { name: "Fleet", exact: true }).click();
      // Opening a page from the nav bar moves attention off the map, so the tile and its
      // card close in every layout; the map itself still persists beneath the tools.
      await expect(surface).toHaveCount(0);
      await expect(
        page.getByRole("region", { name: "Fleet", exact: true }),
      ).toBeVisible();
      await returnToTerritoryMap(page);
      await expect(surface).toHaveCount(0);
      if (width >= 700) {
        await panToTile(page, city);
        await page
          .getByRole("button", { name: "Insights", exact: true })
          .click();
        await network.locator(`[data-map-target="${city.id}"]`).click();
        await expect(page.locator(".gameToolPanel")).toHaveCount(
          floating ? 1 : 0,
        );
        await expect(surface).toBeVisible();
        await closeTileSurface(surface);
        await expect(page.locator(".gameToolPanel")).toHaveCount(
          floating ? 1 : 0,
        );
        await returnToTerritoryMap(page);
      }
      await panToTile(page, city);
      const buy = network.getByRole("button", {
        name: "Rapid connection mode",
        exact: true,
      });
      await buy.click();
      await expect(buy).toHaveAttribute("aria-pressed", "true");
      const prices = network.locator(".territoryTilePrice");
      await expect(prices.first()).toBeVisible();
      expect((await prices.allTextContents()).join(" ")).not.toMatch(
        /General site|Not enough cash/,
      );
      if (width === 1280)
        await reviewScreenshot(page, {
          path: info.outputPath("persistent-buy-layer-dark.png"),
          animations: "disabled",
          scale: "css",
        });
      await buy.click();
      await expect(buy).toHaveAttribute("aria-pressed", "false");
      expect(
        (await readSavedGame(page))!.territoryNetwork!.tilePurchases,
      ).toEqual(game.territoryNetwork!.tilePurchases);
    }
  });

  test(`map facility states follow actual operation, pause and construction in ${theme}`, async ({
    page,
  }, info) => {
    const network = await startMap(page, theme);
    const before = (await readSavedGame(page))!;
    const hydro = before.facilities.find(
      (facility) => facility.startingAssetId === "scenario-116-champlain-hydro",
    )!;
    const oil = before.facilities.find(
      (facility) => facility.startingAssetId === "scenario-116-champlain-oil-a",
    )!;
    const biomass = before.facilities.find(
      (facility) =>
        facility.startingAssetId === "scenario-116-champlain-biomass",
    )!;
    expect(hydro.currentW).toBeGreaterThan(0);
    expect(oil.currentW).toBe(0);
    expect(!!oil.paused).toBe(false);
    const surface = await inspectTile(page, getTerritoryTile(hydro.tileId)!);
    await expect(surface.locator(".tileFacilityStatus")).toHaveText(
      "Generating",
    );
    const output = surface.locator(".tileWorkspaceHeading .tileFacilityOutput");
    await expect(output).toBeInViewport();
    await expect(output).toHaveText(/\S+\/\S+W · \d+%$/);
    await expect(
      surface.locator(".tileWorkspaceHeading .outputProgressBar"),
    ).toBeVisible();
    const details = surface.getByRole("button", {
      name: "Details",
      exact: true,
    });
    await expect(details).toHaveAttribute("aria-expanded", "false");
    await expect(
      surface.getByRole("region", { name: "Economics" }),
    ).toBeHidden();
    await reviewScreenshot(surface, {
      path: info.outputPath("facility-operating.png"),
      animations: "disabled",
    });
    await details.click();
    await expect(details).toHaveAttribute("aria-expanded", "true");
    await expect(
      surface.getByRole("region", { name: "Economics" }),
    ).toBeVisible();
    await inspectTile(page, getTerritoryTile(oil.tileId)!);
    await expect(surface.locator(".tileFacilityStatus")).toHaveText("Idle");
    await expect(output).toHaveText(/^0\/\S+W · 0%$/);
    await inspectTile(page, getTerritoryTile(biomass.tileId)!);
    await surface.getByRole("button", { name: /^Pause / }).click();
    await expect(surface.locator(".tileFacilityStatus")).toHaveText(
      "Operation paused",
    );
    const paused = (await readSavedGame(page))!;
    expect(
      paused.facilities.find((facility) => facility.id === biomass.id)!.paused,
    ).toBe(true);
    expect(
      paused.facilities.find((facility) => facility.id === biomass.id)!
        .currentW,
    ).toBe(biomass.currentW);

    loadSimData(paused.location);
    const wind = GENERATORS(paused, 20e6, [], []).find(
      (item) => item.name === "Wind",
    )!;
    const hydroTile = getTerritoryTile(hydro.tileId)!;
    const site = [...availableTerritoryTiles(paused, wind, "champlain")]
      .filter((tile) => tile.siteKind === "wind")
      .sort(
        (a, b) =>
          territoryHexDistance(a, hydroTile) -
          territoryHexDistance(b, hydroTile),
      )[0];
    expect(site).toBeDefined();
    await inspectTile(page, site);
    const review = await reviewTileBuild(page, "Wind");
    await confirmTileBuild(page, review, site);
    await expect(surface.locator(".tileFacilityStatus")).toHaveText(
      "Under construction",
    );
    await expect(surface.getByText("Expected online")).toBeInViewport();
    await expect(
      surface.getByRole("button", { name: "Cancel construction of Wind" }),
    ).toBeInViewport();
    await reviewScreenshot(surface, {
      path: info.outputPath("facility-construction.png"),
      animations: "disabled",
    });
    const built = (await readSavedGame(page))!;
    const plant = built.facilities.find(
      (facility) => facility.tileId === site.id,
    )!;
    expect(plant.peakW).toBe(20e6);
    expect(plant.yearsToBuildLeft).toBeGreaterThan(0);
    expect(plant.currentW).toBe(0);
    expect(!!plant.paused).toBe(false);
    await closeTileSurface(surface);
    await expect(surface).toHaveCount(0);
    await expect(
      network.locator('[data-map-target][aria-pressed="true"]'),
    ).toHaveCount(0);
    const snackbar = page.locator(".snackbar");
    const message = snackbar.getByText(/^Construction started:/);
    const dismiss = snackbar.getByRole("button", {
      name: "Dismiss notification",
      exact: true,
    });
    if (await dismiss.isVisible()) {
      await dismiss.click();
    } else if (await message.isVisible()) {
      // Phones dismiss this toast by swiping its message away.
      const bounds = (await message.boundingBox())!;
      const x = bounds.x + bounds.width / 3;
      const y = bounds.y + bounds.height / 2;
      const touch = await page.context().newCDPSession(page);
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x, y }],
      });
      for (const offset of [32, 64, 96]) {
        await touch.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: x + offset, y }],
        });
      }
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await touch.detach();
    }
    await expect(page.locator(".MuiSnackbar-root")).toHaveCount(0);

    const initialScene = await expectPhysicalMap(network, built);
    expect(
      initialScene.find(({ id }) => id === `structure:${site.id}`)?.modelKey,
    ).toBe("structure:wind:small:construction:0");

    // Restore a deterministic midpoint so the map can show a partially drawn ring.
    const midpoint = await editSavedGame(page, ({ game }) => {
      const building = game.facilities.find(
        (facility) => facility.id === plant.id,
      )!;
      building.yearsToBuildLeft = building.yearsToBuild / 2;
      return game;
    });
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await returnToTerritoryMap(page);
    await showMapFacilityStatus(network);

    const states = [
      [getTerritoryTile(hydro.tileId)!, "producing", "Generating"],
      [getTerritoryTile(oil.tileId)!, "idle", "Idle"],
      [getTerritoryTile(biomass.tileId)!, "paused", "Operation paused"],
      [site, "construction", "Under construction"],
    ] as const;
    const centers = states.map(([tile]) => hexCenter(tile));
    await panToTile(page, {
      q:
        (Math.min(...states.map(([tile]) => tile.q)) +
          Math.max(...states.map(([tile]) => tile.q))) /
        2,
      r:
        (Math.min(...states.map(([tile]) => tile.r)) +
          Math.max(...states.map(([tile]) => tile.r))) /
        2,
    });
    for (const [tile, kind, label] of states) {
      const target = network.locator(`[data-map-target="${tile.id}"]`);
      const badge = network.locator(`[data-status-tile="${tile.id}"]`);
      await expect(target).toHaveAccessibleDescription(new RegExp(label));
      await expect(target).toBeInViewport({ ratio: 1 });
      await expect(badge).toHaveAttribute("data-facility-status", kind);
      await expect(badge).toHaveAttribute("data-visibility-distance", "0");
      const geometry = await network
        .locator("canvas.territory3DCanvas")
        .evaluate(
          (canvas: MapCanvas, id) =>
            canvas.map3DDiagnostics!(true).scene!.find(
              (instance) => instance.id === `structure:${id}`,
            ),
          tile.id,
        );
      expect(
        geometry,
        `${kind} is represented by solid 3D geometry`,
      ).toBeDefined();
      expect(geometry!.active).toBe(kind === "producing");
      if (kind === "construction") {
        expect(geometry!.modelKey).toBe("structure:wind:small:construction:2");
        await expect(target).toHaveAccessibleDescription(/50% complete/);
        await expect(badge.locator('circle[pathLength="1"]')).toHaveAttribute(
          "stroke-dasharray",
          "0.5 1",
        );
      }
      await expect(
        badge.locator(":scope > .facilityMapStatusArtwork"),
      ).toHaveAttribute("aria-hidden", "true");
    }
    await expectPhysicalMap(network, midpoint);
    if (info.project.name === "desktop-chromium")
      await reviewScreenshot(
        network.locator(`[data-status-tile="${hydro.tileId}"]`),
        {
          path: info.outputPath("hydro-map-detail-dark.png"),
          animations: "disabled",
          scale: "css",
        },
      );
    await info.attach("facility-state-source", {
      body: JSON.stringify({
        minute: midpoint.date.minute,
        centers,
        facilities: midpoint.facilities.filter((facility) =>
          [hydro.id, oil.id, biomass.id, plant.id].includes(facility.id),
        ),
      }),
      contentType: "application/json",
    });
    await reviewScreenshot(page, {
      path: info.outputPath(`map-facility-states-${theme}.png`),
      animations: "disabled",
      scale: "css",
    });
  });

  test(`map fills the workspace and culls offscreen tiles in ${theme}`, async ({
    page,
  }, info) => {
    const network = await startMap(page, theme);
    const before = (await readSavedGame(page))!;
    await expect(tileSurface(page)).toHaveCount(0);
    await expect(
      network.locator('[data-map-target][aria-pressed="true"]'),
    ).toHaveCount(0);
    await expect(
      page.getByRole("tab", { name: /^(Territories|Fleet|Trade)$/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Map", exact: true }),
    ).toHaveCount(0);
    for (const name of [
      "Fleet",
      "Trade",
      "Programs",
      "Insights",
      "Events",
      "Scenario",
    ])
      await expect(
        page.getByRole("button", { name, exact: true }),
      ).toBeVisible();
    await page.getByRole("button", { name: "Scenario", exact: true }).click();
    await expect(
      page
        .getByRole("region", { name: "Goals", exact: true })
        .getByText("Acquire 3 utilities · Dec 2014", {
          exact: true,
        }),
    ).toBeVisible();
    await openMap(page);
    const canvas = network.locator("canvas.territory3DCanvas");
    await expect(canvas).toHaveAttribute("data-renderer", "ready");
    const fogScene = await expectPhysicalMap(network, before);
    for (const distance of [1, 2, 3]) {
      const ground = fogScene.find(
        (instance) =>
          instance.id.startsWith("terrain:") && instance.fog === distance,
      );
      expect(ground, `actual 3D fog ring ${distance}`).toBeDefined();
      expect(ground!.fogMix).toBeCloseTo(EXPECTED_FADE_MIX[distance]);
      expect(ground!.saturation).toBeCloseTo(
        EXPECTED_FADE_SATURATION[distance],
      );
    }
    await expect(
      network.getByRole("heading", { name: "Territories", exact: true }),
    ).toHaveCount(0);
    await expect(
      network.locator(".territoryMapKey,.territoryHexHub,.territoryParcel"),
    ).toHaveCount(0);
    await expect(network).not.toContainText("company power pool");
    await expect(
      network.getByRole("button", { name: "Build", exact: true }),
    ).toHaveCount(0);
    const dimensions = await network.evaluate((element) => {
      const map = element
        .querySelector(".territoryMapViewport")!
        .getBoundingClientRect();
      const workspace = element
        .closest(".territoryWorkspace")!
        .getBoundingClientRect();
      return {
        map: { width: map.width, height: map.height },
        workspace: { width: workspace.width, height: workspace.height },
        overflow: document.documentElement.scrollWidth - innerWidth,
      };
    });
    expect(
      Math.abs(dimensions.map.width - dimensions.workspace.width),
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(dimensions.map.height - dimensions.workspace.height),
    ).toBeLessThanOrEqual(1);
    expect(dimensions.overflow).toBeLessThanOrEqual(1);
    await reviewScreenshot(page, {
      path: info.outputPath(`map-workspace-${theme}.png`),
      animations: "disabled",
      scale: "css",
    });
    const discovered = territoryTileViews(before);
    const westernEdge = discovered.reduce((edge, view) =>
      hexCenter(view.tile).x < hexCenter(edge.tile).x ? view : edge,
    );
    await panToTile(page, westernEdge.tile);
    await expectPhysicalMap(network, before);
    expect(
      await network.locator("button[data-map-target]").count(),
    ).toBeLessThan(discovered.length);
  });

  test(`inspects city demand and the owned Lake in ${theme}`, async ({
    page,
  }, info) => {
    const network = await startMap(page, theme);
    const before = (await readSavedGame(page))!;
    const city = getTerritoryTile("champlain:city")!;
    const surface = await inspectTile(page, city);
    await expect(surface).toContainText("Opening customers");
    await expect(surface).toContainText("Current demand");
    await expectCityDemand(surface);
    await reviewScreenshot(page, {
      path: info.outputPath(`city-workspace-${theme}.png`),
      animations: "disabled",
      scale: "css",
    });
    const floatingInspector =
      (await surface.getAttribute("data-game-tool")) === "TILE";
    await surface.locator(".tileWorkspaceHeading h3").press("Escape");
    await expect(surface).toHaveCount(0);
    await expect(
      network.locator('[data-map-target][aria-pressed="true"]'),
    ).toHaveCount(0);
    const returnFocus = floatingInspector
      ? network.locator(`[data-map-target="${city.id}"]`)
      : network.getByRole("button", {
          name: "Rapid connection mode",
          exact: true,
        });
    await expect(returnFocus).toBeFocused();
    const lake = territoryTileViews(before).find(
      (view) => view.owned && view.tile.terrain === "lake" && !view.facility,
    )!.tile;
    await inspectTile(page, lake);
    await expect(
      network.locator(`[data-map-target="${lake.id}"]`),
    ).toHaveAccessibleDescription(/Lake · No compatible technology/);
    await expect(surface).toHaveAccessibleName("Lake");
    await expect(surface).not.toContainText(
      /Hydropower site\. Plant construction|Build a generator or storage on this tile|general construction|300MW max/,
    );
    expect(
      (await readSavedGame(page))!.territoryNetwork!.tilePurchases,
    ).toEqual(before.territoryNetwork!.tilePurchases);
  });

  test(`pauses and resumes an operating plant from the map in ${theme}`, async ({
    page,
  }) => {
    await startMap(page, theme);
    const before = (await readSavedGame(page))!;
    const occupied = territoryTileViews(before).find(
      (view) =>
        view.owned &&
        view.operatingFacility &&
        view.operatingFacility.yearsToBuildLeft === 0,
    )!;
    const surface = await inspectTile(page, occupied.tile);
    await expect(
      surface.getByRole("button", { name: /^(Pause|Resume) / }),
    ).toBeEnabled();
    await expect(surface.getByRole("button", { name: /^Sell / })).toHaveCount(
      0,
    );
    await openFacilityInspectorDetails(surface);
    await expect(surface.locator(".facilityDetails")).toBeVisible();
    await expect(surface.getByRole("button", { name: /^Sell / })).toBeEnabled();
    await expect(
      surface.getByRole("button", { name: "Inspect plant", exact: true }),
    ).toHaveCount(0);
    await surface.getByRole("button", { name: /^Pause / }).click();
    expect(
      (await readSavedGame(page))!.facilities.find(
        (facility) => facility.id === occupied.operatingFacility!.id,
      )!.paused,
    ).toBe(true);
    await surface.getByRole("button", { name: /^Resume / }).click();
    expect(
      (await readSavedGame(page))!.facilities.find(
        (facility) => facility.id === occupied.operatingFacility!.id,
      )!.paused,
    ).toBe(false);
    expect(
      (await readSavedGame(page))!.territoryNetwork!.tilePurchases,
    ).toEqual(before.territoryNetwork!.tilePurchases);
  });

  test(`acquires a neighboring utility directly in ${theme}`, async ({
    page,
  }, info) => {
    const network = await startMap(page, theme);
    const initial = (await readSavedGame(page))!;
    loadSimData(initial.location);
    const purchasePrice = acquisitionQuote(
      initial,
      "ridge-electric",
    )!.equityPrice;
    const ridge = getTerritoryTile("ridge-electric:city")!;
    const surface = await inspectTile(page, ridge);
    await expect(surface).toContainText("Peak demand");
    await expectCityDemand(surface, false);
    await expect(surface.getByText("Customers", { exact: true })).toBeVisible();
    const acquire = surface.getByRole("button", {
      name: `Acquire (${formatPurchasePrice(purchasePrice)})`,
      exact: true,
    });
    const demand = surface.getByRole("region", { name: "City demand by use" });
    const [actionBounds, demandBounds] = await Promise.all([
      acquire.boundingBox(),
      demand.boundingBox(),
    ]);
    expect(actionBounds!.y + actionBounds!.height).toBeLessThanOrEqual(
      demandBounds!.y,
    );
    const body = surface.locator(".tileWorkspaceBody");
    await expect(acquire).toBeInViewport({ ratio: 1 });
    const viewport = page.viewportSize()!;
    if (viewport.width <= 740) {
      // The compact inspector scrolls to leave the centered tile exposed.
      const chart = demand.getByRole("img", {
        name: /^Chart of predicted electricity demand by customer or use type/,
      });
      await chart.scrollIntoViewIfNeeded();
      await expect(chart).toBeInViewport({ ratio: 0.5 });
      await acquire.scrollIntoViewIfNeeded();
      await expect(acquire).toBeInViewport({ ratio: 1 });
    } else {
      expect(
        await body.evaluate((node) => node.scrollHeight - node.clientHeight),
      ).toBeLessThanOrEqual(1);
    }
    await reviewScreenshot(surface, {
      path: info.outputPath(`city-inspector-${theme}.png`),
      animations: "disabled",
      scale: "css",
    });
    await page.setViewportSize({ ...viewport, height: 360 });
    await expect
      .poll(() =>
        body.evaluate((node) => node.scrollHeight - node.clientHeight),
      )
      .toBeGreaterThan(0);
    // Center the action in the shortened scrollport so fractional scroll offsets
    // do not leave its last pixel under the panel's clipping edge.
    await acquire.evaluate((button) =>
      button.scrollIntoView({ block: "center" }),
    );
    await expect(acquire).toBeInViewport({ ratio: 1 });
    await page.setViewportSize(viewport);
    await acquire.click();
    const review = page.getByRole("dialog", {
      name: "Acquire Ridge Electric?",
      exact: true,
    });
    await expectDialogToFit(review);
    const facts = review.getByRole("region", { name: "Expected impact" });
    await expect(facts).toHaveCSS("padding-top", "0px");
    await expect(facts).toHaveCSS("border-bottom-width", "0px");
    await expect(
      facts.locator(".decisionImpactFact").filter({ hasText: "Supply margin" }),
    ).toHaveCSS("padding-bottom", "8px");
    await expect(
      review.locator(".acquisitionDisclosure").filter({
        hasText: "Plants & trade",
      }),
    ).toHaveCSS("border-top-width", "1px");
    await expect(
      review.getByRole("region", { name: "Operating plants" }),
    ).toBeVisible();
    await expect(
      review.getByRole("region", { name: "Supply trades" }),
    ).toBeVisible();
    await expect(review).toContainText("Inherited debt");
    await review.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(review).toHaveCount(0);
    await acquire.click();
    await reviewScreenshot(review, {
      path: info.outputPath(`acquisition-${theme}.png`),
      animations: "disabled",
      scale: "css",
    });
    await review
      .getByRole("button", { name: "Take loan", exact: true })
      .click();
    await expect(review).toHaveCount(0);
    const header = page.locator("#appbar");
    if (!info.project.use.hasTouch) {
      const award = page.getByRole("button", {
        name: "Dismiss Power Play achievement notification",
        exact: true,
      });
      await expect(award).toBeVisible();
      await expect
        .poll(async () => {
          const [toast, bar] = await Promise.all([
            award.boundingBox(),
            header.boundingBox(),
          ]);
          return Math.round(toast!.y - bar!.y - bar!.height);
        })
        .toBe(8);
      const toast = (await award.boundingBox())!;
      expect(toast.x + toast.width / 2).toBeCloseTo(
        page.viewportSize()!.width / 2,
        0,
      );
      await reviewScreenshot(page, {
        path: info.outputPath(`map-achievement-${theme}.png`),
      });
      await award.click();
      await expect(award).toBeHidden();
    }
    await expect(
      surface.getByRole("button", { name: /^Acquire \(/ }),
    ).toHaveCount(0);
    await expect(
      surface.getByRole("region", { name: "City demand by use", exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/^Acquired utilities/)).toHaveCount(0);
    const saved = (await readSavedGame(page))!;
    expect(
      saved.utilityExpansion!.acquisitions.map((receipt) => receipt.targetId),
    ).toContain("ridge-electric");
    expect(
      saved.facilities.some(
        (facility) => facility.territoryId === "ridge-electric",
      ),
    ).toBe(true);
    expect(
      saved
        .utilityExpansion!.loans.filter(
          (loan) => loan.targetId === "ridge-electric",
        )
        .map((loan) => loan.kind)
        .sort(),
    ).toEqual(["assumed", "purchase"]);
    expect(saved.transmission!.lines).toEqual([]);
    await expectPhysicalMap(network, saved);
    const windTile = territoryTileViews(saved).find(
      (view) =>
        view.tile.territoryId === "ridge-electric" &&
        view.tile.siteKind === "wind" &&
        !view.facility,
    )!.tile;
    const rail = buildRail(page);
    const desktop = await rail.isVisible();
    if (desktop) {
      await selectTerritoryMapTile(page, windTile);
      await expectDialogToFit(surface);
    } else {
      await inspectTile(page, windTile);
    }
    const build = await openLockedBuild(page);
    const windChoice = build.getByRole("button", {
      name: desktop ? "Choose sites for Wind" : "Review purchase of Wind",
      exact: true,
    });
    await expect(windChoice).toBeEnabled();
    await expect(
      page.getByRole("tab", { name: "Interties", exact: true }),
    ).toHaveCount(0);
    await closeTileSurface(desktop ? surface : build);
    await reviewScreenshot(network, {
      path: info.outputPath(`map-after-acquisition-${theme}.png`),
      animations: "disabled",
      scale: "css",
    });
    const events = page.locator(".eventLog");
    await openPane(
      events,
      desktop
        ? header.getByRole("button", { name: "Unread events", exact: true })
        : page.getByRole("button", { name: "Events", exact: true }),
    );
    await expect(
      events.getByText(/^Acquired Ridge Electric: .+ customers$/),
    ).toBeVisible();
  });

  test(`tile builder keeps project decisions together in ${theme} @minimum-phone`, async ({
    page,
  }, info) => {
    const network = await startMap(page, theme);
    const game = (await readSavedGame(page))!;
    loadSimData(game.location);
    const wind = GENERATORS(game, 20e6, [], []).find(
      (item) => item.name === "Wind",
    )!;
    const tile = availableTerritoryTiles(game, wind, "champlain")[0];
    const surface = await inspectTile(page, tile);
    const build = await openLockedBuild(page);
    const desktop = await buildRail(page).isVisible();
    if (desktop) {
      const rail = buildRail(page);
      const choice = rail.getByRole("button", {
        name: "Choose sites for Wind",
        exact: true,
      });
      await choice.hover();
      const preview = rail.getByRole("region", {
        name: "Wind technology preview",
        exact: true,
      });
      await expect(preview).toBeVisible();
      const card = preview.locator('[data-build-option="Wind"]');
      await expect(card.locator(".MuiCardHeader-root")).toBeInViewport({
        ratio: 1,
      });
      await expect(
        card.getByRole("row", { name: /^Build cost/ }),
      ).toBeInViewport({ ratio: 1 });
      await expect(
        preview.getByRole("button", { name: "Choose sites", exact: true }),
      ).toHaveCount(0);
    } else {
      await expect(surface).toBeHidden();
      const list = build.getByRole("list", {
        name: "Generator options",
        exact: true,
      });
      const windCard = list.locator('[data-build-option="Wind"]');
      const capacity = build.locator(".constructionControls");
      await expect(capacity).toBeInViewport({ ratio: 1 });
      const capacityBox = await capacity.boundingBox();
      await list.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      await expect
        .poll(() => list.evaluate((element) => element.scrollTop))
        .toBeGreaterThan(100);
      expect(await capacity.boundingBox()).toEqual(capacityBox);
      await expect(build.locator(".constructionCapacitySlider")).toBeInViewport(
        { ratio: 1 },
      );
      await windCard.evaluate((element) => {
        const list = element.parentElement!;
        list.scrollTop +=
          element.getBoundingClientRect().top -
          list.getBoundingClientRect().top;
      });
      await expect(windCard.locator(".MuiCardHeader-root")).toBeInViewport({
        ratio: 1,
      });
      await expect(
        windCard
          .locator(".buildOptionMetric")
          .filter({ hasText: "Build cost" }),
      ).toBeInViewport({ ratio: 1 });
    }
    expect(currentTick((await readSavedGame(page))!)!.cash).toBe(
      currentTick(game)!.cash,
    );
    const project = await reviewTileBuild(page, "Wind");
    await expect(project).toHaveAccessibleName(/^Wind · /);
    const selected = network.locator(`[data-map-target="${tile.id}"]`);
    await expect(selected).toHaveAttribute("aria-pressed", "true");
    for (const label of [
      "Build cost",
      "Due now",
      "Estimated online",
      "Expected output",
    ]) {
      await expect(project.getByText(label, { exact: true })).toBeVisible();
    }
    for (const name of ["Close project", "Cash", "Loan", "Cancel"]) {
      await expect(
        project.getByRole("button", { name, exact: true }),
      ).toBeInViewport({ ratio: 1 });
    }
    await expect(
      page.getByRole("button", { name: "pause", exact: true }),
    ).toBeInViewport({ ratio: 1 });
    const geometry = await project.evaluate((element) => {
      const surface = element.getBoundingClientRect();
      const workspace = element
        .closest(".territoryNetwork")!
        .getBoundingClientRect();
      const dock = document
        .querySelector("#navfooter")!
        .getBoundingClientRect();
      return {
        top: surface.top,
        bottom: surface.bottom,
        mapTop: workspace.top,
        dockTop: dock.top,
        overflow: document.documentElement.scrollHeight - innerHeight,
      };
    });
    expect(geometry.top).toBeGreaterThanOrEqual(geometry.mapTop + 16);
    expect(geometry.bottom).toBeLessThanOrEqual(geometry.dockTop);
    expect(geometry.overflow).toBeLessThanOrEqual(1);
    await info.attach("tile-builder-geometry", {
      body: JSON.stringify(geometry),
      contentType: "application/json",
    });
    await expectDialogToFit(project);
    await reviewScreenshot(page, {
      path: info.outputPath(`tile-project-decision-${theme}.png`),
      animations: "disabled",
      scale: "css",
    });
    await project
      .getByRole("button", { name: "Cancel", exact: true })
      .press("Escape");
    await expect(project).toHaveCount(0);
    expect(currentTick((await readSavedGame(page))!)!.cash).toBe(
      currentTick(game)!.cash,
    );
    await expect(surface).toBeVisible();
    await expect(surface).toHaveAccessibleName(TERRAIN_LABELS[tile.terrain]);
    await expect(selected).toHaveAttribute("aria-pressed", "true");
    await expect(
      surface.getByRole("heading", {
        name: TERRAIN_LABELS[tile.terrain],
        exact: true,
      }),
    ).toBeFocused();
  });

  test(`cash buys one tile and its locked generator survives resume in ${theme} @phone`, async ({
    page,
  }, info) => {
    const network = await startMap(page, theme);
    const before = (await readSavedGame(page))!;
    const view = territoryTileViews(before).find(
      (view) => view.tile.id === "green-uplands:site-1",
    );
    expect(view).toBeDefined();
    expect(view).toMatchObject({
      owned: false,
      facility: undefined,
      tile: { terrain: "forest" },
    });
    const tile = view!.tile;
    expect(isAdjacentToOwnedTerritoryTile(before, tile)).toBe(true);
    const neighbor = TERRITORY_TILES.find(
      (other) => other.territoryId === tile.territoryId && other.id !== tile.id,
    )!;
    const quote = tilePurchaseQuote(before, tile.id)!;
    expect(quote).toBeDefined();
    const surface = await inspectTile(page, tile);
    const wind = getTerrainModifiers(before, "Wind", tile.id);
    const modifiers = surface.getByRole("region", {
      name: "Terrain modifiers",
    });
    const percentage = (factor: number) =>
      `${factor >= 1 ? "+" : "−"}${Math.round(Math.abs(factor - 1) * 100)}%`;
    for (const [label, factor] of [
      ["wind speed", wind.onshoreWindSpeed],
      ["build cost", wind.buildCost],
    ] as const) {
      expect(factor).not.toBe(1);
      await expect(
        modifiers.getByRole("listitem").filter({ hasText: label }),
      ).toHaveText(`${percentage(factor)} ${label}`);
    }
    await reviewScreenshot(surface, {
      path: info.outputPath(`unowned-terrain-${theme}.png`),
      animations: "disabled",
      scale: "css",
    });
    await expect(surface).not.toContainText("Cash after connection");
    const connect = surface.getByRole("button", {
      name: `Connect (${formatPurchasePrice(quote.price)})`,
      exact: true,
    });
    await expect(connect).toBeEnabled();
    await expect(connect).toHaveClass(/MuiButton-contained/);
    await connect.click();
    await expect(
      surface.getByRole("button", { name: "Build here", exact: true }),
    ).toBeDisabled();
    await expect(surface).toContainText(
      /Constructing transmission lines · \d+ months? left/,
    );
    await expect(surface.locator(".tileWorkspaceHeading h3")).toBeFocused();
    await reviewScreenshot(surface, {
      path: info.outputPath(`transmission-construction-${theme}.png`),
      animations: "disabled",
      scale: "css",
    });
    const owned = (await readSavedGame(page))!;
    expect(currentTick(owned)!.cash).toBeCloseTo(
      currentTick(before)!.cash - quote.price,
      1,
    );
    expect(currentTick(owned)!.customers).toBe(currentTick(before)!.customers);
    expect(owned.facilities).toHaveLength(before.facilities.length);
    expect(owned.territoryNetwork!.tilePurchases).toEqual([
      { ...quote.purchases[0], minute: owned.date.minute },
    ]);
    expect(ownsTerritoryTile(owned, tile.id)).toBe(true);
    expect(ownsTerritoryTile(owned, neighbor.id)).toBe(false);
    await reviewScreenshot(page, {
      path: info.outputPath(`tile-build-workspace-${theme}.png`),
      animations: "disabled",
      scale: "css",
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await openMap(page);
    await inspectTile(page, tile);
    await waitForTileConnection(page, tile.id);
    const commissioned = (await readSavedGame(page))!;
    await openLockedBuild(page);
    const review = await reviewTileBuild(page, "Wind");
    await expectDialogToFit(review);
    await confirmTileBuild(page, review, tile);
    const built = (await readSavedGame(page))!;
    const plant = built.facilities.find(
      (facility) => facility.tileId === tile.id,
    )!;
    expect(plant).toEqual(
      expect.objectContaining({
        fuel: "Wind",
        territoryId: tile.territoryId,
        tileId: tile.id,
        peakW: 20e6,
      }),
    );
    loadSimData(commissioned.location);
    const buildQuote = getBuildFacilityQuote(
      commissioned,
      plant,
      tile.territoryId,
      tile.id,
    )!;
    expect(currentTick(built)!.cash).toBeCloseTo(
      currentTick(commissioned)!.cash - buildQuote.buildCost,
      1,
    );
    await expect(surface.locator(".tileWorkspaceHeading h3")).toBeFocused();
    await expect(
      surface.getByText("Expected online", { exact: true }),
    ).toBeVisible();
    await expect(
      surface.getByRole("button", { name: /^Cancel construction of / }),
    ).toBeEnabled();
    await expect(
      surface.getByRole("tab", { name: "Generators", exact: true }),
    ).toHaveCount(0);
    const scene = await expectPhysicalMap(network, built);
    expect(
      scene.find(({ id }) => id === `grid-junction:${tile.id}`),
    ).toMatchObject({
      modelKey: "structure:construction-grid-junction",
    });
    await inspectTile(page, neighbor);
    await expect(
      surface.getByRole("button", { name: /^Connect / }),
    ).toBeEnabled();
  });

  test(`owned empty tile builds storage at its exact price and location in ${theme}`, async ({
    page,
  }) => {
    await startMap(page, theme);
    await editSavedGame(page, ({ game }) => {
      const minute = 60 * MINUTES_PER_MONTH;
      const offset = minute - game.date.minute;
      game.date = getDateFromMinute(minute, game.startingYear);
      game.objectiveProgress = undefined;
      for (const tick of game.timeline) tick.minute += offset;
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const before = (await readSavedGame(page))!;
    const view = territoryTileViews(before).find(
      (view) => view.tile.id === "champlain:site-13",
    );
    expect(view).toBeDefined();
    expect(view).toMatchObject({
      owned: true,
      facility: undefined,
      tile: { siteKind: "open-land", terrain: "plains" },
    });
    const tile = view!.tile;
    await openMap(page);
    const surface = await inspectTile(page, tile);
    const build = await openLockedBuild(page);
    if (await buildRail(page).isVisible()) {
      await setMapProjectCapacity(buildRail(page), true, "4");
    } else {
      await build.getByRole("tab", { name: "Storage", exact: true }).click();
      await openLockedBuild(page);
      await build
        .getByRole("slider", { name: "Storage capacity" })
        .press("Home");
    }
    const capacityWh = 5e6;
    const review = await reviewTileBuild(page, "Battery");
    await expectDialogToFit(review);
    await confirmTileBuild(page, review, tile);
    const built = (await readSavedGame(page))!;
    const storage = built.facilities.find(
      (facility) => facility.tileId === tile.id,
    )!;
    expect(storage).toEqual(
      expect.objectContaining({
        name: "Battery",
        territoryId: tile.territoryId,
        tileId: tile.id,
        peakWh: capacityWh,
      }),
    );
    loadSimData(before.location);
    const quote = getBuildFacilityQuote(
      before,
      { name: "Battery", peakWh: capacityWh },
      tile.territoryId,
      tile.id,
    )!;
    expect(quote).toBeDefined();
    const available = availableTerritoryTiles(before, quote, tile.territoryId);
    expect(available.map((option) => option.id)).toContain(tile.id);
    expect(available[0]?.id).not.toBe(tile.id);
    expect(currentTick(built)!.cash).toBeCloseTo(
      currentTick(before)!.cash - quote.buildCost,
      1,
    );
    await expect(
      surface.getByText("Expected online", { exact: true }),
    ).toBeVisible();
    await expect(
      surface.getByRole("button", { name: /^Cancel construction of / }),
    ).toBeEnabled();
    await page.goto("/");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await openMap(page);
    const resumed = await inspectTile(page, tile);
    await expect(
      resumed.getByRole("heading", { name: "Battery", exact: true }),
    ).toBeVisible();
    await openFacilityInspectorDetails(resumed);
    await expect(
      resumed.getByRole("region", { name: "Construction", exact: true }),
    ).toContainText(formatWattHours(capacityWh));
    expect(
      (await readSavedGame(page))!.facilities.find(
        (facility) => facility.id === storage.id,
      ),
    ).toEqual(storage);
  });

  test(`rapid buying keeps the camera and mode while navigation cannot spend in ${theme} @phone`, async ({
    page,
  }, info) => {
    const network = await startMap(page, theme);
    const before = (await readSavedGame(page))!;
    const views = territoryTileViews(before);
    const frontier = views.find(
      (view) =>
        view.visibilityDistance === 1 &&
        tilePurchaseQuote(before, view.tile.id)?.benefit === "general",
    )!.tile;
    await panToTile(page, frontier);
    const toggle = network.getByRole("button", {
      name: "Rapid connection mode",
      exact: true,
    });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    const target = network.locator(`[data-map-target="${frontier.id}"]`);
    await expect(target).toHaveAccessibleName(/Connect .*\$.*General site/);
    const viewport = network.locator(".territoryMapViewport");
    const beforeDrag = await readTerritoryMapCamera(viewport);
    const columns = views.map(({ tile }) => hexCenter(tile).x);
    const boardCenterX = (Math.min(...columns) + Math.max(...columns)) / 2;
    const dragX = beforeDrag.x > boardCenterX ? 60 : -60;
    const box = (await target.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
      const session = await page.context().newCDPSession(page);
      await session.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x, y }],
      });
      for (let step = 1; step <= 6; step++)
        await session.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: x + (step * dragX) / 6, y }],
        });
      await session.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await session.detach();
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dragX, y, { steps: 6 });
      await page.mouse.up();
    }
    await expect
      .poll(async () => {
        const camera = await readTerritoryMapCamera(viewport);
        return (camera.x - beforeDrag.x) * camera.scale * Math.sign(-dragX);
      })
      .toBeGreaterThan(24);
    expect(
      (await readSavedGame(page))!.territoryNetwork!.tilePurchases,
    ).toEqual(before.territoryNetwork!.tilePurchases);
    await target.focus();
    await target.press("ArrowRight");
    const focused = network.locator("[data-map-target]:focus");
    await expect(focused).toHaveCount(1);
    expect(await focused.getAttribute("data-map-target")).not.toBe(frontier.id);
    await expect(tileSurface(page)).toHaveCount(0);
    expect(
      (await readSavedGame(page))!.territoryNetwork!.tilePurchases,
    ).toEqual(before.territoryNetwork!.tilePurchases);
    await panToTile(page, frontier);
    const camera = await readTerritoryMapCamera(viewport);
    const quote = tilePurchaseQuote(before, frontier.id)!;
    await expect(target).toContainText(formatMoneyConcise(quote.price));
    await reviewScreenshot(viewport, {
      path: info.outputPath(`rapid-buy-${theme}.png`),
      animations: "disabled",
      scale: "css",
    });
    await target.click();
    await expect(target).toHaveAttribute("data-owned", "true");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(tileSurface(page)).toHaveCount(0);
    expect(await readTerritoryMapCamera(viewport)).toEqual(camera);
    const bought = (await readSavedGame(page))!;
    expect(currentTick(bought)!.cash).toBeCloseTo(
      currentTick(before)!.cash - quote.price,
      1,
    );
    expect(bought.territoryNetwork!.tilePurchases).toHaveLength(1);
    const connectedViews = territoryTileViews(bought);
    expect(connectedViews.map(({ tile }) => tile.id)).toEqual(
      views.map(({ tile }) => tile.id),
    );
    expect(
      connectedViews.find(({ tile }) => tile.id === frontier.id)
        ?.visibilityDistance,
    ).toBe(0);
    const canvas = network.locator("canvas.territory3DCanvas");
    await expect(canvas).toHaveAttribute("data-renderer", "ready");
    await expect
      .poll(() =>
        canvas.evaluate(
          (element: MapCanvas, id) =>
            element.map3DDiagnostics!(true).scene?.find(
              (instance) => instance.id === `terrain:${id}`,
            )?.fog,
          frontier.id,
        ),
      )
      .toBe(0);
    await expect(
      network.getByRole("status", { name: "Connection result" }),
    ).toContainText("Connection construction started");
    await expect(
      network.getByRole("status", { name: "Connection result" }),
    ).toContainText(
      `${formatMoneyConcise(currentTick(bought)!.cash)} cash remaining`,
    );
    await expect(
      page.locator("#appbar:visible .gameBalance > .gameStatusValue"),
    ).toHaveText(formatMoneyStable(currentTick(bought)!.cash));
    const next = territoryTileViews(bought).find(
      (view) => tilePurchaseQuote(bought, view.tile.id)?.benefit === "general",
    )!.tile;
    await panToTile(page, next);
    const nextTarget = network.locator(`[data-map-target="${next.id}"]`);
    await nextTarget.press("Enter");
    await expect(nextTarget).toHaveAttribute("data-owned", "true");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(
      (await readSavedGame(page))!.territoryNetwork!.tilePurchases,
    ).toHaveLength(2);
    await nextTarget.press("Escape");
    await expect(
      network.getByRole("button", {
        name: "Rapid connection mode",
        exact: true,
      }),
    ).toHaveAttribute("aria-pressed", "false");
  });

  test(`unaffordable buying remains inspectable without spending in ${theme}`, async ({
    page,
  }) => {
    await startMap(page, theme);
    const currentRate = 0.01;
    await editSavedGame(page, ({ game }) => {
      // The bankruptcy decision is only shown when the running utility is insolvent.
      game.dollarsPerkWh = currentRate;
      game.rateFollowsInflation = false;
      for (const tick of game.timeline) tick.cash = 1;
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const warning = page
      .locator(".gameNotification")
      .getByRole("alert")
      .filter({ hasText: "Bankruptcy imminent" });
    await warning
      .getByRole("button", { name: "Dismiss notification", exact: true })
      .click();
    await expect(warning).toBeHidden();
    await expect(
      page
        .locator("#appbar:visible")
        .getByRole("button", { name: "pause", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    const network = await openMap(page);
    const before = (await readSavedGame(page))!;
    const tile = territoryTileViews(before).find(
      (view) => tilePurchaseQuote(before, view.tile.id)?.benefit === "general",
    )!.tile;
    await panToTile(page, tile);
    await network
      .getByRole("button", { name: "Rapid connection mode", exact: true })
      .click();
    const target = network.locator(`[data-map-target="${tile.id}"]`);
    await expect(target).toHaveAccessibleName(
      /Inspect .*not enough available cash/,
    );
    await expect(target).not.toContainText(/General site|Not enough cash/);
    await target.click();
    const surface = tileSurface(page);
    await expect(
      surface.getByRole("button", { name: /^Connect / }),
    ).toBeDisabled();
    await expect(surface.getByRole("status")).toContainText("more cash needed");
    const after = (await readSavedGame(page))!;
    expect(currentTick(after)!.cash).toBe(1);
    expect(after.dollarsPerkWh).toBe(currentRate);
    await surface.locator(".tileWorkspaceHeading h3").press("Escape");
    await expect(surface).toHaveCount(0);
    await expect(target).toHaveAttribute("aria-pressed", "false");
    const buy = network.getByRole("button", {
      name: "Rapid connection mode",
      exact: true,
    });
    await expect(buy).toBeFocused();
    await expect(buy).toHaveAttribute("aria-pressed", "false");
  });

  test(`acquires Vergennes from its plant border in ${theme}`, async ({
    page,
  }, info) => {
    await startMap(page, theme);
    const city = getTerritoryTile("parcel-1:city")!;
    const plant = getTerritoryTile("parcel-0:site-1")!;
    await editSavedGame(page, ({ game }) => {
      for (const tileId of [
        "green-uplands:site-2",
        "green-uplands:site-5",
      ] as const) {
        const quote = tilePurchaseQuote(game, tileId)!;
        expect(purchaseTile(game, { tileId, quoteKey: quote.quoteKey })).toBe(
          true,
        );
      }
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const map = await openMap(page);
    await selectTerritoryMapTile(
      page,
      getTerritoryTile("green-uplands:site-5")!,
    );
    await waitForTileConnection(page, "green-uplands:site-5");
    await closeTileSurface(tileSurface(page));
    const before = (await readSavedGame(page))!;
    loadSimData(before.location);
    expect(isAdjacentToOwnedTerritoryTile(before, city)).toBe(false);
    const quote = acquisitionQuote(before, "parcel-1")!;
    expect(tilePurchaseQuote(before, city.id)).toBeUndefined();
    await map.getByRole("button", { name: "Rapid connection mode" }).click();
    await panToTile(page, plant);
    const plantTarget = map.locator(`[data-map-target="${plant.id}"]`);
    await expect(plantTarget).toHaveAttribute("data-purchasable", "false");
    await plantTarget.click();
    const surface = tileSurface(page);
    const acquire = surface.getByRole("button", {
      name: `Acquire (${formatPurchasePrice(quote.equityPrice)})`,
      exact: true,
    });
    await acquire.click();
    const review = page.getByRole("dialog", {
      name: `Acquire ${quote.name}?`,
      exact: true,
    });
    await expectDialogToFit(review);
    await expect(review).not.toContainText("Sites transferred");
    await expect(
      review.getByText("Operating plants", { exact: true }),
    ).toBeVisible();
    await expect(
      review
        .getByLabel("Operating plants")
        .getByText("Natural Gas Peaker", { exact: true }),
    ).toBeVisible();
    await expect(
      review.getByRole("button", { name: "Pay cash" }),
    ).toBeEnabled();
    await expect(
      review.getByRole("button", { name: "Take loan" }),
    ).toBeEnabled();
    await review.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(ownsTerritoryTile((await readSavedGame(page))!, plant.id)).toBe(
      false,
    );
    await plantTarget.press("Shift+F10");
    await page
      .getByRole("menu", { name: "Tile actions" })
      .getByRole("menuitem", {
        name: `Acquire (${formatPurchasePrice(quote.equityPrice)})`,
        exact: true,
      })
      .click();
    await expect(review).toBeVisible();
    expect(currentTick((await readSavedGame(page))!)!.cash).toBe(
      currentTick(before)!.cash,
    );
    await expect(
      review.getByRole("region", { name: "Operating plants" }),
    ).toBeVisible();
    await reviewScreenshot(review, {
      path: info.outputPath(`municipal-acquisition-${theme}.png`),
      animations: "disabled",
      scale: "css",
    });
    await review
      .getByRole("button", {
        name: "Take loan",
        exact: true,
      })
      .click();
    await expect(review).toHaveCount(0);
    const saved = (await readSavedGame(page))!;
    expect(ownsTerritoryTile(saved, plant.id)).toBe(true);
    expect(ownsTerritoryTile(saved, city.id)).toBe(true);
    expect(
      currentTick(saved)!.customers - currentTick(before)!.customers,
    ).toBeCloseTo(quote.customers, 8);
    expect(currentTick(saved)!.cash).toBeCloseTo(
      currentTick(before)!.cash - quote.financedCashDue,
      1,
    );
    expect(
      saved.utilityExpansion!.loans.filter(
        ({ targetId }) => targetId === quote.targetId,
      ),
    ).toHaveLength(1);
    expect(saved.facilities).toHaveLength(before.facilities.length + 1);
    expect(
      saved.facilities.find(({ tileId }) => tileId === plant.id),
    ).toMatchObject({
      name: "Natural Gas Peaker",
      peakW: 55e6,
      yearsToBuildLeft: 0,
    });
    await closeTileSurface(surface);
    await selectTerritoryMapTile(page, city);
    const cityPanel = tileSurface(page);
    await expect(cityPanel).toHaveAccessibleName("Vergennes");
    await expect(cityPanel).toContainText("Customers transferred");
    await expectCityDemand(cityPanel);
  });

  for (const resource of [
    { id: "parcel-7", name: "Hydro", fuel: "Hydro" },
    { id: "parcel-3", name: "Geothermal", fuel: "Geothermal" },
  ] as const) {
    test(`${resource.name} tile unlocks a working locked plant purchase in ${theme}`, async ({
      page,
    }) => {
      await startMap(page, theme);
      const tile = TERRITORY_TILES.find(
        (tile) => tile.territoryId === resource.id,
      )!;
      if (!tilePurchaseQuote((await readSavedGame(page))!, tile.id)) {
        await editSavedGame(page, ({ game }) => {
          // Fund the paid approach so this test reaches the resource project.
          currentTick(game)!.cash = 300e6;
          connectFrontierToSite(game, tile);
        });
        await page.goto("/");
        await page
          .getByRole("button", { name: "Continue", exact: true })
          .click();
        await openMap(page);
      }
      const surface = await inspectTile(page, tile);
      await surface.getByRole("button", { name: /^Connect / }).click();
      await waitForTileConnection(page, tile.id);
      await openLockedBuild(page);
      const plant = await reviewTileBuild(page, resource.name);
      await expectDialogToFit(plant);
      await confirmTileBuild(page, plant, tile, true);
      expect((await readSavedGame(page))!.facilities).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            fuel: resource.fuel,
            territoryId: resource.id,
            tileId: tile.id,
          }),
        ]),
      );
    });
  }
}

test("normal valley play saves across the first year and resumes from IndexedDB", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Math.random = () => 0.25;
  });
  await startMap(page, "light");
  // The reducer can queue notifications during settlement, even in a fixture.
  await import("../src/Store");
  // Build the months of history with the real reducer, then let the browser settle
  // and persist the rollover itself. The save test does not depend on host frame rate.
  await editSavedGame(page, ({ game }) => {
    loadSimData(game.location);
    const boundary = 12 * MINUTES_PER_MONTH - TICK_MINUTES * 15;
    for (
      let minute = game.date.minute;
      minute < boundary;
      minute += TICK_MINUTES
    )
      tickState(game);
    expect(game.date.minute).toBe(boundary);
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "fast speed", exact: true }).click();
  await expect
    .poll(async () => (await readSavedGame(page))?.monthlyHistory.length ?? 0)
    .toBeGreaterThanOrEqual(12);
  await page.getByRole("button", { name: "pause", exact: true }).click();
  const before = (await readSavedGame(page))!;
  expect(before.date.year).toBe(before.startingYear + 1);
  const state = page.locator("#appbar:visible [data-save-state]").first();
  await expect(state).toHaveAttribute("data-save-state", "saved");
  expect(before.monthlyHistory.length).toBeGreaterThanOrEqual(12);
  expect((await readSaveRecords(page))[0].metadata.status).toBe("inProgress");
  await page.goto("/");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const after = (await readSavedGame(page))!;
  expect(after.date.minute).toBeGreaterThanOrEqual(before.date.minute);
  expect(after.monthlyHistory).toEqual(before.monthlyHistory);
  expect(after.transmission?.lines).toEqual(before.transmission?.lines);
  await expect(state).toHaveAttribute("data-save-state", "saved");
  await expect(page.getByText("Save failed", { exact: true })).toHaveCount(0);
});

test("keyboard focus reveals a zoomed-out tile beside the left bar", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop-chromium");
  await page.setViewportSize({ width: 1024, height: 800 });
  const network = await startMap(page, "light");
  const game = (await readSavedGame(page))!;
  const western = territoryTileViews(game).reduce((edge, view) =>
    hexCenter(view.tile).x < hexCenter(edge.tile).x ? view : edge,
  ).tile;
  const tile = network.locator(`[data-map-target="${western.id}"]`);
  const viewport = network.locator(".territoryMapViewport");
  const rail = buildRail(page);
  const bounds = (await viewport.boundingBox())!;
  const railBounds = (await rail.boundingBox())!;
  const railRight = railBounds.x + railBounds.width;

  await panToTile(page, western);
  await viewport.dispatchEvent("wheel", {
    deltaY: 1200,
    clientX: bounds.x + bounds.width / 2,
    clientY: bounds.y + bounds.height / 2,
  });
  await viewport.dispatchEvent("wheel", {
    deltaX: bounds.x + bounds.width / 2 - railRight + 24,
  });
  await expect
    .poll(async () => {
      const box = (await tile.boundingBox())!;
      return box.x + box.width / 2;
    })
    .toBeLessThan(railRight);

  await page.keyboard.press("Tab");
  await tile.focus();
  await expect(tile).toBeFocused();
  await expect
    .poll(async () => (await tile.boundingBox())!.x)
    .toBeGreaterThanOrEqual(railRight);
});

test("map tile hover and right-click expose the tile's own actions", async ({
  page,
}, info) => {
  const network = await startMap(page, "light");
  const tile = TERRITORY_TILES.find(({ id }) => id === "green-uplands:site-1")!;
  const game = (await readSavedGame(page))!;
  const quote = tilePurchaseQuote(game, tile.id)!;
  await panToTile(page, tile);
  const target = network.locator(`[data-map-target="${tile.id}"]`);

  await target.hover();
  const tooltip = network.getByRole("tooltip");
  await expect(tooltip).toHaveText("Forest");
  await expect(target).toHaveAccessibleDescription("Forest · Unconnected");
  await expect(target).not.toHaveAttribute("title", /.+/);

  await target.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Tile actions" });
  const connect = menu.getByRole("menuitem", {
    name: `Connect (${formatPurchasePrice(quote.price)})`,
    exact: true,
  });
  await expect(connect).toBeEnabled();
  await expect(
    menu.getByRole("menuitem", { name: "Inspect", exact: true }),
  ).toHaveCount(0);
  await expect(tooltip).toHaveCount(0);
  await expect(
    menu.getByRole("menuitem", { name: "Plan project here" }),
  ).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(connect).toBeFocused();
  await expect(menu).toBeInViewport({ ratio: 1 });
  await reviewScreenshot(page, {
    path: info.outputPath("tile-context-menu.png"),
    animations: "disabled",
    scale: "css",
  });
  await connect.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(target).toBeFocused();

  await target.press("Enter");
  const inspector = page.getByRole("dialog", {
    name: "Forest",
    exact: true,
  });
  await expect(
    inspector.getByRole("heading", { name: "Forest" }),
  ).toBeFocused();
  await closeTileSurface(inspector);
  await expect(inspector).toHaveCount(0);

  await target.press("Shift+F10");
  await connect.click();
  await expect(target).toHaveAttribute("data-owned", "true");
  await expect
    .poll(async () => ownsTerritoryTile((await readSavedGame(page))!, tile.id))
    .toBe(true);
});
