import {
  completeTutorialSolarDemonstration,
  continueAfterTutorialNoon,
  openTutorialChapterMenu,
  readTutorialSupplyChart,
  selectTutorialLesson,
} from "./tutorial-fixture";
import { expect, Page, test } from "./fixtures";
import { reviewScreenshot } from "./review-screenshot";
import {
  SAVE_DATABASE_NAME,
  TUTORIAL_CHAPTER_KEY,
} from "../src/SaveRepository";

async function reachStartTimeStep(page: Page) {
  await page.addInitScript(() => window.localStorage.clear());
  await page.goto("/");
  await selectTutorialLesson(page, 0);
  await readTutorialSupplyChart(page);
  await expect(
    page.getByText("Start the clock", { exact: true }),
  ).toBeVisible();
}

// Regression test. Advancing from the start-clock action should keep the clock running
// until the authored demonstration pauses it at noon.
test("starting the clock carries a running clock into Mission 1's noon observation", async ({
  page,
}) => {
  await reachStartTimeStep(page);
  await page.getByRole("button", { name: "slow speed" }).click();
  const hud = page.locator(".tutorialHud");
  await expect(hud).toContainText("Watch the grid until noon");
  await expect(
    hud.getByRole("button", { name: "Next", exact: true }),
  ).toBeDisabled();
  const paused = page.getByRole("button", { name: "pause", exact: true });
  await expect(paused).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "normal speed" }).click();
  await expect(paused).toHaveAttribute("aria-pressed", "true");
  await expect(hud).toContainText("Watch the grid until noon");
  await continueAfterTutorialNoon(page);
  await expect(hud).toContainText("Pause Solar");
});

// Leaving the tutorial is the game menu's job now that the HUD has no Exit button of its own.
test("the game menu returns directly to the main menu and leaves the unfinished tutorial available", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Tutorial", exact: true }).click();
  const hud = page.locator(".tutorialHud");
  await expect(hud).toContainText("Inspect the coal plant on the map");
  await expect(
    hud.getByRole("button", { name: "Exit", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "menu", exact: true }).click();
  const menu = page.getByRole("dialog", { name: "Game menu" });
  const leave = menu.getByRole("button", { name: "Main menu", exact: true });
  await expect(leave).toHaveAccessibleDescription(
    "You’ll restart this chapter when you return.",
  );
  await reviewScreenshot(menu, {
    path: testInfo.outputPath("tutorial-return-note.png"),
    animations: "disabled",
  });
  await leave.click();
  await expect(page.locator(".tutorialHud")).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Resume tutorial", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".snackbarContent")).toBeHidden();
  // Leaving and re-entering starts at the chapter's first step.
  await selectTutorialLesson(page, 0);
  await expect(
    page.getByText("Inspect the coal plant on the map", { exact: true }),
  ).toBeVisible();
});

test("resuming an unfinished tutorial restarts the chapter", async ({
  page,
}) => {
  await reachStartTimeStep(page);
  await page.getByRole("button", { name: "normal speed", exact: true }).click();
  await continueAfterTutorialNoon(page);
  await completeTutorialSolarDemonstration(page);
  await openTutorialChapterMenu(page, "Main menu");
  // An unfinished chapter resumes from its authored opening, not its previous step.
  await selectTutorialLesson(page, 0);
  await expect(
    page.getByText("Inspect the coal plant on the map", { exact: true }),
  ).toBeVisible();
});

test("an unavailable saved chapter can be replaced after confirmation", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Tutorial", exact: true }).click();
  const opening = page.getByText("Inspect the coal plant on the map", {
    exact: true,
  });
  await expect(opening).toBeVisible();
  await openTutorialChapterMenu(page, "Main menu");
  const resume = page.getByRole("button", {
    name: "Resume tutorial",
    exact: true,
  });
  await expect(resume).toBeVisible();

  await page.evaluate(
    ({ databaseName, chapterKey }) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(databaseName);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction("sync", "readwrite");
          const checkpoints = transaction.objectStore("sync");
          checkpoints.put({ key: chapterKey, value: 999 });
          transaction.onabort = () => {
            db.close();
            reject(transaction.error);
          };
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      }),
    { databaseName: SAVE_DATABASE_NAME, chapterKey: TUTORIAL_CHAPTER_KEY },
  );

  const recovery = page.getByRole("dialog", {
    name: "Could not open the tutorial",
  });
  await resume.click();
  await expect(recovery).toBeVisible();
  await recovery.getByRole("button", { name: "Cancel", exact: true }).click();
  await resume.click();
  await expect(recovery).toBeVisible();
  await recovery
    .getByRole("button", { name: "Start over", exact: true })
    .click();
  await expect(opening).toBeVisible();

  await openTutorialChapterMenu(page, "Main menu");
  await resume.click();
  await expect(opening).toBeVisible();
});
