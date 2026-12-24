import { editSavedGame, readSavedGame } from "./save-fixture";
import path from "path";
import { MINUTES_PER_MONTH } from "../src/helpers/DateTime";
import { FACILITY_FUELS } from "../src/data/FacilityFuels";
import {
  regionalMapViews,
  regionalProjectSites,
} from "../src/helpers/RegionalMap";
import { expect, test, type Page } from "./fixtures";
import { pauseBrowserClock } from "./browser-clock";
import {
  openPane,
  openBuild,
  openFleet,
  panToTerritoryMapTile,
} from "./layout";
import { reviewScreenshot } from "./review-screenshot";

const reviewProjects = new Set([
  "desktop-chromium",
  "mobile-390px",
  "mobile-360px",
]);
async function settle(page: Page) {
  await page.waitForTimeout(400);
}
async function openInsights(page: Page) {
  if (await openPane(page.locator(".insights"), page.locator("#insightsNav"))) {
    await settle(page);
  }
}
async function openBuildGenerators(page: Page) {
  await openBuild(page);
  await page.locator(".button-buildGenerator").click();
  await expect(page.locator(".buildOption").first()).toBeVisible();
}
// Autosave writes a new game's first save once the game goes live, which a loaded machine can
// reach after the first frame of the game screen. Poll the same pagehide flush the fixtures use
// until that save exists, rather than editing a save that may not have been written yet.
async function waitForSave(page: Page) {
  await expect.poll(async () => Boolean(await readSavedGame(page))).toBe(true);
}

async function upcomingEvent(page: Page) {
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await waitForSave(page);
  await editSavedGame(page, (save) => {
    save.game.speed = "PAUSED";
    // Keep the mission solvent so its status shows the announced event.
    for (const tick of save.game.timeline) tick.cash = 1e12;
  });
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const status = page
    .locator(".missionRiskEvent:visible")
    .getByText(/^(Upcoming|Next):/);
  await expect(status).toBeVisible();
  const title = (await status.innerText()).replace(/^(Upcoming|Next):\s*/, "");
  const card = page
    .locator(".eventLog:visible")
    .getByRole("button")
    .filter({
      has: page.getByText(title, { exact: true }),
    });
  return { status, card, title };
}

test("repeating an event jump replays the pulse on the same card", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install();
  const { status, card } = await upcomingEvent(page);
  await page.evaluate(() => {
    document.addEventListener("animationstart", ({ target }) => {
      if (target instanceof HTMLElement && target.matches(".eventLogFlash"))
        target.dataset.starts = String(Number(target.dataset.starts ?? 0) + 1);
    });
  });
  await status.click();
  await expect(card).toBeFocused();
  await expect(card).toHaveAttribute("data-starts", "1");
  await pauseBrowserClock(page);
  await card.evaluate((el) =>
    el.getAnimations().forEach((animation) => animation.finish()),
  );
  await status.evaluate((el) => {
    if (!(el instanceof HTMLElement))
      throw new Error("Expected an HTML event readout");
    el.click();
  });
  await page.clock.runFor(100);
  await expect(card).toBeFocused();
  await expect(card).toHaveAttribute("data-starts", "2");
});

test("a reduced motion flash survives critical event focus and hover", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  const { status, card } = await upcomingEvent(page);
  await status.click();
  await expect(card).toBeFocused();
  await expect(card).toHaveClass(/eventLogFlash/);
  await pauseBrowserClock(page);
  // Exercise the critical history cascade on the same actionable EventCard.
  const flash = await card.evaluate((el) => {
    const color = getComputedStyle(el).backgroundColor;
    el.classList.remove("upcoming");
    el.classList.add("importance-CRITICAL");
    return color;
  });
  await page.keyboard.press("Shift");
  expect(await card.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
  await expect(card).toHaveCSS("animation-name", "none");
  expect
    .soft(await card.evaluate((el) => getComputedStyle(el).backgroundColor))
    .toBe(flash);
  await card.evaluate((el) => el.blur());
  await card.hover();
  expect(
    await card.evaluate((el) => getComputedStyle(el).backgroundColor),
  ).toBe(flash);
  const idle = await card.evaluate((el) => {
    el.classList.remove("eventLogFlash");
    return getComputedStyle(el).backgroundColor;
  });
  expect(idle).not.toBe(flash);
});

test("the upcoming status opens its event, then the same event opens in Insights @phone @minimum-phone", async ({
  page,
}) => {
  const { status, card, title } = await upcomingEvent(page);
  await status.click();
  await expect(card).toBeFocused();
  await expect(card).toBeInViewport();
  await page.keyboard.press("Enter");
  const selected = page.locator(".insights:visible .insightEventChip").filter({
    has: page.getByText(title, { exact: true }),
  });
  await expect(selected).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".insightEventDetails")).toBeVisible();
});

async function expectWideHeaderRow(page: Page, alert: string, risk?: string) {
  const toolbar = page.locator("#topbar");
  const term = toolbar.getByRole("button", { name: "Scenario", exact: true });
  const events = toolbar.getByRole("button", { name: "Events", exact: true });
  await expect(events).toHaveAccessibleDescription(new RegExp("^" + alert));
  if (risk) await expect(events.getByText(risk, { exact: true })).toBeVisible();
  const status = toolbar.getByRole("button", { name: /^Current grid status:/ });
  const now = toolbar.locator(".gridStatusNow");
  const gauge = toolbar.locator(".gridStatusGauge");
  const future = toolbar.locator(".gridStatusFuture");
  const row = [
    toolbar.locator(".gameStatusValue").first(),
    toolbar.getByLabel(/^Next month profit forecast /),
    toolbar.locator("[data-game-minute]"),
    status,
    events,
    toolbar.getByRole("button", { name: "Scenario", exact: true }),
    toolbar.getByRole("group", { name: "game speed" }),
  ];
  // Check the single-row boundary and the points where extra content comes back.
  for (const width of [1120, 1280, 1300, 1321, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const boxes = [];
    for (const item of row) {
      await expect(item).toBeInViewport({ ratio: 1 });
      boxes.push((await item.boundingBox())!);
    }
    await expectGoalBelowTime(term, "Acquire utilities (0/3)");
    await expectHeaderGoal(page);
    const time = term.locator(".missionTime");
    expect(await time.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
    const grid = (await status.boundingBox())!;
    for (const reading of [now, gauge, future]) {
      await expect(reading).toBeInViewport({ ratio: 1 });
      const box = (await reading.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(grid.x);
      expect(box.x + box.width).toBeLessThanOrEqual(grid.x + grid.width);
      expect(box.y).toBeGreaterThanOrEqual(grid.y);
      expect(box.y + box.height).toBeLessThanOrEqual(grid.y + grid.height);
    }
    const present = (await now.boundingBox())!;
    const bars = (await gauge.boundingBox())!;
    const warning = (await future.boundingBox())!;
    expect(bars.x + bars.width).toBeLessThanOrEqual(present.x);
    expect(warning.y).toBeGreaterThanOrEqual(present.y + present.height);
    expect(warning.x).toBe(present.x);
    const middle = boxes[0].y + boxes[0].height / 2;
    for (const [index, box] of boxes.entries()) {
      expect(box.y).toBeLessThan(middle);
      expect(box.y + box.height).toBeGreaterThan(middle);
      if (index > 0) {
        const previous = boxes[index - 1];
        expect(box.x).toBeGreaterThanOrEqual(previous.x + previous.width);
      }
    }
  }
}

async function expectGoalBelowTime(
  term: ReturnType<Page["locator"]>,
  goal: string | RegExp,
) {
  const time = (await term.locator(".missionTime").boundingBox())!;
  const goalLine = term.getByText(goal);
  await expect(goalLine).toBeInViewport({ ratio: 1 });
  expect((await goalLine.boundingBox())!.y).toBeGreaterThanOrEqual(
    time.y + time.height,
  );
}

async function expectHeaderGoal(page: Page) {
  const term = page.getByRole("button", { name: "Scenario", exact: true });
  await expect(term).toBeInViewport({ ratio: 1 });
  const box = (await term.boundingBox())!;
  const bar = (await page.locator("#appbar").boundingBox())!;
  const calendar = page.getByRole("button", { name: "Events", exact: true });
  await expect(calendar.locator('[data-concept="forecast"]')).toBeVisible();
  await expect(term.locator('[data-concept="goal"]')).toBeVisible();
  await expect(term.locator(".missionTime")).toBeVisible();
  const left = (await calendar.boundingBox())!;
  expect(left.x + left.width).toBeLessThanOrEqual(box.x);
  expect(box.height).toBeGreaterThanOrEqual(40);
  expect(box.y + box.height).toBeLessThanOrEqual(bar.y + bar.height);
  // Hit-test without leaving a tooltip open while the viewport changes.
  expect(
    await term.evaluate((button) => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return button.contains(
        document.elementFromPoint(x + width / 2, y + height / 2),
      );
    }),
  ).toBe(true);
}

async function expectPhoneStatusRows(page: Page) {
  const grid = (await page
    .getByRole("button", { name: /^Current grid status:/ })
    .boundingBox())!;
  const term = (await page
    .getByRole("button", { name: "Scenario", exact: true })
    .boundingBox())!;
  expect(grid.height).toBeGreaterThanOrEqual(44);
  expect(term.height).toBeGreaterThanOrEqual(44);
  const events = (await page
    .getByRole("button", { name: "Events", exact: true })
    .boundingBox())!;
  expect(events.height).toBeGreaterThanOrEqual(44);
  expect(grid.width).toBeGreaterThanOrEqual(page.viewportSize()!.width - 32);
  expect(grid.y + grid.height).toBeLessThanOrEqual(Math.min(events.y, term.y));
  expect(events.x + events.width).toBeLessThanOrEqual(term.x);
  expect(events.y + events.height).toBeGreaterThan(term.y + term.height / 2);
  expect(term.y + term.height).toBeGreaterThan(events.y + events.height / 2);
  await expect(page.locator(".gridStatusGauge")).toBeInViewport({ ratio: 1 });
}

async function range(page: Page) {
  return page
    .locator(".insights:visible .accessibleChart [role=img]")
    .first()
    .evaluate((el) => [
      el.getAttribute("data-viewport-min"),
      el.getAttribute("data-viewport-max"),
    ]);
}
for (const theme of ["dark"] as const) {
  test(`grid warnings separate current reserve from future shortage in ${theme} @minimum-phone`, async ({
    page,
  }, info) => {
    test.skip(!reviewProjects.has(info.project.name));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript((mode) => {
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await page.goto("/?scenario=116");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    await waitForSave(page);
    await editSavedGame(page, (save) => {
      // Keep finances solvent and today's sample supplied so the long-term supply risk
      // appears beside low reserve, through the real forecast and saved-game entry point.
      save.game.dollarsPerkWh = 0.08;
      for (const tick of save.game.timeline) {
        tick.cash = 1e12;
        tick.supplyW = tick.demandW;
        tick.reserveW = tick.demandW * 0.05;
      }
      save.game.eventLog = [
        {
          id: 1,
          kind: "WORLD_EVENT",
          label: "Jan 2026",
          message: "Regional power market update",
        },
      ];
      save.game.eventLogReadThroughId = 0;
    });
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const grid = page.locator(".gridHealth:visible");
    const risk = grid.getByRole("button", {
      name: /^Current grid status: NOW.*FUTURE Short in/,
    });
    await expect(risk).toBeVisible({ timeout: 30_000 });
    await expect(grid).toHaveClass(/gridHealth-low-reserve/);
    await expect(risk).toContainText(/Supply.*Demand.*reserve.*Low.*Short in/);
    await expect(
      page
        .locator(".missionRiskButton:visible")
        .filter({ hasText: /Shortage:|Short in/ }),
    ).toHaveCount(0);
    expect(await risk.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
    if (info.project.name === "desktop-chromium") {
      const events = page.getByRole("button", {
        name: "Events",
        exact: true,
      });
      await expect(events).toHaveText("Unread events");
      await expect(events.getByText("Unread events")).toHaveCSS(
        "clip",
        "rect(0px, 0px, 0px, 0px)",
      );
      await expect(events.locator(".MuiBadge-dot")).toBeVisible();
      await expectWideHeaderRow(page, "Unread events");
      await page.setViewportSize({ width: 1120, height: 900 });
    } else {
      const term = page.getByRole("button", { name: "Scenario", exact: true });
      await expectGoalBelowTime(term, "Acquire utilities (0/3)");
      await expectHeaderGoal(page);
      expect((await grid.boundingBox())!.x).toBeCloseTo(0, 0);
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(1);
    const screenshotDir = process.env.REVIEW_SCREENSHOT_DIR;
    if (
      screenshotDir &&
      (info.project.name === "desktop-chromium" ||
        info.project.name === "mobile-390px")
    ) {
      await page.locator("#appbar:visible").screenshot({
        path: path.join(
          screenshotDir,
          `warnings-${info.project.name}-${theme}.png`,
        ),
        animations: "disabled",
      });
    }
    await risk.focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("region", { name: "Insights", exact: true }),
    ).toBeVisible();
    await expect(
      page.locator('.insights:visible [data-layer="spareCapacity"]'),
    ).toBeVisible();

    await editSavedGame(page, (save) => {
      const game = save.game;
      const minute = game.date.minute;
      const later = game.timeline.find((tick) => tick.minute > minute);
      if (!later) throw new Error("Expected a future tick in the grid sample");
      later.supplyW = later.demandW * 0.9;
      game.worldEvents.active.push({
        key: "header-storm-damage",
        definitionId: "header-storm-damage",
        title: "Storm damage",
        message: "Storm damage disrupts the regional grid.",
        importance: "CRITICAL",
        startsMinute: minute,
        endsMinute: minute + 1440,
        attributes: {},
        effects: {},
      });
    });
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(grid.getByText(/^Short at/)).toBeVisible();
    if (info.project.name === "desktop-chromium") {
      await expectWideHeaderRow(
        page,
        "Ongoing emergency Unread events",
        "Active: Storm damage",
      );
      await reviewScreenshot(page.locator("#appbar:visible"), {
        path: info.outputPath(`emergency-header-${theme}.png`),
        animations: "disabled",
      });
    } else {
      const currentGrid = grid.getByRole("button", {
        name: /^Current grid status:/,
      });
      const storm = page.getByRole("button", { name: "Events", exact: true });
      const term = page.getByRole("button", { name: "Scenario", exact: true });
      await expect(storm.getByText("Active: Storm damage")).toBeInViewport({
        ratio: 1,
      });
      await expectGoalBelowTime(term, "Acquire utilities (0/3)");
      const gridBounds = (await currentGrid.boundingBox())!;
      const stormBounds = (await storm.boundingBox())!;
      const termBounds = (await term.boundingBox())!;
      expect(gridBounds.y + gridBounds.height).toBeLessThanOrEqual(
        stormBounds.y,
      );
      await expectHeaderGoal(page);
      expect(stormBounds.x + stormBounds.width).toBeLessThanOrEqual(
        termBounds.x,
      );
      await currentGrid.focus();
      await page.keyboard.press("Tab");
      await expect(storm).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(term).toBeFocused();
    }
  });

  test(`compact mission tracker opens scenario info and stays usable during blackouts in ${theme}`, async ({
    page,
  }, info) => {
    test.skip(!reviewProjects.has(info.project.name));
    await page.clock.install();
    await page.addInitScript((mode) => {
      if (!sessionStorage.getItem("mission-evidence")) {
        localStorage.clear();
        sessionStorage.setItem("mission-evidence", "true");
      }
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await page.goto("/?scenario=100");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    await waitForSave(page);
    // Keep this layout/focus fixture solvent so a valid long-term cash warning does not
    // replace the upcoming-event label under test.
    await editSavedGame(page, (save) => {
      for (const tick of save.game.timeline) tick.cash = 1e12;
    });
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.locator(".missionSummary:visible")).toContainText(
      "144 months left",
    );
    // The announced fee remains actionable alongside the term and authored goal.
    await expect(page.locator(".missionSummaryCopy:visible")).toContainText(
      info.project.name.startsWith("mobile") ? "Next:" : "Upcoming:",
    );
    const months = page.getByRole("button", { name: "Scenario", exact: true });
    await expectGoalBelowTime(months, /Keep ≥80% of customer baseline/);
    await expect(page.locator(".facilityActions:visible")).toHaveCount(0);
    if (info.project.name === "desktop-chromium") {
      const grid = await page.locator(".gridHealth:visible").boundingBox();
      const mission = await page
        .locator(".missionSummary:visible")
        .boundingBox();
      // The grid and mission controls stay centered in the same desktop row.
      expect(
        Math.abs(
          grid!.y + grid!.height / 2 - (mission!.y + mission!.height / 2),
        ),
      ).toBeLessThanOrEqual(1);
    }
    await expectHeaderGoal(page);
    await settle(page);
    await months.click();
    const dialog = page.getByRole("region", { name: "Scenario", exact: true });
    await expect(dialog).toContainText(
      "Don't leave more than 10% of demand unserved in each of 3 consecutive months.",
    );
    await expect(dialog).toContainText("Don't go bankrupt.");
    await expect(months).toHaveAttribute("aria-expanded", "true");
    const header = (await page.locator("#appbar").boundingBox())!;
    const collapsed = (await months.boundingBox())!;
    expect(collapsed.y + collapsed.height).toBeLessThanOrEqual(
      header.y + header.height,
    );
    await months.click();
    await expect(dialog).toHaveCount(0);
    await expect(months).toHaveAttribute("aria-expanded", "false");
    await expect(months).toBeFocused();
    await months.click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "Scenario", exact: true }),
    ).toBeFocused();
    await openFleet(page);
    await page
      .getByRole("button", { name: "Inspect Coal", exact: true })
      .click();
    // Step through a real blackout without letting three short months elapse
    // during the layout and focus checks.
    await pauseBrowserClock(page);
    await page.getByRole("button", { name: "Pause Coal", exact: true }).click();
    await page.getByRole("button", { name: "fast speed", exact: true }).click();
    await page.clock.runFor(150);
    await expect(page.locator(".gridHealth-blackout:visible")).toBeVisible();
    await page.getByRole("button", { name: "pause", exact: true }).click();
    await expect(page.locator(".missionRiskButton:visible")).toHaveCount(0);
    if (info.project.name.startsWith("mobile")) {
      await expectPhoneStatusRows(page);
      await expectGoalBelowTime(months, /Keep ≥80% of customer baseline/);
    }
    await expect(page.locator("#chartSupplyDemand")).toBeVisible();
    for (const speed of ["normal speed", "fast speed", "pause"]) {
      const control = page.getByRole("button", { name: speed, exact: true });
      await control.click();
      await expect(control).toHaveAttribute("aria-pressed", "true");
      await page.clock.runFor(150);
      await expect(page.locator("#chartSupplyDemand")).toBeVisible();
    }
    if (info.project.name.startsWith("mobile")) {
      // The clock is in Pause, so release Playwright's clock for panel transitions.
      await page.clock.resume();
      // Closing the open tool returns to the selected Fleet view.
      for (const nav of ["Insights", "Events", "Fleet"]) {
        if (nav === "Fleet") await openFleet(page);
        else await page.getByRole("button", { name: nav, exact: true }).click();
        await settle(page);
        await expect(page.locator(".missionSummary:visible")).toContainText(
          "months left",
        );
      }
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(1);
    const screenshotDir = process.env.REVIEW_SCREENSHOT_DIR;
    if (screenshotDir && info.project.name === "mobile-390px") {
      await settle(page);
      await page.screenshot({
        path: path.join(
          screenshotDir,
          `mission-${info.project.name}-${theme}.png`,
        ),
      });
    }
  });
}

test("Insights keeps its date range while the build screen is open", async ({
  page,
}, info) => {
  test.skip(!reviewProjects.has(info.project.name));
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem("audioEnabled", "false");
  });
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await expect(page.locator(".missionSummary:visible")).toBeVisible();
  await openInsights(page);
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await page.getByRole("button", { name: "Pan later", exact: true }).click();
  const origin = await range(page);
  await openBuildGenerators(page);
  await page.getByRole("button", { name: "Close Build", exact: true }).click();
  await openInsights(page);
  expect(await range(page)).toEqual(origin);
});

test("cash evidence is temporary, explicit layer edits are configured, and reload remains paused", async ({
  page,
}, info) => {
  test.skip(
    !new Set(["desktop-chromium", "mobile-390px"]).has(info.project.name),
  );
  await page.addInitScript(() => {
    if (!localStorage.getItem("insightsLayers"))
      localStorage.setItem("insightsLayers", JSON.stringify(["supplyDemand"]));
  });
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await expect(page.locator(".missionSummary:visible")).toBeVisible();
  await waitForSave(page);
  // A saved-game fixture isolates the presentation warning from economic outcomes.
  await editSavedGame(page, (save) => {
    // The cash warning dialog is covered separately; this fixture exercises its HUD link.
    save.game.lowCashWarningMonth = save.game.date.monthsElapsed;
    for (const tick of save.game.timeline) {
      tick.cash = -100;
      tick.supplyW = Math.max(tick.supplyW, tick.demandW);
    }
  });
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.locator(".missionRiskButton:visible")).toContainText(
    "Check finances",
  );
  const mission = page.locator(".missionSummary:visible");
  await expect(mission.locator(".missionRiskButton .conceptIcon")).toHaveCSS(
    "color",
    "rgb(255, 213, 79)",
  );
  for (const tool of ["#eventsNav", "#scenarioNav"]) {
    await expect
      .soft(mission.locator(`${tool} .conceptIcon`))
      .toHaveCSS("color", "rgb(98, 155, 225)");
  }
  await expect(
    page.getByRole("button", { name: "pause", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.locator(".missionRiskButton:visible").click();
  const finance = page.locator('[data-layer="financeDetails"]');
  await expect(finance).toBeFocused();
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem("insightsLayers")!),
    ),
  ).toEqual(["supplyDemand"]);
  await page.locator("#insightsLayersButton").click();
  const financeLayer = page.locator("#insightsLayerFinanceDetails");
  await expect(financeLayer).not.toBeChecked();
  await financeLayer.check();
  await expect(financeLayer).toBeChecked();
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem("insightsLayers")!),
    ),
  ).toEqual(["supplyDemand", "financeDetails"]);
});

test("large text and landscape keep mission controls and navigation reachable", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "mobile-390px");
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await expect(page.locator(".missionSummary:visible")).toBeVisible();
  for (const viewport of [
    { width: 390, height: 600 },
    { width: 740, height: 360 },
  ]) {
    await page.setViewportSize(viewport);
    await page.addStyleTag({ content: "html { font-size: 150% !important; }" });
    const details = page.getByRole("button", {
      name: "Scenario",
      exact: true,
    });
    await details.scrollIntoViewIfNeeded();
    await details.click();
    await expect(
      page.getByRole("region", { name: "Scenario", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await page.locator("#eventsNav:visible").scrollIntoViewIfNeeded();
    await page.locator("#eventsNav:visible").click();
    await settle(page);
    await page
      .getByRole("button", { name: "Close Events", exact: true })
      .click();
    await settle(page);
    await page.locator(".button-buildFacility").scrollIntoViewIfNeeded();
    await page.locator(".button-buildFacility").click();
    await page.locator(".button-buildGenerator").click();
    await expect(page.locator(".buildOption").first()).toBeVisible();
    await page
      .getByRole("button", { name: "Close Build", exact: true })
      .click();
    await settle(page);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(1);
  }
});

test("projected sample evidence and a deliberate purchase retain the bounded investigation", async ({
  page,
}, info) => {
  test.skip(
    !new Set(["desktop-chromium", "mobile-390px"]).has(info.project.name),
  );
  // Inspecting Coal on this board puts the connected Solar plots outside the phone's camera.
  await page.addInitScript((seed) => {
    Math.random = () => seed / 2 ** 32;
  }, 1208390706);
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await expect(page.locator(".missionSummary:visible")).toBeVisible();
  await waitForSave(page);
  await editSavedGame(page, (save) => {
    // Derate the real starting fleet to 390 MW; the real reducer computes the sample.
    save.game.facilities.forEach((facility: { peakW: number }) => {
      facility.peakW *= 0.78;
    });
  });
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.locator(".missionSummary:visible")).toBeVisible();
  const fleet = await openFleet(page);
  await fleet
    .getByRole("button", { name: "Inspect Coal", exact: true })
    .click();
  await fleet.getByRole("button", { name: "Pause Coal", exact: true }).click();
  // The pause confirmation can cover Resume on phones, and MUI keeps it open on hover.
  // Release the pointer and wait for it to clear before acting on the row beneath it.
  await page.mouse.move(0, 0);
  await expect(page.locator(".snackbarContent")).toBeHidden();
  await fleet.getByRole("button", { name: "Resume Coal", exact: true }).click();
  // A future shortfall stays explicit without replacing the current reserve.
  const grid = page.locator(".gridHealth:visible");
  await expect(grid).not.toHaveClass(/gridHealth-blackout/);
  await expect(grid).toHaveClass(/statusWarning/);
  const warning = grid.getByRole("button", {
    name: /^Current grid status: NOW .*reserve.*FUTURE Short at/,
  });
  await expect(warning).toBeVisible();
  await warning.click();
  const reserve = page.getByRole("region", {
    name: "Lowest reserve evidence",
    exact: true,
  });
  await expect(reserve).toBeVisible();
  await page
    .getByRole("button", { name: "Close Insights", exact: true })
    .click();
  await expect(reserve).toHaveCount(0);
  await reviewScreenshot(
    info.project.name === "mobile-390px"
      ? page
      : page.locator("#appbar:visible"),
    {
      path: info.outputPath("blackout-copy.png"),
      animations: "disabled",
    },
  );
  await expect(
    page
      .locator(".missionRiskButton:visible")
      .filter({ hasText: /shortfall/i }),
  ).toHaveCount(0);
  await openInsights(page);
  const zoom = page.getByRole("button", { name: "Zoom in", exact: true });
  await expect(zoom).toBeDisabled();
  const [from, to] = await range(page);
  expect(Number(to) - Number(from)).toBe(MINUTES_PER_MONTH);
  await page.getByRole("button", { name: "Zoom out", exact: true }).click();
  await zoom.click();
  await expect(zoom).toBeDisabled();
  const origin = await range(page);
  const before = (await readSavedGame(page))!;
  await openBuildGenerators(page);
  await page
    .getByRole("button", { name: "Select site for Solar", exact: true })
    .click();
  const project = page.locator(".tileWorkspaceProject:visible");
  await expect(project.getByText("Choose a highlighted site.")).toBeVisible();
  const [plot] = regionalProjectSites(regionalMapViews(before), {
    name: "Solar",
    fuel: FACILITY_FUELS.Solar,
  });
  expect(plot, "an available Solar plot on the regional board").toBeDefined();
  const map = page.getByRole("region", {
    name: "Regional map workspace",
    exact: true,
  });
  const site = await panToTerritoryMapTile(page, plot, map);
  await expect(site).toHaveAttribute("data-project-site", "owned");
  await expect(site).toBeVisible();
  await site.press("Enter");
  await expect(project.getByText("Online date", { exact: true })).toBeVisible();
  await project.getByRole("button", { name: "Loan", exact: true }).click();
  await expect(page.locator(".MuiSnackbar-root")).toContainText("online in");
  await openInsights(page);
  expect(await range(page)).toEqual(origin);
  const after = (await readSavedGame(page))!;
  expect(after.facilities).toHaveLength(before.facilities.length + 1);
  expect(after.facilities).toContainEqual(
    expect.objectContaining({ name: "Solar", tileId: plot.id }),
  );
  // Build repeats the speed controls over the game's app bar; both reflect one clock.
  await expect(
    page.getByRole("button", { name: "pause", exact: true }).first(),
  ).toHaveAttribute("aria-pressed", "true");
});
