import { expect, test, type Page } from "./fixtures";
import {
  openTutorialChapterMenu,
  skipTutorialChapter,
  tutorialMap,
} from "./tutorial-fixture";
import { reviewScreenshot } from "./review-screenshot";

const hud = (page: Page) => page.locator(".tutorialHud");

const solar = (page: Page) =>
  tutorialMap(page).locator('[data-map-facility="Solar"][data-owned="true"]');

test("a tutorial campaign carries its grid, saves exercises, and restores the chapter checklist", async ({
  page,
}, testInfo) => {
  test.setTimeout(90000);
  await page.addInitScript(
    (theme) => {
      localStorage.setItem("audioEnabled", "false");
      localStorage.setItem("theme", theme);
    },
    testInfo.project.use.hasTouch ? "dark" : "light",
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Tutorial", exact: true }).click();

  await expect(hud(page)).toContainText("Chapter 1: Electricity");
  await expect(solar(page)).toBeAttached();
  const startingSite = await solar(page).getAttribute("data-map-target");
  const clock = page.locator("#appbar [data-game-minute]");
  const openingMinute = await clock.getAttribute("data-game-minute");
  const viewport = tutorialMap(page).locator(".territoryMapViewport");
  if (!testInfo.project.use.hasTouch) {
    const scale = await viewport.getAttribute("data-camera-scale");
    const bounds = await viewport.boundingBox();
    await page.mouse.move(
      bounds!.x + bounds!.width / 2,
      bounds!.y + bounds!.height / 2,
    );
    await page.mouse.wheel(0, -180);
    await expect(viewport).not.toHaveAttribute("data-camera-scale", scale!);
  }
  const cameraScale = await viewport.getAttribute("data-camera-scale");

  await skipTutorialChapter(page);
  await expect(hud(page)).toContainText("Chapter 2: Generators");
  await expect(solar(page)).toHaveAttribute("data-map-target", startingSite!);
  await expect(clock).toHaveAttribute("data-game-minute", openingMinute!);
  await expect(viewport).toHaveAttribute("data-camera-scale", cameraScale!);
  await reviewScreenshot(hud(page), {
    path: testInfo.outputPath("campaign-chapter-2.png"),
    animations: "disabled",
  });

  const openingGoal = await hud(page).locator(".tutorialHudAction").innerText();
  await page
    .getByRole("navigation", { name: "Game actions" })
    .getByRole("button", { name: "Build", exact: true })
    .click();
  await expect(hud(page).locator(".tutorialHudAction")).not.toHaveText(
    openingGoal,
  );
  const restart = page.getByRole("dialog", { name: "Restart this chapter?" });
  await openTutorialChapterMenu(page, "Restart chapter");
  await expect(restart.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(restart).toBeHidden();
  await expect(hud(page).locator(".tutorialHudAction")).not.toHaveText(
    openingGoal,
  );

  await openTutorialChapterMenu(page, "Restart chapter");
  await restart.getByRole("button", { name: "Restart chapter" }).click();
  await expect(hud(page).locator(".tutorialHudAction")).toHaveText(openingGoal);

  await openTutorialChapterMenu(page, "Skip chapter");
  const handoff = page.getByRole("dialog", { name: "Skip this chapter?" });
  await expect(handoff).toContainText("The next chapter uses its own grid.");
  await expect(handoff).toContainText("Practice on your grid");
  await reviewScreenshot(handoff, {
    path: testInfo.outputPath("campaign-skip-handoff.png"),
  });
  await handoff.getByRole("button", { name: "Skip chapter" }).click();
  await expect(hud(page)).toContainText("Chapter 3: Storage");
  await expect(solar(page)).toHaveCount(0);
  await openTutorialChapterMenu(page, "Practice on your grid");
  await expect(hud(page)).toHaveCount(0);
  await expect(solar(page)).toHaveAttribute("data-map-target", startingSite!);

  await page.reload();
  await page
    .getByRole("button", { name: "Resume tutorial", exact: true })
    .click();
  await expect(hud(page)).toContainText("Chapter 3: Storage");
  await expect(solar(page)).toHaveCount(0);
  await openTutorialChapterMenu(page, "Earlier chapters");
  const review = page.getByRole("dialog", { name: "Earlier chapters" });
  await review.getByText("Chapter 1: Electricity").click();
  await expect(
    review.getByText("Inspect the coal plant on the map"),
  ).toBeVisible();
  await expect(
    review.getByText(/^With Solar paused, Coal ramped up/),
  ).toBeVisible();
});
