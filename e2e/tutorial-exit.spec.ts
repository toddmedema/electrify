import { readTutorialSupplyChart } from "./tutorial-fixture";
import { expect, Page, test } from "./fixtures";

async function reachStartTimeStep(page: Page) {
  await page.addInitScript(() => window.localStorage.clear());
  await page.goto("/");
  await page.getByRole("button", { name: "Tutorials", exact: true }).click();
  await readTutorialSupplyChart(page);
  await expect(
    page.getByText("Start the clock", { exact: true }),
  ).toBeVisible();
}

// Regression test. Entering Mission 1's capstone rebuilt the scenario, which reloaded the game
// and paused the clock the player had just started with 1x
test("tapping 1x carries a running clock into Mission 1's final step", async ({
  page,
}) => {
  await reachStartTimeStep(page);
  await page.getByRole("button", { name: "normal speed" }).click();
  await expect(
    page.getByText("Reach midnight without a blackout"),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "normal speed" }),
  ).toHaveAttribute("aria-pressed", "true");
});

// Leaving the tutorial is the game menu's job now that the HUD has no Exit button of its own.
test("the game menu returns directly to the main menu and leaves the unfinished tutorial available", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Tutorials", exact: true }).click();
  const hud = page.locator(".tutorialHud");
  await expect(hud).toContainText("Inspect the coal plant on the map");
  await expect(
    hud.getByRole("button", { name: "Exit", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Main menu", exact: true }).click();
  await expect(page.locator(".tutorialHud")).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".snackbarContent")).toBeHidden();
  await page.getByRole("button", { name: "Tutorials", exact: true }).click();
  await expect(
    page.getByText("Inspect the coal plant on the map", { exact: true }),
  ).toBeVisible();
});

test("main menu does not record an unfinished tutorial", async ({ page }) => {
  await reachStartTimeStep(page);
  await page.getByRole("button", { name: "normal speed", exact: true }).click();
  await expect(
    page.getByText("Reach midnight without a blackout"),
  ).toBeVisible();
  await page.getByRole("button", { name: "pause", exact: true }).click();
  await page.getByRole("button", { name: "menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Main menu", exact: true }).click();
  await page.getByRole("button", { name: "Tutorials", exact: true }).click();
  await expect(
    page.getByText("Inspect the coal plant on the map", { exact: true }),
  ).toBeVisible();
});
