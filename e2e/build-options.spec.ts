import { reviewScreenshot } from "./review-screenshot";
import path from "path";
import { expect, type Page, test } from "./fixtures";
import {
  openBuild,
  reviewBuildProject,
  selectOwnedProjectSite,
  selectTerritoryMapTile,
  returnToTerritoryMap,
  maxMapProjectCapacity,
  setMapProjectCapacity,
  sortBuildCatalog,
  openFleet,
} from "./layout";
import { editSavedGame, readSavedGame, waitForSavedGame } from "./save-fixture";
import { wToSliderTick } from "../src/helpers/BuildSizing";
import { TERRAIN_LABELS } from "../src/data/TerrainLabels";
import {
  regionalMapViews,
  regionalProjectSites,
} from "../src/helpers/RegionalMap";

const theme = "dark";

/**
 * Ordinary land Across the Valley starts with: wired, vacant, and open to any general
 * technology. The board places Burlington's plants from the run's seed, so every run pins it.
 */
async function openingSite(page: Page) {
  const game = await waitForSavedGame(
    page,
    ({ scenarioId }) => scenarioId === 116,
    "the Across the Valley save",
  );
  const [tile] = regionalProjectSites(regionalMapViews(game), {
    name: "Wind",
    fuel: "Wind",
  });
  expect(tile, "connected, vacant land at the start").toBeDefined();
  return tile;
}

async function openSolarCheckout(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("audioEnabled", "false");
    Math.random = () => 0.25;
  });
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const catalog = await openBuild(page);
  await catalog.getByRole("tab", { name: "Generators", exact: true }).click();
  await catalog
    .getByRole("slider", { name: "Generator capacity" })
    .fill(String(wToSliderTick(20e6)));
  const project = await reviewBuildProject(catalog, "Solar");
  await expect(
    project.getByRole("heading", { name: "20MW Solar", exact: true }),
  ).toBeVisible();
  await expect(
    project.getByRole("table", { name: /forecast · Cash purchase/ }),
  ).toBeVisible({ timeout: 15_000 });
  return project;
}

for (const method of ["Cash", "Loan"]) {
  test(`construction ${method} touch hold sinks and only release buys #1129 @phone @minimum-phone`, async ({
    page,
    hasTouch,
  }) => {
    test.skip(!hasTouch, "Requires Chromium touch input");
    test.setTimeout(60_000);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const project = await openSolarCheckout(page);
    const buy = project.getByRole("button", { name: method, exact: true });
    await expect(buy).toBeEnabled();
    await buy.scrollIntoViewIfNeeded();
    const count = (
      await waitForSavedGame(
        page,
        ({ scenarioId }) => scenarioId === 100,
        "the starting fleet",
      )
    ).facilities.length;
    const { x, y, width, height } = (await buy.boundingBox())!;
    const label = buy.getByText(method, { exact: true });
    const restingLabel = (await label.boundingBox())!;
    const restingEdge = await buy.evaluate(
      (button) => getComputedStyle(button).boxShadow,
    );
    const touch = await page.context().newCDPSession(page);
    const touchStart = () =>
      touch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: x + width / 2, y: y + height / 2 }],
      });
    await touchStart();
    try {
      const assertion = "A touch hold changes the payment edge before release";
      await test.step(assertion, async () => {
        await expect
          .poll(
            () => buy.evaluate((button) => getComputedStyle(button).boxShadow),
            { message: assertion, timeout: 1000 },
          )
          .not.toBe(restingEdge);
        const heldEdge = await buy.evaluate(
          (button) => getComputedStyle(button).boxShadow,
        );
        expect(heldEdge).toContain("inset");
        await test.info().attach(`repair-proof:${assertion}`, {
          body: JSON.stringify({ restingEdge, heldEdge }),
          contentType: "application/json",
        });
      });
      await expect
        .poll(async () =>
          Math.round((await label.boundingBox())!.y - restingLabel.y),
        )
        .toBe(2);
      expect((await readSavedGame(page))?.facilities).toHaveLength(count);
    } finally {
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchCancel",
        touchPoints: [],
      });
    }
    await expect(buy).toHaveCSS("box-shadow", restingEdge);
    await expect(buy).toBeEnabled();
    expect((await readSavedGame(page))?.facilities).toHaveLength(count);
    // Keep the finger down through a live 12× update before releasing Cash.
    if (method === "Cash")
      await page.getByRole("button", { name: "fast speed", exact: true }).tap();
    await touchStart();
    if (method === "Cash") {
      const clock = page.getByRole("group", { name: "Game clock" });
      const minute = await clock.getAttribute("data-game-minute");
      await expect(clock).not.toHaveAttribute("data-game-minute", minute!);
      await expect(buy).toHaveAttribute("data-pressed", "true");
    }
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await expect(project).toHaveCount(0);
    const built = await waitForSavedGame(
      page,
      (game) => game.facilities.length > count,
      "the purchased Solar project",
    );
    expect(built.facilities).toHaveLength(count + 1);
  });
}

test("construction payment edge and label use the checkout timing #1129", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const project = await openSolarCheckout(page);
  const cash = project.getByRole("button", { name: "Cash", exact: true });
  const label = cash.getByText("Cash", { exact: true });
  const readDurations = () =>
    Promise.all(
      [cash, label].map((part) =>
        part.evaluate(
          (element) => getComputedStyle(element).transitionDuration,
        ),
      ),
    );
  const assertion = "Checkout lighting and content release over 90 ms";
  await test.step(assertion, async () => {
    const durations = await readDurations();
    expect(durations).toEqual(["0.09s", "0.09s"]);
    await test.info().attach(`repair-proof:${assertion}`, {
      body: JSON.stringify(durations),
      contentType: "application/json",
    });
  });

  const quote = project.locator(".projectQuoteTiming");
  const beforeQuote = await quote.boundingBox();
  const beforeLabel = (await label.boundingBox())!;
  const beforeCount = (
    await waitForSavedGame(
      page,
      ({ scenarioId }) => scenarioId === 100,
      "the starting fleet",
    )
  ).facilities.length;
  // Tab from Cancel so this is keyboard focus even after the catalogue visit.
  await project.getByRole("button", { name: "Cancel", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(cash).toBeFocused();
  await expect(cash).toHaveCSS("outline-style", "solid");
  await page.keyboard.down("Space");
  try {
    expect(await readDurations()).toEqual(["0.045s", "0.045s"]);
    await expect
      .poll(async () =>
        Math.round((await label.boundingBox())!.y - beforeLabel.y),
      )
      .toBe(2);
    expect(await quote.boundingBox()).toEqual(beforeQuote);
    expect((await readSavedGame(page))?.facilities).toHaveLength(beforeCount);
    await page.keyboard.press("Tab");
    await expect(cash).not.toBeFocused();
    await expect.poll(() => label.boundingBox()).toEqual(beforeLabel);
  } finally {
    await page.keyboard.up("Space");
  }
  await expect(project).toBeVisible();
  await cash.focus();
  await page.keyboard.press("Enter");
  await expect(project).toHaveCount(0);
  const built = await waitForSavedGame(
    page,
    (game) => game.facilities.length > beforeCount,
    "the purchased Solar project",
  );
  expect(built.facilities).toHaveLength(beforeCount + 1);
});

test("construction payment rim follows the filled action #1129", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const project = await openSolarCheckout(page);
  const cash = project.getByRole("button", { name: "Cash", exact: true });
  const loan = project.getByRole("button", { name: "Loan", exact: true });
  const readEdge = () =>
    loan.evaluate((button) => getComputedStyle(button).boxShadow);
  const primaryEdge = await cash.evaluate(
    (button) => getComputedStyle(button).boxShadow,
  );
  const assertion = "Outlined Loan has a quieter rim than filled Cash";
  await test.step(assertion, async () => {
    const outlinedEdge = await readEdge();
    expect(outlinedEdge).not.toBe(primaryEdge);
    expect(outlinedEdge).not.toBe("none");
    await test.info().attach(`repair-proof:${assertion}`, {
      body: JSON.stringify({ outlinedEdge, primaryEdge }),
      contentType: "application/json",
    });
  });

  const size = project.getByRole("slider", { name: "Project capacity" });
  await size.press("End");
  await expect(cash).toBeDisabled();
  // Find the largest affordable loan size within the existing slider steps.
  const minimum = Number(await size.getAttribute("aria-valuemin"));
  while (
    (await loan.isDisabled()) &&
    Number(await size.inputValue()) > minimum
  ) {
    await size.press("ArrowLeft");
  }
  await expect(cash).toBeDisabled();
  await expect(loan).toBeEnabled();
  await expect(loan).toHaveCSS("box-shadow", primaryEdge);
  await expect(loan).toHaveCSS("transition-duration", "0s");
});

test("construction payment bevel sinks on hold without buying #1129 @minimum-phone", async ({
  page,
}) => {
  // The edge must still show when content motion is disabled.
  await page.emulateMedia({ reducedMotion: "reduce" });
  test.setTimeout(60_000);
  const project = await openSolarCheckout(page);

  const cash = project.getByRole("button", { name: "Cash", exact: true });
  const loan = project.getByRole("button", { name: "Loan", exact: true });
  const cancel = project.getByRole("button", { name: "Cancel", exact: true });
  for (const button of [cash, loan, cancel]) {
    await expect(button).toBeInViewport();
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await expect(cash).toBeEnabled();
  await cash.hover();
  const quote = project.getByRole("table", {
    name: "Cash and loan comparison",
  });
  const [cashBox, loanBox, cancelBox, quoteBox] = await Promise.all(
    [cash, loan, cancel, quote].map((element) => element.boundingBox()),
  );
  await expect(cash).toHaveCSS("transition-duration", "0s");
  const readEdge = (button = cash) =>
    button.evaluate((element) =>
      [null, "::before", "::after"].map(
        (layer) => getComputedStyle(element, layer).boxShadow,
      ),
    );
  const flat = ["none", "none", "none"];
  // Measure the label text independently of the element that wraps it.
  // The button's own box should stay put while the contents move.
  const measureContent = await cash.evaluateHandle((button) => () => {
    const texts = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
    const label = document.createRange();
    label.selectNodeContents(texts.nextNode()!);
    return [button.querySelector("svg")!, label].map((part) => {
      const { x, y } = part.getBoundingClientRect();
      return { x, y };
    });
  });
  const readContent = () => measureContent.evaluate((measure) => measure());
  const restingEdge = await readEdge();
  const restingContent = await readContent();
  const edgeStep =
    "A held Cash button changes edge lighting even with reduced motion";
  await page.mouse.down();
  try {
    await test.step(edgeStep, async () => {
      await expect
        .poll(readEdge, { message: edgeStep, timeout: 1500 })
        .not.toEqual(restingEdge);
      const heldEdge = await readEdge();
      expect(heldEdge.join(), "The held edge casts inward").toContain("inset");
      await test.info().attach(`repair-proof:${edgeStep}`, {
        body: JSON.stringify({ restingEdge, heldEdge }),
        contentType: "application/json",
      });
    });
    expect(await readContent(), "Reduced motion keeps contents still").toEqual(
      restingContent,
    );
    await expect(cash.locator(".MuiTouchRipple-ripple:visible")).toHaveCount(0);
    await expect(cash).toBeEnabled();
    expect(await cash.boundingBox()).toEqual(cashBox);
    expect(await loan.boundingBox()).toEqual(loanBox);
    expect(await cancel.boundingBox()).toEqual(cancelBox);
    expect(await quote.boundingBox()).toEqual(quoteBox);
  } finally {
    // Releasing outside the target cancels without committing the purchase.
    await page.mouse.move(1, 1);
    await page.mouse.up();
  }
  await expect(project).toBeVisible();
  await expect(cash).toBeEnabled();
  await cash.hover();
  await expect.poll(readEdge).toEqual(restingEdge);

  // A shallow edge lifts both payment actions at rest. Cancel stays flat.
  expect(restingEdge, "Cash is raised at rest").not.toEqual(flat);
  expect(await readEdge(loan), "Loan has a rim at rest").not.toEqual(flat);
  expect(await readEdge(cancel), "Cancel stays flat").toEqual(flat);

  // With motion allowed, only the icon and label sink while held.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await cash.hover();
  const motionRestingBox = await cash.boundingBox();
  const motionRestingContent = await readContent();
  await page.mouse.down();
  try {
    // Sample each animation frame in the page. Resolving Cash over the
    // protocol on every poll can consume the entire hold on a busy runner.
    await test.step("Held icon and label sit 2px lower", async () => {
      const held = await page.waitForFunction(
        ({ measure, resting }) => {
          const offsets = measure().map(({ y }, part) =>
            Math.round(y - resting[part].y),
          );
          return offsets.every((offset) => offset === 2) && offsets;
        },
        { measure: measureContent, resting: motionRestingContent },
        { polling: "raf", timeout: 1500 },
      );
      expect(await held.jsonValue()).toEqual([2, 2]);
    });
    expect(await cash.boundingBox()).toEqual(motionRestingBox);
  } finally {
    await page.mouse.move(1, 1);
    await page.mouse.up();
  }
  await expect(project).toBeVisible();

  // An unaffordable size disables payment, which leaves the button flat.
  await project.getByRole("slider", { name: "Project capacity" }).press("End");
  await expect(cash).toBeDisabled();
  await expect
    .poll(readEdge, { message: "A disabled Cash button stays flat" })
    .toEqual(flat);
});

test("The End of an Era offers slow-start gas baseload", async ({ page }) => {
  await page.goto("/?scenario=102");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await openBuild(page);
  await page.getByRole("tab", { name: "Generators", exact: true }).click();
  const options = page.getByRole("list", { name: "Generator options" });
  const steam = options.locator('[data-build-option="Natural Gas Steam"]');
  const icon = steam.getByRole("img", {
    name: "Natural Gas Steam",
    exact: true,
  });
  await expect(icon).toHaveAttribute("src", "/images/natural gas steam.svg");
  await expect
    .poll(() => icon.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  await expect(steam).toContainText("Steady supply");
  await steam
    .getByRole("button", { name: "Show Natural Gas Steam details" })
    .click();
  await expect(
    steam.getByRole("row", { name: /Ramp up\/down time.*240 min/ }),
  ).toBeVisible();
  await expect(
    options.locator('[data-build-option="Natural Gas Peaker"]'),
  ).toBeVisible();
  await expect(
    options.locator('[data-build-option="Natural Gas CC"]'),
  ).toHaveCount(0);
});

test("ordinary starting land offers general technologies and retains special-site restrictions @minimum-phone", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("theme", "dark");
    localStorage.setItem("audioEnabled", "false");
    Math.random = () => 0.25;
  });
  await page.goto("/?scenario=116");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await returnToTerritoryMap(page);
  const pause = page.getByRole("button", { name: "pause", exact: true });
  if ((await pause.getAttribute("aria-pressed")) !== "true")
    await pause.click();
  const tile = await openingSite(page);
  await selectTerritoryMapTile(page, tile);
  const rail = page.getByRole("complementary", { name: "Build facilities" });
  if (await rail.isVisible()) {
    await expect(rail).toBeFocused();
    const power = rail.getByRole("button", { name: /^Generators:/ });
    await power.click();
    await expect(power).toHaveAttribute("aria-expanded", "true");
    await setMapProjectCapacity(rail, false, "0");
    await expect(power).toHaveAttribute("aria-expanded", "true");
    await expect(
      rail.getByRole("slider", { name: "Generator capacity" }),
    ).toHaveValue("0");
    await page.keyboard.press("Escape");
    for (const name of [
      "Solar",
      "Wind",
      "Oil",
      "Natural Gas Peaker",
      "Natural Gas CC",
      "Biomass",
      "Coal",
    ]) {
      const trigger = rail.getByRole("button", {
        name: `Choose sites for ${name}`,
        exact: true,
      });
      await trigger.focus();
      await expect(trigger).toBeFocused();
      const preview = rail.getByRole("region", {
        name: `${name} technology preview`,
        exact: true,
      });
      await expect(preview.locator(".buildOptionWarning")).toHaveCount(0);
      await expect(preview.getByRole("table")).toBeVisible();
      await expect(
        preview.getByRole("button", { name: "Choose sites", exact: true }),
      ).toHaveCount(0);
      await expect(trigger).toBeEnabled();
    }
    const nuclear = rail.getByRole("button", {
      name: "Choose sites for Nuclear",
      exact: true,
    });
    // Nuclear fits the hill, but the starting budget cannot cover its down payment.
    await expect(nuclear).toBeDisabled();
    await expect(nuclear).not.toHaveAttribute("title");
    await nuclear.hover();
    const nuclearTooltip = page
      .getByRole("tooltip")
      .filter({ hasText: "Nuclear" });
    await expect(nuclearTooltip).toContainText("Not enough cash.");
    await nuclear.focus();
    const nuclearPreview = rail.getByRole("region", {
      name: "Nuclear technology preview",
      exact: true,
    });
    await expect(nuclearPreview.getByRole("table")).toBeVisible();
    await expect(nuclearPreview.locator(".buildOptionWarning")).toHaveText(
      "Not enough cash.",
    );
    await page.keyboard.press("Escape");
    await expect(nuclearPreview).toHaveCount(0);
    await expect(nuclearTooltip).toHaveCount(0);
    await expect(
      rail.getByRole("button", {
        name: "Choose sites for Offshore Wind",
        exact: true,
      }),
    ).toHaveCount(0);
    for (const name of ["Hydro", "Geothermal"]) {
      await rail
        .getByRole("button", { name: `Choose sites for ${name}`, exact: true })
        .hover();
      const preview = rail.getByRole("region", {
        name: `${name} technology preview`,
        exact: true,
      });
      // A global technology preview keeps its details for comparing other sites.
      // It still explains why this technology cannot be built. The regional board has no
      // frontier hydro or geothermal parcels, so the rail reports location availability.
      await expect(preview.locator(".buildOptionWarning")).toHaveText(
        "No sites available",
      );
      await expect(preview.getByRole("table")).toBeVisible();
      await expect(
        preview.getByRole("button", { name: /^Review purchase of/ }),
      ).toHaveCount(0);
    }
    // A buildable and affordable technology can enter review at the connected land.
    await rail
      .getByRole("button", { name: "Choose sites for Solar", exact: true })
      .click();
    const project = page.getByRole("dialog", { name: /^\S+W Solar$/ });
    await expect(project).toBeVisible();
    await expect(
      page.locator(`[data-map-target="${tile.id}"]`),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      project.getByRole("button", { name: "Loan", exact: true }),
    ).toBeEnabled();
    return;
  }
  const panel = page.getByRole("dialog", {
    name: TERRAIN_LABELS[tile.terrain],
    exact: true,
  });
  await expect(panel).toBeVisible();
  await expect(panel).toHaveClass(/tileWorkspaceInspector/);
  await panel.getByRole("button", { name: "Build here", exact: true }).click();
  const build = page.getByRole("region", { name: "Build", exact: true });
  await build.getByRole("slider", { name: "Generator capacity" }).press("Home");
  const options = build.getByRole("list", { name: "Generator options" });
  for (const name of [
    "Solar",
    "Wind",
    "Oil",
    "Natural Gas Peaker",
    "Natural Gas CC",
    "Biomass",
    "Coal",
  ]) {
    await expect(
      options.getByRole("button", {
        name: `Review purchase of ${name}`,
        exact: true,
      }),
    ).toBeEnabled();
  }
  await options
    .getByRole("button", { name: "Review purchase of Nuclear", exact: true })
    .click();
  const nuclear = page.getByRole("dialog", { name: /^\S+W Nuclear$/ });
  await expect(
    nuclear.getByRole("button", { name: "Loan", exact: true }),
  ).toBeDisabled();
  await nuclear.getByRole("button", { name: "Cancel", exact: true }).click();

  await expect
    .poll(async () => (await readSavedGame(page))?.scenarioId)
    .toBe(116);
  const before = (await readSavedGame(page))!;
  await selectTerritoryMapTile(page, tile);
  await panel.getByRole("button", { name: "Build here", exact: true }).click();
  // Burlington has no hydro or geothermal site left to review, so the catalogue
  // offers neither and no project can open on the tile.
  for (const name of ["Hydro", "Geothermal"])
    await expect(
      options.getByRole("button", {
        name: `Review purchase of ${name}`,
        exact: true,
      }),
    ).toBeDisabled();
  await expect(
    page.getByRole("dialog", { name: /^\S+W (Hydro|Geothermal)$/ }),
  ).toHaveCount(0);
  await build.getByRole("button", { name: "Close Build", exact: true }).click();
  expect((await readSavedGame(page))!.facilities).toEqual(before.facilities);

  await returnToTerritoryMap(page);
  await selectTerritoryMapTile(page, tile);
  await panel.getByRole("button", { name: "Build here", exact: true }).click();
  await build
    .getByRole("button", { name: "Review purchase of Solar", exact: true })
    .click();
  const project = page.getByRole("dialog", { name: /^\S+W Solar$/ });
  await expect(project).toBeVisible();
  await expect(
    project.getByText("Expected output", { exact: true }),
  ).toHaveCount(0);
  await expect(project.getByText("Build cost", { exact: true })).toHaveCount(0);
  await expect(
    project.getByRole("button", { name: "Loan", exact: true }),
  ).toBeEnabled();
  await expect(page.locator(`[data-map-target="${tile.id}"]`)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

for (const theme of ["dark"] as const) {
  test(`biomass emissions use explicit mass units in ${theme}`, async ({
    page,
  }, info) => {
    await page.addInitScript((mode) => {
      localStorage.setItem("theme", mode);
      localStorage.setItem("units", "metric");
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await page.goto("/?scenario=100");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    await openBuild(page);
    await page.getByRole("slider").press("Home");
    const card = page.locator(".buildOption").filter({
      has: page.getByRole("button", {
        name: "Select site for Biomass",
        exact: true,
      }),
    });
    await card.getByRole("button", { name: "Show Biomass details" }).click();
    await expect(card.locator(".MuiCollapse-root")).toHaveClass(
      /MuiCollapse-entered/,
    );
    await reviewScreenshot(card.locator(".buildOptionDescription"), {
      path: info.outputPath(`biomass-description-${theme}.png`),
      animations: "disabled",
    });
    const emissions = card.getByRole("row", {
      name: /Lifetime average direct emissions.*1,210kg\/MWh/,
    });
    await emissions.scrollIntoViewIfNeeded();
    await expect(emissions).toBeInViewport();
    await reviewScreenshot(emissions, {
      path: info.outputPath(`biomass-emissions-${theme}.png`),
      animations: "disabled",
    });
    const project = await reviewBuildProject(
      page.getByRole("region", { name: "Build", exact: true }),
      "Biomass",
    );
    await expect(project.getByText("Build cost", { exact: true })).toHaveCount(
      0,
    );
    await expect(
      project.getByText("Expected output", { exact: true }),
    ).toHaveCount(0);
    await expect(project.getByText(/Greenhouse gases/)).toHaveCount(0);
    await expect(
      project.getByText("Online date", { exact: true }),
    ).toBeVisible();
  });
}

test.describe(() => {
  for (const [scenarioId, place] of [
    [103, "Pittsburgh"],
    [108, "Madrid"],
    [116, "Burlington"],
  ] as const) {
    test(`geothermal stays disabled without sites in ${place} in ${theme}`, async ({
      page,
    }, info) => {
      await page.addInitScript((mode) => {
        localStorage.setItem("theme", mode);
        localStorage.setItem("audioEnabled", "false");
        Math.random = () => 0.25;
      }, theme);
      await page.goto(`/?scenario=${scenarioId}`);
      await page
        .getByRole("button", { name: "Start game", exact: true })
        .click();
      if (scenarioId === 116) {
        await returnToTerritoryMap(page);
        const site = await openingSite(page);
        const tile = page.locator(
          `[data-map-target="${site.id}"][data-owned="true"]`,
        );
        await selectTerritoryMapTile(page, site);
        await expect(tile).toBeVisible();
        const rail = page.getByRole("complementary", {
          name: "Build facilities",
        });
        if (await rail.isVisible()) {
          await expect(rail).toBeFocused();
          const trigger = rail.getByRole("button", {
            name: "Choose sites for Geothermal",
            exact: true,
          });
          await expect(trigger).toBeDisabled();
          await trigger.focus();
          const preview = rail.getByRole("region", {
            name: "Geothermal technology preview",
            exact: true,
          });
          const geothermal = preview.locator(
            '[data-build-option="Geothermal"]',
          );
          const warning = preview.locator(".buildOptionWarning");
          await expect(warning).toHaveText("No sites available");
          await expect(
            warning.locator('svg[aria-hidden="true"]'),
          ).toBeVisible();
          expect(
            await warning.evaluate((element) => {
              const range = document.createRange();
              const text = [...element.childNodes].find(
                (node) =>
                  node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
              );
              if (!text) return false;
              range.selectNode(text);
              const bounds = element.getBoundingClientRect();
              const rectangles = [...range.getClientRects()];
              return (
                rectangles.length === 1 && rectangles[0].right <= bounds.right
              );
            }),
          ).toBe(true);
          await expect(geothermal.getByRole("table")).toBeVisible();
          await expect(
            geothermal.getByRole("button", { name: /^Review purchase of/ }),
          ).toHaveCount(0);
          // The fixed desktop icon catalogue has no economic sort. Site restrictions
          // remain visible in its canonical preview; mobile retains the sorted cards.
          await expect(
            page.getByRole("combobox", {
              name: "Sort facilities",
              exact: true,
            }),
          ).toHaveCount(0);
          await expect(geothermal).toBeVisible();
          expect(
            await geothermal.evaluate(
              (element) => element.scrollWidth - element.clientWidth,
            ),
          ).toBeLessThanOrEqual(1);
          await reviewScreenshot(preview, {
            path: info.outputPath(`tile-forbidden-geothermal-${theme}.png`),
            animations: "disabled",
            scale: "css",
          });
          await expect(
            preview.getByRole("button", { name: "Choose sites", exact: true }),
          ).toHaveCount(0);
          return;
        }
        const inspector = page.getByRole("dialog", {
          name: TERRAIN_LABELS[site.terrain],
          exact: true,
        });
        await inspector
          .getByRole("button", { name: "Build here", exact: true })
          .click();
        const options = page.getByRole("list", { name: "Generator options" });
        // Burlington has no geothermal site, so the catalogue offers no review.
        await expect(
          options.getByRole("button", {
            name: "Review purchase of Geothermal",
            exact: true,
          }),
        ).toBeDisabled();
        await expect(
          page.getByRole("dialog", { name: /^\S+W Geothermal$/ }),
        ).toHaveCount(0);
        await reviewScreenshot(page, {
          path: info.outputPath(`tile-forbidden-geothermal-${theme}.png`),
          animations: "disabled",
          scale: "css",
        });
        return;
      }
      await openBuild(page);
      await page.getByRole("tab", { name: "Generators", exact: true }).click();
      const options = page.getByRole("list", { name: "Generator options" });
      const geothermal = options.locator('[data-build-option="Geothermal"]');
      await expect(geothermal).toContainText("No sites available");
      const geothermalReview = geothermal.getByRole("button", {
        name: "Select site for Geothermal",
        exact: true,
      });
      await expect(geothermalReview).toBeDisabled();
      await expect(
        geothermal.getByRole("button", {
          name: "Compare Geothermal",
          exact: true,
        }),
      ).toHaveCount(0);
      // Forecasting temporarily disables review for weather-dependent generators.
      await expect(
        page.getByRole("status").filter({
          hasText: "Calculating output and energy costs…",
        }),
      ).toHaveCount(0);
      for (const order of [
        "Build cost",
        "Build time",
        "Cost per MWh",
        "Emissions",
      ]) {
        await sortBuildCatalog(page, order);
        const ordered = await options
          .locator("[data-build-option]")
          .evaluateAll((cards) =>
            cards.map((card) => ({
              name: card.getAttribute("data-build-option"),
              buildable: !!card.querySelector(
                'button[aria-label^="Select site for"]:not(:disabled)',
              ),
            })),
          );
        // The primary grouping is actual buildability, regardless of the selected
        // economic sort or why a later row is unavailable.
        const firstUnavailable = ordered.findIndex((card) => !card.buildable);
        if (firstUnavailable !== -1)
          expect(
            ordered.slice(firstUnavailable).some((card) => card.buildable),
          ).toBe(false);
        const index = ordered.findIndex((card) => card.name === "Geothermal");
        expect(index).toBeGreaterThanOrEqual(0);
        expect(ordered.slice(0, index).some((card) => card.buildable)).toBe(
          true,
        );
        expect(ordered.slice(index).filter((card) => card.buildable)).toEqual(
          [],
        );
      }
      await geothermal.scrollIntoViewIfNeeded();
      await expect(geothermal).toBeVisible();
      expect(
        await geothermal.evaluate(
          (element) => element.scrollWidth - element.clientWidth,
        ),
      ).toBeLessThanOrEqual(1);
    });
  }

  for (const [category, name] of [
    ["Generators", "Solar"],
    ["Storage", "Lithium Battery"],
  ]) {
    test(`${category} maximum size stays visible after sorting in ${theme} @minimum-phone`, async ({
      page,
    }) => {
      await page.addInitScript((mode) => {
        localStorage.setItem("theme", mode);
        localStorage.setItem("audioEnabled", "false");
      }, theme);
      await page.goto("/?scenario=100");
      await page
        .getByRole("button", { name: "Start game", exact: true })
        .click();
      await expect
        .poll(async () => (await readSavedGame(page))?.scenarioId)
        .toBe(100);
      await editSavedGame(page, (save) => {
        const cash = category === "Storage" ? 1e6 : 20e6;
        save.game.timeline.forEach((tick) => {
          tick.cash = cash;
        });
      });
      await page.reload();
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      const catalog = await openBuild(page);
      await catalog.getByRole("tab", { name: category, exact: true }).click();
      await sortBuildCatalog(page, "Build cost");
      const slider = catalog.getByRole("slider");
      const choice = page.getByRole("button", {
        name: `Select site for ${name}`,
        exact: true,
      });
      await slider.press("End");
      const card = page.locator(".buildOption").filter({ has: choice });
      // Nuclear and pumped hydro exceed the individual Solar and Battery limits.
      const maximum = category === "Storage" ? "20GWh" : "8GW";
      await expect(slider).toHaveAttribute("aria-valuetext", maximum);
      await expect(choice).toBeDisabled();
      await card
        .getByRole("button", { name: `Use max size for ${name}` })
        .click();
      await expect(slider).toHaveAttribute("aria-valuetext", maximum);
      await expect(choice).toBeEnabled();
      // Sorting can leave the card below the fold on a phone; bring it into view the
      // way a player would, then verify its header fits the viewport.
      await card.locator(".MuiCardHeader-root").scrollIntoViewIfNeeded();
      await expect(card.locator(".MuiCardHeader-root")).toBeInViewport({
        ratio: 1,
      });
      await choice.click();
      const project = await selectOwnedProjectSite(page);
      // At the top size the plant itself outgrows the budget on every tile: the full
      // cash purchase is unreachable, and with $1M even a loan cannot start a maximum-size
      // battery. The selected tile's land and connection costs only add to that.
      await expect(
        project.getByRole("button", { name: "Cash", exact: true }),
      ).toBeDisabled();
      if (category === "Storage")
        await expect(
          project.getByRole("button", { name: "Loan", exact: true }),
        ).toBeDisabled();
      await project
        .getByRole("button", { name: "Cancel", exact: true })
        .click();
      // The 1% of demand floor lands on the slider's minimum step and still fits a
      // site; with $20M a 4 MW solar down payment plus any tile's costs stays loanable.
      await openBuild(page);
      await slider.press("Home");
      await expect(slider).toHaveAttribute(
        "aria-valuenow",
        category === "Storage" ? "4" : "3",
      );
      await expect(choice).toBeEnabled();
      await choice.click();
      const smallProject = await selectOwnedProjectSite(page);
      if (category === "Generators")
        await expect(
          smallProject.getByRole("button", { name: "Loan", exact: true }),
        ).toBeEnabled();
    });
  }
});

async function startCompactBuildScenario(page: Page, theme: "light" | "dark") {
  await page.addInitScript((mode) => {
    localStorage.clear();
    localStorage.setItem("theme", mode);
  }, theme);
  await page.goto("/?scenario=103");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await openFleet(page);
}

test.describe(() => {
  test(`generator charts show monthly output in ${theme} @minimum-phone`, async ({
    page,
  }, testInfo) => {
    await startCompactBuildScenario(page, theme);
    await page.locator(".button-buildFacility").click();
    await page.locator(".button-buildGenerator").click();
    const cards = page.locator(".buildOption");
    for (const name of ["Solar", "Hydro"]) {
      const card = cards.filter({
        has: page.getByRole("button", {
          name: `Select site for ${name}`,
          exact: true,
        }),
      });
      const day = card.getByRole("img", {
        name: new RegExp(`^Example output for ${name}:`),
      });
      await expect(day).toBeVisible();
      await expect(day.locator("rect")).toHaveCount(24);
      expect(
        await day.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      const output = card.getByRole("group", { name: /^Typical monthly/ });
      await expect(output).toBeVisible();
      await output.scrollIntoViewIfNeeded();
      const caption = output.locator(".buildOptionOutputCaption");
      const lowCaption = await caption.textContent();
      const chart = output.locator("svg");
      await chart.hover({ position: { x: 0, y: 12 } });
      await expect(caption).toHaveText(/^Jan: \d+(?:\.\d+)?%/);
      const { width, height } = (await chart.boundingBox())!;
      const layout = () =>
        output.evaluate((element) => {
          const parent = element.getBoundingClientRect();
          return ["svg", ".buildOptionOutputCaption"].map((selector) => {
            const rect = element
              .querySelector(selector)!
              .getBoundingClientRect();
            return {
              x: rect.x - parent.x,
              y: rect.y - parent.y,
              width: rect.width,
              height: rect.height,
            };
          });
        });
      const initialLayout = await layout();
      const months = [
        "Jan",
        "Feb",
        "Mar",
        "Apr",
        "May",
        "Jun",
        "Jul",
        "Aug",
        "Sep",
        "Oct",
        "Nov",
        "Dec",
      ];
      for (const [index, month] of months.entries()) {
        // Recheck the live target after scrolling and each React caption update.
        await chart.hover({
          position: {
            x: (index / 11) * (width - 0.1),
            y: height / 2,
          },
        });
        await expect(caption).toHaveText(
          new RegExp(
            `^${month}: \\d+(?:\\.\\d+)?% ${name === "Hydro" ? "of typical water" : "capacity"}$`,
          ),
        );
        await expect(day).toContainText(`${month} day`);
        const other = name === "Solar" ? "Hydro" : "Solar";
        const otherCard = page.locator(`[data-build-option="${other}"]`);
        await expect(
          otherCard.locator(".buildOptionOutputCaption").first(),
        ).toHaveText(new RegExp(`^${month}:`));
        await expect(otherCard.locator(".generatorDay")).toContainText(
          `${month} day`,
        );
        await expect(otherCard.locator(".sparklineMarker")).toHaveAttribute(
          "cx",
          (await output.locator(".sparklineMarker").getAttribute("cx"))!,
        );
        const percentage = Number(
          (await caption.innerText()).match(/: (\d+(?:\.\d+)?)%/)![1],
        );
        expect(percentage).toBe(Number(percentage.toPrecision(2)));
        expect(await layout()).toEqual(initialLayout);
      }
      const textLayout = await caption.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return {
          height: range.getBoundingClientRect().height,
          lineHeight: parseFloat(getComputedStyle(element).lineHeight),
          whiteSpace: getComputedStyle(element).whiteSpace,
        };
      });
      expect(textLayout.height).toBeLessThanOrEqual(textLayout.lineHeight);
      expect(textLayout.whiteSpace).toBe("nowrap");
      if (testInfo.project.use.hasTouch) {
        await chart.tap({ position: { x: 1, y: height / 2 } });
      } else {
        await output.focus();
        await output.press("Home");
      }
      await expect(caption).toHaveText(/^Jan: \d+(?:\.\d+)?%/);
      await reviewScreenshot(card, {
        path: testInfo.outputPath(`${name}-monthly-${theme}.png`),
        animations: "disabled",
      });
      await page.mouse.move(0, 0);
      await output.evaluate((element: HTMLElement) => element.blur());
      await expect(caption).toHaveText(lowCaption!);
    }
  });

  test(`build options remain compact and usable in ${theme} @minimum-phone`, async ({
    page,
  }, testInfo) => {
    await startCompactBuildScenario(page, theme);
    for (const kind of ["Generator", "Storage"]) {
      await page.locator(".button-buildFacility").click();
      await page.locator(`.button-build${kind}`).click();
      const cards = page.locator(".buildOption");
      const catalogTitle = page.locator(".constructionTitle .iconLabel");
      if (await catalogTitle.locator("svg").isVisible()) {
        const gap = await catalogTitle.evaluate((element) => {
          const text = Array.from(element.childNodes).find(
            (node) =>
              node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
          )!;
          const range = document.createRange();
          range.selectNodeContents(text);
          const icon = element.querySelector("svg")!.getBoundingClientRect();
          return range.getBoundingClientRect().x - icon.right;
        });
        expect(gap).toBeCloseTo(8, 0);
      }
      await expect(page.locator(".buildGridEvidence")).toHaveCount(0);
      const first = cards.first();
      await expect(first).toBeVisible();
      await expect(first).not.toContainText("Construction emissions");
      await expect(page.locator("main.base_main")).toHaveCount(1);
      for (const card of await cards.all()) {
        expect(
          await card.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
      }
      const metrics = first.locator(".buildOptionMetrics");
      await expect(metrics).toContainText("Build cost");
      await expect(metrics).toContainText("Build time");
      if (kind === "Storage") {
        await expect(metrics).not.toContainText("Energy capacity");
        await expect(
          metrics.locator(".buildOptionMetric").nth(3),
        ).toContainText("At full power");
        await expect(
          metrics.locator(".buildOptionMetric").nth(4),
        ).toContainText("Efficiency");
        for (const description of await cards
          .locator(".buildOptionDescription")
          .all()) {
          const layout = await description.evaluate((element) => ({
            height:
              element.getBoundingClientRect().height -
              parseFloat(getComputedStyle(element).paddingTop) -
              parseFloat(getComputedStyle(element).paddingBottom),
            line: parseFloat(getComputedStyle(element).lineHeight),
          }));
          expect(layout.height).toBeLessThanOrEqual(layout.line + 1);
        }
      } else {
        await expect(metrics).not.toContainText("Average output over a year");
        const sparklines = page.locator(".buildOptionSparkline svg");
        const detailedCards = cards.filter({
          has: page.locator(".buildOptionMetrics"),
        });
        await expect(sparklines).toHaveCount(await detailedCards.count());
        for (const card of await cards
          .filter({ hasNot: page.locator(".buildOptionMetrics") })
          .all()) {
          await expect(
            card.getByRole("button", { name: /^Select site for/ }),
          ).toBeDisabled();
          await expect(card.locator(".buildOptionSparkline")).toHaveCount(0);
        }
        const strokes = await sparklines.evaluateAll((lines) =>
          lines.map(
            (line) => getComputedStyle(line.querySelector("polyline")!).stroke,
          ),
        );
        expect(strokes.every((stroke) => stroke === strokes[0])).toBe(true);
        expect(strokes[0]).toBe("rgb(185, 201, 221)");
        // Inspect a chart before comparing and sorting, as a player can in this journey.
        const hydroOutput = cards
          .filter({
            has: page.getByRole("button", {
              name: "Select site for Hydro",
              exact: true,
            }),
          })
          .getByRole("group", { name: /^Typical monthly/ });
        const hydroCaption = hydroOutput.locator(".buildOptionOutputCaption");
        const restingCaption = await hydroCaption.innerText();
        if (testInfo.project.use.hasTouch) {
          await hydroOutput.locator("svg").tap({ position: { x: 1, y: 12 } });
        } else {
          await hydroOutput.focus();
          await hydroOutput.press("Home");
        }
        await expect(hydroCaption).toHaveText(/^Jan: \d+(?:\.\d+)?%/);
        await page.mouse.move(0, 0);
        await hydroOutput.evaluate((element: HTMLElement) => element.blur());
        await expect(hydroCaption).toHaveText(restingCaption);
        await first.scrollIntoViewIfNeeded();
        // Metrics reflow at a readable minimum width.
        const cells = await metrics
          .locator(".buildOptionMetric")
          .evaluateAll((els) =>
            els.map((el) => el.getBoundingClientRect().width),
          );
        expect(cells.every((width) => width >= 96)).toBe(true);
      }
      const review = first.getByRole("button", { name: /^Select site for/ });
      const header = first.locator(".MuiCardHeader-root");
      const box = (await first.boundingBox())!;
      expect(box.height).toBeLessThan(kind === "Generator" ? 310 : 390);
      expect((await review.boundingBox())!.height).toBeGreaterThanOrEqual(
        testInfo.project.use.hasTouch ? 44 : 40,
      );
      expect((await header.boundingBox())!.height).toBeLessThan(90);
      if (kind === "Generator") {
        const compare = (await first
          .getByRole("button", { name: /^Compare/ })
          .boundingBox())!;
        const reviewBox = (await review.boundingBox())!;
        // Compare sits with Show details at every width; Review stays the header's one action.
        expect(compare.y).toBeGreaterThan(reviewBox.y + reviewBox.height);
      }
      await reviewScreenshot(page, {
        path: testInfo.outputPath(`${kind}-${theme}.png`),
      });
      if (kind === "Generator") {
        await first.getByRole("button", { name: /^Compare/ }).click();
        await expect(
          page.getByRole("region", { name: "Generator comparison" }),
        ).toContainText("Comparing 1/3");
        await page.getByRole("button", { name: "Clear", exact: true }).click();
        const sort = page.getByRole("combobox", { name: "Sort facilities" });
        if (await sort.isVisible()) {
          await sort.click();
          await page.getByRole("option", { name: "Cost per MWh" }).click();
        } else {
          await page.getByRole("button", { name: /^Sort facilities:/ }).click();
          await page.getByRole("menuitem", { name: "Cost per MWh" }).click();
        }
        await expect(first.locator(".buildOptionMetrics")).toContainText(
          "Cost per MWh",
        );
        const sortedCells = await first
          .locator(".buildOptionMetric")
          .evaluateAll((els) =>
            els.map((el) => el.getBoundingClientRect().width),
          );
        expect(sortedCells).toHaveLength(4);
        await expect(first).not.toContainText("Construction emissions");
        expect(sortedCells.every((width) => width >= 96)).toBe(true);
        expect(
          await first.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
      }
      // Sorting can change the first card. Keep the detail/purchase flow tied to
      // Hydro and choose a size that exceeds the local sites before using the shortcut.
      const detailCard =
        kind === "Generator"
          ? cards.filter({
              has: page.getByRole("button", {
                name: "Select site for Hydro",
                exact: true,
              }),
            })
          : first;
      const detailReview = detailCard.getByRole("button", {
        name: /^Select site for/,
      });
      if (kind === "Generator") {
        const build = page.getByRole("region", { name: "Build", exact: true });
        // Resize Hydro independently of the much larger generator ceiling.
        await maxMapProjectCapacity(build, false);
        await expect(page.getByRole("slider")).toHaveAttribute(
          "aria-valuetext",
          "8GW",
        );
        await detailCard
          .getByRole("button", { name: "Use max size for Hydro" })
          .click();
        await expect(page.getByRole("slider")).toHaveAttribute(
          "aria-valuetext",
          "8GW",
        );
        await expect(detailCard.locator(".MuiCardHeader-root")).toBeInViewport({
          ratio: 1,
        });
        await expect(detailCard).not.toContainText("Plant:");
      }
      await expect(detailReview).toBeEnabled();
      await detailCard.getByRole("button", { name: /Show .* details/ }).click();
      await expect(detailCard.locator(".buildOptionDescription")).toBeVisible();
      const properties = detailCard.getByRole("table");
      await expect(properties).toBeVisible();
      for (const row of await properties.getByRole("row").all()) {
        await expect(row.locator(":scope > *")).toHaveCount(2);
        const help = row.getByRole("button");
        if (await help.count()) {
          const cells = await row.locator(":scope > *").all();
          await expect(cells[0].getByRole("button")).toBeVisible();
          await expect(row).toHaveCSS("cursor", "help");
        }
      }
      if (kind === "Storage") {
        await expect(
          properties.getByRole("row", { name: /Efficiency/ }),
        ).toHaveCount(0);
      }
      await expect(
        detailCard.getByText("Construction emissions", { exact: true }),
      ).toBeVisible();
      // Wait for the disclosure to finish growing before scrolling its last row.
      await expect(detailCard.locator(".MuiCollapse-root")).toHaveClass(
        /MuiCollapse-entered/,
      );
      await detailCard
        .getByText("Construction emissions", { exact: true })
        .scrollIntoViewIfNeeded();
      await expect(
        detailCard.getByText("Construction emissions", { exact: true }),
      ).toBeInViewport();
      await reviewScreenshot(page, {
        path: testInfo.outputPath(`${kind}-details-${theme}.png`),
        animations: "disabled",
      });
      if (
        process.env.REVIEW_SCREENSHOT_DIR &&
        ["desktop-chromium", "mobile-390px"].includes(testInfo.project.name)
      ) {
        await detailCard.scrollIntoViewIfNeeded();
        await page.screenshot({
          path: path.join(
            process.env.REVIEW_SCREENSHOT_DIR,
            `${kind}-details-${theme}-${testInfo.project.name}.png`,
          ),
          animations: "disabled",
        });
      }
      await detailReview.click();
      let project =
        kind === "Generator"
          ? page.getByRole("dialog", { name: "50MW Hydro", exact: true })
          : await selectOwnedProjectSite(page);
      if (kind === "Generator") {
        const racine = regionalMapViews((await readSavedGame(page))!).find(
          (view) => view.tile.hydroSiteId === "racine-us",
        )!.tile;
        await expect(project).toBeVisible();
        await selectTerritoryMapTile(
          page,
          racine,
          page.getByRole("region", { name: "Regional map workspace" }),
        );
        project = page.getByRole("dialog", {
          name: "50MW Hydro + Connection",
          exact: true,
        });
        await expect(project).toBeVisible();
        await expect(project.locator(".projectSiteEstimate")).toContainText(
          "to connect",
        );
        await expect(project.getByText("Site max")).toHaveCount(0);
      }
      await expect(project.locator(".projectOutput")).toHaveCount(0);
      await expect(
        project.locator(".projectCandidateScroll .projectFacts"),
      ).toHaveCount(0);
      await expect(project.locator(".projectQuoteTiming")).toContainText(
        "Online date",
      );
      const comparison = project.getByRole("table", {
        name: "Cash and loan comparison",
      });
      const size = project.locator(".projectSize");
      const capacity = size.getByText(/^[\d,.]+[kMGT]W(?:h)?$/);
      const slider = size.locator(".MuiSlider-root");
      const value = (await capacity.boundingBox())!;
      const track = (await slider.boundingBox())!;
      const date = (await project
        .locator(".projectQuoteTiming")
        .boundingBox())!;
      expect(value.y + value.height).toBeLessThanOrEqual(date.y);
      expect(value.x + value.width).toBeLessThan(track.x);
      expect(track.x + track.width).toBeGreaterThan(date.x + date.width - 24);
      const payment = comparison
        .getByRole("row", { name: /^Monthly payment/ })
        .getByRole("cell")
        .last();
      for (const property of [
        "font-size",
        "font-weight",
        "font-variant-numeric",
        "color",
      ]) {
        await expect(capacity).toHaveCSS(
          property,
          await payment.evaluate(
            (el, key) => getComputedStyle(el).getPropertyValue(key),
            property,
          ),
        );
      }
      await expect(
        comparison
          .getByRole("row", { name: /^Due now/ })
          .getByRole("cell")
          .first(),
      ).toHaveText(/^\$[\d,.]+[kMBT]?$/);
      await expect(
        project.getByRole("button", { name: "Loan", exact: true }),
      ).toHaveAccessibleDescription(/^\d+\.\d+%\/yr · \d+ yr/);
      await expect(
        comparison.getByRole("rowheader", { name: "Total", exact: true }),
      ).toBeVisible();
      for (const name of ["Cash", "Loan", "Cancel"]) {
        const button = project.getByRole("button", { name, exact: true });
        await expect(button).toBeInViewport({ ratio: 1 });
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      expect(
        await project
          .locator(".projectCandidateScroll")
          .evaluate((element) => element.scrollWidth - element.clientWidth),
      ).toBeLessThanOrEqual(1);
      await reviewScreenshot(project, {
        path: testInfo.outputPath(`${kind}-purchase-${theme}.png`),
      });
      await project
        .getByRole("button", { name: "Cancel", exact: true })
        .click();
      await expect(project).toHaveCount(0);
      await expect(cards).toHaveCount(0);
    }
  });
});

for (const theme of ["light"] as const) {
  test(`battery metrics in ${theme}`, async ({ page }, testInfo) => {
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
    }, theme);
    await page.goto("/?scenario=100");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    await openFleet(page);
    await page.locator(".button-buildFacility").click();
    await page.locator(".button-buildStorage").click();
    const battery = page.locator(".buildOption").filter({
      has: page.getByRole("button", {
        name: /^(Show|Hide) Lithium Battery details$/,
      }),
    });
    await page
      .getByRole("slider", { name: "Storage capacity" })
      .fill(String(wToSliderTick(200e6)));
    await expect(battery).toBeVisible();
    await expect(page.locator("main.base_main")).toHaveCount(1);
    await expect(battery.locator(".buildOptionMetrics")).toContainText("4 hr");
    await expect(battery.locator(".buildOptionMetrics")).toContainText("50MW");
    await expect(battery.locator(".buildOptionMetrics")).not.toContainText(
      "Energy capacity",
    );
    await expect(
      battery
        .locator(".buildOptionMetrics")
        .locator(".buildOptionMetric")
        .nth(3),
    ).toContainText("At full power");
    await expect(
      battery
        .locator(".buildOptionMetrics")
        .locator(".buildOptionMetric")
        .nth(4),
    ).toHaveText("Efficiency85%");
    expect(
      await battery.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await reviewScreenshot(page, {
      path: testInfo.outputPath(`Storage-modern-${theme}.png`),
    });
    await battery
      .getByRole("button", { name: "Show Lithium Battery details" })
      .click();
    await expect(battery.getByRole("row", { name: /Efficiency/ })).toHaveCount(
      0,
    );
    const lossHelp = battery
      .getByRole("row", { name: /Stored energy lost per hour/ })
      .getByRole("button");
    await expect(lossHelp).toHaveAccessibleName(
      "What is stored energy lost per hour?",
    );
    await expect(battery).not.toContainText(
      "Full-power duration assumes a full charge",
    );
    await expect(
      battery.getByRole("row", { name: /Stored energy lost per hour/ }),
    ).toContainText("0.01%");
    await battery
      .getByRole("button", { name: "Hide Lithium Battery details" })
      .click();
    await page.getByRole("slider").focus();
    await page.getByRole("slider").press("End");
    const slider = page.getByRole("slider");
    await expect(slider).toHaveAttribute("aria-valuetext", "20GWh");
    await expect(
      page.getByRole("button", { name: "Select site for Pumped Hydro" }),
    ).toBeEnabled();
    await battery
      .getByRole("button", { name: "Use max size for Lithium Battery" })
      .click();
    await expect(slider).toHaveAttribute("aria-valuetext", "20GWh");
    await expect(battery.locator(".buildOptionWarning")).toHaveCount(0);
    expect(
      await battery.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await reviewScreenshot(page, {
      path: testInfo.outputPath(`Storage-max-size-${theme}.png`),
    });
    await expect(battery.locator(".MuiCardHeader-root")).toBeInViewport({
      ratio: 1,
    });
    await expect(
      battery.getByRole("button", {
        name: "Select site for Lithium Battery",
      }),
    ).toBeEnabled();
  });
}

for (const theme of ["dark"] as const) {
  test(`iron-air purchase from 2030 in ${theme}`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
      localStorage.setItem(
        "plays",
        JSON.stringify({
          plays: [
            { scenarioId: 0, timesPlayed: 1, date: new Date().toString() },
          ],
        }),
      );
    }, theme);
    await page.goto("/");
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await page
      .getByRole("button", { name: "View Custom Game details" })
      .click();
    const year = page.getByRole("combobox", { name: "Starting year" });
    await year.click();
    await page.getByRole("option", { name: "2030", exact: true }).click();
    await page
      .locator("#topbar")
      .getByRole("button", { name: "Start", exact: true })
      .click();
    await expect(page.locator("#appbar:visible").first()).toBeVisible();
    const build = await openBuild(page);
    await build.getByRole("tab", { name: "Storage", exact: true }).click();
    // The starting size follows the generated fleet. Select a 1 GWh / 10 MW project.
    const storageWh = 1_000_000_000;
    const size = build.getByRole("slider");
    await size.fill(String(wToSliderTick(storageWh)));
    await expect(size).toHaveAccessibleName("Storage capacity");
    await expect(size).toHaveAttribute("aria-valuetext", "1GWh");
    const ironAir = page.locator(".buildOption").filter({
      has: page.getByRole("button", {
        name: /^(Show|Hide) Iron-Air Battery details$/,
      }),
    });
    await expect(ironAir).toBeVisible();
    await expect(ironAir.locator(".buildOptionMetrics")).toContainText(
      "100 hr",
    );
    await expect(ironAir.locator(".buildOptionMetrics")).toContainText("10MW");
    await expect(
      ironAir
        .locator(".buildOptionMetrics")
        .locator(".buildOptionMetric")
        .nth(3),
    ).toContainText("At full power");
    await expect(
      ironAir
        .locator(".buildOptionMetrics")
        .locator(".buildOptionMetric")
        .nth(4),
    ).toHaveText("Efficiency43%");
    await reviewScreenshot(page, {
      path: testInfo.outputPath(`Storage-iron-air-${theme}.png`),
      animations: "disabled",
    });
    await ironAir
      .getByRole("button", {
        name: "Show Iron-Air Battery details",
        exact: true,
      })
      .click();
    await expect(ironAir.getByRole("row", { name: /^Fixed/ })).toBeVisible();
    await expect(ironAir.getByRole("row", { name: /Efficiency/ })).toHaveCount(
      0,
    );
    expect(
      await ironAir.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    const project = await reviewBuildProject(build, "Iron-Air Battery");
    await expect(
      project.getByRole("heading", {
        name: "10MW Iron-Air Battery",
        exact: true,
      }),
    ).toBeVisible();
    await project.getByRole("button", { name: "Cash", exact: true }).click();
    await expect(project).toHaveCount(0);
    await expect
      .poll(async () =>
        (await readSavedGame(page))?.facilities.some(
          (facility) =>
            facility.name === "Iron-Air Battery" &&
            facility.peakWh === storageWh,
        ),
      )
      .toBe(true);
  });
}

for (const theme of ["dark"] as const) {
  test(`solar purchase offers only trackers in ${theme}`, async ({
    page,
  }, info) => {
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await page.goto("/?scenario=108");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    const build = await openBuild(page);
    await build.getByRole("tab", { name: "Generators", exact: true }).click();
    await build
      .getByRole("slider", { name: "Generator capacity" })
      .press("Home");
    const dialog = await reviewBuildProject(build, "Solar");
    await expect(dialog.getByRole("checkbox")).toHaveCount(1);
    const option = dialog.getByRole("checkbox", { name: /^Solar trackers/ });
    await expect(option).not.toBeChecked();
    await option.check();
    await expect(option).toBeChecked();
    if (
      process.env.REVIEW_SCREENSHOT_DIR &&
      info.project.name === "desktop-chromium"
    ) {
      await dialog.screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `solar-build-options-${info.project.name}.png`,
        ),
        animations: "disabled",
      });
    }
    await dialog
      .getByRole("button", { name: "Close project", exact: true })
      .click();
  });
}

test("facility icon rings match the artwork in Build", async ({ page }) => {
  await page.goto("/?scenario=111");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const build = await openBuild(page);
  for (const [name, color] of Object.entries({
    Oil: "rgb(189, 189, 189)",
    Wind: "rgb(0, 150, 136)",
    Hydro: "rgb(64, 196, 255)",
  })) {
    await expect(
      build.locator(`[data-build-option="${name}"] .MuiAvatar-root`),
    ).toHaveCSS("background-color", color);
  }
});
