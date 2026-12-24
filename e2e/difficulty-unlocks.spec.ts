import path from "node:path";
import { expect, test } from "./fixtures";
import { DIFFICULTY_STORAGE_KEY } from "./difficulty-fixture";
import { readSavedGame } from "./save-fixture";
import type { ChallengeInvitation } from "../src/Types";

test("Game details keeps even space between the briefing, setup and scores", async ({
  page,
}) => {
  await page.goto("/?scenario=111");
  const start = page.getByRole("button", { name: "Start game", exact: true });
  await expect(start).toBeVisible();
  await expect(page.locator("#leaderboard-title")).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
  const gaps = await page
    .locator(
      ".scenarioHero, .scenarioWatchOut, .scenarioGoals, .difficultyPicker, .utilityPickers, #leaderboard-title",
    )
    .evaluateAll((sections) => {
      const boxes = sections.map((section) => section.getBoundingClientRect());
      return boxes.slice(1).map((box, i) => box.top - boxes[i].bottom);
    });
  const width = page.viewportSize()!.width;
  if (width >= 700) {
    const button = (await start.boundingBox())!;
    const selectors = page.locator(".utilityPickers .MuiOutlinedInput-root");
    await expect(selectors).toHaveCount(2);
    for (const selector of await selectors.all()) {
      const box = (await selector.boundingBox())!;
      expect(box.y).toBeCloseTo(button.y, 0);
      expect(box.height).toBeCloseTo(button.height, 0);
    }
  }
  if (width >= 900) {
    expect(gaps).toHaveLength(5);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1);
    expect(Math.min(...gaps)).toBeGreaterThan(16);
  } else {
    await expect(start).toBeInViewport({ ratio: 1 });
  }
});

test("enlarged difficulty labels stay inside their controls", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem("interfaceScale", "2"));
  await page.goto("/?scenario=111");
  const picker = page.getByRole("group", { name: "Difficulty", exact: true });
  const buttons = picker.getByRole("button");
  await expect(buttons).toHaveCount(5);
  await page.evaluate(() => document.fonts.ready);
  for (const button of await buttons.all()) {
    const bounds = await button.evaluate((element) => {
      const text = document.createRange();
      text.selectNodeContents(element);
      const label = text.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      return { left: label.left - box.left, right: box.right - label.right };
    });
    expect(Math.min(bounds.left, bounds.right)).toBeGreaterThanOrEqual(0);
    if (page.viewportSize()!.width < 600) {
      await expect(button).toHaveText(/Beginner|Easy|Medium|Hard|Expert/);
      expect(await button.innerText()).not.toBe("");
    }
  }
  const easy = picker.getByRole("button", { name: "Easy, locked" });
  await easy.focus();
  await page.keyboard.press("Enter");
  await expect(
    picker.getByRole("button", { name: "Beginner" }),
  ).toHaveAttribute("aria-pressed", "true");
});

for (const theme of ["dark"] as const) {
  test(`locked levels explain their requirements and react to progress in ${theme}`, async ({
    page,
  }, info) => {
    await page.addInitScript((mode) => {
      if (!sessionStorage.getItem("difficulty-test-ready")) {
        localStorage.clear();
        sessionStorage.setItem("difficulty-test-ready", "true");
      }
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await page.goto("/?scenario=111");
    const picker = page.getByRole("group", { name: "Difficulty", exact: true });
    const beginner = picker.getByRole("button", {
      name: "Beginner",
      exact: true,
    });
    await expect(beginner).toHaveAttribute("aria-pressed", "true");
    const expert = picker.getByRole("button", {
      name: "Expert, locked",
      exact: true,
    });
    for (const name of ["Easy", "Medium", "Hard", "Expert"]) {
      const locked = picker.getByRole("button", {
        name: `${name}, locked`,
        exact: true,
      });
      await expect(locked).toHaveAttribute("aria-disabled", "true");
      await expect(locked.locator("svg")).toHaveCount(1);
      expect(await locked.innerText()).toBe("");
    }
    // aria-disabled blocks selection; a physical tap/click still explains the lock.
    await expert.scrollIntoViewIfNeeded();
    const lockedBounds = (await expert.boundingBox())!;
    const rowTop = (await beginner.boundingBox())!.y;
    await page.mouse.click(
      lockedBounds.x + lockedBounds.width / 2,
      lockedBounds.y + lockedBounds.height / 2,
    );
    const hint = page.locator(".difficultyLockHint");
    await expect(hint).toContainText(
      "Win a scenario on Hard to unlock Expert.",
    );
    await expect(beginner).toHaveAttribute("aria-pressed", "true");
    await picker
      .getByRole("button", { name: "Easy, locked", exact: true })
      .focus();
    await page.keyboard.press("Enter");
    await expect(hint).toContainText(
      "Win a scenario on Beginner to unlock Easy.",
    );
    await expect(beginner).toHaveAttribute("aria-pressed", "true");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(1);
    for (const control of await picker.getByRole("button").all()) {
      const bounds = (await control.boundingBox())!;
      expect(bounds.y).toBe(rowTop);
      expect(bounds.height).toBeGreaterThanOrEqual(
        info.project.name.startsWith("mobile") ? 44 : 40,
      );
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(
        page.viewportSize()!.width + 1,
      );
    }
    const warningBounds = (await page.getByRole("note").boundingBox())!;
    const controlBounds = (await page
      .locator(".scenarioStartControls")
      .boundingBox())!;
    expect(warningBounds.y + warningBounds.height).toBeLessThanOrEqual(
      controlBounds.y,
    );
    if (process.env.REVIEW_SCREENSHOT_DIR) {
      await page.locator(".leaderboard").getByRole("table").waitFor();
      await expect(page.locator(".leaderboard")).not.toContainText(
        "Loading...",
      );
      await page.locator("#listCard > .scrollable").evaluate((element) => {
        element.scrollTop = 0;
      });
      await page.locator(".screenHeaderTitle").click();
      await expect(picker.locator(".MuiTouchRipple-ripple")).toHaveCount(0);
      await page.mouse.move(0, 0);
      await page.screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `unlocks-${info.project.name}-${theme}.png`,
        ),
        animations: "disabled",
      });
      await page.locator(".scenarioDossier").screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `unlocks-dossier-${info.project.name}-${theme}.png`,
        ),
        animations: "disabled",
      });
    }
    // Another tab / cloud synchronization publishes the same durable, validated win history.
    await page.evaluate((key) => {
      const progress = {
        version: 1,
        earned: [],
        tutorials: [],
        wins: ["100:Intern"],
      };
      localStorage.setItem(
        key,
        JSON.stringify({ version: 1, guest: progress, accounts: {} }),
      );
      dispatchEvent(new StorageEvent("storage", { key }));
    }, DIFFICULTY_STORAGE_KEY);
    const easy = picker.getByRole("button", { name: "Easy", exact: true });
    await expect(easy).toHaveAttribute("aria-disabled", "false");
    await expect(easy).toHaveText("Easy");
    await easy.click();
    await expect(easy).toHaveAttribute("aria-pressed", "true");
    await expect(beginner).toHaveAttribute("aria-pressed", "false");
    // The translucent border also picks up the surface painted beneath it.
    const edge = (element: Element) => {
      const style = getComputedStyle(element);
      return [style.borderTopColor, style.backgroundColor];
    };
    await expect(beginner).toHaveCSS(
      "border-top-color",
      await expert.evaluate(
        (element) => getComputedStyle(element).borderTopColor,
      ),
    );
    await expect
      .poll(() => beginner.evaluate(edge))
      .toEqual(await expert.evaluate(edge));
    await expect(hint).toContainText("on Easy to unlock Medium");
    // A different scenario sees the same account-wide unlock, which survives a refresh.
    await page.evaluate(() => {
      history.pushState(null, "", "/?scenario=101");
      dispatchEvent(new PopStateEvent("popstate"));
    });
    await page.reload();
    await expect(
      picker.getByRole("button", { name: "Easy", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    await expect(page.locator("#appbar:visible").first()).toBeVisible();
    await page.evaluate(() => dispatchEvent(new Event("pagehide")));
    expect((await readSavedGame(page))!.difficulty).toBe("Employee");
  });
}

test("a locked friend challenge keeps its selected difficulty and explains why it cannot start", async ({
  page,
}) => {
  const challenge: ChallengeInvitation = {
    scenarioId: 101,
    difficulty: "CEO",
    target: 500,
  };
  await page.goto(
    `/?challenge=${encodeURIComponent(JSON.stringify(challenge))}`,
  );
  await expect(
    page.getByRole("button", { name: "Start challenge", exact: true }),
  ).toBeDisabled();
  await expect(
    page.locator(".scenarioStartControls").getByRole("status"),
  ).toContainText("on Hard to unlock Expert");
  await expect(
    page.getByRole("group", { name: "Difficulty", exact: true }),
  ).toHaveCount(0);
});
