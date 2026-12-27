import { reviewScreenshot } from "./review-screenshot";
import path from "path";
import { expect, Locator, Page, test } from "./fixtures";
import { TICK_MS } from "../src/Constants";
import { openAvailableInterties, openBuild, openFleet } from "./layout";
import { editSavedGame, readSavedGame } from "./save-fixture";
import { getDateFromMinute } from "../src/helpers/DateTime";

declare global {
  interface Window {
    __surplusLabels?: Array<{ x: number; y: number; width: number }>;
  }
}

for (const theme of ["dark"] as const) {
  test(`unused surplus stays unfilled and directly labeled in ${theme}`, async ({
    page,
  }, info) => {
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
      window.__surplusLabels = [];
      const fillText = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (
        text,
        x,
        y,
        maxWidth,
      ) {
        if (
          text === "Unused surplus" &&
          this.canvas.closest("#chartSupplyDemand")
        ) {
          window.__surplusLabels!.push({
            x,
            y,
            width: this.measureText(text).width,
          });
        }
        if (maxWidth === undefined) fillText.call(this, text, x, y);
        else fillText.call(this, text, x, y, maxWidth);
      };
    }, theme);
    await page.goto("/?scenario=108");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    await expect.poll(async () => !!(await readSavedGame(page))).toBe(true);
    // A broad daytime surplus fits its label even at 360 px. Its complete load includes
    // both charging and exports, and the 3 PM boundary exercises history and forecast.
    await editSavedGame(page, (save) => {
      save.game.speed = "PAUSED";
      save.game.date = getDateFromMinute(900, save.game.startingYear);
      save.game.timeline.forEach((tick) => {
        const hour = (tick.minute % 1440) / 60;
        const solar = Math.max(0, 1 - Math.abs(hour - 12) / 9) * 350e6;
        tick.supplyByFuel = { Sun: solar, Coal: 600e6 };
        tick.storageDischargeW = 0;
        tick.importedW = 0;
        tick.demandW = 300e6;
        tick.storageChargeW = 25e6;
        tick.exportedW = 75e6;
        tick.supplyW = solar + 500e6;
      });
    });
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const pane = page.locator(".facilities:visible");
    await openFleet(page);
    const chart = pane.locator("#chartSupplyDemand");
    await expect(chart.getByRole("img")).toHaveAccessibleName(
      /Unfilled gaps .* unused surplus/,
    );
    await page.evaluate(() => document.fonts.ready);
    await expect
      .poll(() => page.evaluate(() => window.__surplusLabels!.length))
      .toBeGreaterThan(0);
    const pixels = await chart.evaluate((element) => {
      const canvas = element.querySelector("canvas")!;
      const plot = element.querySelector(".u-over")!.getBoundingClientRect();
      const bounds = canvas.getBoundingClientRect();
      const scale = canvas.width / bounds.width;
      const sample = (fractionY: number) => {
        const x = Math.round(
          (plot.left - bounds.left + plot.width * 0.25) * scale,
        );
        const y = Math.round(
          (plot.top - bounds.top + plot.height * fractionY) * scale,
        );
        const data = canvas
          .getContext("2d")!
          .getImageData(x - 3, y - 3, 7, 7).data;
        let painted = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i] > 0) painted++;
        return painted / 49;
      };
      return {
        surplus: sample(0.45),
        allocation: sample(0.64),
        generation: sample(0.82),
      };
    });
    // These interior samples avoid all boundaries and label text. Sparse grid pixels may
    // remain in the gap; the source tint and allocation patterns stay filled below load.
    expect(pixels.surplus).toBeLessThan(0.3);
    expect(pixels.allocation).toBeGreaterThan(0.9);
    expect(pixels.generation).toBeGreaterThan(0.9);
    await page.mouse.move(0, 0);
    await chart.scrollIntoViewIfNeeded();
    await expect(page.getByText("Loading")).toHaveCount(0);
    await expect(
      page.locator('[class*="-exit-active"], [class*="-enter-active"]'),
    ).toHaveCount(0);
    await reviewScreenshot(chart, {
      path: info.outputPath(`surplus-${theme}.png`),
    });
  });
}

async function advanceWithinFirstDay(page: Page) {
  // Let pending layout settle, then drive actual reducer frames on one controlled clock.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 200);
  const speed = page.locator("#appbar:visible");
  await speed
    .getByRole("button", { name: "normal speed", exact: true })
    .first()
    .click();
  await page.clock.runFor(60 * TICK_MS.NORMAL);
  await speed
    .getByRole("button", { name: "pause", exact: true })
    .first()
    .click();
  // A single flushed read avoids pausing/resuming gameplay on every progress poll.
  const game = (await readSavedGame(page))!;
  expect(game.seed).toBe(0.25 * 2 ** 32);
  expect(game.date.monthsElapsed).toBe(0);
  expect(game.date.minute).toBeGreaterThanOrEqual(720);
  expect(game.date.minute).toBeLessThan(1440);
  // Gameplay is paused; let UI timers such as toast dismissal run normally again.
  await page.clock.resume();
  return game;
}

for (const theme of ["light"] as const) {
  test(`day and night follow the plot's time axis in ${theme}`, async ({
    page,
  }, info) => {
    if (info.project.name === "desktop-chromium")
      await page.setViewportSize({ width: 1500, height: 800 });
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await page.goto("/?scenario=108");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    const pane = page.locator(".facilities:visible");
    await openFleet(page);
    const chart = pane.locator("#chartSupplyDemand");
    const ribbon = chart.locator(".dayNightRibbon");
    await expect(ribbon).toBeVisible();
    await expect(ribbon).toHaveAttribute("aria-hidden", "true");
    await expect(ribbon).toHaveCSS("background-image", /linear-gradient/);
    await expect(chart.getByLabel("Current weather")).toHaveCount(0);
    await expect(ribbon.locator('[data-phase="day"] svg')).toHaveCount(1);
    await expect(ribbon.locator('[data-phase="night"] svg')).toHaveCount(2);
    await expect(chart.getByRole("button")).toHaveCount(0);
    await expect(chart.getByRole("img")).toHaveAccessibleName(
      /Day\/night ribbon: Night .*Daylight/,
    );

    const aligned = async () => {
      const plot = (await chart.locator(".u-over").boundingBox())!;
      const band = (await ribbon.boundingBox())!;
      const bounds = (await chart.boundingBox())!;
      expect(Math.abs(band.x - plot.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(band.width - plot.width)).toBeLessThanOrEqual(1);
      expect(band.y).toBeGreaterThan(plot.y + plot.height + 12);
      expect(band.y + band.height).toBeLessThanOrEqual(
        bounds.y + bounds.height,
      );
      const segments = await ribbon.locator("[data-phase]").all();
      const first = (await segments[0].boundingBox())!;
      const last = (await segments[segments.length - 1].boundingBox())!;
      expect(Math.abs(first.x - band.x)).toBeLessThanOrEqual(1);
      expect(
        Math.abs(last.x + last.width - band.x - band.width),
      ).toBeLessThanOrEqual(1);
    };
    await expect(aligned).toPass();
    const image = chart.getByRole("img");
    await image.focus();
    await image.press("Home");
    await expect(chart.locator(".chartTooltip")).toContainText("Total supply:");
    await expect(chart.locator(".chartTooltip")).toContainText("Weather:");
    await expect(chart.locator(".chartTooltip")).not.toContainText(
      /sunrise|solar noon|sunset/i,
    );
    await image.press("Escape");
    await page.mouse.move(0, 0);
    // Clear the keyboard focus ring for the review image.
    await image.evaluate((element) => (element as HTMLElement).blur());
    await page.evaluate(() => document.fonts.ready);
    if (process.env.REVIEW_SCREENSHOT_DIR) {
      await page.screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `day-night-${info.project.name}-${theme}.png`,
        ),
        animations: "disabled",
      });
    }
    if (info.project.name === "desktop-chromium") {
      const plot = chart.locator(".uplot");
      const wideHeight = await plot.evaluate(
        (node) => node.getBoundingClientRect().height,
      );
      for (const width of [390, 768, 1299, 1330, 1500]) {
        await page.setViewportSize({ width, height: 800 });
        await openFleet(page);
        await expect(aligned).toPass();
        await expect(plot).toHaveCSS("height", `${wideHeight}px`);
      }
      const build = await openBuild(page);
      await expect(build).toBeVisible();
      await expect(
        build.getByRole("list", { name: "Generator options", exact: true }),
      ).toBeVisible();
      await build
        .getByRole("button", { name: "Close Build", exact: true })
        .click();
      await openFleet(page);
      await page.getByRole("button", { name: "Pin Fleet" }).click();
      await page.locator("#insightsNav").click();
      await expect(page.locator(".gameToolPanel:visible")).toHaveCount(2);
      for (const name of ["Fleet", "Insights"])
        await expect(
          page.getByRole("region", { name, exact: true }),
        ).toBeVisible();
      await expect(aligned).toPass();
    }
  });
}

// Start with enough cash for a real Portugal intertie purchase before testing dispatch.
async function fundPortugalIntertie(page: Page) {
  await expect
    .poll(async () => (await readSavedGame(page))?.scenarioId)
    .toBe(108);
  await editSavedGame(page, ({ game }) => {
    game.speed = "PAUSED";
    for (const tick of game.timeline) tick.cash = 180e6;
  });
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
}

async function expectTooltipFontWeights(tooltip: Locator) {
  await expect(tooltip.getByText(/^Demand:/)).toHaveCSS("font-weight", "400");
  await expect(tooltip.getByText(/^Total supply:/)).toHaveCSS(
    "font-weight",
    "600",
  );
  await expect(tooltip.getByText(/^Total load:/)).toHaveCSS(
    "font-weight",
    "600",
  );
}

for (const theme of ["light"] as const) {
  test(`storage and complete demand remain compact and inspectable in ${theme} @phone`, async ({
    page,
  }, info) => {
    await page.clock.install();
    await page.addInitScript((mode) => {
      localStorage.clear();
      // Pin the new run before any timeline is generated.
      Math.random = () => 0.25;
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await page.goto("/?scenario=108");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    await fundPortugalIntertie(page);
    const pane = page.locator(".facilities:visible");
    await openFleet(page);
    await openAvailableInterties(page);
    await page
      .getByRole("button", {
        name: "Review purchase of Portugal intertie",
        exact: true,
      })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Pay cash", exact: true })
      .click();
    // Complete the purchased connection, then let the real reducer dispatch every flow.
    await editSavedGame(page, (save) => {
      save.game.transmission!.lines[0].yearsToBuildLeft = 0;
    });
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await openFleet(page);
    await pane
      .getByRole("button", { name: "Inspect Natural Gas CC", exact: true })
      .click();
    await pane
      .getByRole("button", { name: "Pause Natural Gas CC", exact: true })
      .click();
    await pane
      .getByRole("button", { name: "Inspect Natural Gas CC", exact: true })
      .click();
    const game = await advanceWithinFirstDay(page);
    const speed = page.locator("#appbar:visible");
    const charging = game.timeline.findIndex(
      (tick) => (tick.storageChargeW || 0) > 0,
    );
    const discharging = game.timeline.findIndex(
      (tick) => (tick.storageDischargeW || 0) > 0,
    );
    const exporting = game.timeline.findIndex(
      (tick) => (tick.exportedW || 0) > 0,
    );
    expect(charging).toBeGreaterThanOrEqual(0);
    expect(discharging).toBeGreaterThanOrEqual(0);
    expect(exporting).toBeGreaterThanOrEqual(0);
    const chart = pane.locator("#chartSupplyDemand");
    const image = chart.getByRole("img");
    await expect(chart.getByText("Storage", { exact: true })).toBeVisible();
    await expect(chart.getByText("Agreements", { exact: true })).toBeVisible();
    await expect(
      chart.getByText("Variable (solar, wind)", { exact: true }),
    ).toBeVisible();
    await expect(
      chart.getByText("Dispatchable (coal, gas…)", { exact: true }),
    ).toBeVisible();
    await expect(chart.locator(".chartLegendItem")).toHaveCount(5);
    await expect(chart.locator(".chartLegendItem").first()).toHaveText(
      "Demand",
    );
    await expect(chart.locator(".chartLegendSwatch-hatch")).toHaveCount(1);
    await expect(
      chart.locator(".chartLegend circle, .chartLegend rect"),
    ).toHaveCount(0);
    await expect(chart.locator(".chartPointDetails")).toHaveCount(0);
    await image.focus();
    const selectPoint = async (index: number) => {
      const fromEnd = index > (game.timeline.length - 1) / 2;
      await image.press(fromEnd ? "End" : "Home");
      const steps = fromEnd ? game.timeline.length - 1 - index : index;
      for (let i = 0; i < steps; i++)
        await image.press(fromEnd ? "ArrowLeft" : "ArrowRight");
    };
    await selectPoint(charging);
    const details = chart.locator(".chartTooltip");
    const columns = details.locator(".chartTooltipValues > div");
    await expect(columns.last()).toContainText("Storage:");
    await expect(columns.last()).toContainText("Demand:");
    const time = details.locator(":scope > div").first();
    const firstTime = await time.textContent();
    await image.press("ArrowRight");
    await expect(time).not.toHaveText(firstTime!);
    await selectPoint(exporting);
    await expect(details).toContainText("Agreements:");
    await selectPoint(discharging);
    await expect(columns.first()).toContainText("Storage:");
    await image.press("End");
    await image.press("Escape");
    await expect(details).toBeHidden();
    const plot = chart.locator(".u-over");
    const bounds = (await plot.boundingBox())!;
    if (info.project.use.hasTouch) {
      await plot.tap({ position: { x: bounds.width * 0.8, y: 8 } });
    } else {
      await plot.click({ position: { x: bounds.width * 0.8, y: 8 } });
    }
    await expect(chart.locator(".chartPointDetails")).toHaveCount(0);
    await image.focus();
    await image.press("Home");
    // Touch compatibility events may leave the plot after keyboard selection. Exercise the
    // real uPlot handler in that order, rather than depending on the browser to race this run.
    await plot.dispatchEvent("mouseleave");
    await expect(
      details,
      "pointer leave must preserve keyboard selection",
    ).toBeVisible();
    const selectedTime = await time.textContent();
    const grid = details.locator(".chartTooltipValues");
    const keyboardColumns = await grid.evaluate(
      (el) => getComputedStyle(el).gridTemplateColumns,
    );
    await expect(chart.getByRole("status")).toContainText(selectedTime!);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(details).toContainText("Total supply:");
    await expect(details).toContainText("Total load:");
    const totals = details.locator("strong");
    await expect(totals).toHaveCount(2);
    expect(
      await details.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await reviewScreenshot(details, {
      path: info.outputPath(`storage-details-${theme}.png`),
    });
    await reviewScreenshot(chart, {
      path: info.outputPath(`keyboard-selection-${theme}.png`),
    });
    // Expanded keyboard details cover the plot's middle on phones. Return to a genuinely
    // exposed plot edge after review captures have potentially scrolled the chart.
    await plot.scrollIntoViewIfNeeded();
    // The seeded shortage can leave a transient notice over the phone chart.
    await page.mouse.move(0, 0);
    await expect(
      page.locator(".gameNotification").getByRole("button", {
        name: "View blackouts",
        exact: true,
      }),
    ).toBeHidden();
    const pointer = await plot.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const position = { x: bounds.width - 2, y: 2 };
      return {
        position,
        exposed:
          document.elementFromPoint(
            bounds.x + position.x,
            bounds.y + position.y,
          ) === element,
      };
    });
    expect(pointer.exposed, "pointer takeover starts on the plot").toBe(true);
    await plot.hover({ position: pointer.position });
    await expect(chart.getByRole("status")).toBeEmpty();
    await expect(time).not.toHaveText(selectedTime!);
    await image.press("Home");
    await expect(details).toBeVisible();
    await expect(details).toHaveCSS("pointer-events", "auto");
    await expect(grid).toHaveCSS("grid-template-columns", keyboardColumns);
    await image.press("Escape");
    await expect(details).toBeHidden();
    await expect(chart.getByRole("status")).toBeEmpty();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    // Blur also releases keyboard ownership, so the next hover can inspect another point.
    await image.press("Home");
    await expect(details).toBeVisible();
    await speed
      .getByRole("button", { name: "normal speed", exact: true })
      .first()
      .focus();
    await expect(details).toBeHidden();
    await expect(chart.getByRole("status")).toBeEmpty();
    // Inspect both edges without obscuring the plot or clipping the breakdown.
    await chart.scrollIntoViewIfNeeded();
    const hoverBounds = (await plot.boundingBox())!;
    const chartBounds = (await image.boundingBox())!;
    let previousHoverTime: string | null = null;
    for (const [x, y] of [
      [1, 1],
      [hoverBounds.width - 1, hoverBounds.height - 1],
    ]) {
      await page.mouse.move(hoverBounds.x + x, hoverBounds.y + y);
      const tooltip = chart.locator(".chartTooltip");
      await expect(tooltip).toBeVisible();
      await expect(tooltip).not.toContainText(/sunrise|solar noon|sunset/i);
      const hoverTime = tooltip.locator(":scope > div").first();
      if (previousHoverTime)
        await expect(hoverTime).not.toHaveText(previousHoverTime);
      previousHoverTime = await hoverTime.textContent();
      const tip = (await tooltip.boundingBox())!;
      expect(tip.x).toBeGreaterThanOrEqual(chartBounds.x - 1);
      expect(tip.y).toBeGreaterThanOrEqual(hoverBounds.y + hoverBounds.height);
      expect(tip.x + tip.width).toBeLessThanOrEqual(
        chartBounds.x + chartBounds.width + 1,
      );
      await expect(tooltip).toBeInViewport({ ratio: 1 });
      await expect(tooltip).toHaveCSS("pointer-events", "none");
      const overflow = await tooltip.evaluate((el) =>
        Math.max(
          el.scrollHeight - el.clientHeight,
          el.scrollWidth - el.clientWidth,
        ),
      );
      expect(overflow).toBeLessThanOrEqual(1);
    }
    await expectTooltipFontWeights(details);
    const lastTip = (await details.boundingBox())!;
    await reviewScreenshot(page, {
      path: info.outputPath(`chart-hover-${theme}.png`),
      animations: "disabled",
      clip: {
        x: chartBounds.x,
        y: hoverBounds.y,
        width: chartBounds.width,
        height: lastTip.y + lastTip.height - hoverBounds.y,
      },
    });
    // Moving onto the former breakdown area leaves the plot and dismisses the hover.
    await page.mouse.move(
      lastTip.x + lastTip.width / 2,
      lastTip.y + lastTip.height / 2,
    );
    await expect(details).toBeHidden();
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator(".MuiSnackbar-root")).toHaveCount(0);
    await reviewScreenshot(chart, {
      path: info.outputPath(`storage-${theme}.png`),
    });
    if (process.env.REVIEW_SCREENSHOT_DIR) {
      await chart.screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `pr-storage-${info.project.name}-${theme}.png`,
        ),
        animations: "disabled",
      });
      await pane.screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `pr-facilities-${info.project.name}-${theme}.png`,
        ),
        animations: "disabled",
      });
      if (info.project.name === "mobile-360px") {
        const vision = await page.context().newCDPSession(page);
        for (const type of [
          "achromatopsia",
          "deuteranopia",
          "protanopia",
        ] as const) {
          await vision.send("Emulation.setEmulatedVisionDeficiency", { type });
          await chart.screenshot({
            path: path.join(
              process.env.REVIEW_SCREENSHOT_DIR,
              `review-${type}-${theme}.png`,
            ),
          });
        }
        await vision.send("Emulation.setEmulatedVisionDeficiency", {
          type: "none",
        });
        await vision.detach();
      }
    }
  });

  test(`daily fuel production is readable in ${theme}`, async ({
    page,
  }, info) => {
    await page.clock.install();
    await page.addInitScript((mode) => {
      localStorage.clear();
      // Pin the new run before any timeline is generated.
      Math.random = () => 0.25;
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await page.goto("/?scenario=108");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    const pane = page.locator(".facilities:visible");
    await openFleet(page);
    const chart = pane.locator("#chartSupplyDemand");
    await expect(chart.locator("canvas")).toBeVisible();
    await expect(
      chart.getByText("Production by fuel", { exact: true }),
    ).toHaveCount(0);
    await expect(
      chart.getByText("Variable (solar, wind)", { exact: true }),
    ).toBeVisible();
    await expect(
      chart.getByText("Dispatchable (coal, gas…)", { exact: true }),
    ).toBeVisible();
    await expect(chart.getByText("Sun", { exact: true })).toHaveCount(0);
    await expect(chart.getByText("Wind", { exact: true })).toHaveCount(0);
    // Fuels with output that day stay in the summary; wind can be calm all day.
    await expect(chart.getByRole("img")).toHaveAccessibleName(
      /Sun: latest .*Natural Gas: latest/,
    );
    await expect(chart).not.toContainText("Bands: fuel output");
    await expect(chart).not.toContainText("Solid: recorded");
    await expect(chart.locator(".chartLegend")).not.toContainText(
      "Supply to customers",
    );
    await expect(chart.locator(".chartLegend")).not.toContainText("Blackout");
    expect(
      await pane.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    const legendBounds = await chart.locator(".chartLegend").boundingBox();
    for (const item of await chart.locator(".chartLegendItem").all()) {
      const bounds = (await item.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(legendBounds!.x);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(
        legendBounds!.x + legendBounds!.width + 1,
      );
    }
    // The stack must retain its shape and accessible values as records replace forecasts.
    await advanceWithinFirstDay(page);
    await expect(chart.getByRole("img")).toHaveAccessibleName(
      /Total supply: latest .*Total load: latest/,
    );
    const plot = chart.locator(".u-over");
    const bounds = (await plot.boundingBox())!;
    await page.mouse.move(
      bounds.x + bounds.width * 0.55,
      bounds.y + bounds.height * 0.4,
    );
    await expect(chart.locator(".chartTooltip")).toContainText("Total supply:");
    await expect(chart.locator(".chartTooltip")).toContainText("Total load:");
    await page.mouse.move(0, 0);
    await chart.scrollIntoViewIfNeeded();
    await page.evaluate(() => document.fonts.ready);
    await expect(page.getByText("Loading")).toHaveCount(0);
    await expect(page.locator('[class*="-exit-active"]')).toHaveCount(0);
    await reviewScreenshot(chart, {
      path: info.outputPath(`production-${theme}.png`),
    });
    if (process.env.REVIEW_SCREENSHOT_DIR) {
      await page.screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `pr-production-${info.project.name}-${theme}.png`,
        ),
        animations: "disabled",
      });
    }
  });
}

test("blackout periods remain visible when imports supplement fuel production", async ({
  page,
}, info) => {
  await page.clock.install();
  await page.addInitScript(() => {
    localStorage.clear();
    Math.random = () => 0.25;
    localStorage.setItem("theme", "dark");
    localStorage.setItem("audioEnabled", "false");
  });
  await page.goto("/?scenario=108");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await fundPortugalIntertie(page);
  const pane = page.locator(".facilities:visible");
  const speed = page.locator("#appbar:visible");
  await expect(
    speed.getByRole("button", { name: "pause", exact: true }).first(),
  ).toHaveAttribute("aria-pressed", "true");
  await openFleet(page);
  await openAvailableInterties(page);
  await page
    .getByRole("button", {
      name: "Review purchase of Portugal intertie",
      exact: true,
    })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Pay cash", exact: true })
    .click();
  // Complete a real purchased line without waiting a game year for construction.
  await editSavedGame(page, (save) => {
    save.game.transmission!.lines[0].yearsToBuildLeft = 0;
    save.game.speed = "PAUSED";
  });
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(
    speed.getByRole("button", { name: "pause", exact: true }).first(),
  ).toHaveAttribute("aria-pressed", "true");
  await openFleet(page);
  for (const name of ["Natural Gas CC", "Nuclear"]) {
    await pane
      .getByRole("button", { name: `Inspect ${name}`, exact: true })
      .click();
    await pane
      .getByRole("button", { name: `Pause ${name}`, exact: true })
      .click();
    await pane
      .getByRole("button", { name: `Inspect ${name}`, exact: true })
      .click();
  }
  const chart = pane.locator("#chartSupplyDemand");
  await expect(chart.locator("canvas")).toBeVisible();
  await expect(
    chart.getByText("Supply to customers", { exact: true }),
  ).toHaveCount(0);
  await expect(chart.getByText("Blackout", { exact: true })).toHaveCount(0);
  // Keep the fixture in its first month: incidental month-end achievements must not
  // turn chart verification into a wait for a separate notification queue.
  const game = await advanceWithinFirstDay(page);
  await expect(chart.getByRole("img")).toHaveAccessibleName(
    /blackout periods? shaded/,
  );
  const shortage = game.timeline.findIndex(
    (tick) =>
      tick.minute <= game.date.minute &&
      tick.demandW > tick.supplyW &&
      (tick.importedW || 0) > 0,
  );
  expect(shortage).toBeGreaterThanOrEqual(0);
  // The last sample maps to the plot's excluded right edge. Select the actual point through
  // the chart's keyboard controls rather than depending on a pixel hit at that boundary.
  const plot = chart.getByRole("img");
  await plot.focus();
  await plot.press("Home");
  for (let index = 0; index < shortage; index++) await plot.press("ArrowRight");
  await expect(chart.locator(".chartTooltip")).toContainText("Agreements:");
  await expect(chart.locator(".chartTooltip")).toContainText(
    /\d+(?:\.\d+)?(?:MW|GW) unmet/,
  );
  await expect(chart.locator(".chartTooltip")).not.toContainText("Blackout:");
  await plot.press("Escape");
  await page.mouse.move(0, 0);
  await expect(page.locator(".MuiSnackbar-root")).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByText("Loading")).toHaveCount(0);
  await expect(page.locator('[class*="-exit-active"]')).toHaveCount(0);
  await reviewScreenshot(chart, {
    path: info.outputPath("production-blackout-dark.png"),
  });
  if (process.env.REVIEW_SCREENSHOT_DIR) {
    await page.screenshot({
      path: path.join(
        process.env.REVIEW_SCREENSHOT_DIR,
        `pr-production-blackout-${info.project.name}-dark.png`,
      ),
      animations: "disabled",
    });
  }
});

test("a full fuel mix and concurrent flows retain readable source keys on narrow screens @minimum-phone", async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem("theme", "dark");
    localStorage.setItem("audioEnabled", "false");
  });
  await page.goto("/?scenario=108");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await expect.poll(async () => !!(await readSavedGame(page))).toBe(true);
  await editSavedGame(page, (save) => {
    save.game.timeline.forEach((tick) => {
      tick.supplyByFuel = {
        Sun: 100e6,
        Wind: 100e6,
        Uranium: 100e6,
        Hydro: 100e6,
        "Natural Gas": 100e6,
        Coal: 100e6,
        Biomass: 100e6,
        Oil: 100e6,
        Geothermal: 100e6,
        "Offshore Wind": 100e6,
        "Airborne Wind": 100e6,
      };
      tick.storageDischargeW = 100e6;
      tick.importedW = 100e6;
      tick.storageChargeW = 180e6;
      tick.exportedW = 20e6;
      tick.demandW = 1250e6;
      tick.supplyW = 1100e6;
    });
  });
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const pane = page.locator(".facilities:visible");
  await openFleet(page);
  const chart = pane.locator("#chartSupplyDemand");
  await expect(chart.locator(".chartLegendItem")).toHaveCount(5);
  const legendBounds = (await chart.locator(".chartLegend").boundingBox())!;
  for (const item of await chart.locator(".chartLegendItem").all()) {
    const bounds = (await item.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(legendBounds.x);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(
      legendBounds.x + legendBounds.width + 1,
    );
  }
  await chart.getByRole("img").focus();
  await chart.getByRole("img").press("Home");
  const details = chart.locator(".chartTooltip");
  const columns = details.locator(".chartTooltipValues > div");
  await expect(columns.first()).toContainText("Storage: 100MW");
  await expect(columns.last()).toContainText("Storage: 180MW");
  await expect(columns.first()).toContainText("Agreements: 100MW");
  await expect(columns.last()).toContainText("Agreements: 20MW");
  await expect(details).toContainText("150MW unmet");
  await expect(details).not.toContainText("Blackout:");
  await chart.getByRole("img").press("Escape");
  await page.evaluate(() => document.fonts.ready);
  const plot = chart.locator(".u-over");
  await chart.scrollIntoViewIfNeeded();
  const plotBox = (await plot.boundingBox())!;
  // The first recorded tick has every flow present, including the two opposing trades.
  await page.mouse.move(plotBox.x + 1, plotBox.y + plotBox.height / 2);
  await expect(details).toContainText("150MW unmet");
  await expect(columns.last()).toContainText("Storage: 180MW");
  await expectTooltipFontWeights(details);
  await expect(details).toBeInViewport({ ratio: 1 });
  const card = (await details.boundingBox())!;
  expect(card.y).toBeGreaterThanOrEqual(plotBox.y + plotBox.height);
  const chartBox = (await chart.getByRole("img").boundingBox())!;
  expect(card.x).toBeGreaterThanOrEqual(chartBox.x - 1);
  expect(card.x + card.width).toBeLessThanOrEqual(
    chartBox.x + chartBox.width + 1,
  );
  expect(
    await details.evaluate((el) =>
      Math.max(
        el.scrollHeight - el.clientHeight,
        el.scrollWidth - el.clientWidth,
      ),
    ),
  ).toBeLessThanOrEqual(1);
  await page.mouse.move(card.x + card.width / 2, card.y + card.height / 2);
  await expect(details).toBeHidden();
  await reviewScreenshot(chart, {
    path: info.outputPath("concurrent-flow-fixture.png"),
  });
});

for (const theme of ["dark"] as const) {
  test(`shortage hover selects the full interval in ${theme}`, async ({
    page,
  }, info) => {
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await page.goto("/?scenario=108");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    await expect.poll(async () => !!(await readSavedGame(page))).toBe(true);
    await editSavedGame(page, (save) => {
      save.game.speed = "PAUSED";
      save.game.timeline.forEach((tick) => {
        const hour = (tick.minute % 1440) / 60;
        tick.supplyByFuel = { Coal: 600e6 };
        tick.storageDischargeW = 0;
        tick.storageChargeW = 0;
        tick.importedW = 0;
        tick.exportedW = 0;
        tick.customerBatteryGridChargeW = 0;
        tick.supplyW = 600e6;
        tick.demandW =
          hour <= 6 || hour >= 18 ? 500e6 : hour === 12 ? 900e6 : 750e6;
      });
    });
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const pane = page.locator(".facilities:visible");
    await openFleet(page);
    const chart = pane.locator("#chartSupplyDemand");
    const over = chart.locator(".u-over");
    await chart.scrollIntoViewIfNeeded();
    await expect(over).toBeVisible();
    const box = (await over.boundingBox())!;
    const highlight = chart.locator(".chartShortfallHighlight");
    for (const height of [0.05, 0.95]) {
      await page.mouse.move(box.x + box.width / 3, box.y + box.height * height);
      await expect(highlight).toBeVisible();
      const selected = (await highlight.boundingBox())!;
      expect(selected.width).toBeGreaterThan(box.width * 0.45);
      expect(selected.height).toBeCloseTo(box.height, 0);
      await expect(chart.locator(".chartTooltip")).toContainText("150MW unmet");
      await expect(chart.locator(".chartTooltip")).not.toContainText("peak");
    }
    const heading = chart.locator(".chartTooltip > div").first();
    await expect(heading).toContainText(
      /^\d{1,2}:\d{2}(?: [AP]M)? · 150MW unmet$/,
    );
    await expect(chart.locator(".chartTooltip")).not.toContainText("Blackout:");
    const headingLayout = await heading.evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      lineHeight: parseFloat(getComputedStyle(element).lineHeight),
    }));
    expect(headingLayout.height).toBeLessThanOrEqual(
      headingLayout.lineHeight + 1,
    );
    const headingBox = (await heading.boundingBox())!;
    const tooltipBox = (await chart.locator(".chartTooltip").boundingBox())!;
    expect(headingBox.y + headingBox.height).toBeLessThanOrEqual(
      tooltipBox.y + tooltipBox.height,
    );
    await reviewScreenshot(chart, {
      path: info.outputPath(`shortage-${theme}.png`),
      animations: "disabled",
    });
    await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.5);
    await expect(highlight).toBeHidden();
    await expect(chart.locator(".chartTooltip")).not.toContainText("MW unmet");
    // Keyboard inspection selects the same interval and Escape clears it.
    const keyboardChart = chart.getByRole("img");
    await keyboardChart.focus();
    await keyboardChart.press("Home");
    for (let i = 0; i < 32; i++) await keyboardChart.press("ArrowRight");
    await expect(highlight).toBeVisible();
    await keyboardChart.press("Escape");
    await expect(highlight).toBeHidden();
    await pane.getByRole("button", { name: /^Inspect Battery(?:,|$)/ }).click();
    const battery = pane.locator(
      '.facilityRow[data-facility="Battery"] .facilityDetails',
    );
    await expect(battery).toContainText("Lifetime cycles");
    await expect(battery).toContainText("1.5% a year, regardless of cycles");
    await expect(battery).toContainText("Usable capacity124MWh");
    await reviewScreenshot(battery, {
      path: info.outputPath(`battery-${theme}.png`),
      animations: "disabled",
    });
  });
}
