import { expect, test, type Page } from "./fixtures";
import {
  buildTutorialProject,
  completeTutorialSolarDemonstration,
  continueAfterTutorialNoon,
  openTutorialChapterMenu,
  readTutorialSupplyChart,
  tutorialMap,
} from "./tutorial-fixture";
import { reviewScreenshot } from "./review-screenshot";
import { TUTORIAL_PEAKER, TUTORIAL_SOLAR } from "../src/data/TutorialMap";

const hud = (page: Page) => page.locator(".tutorialHud");
const goal = (page: Page, text: string, timeout?: number) =>
  expect(hud(page).locator(".tutorialHudAction")).toHaveText(text, { timeout });
const gameAction = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Game actions" })
    .getByRole("button", { name, exact: true });
const action = (page: Page, name: string) => gameAction(page, name).click();

const solar = (page: Page) =>
  tutorialMap(page).locator('[data-map-facility="Solar"][data-owned="true"]');

test("a tutorial campaign carries its live grid and reopens only the saved chapter", async ({
  page,
}, testInfo) => {
  test.setTimeout(240000);
  await page.emulateMedia({ reducedMotion: "reduce" });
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

  // The game menu offers no skip or restart: a chapter advances when it is done.
  await readTutorialSupplyChart(page);
  await page.getByRole("button", { name: "normal speed", exact: true }).click();
  await continueAfterTutorialNoon(page);
  await completeTutorialSolarDemonstration(page);
  await page.getByRole("button", { name: "fast speed", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: /Chapter complete!/ }),
  ).toBeVisible({ timeout: 45000 });
  // The clock froze when the capstone succeeded; the handoff must keep it exactly there.
  const handoffMinute = await clock.getAttribute("data-game-minute");
  await page.getByRole("button", { name: "Next chapter", exact: true }).click();

  await expect(hud(page)).toContainText("Chapter 2: Generators");
  await expect(solar(page)).toHaveAttribute("data-map-target", startingSite!);
  expect(Number(handoffMinute)).toBeGreaterThan(Number(openingMinute));
  await expect(clock).toHaveAttribute("data-game-minute", handoffMinute!);
  await expect(viewport).toHaveAttribute("data-camera-scale", cameraScale!);
  await reviewScreenshot(hud(page), {
    path: testInfo.outputPath("campaign-chapter-2.png"),
    animations: "disabled",
  });

  // The menu still gets a look mid-chapter: it offers no way to cut the chapter short.
  await page.getByRole("button", { name: "menu", exact: true }).click();
  const gameMenu = page.getByRole("dialog", { name: "Game menu" });
  for (const removed of [
    "Review this chapter",
    "Skip chapter",
    "Restart chapter",
    "Next chapter",
  ])
    await expect(
      gameMenu.getByRole("button", { name: removed, exact: true }),
    ).toHaveCount(0);
  await expect(
    gameMenu.getByRole("button", { name: "Main menu", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(gameMenu).toBeHidden();

  await action(page, "Build");
  await goal(page, "Build a gas peaker");
  await buildTutorialProject(page, "Natural Gas Peaker", {
    siteCue: "absent",
    guide: TUTORIAL_PEAKER,
  });
  await goal(page, "Select 1× to watch construction advance");
  await action(page, "Fleet");
  const peaker = page.locator(
    '.facilityRow[data-facility="Natural Gas Peaker"]',
  );
  const disclosure = peaker.locator(".facilityDisclosure");
  if ((await disclosure.getAttribute("aria-expanded")) !== "true")
    await disclosure.click();
  await peaker
    .getByRole("button", { name: "Cancel construction of Natural Gas Peaker" })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Cancel construction", exact: true })
    .click();
  await goal(page, "Build a gas peaker");
  // Reload restarts Chapter 2, not its previous step or its live carried grid.
  await page.reload();
  await page
    .getByRole("button", { name: "Resume tutorial", exact: true })
    .click();
  await expect(hud(page)).toContainText("Chapter 2: Generators");
  await goal(page, "Open Build");
  await reviewScreenshot(hud(page), {
    path: testInfo.outputPath("resumed-chapter-2.png"),
    animations: "disabled",
  });
  await expect(solar(page)).toHaveCount(0);
  await expect(clock).not.toHaveAttribute("data-game-minute", handoffMinute!);
  await action(page, "Build");
  await goal(page, "Build a gas peaker");
  await buildTutorialProject(page, "Natural Gas Peaker", {
    siteCue: "absent",
    guide: TUTORIAL_PEAKER,
  });
  await goal(page, "Select 1× to watch construction advance");
  const slow = page.getByRole("button", { name: "slow speed", exact: true });
  await expect(slow).toHaveClass(/tutorialTarget/);
  await slow.click();
  await goal(page, "Build a second type of generator");
  await page.getByRole("button", { name: "pause", exact: true }).click();
  await buildTutorialProject(page, "Solar", { guide: TUTORIAL_SOLAR });
  await expect(
    page.getByRole("dialog", { name: /Chapter complete!/ }),
  ).toBeVisible({ timeout: 45000 });
  await page.getByRole("button", { name: "Next chapter", exact: true }).click();

  await expect(hud(page)).toContainText("Chapter 3: Storage");
  await expect(solar(page)).toHaveCount(0);
  await openTutorialChapterMenu(page, "Practice on your grid");
  await expect(hud(page)).toHaveCount(0);
  // Practice still restores the live chapter-two grid, not the grid lost on reload.
  await expect(solar(page)).toHaveCount(1);

  await page.reload();
  await page
    .getByRole("button", { name: "Resume tutorial", exact: true })
    .click();
  await expect(hud(page)).toContainText("Chapter 3: Storage");
  await expect(solar(page)).toHaveCount(0);
  await page.getByRole("button", { name: "menu", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Practice on your grid", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("dialog", { name: "Game menu" })
    .getByRole("button", { name: "Earlier chapters", exact: true })
    .click();
  const review = page.getByRole("dialog", { name: "Earlier chapters" });
  await review.getByText("Chapter 1: Electricity").click();
  await expect(
    review.getByText("Inspect the coal plant on the map"),
  ).toBeVisible();
  await expect(
    review.getByText(/^With Solar paused, Coal ramped up/),
  ).toBeVisible();
});
