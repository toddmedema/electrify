import { contrastRatio } from "./contrast";
import { expect, test, type Locator, type Page } from "./fixtures";
import { reviewScreenshot } from "./review-screenshot";
import { TUTORIALS } from "../src/data/Scenarios";
import { tutorialPresentation } from "../src/components/tutorials/Presentation";
import {
  TUTORIAL_BATTERY,
  TUTORIAL_OIL,
  TUTORIAL_PEAKER,
  TUTORIAL_SOLAR,
} from "../src/data/TutorialMap";
import {
  buildTutorialProject,
  setTutorialStorageEnergy,
  completeTutorialSolarDemonstration,
  continueAfterTutorialNoon,
  openTutorialChapterMenu,
  startTutorialMission,
  tutorialCoal,
  tutorialMap,
} from "./tutorial-fixture";
import {
  dragCoalAbovePumpedHydro,
  dragFleetRowAbove,
  openFleet,
  openMapProjectCatalogue,
  openPane,
  reviewBuildProject,
  selectOwnedProjectSite,
} from "./layout";

const hud = (page: Page) => page.locator(".tutorialHud");
const goal = (page: Page, text: string, timeout?: number) =>
  expect(hud(page).locator(".tutorialHudAction")).toHaveText(text, { timeout });
const nextButton = (page: Page, name = "Next") =>
  hud(page).getByRole("button", { name, exact: true });
const next = (page: Page, name?: string) => nextButton(page, name).click();
const gameAction = (page: Page, name: string) =>
  (name === "Events"
    ? page.locator("#appbar")
    : page.getByRole("navigation", { name: "Game actions" })
  ).getByRole("button", { name, exact: true });
const action = (page: Page, name: string) => gameAction(page, name).click();
// The final chapter celebrates the whole campaign ("Tutorial campaign complete!") instead of
// a chapter, so match on the shared tail.
const complete = (page: Page) =>
  expect(page.getByRole("dialog", { name: /complete!/ })).toBeVisible({
    timeout: 35000,
  });

async function setTutorialRate(page: Page, value: string) {
  const rate = page.getByRole("slider", {
    name: "The rate you charge for electricity generation",
    exact: true,
  });
  await rate.fill(value);
}

async function startMission(
  page: Page,
  id: number,
  theme: "light" | "dark" = test.info().project.use.hasTouch ? "dark" : "light",
) {
  await startTutorialMission(page, id, theme);
  await expect(
    tutorialMap(page).locator("canvas.territory3DCanvas"),
  ).toHaveAttribute("data-renderer", "ready");
}

async function inspectCoal(page: Page) {
  const coal = tutorialMap(page).locator(
    '[data-map-facility="Coal"][data-owned="true"]',
  );
  await coal.click();
  await expect(
    page.getByRole("dialog", { name: "Coal", exact: true }),
  ).toBeVisible();
}

for (const lesson of TUTORIALS) {
  test(`mobile chapter dock hugs its actions: ${lesson.name}`, async ({
    page,
  }, info) => {
    test.skip(!info.project.use.hasTouch);
    await startMission(page, lesson.id);
    const dock = page.getByRole("navigation", { name: "Game actions" });
    const startStep = lesson.tutorialSteps?.[0];
    const hide = tutorialPresentation(startStep)?.hideUi ?? [];
    const prior = TUTORIALS.slice(0, TUTORIALS.indexOf(lesson));
    const revealed = new Set([
      ...prior.flatMap(({ tutorialSteps }) =>
        (tutorialSteps ?? []).flatMap(
          ({ revealActions }) => revealActions ?? [],
        ),
      ),
      ...(startStep?.revealActions ?? []),
    ]);
    const visible = [...revealed]
      .filter((tool) => tool !== "EVENTS")
      .filter((tool) =>
        tool === "BUILD_GENERATORS"
          ? !hide.includes("build")
          : !hide.includes("nav"),
      );
    if (visible.length) {
      await expect(dock).toBeVisible();
      const layout = await dock.evaluate((nav) => {
        const bounds = nav.getBoundingClientRect();
        const buttons = Array.from(nav.querySelectorAll("button"))
          .map((button) => button.getBoundingClientRect())
          .filter((box) => box.width > 0);
        return {
          widths: buttons.map(({ width }) => width),
          unusedWidth: bounds.right - buttons.at(-1)!.right,
          overflow: nav.scrollWidth - nav.clientWidth,
        };
      });
      expect(layout.widths.length).toBe(visible.length);
      expect(Math.min(...layout.widths)).toBeGreaterThanOrEqual(44);
      // Only the capsule's own padding follows the last action.
      expect(Math.abs(layout.unusedWidth - 4)).toBeLessThanOrEqual(1);
      expect(layout.overflow).toBeLessThanOrEqual(1);
      if (lesson.id === 112) {
        await reviewScreenshot(dock, {
          path: info.outputPath("trade-tutorial-dock.png"),
          animations: "disabled",
          scale: "css",
        });
      }
    } else {
      await expect(dock).toBeHidden();
    }
  });
}

test("Mission 1 · inspect the 3D map, read Fleet and keep a full day supplied", async ({
  page,
}, info) => {
  await startMission(page, 0);
  await goal(page, "Inspect the coal plant on the map");
  const layers = page.getByRole("button", { name: "Map layers", exact: true });
  const date = page.locator("#appbar [data-game-minute]");
  const gridStatus = page.getByRole("button", { name: /^Current grid status/ });
  const calendar = page.getByRole("progressbar", { name: "Year 2019 elapsed" });
  await expect(layers).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Rapid connection mode", exact: true }),
  ).toHaveCount(0);
  // The campaign keeps the game menu, so the top bar keeps its menu button.
  await expect(
    page.getByRole("button", { name: "menu", exact: true }),
  ).toBeVisible();
  await expect(date).toBeHidden();
  await expect(gridStatus).toBeHidden();
  await expect(calendar).toBeHidden();
  // Cash stays visible through the tutorial; only the monthly profit forecast is withheld.
  await expect(
    page.locator("#appbar .gameBalance .gameStatusValue"),
  ).toBeVisible();
  await expect(page.locator("#appbar .gameMonthlyProfit")).toBeHidden();
  await expect(tutorialCoal(page)).toHaveClass(/tutorialTarget/);
  await tutorialMap(page).evaluate((map) => {
    new MutationObserver((records) => {
      if (
        records.some(({ addedNodes }) =>
          [...addedNodes].some(
            (node) =>
              node instanceof HTMLElement &&
              (node.matches(".tileWorkspaceProject") ||
                node.querySelector(".tileWorkspaceProject")),
          ),
        )
      )
        (map as HTMLElement).dataset.buildInspectorFlashed = "true";
    }).observe(map, { childList: true, subtree: true });
  });
  await inspectCoal(page);
  const coalCard = page.getByRole("dialog", { name: "Coal", exact: true });
  await expect(coalCard.getByText("Your utility", { exact: true })).toHaveCount(
    0,
  );
  await goal(page, "Read the plant’s output");
  const currentOutput = coalCard.getByText(/^\S+\/\S+MW · \d+%$/);
  await expect(currentOutput).toBeVisible();
  await expect(currentOutput).toHaveClass(/tutorialTarget/);
  await expect(tutorialMap(page)).not.toHaveAttribute(
    "data-build-inspector-flashed",
    "true",
  );
  await next(page);
  await goal(page, "Open Fleet");
  await reviewScreenshot(page, { path: info.outputPath("map-tutorial.png") });
  await action(page, "Fleet");
  await expect(coalCard).toHaveCount(0);
  const back = hud(page).getByRole("button", { name: "Back", exact: true });
  await back.click();
  await goal(page, "Open Fleet");
  await back.click();
  await goal(page, "Read the plant’s output");
  await expect(currentOutput).toBeVisible();
  await expect(currentOutput).toHaveClass(/tutorialTarget/);
  await next(page);
  await next(page, "Resume");
  await goal(page, "Find the supply and demand chart");
  await page.locator("#chartSupplyDemand").click();
  await goal(page, "Find the supply and demand chart");
  await next(page);
  await goal(page, "Pan the map");
  await expect(hud(page)).toContainText(
    info.project.use.hasTouch ? "Tap and drag to pan" : "arrow keys",
  );
  const slow = page.getByRole("button", { name: "slow speed", exact: true });
  await expect(slow).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Rapid connection mode", exact: true }),
  ).toHaveCount(0);
  await next(page);
  await goal(page, "Zoom the map");
  await expect(hud(page)).toContainText("Pinch to zoom in and out");
  if (!info.project.use.hasTouch) {
    await expect(hud(page)).toContainText("mouse wheel");
    await hud(page).screenshot({ path: info.outputPath("zoom-prompt.png") });
  }
  await next(page);
  await goal(page, "Explore Map layers");
  await expect(layers).toHaveClass(/tutorialTarget/);
  await layers.click();
  const layerMenu = page.getByRole("dialog", { name: "Map layers" });
  await expect(
    layerMenu.getByRole("checkbox", { name: "Names" }),
  ).toBeChecked();
  await layerMenu.getByRole("checkbox", { name: "Facility status" }).check();
  await page.keyboard.press("Escape");
  await expect(layerMenu).toBeHidden();
  await next(page);
  await goal(page, "Start the clock");
  await expect(date).toBeVisible();
  await expect(date.locator(".gameClockFace")).toBeVisible();
  await expect(calendar).toBeHidden();
  if (info.project.use.hasTouch) await slow.click();
  else await page.keyboard.press("1");
  await goal(page, "Watch the grid until noon");
  await continueAfterTutorialNoon(page);
  const pauseSolar = page.getByRole("button", {
    name: "Pause Solar",
    exact: true,
  });
  await expect(pauseSolar).toHaveClass(/tutorialTarget/);
  await expect(pauseSolar).toBeInViewport({ ratio: 1 });
  await expect(
    page.locator('.facilityRow[data-facility="Coal"]'),
  ).toBeInViewport();
  await expect(gridStatus).toBeVisible();
  await expect(calendar).toBeHidden();
  await reviewScreenshot(page, { path: info.outputPath("tutorial-noon.png") });
  await completeTutorialSolarDemonstration(page);

  // July puts April on the fill and October on the track. Sample the painted
  // bar so the check includes any compositing of marks over those surfaces.
  const png = await calendar.screenshot({ scale: "css" });
  const samples = await page.evaluate(async (base64) => {
    const image = new Image();
    image.src = "data:image/png;base64," + base64;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const pixel = (x: number) =>
      `rgb(${context.getImageData(x, 1, 1, 1).data.slice(0, 3).join(",")})`;
    return [0.25, 0.75].map((fraction) => {
      // A one-pixel mark can fall on either side of a fractional boundary.
      const x = Math.floor(image.width * fraction);
      return {
        marks: [pixel(x - 1), pixel(x), pixel(x + 1)],
        surface: pixel(x + 5),
      };
    });
  }, png.toString("base64"));
  for (const [index, { marks, surface }] of samples.entries()) {
    const contrast = Math.max(
      ...marks.map((ink) => contrastRatio(ink, surface)),
    );
    expect(
      contrast,
      index === 0 ? "April on fill" : "October on track",
    ).toBeGreaterThanOrEqual(3);
  }

  await page.getByRole("button", { name: "fast speed", exact: true }).click();
  await complete(page);
  await page.getByRole("button", { name: "Next chapter", exact: true }).click();
  await goal(page, "Open Build");
  await expect(
    tutorialMap(page).locator(".desktopBuildRail, .tileWorkspaceProject"),
  ).toHaveCount(0);
});

test("Mission 2 · buy two generators on the map and find construction", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await startMission(page, 1);
  await goal(page, "Open Build");
  const build = gameAction(page, "Build");
  await expect(
    page.getByRole("button", { name: "Rapid connection mode", exact: true }),
  ).toHaveCount(0);
  await expect(build).toHaveAttribute("aria-expanded", "false");
  await expect(
    tutorialMap(page).locator(".desktopBuildRail, .tileWorkspaceProject"),
  ).toHaveCount(0);
  await build.click();
  await goal(page, "Build a gas peaker");
  if (test.info().project.use.hasTouch) {
    const peakerCard = page.locator('[data-build-option="Natural Gas Peaker"]');
    const selectSite = peakerCard.getByRole("button", { name: /Select site/ });
    await expect(selectSite).toHaveClass(/tutorialTarget/);
    await expect(selectSite).toBeInViewport({ ratio: 1 });
    await expect
      .poll(() =>
        peakerCard.evaluate((card) => {
          const list = card.closest(".cardList")!;
          return Math.abs(
            card.getBoundingClientRect().top - list.getBoundingClientRect().top,
          );
        }),
      )
      .toBeLessThanOrEqual(16);
  }
  await buildTutorialProject(page, "Natural Gas Peaker", {
    siteCue: "absent",
    guide: TUTORIAL_PEAKER,
  });
  await goal(page, "Select 1× to watch construction advance");
  await expect(build).toBeHidden();
  const speed = page.getByRole("button", { name: "slow speed", exact: true });
  await expect(speed).toHaveClass(/tutorialTarget/);
  await reviewScreenshot(page, {
    path: test.info().outputPath("tutorial-construction-clock.png"),
    animations: "disabled",
    style: ".snackbar { visibility: hidden; }",
  });
  const clock = page.locator("#appbar [data-game-minute]");
  const before = Number(await clock.getAttribute("data-game-minute"));
  await speed.click();
  await goal(page, "Build a second type of generator");
  await expect
    .poll(async () => Number(await clock.getAttribute("data-game-minute")))
    .toBeGreaterThan(before);
  const pause = page.getByRole("button", { name: "pause", exact: true });
  const inactiveFast = page.getByRole("button", {
    name: "fast speed",
    exact: true,
  });
  await expect(pause.locator("svg")).toHaveCSS(
    "color",
    await inactiveFast
      .locator("svg")
      .evaluate((icon) => getComputedStyle(icon).color),
  );
  await pause.click();
  await buildTutorialProject(page, "Solar", {
    guide: TUTORIAL_SOLAR,
  });
  await complete(page);
  await page.getByRole("button", { name: /^(Keep playing|Practice)$/ }).click();
  const practice = await openMapProjectCatalogue(page);
  await expect
    .poll(() =>
      practice
        .getByRole("button", { name: /^(Choose sites|Select site) for / })
        .count(),
    )
    .toBeGreaterThan(1);
});

for (const theme of ["dark"] as const) {
  test(`Mission 3 · move Coal above storage and cover the daily peak with a battery in ${theme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await startMission(page, 2, theme);
    const touch = await page.evaluate(
      () => matchMedia("(pointer: coarse)").matches,
    );
    // Activate desktop controls by keyboard so the paused setup needs fewer renderer frames.
    const activate = (button: Locator) =>
      touch ? button.click() : button.press("Enter");
    const openMap = tutorialMap(page);
    const catalogue = await setTutorialStorageEnergy(page);
    await goal(page, "Build a battery");
    await buildTutorialProject(page, "Lithium Battery", {
      storage: true,
      openMap,
      openCatalogue: touch ? catalogue : undefined,
      paymentCue: "visible",
    });
    await activate(gameAction(page, "Fleet"));
    await goal(page, "Find Pumped Hydro’s charge level");
    const stored = page.locator(
      '.facilityRow[data-facility="Pumped Hydro"] .capacityProgressBar:visible',
    );
    const reorder = page.getByRole("button", {
      name: "Reorder Coal",
      exact: true,
    });
    const dispatchOrder = () =>
      page
        .locator(
          '.facilityRow[data-facility="Coal"]:visible, .facilityRow[data-facility="Pumped Hydro"]:visible',
        )
        .evaluateAll((rows) =>
          rows.map((row) => row.getAttribute("data-facility")),
        );
    await expect(stored).toHaveClass(/tutorialTarget/);
    await expect(reorder).toHaveCount(0);
    expect(await dispatchOrder()).toEqual(["Pumped Hydro", "Coal"]);
    await activate(nextButton(page));
    await goal(page, "Move Coal above Pumped Hydro");
    expect(await dispatchOrder()).toEqual(["Pumped Hydro", "Coal"]);
    const coal = page.locator('.facilityRow[data-facility="Coal"]:visible');
    const coalDetails = coal.locator(".facilityDisclosure");
    if (!touch) {
      // Pausing is allowed while arranging the rows. The charge step must still
      // offer a way to restore the generator on the same live grid.
      await activate(coalDetails);
      await activate(
        coal.getByRole("button", { name: "Pause Coal", exact: true }),
      );
      await activate(coalDetails);
    }
    if (touch) {
      await dragCoalAbovePumpedHydro(page);
    } else {
      const handle = page.getByRole("button", {
        name: "Reorder Coal",
        exact: true,
      });
      await handle.press("Space");
      await page.keyboard.press("ArrowUp");
      await page.keyboard.press("Space");
    }
    await goal(page, "Watch storage charge from surplus power");
    await expect(stored).toHaveClass(/tutorialTarget/);
    expect(await dispatchOrder()).toEqual(["Coal", "Pumped Hydro"]);
    await expect(reorder).toBeVisible();
    if (!touch) {
      await expect(hud(page)).toContainText("Resume Coal");
      await activate(coalDetails);
      await activate(
        coal.getByRole("button", { name: "Resume Coal", exact: true }),
      );
      await activate(coalDetails);
      await expect(hud(page)).toContainText("Select 1×");
    }
    const initialCharge = Number(await stored.getAttribute("aria-valuenow"));
    expect(initialCharge).toBe(0);
    await expect(nextButton(page)).toHaveCount(0);
    await activate(
      page.getByRole("button", { name: "slow speed", exact: true }),
    );
    await goal(page, "Try a grid with only coal");
    await expect
      .poll(async () => Number(await stored.getAttribute("aria-valuenow")))
      .toBeGreaterThan(initialCharge);
    await expect(
      page.getByRole("button", { name: "pause", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(hud(page)).toContainText(/resets your grid/i);
    await reviewScreenshot(hud(page), {
      path: test.info().outputPath("tutorial-storage-reset.png"),
      animations: "disabled",
      scale: "css",
    });
    await activate(nextButton(page, "Start final challenge"));
    await goal(page, "Cover peak demand with storage");
    await expect(
      openMap.locator('[data-map-facility="Pumped Hydro"][data-owned="true"]'),
    ).toHaveCount(0);
    await expect(page.getByTestId("tutorial-target-ring")).toHaveCount(0);
    await buildTutorialProject(page, "Lithium Battery", {
      storage: true,
      size: "19",
      openMap,
      paymentCue: "absent",
    });
    const fast = page.getByRole("button", { name: "fast speed", exact: true });
    if (touch) await fast.click();
    else await page.keyboard.press("3");
    await expect(fast).toHaveAttribute("aria-pressed", "true");
    await page
      .getByRole("region", { name: "Construction complete" })
      .getByRole("button", { name: "Resume", exact: true })
      .click();
    await complete(page);
  });

  test(`Mission 3 · review a battery quote on a short phone in ${theme}`, async ({
    page,
  }, info) => {
    test.skip(
      info.project.name !== "mobile-360px",
      "Exercises the minimum-width phone with a short map.",
    );
    await page.setViewportSize({ width: 360, height: 500 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await startMission(page, 2, theme);
    const openCatalogue = await setTutorialStorageEnergy(page);
    await goal(page, "Build a battery");
    await buildTutorialProject(page, "Lithium Battery", {
      storage: true,
      openCatalogue,
      paymentCue: "visible",
      guide: TUTORIAL_BATTERY,
    });
    await goal(page, "Open Fleet to see how storage works");
  });
}

test("Mission 4 · use Insights and Programs to earn profit", async ({
  page,
}) => {
  const savedReliability = {
    preset: "reliability",
    layers: JSON.stringify([
      "supplyDemand",
      "spareCapacity",
      "powerExchange",
      "supplyByFuel",
      "storage",
      "weather",
      "water",
    ]),
  };
  await page.addInitScript(({ preset, layers }) => {
    localStorage.setItem("insightsActivePreset", preset);
    localStorage.setItem("insightsLayers", layers);
  }, savedReliability);
  await startMission(page, 4);
  await action(page, "Insights");
  await goal(page, "Compare revenue and costs");
  const comparison = page.getByRole("table", {
    name: "Yearly profit comparison",
  });
  await expect(
    comparison.getByRole("columnheader", { name: "2018" }),
  ).toBeVisible();
  await expect(
    comparison.getByRole("columnheader", { name: /^2019/ }),
  ).toBeVisible();
  const netProfit = comparison.getByRole("row", { name: /^Net profit/ });
  await expect(netProfit.getByRole("cell").first()).toHaveText("—");
  await expect(netProfit.getByRole("cell").last()).not.toHaveText("—");
  await next(page);
  await goal(page, "Display currency");
  await expect(page.locator(".tutorialHud")).toContainText("Settings");
  await next(page);
  await goal(page, "Expand the chart full screen");
  await page
    .getByRole("button", { name: "Expand Cash chart", exact: true })
    .click();
  const expanded = page.getByRole("dialog", { name: "Cash" });
  await expect(expanded).toBeVisible();
  await expanded.getByRole("button", { name: "Close Cash chart" }).click();
  await expect(expanded).toBeHidden();
  expect(
    await page.evaluate(() => ({
      preset: localStorage.getItem("insightsActivePreset"),
      layers: localStorage.getItem("insightsLayers"),
    })),
  ).toEqual(savedReliability);
  await action(page, "Programs");
  await setTutorialRate(page, "0.049");
  await goal(page, "Raise the electricity rate");
  const slider = page.locator("#rateSlider");
  const rate = slider.getByRole("slider");
  const max = Number(await rate.getAttribute("max"));
  const bounds = (await slider.boundingBox())!;
  await page.mouse.move(
    bounds.x + (0.06 / max) * bounds.width,
    bounds.y + bounds.height / 2,
  );
  await page.mouse.down();
  await expect
    .poll(async () => Number(await rate.inputValue()))
    .toBeGreaterThanOrEqual(0.05);
  await goal(page, "Raise the electricity rate");
  await page.mouse.up();
  await goal(page, "Finish the month with a profit");
  await page.getByRole("button", { name: "fast speed", exact: true }).click();
  await goal(page, "Review the closed month", 35000);
  await expect(hud(page)).toContainText("The opening forecast for January");
  await expect(hud(page)).toContainText("closed with");
  await expect(
    comparison.getByRole("columnheader", { name: /^2019/ }),
  ).toBeVisible();
  await expect(netProfit.getByRole("cell").last()).not.toHaveText("—");
  await expect(
    page.getByRole("dialog", { name: /Chapter complete!/ }),
  ).toHaveCount(0);
  const pause = page.getByRole("button", { name: "pause", exact: true });
  await expect(pause).toHaveAttribute("aria-pressed", "true");
  await expect(pause).toBeDisabled();
  await expect(
    comparison.getByRole("columnheader", { name: "2018" }),
  ).toBeVisible();
  await expect(netProfit.getByRole("cell").first()).toHaveText("—");
  await next(page, "Back");
  await goal(page, "Finish the month with a profit");
  await next(page, "Resume");
  await goal(page, "Review the closed month");
  await expect(comparison).toBeVisible();
  await expect(pause).toHaveAttribute("aria-pressed", "true");
  if (!test.info().project.use.hasTouch) {
    await expect(hud(page)).toHaveAttribute(
      "data-placement",
      /^(top|bottom|left|right)$/,
    );
    await expect
      .poll(async () => {
        const [bar, card, table] = await Promise.all([
          page.locator("#appbar").boundingBox(),
          hud(page).boundingBox(),
          comparison.boundingBox(),
        ]);
        if (!bar || !card || !table) return false;
        const sharesTheTable =
          card.y + card.height > table.y - 16 &&
          card.y < table.y + table.height + 16 &&
          (card.x + card.width <= table.x + 16 ||
            card.x >= table.x + table.width - 16 ||
            (card.x < table.x + table.width &&
              card.x + card.width > table.x &&
              card.y + card.height <= table.y + 8));
        return bar.y < 8 && card.y > bar.y && sharesTheTable;
      })
      .toBe(true);
  }
  await reviewScreenshot(page, {
    path: test.info().outputPath("tutorial-closed-month.png"),
  });
  await next(page, "Continue");
  await complete(page);
});

test("Mission 5 · use Programs and Insights to attract customers", async ({
  page,
}) => {
  await startMission(page, 3);
  await action(page, "Programs");
  await setTutorialRate(page, "0.061");
  await goal(page, "Set a rate below the market price");
  await setTutorialRate(page, "0.06");
  await goal(page, "Find customer growth in Insights");
  await expect(page.locator("#chartInsightsCustomers")).toBeVisible();
  await next(page);
  await goal(page, "Grow customers 5% while staying profitable");
  await expect(hud(page)).toContainText(
    "Reach 1,050,000 (+50k) in six months.",
  );
  await expect(hud(page)).toContainText(
    "Finish with a profitable last month and no blackouts.",
  );
  await page.getByRole("button", { name: "fast speed", exact: true }).click();
  await complete(page);
});

test("Mission 6 · reviewing Insights, Build and Power preserves the active Oil quote", async ({
  page,
}, info) => {
  test.skip(!info.project.use.hasTouch, "Uses the narrow Build catalogue");
  await startMission(page, 5);
  await action(page, "Insights");
  await goal(page, "Find the summer shortage");
  await next(page);
  await goal(page, "Open Build");
  await action(page, "Build");
  await goal(page, "Set Power to 50 MW");
  const catalogue = page.getByRole("region", { name: "Build", exact: true });
  const size = catalogue.getByRole("slider", { name: "Generator capacity" });
  await size.fill("12");
  await size.press("ArrowRight");
  await goal(page, "Get Oil online before August");
  const quote = await reviewBuildProject(catalogue, "Oil");
  const loan = quote.getByRole("button", { name: "Loan", exact: true });
  await expect(loan).toBeEnabled();
  const comparison = quote.getByRole("table", {
    name: "Cash and loan comparison",
  });
  const terms = await comparison.innerText();
  const selectedSite = tutorialMap(page).locator(
    '[data-map-target][aria-pressed="true"]',
  );
  await expect(selectedSite).toHaveCount(1);
  const site = (await selectedSite.getAttribute("data-map-target"))!;
  await next(page, "Back");
  await goal(page, "Set Power to 50 MW");
  const closeCatalogue = catalogue.getByRole("button", { name: "Close Build" });
  await closeCatalogue.click();
  await expect(catalogue).toBeHidden();
  await action(page, "Build");
  await expect(catalogue).toBeVisible();
  await closeCatalogue.click();
  await expect(catalogue).toBeHidden();
  await next(page, "Back");
  await goal(page, "Open Build");
  await next(page, "Back");
  await goal(page, "Find the summer shortage");
  await expect(page.locator("#chartForecastSupplyDemand")).toBeVisible();
  await expect(loan).toBeHidden();
  await next(page);
  await goal(page, "Open Build");
  await action(page, "Build");
  await goal(page, "Set Power to 50 MW");
  await expect(catalogue).toBeVisible();
  await next(page, "Resume");
  await goal(page, "Get Oil online before August");
  await expect(selectedSite).toHaveAttribute("data-map-target", site);
  await expect(
    quote.getByRole("heading", { name: "50MW Oil", exact: true }),
  ).toBeVisible();
  await expect(loan).toBeEnabled();
  await expect(comparison).toHaveText(terms, { useInnerText: true });
});

test("Mission 6 · reviewing Generators preserves the desktop project and site", async ({
  page,
}, info) => {
  test.skip(!!info.project.use.hasTouch, "Uses the desktop left bar");
  await startMission(page, 5);
  await action(page, "Insights");
  await goal(page, "Find the summer shortage");
  await next(page);
  await action(page, "Build");
  await goal(page, "Set Generators to 50 MW");
  const rail = await openMapProjectCatalogue(page);
  await rail.getByRole("button", { name: /^Generators:/ }).click();
  const size = rail.getByRole("slider", { name: "Generator capacity" });
  await size.fill("12");
  await size.press("ArrowRight");
  await goal(page, "Get Oil online before August");
  await page.keyboard.press("Escape");
  await rail
    .getByRole("button", { name: "Choose sites for Oil", exact: true })
    .press("Enter");
  const quote = await selectOwnedProjectSite(page);
  const selectedSite = tutorialMap(page).locator(
    '[data-map-target][aria-pressed="true"]',
  );
  await expect(selectedSite).toHaveCount(1);
  const site = (await selectedSite.getAttribute("data-map-target"))!;

  const interactions = [
    {
      name: "choosing a different technology",
      run: () =>
        rail
          .getByRole("button", {
            name: "Choose sites for Natural Gas Peaker",
            exact: true,
          })
          .press("Enter"),
    },
    { name: "opening Build", run: () => action(page, "Build") },
    {
      name: "pressing Escape on the map",
      run: () => selectedSite.press("Escape"),
    },
  ];
  for (const { name, run } of interactions) {
    await test.step(name, async () => {
      await next(page, "Back");
      await goal(page, "Set Generators to 50 MW");
      await run();
      await next(page, "Resume");
      await goal(page, "Get Oil online before August");
      await expect(
        quote.getByRole("heading", { name: "50MW Oil", exact: true }),
      ).toBeVisible();
      await expect(
        quote.getByRole("button", { name: "Loan", exact: true }),
      ).toBeEnabled();
      await expect(selectedSite).toHaveAttribute("data-map-target", site);
    });
  }
});

test("Mission 6 · read a shortage forecast and finish a new generator", async ({
  page,
}, info) => {
  test.setTimeout(90000);
  await page.addInitScript(() => {
    localStorage.setItem("eventHistoryFilters", JSON.stringify(["BLACKOUTS"]));
  });
  await startMission(page, 5, info.project.use.hasTouch ? "dark" : "light");
  await expect(
    tutorialMap(page).locator("canvas.territory3DCanvas"),
  ).toHaveAttribute("data-renderer", "ready");
  await expect(gameAction(page, "Events")).toHaveCount(0);
  await action(page, "Insights");
  await goal(page, "Find the summer shortage");
  const forecast = page.getByRole("note", {
    name: "August heat wave forecast",
  });
  await expect(
    page.getByRole("button", { name: "Expected Aug 2020: August heat wave" }),
  ).toBeVisible();
  await expect(forecast).toHaveText(
    /Full August forecast · About \d+\s*MW short at peak/,
  );
  await expect(page.locator("#chartForecastSupplyDemand canvas")).toBeVisible();
  await expect(forecast).toBeInViewport();
  await next(page);
  await goal(page, "Open Build");
  await action(page, "Build");
  await goal(
    page,
    info.project.use.hasTouch
      ? "Set Power to 50 MW"
      : "Set Generators to 50 MW",
  );
  // The lesson advances before the Build panel can finish opening.
  const catalogue = tutorialMap(page).locator(
    ".desktopBuildRail:visible, .tileWorkspaceBuilding:visible",
  );
  await expect(catalogue).toBeVisible();
  const sizing = catalogue.getByRole("button", { name: /^Generators:/ });
  const desktop = await sizing.isVisible();
  if (desktop) {
    await expect(sizing).toHaveClass(/tutorialTarget/);
    await sizing.click();
  }
  const size = catalogue.getByRole("slider", { name: "Generator capacity" });
  await expect(
    desktop ? size : catalogue.locator(".constructionCapacitySlider"),
  ).toHaveClass(/tutorialTarget/);
  await size.fill("12");
  await size.press("ArrowRight");
  await goal(page, "Get Oil online before August");
  await buildTutorialProject(page, "Oil", {
    openCatalogue: catalogue,
    checkProjectDetails: { heading: "50MW Oil" },
    guide: TUTORIAL_OIL,
  });
  await goal(page, "Keep the lights on through August");
  await openPane(page.locator("#insightsPane"), gameAction(page, "Insights"));
  await expect(forecast).toHaveText(
    "Full August forecast · Enough supply for the heat wave",
  );
  await action(page, "Insights");
  await expect(page.locator("#insightsPane")).toBeHidden();
  const fast = page.getByRole("button", { name: "fast speed", exact: true });
  const pause = page.getByRole("button", { name: "pause", exact: true });
  await fast.click();
  await page
    .getByRole("region", { name: "Construction complete" })
    .getByRole("button", { name: "Resume", exact: true })
    .click();
  await expect(page.locator("#appbar [data-game-minute]")).toContainText(
    "Aug 2020",
    { timeout: 35000 },
  );
  await expect(pause).toHaveAttribute("data-thumb", "true");
  await fast.click();
  await goal(page, "Find your plant’s opening in Events", 35000);
  await expect(
    page.getByRole("button", { name: "Filter event history, Blackouts" }),
  ).toBeVisible();
  const opening = page.getByRole("button", {
    name: /Construction complete: Oil.*Show on map/,
  });
  await expect(opening).toBeVisible();
  await expect(opening).toHaveClass(/tutorialTarget/);
  await expect(nextButton(page)).toHaveCount(0);
  if (info.project.use.hasTouch) {
    // Events only just appeared. Sliding across its button must keep the preview alive.
    const events = gameAction(page, "Events");
    const box = (await events.boundingBox())!;
    const session = await page.context().newCDPSession(page);
    const y = box.y + box.height / 2;
    const label = page.getByRole("tooltip", { name: /^Events/ });
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: box.x + 6, y }],
    });
    await expect(label).toBeVisible();
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: box.x + box.width - 6, y }],
    });
    await expect(label).toBeVisible();
    await session.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await expect(label).toHaveCount(0);
    await expect(opening).toBeVisible();
  }
  await opening.click();
  await goal(page, "Review the August result");
  await expect(hud(page)).toContainText(
    "Your grid supplied all of August’s demand.",
  );
  await expect(hud(page)).not.toContainText("first supplied power");
  expect(
    await page.evaluate(() => localStorage.getItem("eventHistoryFilters")),
  ).toBe('["BLACKOUTS"]');
  await expect(nextButton(page, "Show results")).toHaveCount(0);
  await expect(page.locator("#chartForecastSupplyDemand")).toBeVisible();
  const recorded = page.getByText(/^August recorded · .* minimum reserve$/);
  await expect(recorded).toBeInViewport({ ratio: 1 });
  if (test.info().project.use.hasTouch) {
    await expect
      .poll(
        () =>
          recorded.evaluate((caption) => {
            const stickyViewport = caption
              .closest("#insightsPane")
              ?.querySelector(".insightsViewportSticky");
            const { top, left, width, height } =
              caption.getBoundingClientRect();
            const hit = document.elementFromPoint(
              left + width / 2,
              top + height / 2,
            );
            return (
              !!stickyViewport &&
              top >= stickyViewport.getBoundingClientRect().bottom &&
              caption.contains(hit)
            );
          }),
        {
          message: "The pinned date controls leave the August result readable",
        },
      )
      .toBe(true);
    const [progress, practice, back] = await Promise.all([
      hud(page)
        .getByRole("heading", { name: /Chapter 6: Forecasting/ })
        .boundingBox(),
      nextButton(page, "Practice").boundingBox(),
      nextButton(page, "Back").boundingBox(),
    ]);
    expect(progress!.x).toBeGreaterThanOrEqual(practice!.x + practice!.width);
    expect(progress!.x + progress!.width).toBeLessThanOrEqual(back!.x);
  }
  await expect(nextButton(page, "Continue")).toHaveClass(/MuiButton-contained/);
  await expect(
    page.getByRole("button", { name: "pause", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await reviewScreenshot(page, {
    path: test.info().outputPath("tutorial-august-result.png"),
  });
  await next(page, "Practice");
  await expect(hud(page)).toHaveCount(0);
  await expect(
    page.getByRole("dialog", { name: /Chapter complete!/ }),
  ).toHaveCount(0);
  await expect(page.locator("#chartForecastSupplyDemand")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "slow speed", exact: true }),
  ).toBeEnabled();
  await openTutorialChapterMenu(page, "Next chapter");
  const handoff = page.getByRole("dialog", { name: "Start the next chapter?" });
  await expect(page.locator("#chartForecastSupplyDemand")).toBeVisible();
  await reviewScreenshot(handoff, {
    path: test.info().outputPath("campaign-practice-handoff.png"),
    animations: "disabled",
  });
  await handoff.getByRole("button", { name: "Next chapter" }).click();
  await expect(hud(page)).toContainText("Chapter 7: Agreements");
});

async function signValleyAgreement(page: Page) {
  await action(page, "Agreements");
  await page.getByRole("button", { name: "Compare offers" }).click();
  const logo = page
    .getByRole("article", {
      name: "Valley Electric: Long-term supply",
      exact: true,
    })
    .locator("[data-utility-logo]");
  await expect(logo).toBeVisible();
  const supplierLogo = await logo.getAttribute("data-utility-logo");
  expect(supplierLogo).toBeTruthy();
  await page
    .getByRole("button", {
      name: "Review Valley Electric: Long-term supply agreement",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("dialog", {
      name: "Review Valley Electric: Long-term supply agreement",
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Accept agreement", exact: true })
    .click();
  await goal(page, "Open Fleet");
  return supplierLogo;
}

async function openFleetBesideAgreements(page: Page) {
  await action(page, "Fleet");
  await page.getByRole("button", { name: "Pin Fleet" }).click();
  // Expose the heading, chart and Close button even after Agreements opens.
  const title = page.getByRole("heading", { name: "Fleet", exact: true });
  const box = (await title.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 480, y, { steps: 5 });
  await page.mouse.up();
}

test("closing a tool keeps Agreements waiting for Fleet selection", async ({
  page,
}) => {
  await startMission(page, 112);
  const floating = page.viewportSize()!.width >= 900;
  const fleet = page.getByRole("region", { name: "Fleet", exact: true });
  const agreements = page.getByRole("region", {
    name: "Agreements",
    exact: true,
  });
  if (floating) await openFleetBesideAgreements(page);
  await signValleyAgreement(page);
  if (floating) {
    await expect(fleet).toHaveAttribute("data-map-window-front", "false");
    await fleet.getByRole("button", { name: "Close Fleet" }).click();
    await expect(agreements).toHaveAttribute("data-map-window-front", "true");
  } else {
    await agreements.getByRole("button", { name: "Close Agreements" }).click();
  }
  await expect(fleet).toHaveCount(0);
  await goal(page, "Open Fleet");
  await action(page, "Fleet");
  await goal(page, "Read Agreements in Fleet");
});

test("selecting Fleet explains Agreements, then focuses the import clock", async ({
  page,
}) => {
  await startMission(page, 112);
  const floating = page.viewportSize()!.width >= 900;
  const fleet = page.getByRole("region", { name: "Fleet", exact: true });
  if (floating) await openFleetBesideAgreements(page);
  await signValleyAgreement(page);
  if (floating) {
    await expect(fleet).toHaveAttribute("data-map-window-front", "false");
    await fleet.getByRole("heading", { name: "Fleet", exact: true }).click();
  } else {
    await gameAction(page, "Fleet").press("Enter");
  }
  await expect(fleet).toHaveAttribute("data-map-window-front", "true");
  await expect(fleet.locator("#chartSupplyDemand")).toBeVisible();
  await goal(page, "Read Agreements in Fleet");
  await expect(
    fleet.getByRole("region", { name: "Fleet agreements" }),
  ).toHaveClass(/tutorialTarget/);
  await expect(page.locator("#speedChangeButtons")).not.toHaveClass(
    /tutorialTarget/,
  );
  await next(page);
  await goal(page, "Run the clock until your grid imports power");
  await expect(page.locator("#speedChangeButtons")).toHaveClass(
    /tutorialTarget/,
  );
});

test("an open tile keeps Agreements waiting until Fleet is revealed", async ({
  page,
}) => {
  await startMission(page, 112);
  const floating = page.viewportSize()!.width >= 900;
  const fleet = page.getByRole("region", { name: "Fleet", exact: true });
  const closeAgreements = page.getByRole("button", {
    name: "Close Agreements",
    exact: true,
  });
  if (floating) {
    await action(page, "Fleet");
    await fleet.getByRole("button", { name: "Pin Fleet" }).click();
  }
  await signValleyAgreement(page);
  if (!floating) await closeAgreements.click();
  await tutorialMap(page)
    .locator('[data-map-facility="Biomass"][data-owned="true"]')
    .press("Enter");
  const inspector = page.getByRole("dialog", { name: "Biomass", exact: true });
  await expect(inspector).toBeVisible();
  if (floating) {
    await action(page, "Agreements");
    await closeAgreements.click();
    await expect(inspector).toHaveAttribute("data-map-window-front", "true");
    await expect(fleet).toHaveAttribute("data-map-window-front", "false");
  }
  await goal(page, "Open Fleet");
  await page.keyboard.press("Escape");
  await expect(inspector).toHaveCount(0);
  if (!floating) {
    await goal(page, "Open Fleet");
    await action(page, "Fleet");
  }
  await expect(fleet).toHaveAttribute("data-map-window-front", "true");
  await goal(page, "Read Agreements in Fleet");
});

test("company logo selection and keyboard focus remain clear in dark mode @phone @minimum-phone", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem("theme", "dark"));
  await page.goto("/?scenario=116");
  const picker = page.getByRole("combobox", { name: /Logo/ });
  await picker.click();
  await page.getByRole("option", { name: "Sunburst", exact: true }).click();
  await expect(picker).toHaveAccessibleName("Logo: Sunburst");
  const color = page.getByRole("combobox", { name: /Color/ });
  await expect(color).toHaveAccessibleName("Color: Random");
  await expect(color.locator(".utilityColorSwatch")).toHaveCount(0);
  const logoBox = (await picker.boundingBox())!;
  const colorBox = (await color.boundingBox())!;
  expect(colorBox.x).toBeGreaterThanOrEqual(logoBox.x + logoBox.width);
  expect(colorBox.width).toBeCloseTo(logoBox.width, 0);
  expect(colorBox.y).toBeCloseTo(logoBox.y, 0);
  if (page.viewportSize()!.width < 600) {
    const row = (await page.locator(".scenarioStartControls").boundingBox())!;
    expect(logoBox.x).toBeCloseTo(row.x, 0);
    expect(colorBox.x + colorBox.width).toBeCloseTo(row.x + row.width, 0);
  }
  expect(colorBox.x + colorBox.width).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
  const expectCenteredColor = async (selector: string) => {
    await expect(color).toHaveText("");
    const icon = color.locator(selector);
    await expect(icon).toBeVisible();
    const box = (await icon.boundingBox())!;
    const field = (await color.boundingBox())!;
    expect(box.x + box.width / 2).toBeCloseTo(field.x + field.width / 2, 0);
    expect(box.y + box.height / 2).toBeCloseTo(field.y + field.height / 2, 0);
  };
  await expectCenteredColor(".utilityLogoIcon");
  await color.click();
  await expect(page.getByText("Random", { exact: true })).toBeVisible();
  await page.getByText("Uranium", { exact: true }).click();
  await expect(color).toHaveAccessibleName("Color: Uranium");
  await expectCenteredColor(".utilityColorSwatch");
  await expect(picker).toHaveAccessibleName("Logo: Sunburst");
  await reviewScreenshot(page.locator(".utilityPickers"), {
    path: test.info().outputPath("company-logo-selected-dark.png"),
    animations: "disabled",
    scale: "css",
  });

  await picker.focus();
  await page.keyboard.press("Enter");
  const selected = page.getByRole("option", {
    name: "Sunburst",
    exact: true,
  });
  await expect(selected).toBeFocused();
  await expect(selected.locator(".utilityLogoSelected")).toBeVisible();
  await expect(selected).toHaveCSS("outline-style", "solid");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await reviewScreenshot(page, {
    path: test.info().outputPath("company-logo-grid-dark.png"),
    animations: "disabled",
    scale: "css",
  });
});

test("a city name stays centered with its company logo overlapping the left edge @minimum-phone", async ({
  page,
}) => {
  await page.goto("/?scenario=116");
  const picker = page.getByRole("combobox", { name: /Logo/ });
  await expect(picker).toHaveAccessibleName("Logo: Random");
  await expect(picker.locator("svg.utilityLogoIcon")).toBeVisible();
  const field = (await picker.boundingBox())!;
  const icon = (await picker.locator("svg.utilityLogoIcon").boundingBox())!;
  expect(
    Math.abs(icon.x + icon.width / 2 - field.x - field.width / 2),
  ).toBeLessThan(1);
  await picker.click();
  await expect(page.getByRole("option")).toHaveCount(13);
  const logoGrid = page.getByRole("listbox", { name: "Logo" });
  await expect(logoGrid).toHaveCSS("display", "grid");
  expect(
    await logoGrid.evaluate(
      (element) =>
        getComputedStyle(element).gridTemplateColumns.split(" ").length,
    ),
  ).toBe(4);
  const hiddenNames = logoGrid.locator(".utilityLogoName");
  await expect(hiddenNames).toHaveCount(13);
  expect(
    await hiddenNames.evaluateAll((elements) =>
      elements.map((element) => {
        const style = getComputedStyle(element);
        return {
          position: style.position,
          clip: style.clip,
        };
      }),
    ),
  ).toEqual(
    Array(13).fill({
      position: "absolute",
      clip: "rect(0px, 0px, 0px, 0px)",
    }),
  );
  const option = (name: string) =>
    page.getByRole("option", { name, exact: true });
  await option("Random").focus();
  await page.keyboard.press("ArrowDown");
  await expect(option("Bolt")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(option("Flywheel")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(option("Pinesward")).toBeFocused();
  await page.keyboard.press("p");
  await page.keyboard.press("y");
  await expect(option("Pylon")).toBeFocused();
  await reviewScreenshot(page, {
    path: test.info().outputPath("company-logo-grid.png"),
    animations: "disabled",
    scale: "css",
  });
  await option("Sunburst").click();
  await expect(picker).toHaveAccessibleName("Logo: Sunburst");
  await picker.focus();
  await page.keyboard.press("p");
  await page.keyboard.press("y");
  await expect(picker).toHaveAccessibleName("Logo: Pylon");
  await picker.click();
  await option("Sunburst").click();
  await expect(picker).toHaveAccessibleName("Logo: Sunburst");
  await page.getByRole("button", { name: "Start game", exact: true }).click();

  const map = tutorialMap(page);
  await expect(map.locator('canvas[data-renderer="ready"]')).toBeVisible();
  const label = map
    .locator('[data-owned="true"] > strong')
    .filter({ hasText: "Burlington" })
    .first();
  const logo = label.locator('img[data-utility-logo="sunburst"]');
  await expect(label).toHaveText("Burlington");
  await expect(logo).toBeVisible();
  await expect
    .poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  const { cityX, textX, showTop, showBottom, overlap, hangsLeft, gap } =
    await label.evaluate((element) => {
      const rectangle = element.getBoundingClientRect();
      const city = element.parentElement!.getBoundingClientRect();
      const text = element.querySelector("span")!.getBoundingClientRect();
      const badge = element.querySelector("img")!.getBoundingClientRect();
      return {
        cityX: city.x + city.width / 2,
        textX: text.x + text.width / 2,
        showTop: rectangle.top - badge.top,
        showBottom: badge.bottom - rectangle.bottom,
        overlap: badge.right - rectangle.left,
        hangsLeft: rectangle.left - badge.left,
        gap: text.left - badge.right,
      };
    });
  expect(Math.abs(cityX - textX)).toBeLessThan(1);
  expect(showTop).toBeGreaterThan(0);
  expect(showBottom).toBeGreaterThan(0);
  expect(overlap).toBeGreaterThan(0);
  expect(hangsLeft).toBeGreaterThan(overlap);
  expect(gap).toBeCloseTo(2, 0);
  await expect(label).toHaveCSS("border-top-left-radius", "0px");
  await expect(label).toHaveCSS("border-bottom-left-radius", "0px");
});

test("Mission 7 · sign a trade and find live imports in Fleet", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await startMission(page, 112);
  const floating = page.viewportSize()!.width >= 900;
  const fleet = page.getByRole("region", { name: "Fleet", exact: true });
  if (floating) {
    await action(page, "Fleet");
    await page.getByRole("button", { name: "Pin Fleet" }).click();
    await expect(fleet).toHaveAttribute("data-map-window-front", "true");
  }
  const supplierLogo = await signValleyAgreement(page);
  if (floating) {
    await expect(fleet).toHaveAttribute("data-map-window-front", "false");
  } else {
    await expect(fleet).toHaveCount(0);
  }
  await action(page, "Fleet");
  await expect(fleet).toHaveAttribute("data-map-window-front", "true");
  await goal(page, "Read Agreements in Fleet");
  const agreements = fleet.getByRole("region", {
    name: "Fleet agreements",
  });
  const agreementHeading = agreements.locator(".fleetAgreementsHeading");
  const dispatchOrder = agreements.getByRole("list", {
    name: "Agreement dispatch order",
  });
  const rows = dispatchOrder.getByRole("listitem");
  const headings = fleet.locator(".facilitySectionTitle");
  await expect(headings).toHaveText(["Plants & storage", "Agreements"]);
  const matchingStyle = await headings.evaluateAll(([plants, trade]) => {
    const a = getComputedStyle(plants);
    const b = getComputedStyle(trade);
    return (
      a.color === b.color &&
      a.fontSize === b.fontSize &&
      a.fontWeight === b.fontWeight
    );
  });
  expect(matchingStyle).toBe(true);
  // Agreements is now after the plant rows; it remains reachable in the same Fleet scroller.
  await agreementHeading.scrollIntoViewIfNeeded();
  await expect(agreementHeading).toBeInViewport();
  await expect(agreements).toHaveClass(/tutorialTarget/);
  await expect(page.locator("#speedChangeButtons")).not.toHaveClass(
    /tutorialTarget/,
  );
  await next(page);
  await goal(page, "Run the clock until your grid imports power");
  await expect(rows).toHaveCount(3);
  await expect(
    agreements.getByRole("button", {
      name: /^Reorder Valley Electric: Long-term supply,/,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "pause", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#speedChangeButtons")).toHaveClass(
    /tutorialTarget/,
  );
  await expect(page.getByTestId("tutorial-target-ring")).toBeVisible();
  await reviewScreenshot(page, {
    path: test.info().outputPath("tutorial-agreements-clock.png"),
    animations: "disabled",
    scale: "css",
  });
  await page.getByRole("button", { name: "fast speed", exact: true }).click();
  await goal(page, "Read your power flows");
  await expect(
    page.getByRole("button", { name: "pause", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const chart = page.locator("#chartSupplyDemand");
  await expect(
    chart.locator(".chartLegendLabel").getByText("Agreements", { exact: true }),
  ).toBeVisible();
  await expect(dispatchOrder).toHaveClass(/tutorialTarget/);
  await expect(agreementHeading).toContainText(
    /Importing [1-9][\d.]*\s*[kMG]?W/,
  );
  const valley = agreements.getByRole("button", {
    name: /^Reorder Valley Electric: Long-term supply, Importing/,
  });
  await expect(valley).toBeVisible();
  await expect(valley.locator("img")).toHaveAttribute(
    "data-utility-logo",
    supplierLogo!,
  );
  const lastId = (await rows.last().getAttribute("data-rfd-draggable-id"))!;
  const last = rows.and(page.locator(`[data-rfd-draggable-id="${lastId}"]`));
  await expect(last).toBeInViewport({ ratio: 0.9 });
  await expect(rows.first()).toBeInViewport({ ratio: 0.6 });
  await dragFleetRowAbove(
    page,
    last,
    last.getByRole("button"),
    rows.first().getByRole("button"),
    -8, // Leave a final position adjustment for the drop to complete.
  );
  await expect(rows.first()).toHaveAttribute("data-rfd-draggable-id", lastId);
  await expect
    .poll(() =>
      rows
        .first()
        .locator(".outputProgressBar")
        .evaluate((bar) => new DOMMatrix(getComputedStyle(bar).transform).a),
    )
    .toBeGreaterThan(0);
  await reviewScreenshot(agreements, {
    path: test.info().outputPath("fleet-trade-dispatch.png"),
    animations: "disabled",
    scale: "css",
    style: ".snackbar, .tutorialTargetRing { visibility: hidden; }",
  });
  await reviewScreenshot(page, {
    path: test.info().outputPath("tutorial-agreements-fleet.png"),
    animations: "disabled",
    style: ".snackbar { visibility: hidden; }",
  });
  const firstHandle = rows.first().getByRole("button");
  await firstHandle.focus();
  await page.keyboard.press("Space");
  await expect(rows.first()).toHaveClass(/dragging/);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await expect(rows.nth(1)).toHaveAttribute("data-rfd-draggable-id", lastId);
  await next(page, "Finish tutorial");
  await complete(page);
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Next chapter" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Install for later" }),
  ).toHaveCount(0);
});

test("a running solo clock pauses while dragging a trade and resumes at its previous speed", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?scenario=116");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const fleet = await openFleet(page);
  const rows = fleet
    .getByRole("list", { name: "Agreement dispatch order" })
    .getByRole("listitem");
  await expect(rows).toHaveCount(2);
  const id = (await rows.last().getAttribute("data-rfd-draggable-id"))!;
  const dragged = rows.and(page.locator(`[data-rfd-draggable-id="${id}"]`));
  const speed = page.getByRole("button", { name: "normal speed", exact: true });
  const pause = page.getByRole("button", { name: "pause", exact: true });
  const clock = page.locator("#appbar [data-game-minute]");
  const minute = async () =>
    Number(await clock.getAttribute("data-game-minute"));
  const start = await minute();
  await speed.click();
  await expect(speed).toHaveAttribute("aria-pressed", "true");
  await expect.poll(minute).toBeGreaterThan(start);
  let pausedAt: number;
  await dragFleetRowAbove(
    page,
    dragged,
    dragged.getByRole("button"),
    rows.first().getByRole("button"),
    -8,
    async () => {
      await expect(pause).toHaveAttribute("aria-pressed", "true");
      pausedAt = await minute();
    },
  );
  await expect(rows.first()).toHaveAttribute("data-rfd-draggable-id", id);
  await expect(dragged).not.toHaveClass(/dragging/);
  await expect(speed).toHaveAttribute("aria-pressed", "true");
  await expect.poll(minute).toBeGreaterThan(pausedAt!);
});

test("Mission 2 · Escape closes anchored Build before the inspected tile", async ({
  page,
}, info) => {
  test.skip(!!info.project.use.hasTouch, "Desktop map windows");
  await startMission(page, 1);
  await action(page, "Build");
  await goal(page, "Build a gas peaker");
  await tutorialMap(page).locator("[data-map-target]").first().press("Enter");
  const inspector = page.locator(".tileWorkspaceInspector");
  await expect(inspector).toBeVisible();
  await page
    .getByRole("button", {
      name: "Choose sites for Natural Gas Peaker",
      exact: true,
    })
    .press("Enter");
  const project = page.locator(".tileWorkspaceProject");
  await expect(project).toBeVisible();
  await expect(project).not.toHaveAttribute("data-resizable", "true");
  await inspector.press("Escape");
  await test.step("Escape dismisses the tutorial project first", async () => {
    await expect(project).toHaveCount(0);
    await test
      .info()
      .attach("repair-proof:Escape dismisses the tutorial project first", {
        body: "passed",
        contentType: "text/plain",
      });
  });
  await expect(inspector).toBeVisible();
});
