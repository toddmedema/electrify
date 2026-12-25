import { expect, Page, test, type TestInfo } from "./fixtures";
import type { GameType } from "../src/Types";
import path from "path";
import { expectDialogToFit } from "./dialog-layout";
import { readSavedGame, readSaveRecords } from "./save-fixture";
import { openBuild } from "./layout";

const theme = "dark";

const setupHeading = (page: Page) =>
  page.getByRole("heading", {
    name: "Explore data center growth",
    exact: true,
  });
const startButton = (page: Page) =>
  page.getByRole("button", { name: "Start exploring", exact: true });

async function savedGame(page: Page): Promise<GameType | undefined> {
  return readSavedGame(page);
}

async function ready(page: Page) {
  await expect(setupHeading(page)).toBeVisible();
  const location = page.getByRole("combobox", {
    name: "Select a city",
    exact: true,
  });
  if (!(await location.inputValue())) {
    await location.fill("San Francisco");
    await page.getByRole("option", { name: /San Francisco/ }).click();
  }
  await expect(startButton(page)).toBeEnabled({ timeout: 60000 });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("audioEnabled", "false");
  });
});

test("the landing page opens a prepared current-year grid and supports browser history", async ({
  page,
}, testInfo) => {
  test.setTimeout(120000);
  await page.goto("/about.html");
  for (const panel of await page.locator(".panel--community").all()) {
    const bounds = (await panel.boundingBox())!;
    const button = (await panel.locator(".button").boundingBox())!;
    expect(button.x + button.width / 2).toBeCloseTo(
      bounds.x + bounds.width / 2,
      0,
    );
  }
  const reviewDir = process.env.REVIEW_SCREENSHOT_DIR;
  if (reviewDir && testInfo.project.name === "desktop-chromium") {
    await page.setViewportSize({ width: 1280, height: 1400 });
    const panels = page.locator(".panel--community");
    await panels
      .first()
      .evaluate((element) =>
        element.scrollIntoView({ block: "start", behavior: "instant" }),
      );
    await page.evaluate(() =>
      window.scrollBy({ top: -96, behavior: "instant" }),
    );
    const first = (await panels.first().boundingBox())!;
    const last = (await panels.last().boundingBox())!;
    await page.screenshot({
      path: path.join(reviewDir, "about-community-actions.png"),
      clip: {
        x: first.x,
        y: first.y,
        width: first.width,
        height: last.y + last.height - first.y,
      },
      animations: "disabled",
    });
    await page.setViewportSize({ width: 1280, height: 800 });
  }
  await page
    .getByRole("link", { name: "Explore data centers and your grid" })
    .click();
  await page.getByRole("link", { name: "Explore the impact" }).last().click();
  await expect(page).toHaveURL(/dataCenters=1/);
  await expect(startButton(page)).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Start year" })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("combobox", { name: "Data centers open" }),
  ).toHaveCount(0);
  await ready(page);
  await expect(page.getByText("Resume your current save?")).toHaveCount(0);
  const search = await page
    .getByRole("combobox", { name: "Select a city", exact: true })
    .boundingBox();
  const nearest = await page
    .getByRole("button", { name: "Find nearest city", exact: true })
    .boundingBox();
  expect(nearest!.x).toBeGreaterThan(search!.x + search!.width);
  expect(
    Math.abs(nearest!.y + nearest!.height / 2 - search!.y - search!.height / 2),
  ).toBeLessThan(4);
  const startYear = await page
    .getByRole("combobox", { name: "Start year", exact: true })
    .boundingBox();
  const openYear = await page
    .getByRole("combobox", { name: "Data centers open", exact: true })
    .boundingBox();
  expect(openYear!.x).toBeGreaterThan(startYear!.x + startYear!.width);
  expect(Math.abs(openYear!.y - startYear!.y)).toBeLessThan(2);
  await expect(
    page.getByRole("group", { name: "Playable locations map", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".dataCenterSetupContent")).toContainText(
    String(new Date().getFullYear()),
  );
  await expect(
    page.getByRole("textbox", { name: "Seed", exact: true }),
  ).toHaveCount(0);
  await page.reload();
  await ready(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/data-centers\.html$/);
  await page.goForward();
  await ready(page);

  {
    const start = (await startButton(page).boundingBox())!;
    const content = (await page
      .locator(".dataCenterSetupContent")
      .boundingBox())!;
    const header = (await page.locator(".screenHeaderBar").boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(header.width).toBeCloseTo(viewport.width, 0);
    expect(header.x).toBeCloseTo(0, 0);
    const body = page.locator(
      ".base_main:not([inert]) > .screenPage > .scrollable",
    );
    const inset = await body.evaluate((element) => {
      const style = getComputedStyle(element);
      const left = parseFloat(style.paddingLeft);
      const right = parseFloat(style.paddingRight);
      return {
        x: element.getBoundingClientRect().x + left,
        width: element.clientWidth - left - right,
      };
    });
    expect(content.x).toBeCloseTo(inset.x, 0);
    expect(content.width).toBeCloseTo(inset.width, 0);
    const summary = (await page
      .locator(".dataCenterSetupSummary")
      .boundingBox())!;
    if (page.viewportSize()!.width >= 700)
      expect(start.y).toBeGreaterThanOrEqual(summary.y + summary.height);
    expect(
      Math.abs(start.x + start.width - (content.x + content.width)),
    ).toBeLessThan(2);
    const gridSize = page.locator(".dataCenterSetupGridSize");
    const power = (await page
      .getByRole("slider", { name: "Power needed" })
      .boundingBox())!;
    const gridSummary = (await gridSize.locator("summary").boundingBox())!;
    const assumptions = page
      .locator(".dataCenterSetupAssumptions")
      .filter({ has: page.locator("summary", { hasText: "Assumptions" }) });
    expect(gridSummary.y).toBeGreaterThan(power.y + power.height);
    expect((await assumptions.boundingBox())!.y).toBeGreaterThan(gridSummary.y);
    await gridSize.locator("summary").click();
    await expect(gridSize.locator("input")).toHaveCount(0);
    await expect(gridSize.getByRole("link")).toBeVisible();
    await expect(startButton(page)).toBeEnabled();
    const reviewDir = process.env.REVIEW_SCREENSHOT_DIR;
    if (
      reviewDir &&
      ["desktop-chromium", "mobile-390px"].includes(testInfo.project.name)
    ) {
      await gridSize.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(reviewDir, `setup-${testInfo.project.name}.png`),
        animations: "disabled",
      });
    }
    await gridSize.locator("summary").click();
    await assumptions.locator("summary").click();
    await expect(assumptions.locator("dt")).toHaveText([
      "Demand",
      "Power mix",
      "Starting plants",
    ]);
    await assumptions.locator("summary").click();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      ),
    ).toBeLessThanOrEqual(1);
    expect(
      await page
        .locator(".dataCenterSetupContent")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await setupHeading(page).click();
    await page.screenshot({
      path: testInfo.outputPath(`data-center-setup-${theme}.png`),
      fullPage: true,
    });
    await page
      .locator(".screenDataCenterSetup > .scrollable")
      .evaluate((element) => (element.scrollTop = element.scrollHeight));
    await expect(startButton(page)).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: testInfo.outputPath(`data-center-controls-${theme}.png`),
      fullPage: true,
    });
  }
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page).toHaveURL(/\/data-centers\.html$/);
});

for (const theme of ["light"] as const) {
  test(`power controls and disclosures form a readable keyboard-accessible group in ${theme} mode`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript(
      (mode) => localStorage.setItem("theme", mode),
      theme,
    );
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/?dataCenters=1");
    await ready(page);

    const section = page.getByRole("region", {
      name: "How much extra power?",
    });
    const grid = section.locator(".dataCenterSetupGridSize");
    const gridSummary = grid.locator("summary");
    const assumptions = section.locator("details").filter({
      has: page.locator("summary", { hasText: "Assumptions" }),
    });
    const assumptionsSummary = assumptions.locator("summary");
    const gridBounds = (await gridSummary.boundingBox())!;
    const assumptionsBounds = (await assumptionsSummary.boundingBox())!;
    // These are consecutive rows in one settings group, with equal hit areas.
    expect(
      assumptionsBounds.y - (gridBounds.y + gridBounds.height),
    ).toBeLessThanOrEqual(1);
    expect(assumptionsBounds.height).toBeCloseTo(gridBounds.height, 0);
    const minTarget = testInfo.project.name.startsWith("mobile") ? 44 : 40;
    expect(gridBounds.height).toBeGreaterThanOrEqual(minTarget);

    const slider = page.getByRole("slider", { name: "Power needed" });
    await slider.focus();
    const sliderOffset = () =>
      slider.evaluate(
        (el) =>
          el.getBoundingClientRect().top -
          el.closest("section")!.getBoundingClientRect().top,
      );
    const initialOffset = await sliderOffset();
    await slider.press("Home");
    await expect(slider).toHaveAttribute("aria-valuetext", "0MW");
    expect(await sliderOffset()).toBeCloseTo(initialOffset, 0);
    await slider.press("End");
    await expect(slider).toHaveAttribute("aria-valuetext", "10GW");
    expect(await sliderOffset()).toBeCloseTo(initialOffset, 0);
    await expect(startButton(page)).toBeEnabled();

    await gridSummary.focus();
    await gridSummary.press("Enter");
    const source = grid.getByRole("link");
    await expect(source).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(source).toBeFocused();
    await gridSummary.focus();
    await gridSummary.press("Space");
    await expect(source).not.toBeVisible();

    await assumptionsSummary.focus();
    await assumptionsSummary.press("Enter");
    await expect(assumptions.locator("dt")).toHaveText([
      "Demand",
      "Power mix",
      "Starting plants",
    ]);
    await expect(assumptions.getByRole("table")).toBeVisible();
    expect(
      await section.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await assumptionsSummary.press("Space");
    await expect(assumptions.getByRole("table")).not.toBeVisible();

    await gridSummary.focus();
    await gridSummary.press("Enter");
    await expect(gridSummary).toContainText("accounts");
    expect(
      await gridSummary.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
  });
}

test("Start exploring stays above map controls at 200% on a short phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.addInitScript(() => localStorage.setItem("interfaceScale", "2"));
  await page.goto("/?dataCenters=1");
  await ready(page);
  await startButton(page).click({ timeout: 5000 });
  await page.getByRole("button", { name: "Start tour", exact: true }).click();
  await page.locator("#buildNav").click();
  const tour = page.locator("[data-data-center-guide] .tutorialHud");
  await expect(
    tour.getByRole("heading", { name: "Step 2 of 8" }),
  ).toBeVisible();
  const body = tour.locator(".tutorialHudBody");
  await expect(body).toBeInViewport({ ratio: 1 });
  const visibleHeight = await body.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    return element.scrollTop > 0 ? element.clientHeight : 0;
  });
  expect(visibleHeight).toBeGreaterThanOrEqual(64);
  await expect(tour.getByRole("button", { name: "Exit tour" })).toBeInViewport({
    ratio: 1,
  });
});

test("the first-time tour opens real tools and preserves the chosen grid", async ({
  page,
}, testInfo) => {
  await runFirstTour(page, testInfo);
});

test("the first-time tour keeps its counter and actions at 150% on a narrow phone", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 360, height: 1000 });
  await page.addInitScript(() => localStorage.setItem("interfaceScale", "1.5"));
  await runFirstTour(page, testInfo);
});

async function runFirstTour(page: Page, testInfo: TestInfo) {
  test.setTimeout(120000);
  const theme = testInfo.project.name === "mobile-390px" ? "dark" : "light";
  await page.addInitScript(
    (mode) => localStorage.setItem("theme", mode),
    theme,
  );
  await page.emulateMedia({ colorScheme: theme });
  await page.goto("/data-centers.html");
  await page
    .locator(".topnav")
    .getByRole("link", { name: "Open simulator" })
    .click();
  await expect(page).toHaveURL(/dataCenters=1/);
  await ready(page);
  const reviewDir = process.env.REVIEW_SCREENSHOT_DIR;
  if (reviewDir && testInfo.project.name === "desktop-chromium") {
    await page.screenshot({
      path: path.join(reviewDir, "data-center-setup-desktop.png"),
      animations: "disabled",
    });
  }
  await startButton(page).click();
  const intro = page.getByRole("dialog", { name: "New to Electrify?" });
  await expect(intro).toBeVisible({ timeout: 30000 });
  await expectDialogToFit(intro);
  const before = (await savedGame(page))!;
  expect(before.inGame).toBe(true);
  expect(before.speed).toBe("PAUSED");
  // Focus the dialog itself so Space tests the game shortcut without activating a button.
  await intro.focus();
  await expect(intro).toBeFocused();
  for (const key of ["1", "3", "Space", "q", "w", "g", "?"])
    await page.keyboard.press(key);
  await expect(intro).toBeVisible();
  expect(await savedGame(page)).toEqual(before);
  await intro.getByRole("button", { name: "Start tour" }).click();
  await expect(
    page.getByRole("region", { name: "Regional map workspace", exact: true }),
  ).toBeVisible();
  const tour = page.locator("[data-data-center-guide] .tutorialHud");
  const step = async (number: number) => {
    await expect(
      tour.getByRole("heading", { name: `Step ${number} of 8`, exact: true }),
    ).toBeVisible();
    await expectDialogToFit(tour);
    await expect(
      tour.getByRole("button", { name: "Exit tour", exact: true }),
    ).toBeInViewport({ ratio: 1 });
  };
  await step(1);
  await expect(tour).toContainText("100MW");
  // Reuse the standard HUD: its highlighted controls advance on their actual clicks.
  await expect(page.locator("#buildNav")).toHaveClass(/tutorialTarget/);
  await expect(page.locator(".tutorialTargetRing").first()).toBeVisible();
  const build = await openBuild(page);
  await step(2);
  await expect(
    build.getByRole("tab", { name: "Generators", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  if (reviewDir && testInfo.project.name === "desktop-chromium") {
    await tour.screenshot({
      path: path.join(reviewDir, "data-center-guide-desktop.png"),
      animations: "disabled",
    });
  }
  await tour.getByRole("button", { name: "Back", exact: true }).click();
  await step(1);
  await expect(build).toBeHidden();
  await tour.getByRole("button", { name: "Next", exact: true }).click();
  await step(2);
  await build.getByRole("tab", { name: "Storage", exact: true }).click();
  await step(3);
  await page.locator("#programsNav").click();
  await step(4);
  await expect(build).toBeHidden();
  const programs = page.getByRole("region", { name: "Programs", exact: true });
  await expect(
    programs.getByRole("slider", {
      name: "The rate you charge for electricity generation",
    }),
  ).toBeVisible();
  // Clicking a speed control during the tour must not advance the simulation.
  await page.getByRole("button", { name: "slow speed", exact: true }).click();
  await expect.poll(async () => (await savedGame(page))?.speed).toBe("PAUSED");
  await expect(
    programs.getByRole("button", { name: /Efficiency rebates/ }),
  ).toHaveClass(/tutorialTarget/);
  await programs.getByRole("button", { name: /Efficiency rebates/ }).click();
  await step(5);
  await expect(
    programs.getByRole("region", { name: "Program details" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tour).toBeVisible();
  await expect(
    programs.getByRole("region", { name: "Customer programs" }),
  ).toBeVisible();
  if (reviewDir && testInfo.project.name === "mobile-390px") {
    await tour.screenshot({
      path: path.join(reviewDir, "data-center-guide-mobile.png"),
      animations: "disabled",
    });
  }
  await page.locator("#insightsNav").click();
  await step(6);
  await expect(
    page.getByRole("combobox", { name: "Insight preset" }),
  ).toBeVisible();
  await page.locator("#eventsNav").click();
  await step(7);
  await expect(
    page.getByRole("region", { name: "Events", exact: true }),
  ).toBeVisible();
  await page.locator("#scenarioNav").click();
  await step(8);
  await expect(
    page.getByRole("region", { name: "Scenario", exact: true }),
  ).toBeVisible();
  await tour.getByRole("button", { name: "Finish tour", exact: true }).click();
  await expect(tour).toBeHidden();
  const after = (await savedGame(page))!;
  expect(after).toEqual({
    ...before,
    eventLogReadThroughId: after.eventLogReadThroughId,
  });
  await page
    .locator("#appbar:visible")
    .getByRole("button", { name: "slow speed", exact: true })
    .first()
    .click();
  await expect
    .poll(async () => (await savedGame(page))?.date.minute)
    .toBeGreaterThan(before.date.minute);
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.locator("#appbar:visible").first()).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "New to Electrify?" }),
  ).toHaveCount(0);
}

test("ignoring first-time tips prevents another offer", async ({
  page,
}, testInfo) => {
  test.setTimeout(120000);
  await page.goto("/?dataCenters=1");
  await ready(page);
  await startButton(page).click();
  const guide = page.getByRole("dialog", { name: "New to Electrify?" });
  await expect(guide).toBeVisible({ timeout: 30000 });
  await page.keyboard.press("Escape");
  await expect(guide).toBeHidden();
  const before = await savedGame(page);
  expect(before?.speed).toBe("PAUSED");
  await page.goto("/?dataCenters=1");
  await expect(page.getByText("Resume your current save?")).toBeVisible();
  await ready(page);
  const reviewDir = process.env.REVIEW_SCREENSHOT_DIR;
  if (reviewDir) {
    const mobile = testInfo.project.name === "mobile-390px";
    if (!mobile) await page.setViewportSize({ width: 1600, height: 1100 });
    else {
      await page.evaluate(() => localStorage.setItem("theme", "dark"));
      await page.emulateMedia({ colorScheme: "dark" });
      await page.reload();
      await ready(page);
    }
    await page
      .locator(".scrollable")
      .evaluate((element) => (element.scrollTop = 0));
    await page.screenshot({
      path: path.join(
        reviewDir,
        `setup-resume-${mobile ? "mobile" : "desktop"}.png`,
      ),
      animations: "disabled",
    });
  }
  await expect(setupHeading(page)).toBeVisible();
  await page.getByRole("button", { name: "Resume game", exact: true }).click();
  await expect(page).not.toHaveURL(/dataCenters/);
  await expect(page.locator("#appbar:visible").first()).toBeVisible({
    timeout: 30000,
  });
  expect(await savedGame(page)).toEqual(before);
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.locator("#appbar:visible").first()).toBeVisible();
  expect(await savedGame(page)).toEqual(before);
  await page.goto("/?dataCenters=1");
  await ready(page);
  await startButton(page).click();
  await expect(page.locator("#appbar:visible").first()).toBeVisible({
    timeout: 30000,
  });
  await expect(guide).toHaveCount(0);
});

test("nearest location uses browser permission and keeps manual selection available when denied", async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(120000);
  await context.setGeolocation({ latitude: 40.44, longitude: -79.99 });
  await context.grantPermissions(["geolocation"]);
  await page.goto("/?dataCenters=1");
  await ready(page);
  await page.getByRole("button", { name: "Find nearest city" }).click();
  await expect(
    page.getByRole("combobox", { name: "Select a city" }),
  ).toHaveValue(/Pittsburgh/);
  await expect(page.getByText(/Closest available city:/)).toHaveCount(0);
  await ready(page);
  await page.screenshot({
    path: testInfo.outputPath("nearest-location-success.png"),
    fullPage: true,
  });
  await page
    .locator(
      ".dataCenterSetupSummary .dataCenterSetupAssumptions:not(.dataCenterSetupGridSize) summary",
    )
    .click();
  await page
    .locator(
      ".dataCenterSetupSummary .dataCenterSetupAssumptions:not(.dataCenterSetupGridSize)",
    )
    .evaluate((element) => element.scrollIntoView({ block: "start" }));
  await page.screenshot({
    path: testInfo.outputPath("data-center-assumptions.png"),
    fullPage: true,
  });

  await context.clearPermissions();
  await page.addInitScript(() => {
    Object.defineProperty(navigator.geolocation, "getCurrentPosition", {
      configurable: true,
      value: (_success: PositionCallback, failure: PositionErrorCallback) =>
        failure({
          code: 1,
          message: "Permission denied",
          PERMISSION_DENIED: 1,
          POSITION_UNAVAILABLE: 2,
          TIMEOUT: 3,
        }),
    });
  });
  await page.reload();
  await ready(page);
  await page.getByRole("button", { name: "Find nearest city" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Location permission" }),
  ).toContainText("Search for a city or use the map.");
  await page.screenshot({
    path: testInfo.outputPath("nearest-location-denied.png"),
    fullPage: true,
  });
  const city = page.getByRole("combobox", { name: "Select a city" });
  await city.fill("Pittsburgh");
  await page.getByRole("option", { name: /Pittsburgh/ }).click();
  await expect(city).not.toBeFocused();
  await ready(page);
  await expect(city).toHaveValue(/Pittsburgh/);
});

test("location changes prepare a populated grid and launching keeps its data-center load", async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.goto("/?dataCenters=1");
  await ready(page);
  const location = page.getByRole("combobox", {
    name: "Select a city",
    exact: true,
  });
  await location.fill("Pittsburgh");
  await page.getByRole("option", { name: /Pittsburgh/ }).click();
  await expect(location).not.toBeFocused();
  await ready(page);
  await page
    .getByRole("combobox", { name: "Start year", exact: true })
    .selectOption("2030");
  await expect(startButton(page)).toBeEnabled({ timeout: 60000 });
  await page
    .getByRole("combobox", { name: "Data centers open", exact: true })
    .selectOption("2035");
  const power = page.getByRole("slider", { name: "Power needed", exact: true });
  await expect(power).toHaveAttribute("aria-valuetext", "100MW");
  await power.press("End");
  await expect(power).toHaveAttribute("aria-valuetext", "10GW");
  await power.press("Home");
  await expect(power).toHaveAttribute("aria-valuetext", "0MW");
  await power.press("ArrowRight");
  await expect(power).toHaveAttribute("aria-valuetext", "10MW");
  for (let tick = 9; tick < 20; tick += 1) await power.press("ArrowRight");
  await expect(power).toHaveAttribute("aria-valuetext", "300MW");
  await startButton(page).click();
  await expect(page.locator("#appbar:visible").first()).toBeVisible({
    timeout: 30000,
  });
  await expect
    .poll(async () => (await savedGame(page))?.customScenario?.locationId)
    .toBe("PIT");
  const game = (await savedGame(page))!;
  expect(game.startingYear).toBe(2030);
  expect(game.customScenario?.startingCustomers).toBeGreaterThan(0);
  expect(game.customScenario?.facilities.length).toBeGreaterThan(1);
  expect(game.customScenario?.loadAdditions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        demandType: "Data Centers",
        startsYear: 2035,
        peakW: 300000000,
      }),
    ]),
  );
  await expect(page).not.toHaveURL(/dataCenters/);
});

test("baseline comparison keeps the same starting assumptions and protects an existing save", async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.goto("/?dataCenters=1");
  await ready(page);
  await startButton(page).click();
  await expect(page.locator("#appbar:visible").first()).toBeVisible({
    timeout: 30000,
  });
  await expect
    .poll(async () => (await savedGame(page))?.customScenario?.locationId)
    .toBeTruthy();
  const growth = (await savedGame(page))!;
  await page.goto("/?dataCenters=1");
  await ready(page);
  const originalRecords = await readSaveRecords(page);
  await page
    .getByRole("slider", { name: "Power needed", exact: true })
    .press("Home");
  await startButton(page).click();
  await expect(page.locator("#appbar:visible").first()).toBeVisible({
    timeout: 30000,
  });
  await expect
    .poll(async () => (await savedGame(page))?.customScenario?.locationId)
    .toBeTruthy();
  const baseline = (await savedGame(page))!;
  const records = await readSaveRecords(page);
  expect(records).toHaveLength(originalRecords.length + 1);
  expect(
    records.find(
      (record) => record.metadata.id === originalRecords[0].metadata.id,
    )?.save,
  ).toEqual(originalRecords[0].save);
  expect(baseline.seed).toBe(growth.seed);
  expect(baseline.startingYear).toBe(growth.startingYear);
  expect(baseline.customScenario?.facilities).toEqual(
    growth.customScenario?.facilities,
  );
  expect(baseline.customScenario?.startingCustomers).toBe(
    growth.customScenario?.startingCustomers,
  );
  expect(baseline.customScenario?.durationMonths).toBe(
    growth.customScenario?.durationMonths,
  );
  expect(baseline.loadAdditions[0]).toMatchObject({
    peakW: 0,
    supplementsBackground: true,
  });
  expect(baseline.timeline[0].demandByType).toEqual(
    growth.timeline[0].demandByType,
  );
  expect(baseline.timeline[0].demandByType["Data Centers"]).toBeGreaterThan(0);
});

for (const [city, accounts, energy, territory] of [
  ["Austin", 575087, "14.5", "Austin Energy"],
  ["Seattle", 513504, "8.94", "Seattle City Light"],
  ["Dallas", 4111000, "173", "Oncor"],
] as const) {
  test(`landing-page defaults preserve researched ${city} background and a marginal campus`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(120000);
    await page.goto("/data-centers.html");
    await page.getByRole("link", { name: "Explore the impact" }).last().click();
    await expect(setupHeading(page)).toBeVisible();
    await page
      .getByRole("combobox", { name: "Select a city", exact: true })
      .fill(city);
    await page.getByRole("option", { name: new RegExp(city) }).click();
    await expect(startButton(page)).toBeEnabled({ timeout: 60000 });
    await expect(
      page.getByRole("slider", { name: "Power needed" }),
    ).toHaveAttribute("aria-valuetext", "100MW");
    const grid = page.locator(".dataCenterSetupGridSize");
    await grid.locator("summary").click();
    await expect(grid).toContainText(accounts.toLocaleString("en-US"));
    await expect(grid).toContainText(territory);
    const assumptions = page.locator(".dataCenterSetupAssumptions").filter({
      has: page.locator("summary", {
        hasText: "Assumptions",
      }),
    });
    await assumptions.locator("summary").click();
    await expect(assumptions).toContainText(`${energy} TWh`);
    await expect(assumptions).toContainText(
      "Published totals include existing data centers",
    );
    const reviewDir = process.env.REVIEW_SCREENSHOT_DIR;
    if (
      reviewDir &&
      city === "Austin" &&
      testInfo.project.name === "desktop-chromium"
    ) {
      await grid.locator("summary").click();
      await page.screenshot({
        path: path.join(reviewDir, "data-center-austin-desktop.png"),
        fullPage: true,
        animations: "disabled",
      });
    }
    await startButton(page).click();
    await expect(page.locator("#appbar:visible").first()).toBeVisible({
      timeout: 30000,
    });
    const game = (await savedGame(page))!;
    expect(game.customScenario?.startingCustomers).toBe(accounts);
    expect(game.loadAdditions[0]).toMatchObject({
      peakW: 100000000,
      loadFactor: 1,
      supplementsBackground: true,
    });
    expect(game.timeline[0].demandByType["Data Centers"]).toBeGreaterThan(0);
    expect(game.demandShapeExponent).toBeGreaterThan(0);
  });
}
