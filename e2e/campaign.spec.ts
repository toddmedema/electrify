import { DIFFICULTY_STORAGE_KEY, unlockedJournal } from "./difficulty-fixture";
import path from "path";
import "../src/Store";
import { test, expect, type Page } from "./fixtures";
import {
  expectCenteredButtonIcons,
  openBuild,
  openPane,
  readTerritoryMapCamera,
  selectOwnedProjectSite,
} from "./layout";
import { expectDialogToFit } from "./dialog-layout";
import { installLeaderboardFixture } from "./leaderboard-fixture";
import {
  editSavedGame,
  readSavedGame,
  readSaveRecords,
  waitForSavedGame,
} from "./save-fixture";
import { TICKS_PER_MONTH, DIFFICULTY_LABELS } from "../src/Constants";
import { LEGACY_SCENARIOS } from "../src/data/LegacyCampaign";
import { resolveStoryAtDate } from "../src/data/WorldEvents";
import { parseSave, serializeSave } from "../src/SaveGame";
import { encodeSave } from "../src/SaveEncoding";
import gameReducer, {
  continueLegacyCampaign,
  generateNewTimeline,
  tickState,
} from "../src/reducers/Game";
import {
  closeProtocolGeneration,
  deferSurvey,
  prepareClosingProtocolGeneration,
} from "../src/testing/LegacyCampaignProtocolFixtures";
import { loadSimData } from "../src/testing/SimData";
import {
  getDateFromMinute,
  MINUTES_PER_MONTH,
  summarizeTimeline,
} from "../src/helpers/DateTime";
import {
  initializeGameObjectiveProgress,
  recordGameObjectiveMonth,
} from "../src/helpers/ObjectiveRules";
import { scenarioRules } from "../src/helpers/ScenarioRules";
import { buildStorySnapshot } from "../src/helpers/Story";

const REVIEW_PROJECTS = ["desktop-chromium", "mobile-390px", "mobile-360px"];

async function configureCampaign(page: Page, theme: "light" | "dark") {
  await page.addInitScript(
    ({ mode, key, journal }) => {
      localStorage.clear();
      localStorage.setItem(key, JSON.stringify(journal));
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
      localStorage.setItem(
        "plays",
        JSON.stringify({
          plays: [{ scenarioId: 0, timesPlayed: 1, date: "2026-11-02" }],
        }),
      );
    },
    { mode: theme, key: DIFFICULTY_STORAGE_KEY, journal: unlockedJournal },
  );
}

async function startCampaignMap(page: Page) {
  await page.goto("/?campaign=legacy");
  await page
    .getByRole("group", { name: "Difficulty", exact: true })
    .getByRole("button", { name: DIFFICULTY_LABELS.Manager, exact: true })
    .click();
  await page
    .getByRole("button", { name: "Start campaign", exact: true })
    .click();
  const map = page.getByRole("region", { name: "Regional map workspace" });
  const viewport = map.locator(".territoryMapViewport");
  const cameraScale = async () =>
    (await readTerritoryMapCamera(viewport)).scale;
  await expect(map.locator('canvas[data-renderer="ready"]')).toBeVisible();
  const openingScale = await cameraScale();
  await page
    .getByRole("button", { name: "pause", exact: true })
    .first()
    .click();
  return { map, cameraScale, openingScale };
}

async function readCampaignSaveId(page: Page) {
  const saves = await readSaveRecords(page);
  expect(saves).toHaveLength(1);
  return saves[0].metadata.id;
}

for (const theme of ["dark"] as const) {
  test(`the campaign catalogue and difficulty selection work in ${theme}`, async ({
    page,
  }, info) => {
    test.skip(!REVIEW_PROJECTS.includes(info.project.name));
    await configureCampaign(page, theme);
    await page.goto("/");
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Choose a game", exact: true }),
    ).toBeVisible();
    const headings = await page
      .getByRole("heading", { level: 2 })
      .allTextContents();
    expect(headings.slice(0, 2)).toEqual(["Campaign", "Challenges"]);
    expect(headings.indexOf("Campaign")).toBeLessThan(
      headings.indexOf("Challenges"),
    );
    await expect(page.locator('[class*="-exit-active"]')).toHaveCount(0);
    await expectCenteredButtonIcons(
      page.getByRole("button", { name: /^(Recommended|Newest first)$/ }),
    );
    const catalogColumn = await page
      .locator(".missionList .groupedList")
      .first()
      .boundingBox();
    expect(catalogColumn).not.toBeNull();
    if (
      process.env.REVIEW_SCREENSHOT_DIR &&
      info.project.name === "desktop-chromium"
    ) {
      await expect(page.locator('[class*="-exit-active"]')).toHaveCount(0);
      await page.screenshot({
        animations: "disabled",
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          "legacy-campaign-entry-desktop.png",
        ),
      });
    }
    await page.getByRole("button", { name: "View legacy campaign" }).click();
    await expect(page).toHaveURL(/campaign=legacy/);
    await expect(
      page.getByRole("heading", { name: "Legacy campaign", exact: true }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("list", { name: "Campaign generations" })
        .getByRole("listitem"),
    ).toHaveCount(9);
    await expect(
      page.getByText("First Light (1882–1901)", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("A Different Kind of Growth (2042–2061)", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/Your first grid:/)).toHaveCount(0);
    await expect(page.getByText(/The game pauses/)).toHaveCount(0);
    await expect(page.getByText(/Northern California ·/)).toHaveCount(0);
    await expect(
      page.getByText("Inspired by Northern California history.", {
        exact: false,
      }),
    ).toBeVisible();
    await expect(page.locator('[class*="-exit-active"]')).toHaveCount(0);
    const pickers = (await page.locator(".utilityPickers").boundingBox())!;
    const logo = (await page
      .getByRole("combobox", { name: /^Logo:/ })
      .boundingBox())!;
    const color = (await page
      .getByRole("combobox", { name: /^Color:/ })
      .boundingBox())!;
    expect(logo.width).toBeCloseTo(color.width, 0);
    expect(logo.y).toBeCloseTo(color.y, 0);
    expect(logo.x).toBeCloseTo(pickers.x, 0);
    expect(color.x + color.width).toBeCloseTo(pickers.x + pickers.width, 0);
    const start = await page
      .getByRole("button", { name: "Start campaign", exact: true })
      .boundingBox();
    for (const box of [pickers, start!]) {
      expect(
        Math.abs(
          box.x + box.width / 2 - (catalogColumn!.x + catalogColumn!.width / 2),
        ),
      ).toBeLessThanOrEqual(1);
    }
    expect(start!.y).toBeGreaterThanOrEqual(pickers.y + pickers.height);
    expect(start!.y + start!.height).toBeLessThanOrEqual(
      (await page.getByText("Your CEO terms").boundingBox())!.y,
    );
    const difficulty = page.getByRole("group", {
      name: "Difficulty",
      exact: true,
    });
    await difficulty
      .getByRole("button", { name: DIFFICULTY_LABELS.Manager, exact: true })
      .click();
    await expect(
      difficulty.getByRole("button", {
        name: DIFFICULTY_LABELS.Manager,
        exact: true,
      }),
    ).toHaveAttribute("aria-pressed", "true");
    const campaignBoard = page.getByRole("region", {
      name: "Leaderboard — Medium",
    });
    await campaignBoard.scrollIntoViewIfNeeded();
    await expect(campaignBoard).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Start campaign", exact: true }),
    ).toBeVisible();
    await expect(page.locator('[class*="-exit-active"]')).toHaveCount(0);
    const content = await page.locator(".campaignSetupContent").boundingBox();
    const header = await page
      .locator(".campaignSetup .screenHeaderBar")
      .boundingBox();
    expect(content).not.toBeNull();
    expect(header).not.toBeNull();
    expect(Math.abs(content!.x - catalogColumn!.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(content!.width - catalogColumn!.width)).toBeLessThanOrEqual(
      1,
    );
    expect(content!.x).toBeGreaterThanOrEqual(header!.x);
    expect(content!.x + content!.width).toBeLessThanOrEqual(
      header!.x + header!.width,
    );
    expect(
      await page
        .locator(".screenPage:visible")
        .evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBeLessThanOrEqual(1);
    if (process.env.REVIEW_SCREENSHOT_DIR) {
      await expect(page.locator('[class*="-exit-active"]')).toHaveCount(0);
      await page.screenshot({
        animations: "disabled",
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `legacy-campaign-${theme}-${info.project.name}.png`,
        ),
      });
    }
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Choose a game" }),
    ).toBeVisible();
    await expect(page).not.toHaveURL(/campaign=legacy/);
    await page.getByRole("button", { name: "View legacy campaign" }).click();
    await expect(
      difficulty.getByRole("button", {
        name: DIFFICULTY_LABELS.Manager,
        exact: true,
      }),
    ).toHaveAttribute("aria-pressed", "true");
    await page
      .getByRole("button", { name: "Start campaign", exact: true })
      .click();
    await expect(
      page.getByRole("region", { name: "Regional map workspace" }),
    ).toBeVisible();
    const opened = await readSavedGame(page);
    expect(opened?.scenarioId).toBe(117);
    expect(opened?.difficulty).toBe("Manager");
    expect(opened?.campaign?.generationIndex).toBe(0);
  });

  test(`historical builds and the first saved CEO handover work in ${theme}`, async ({
    page,
  }, info) => {
    test.skip(!REVIEW_PROJECTS.includes(info.project.name));
    await configureCampaign(page, theme);
    const { map, cameraScale, openingScale } = await startCampaignMap(page);
    const build = await openBuild(page);
    const size = build.getByRole("slider");
    await expect(size).toHaveAttribute("min", "-14");
    await size.press("Home");
    await expect(size).toHaveValue("-14");
    await build.getByRole("button", { name: "Select site for Coal" }).click();
    const project = await selectOwnedProjectSite(page);
    await project.getByRole("button", { name: "Loan", exact: true }).click();
    const opened = await readSavedGame(page);
    expect(opened?.scenarioId).toBe(117);
    expect(opened?.difficulty).toBe("Manager");
    expect(opened?.campaign?.generationIndex).toBe(0);
    expect(
      opened?.facilities.some(
        (facility) => facility.peakW === 50000 && facility.loanAmountLeft > 0,
      ),
    ).toBe(true);

    // Seed completed-month evidence through its owner, then run the real final month up to
    // its last tick. This fixture tests the handover path, not twenty years of balance.
    await editSavedGame(page, (save) => {
      const game = save.game;
      loadSimData(game.location);
      const row = summarizeTimeline(game.timeline, game.startingYear);
      game.monthlyHistory = [];
      game.date = getDateFromMinute(0, game.startingYear);
      game.worldEvents = { active: [], occurrences: [], checkedKeys: [] };
      initializeGameObjectiveProgress(game);
      for (let month = 0; month < 239; month++) {
        game.date = getDateFromMinute(
          (month + 1) * MINUTES_PER_MONTH,
          game.startingYear,
        );
        const closed = {
          ...row,
          year: game.startingYear + Math.floor(month / 12),
          month: (month % 12) + 1,
          customers: 100,
          cash: 100000,
          revenue:
            row.expensesFuel + row.expensesOM + row.expensesInterest + 1e6,
        };
        game.monthlyHistory.unshift(closed);
        recordGameObjectiveMonth(game, closed);
        deferSurvey(game, closed.cash);
        const resolved = resolveStoryAtDate({
          rules: scenarioRules(LEGACY_SCENARIOS[0], game),
          scenarioId: game.scenarioId,
          difficulty: game.difficulty,
          seed: game.seed,
          date: game.date,
          location: game.location,
          snapshot: buildStorySnapshot(
            game.monthlyHistory,
            game.facilities,
            game.date.minute,
          ),
          occurrences: game.worldEvents.occurrences,
        });
        game.worldEvents.occurrences.push(...resolved.occurrences);
        game.worldEvents.active = resolved.active;
      }
      game.timeline = generateNewTimeline(game, 100000, 100);
      for (let tick = 0; tick < TICKS_PER_MONTH - 1; tick++) tickState(game);
      game.speed = "PAUSED";
      Object.assign(save, serializeSave(game));
      expect(game.campaign?.pendingHandover).toBe(false);
      expect(
        parseSave(JSON.parse(JSON.stringify(encodeSave(save)))),
      ).not.toBeNull();
    });
    const saveId = await readCampaignSaveId(page);
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page
      .getByRole("button", { name: "normal speed", exact: true })
      .first()
      .click();
    const handover = page.getByRole("dialog", {
      name: "Term 1 complete",
    });
    await expect(handover).toBeVisible();
    await expect(handover.locator("..")).toHaveCSS("opacity", "1");
    await expectDialogToFit(handover);
    if (page.viewportSize()!.width < 600) {
      await expect(page.locator("#appbar .missionSummaryHeadline")).toHaveCSS(
        "overflow",
        "hidden",
      );
    }
    await expect(
      handover.getByRole("heading", {
        name: "Next: Beyond the Dynamo (1902–1921)",
      }),
    ).toBeVisible();
    await expect(handover.getByRole("img", { name: "Met" })).toHaveCount(1);
    const nextGoals = handover.getByRole("list", { name: "Next term goals" });
    await expect(nextGoals).toContainText(/Reach ≥\d[\d,.]* customers/);
    await expect(nextGoals.getByRole("listitem")).toHaveCount(1);
    await expect(handover).not.toContainText("1882 dollars");
    await expect(nextGoals).not.toContainText(/Debt ≤\$\d+(?:\.\d+)?[kMB]/);
    await expect(nextGoals).not.toContainText("Retain 90% of customers");
    await expect(nextGoals).not.toContainText(/by|·|each month/);
    await expect(
      handover.getByRole("list", { name: "Term results" }),
    ).toContainText("Revenue covers operating costs by 1885");
    await expect(nextGoals.getByRole("img", { name: "Met" })).toHaveCount(0);
    await expect(
      handover.getByText("First Light (1882–1901)", { exact: true }),
    ).toHaveCount(0);
    await expect(handover.getByText("Objectives", { exact: true })).toHaveCount(
      0,
    );
    await expect(
      handover.getByText("Your successor inherits", { exact: true }),
    ).toHaveCount(0);
    await expect(
      handover.getByText("Demand served", { exact: true }),
    ).toHaveCount(0);
    await expect(
      handover.getByText("Demand not met", { exact: true }),
    ).toHaveCount(0);
    const goal = handover
      .getByRole("list", { name: "Term results" })
      .getByText("Revenue covers operating costs by 1885", { exact: true });
    const [checkBox, firstLineCenter, beginBox, exitBox] = await Promise.all([
      handover
        .getByRole("list", { name: "Term results" })
        .locator("li")
        .filter({ hasText: "Revenue covers operating costs by 1885" })
        .getByRole("img", { name: "Met" })
        .boundingBox(),
      goal.evaluate(
        (element) =>
          element.getBoundingClientRect().top +
          parseFloat(getComputedStyle(element).lineHeight) / 2,
      ),
      handover
        .getByRole("button", { name: "Begin next term", exact: true })
        .boundingBox(),
      handover
        .getByRole("button", { name: "Save & exit", exact: true })
        .boundingBox(),
    ]);
    expect(
      Math.abs(checkBox!.y + checkBox!.height / 2 - firstLineCenter),
    ).toBeLessThanOrEqual(1);
    expect(Math.abs(beginBox!.y - exitBox!.y)).toBeLessThanOrEqual(1);
    await expect(handover.locator(".campaignHandoverActions")).toHaveCSS(
      "border-top-width",
      "0px",
    );
    if (
      process.env.REVIEW_SCREENSHOT_DIR &&
      info.project.name === "mobile-360px"
    ) {
      await page.screenshot({
        animations: "disabled",
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          "legacy-campaign-handover-mobile-dark.png",
        ),
      });
    }
    await page.keyboard.press("Escape");
    await expect(handover).toBeVisible();
    const closed = await waitForSavedGame(
      page,
      (game) => game.campaign?.pendingHandover === true,
      "The campaign save contains the completed first term",
      saveId,
    );
    expect(closed.date.monthsElapsed).toBe(240);
    await handover
      .getByRole("button", { name: "Save & exit", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Continue", exact: true }),
    ).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(handover).toBeVisible();
    await handover
      .getByRole("button", { name: "Begin next term", exact: true })
      .click();
    await expect(handover).toHaveCount(0);
    const successor = await waitForSavedGame(
      page,
      (game) => game.scenarioId === 118,
      "The campaign save contains the successor scenario (118)",
      saveId,
    );
    expect(successor.campaign?.generationIndex).toBe(1);
    expect(successor.campaign?.completedTerms).toHaveLength(1);
    expect(successor.date).toEqual(closed.date);
    expect(successor.facilities).toEqual(closed.facilities);
    expect(successor.customerMarketSize).toBe(closed.customerMarketSize);
    expect(successor.customerRate).toBe(closed.customerRate);
    expect(successor.dollarsPerkWh).toBe(closed.dollarsPerkWh);
    expect(successor.timeline[0].cash).toBe(closed.timeline[0].cash);
    await expect.poll(cameraScale).toBeLessThan(openingScale * 0.97);
    await expect(
      map.getByRole("button", {
        name: "Inspect San Francisco on map",
        exact: true,
      }),
    ).toBeInViewport();
  });

  test(`the saved eighth-term handover previews the final goals in ${theme}`, async ({
    page,
  }, info) => {
    test.skip(!REVIEW_PROJECTS.includes(info.project.name));
    await configureCampaign(page, theme);
    const { map, cameraScale, openingScale } = await startCampaignMap(page);

    // A protocol fixture reaches the longest incoming term. Full campaign balance has separate
    // real-action simulation coverage; this checks goal wrapping, scrolling, and saved previews.
    await editSavedGame(page, (save) => {
      let game = save.game;
      loadSimData(game.location);
      while (game.campaign!.generationIndex < 7) {
        game = gameReducer(
          closeProtocolGeneration(game),
          continueLegacyCampaign(),
        );
      }
      Object.assign(save, serializeSave(closeProtocolGeneration(game)));
      expect(
        parseSave(JSON.parse(JSON.stringify(encodeSave(save)))),
      ).not.toBeNull();
    });
    const saveId = await readCampaignSaveId(page);
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const lateHandover = page.getByRole("dialog", { name: "Term 8 complete" });
    await expect(lateHandover).toBeVisible();
    await expect(lateHandover.locator("..")).toHaveCSS("opacity", "1");
    await expectDialogToFit(lateHandover);
    await expect(
      lateHandover.getByRole("heading", {
        name: "Next: A Different Kind of Growth (2042–2061)",
      }),
    ).toBeVisible();
    const finalGoals = lateHandover.getByRole("list", {
      name: "Next term goals",
    });
    await expect(finalGoals.getByRole("listitem")).toHaveCount(1);
    await expect(finalGoals).not.toContainText("kg CO₂e");
    await expect(finalGoals).not.toContainText(/by|·|this term/);
    await expect(
      lateHandover.getByRole("list", { name: "Term results" }),
    ).toContainText("by 2035");
    await expect(lateHandover).not.toContainText("delivered MWh");
    await expect(finalGoals.getByRole("listitem").first()).toContainText(
      /Emit ≤.*tonnes CO₂e/,
    );
    await expect(
      lateHandover.getByRole("button", { name: "Begin next term" }),
    ).toBeVisible();
    if (
      process.env.REVIEW_SCREENSHOT_DIR &&
      info.project.name === "mobile-360px"
    ) {
      await lateHandover
        .getByRole("heading", { name: "Term 8 complete" })
        .click();
      await lateHandover.screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          "legacy-campaign-final-preview-mobile-dark.png",
        ),
      });
    }
    await expect(lateHandover).not.toContainText("1882 dollars");
    await finalGoals.getByRole("listitem").last().scrollIntoViewIfNeeded();
    await expect(finalGoals.getByRole("listitem").last()).toBeVisible();
    await expect(
      lateHandover.getByRole("button", { name: "Begin next term" }),
    ).toBeVisible();
    await lateHandover.getByRole("button", { name: "Begin next term" }).click();
    await expect(lateHandover).toHaveCount(0);
    const finalCompany = await waitForSavedGame(
      page,
      (game) => game.campaign?.generationIndex === 8,
      "The campaign save contains the final term",
      saveId,
    );
    expect(finalCompany.objectiveProgress?.completedMonths).toBe(0);
    await expect.poll(cameraScale).toBeCloseTo(openingScale * 0.64, 5);
    const finalScale = await cameraScale();
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(map.locator('canvas[data-renderer="ready"]')).toBeVisible();
    expect(await cameraScale()).toBeCloseTo(finalScale, 5);
  });
}

for (const theme of ["dark"] as const) {
  test(`only the ninth campaign term opens the ranked result in ${theme}`, async ({
    page,
  }, info) => {
    test.skip(!REVIEW_PROJECTS.includes(info.project.name));
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await installLeaderboardFixture(page, 1);
    await page.goto("/?campaign=legacy");
    await expect(
      page.getByRole("button", { name: "Start campaign", exact: true }),
    ).toBeVisible();
    const native =
      (await page.getByRole("group", { name: "Steam leaderboard" }).count()) >
      0;
    await page
      .getByRole("button", { name: "Start campaign", exact: true })
      .click();
    await expect(page.locator("#mapPane")).toBeVisible();
    await page
      .getByRole("button", { name: "pause", exact: true })
      .first()
      .click();
    await editSavedGame(page, (save) => {
      loadSimData(save.game.location);
      let game = save.game;
      for (let index = 0; index < 8; index++) {
        game = gameReducer(
          closeProtocolGeneration(game),
          continueLegacyCampaign(),
        );
      }
      save.game = prepareClosingProtocolGeneration(game);
      expect(save.game.campaign?.completedTerms).toHaveLength(8);
      expect(
        parseSave(JSON.parse(JSON.stringify(encodeSave(save)))),
      ).not.toBeNull();
    });
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.locator("#mapPane")).toBeVisible();
    await page
      .getByRole("button", { name: "normal speed", exact: true })
      .first()
      .click();
    const result = page.getByRole("dialog", {
      name: "Campaign complete!",
      exact: true,
    });
    await expect(result).toBeVisible();
    await expect(result.locator("..")).toHaveCSS("opacity", "1");
    const metrics = result.locator(".victoryMetric");
    await expect(metrics.locator("span")).toHaveText([
      "customers",
      "emissions",
      "final net worth",
      "Demand not met",
    ]);
    await expect(metrics).toHaveCount(4);
    expect(
      new Set(
        await metrics.evaluateAll((cells) =>
          cells.map((cell) => Math.round(cell.getBoundingClientRect().top)),
        ),
      ).size,
    ).toBe(2);
    await expect(
      metrics
        .filter({ hasText: "final net worth" })
        .locator('[data-concept="money"]'),
    ).toBeVisible();
    await expectDialogToFit(result);
    const board = result.getByRole("region", { name: /Leaderboard ·/ });
    await board.scrollIntoViewIfNeeded();
    await expect(board).toBeVisible();
    await expect(board.getByRole("row", { name: "This run" })).toBeVisible();
    await expect(
      result.getByText(
        native ? "New personal best" : "Sign in to join the leaderboard",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      result.getByRole("button", { name: "Play campaign again" }),
    ).toBeVisible();
    if (native)
      await expect(
        board.getByRole("cell", { name: "Rank 1", exact: true }),
      ).toBeVisible();
    if (process.env.REVIEW_SCREENSHOT_DIR && native) {
      await metrics.last().scrollIntoViewIfNeeded();
      await expect(metrics.first()).toBeInViewport({ ratio: 1 });
      await expect(metrics.last()).toBeInViewport({ ratio: 1 });
      await page.evaluate(() => document.fonts.ready);
      await result.screenshot({
        animations: "disabled",
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `campaign-result-${theme}-${info.project.name}.png`,
        ),
      });
      await result
        .getByRole("region", { name: "Mission results", exact: true })
        .screenshot({
          path: path.join(
            process.env.REVIEW_SCREENSHOT_DIR,
            `campaign-summary-${theme}-${info.project.name}.png`,
          ),
        });
    }
    await result
      .getByRole("button", { name: "Keep playing", exact: true })
      .click();
    expect(await readSavedGame(page)).toBeUndefined();
    await page
      .getByRole("button", { name: "pause", exact: true })
      .first()
      .click();
    await expect(
      page.getByRole("dialog", { name: "Campaign complete!", exact: true }),
    ).toHaveCount(0);
  });
}

for (const theme of ["dark"] as const) {
  test(
    "successor timeline fits the current 20-year term in " + theme,
    async ({ page }, info) => {
      test.skip(!REVIEW_PROJECTS.includes(info.project.name));
      await page.addInitScript((mode) => {
        localStorage.clear();
        localStorage.setItem("theme", mode);
        localStorage.setItem("audioEnabled", "false");
      }, theme);
      await page.goto("/?campaign=legacy");
      await page
        .getByRole("button", { name: "Start campaign", exact: true })
        .click();
      await expect(page.locator("#mapPane")).toBeVisible();
      await page
        .getByRole("button", { name: "pause", exact: true })
        .first()
        .click();
      await editSavedGame(page, (save) => {
        loadSimData(save.game.location);
        save.game = gameReducer(
          closeProtocolGeneration(save.game),
          continueLegacyCampaign(),
        );
        expect(save.game.campaign?.termStartMonth).toBe(240);
        expect(
          parseSave(JSON.parse(JSON.stringify(encodeSave(save)))),
        ).not.toBeNull();
      });
      await page.reload();
      await page.getByRole("button", { name: "Continue", exact: true }).click();

      const insights = page.locator(".insights:visible");
      await openPane(
        insights,
        page.getByRole("button", { name: "Insights", exact: true }),
      );
      await expect(insights.locator(".uplot").first()).toBeVisible();
      const fit = insights.getByRole("button", { name: "Fit full timeline" });
      await expect(fit).toBeEnabled();
      await fit.click();
      await expect(
        insights.getByLabel(/Displayed date range:/),
      ).toHaveAttribute("aria-label", "Displayed date range: 1902–21");
      await expect(fit).toBeDisabled();
      if (
        process.env.REVIEW_SCREENSHOT_DIR &&
        info.project.name === "mobile-390px"
      ) {
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({
          animations: "disabled",
          path: path.join(
            process.env.REVIEW_SCREENSHOT_DIR,
            "successor-fit-" + theme + "-" + info.project.name + ".png",
          ),
        });
      }
    },
  );
}

test("a later-generation URL opens campaign setup instead of a fresh successor company", async ({
  page,
}, info) => {
  test.skip(!REVIEW_PROJECTS.includes(info.project.name));
  await page.addInitScript(() => localStorage.clear());
  await page.goto("/?scenario=123");
  await expect(
    page.getByRole("heading", { name: "Legacy campaign", exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/campaign=legacy/);
  await page
    .getByRole("button", { name: "Start campaign", exact: true })
    .click();
  await expect(page.locator("#mapPane")).toBeVisible();
  const game = await readSavedGame(page);
  expect(game?.scenarioId).toBe(117);
  expect(game?.startingYear).toBe(1882);
  expect(game?.campaign?.generationIndex).toBe(0);
});
