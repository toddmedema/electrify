import {
  completeTutorialSolarDemonstration,
  readTutorialSupplyChart,
} from "./tutorial-fixture";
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

// Regression test. Advancing from the start-clock action should keep the clock running
// until the authored demonstration pauses it at noon.
test("starting the clock carries a running clock into Mission 1's noon observation", async ({
  page,
}) => {
  await reachStartTimeStep(page);
  await page.getByRole("button", { name: "normal speed" }).click();
  await expect(page.getByText("Watch the grid until noon")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "normal speed" }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("Exit returns directly to the main menu and leaves the unfinished tutorial available", async ({
  page,
}) => {
  await reachStartTimeStep(page);
  await page
    .locator(".tutorialHud")
    .getByRole("button", { name: "Exit", exact: true })
    .click();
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

for (const explicitlyExit of [false, true]) {
  test(`main menu does not record an unfinished tutorial (exit=${explicitlyExit})`, async ({
    page,
  }) => {
    await reachStartTimeStep(page);
    await page
      .getByRole("button", { name: "normal speed", exact: true })
      .click();
    await completeTutorialSolarDemonstration(page);
    if (explicitlyExit) {
      await page
        .locator(".tutorialHud")
        .getByRole("button", { name: "Exit", exact: true })
        .click();
      await expect(page.locator(".tutorialHud")).toBeHidden();
    }
    if (!explicitlyExit) {
      await page.getByRole("button", { name: "menu", exact: true }).click();
      await page
        .getByRole("menuitem", { name: "Main menu", exact: true })
        .click();
    }
    await page.getByRole("button", { name: "Tutorials", exact: true }).click();
    await expect(
      page.getByText("Inspect the coal plant on the map", { exact: true }),
    ).toBeVisible();
  });
}
