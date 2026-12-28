import { expect, test } from "./fixtures";
import type { Page } from "@playwright/test";
import type { GameType } from "../src/Types";
import {
  openMapProjectCatalogue,
  returnToTerritoryMap,
  selectTerritoryMapTile,
  setMapProjectCapacity,
} from "./layout";
import { generateNewTimeline } from "../src/engine/Forecast";
import { loadSimData } from "../src/testing/SimData";
import { currentTick } from "../src/helpers/GameSelectors";
import {
  regionalMapViews,
  regionalProjectSites,
} from "../src/helpers/RegionalMap";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../src/helpers/DateTime";
import { editSavedGame, readSavedGame, waitForSavedGame } from "./save-fixture";
import { reviewScreenshot } from "./review-screenshot";

const theme = "dark";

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

/** Burlington, the one city whose grid the company starts with. */
const homeCity = (game: GameType) =>
  regionalMapViews(game).find(({ owned, tile }) => owned && tile.city)!.tile;

/**
 * Vacant land Burlington has wired, clear of the city's name and logo, which take a pointer
 * aimed at the city's neighbors. Any general technology can be built here.
 */
function connectedSite(game: GameType) {
  const city = homeCity(game);
  const sites = regionalProjectSites(regionalMapViews(game), {
    name: "Wind",
    fuel: "Wind",
  });
  const site = sites.find((tile) => hexDistance(city, tile) > 1) ?? sites[0];
  expect(site, "connected, vacant land at the start").toBeDefined();
  return site;
}

async function startMap(page: Page, theme: "light" | "dark", pinned = true) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  if (pinned)
    await page.addInitScript(() =>
      localStorage.setItem("buildRailPinned", "true"),
    );
  await page.addInitScript((mode) => {
    localStorage.setItem("theme", mode);
    localStorage.setItem("audioEnabled", "false");
    // The board places Burlington's plants from the run's seed, which decides what its opening
    // wiring borders. Pin the seed so every run starts from the same board.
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

async function startMapWithStorage(page: Page, theme: "light" | "dark") {
  await startMap(page, theme);
  await editSavedGame(page, ({ game }) => {
    // Compare lithium and iron-air batteries after both enter the catalogue.
    const minute = (2031 - game.startingYear) * 12 * MINUTES_PER_MONTH;
    const { cash, customers } = currentTick(game)!;
    game.date = getDateFromMinute(minute, game.startingYear);
    game.objectiveProgress = undefined;
    // The original supply agreements have expired by 2031.
    loadSimData(game.location);
    game.timeline = generateNewTimeline(game, cash, customers);
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  return returnToTerritoryMap(page);
}

test("rail descriptions reserve two lines across technologies", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop-chromium", "Desktop build rail");
  await page.setViewportSize({ width: 940, height: 900 });
  const network = await startMapWithStorage(page, theme);
  const rail = network.getByRole("complementary", { name: "Build facilities" });
  const choices = rail.getByRole("button", { name: /^Choose sites for / });
  await expect(choices.first()).toBeVisible();
  const lengths: number[] = [];
  for (const choice of await choices.all()) {
    const name = (await choice.getAttribute("aria-label"))!.replace(
      "Choose sites for ",
      "",
    );
    await choice.focus();
    const description = rail
      .getByRole("region", { name: name + " technology preview", exact: true })
      .locator(".buildOptionDescription");
    await expect(description).toBeVisible();
    const { length, lines } = await description.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        length: element.textContent!.length,
        lines:
          (element.scrollHeight - parseFloat(style.paddingBottom)) /
          parseFloat(style.lineHeight),
      };
    });
    expect.soft(lines, name).toBeCloseTo(2, 1);
    lengths.push(length);
  }
  expect(Math.max(...lengths)).toBeLessThanOrEqual(Math.min(...lengths) * 1.1);
});

test("Build reveals the desktop rail and a keyboard pin survives a reload", async ({
  page,
}) => {
  test.skip(page.viewportSize()!.width < 900, "Desktop build rail");
  await startMap(page, "light", false);
  const build = page
    .getByRole("navigation", { name: "Game actions" })
    .getByRole("button", { name: "Build", exact: true });
  const rail = page.getByRole("complementary", { name: "Build facilities" });
  await expect(rail).toHaveCount(0);
  await build.click();
  const catalogue = page.getByRole("region", { name: "Build", exact: true });
  const pin = catalogue.getByRole("button", { name: "Pin Build" });
  const heading = catalogue.getByRole("heading", {
    name: "Build",
    exact: true,
  });
  await expect(
    catalogue.getByRole("tab", { name: "Generators" }),
  ).toBeVisible();
  const initial = (await catalogue.boundingBox())!;
  await heading.press("ArrowLeft");
  await heading.press("Shift+ArrowLeft");
  await expect
    .poll(async () => (await catalogue.boundingBox())!.width)
    .toBeLessThan(initial.width);
  const resized = (await catalogue.boundingBox())!;
  expect(resized.x).toBeLessThan(initial.x);
  await pin.press("Enter");
  await expect(pin).toHaveAttribute("aria-pressed", "true");
  const fleet = page
    .getByRole("navigation", { name: "Game actions" })
    .getByRole("button", { name: "Fleet", exact: true });
  await fleet.click();
  await expect(catalogue).toHaveAttribute("data-map-window-front", "false");
  await build.click();
  await expect(catalogue).toHaveAttribute("data-map-window-front", "true");
  await page.getByRole("button", { name: "Close Build", exact: true }).click();
  await page.getByRole("button", { name: "Close Fleet", exact: true }).click();
  await expect(rail).toBeVisible();
  await page.goto("/");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await build.click();
  await expect(pin).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(async () => (await catalogue.boundingBox())?.width)
    .toBe(resized.width);
  await pin.press("Enter");
  await catalogue.getByRole("button", { name: "Close Build" }).click();
  await expect(rail).toHaveCount(0);
  await expect(build).toBeFocused();
});

test("gameplay shortcuts leave the build surface quiet until keyboard navigation", async ({
  page,
}, info) => {
  const desktop = page.viewportSize()!.width >= 900;
  const map = await startMap(page, "dark");
  const site = connectedSite((await readSavedGame(page))!);
  const rail = map.getByRole("complementary", { name: "Build facilities" });
  const pause = page.getByRole("button", { name: "pause", exact: true });
  const anchor = desktop
    ? rail
    : map.getByRole("heading", { name: "Build", exact: true });

  const openBuild = async () => {
    if (desktop) {
      await pause.click();
      await selectTerritoryMapTile(page, site);
    } else {
      const build = page
        .getByRole("navigation", { name: "Game actions" })
        .getByRole("button", { name: "Build", exact: true });
      if (info.project.use.hasTouch) await build.tap();
      else await build.click();
    }
    await expect(anchor).toBeFocused();
  };
  await openBuild();

  await page.keyboard.press("2");
  await expect(pause).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Space");
  await expect(pause).toHaveAttribute("aria-pressed", "true");
  await expect(anchor).toBeFocused();
  await expect(anchor).toHaveCSS("outline-style", "none");
  await reviewScreenshot(desktop ? rail : page, {
    path: info.outputPath("gameplay-build-focus.png"),
    animations: "disabled",
    scale: "css",
  });

  await page.keyboard.press("Tab");
  const firstControl = desktop
    ? rail.getByRole("button", { name: /^Generators:/ })
    : map.getByRole("button", { name: "Close Build", exact: true });
  await expect(firstControl).toBeFocused();
  await expect(firstControl).toHaveCSS("outline-style", "solid");
  if (desktop) {
    const sizing = firstControl;
    await expect(
      rail.getByRole("slider", { name: "Generator capacity", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(sizing).not.toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(sizing).toBeFocused();
    await expect(sizing).toHaveCSS("outline-style", "solid");
  } else {
    await page.keyboard.press("Tab");
    await expect(firstControl).not.toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(firstControl).toBeFocused();
    await expect(firstControl).toHaveCSS("outline-style", "solid");
  }
  await reviewScreenshot(desktop ? rail : page, {
    path: info.outputPath("keyboard-build-focus.png"),
    animations: "disabled",
    scale: "css",
  });

  if (!desktop) {
    if (info.project.use.hasTouch) await firstControl.tap();
    else await firstControl.click();
    await expect(anchor).toHaveCount(0);
  }
  await openBuild();
  await page.keyboard.press("2");
  await expect(pause).toHaveAttribute("aria-pressed", "false");
  await expect(anchor).toBeFocused();
  await expect(anchor).toHaveCSS("outline-style", "none");
});

test("wheeling over Generators or Storage steps its size in both axes", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop-chromium", "Uses the desktop rail");
  const network = await startMap(page, "dark");
  const rail = network.getByRole("complementary", { name: "Build facilities" });
  const technologies = rail.getByRole("group", {
    name: "Construction technology list",
  });

  for (const [label, initial] of [
    ["Generators", 10],
    ["Storage", 18],
  ] as const) {
    const control = rail.getByRole("button", {
      name: new RegExp(`^${label}:`),
    });
    await control.hover();
    const slider = rail
      .getByRole("region", { name: `${label} sizing` })
      .getByRole("slider");
    await expect(slider).toHaveValue(String(initial));
    const scrollTop = await technologies.evaluate((list) => list.scrollTop);

    for (const [dx, dy, step] of [
      [0, -100, 1],
      [100, 0, 2],
      [0, 100, 1],
      [-100, 0, 0],
    ]) {
      await page.mouse.wheel(dx, dy);
      await expect(slider).toHaveValue(String(initial + step));
    }
    expect(await technologies.evaluate((list) => list.scrollTop)).toBe(
      scrollTop,
    );
    await expect(control).toHaveAttribute("aria-expanded", "true");
  }
  await page.mouse.wheel(0, -100);
  await expect(
    rail.getByRole("button", { name: "Storage: 200MWh" }),
  ).toBeVisible();
  await reviewScreenshot(page, {
    path: info.outputPath("map-build-sizing.png"),
  });
});

test("plain wheel scrolls a short build rail and Shift-wheel sizes its icons", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop-chromium", "Uses the desktop rail");
  await page.setViewportSize({
    width: page.viewportSize()!.width,
    height: 560,
  });
  const network = await startMapWithStorage(page, "dark");
  const rail = network.getByRole("complementary", { name: "Build facilities" });
  const technologies = rail.getByRole("group", {
    name: "Construction technology list",
  });
  const scrollTop = () => technologies.evaluate((list) => list.scrollTop);
  const power = rail.getByRole("button", { name: /^Generators:/ });
  const energy = rail.getByRole("button", { name: /^Storage:/ });

  for (const { name, control, initial, increased, scroll } of [
    {
      name: "Wind",
      control: power,
      initial: "Generators: 20MW",
      increased: "Generators: 30MW",
      scroll: 100,
    },
    {
      name: "Battery",
      control: energy,
      initial: "Storage: 100MWh",
      increased: "Storage: 200MWh",
      scroll: -100,
    },
  ]) {
    const icon = technologies.getByRole("button", {
      name: `Choose sites for ${name}`,
    });
    await icon.hover();
    const beforeScroll = await scrollTop();
    await page.mouse.wheel(0, scroll);
    await expect
      .poll(
        async () => ((await scrollTop()) - beforeScroll) * Math.sign(scroll),
      )
      .toBeGreaterThan(0);
    await expect(control).toHaveAccessibleName(initial);

    await icon.hover();
    const beforeSize = await scrollTop();
    await page.keyboard.down("Shift");
    try {
      await page.mouse.wheel(0, -100);
      await expect(control).toHaveAccessibleName(increased);
      await expect(
        rail.getByRole("region", { name: `${name} technology preview` }),
      ).toBeVisible();
      expect(await scrollTop()).toBe(beforeSize);
      await page.mouse.wheel(0, 100);
      await expect(control).toHaveAccessibleName(initial);
      expect(await scrollTop()).toBe(beforeSize);
    } finally {
      await page.keyboard.up("Shift");
    }
  }
});

test("Escape restores visible focus after pointer-opening Generators or Storage sizing", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop-chromium", "Uses the desktop rail");
  const network = await startMap(page, "dark");
  const rail = network.getByRole("complementary", { name: "Build facilities" });

  for (const label of ["Generators", "Storage"]) {
    const trigger = rail.getByRole("button", {
      name: new RegExp(`^${label}:`),
    });
    const sizing = rail.getByRole("region", { name: `${label} sizing` });
    await trigger.click();
    await page.mouse.move(0, 0);
    await expect(sizing.getByRole("slider")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(sizing).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveCSS("outline-style", "solid");

    await page.keyboard.press("Enter");
    await expect(sizing.getByRole("slider")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(sizing).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveCSS("outline-style", "solid");
  }
});

test("dragging a facility selects a compatible site and waits for confirmation", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop-chromium", "Uses the desktop rail");
  const network = await startMap(page, "dark");
  const before = (await readSavedGame(page))!;
  const wind = network.getByRole("button", {
    name: "Choose sites for Wind",
    exact: true,
  });
  const project = network.getByRole("dialog", { name: /^\S+W Wind$/ });
  const city = network.locator(
    `[data-map-target="${homeCity(before).id}"] .territoryTileHitArea`,
  );
  const site = network.locator(
    `[data-map-target="${connectedSite(before).id}"]`,
  );

  await expect(wind).toHaveAttribute("draggable", "true");
  await wind.dragTo(city);
  await expect(wind).toHaveAttribute("aria-pressed", "false");
  await expect(project).toHaveCount(0);

  await wind.dragTo(site.locator(".territoryTileHitArea"));
  await expect(wind).toHaveAttribute("aria-pressed", "true");
  await expect(site).toHaveAttribute("aria-pressed", "true");
  await expect(
    project.getByRole("button", { name: "Cash", exact: true }),
  ).toBeVisible();
  await expect(
    project.getByRole("button", { name: "Loan", exact: true }),
  ).toBeVisible();
  await expect(
    project.getByRole("button", { name: "Pin Build" }),
  ).toHaveAttribute("aria-pressed", "true");
  const edge = project.locator('.mapWindowResizeEdge[data-edge="w"]');
  const initial = (await project.boundingBox())!;
  await edge.hover();
  await page.mouse.down();
  await page.mouse.move(initial.x - 48, initial.y + initial.height / 2);
  await page.mouse.up();
  await expect
    .poll(async () => (await project.boundingBox())!.width)
    .toBeGreaterThan(initial.width);
  await reviewScreenshot(page, {
    path: info.outputPath("dragged-project-review.png"),
    scale: "css",
  });
  const after = (await readSavedGame(page))!;
  expect(after.facilities).toEqual(before.facilities);
  expect(connectionReceipts(after)).toEqual(connectionReceipts(before));
  expect(currentTick(after)!.cash).toBe(currentTick(before)!.cash);

  await project.getByRole("button", { name: "Cash", exact: true }).click();
  await expect(project).toHaveCount(0);
  await site.press("Enter");
  const inspector = page.locator(".tileWorkspaceInspector");
  const progress = inspector.getByRole("progressbar", {
    name: "Facility construction",
    exact: true,
  });
  await expect(progress).toBeVisible();
  await inspector
    .getByRole("button", { name: /^Cancel construction of/ })
    .click();
  await page
    .getByRole("dialog", { name: /^Cancel construction of/ })
    .getByRole("button", { name: "Cancel construction", exact: true })
    .click();
  // On the regional board the inspector belongs to the plant, so it closes with the plant and
  // the tile is offered as a site again.
  await expect(inspector).toHaveCount(0);
  await expect(site).not.toHaveAttribute("data-map-facility", /.+/);
  await expect(site).toHaveAttribute("data-build-site", "true");
  const cancelled = await waitForSavedGame(
    page,
    ({ facilities }) => facilities.length === before.facilities.length,
    "the cancelled plant leaves the saved fleet",
  );
  expect(cancelled.facilities).toEqual(before.facilities);
});

test.describe(() => {
  test("the empty phone Storage catalogue explains availability without sizing or sorting", async ({
    page,
  }) => {
    test.skip(
      page.viewportSize()!.width >= 900,
      "The phone catalogue uses tabs",
    );
    await startMap(page, theme);
    const catalogue = await openMapProjectCatalogue(page);
    await catalogue.getByRole("tab", { name: "Storage", exact: true }).click();
    const storage = catalogue.getByRole("tabpanel", { name: "Storage" });
    await expect(storage.getByRole("status")).toHaveText(
      "Try Generators while storage is unavailable in Burlington, VT (2005).",
    );
    await expect(storage.getByRole("slider")).toHaveCount(0);
    await expect(storage.getByLabel(/Sort facilities/)).toHaveCount(0);
  });

  test(`build catalogue preserves previews, sizing and responsive entry points · ${theme}`, async ({
    page,
  }, info) => {
    const network = await startMapWithStorage(page, theme);
    const before = (await readSavedGame(page))!;
    const rail = network.getByRole("complementary", {
      name: "Build facilities",
      exact: true,
    });
    const desktop = page.viewportSize()!.width >= 900;
    const surface = network.locator(".tileWorkspaceSurface");
    const tileSurfaces = page.locator(".tileWorkspaceSurface");
    await expect(tileSurfaces).toHaveCount(0);

    if (desktop) {
      // Pinned technologies remain discoverable before opening Build.
      await expect(rail).toBeVisible();
      await expect(rail).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      const mapViewport = network.locator(".territoryMapViewport");
      expect((await mapViewport.boundingBox())!.x).toBeLessThanOrEqual(
        (await rail.boundingBox())!.x,
      );
      const icons = rail.getByRole("button", { name: /^Choose sites for / });
      const firstIcon = icons.first();
      await expect(firstIcon).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      const buttonSurface = await firstIcon.evaluate((button) => {
        const hitArea = button.getBoundingClientRect();
        const image = button.querySelector("img")!.getBoundingClientRect();
        const background = getComputedStyle(button, "::before");
        return {
          color: background.backgroundColor,
          widthShare: parseFloat(background.width) / hitArea.width,
          heightShare: parseFloat(background.height) / hitArea.height,
          iconWidth: image.width,
          iconHeight: image.height,
        };
      });
      expect(buttonSurface.color).not.toBe("rgba(0, 0, 0, 0)");
      expect(buttonSurface.widthShare).toBeCloseTo(0.9);
      expect(buttonSurface.heightShare).toBeCloseTo(0.9);
      // A rail shorter than its catalogue shrinks its icons to 70% to fit more of it.
      const condensed =
        (await rail
          .getByRole("group", {
            name: "Construction technology list",
            exact: true,
          })
          .getAttribute("data-condensed")) === "true";
      const iconSize = condensed ? 26.6 : 38;
      // Chromium quantizes fractional CSS pixels to 1/64, so allow that rounding.
      expect(buttonSurface.iconWidth).toBeCloseTo(iconSize, 1);
      expect(buttonSurface.iconHeight).toBeCloseTo(iconSize, 1);
      const artwork = await icons.evaluateAll((buttons) =>
        buttons.map((button) => ({
          name: button
            .getAttribute("aria-label")!
            .replace("Choose sites for ", ""),
          source: button.querySelector("img")?.getAttribute("src"),
        })),
      );
      expect(artwork.length).toBeGreaterThan(5);
      for (const { name, source } of artwork)
        expect(source).toBe(`/images/${name.toLowerCase()}.svg`);
      const generatorSizing = rail.getByRole("button", {
        name: /^Generators:/,
      });
      const storageSizing = rail.getByRole("button", {
        name: /^Storage:/,
      });
      expect((await generatorSizing.boundingBox())!.y).toBeLessThan(
        (await storageSizing.boundingBox())!.y,
      );
      expect((await generatorSizing.boundingBox())!.y).toBeLessThan(
        (await firstIcon.boundingBox())!.y,
      );
      const energy = rail.getByRole("button", { name: /^Storage:/ });
      await energy.hover();
      const energySizing = rail.getByRole("region", { name: "Storage sizing" });
      await expect(energySizing).toBeVisible();
      const anchor = (await energy.boundingBox())!;
      const sliderBounds = (await energySizing.boundingBox())!;
      expect(sliderBounds.x).toBeGreaterThanOrEqual(anchor.x + anchor.width);
      expect(
        Math.abs(
          sliderBounds.y +
            sliderBounds.height / 2 -
            anchor.y -
            anchor.height / 2,
        ),
      ).toBeLessThanOrEqual(32);
      await energySizing.hover();
      await expect(energySizing.getByRole("slider")).toBeVisible();
      await page.mouse.move(0, 0);
      await expect(energySizing).toHaveCount(0);
      await energy.click();
      await page.mouse.move(0, 0);
      await expect(energySizing.getByRole("slider")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(energySizing).toHaveCount(0);
      const wind = rail.getByRole("button", {
        name: "Choose sites for Wind",
        exact: true,
      });
      await wind.hover();
      const preview = rail.getByRole("region", {
        name: "Wind technology preview",
        exact: true,
      });
      await expect(preview).toBeVisible();
      const previewBounds = (await preview.boundingBox())!;
      const dockBounds = (await page.locator(".gameActionDock").boundingBox())!;
      expect(previewBounds.y + previewBounds.height).toBeLessThanOrEqual(
        dockBounds.y - 8,
      );
      await expect(rail.locator(".desktopBuildPreview")).toHaveCount(1);
      const generator = preview.getByRole("table", {
        name: "generator properties",
      });
      await expect(generator.getByRole("rowheader")).toHaveText([
        "Build cost",
        "Build time",
        "Lifetime profit",
        "Lifetime cost",
        "Expected capacity factor",
        "Lifetime average direct emissions",
      ]);
      await expect(
        preview.getByText(/Compared with typical buildable generators/),
      ).toHaveCount(0);
      const advanced = preview.getByRole("button", { name: "Advanced" });
      await expect(advanced).toHaveAttribute("aria-expanded", "false");
      const advancedGenerator = preview.getByRole("table", {
        name: "advanced generator properties",
      });
      await expect(advancedGenerator).toHaveCount(0);
      const readouts = await generator.getByRole("row").evaluateAll((rows) =>
        rows.slice(0, 4).map((row) => {
          const label = row.children[0];
          const value = row.children[1];
          return {
            labelLeft: label.getBoundingClientRect().left,
            valueRight: value.getBoundingClientRect().right,
            divider: getComputedStyle(value).borderBottom,
            height: row.getBoundingClientRect().height,
          };
        }),
      );
      expect(readouts).toEqual(Array(4).fill(readouts[0]));
      const profit = generator.getByRole("row", { name: /^Lifetime profit/ });
      await expect(profit.locator(".buildComparisonMarker")).toContainText(
        /Better|Best|Worst|Lower|Typical/,
      );
      await expect(profit).not.toContainText(
        "If all output sells at your rate",
      );
      await expect(preview.locator(".buildOptionDescription")).not.toBeEmpty();
      await expect(page.getByRole("dialog", { name: /^Build / })).toHaveCount(
        0,
      );
      await reviewScreenshot(preview, {
        path: info.outputPath(`left-bar-preview-${theme}.png`),
      });
      await wind.focus();
      await expect(wind).toHaveAttribute("aria-keyshortcuts", "ArrowRight");
      await wind.press("ArrowRight");
      await expect(preview).toBeFocused();
      await advanced.focus();
      await page.keyboard.press("Enter");
      await expect(advanced).toHaveAttribute("aria-expanded", "true");
      await expect(
        advancedGenerator.getByRole("row", { name: /^Lifetime output/ }),
      ).toContainText(/\d(?:[.,]\d+)?[KMGT]Wh/);
      await expect(
        advancedGenerator.getByRole("rowheader", {
          name: "Typical monthly output",
        }),
      ).toBeVisible();
      await page.keyboard.press("Space");
      await expect(advancedGenerator).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(preview).toHaveCount(0);
      await expect(wind).toBeFocused();
      await expect(tileSurfaces).toHaveCount(0);

      // The transparent edge remains part of the pointer target.
      await wind.click({ position: { x: 2, y: 32 } });
      await expect(wind).toHaveAttribute("aria-pressed", "true");
      await expect(
        surface.getByText("Choose a highlighted site."),
      ).toBeVisible();
      await expect(
        network.locator("[data-project-site]").first(),
      ).toBeVisible();
      await wind.click();
      await expect(wind).toHaveAttribute("aria-pressed", "false");
      await expect(tileSurfaces).toHaveCount(0);
      await expect(network.locator("[data-project-site]")).toHaveCount(0);
    } else {
      await expect(rail).toHaveCount(0);
    }

    const build = page.getByRole("button", { name: "Build", exact: true });
    if (!desktop) {
      await build.click();
      await expect(build).toHaveAttribute("aria-expanded", "true");
      await expect(build).toHaveClass(/gameDockActionOpen/);
      await build.click();
      await expect(build).toHaveAttribute("aria-expanded", "false");
      await expect(tileSurfaces).toHaveCount(0);
    }
    const months = page.getByRole("button", { name: "Scenario", exact: true });
    const scenario = page.getByRole("region", {
      name: "Scenario",
      exact: true,
    });
    await months.click();
    await expect(scenario).toBeVisible();
    await months.click();
    await expect(scenario).toHaveCount(0);
    const catalogue = await openMapProjectCatalogue(page);
    await setMapProjectCapacity(catalogue, false, "11");
    if (!desktop)
      await catalogue
        .getByRole("tab", { name: "Storage", exact: true })
        .click();
    await setMapProjectCapacity(catalogue, true, "14");
    if (desktop) {
      await expect(
        rail.getByRole("button", {
          name: "Generators: 30MW",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        rail.getByRole("button", {
          name: "Storage: 60MWh",
          exact: true,
        }),
      ).toBeVisible();
    } else {
      await expect(
        catalogue.locator(".constructionCapacity strong"),
      ).toHaveText("60MWh");
      await catalogue
        .getByRole("tab", { name: "Generators", exact: true })
        .click();
      await expect(
        catalogue.getByRole("slider", {
          name: "Generator capacity",
          exact: true,
        }),
      ).toHaveValue("11");
      await expect(
        catalogue.locator(".constructionCapacity strong"),
      ).toHaveText("30MW");
    }
    if (!desktop) {
      const windCard = catalogue.locator('[data-build-option="Wind"]');
      await expect(
        windCard.getByRole("img", { name: "Wind", exact: true }),
      ).toBeVisible();
      await expect(
        windCard.getByRole("img", { name: /^Example output for Wind:/ }),
      ).toBeVisible();
      await expect(
        windCard.getByText("Build time", { exact: true }),
      ).toBeVisible();
      await expect(
        windCard.getByRole("button", { name: "Show Wind details" }),
      ).toBeVisible();
      const screenshotDir = process.env.REVIEW_SCREENSHOT_DIR;
      if (screenshotDir && info.project.name === "mobile-390px")
        await catalogue.screenshot({
          path: `${screenshotDir}/valley-project-${theme}.png`,
        });
    }
    await catalogue
      .getByRole("button", {
        name: desktop ? "Choose sites for Wind" : "Select site for Wind",
        exact: true,
      })
      .click();
    await expect(
      surface.getByRole("heading", { name: "30MW Wind", exact: true }),
    ).toBeVisible();
    await expect(surface.getByText("Choose a highlighted site.")).toBeVisible();
    if (!desktop) {
      await expect(build).toHaveAttribute("aria-expanded", "true");
      await reviewScreenshot(page, {
        path: info.outputPath("pick-project-site.png"),
        scale: "css",
      });
    }
    await expect(
      surface.getByRole("button", { name: "Change project", exact: true }),
    ).toHaveCount(0);
    await expect(surface.getByText(/total project .*cost/)).toHaveCount(0);
    await surface
      .getByRole("button", { name: "Close project", exact: true })
      .click();

    if (desktop) {
      await expect(rail).toBeFocused();
      await expect(tileSurfaces).toHaveCount(0);
      await expect(
        rail.getByRole("button", {
          name: "Generators: 30MW",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        rail.getByRole("button", {
          name: "Storage: 60MWh",
          exact: true,
        }),
      ).toBeVisible();
    } else {
      await openMapProjectCatalogue(page);
      await expect(
        surface.getByRole("heading", { name: "Build", exact: true }),
      ).toBeVisible();
      await expect(
        surface.getByRole("tab", { name: "Generators", exact: true }),
      ).toBeVisible();
      await expect(
        surface.getByRole("tab", { name: "Storage", exact: true }),
      ).toBeVisible();
      await expect(rail).toHaveCount(0);
    }
    const after = (await readSavedGame(page))!;
    expect(currentTick(after)!.cash).toBe(currentTick(before)!.cash);
    expect(connectionReceipts(after)).toEqual(connectionReceipts(before));
    expect(after.facilities).toEqual(before.facilities);
  });

  test(`storage hover shows five readouts with advanced details on demand · ${theme}`, async ({
    page,
  }, info) => {
    test.skip(
      info.project.name !== "desktop-chromium",
      "Hover rail uses the desktop project",
    );
    const network = await startMapWithStorage(page, theme);
    const rail = network.getByRole("complementary", {
      name: "Build facilities",
      exact: true,
    });
    await rail
      .getByRole("button", { name: "Choose sites for Battery", exact: true })
      .hover();
    const battery = rail.getByRole("region", {
      name: "Battery technology preview",
      exact: true,
    });
    const storage = battery.getByRole("table", { name: "storage properties" });
    await expect(storage.getByRole("rowheader")).toHaveText([
      "Build cost",
      "Build time",
      "Discharge power",
      "Duration at full power",
      "Round-trip efficiency",
    ]);
    await expect(battery.getByText(/Compared with typical/)).toHaveCount(0);
    await expect(
      storage
        .getByRole("row", { name: /^Round-trip efficiency/ })
        .getByText("Best"),
    ).toHaveAttribute("data-tone", "best");
    await expect(
      storage.getByRole("row", { name: /^Build cost/ }).getByText("Worst"),
    ).toHaveAttribute("data-tone", "worst");
    const advanced = battery.getByRole("button", { name: "Advanced" });
    await expect(advanced).toHaveAttribute("aria-expanded", "false");
    await reviewScreenshot(battery, {
      path: info.outputPath(`left-bar-battery-${theme}.png`),
    });
    await advanced.click();
    await expect(advanced).toHaveAttribute("aria-expanded", "true");
    await expect(
      battery
        .getByRole("table", { name: "advanced storage properties" })
        .getByRole("rowheader"),
    ).toHaveText([
      "Fixed cost",
      "Ramp up/down time",
      "Accounting lifetime",
      "Stored energy lost per hour",
      "Construction emissions",
    ]);
    await reviewScreenshot(battery, {
      path: info.outputPath(`left-bar-battery-advanced-${theme}.png`),
    });
  });

  test(`short left bar keeps keyboard previews reachable while scrolling · ${theme}`, async ({
    page,
  }) => {
    const width = page.viewportSize()!.width;
    test.skip(width < 900, "The short left bar is a desktop layout");
    await page.setViewportSize({ width, height: 560 });
    const network = await startMapWithStorage(page, theme);
    const rail = network.getByRole("complementary", {
      name: "Build facilities",
      exact: true,
    });
    const technologies = rail.getByRole("group", {
      name: "Construction technology list",
      exact: true,
    });
    expect(
      await technologies.evaluate(
        (element) => element.scrollHeight - element.clientHeight,
      ),
    ).toBeGreaterThan(0);
    const last = technologies
      .getByRole("button", { name: /^Choose sites for /, disabled: false })
      .last();
    await technologies.evaluate((element) => {
      element.scrollTop = 0;
    });
    // Condensing fits more of the catalogue than the unscaled rail did, so the last entry
    // may be partly visible; it must still need scrolling to become fully visible.
    const visibleRatio = await last.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const visible =
        Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0);
      return visible / box.height;
    });
    expect(visibleRatio).toBeLessThan(1);
    await rail.focus();
    const stepsToLast = await last.evaluate((button) => {
      const buttons = Array.from(
        button.closest(".desktopBuildRail")!.querySelectorAll("button:enabled"),
      );
      return buttons.indexOf(button) + 1;
    });
    for (let index = 0; index < stepsToLast; index++)
      await page.keyboard.press("Tab");
    await expect(last).toBeFocused();
    // Scrolling rounds to whole pixels, so a condensed entry can land a fraction short.
    await expect(last).toBeInViewport({ ratio: 0.99 });
    const lastName = (await last.getAttribute("aria-label"))!.replace(
      "Choose sites for ",
      "",
    );
    const lastPreview = rail.getByRole("region", {
      name: `${lastName} technology preview`,
      exact: true,
    });
    await expect(lastPreview).toBeVisible();
    await last.press("ArrowRight");
    await expect(lastPreview).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(last).toBeFocused();
    await expect(lastPreview).toHaveCount(0);
    await last.press("ArrowRight");
    await expect(lastPreview).toBeVisible();
    const scrollBefore = await technologies.evaluate(
      (element) => element.scrollTop,
    );
    const listBounds = (await technologies.boundingBox())!;
    await page.mouse.move(listBounds.x + 2, listBounds.y + 8);
    await page.mouse.wheel(0, -100);
    await expect(rail.locator(".desktopBuildPreview")).toHaveCount(0);
    await expect
      .poll(() => technologies.evaluate((element) => element.scrollTop))
      .toBeLessThan(scrollBefore);
    const geometry = await rail.evaluate((element) => {
      const rail = element.getBoundingClientRect();
      const map = element
        .parentElement!.querySelector(".territoryMap")!
        .getBoundingClientRect();
      return {
        left: rail.left,
        right: rail.right,
        top: rail.top,
        bottom: rail.bottom,
        mapLeft: map.left,
        mapRight: map.right,
        overflow: document.documentElement.scrollWidth - innerWidth,
      };
    });
    expect(geometry.left).toBeGreaterThanOrEqual(0);
    expect(geometry.left).toBeGreaterThanOrEqual(geometry.mapLeft);
    expect(geometry.right).toBeLessThanOrEqual(geometry.mapRight);
    expect(geometry.top).toBeGreaterThanOrEqual(0);
    expect(geometry.bottom).toBeLessThanOrEqual(560);
    expect(geometry.overflow).toBeLessThanOrEqual(1);

    const icon = last.locator("img");
    await expect(technologies).toHaveAttribute("data-condensed", "true");
    await last.focus();
    await expect(last).toBeFocused();
    const compact = await technologies.evaluate((list) => ({
      naturalHeight: list.scrollHeight,
      outsideHeight: innerHeight - list.clientHeight,
    }));
    const resizeErrors: string[] = [];
    page.on("pageerror", (error) => {
      if (error.message.includes("ResizeObserver loop"))
        resizeErrors.push(error.message);
    });
    const compactWidth = await icon.evaluate(
      (image) => getComputedStyle(image).width,
    );
    const mountedIcon = await icon.elementHandle();
    await page.setViewportSize({ width, height: 1600 });
    await expect(icon).toHaveCSS("width", "38px");
    expect(await mountedIcon!.evaluate((element) => element.isConnected)).toBe(
      true,
    );
    await expect(last).toBeFocused();
    expect(await technologies.evaluate((list) => list.scrollTop)).toBe(0);
    await page.setViewportSize({ width, height: 1200 });
    await expect(icon).toHaveCSS("width", "38px");
    expect(
      await technologies.evaluate(
        (list) => list.scrollHeight - list.clientHeight,
      ),
    ).toBe(0);
    const fullHeight = await technologies.evaluate((list) => list.scrollHeight);
    const between =
      compact.outsideHeight +
      Math.round((compact.naturalHeight + fullHeight) / 2);
    await page.setViewportSize({ width, height: between });
    await expect(technologies).toHaveAttribute("data-condensed", "true");
    expect(
      await technologies.evaluate(
        (list) => list.scrollHeight - list.clientHeight,
      ),
    ).toBe(0);
    const widths = await icon.evaluate(async (image) => {
      const frames: string[] = [];
      for (let i = 0; i < 8; i++) {
        await new Promise(requestAnimationFrame);
        frames.push(getComputedStyle(image).width);
      }
      return frames;
    });
    expect(widths).toEqual(Array(8).fill(compactWidth));
    await page.setViewportSize({ width, height: 560 });
    await expect(technologies).toHaveAttribute("data-condensed", "true");
    await expect(last).toBeFocused();
    expect(resizeErrors.length).toBeLessThanOrEqual(1);
  });
});

test("notification clearance follows Build as it moves back under the app bar", async ({
  page,
}) => {
  test.skip(page.viewportSize()!.width < 900, "Desktop map windows");
  await startMap(page, "light", false);
  await page.locator("#buildNav").click();
  const build = page.getByRole("region", { name: "Build", exact: true });
  await expect(build.getByRole("tab", { name: "Generators" })).toBeVisible();
  const header = build.locator(".gameToolHeader");
  const top = () =>
    page.evaluate(() =>
      parseFloat(
        document.documentElement.style.getPropertyValue(
          "--game-notification-top",
        ),
      ),
    );
  const bar = await page
    .locator("#appbar:visible")
    .evaluate((el) => el.getBoundingClientRect().bottom);
  const box = (await header.boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + 140);
  await expect
    .poll(async () => (await header.boundingBox())!.y)
    .toBeGreaterThan(bar + 96);
  await test.step("dragging Build clears its old notification offset", async () => {
    await expect.poll(top).toBe(bar + 8);
    await test
      .info()
      .attach(
        "repair-proof:dragging Build clears its old notification offset",
        { body: "passed", contentType: "text/plain" },
      );
  });
  await page.mouse.move(box.x + 40, box.y + 20);
  await page.mouse.up();
  await expect.poll(top).toBeGreaterThanOrEqual(box.y + box.height + 8);
});

test("Build resize handles stay reachable beside the visible rail", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop-chromium", "Desktop map windows");
  await startMap(page, theme, false);
  const nav = page.locator("#buildNav");
  const build = page.getByRole("region", { name: "Build", exact: true });
  const rail = page.getByRole("complementary", { name: "Build facilities" });
  const pin = build.getByRole("button", { name: "Pin Build" });
  const open = async () => {
    await nav.click();
    await expect(build.getByRole("tab", { name: "Generators" })).toBeVisible();
    await expect(rail).toBeVisible();
  };
  const drag = async (selector: string, target: number) => {
    const handle = build.locator(selector);
    const box = (await handle.boundingBox())!;
    const x = box.x + Math.min(40, box.width / 2);
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(target === 0 ? 0 : x + target, y);
    await page.mouse.up();
  };
  const reachable = async () => {
    for (const edge of ["nw", "w"]) {
      const handle = build.locator(`.mapWindowResizeEdge[data-edge="${edge}"]`);
      expect(
        await handle.evaluate((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return (
            document.elementFromPoint(x + width / 2, y + height / 2) === el
          );
        }),
        edge,
      ).toBe(true);
    }
    const bounds = (await rail.boundingBox())!;
    expect((await build.boundingBox())!.x).toBeGreaterThanOrEqual(
      bounds.x + bounds.width,
    );
    await rail.getByRole("button").first().click({ trial: true });
  };
  await open();
  await pin.click();
  await expect(pin).toHaveAttribute("aria-pressed", "true");
  await drag(".gameToolHeader", 0);
  await test.step("Build receives pointer input along its left edge", async () => {
    await reachable();
    await info.attach(
      "repair-proof:Build receives pointer input along its left edge",
      { body: "passed", contentType: "text/plain" },
    );
  });
  const before = (await build.boundingBox())!;
  const west = '.mapWindowResizeEdge[data-edge="w"]';
  await drag(west, 48);
  const after = (await build.boundingBox())!;
  expect(after.x).toBe(before.x + 48);
  expect(after.x + after.width).toBe(before.x + before.width);
  await drag(west, 0);
  expect(await build.boundingBox()).toEqual(before);
  await reachable();
  await page.goto("/");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await open();
  await expect(pin).toHaveAttribute("aria-pressed", "true");
  expect((await build.boundingBox())!.x).toBe(before.x);
  await reachable();
  await pin.click();
  await expect(pin).toHaveAttribute("aria-pressed", "false");
  await drag(".gameToolHeader", 0);
  await reachable();
});
