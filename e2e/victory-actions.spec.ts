import { unlockAllDifficulties } from "./difficulty-fixture";
import { openPane } from "./layout";
import { editSavedGame, readSavedGame, readSaveRecords } from "./save-fixture";
import { expectDialogToFit } from "./dialog-layout";
import path from "path";
import { expect, test } from "./fixtures";
import { installLeaderboardFixture } from "./leaderboard-fixture";
import { getScenario } from "../src/data/Scenarios";
import { resolveStoryAtDate } from "../src/data/WorldEvents";
import {
  EMPTY_HISTORY,
  getDateFromMinute,
  summarizeTimeline,
  MINUTES_PER_MONTH,
} from "../src/helpers/DateTime";
import {
  initializeGameObjectiveProgress,
  recordGameObjectiveMonth,
} from "../src/helpers/ObjectiveRules";
import { scenarioRules } from "../src/helpers/ScenarioRules";
import {
  buildStoryPeriodSnapshot,
  buildStorySnapshot,
} from "../src/helpers/Story";
import { parseSave } from "../src/SaveGame";
import { ruleChoices } from "../src/helpers/ScenarioRuleDependencies";
import type { GameType } from "../src/Types";

/** Synthetic history still needs the same story receipts and objective evidence as real play. */
function rebuildCompletionEvidence(game: GameType): void {
  const finalDate = game.date;
  const months = [...game.monthlyHistory].reverse();
  const scenario = getScenario(game.scenarioId)!;
  const rules = scenarioRules(scenario, game);
  game.monthlyHistory = [];
  game.worldEvents = { active: [], occurrences: [], checkedKeys: [] };
  game.date = getDateFromMinute(0, game.startingYear);
  initializeGameObjectiveProgress(game);
  for (let month = 0; month <= months.length; month++) {
    game.date = getDateFromMinute(month * 1440, game.startingYear);
    const story = resolveStoryAtDate({
      rules,
      seed: game.seed,
      scenarioId: game.scenarioId,
      difficulty: game.difficulty,
      date: game.date,
      location: game.location,
      snapshot: buildStorySnapshot(
        game.monthlyHistory,
        game.facilities,
        game.date.minute,
      ),
      occurrences: game.worldEvents.occurrences,
      monthlyHistory: game.monthlyHistory,
      completedMonths: month,
      startingRateDollarsPerKWh: scenario.dollarsPerkWh,
      endingRateDollarsPerKWh: game.dollarsPerkWh,
      periodSnapshots: Object.fromEntries(
        [1, 2, 3, 4, 5, 6].map((period) => [
          period,
          buildStoryPeriodSnapshot(game.monthlyHistory, period),
        ]),
      ),
    });
    game.worldEvents.occurrences.push(...story.occurrences);
    game.worldEvents.checkedKeys.push(
      ...story.occurrences.map(({ key }) => key),
    );
    game.worldEvents.active = story.active;
    if (month < months.length) {
      const row = months[month];
      game.monthlyHistory.unshift(row);
      game.date = getDateFromMinute((month + 1) * 1440, game.startingYear);
      recordGameObjectiveMonth(game, row);
    }
  }
  game.date = finalDate;
}

for (const { theme, native, currentRank } of [
  { theme: "light", native: false, currentRank: 47 },
  { theme: "dark", native: false, currentRank: 47 },
  { theme: "dark", native: true, currentRank: 47 },
  { theme: "light", native: true, currentRank: 12345 },
] as const) {
  test(`victory actions remain usable and restart the scenario in ${theme}${native ? " with native leaderboard" : ""}`, async ({
    page,
  }, info) => {
    await page.addInitScript((mode) => {
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    if (native) {
      await page.addInitScript(() => {
        Math.random = () => 0.25;
      });
      await installLeaderboardFixture(page, currentRank);
    }
    await page.goto("/?scenario=101");
    await page.getByRole("button", { name: "Hard", exact: true }).click();
    // Web production omits the native adapter; its public-board path remains covered too.
    const nativeBoard =
      (await page.getByRole("group", { name: "Steam leaderboard" }).count()) >
      0;
    test.skip(
      native && !nativeBoard,
      "Native standings require the desktop-enabled renderer",
    );
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    await page
      .getByRole("button", { name: "fast speed", exact: true })
      .first()
      .click();
    await expect(
      page.locator("#appbar:visible .gameStatusValue.weak"),
    ).not.toContainText("Jan 2002");
    await page
      .getByRole("button", { name: "pause", exact: true })
      .first()
      .click();
    // Move a real save to its final tick to exercise the actual completed-run flow.
    await editSavedGame(page, (save) => {
      const realMonth = save.game.monthlyHistory[0];
      expect(realMonth).toBeDefined();
      save.game.monthlyHistory = Array.from({ length: 143 }, (_, index) => ({
        ...realMonth,
        year: save.game.startingYear + Math.floor((142 - index) / 12),
        month: ((142 - index) % 12) + 1,
      }));
      // The forecast spans a whole month; align its first tick rather than the live cursor.
      const offset = 143 * 1440 - save.game.timeline[0].minute;
      save.game.date = getDateFromMinute(
        144 * 1440 - 15,
        save.game.startingYear,
      );
      for (const tick of save.game.timeline) tick.minute += offset;
      expect(
        summarizeTimeline(save.game.timeline, save.game.startingYear),
      ).toMatchObject({
        year: save.game.startingYear + 11,
        month: 12,
      });
      // Every difficulty now requires at least one meaningful decision to win.
      save.game.meaningfulDecisions = [
        {
          key: "rate",
          lever: "rate",
          label: "Changed the retail rate",
          month: 1,
          kind: "rate",
          before: "$0.10/kWh",
          after: "$0.11/kWh",
        },
      ];
      rebuildCompletionEvidence(save.game);
      expect(parseSave(save)).not.toBeNull();
    });
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page
      .locator("#appbar:visible")
      .getByRole("button", { name: "normal speed", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog", { name: "Mission complete" });
    await expect(dialog).toBeVisible();
    if (!nativeBoard) {
      const group = dialog.getByRole("group", { name: "Sign in" });
      const offset = await group.evaluate((element) => {
        const buttons = element.getBoundingClientRect();
        const dialog = element
          .closest('[role="dialog"]')!
          .getBoundingClientRect();
        return (buttons.left + buttons.right - dialog.left - dialog.right) / 2;
      });
      expect(Math.abs(offset)).toBeLessThanOrEqual(1);
    }
    await expect(
      dialog.getByText("How was your first scenario?"),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Share feedback" }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("region", { name: "Objective results" }),
    ).toHaveCount(0);
    await expect(dialog.locator(".victoryStanding")).not.toContainText(
      /across all levels|globally/,
    );
    await expect.poll(() => readSaveRecords(page)).toEqual([]);
    await expect(
      dialog.locator(".victoryMetric").filter({ hasText: "tenure" }),
    ).toHaveCount(0);
    const leaderboard = dialog.getByRole("region", {
      name: "Leaderboard · Hard",
    });
    await expect(leaderboard).toBeAttached();
    await expect(dialog.locator(".victoryScoreBreakdown")).toContainText(
      "Service",
    );
    await expect(dialog.locator(".victoryScoreBreakdown")).toContainText(
      "Financial performance",
    );
    await expect(dialog.locator(".victoryScoreBreakdown")).toContainText(
      "Environmental impact",
    );
    await expect(dialog.locator(".victoryScoreBreakdown")).not.toContainText(
      "final customers",
    );
    await expect(
      dialog.getByRole("region", { name: "Mission results" }),
    ).toContainText("final net worth");
    await expect(dialog.locator(".victoryMetric")).toHaveCount(3);
    await expect(dialog.locator(".victoryMetric span")).toHaveText([
      "customers",
      "emissions",
      "final net worth",
    ]);
    await expect(
      dialog.locator(
        '.victoryMetric:has-text("final net worth") [data-concept="money"]',
      ),
    ).toBeVisible();
    const popup = page
      .getByRole("button", { name: /^Dismiss .+ achievement notification$/ })
      .first();
    if (!nativeBoard) {
      await expect(popup).toBeVisible();
      // Prerequisite wins already earned Staying Power; this run earns Four Nines.
      await expect(popup).toContainText("Four Nines");
      await expect
        .poll(() =>
          popup.evaluate((el) => {
            const bounds = el.getBoundingClientRect();
            return el.contains(
              document.elementFromPoint(bounds.right - 24, bounds.top + 24),
            );
          }),
        )
        .toBe(true);
    }
    // Dismiss queued awards so the remaining result-action checks can use the whole dialog.
    while (await popup.isVisible()) {
      await popup.click();
    }
    await leaderboard.scrollIntoViewIfNeeded();
    await expect(leaderboard).toBeVisible();
    const breakdown = dialog.locator(".victoryScoreBreakdown");
    const surface = await breakdown.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    );
    await expect(leaderboard.locator("table")).toHaveCSS(
      "background-color",
      surface,
    );
    await expect(dialog.locator(".victoryMetrics")).toHaveCSS(
      "background-color",
      surface,
    );
    const thisRun = leaderboard.getByRole("row", { name: "This run" });
    const rankCell = thisRun.getByRole("cell").first();
    await expect(thisRun).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(rankCell).toHaveCSS("padding-left", "12px");
    if (nativeBoard) {
      await expect(leaderboard.getByRole("row")).toHaveCount(4);
      await expect(rankCell).not.toHaveCSS("box-shadow", "none");
      await expect(leaderboard.getByRole("columnheader")).toHaveCount(0);
      await expect(rankCell).toBeVisible();
      await expect(rankCell).toHaveAccessibleName(`Rank ${currentRank}`);
      await expect(
        thisRun.getByRole("cell", { name: "Current operator", exact: true }),
      ).toBeVisible();
      const finalScore = await dialog.getByLabel(/^Final score/).innerText();
      await expect(thisRun.getByRole("cell").last()).toHaveText(
        finalScore.replace(/ points$/, ""),
      );
      await expect(
        leaderboard.getByRole("cell", {
          name: "Lakeside Municipal Electricity Cooperative",
        }),
      ).toBeVisible();
      expect(
        await rankCell.evaluate((el) => getComputedStyle(el).whiteSpace),
      ).toBe("nowrap");
      expect(
        await leaderboard.evaluate(
          (element) => element.scrollWidth - element.clientWidth,
        ),
      ).toBeLessThanOrEqual(1);
    }
    await expect(dialog.locator("..")).toHaveCSS("opacity", "1");
    await expectDialogToFit(dialog);
    const newGame = dialog.getByRole("button", {
      name: "New game",
      exact: true,
    });
    const playAgain = dialog.getByRole("button", {
      name: "Play again",
      exact: true,
    });
    await expect(newGame).toBeVisible();
    // Read the pair together: late standings can reposition the centered dialog.
    const [playAgainBox, newBox] = await dialog
      .locator(".victoryNextActions button")
      .evaluateAll((buttons) =>
        buttons.map((button) => {
          const { x, y, width } = button.getBoundingClientRect();
          return { x, y, width };
        }),
      );
    expect(playAgainBox.y).toBe(newBox.y);
    expect(newBox.x).toBeGreaterThan(playAgainBox.x + playAgainBox.width);
    expect(
      await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    for (const button of await dialog
      .locator(".victoryDialogActions button")
      .all()) {
      const box = (await button.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(
        info.project.use.hasTouch ? 44 : 40,
      );
      expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    }
    if (process.env.REVIEW_SCREENSHOT_DIR) {
      await page.mouse.move(0, 0);
      await dialog.screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `victory-${info.project.name}-${theme}${native ? "-native" : ""}.png`,
        ),
      });
    }
    await dialog
      .getByRole("button", { name: /Challenge a friend|Share result/ })
      .click();
    const preview = page.getByRole("dialog", {
      name: /Challenge a friend|Share result/,
    });
    await expectDialogToFit(preview);
    await expect(page.locator(".MuiDialog-paper:visible")).toHaveCount(1);
    await expect(
      preview.getByRole("button", { name: "Share", exact: true }),
    ).toBeFocused();
    await preview.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(preview).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: /Challenge a friend|Share result/ }),
    ).toBeFocused();
    if (theme === "dark" && !native) {
      await newGame.click();
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await expect(
        page.getByRole("button", { name: "Play", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Continue", exact: true }),
      ).toHaveCount(0);
      await page.reload();
      await expect(
        page.getByRole("button", { name: "Play", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Continue", exact: true }),
      ).toHaveCount(0);
      return;
    }
    await playAgain.click();
    await expect(dialog).not.toBeVisible();
    await expect(page.locator("#appbar:visible").first()).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    const restarted = (await readSavedGame(page))!;
    expect(restarted.scenarioId).toBe(101);
    expect(restarted.difficulty).toBe("VP");
    expect(restarted.date.monthsElapsed).toBe(0);
  });
}

for (const theme of ["light"] as const) {
  test(`Uri victory shows only the lifetime rate in ${theme}`, async ({
    page,
  }, info) => {
    await page.addInitScript((mode) => {
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await installLeaderboardFixture(page, 47);
    await page.goto("/?scenario=107");
    await page.getByRole("button", { name: "Hard", exact: true }).click();
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    await page
      .getByRole("button", { name: "fast speed", exact: true })
      .first()
      .click();
    await expect(
      page.locator("#appbar:visible .gameStatusValue.weak"),
    ).not.toContainText("Jan 2017");
    await page
      .getByRole("button", { name: "pause", exact: true })
      .first()
      .click();
    await editSavedGame(page, (save) => {
      const game = save.game;
      const realMonth = game.monthlyHistory[0];
      expect(realMonth).toBeDefined();
      // Hold nominal customer bills at 9.9¢; the lifetime score still uses 2017 dollars.
      game.monthlyHistory = Array.from({ length: 83 }, (_, index) => ({
        ...realMonth,
        year: game.startingYear + Math.floor((82 - index) / 12),
        month: ((82 - index) % 12) + 1,
        revenue: (realMonth.supplyWh / 1000) * 0.099,
        revenueExports: 0,
        revenueGrants: 0,
      }));
      const offset = 83 * MINUTES_PER_MONTH - game.timeline[0].minute;
      for (const tick of game.timeline) tick.minute += offset;
      game.date = getDateFromMinute(
        84 * MINUTES_PER_MONTH - 15,
        game.startingYear,
      );
      game.dollarsPerkWh = 0.099;
      game.meaningfulDecisions = [
        {
          key: "rate",
          lever: "rate",
          label: "Changed the retail rate",
          month: 1,
          kind: "rate",
          before: "$0.09/kWh",
          after: "$0.099/kWh",
        },
      ];
      rebuildCompletionEvidence(game);
      // The native save also needs the no-cost preparation decision that precedes Uri.
      const choice = ruleChoices(scenarioRules(getScenario(107), game)!).find(
        (choice) => choice.options.some((option) => option.id === "standard"),
      )!;
      const option = choice.options.find((option) => option.id === "standard")!;
      game.worldEvents.occurrences.push({
        key: choice.key,
        definitionId: choice.key,
        startsMinute: choice.dueMonth * MINUTES_PER_MONTH,
        endsMinute: choice.dueMonth * MINUTES_PER_MONTH,
        attributes: {
          choice: option.id,
          cost: option.cost,
          upfrontGrant: option.grant,
          scenarioChoice: true,
        },
        effects: {},
        title: choice.title,
        message: option.message,
      });
      expect(parseSave(save)).not.toBeNull();
    });
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page
      .locator("#appbar:visible")
      .getByRole("button", { name: "normal speed", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog", { name: "After the thaw" });
    await expect(dialog).toBeVisible();
    const metrics = dialog.locator(".victoryMetric");
    await expect(metrics).toHaveCount(4);
    const tops = await metrics
      .locator("strong")
      .evaluateAll((values) =>
        values.map((value) => value.getBoundingClientRect().top),
      );
    for (const index of [0, 2]) {
      expect(Math.abs(tops[index] - tops[index + 1])).toBeLessThanOrEqual(1);
    }
    await expect(
      metrics.filter({
        hasText: /tenure|Cash stayed above|Largest shortage|Billed rate/,
      }),
    ).toHaveCount(0);
    const demand = metrics.filter({
      hasText: "Demand not met during Winter Storm Uri",
    });
    await expect(demand.locator("span")).toHaveText(
      "Demand not met during Winter Storm Uri",
    );
    await expect(metrics.filter({ hasText: /rate/i })).toHaveCount(1);
    const lifetime = metrics.filter({
      hasText: "lifetime rate · 2017 dollars",
    });
    await expect(lifetime.locator("strong")).toHaveText(/^[\d.]+¢\/kWh$/);
    expect(
      parseFloat((await lifetime.locator("strong").textContent())!),
    ).toBeLessThan(9.9);
    const popup = page
      .getByRole("button", { name: /^Dismiss .+ achievement notification$/ })
      .first();
    while (await popup.isVisible()) await popup.click();
    await expectDialogToFit(dialog);
    await metrics.last().scrollIntoViewIfNeeded();
    if (process.env.REVIEW_SCREENSHOT_DIR) {
      await expect(dialog.locator("..")).toHaveCSS("opacity", "1");
      await page.mouse.move(0, 0);
      await dialog.screenshot({
        animations: "disabled",
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `uri-victory-${info.project.name}-${theme}.png`,
        ),
      });
    }
  });
}

test("retrying a failed scenario keeps its difficulty in the game and mission details", async ({
  page,
}, info) => {
  const theme = info.project.use.hasTouch ? "dark" : "light";
  await page.addInitScript((mode) => {
    localStorage.setItem("audioEnabled", "false");
    localStorage.setItem("theme", mode);
  }, theme);
  await page.goto("/?scenario=101");
  await page.getByRole("button", { name: "Expert", exact: true }).click();
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const requirements = page
    .locator("#appbar:visible")
    .getByRole("button", { name: "Scenario", exact: true })
    .first();
  const details = page.getByRole("region", { name: "Scenario", exact: true });
  await openPane(details, requirements);
  await expect(details.getByText("Expert", { exact: true })).toBeVisible();
  await expect(details).toContainText("Rise of Renewables");
  await details.getByRole("button", { name: "Close Scenario" }).click();

  // Force insolvency at the next month boundary through a real saved game.
  await editSavedGame(page, (save) => {
    save.game.lowCashWarningMonth = save.game.date.monthsElapsed;
    for (const tick of save.game.timeline) {
      tick.cash = -1000000000;
    }
  });
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page
    .locator("#appbar:visible")
    .getByRole("button", { name: "fast speed", exact: true })
    .first()
    .click();
  const failure = page.getByRole("dialog", { name: "Bankrupt!" });
  await expect(failure).toBeVisible();
  const feedback = failure.getByText("How was your first scenario?");
  await expect(feedback).toBeVisible();
  await expect(feedback.locator("..")).toHaveCSS("justify-content", "center");
  await expect(
    failure.getByRole("button", { name: "Share feedback" }),
  ).toBeVisible();
  await expect(
    failure.getByRole("button", { name: /Share result|Challenge a friend/ }),
  ).toHaveCount(0);
  await expect(failure).toContainText(
    "Complete the mission to join the leaderboard and set a personal best.",
  );
  await expect(failure.locator(".victoryScoreBreakdown")).toContainText(
    "Service",
  );
  await expect(failure).not.toContainText("New personal best");
  await expect(failure.locator(".resultLeaderboard")).toHaveCount(0);
  await expect(
    failure.getByRole("region", { name: "Mission results" }),
  ).toContainText("customers");
  await failure.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(failure).not.toBeVisible();
  await expect(page.locator("#appbar:visible").first()).toBeVisible();

  const restarted = (await readSavedGame(page))!;
  expect(restarted.scenarioId).toBe(101);
  expect(restarted.difficulty).toBe("CEO");
  expect(restarted.date.monthsElapsed).toBe(0);
  await openPane(details, requirements);
  await expect(details.getByText("Expert", { exact: true })).toBeVisible();
  if (process.env.REVIEW_SCREENSHOT_DIR) {
    await expect(details.locator("..")).toHaveCSS("opacity", "1");
    await page.mouse.move(0, 0);
    await page.screenshot({
      path: path.join(
        process.env.REVIEW_SCREENSHOT_DIR,
        `retry-difficulty-${info.project.name}-${theme}.png`,
      ),
    });
  }
});

test("shared reliability rule ends the run at the third completed month", async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem("audioEnabled", "false");
    localStorage.setItem("theme", "light");
  });
  await page.goto("/?scenario=111");
  await page.getByRole("button", { name: "Expert", exact: true }).click();
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await expect.poll(async () => Boolean(await readSavedGame(page))).toBe(true);
  await editSavedGame(page, (save) => {
    const game = save.game;
    game.monthlyHistory = [2, 1].map((month) => ({
      ...EMPTY_HISTORY,
      year: game.startingYear,
      month,
      demandWh: 1000,
      supplyWh: 980,
      customers: game.customerMarketSize / 2,
      cash: 1e9,
      netWorth: 1e9,
    }));
    const offset = 2 * MINUTES_PER_MONTH - game.timeline[0].minute;
    for (const tick of game.timeline) {
      tick.minute += offset;
      tick.supplyW = tick.demandW * 0.98;
      tick.cash = 1e9;
    }
    game.date = getDateFromMinute(
      3 * MINUTES_PER_MONTH - 15,
      game.startingYear,
    );
    rebuildCompletionEvidence(game);
    expect(parseSave(save)).not.toBeNull();
  });
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .locator("#appbar:visible")
    .getByRole("button", { name: "normal speed", exact: true })
    .first()
    .click();
  const failure = page.getByRole("dialog", { name: "Fired!", exact: true });
  await expect(failure).toBeVisible();
  await expect(
    failure.getByRole("button", { name: /Share result|Challenge a friend/ }),
  ).toHaveCount(0);
  await expect(failure).toContainText(
    "You served less than 99.5% of demand for 3 months in a row, so the utility board ended your term.",
  );
  await expect(
    failure.locator(".victoryMetric").filter({ hasText: "tenure" }),
  ).toContainText("3 months");
  await expect(failure.locator(".victoryMetric")).toHaveCount(4);
  const rate = failure
    .locator(".victoryMetric")
    .filter({ hasText: "lifetime rate" });
  await expect(rate.locator("strong")).toHaveText(/^[\d.]+¢\/kWh$/);
  await expect(failure).not.toContainText("starting-year");
  await expect(failure).not.toContainText("You survived");
  await expect.poll(() => readSaveRecords(page)).toEqual([]);
  await expect(failure).not.toContainText("Report unavailable");
  await expect(
    failure.getByRole("region", { name: "Objective results" }),
  ).toHaveCount(0);
  await expect(
    failure.getByRole("region", { name: "Mission results" }),
  ).toContainText("customers");
  await expectDialogToFit(failure);
  if (process.env.REVIEW_SCREENSHOT_DIR) {
    await expect(failure.locator("..")).toHaveCSS("opacity", "1");
    await failure.screenshot({
      animations: "disabled",
      path: path.join(
        process.env.REVIEW_SCREENSHOT_DIR,
        `end-game-${info.project.name}.png`,
      ),
    });
  }
  await failure.getByRole("button", { name: "New game", exact: true }).click();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Continue", exact: true }),
  ).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Continue", exact: true }),
  ).toHaveCount(0);
});

test.beforeEach(async ({ page }) => {
  await unlockAllDifficulties(page);
});
