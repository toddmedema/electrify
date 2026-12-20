import { reviewScreenshot } from "./review-screenshot";
import { installLeaderboardFixture } from "./leaderboard-fixture";
import { openPane } from "./layout";
import { expectDialogToFit } from "./dialog-layout";
import { expect, Page, test } from "./fixtures";
import { editSavedGame, readSavedGame } from "./save-fixture";

type ForecastControls = Window & {
  holdScenarioForecast: boolean;
  releaseScenarioForecast: () => void;
};

async function holdForecastReplies(page: Page, initiallyHeld: boolean) {
  await page.addInitScript((held) => {
    const controls = window as unknown as ForecastControls;
    controls.holdScenarioForecast = held;
    const replies: Array<() => void> = [];
    controls.releaseScenarioForecast = () => {
      controls.holdScenarioForecast = false;
      replies.splice(0).forEach((reply) => reply());
    };
    // Hold real worker replies so the intermediate layout can be inspected deterministically.
    window.Worker = class extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener("message", (event) => {
          if (!controls.holdScenarioForecast || !event.data?.transport) return;
          event.stopImmediatePropagation();
          replies.push(() =>
            this.dispatchEvent(
              new MessageEvent("message", { data: event.data }),
            ),
          );
        });
      }
    };
  }, initiallyHeld);
}

async function releaseForecastReplies(page: Page) {
  await page.evaluate(() =>
    (window as unknown as ForecastControls).releaseScenarioForecast(),
  );
}

test("scenario leaderboard aligns scores in both views", async ({ page }) => {
  await installLeaderboardFixture(page, 1);
  await page.goto("/?scenario=101");
  const board = page.locator("#HighScores");
  for (const expanded of [false, true]) {
    if (expanded)
      await page
        .getByRole("button", { name: "View all scores", exact: true })
        .click();
    const score = board
      .getByRole("row", { name: /Northern Wind/ })
      .getByRole("cell", { name: "900", exact: true });
    await expect(score).toBeVisible();
    await expect(
      board.getByRole("columnheader", { name: "Score", exact: true }),
    ).toHaveCSS("text-align", "right");
    await expect(score).toHaveCSS("text-align", "right");
  }
});

for (const theme of ["light"] as const) {
  test(`scenario tool reflows and dismisses in ${theme} mode`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript((mode) => {
      window.localStorage.clear();
      window.localStorage.setItem("theme", mode);
      window.localStorage.setItem("audioEnabled", "false");
    }, theme);
    if (!testInfo.project.use.hasTouch) await holdForecastReplies(page, true);
    await page.goto("/?scenario=111");
    await page.getByRole("button", { name: "Start game" }).click();
    // The dock's Scenario tool is the way into the full requirements
    const details = page
      .locator("#appbar:visible")
      .getByRole("button", { name: "Scenario", exact: true })
      .first();
    const panel = page.getByRole("region", { name: "Scenario", exact: true });
    await openPane(panel, details);
    await expect(panel).toBeVisible();
    await expect(panel).toContainText("Wildfire Emergency");
    const outlook = panel.getByRole("region", { name: "Score outlook" });
    const plot = outlook.locator(".u-over");
    if (!testInfo.project.use.hasTouch) {
      await expect(plot).toBeVisible();
      await expect(outlook.locator("dl")).toContainText("—");
      // Keep this original canvas mounted while the real forecast arrives.
      await releaseForecastReplies(page);
    }
    await expect(
      panel.getByRole("status", { name: "Scenario forecast" }),
    ).toHaveAttribute("data-status", /^(win|loss|unknown)$/);
    const requirements = panel.getByRole("region", {
      name: "Goals",
    });
    await expect(requirements).not.toContainText(
      /Projected miss|Projected to meet|Projected loss|Not started|Recorded:|months completed|Delivered customer electricity divided/,
    );
    await expect(
      requirements.getByText(
        "Don't leave more than 10% of demand unserved in each of 3 consecutive months.",
        {
          exact: true,
        },
      ),
    ).toBeAttached();
    if (!testInfo.project.use.hasTouch) {
      const bounds = (await plot.boundingBox())!;
      await plot.hover({
        position: { x: bounds.width * 0.65, y: bounds.height / 2 },
      });
      const tooltip = plot.locator(".chartTooltip");
      await expect(tooltip).toBeInViewport({ ratio: 1 });
      // DOM text can exist even if the player sees only the month and score.
      await expect
        .poll(() =>
          tooltip.evaluate((tip) => tip.scrollHeight - tip.clientHeight),
        )
        .toBeLessThanOrEqual(1);
      await expect(tooltip).toContainText(/\d+ points\b/);
      await expect(tooltip).not.toContainText(/Projected/i);
      for (const label of [
        "Service",
        "Financial performance",
        "Environmental impact",
      ]) {
        await expect(tooltip).toContainText(new RegExp(label + ".*[0-9]"));
      }
      await page.screenshot({
        path: testInfo.outputPath("scenario-score-hover.png"),
      });
      await details.hover();
    }
    // Goals lead the tool, above the score outlook the player is reviewing
    const name = panel.getByRole("heading", { name: "Wildfire Emergency" });
    const [nameHandle, requirementsHandle, outlookHandle] = await Promise.all(
      [name, requirements, outlook].map((locator) => locator.elementHandle()),
    );
    const goalsFirst = await page.evaluate(
      ([a, b, c]) =>
        Boolean(a) &&
        Boolean(c) &&
        a!.compareDocumentPosition(b!) & Node.DOCUMENT_POSITION_FOLLOWING &&
        b!.compareDocumentPosition(c!) & Node.DOCUMENT_POSITION_FOLLOWING,
      [nameHandle, requirementsHandle, outlookHandle],
    );
    expect(goalsFirst).toBeTruthy();
    await expect(
      outlook.getByRole("img", { name: /Chart of score/ }),
    ).toBeVisible();
    await outlook
      .getByRole("status", { name: "Scenario forecast" })
      .scrollIntoViewIfNeeded();
    await expect(
      outlook.getByRole("status", { name: "Scenario forecast" }),
    ).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: testInfo.outputPath(`scenario-score-${theme}.png`),
    });
    await expect(panel).not.toContainText("(partial month)");
    await expect(panel).toBeInViewport({ ratio: 1 });
    await expectDialogToFit(panel);
    await expect(
      panel.getByText(/Breakdown appears after your first month/),
    ).toBeAttached();
    // Like every other tool, it leaves the action bar in place
    await expect(details).toBeInViewport();
    const close = panel.getByRole("button", { name: "Close Scenario" });
    await expect(close).toBeInViewport();
    expect(
      await panel.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    const box = await close.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(
      testInfo.project.use.hasTouch ? 44 : 40,
    );
    await close.click();
    await expect(panel).not.toBeVisible();
    // Scoring needs one completed month, not the wildfire event 35 months later.
    // Observe the real clock crossing the boundary without depending on event-pane layout.
    const appbar = page.locator("#appbar:visible").first();
    await expect(appbar).toContainText(/Jan \d{4}/);
    await appbar
      .getByRole("button", { name: "fast speed", exact: true })
      .click();
    await expect(appbar).toContainText(/Feb \d{4}/);
    await page
      .locator("#appbar:visible")
      .getByRole("button", { name: "pause", exact: true })
      .first()
      .click();
    await details.click();
    const score = panel.getByRole("region", { name: "Score breakdown" });
    await expect(score).not.toContainText(
      "Breakdown appears after your first month.",
    );
    await expect(score.locator("dt")).toHaveText([
      "Service",
      "Financial performance",
      "Environmental impact",
    ]);
    await expect(score).not.toContainText("final customers");
    await expect(score.getByText(/points? per/).first()).toBeAttached();
    await expect(
      panel.getByRole("region", { name: "Score outlook" }),
    ).toContainText("Projected final");
    await expect(panel).toBeInViewport({ ratio: 1 });
    await expectDialogToFit(panel);
    await page.keyboard.press("Escape");
    await expect(panel).not.toBeVisible();
    await details.click();
    await expect(panel).toBeVisible();
    await details.click();
    await expect(panel).not.toBeVisible();
  });
}

test("scenario outlook flags insolvency with the first projected month-end", async ({
  page,
}, testInfo) => {
  if (!testInfo.project.use.hasTouch)
    await page.setViewportSize({ width: 1920, height: 1080 });
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem("audioEnabled", "false");
  });
  await page.goto("/?scenario=111");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await expect.poll(async () => Boolean(await readSavedGame(page))).toBe(true);
  await editSavedGame(page, (save) => {
    save.game.lowCashWarningMonth = save.game.date.monthsElapsed;
    for (const tick of save.game.timeline) tick.cash = -10_000_000;
  });
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const panel = page.getByRole("region", { name: "Scenario", exact: true });
  await openPane(
    panel,
    page
      .locator("#appbar:visible")
      .getByRole("button", { name: "Scenario", exact: true })
      .first(),
  );
  const outlook = panel.getByRole("region", { name: "Score outlook" });
  const failure = outlook.getByRole("status", { name: "Scenario forecast" });
  await expect(failure.locator("strong")).toHaveText("Projected loss:");
  // No icon: the label carries the warning, and the text shares the title's left edge
  await expect(failure.locator("svg")).toHaveCount(0);
  const title = outlook.getByRole("heading", { name: "Score outlook" });
  expect((await failure.boundingBox())!.x).toBeCloseTo(
    (await title.boundingBox())!.x,
  );
  await expect(outlook).not.toContainText("If you build nothing");
  await expect(failure.getByRole("listitem").first()).toContainText(
    /Cash below \$0 by \w+ \d{4}\./,
  );
  await expect(
    outlook.getByRole("img", { name: /Projected loss periods shaded/ }),
  ).toBeVisible();
  await expect(panel.getByRole("region", { name: "Goals" })).not.toContainText(
    "Projected miss",
  );
  if (!testInfo.project.use.hasTouch) {
    await expect(page.locator(".gameStage")).toHaveAttribute(
      "data-layout",
      "map",
    );
    // The Scenario window sits on the right, leaving the left half of the map open.
    await expect(page.locator(".gameMapStage")).toBeVisible();
    await expect(panel).toBeInViewport({ ratio: 1 });
    const bounds = (await panel.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(1920 / 2);
    expect(bounds.width).toBeLessThan(1920 / 2);
  }
  await expectDialogToFit(panel);
  await page.screenshot({
    path: testInfo.outputPath(
      testInfo.project.use.hasTouch
        ? "scenario-score-bankruptcy-mobile.png"
        : "scenario-score-sidepanel-desktop.png",
    ),
  });
});

test("score outlook keeps its prediction and height while refreshing", async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem("audioEnabled", "false");
  });
  await holdForecastReplies(page, false);
  await page.goto("/?scenario=111");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const panel = page.getByRole("region", { name: "Scenario", exact: true });
  await openPane(
    panel,
    page
      .locator("#appbar:visible")
      .getByRole("button", { name: "Scenario", exact: true }),
  );
  const outlook = panel.getByRole("region", { name: "Score outlook" });
  const outcome = outlook.getByRole("status", { name: "Scenario forecast" });
  await expect(outcome).toHaveAttribute("data-status", /^(win|loss|unknown)$/);
  const before = await outlook.boundingBox();
  const figures = await outlook.locator("dl").innerText();
  const prediction = await outcome.innerText();
  await page.evaluate(() =>
    Object.assign(window, { holdScenarioForecast: true }),
  );
  const bar = page.locator("#appbar:visible");
  await bar.getByRole("button", { name: "fast speed", exact: true }).click();
  await expect(bar).toContainText(/Feb \d{4}/);
  await bar.getByRole("button", { name: "pause", exact: true }).click();
  const updating = outlook.getByRole("status", {
    name: "Updating score outlook",
  });
  await expect(updating).toBeVisible();
  await expect(outlook.locator("dl")).toHaveText(figures, {
    useInnerText: true,
  });
  await expect(outcome).toHaveText(prediction, { useInnerText: true });
  expect((await outlook.boundingBox())!.height).toBeCloseTo(before!.height, 0);
  const title = await outlook
    .getByRole("heading", { name: "Score outlook", exact: true })
    .boundingBox();
  const label = await updating.boundingBox();
  expect(label!.x).toBeGreaterThan(title!.x + title!.width);
  expect(
    Math.abs(label!.y + label!.height / 2 - title!.y - title!.height / 2),
  ).toBeLessThanOrEqual(1);
  await reviewScreenshot(page, {
    path: info.outputPath("score-outlook-updating.png"),
    animations: "disabled",
  });
  await releaseForecastReplies(page);
  await expect(updating).toHaveCount(0);
  await expect(outcome).toHaveAttribute("data-status", /^(win|loss|unknown)$/);
});
