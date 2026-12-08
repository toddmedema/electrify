import {
  completeTutorialSolarDemonstration,
  continueAfterTutorialNoon,
  readTutorialSupplyChart,
  selectTutorialLesson,
} from "./tutorial-fixture";
import { expect, test } from "./fixtures";
import { TUTORIALS } from "../src/data/Scenarios";
import { tutorialChapterName } from "../src/TutorialCampaign";

test.use({ serviceWorkers: "block" });
// The next chapter's data fetch races the real dev server, which can outlast the default
// expect window and the 45s budget; the fake clock makes everything else instant.
test.setTimeout(120000);

test("dismissing an achievement notification during loading leaves the next mission playable", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("audioEnabled", "false");
  });
  await page.clock.install();
  await page.goto("/");
  await selectTutorialLesson(page, 0);
  await readTutorialSupplyChart(page);
  await page.getByRole("button", { name: "normal speed", exact: true }).click();
  await continueAfterTutorialNoon(page);
  await completeTutorialSolarDemonstration(page);
  await page.getByRole("button", { name: "normal speed", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: /Chapter complete!/ }),
  ).toBeVisible({ timeout: 60000 });
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  // Hold the next mission's data so card dismissal definitely precedes loaded().
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/data/**", async (route) => {
    await held;
    await route.continue();
  });
  try {
    await page
      .getByRole("button", { name: "Next chapter", exact: true })
      .click();
    await page.clock.runFor(1000);
    // The campaign's chapter handoff keeps the scenario mounted, so the open tile inspector
    // (also a dialog) stays; only the completion dialog closes.
    await expect(page.getByRole("dialog", { name: /complete!/ })).toBeHidden();
    await page.getByRole("button", { name: /Dismiss First Spark/ }).click();
    await expect(page.locator(".achievementToastPanel")).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Achievements", exact: true }),
    ).toBeHidden();
    release();
    await page.clock.resume();
    // This objective appears only after loaded() and its delayed restoration both finish.
    // Both share that data-loaded gate, so both get the wide window.
    await expect(
      page
        .getByRole("region", {
          // An exact name: a RegExp built from a template literal would drop the backslash
          // in \d, so the digits must be spelled from the scenario data.
          name: `${tutorialChapterName(TUTORIALS[1].id)} 1 of ${
            TUTORIALS[1].tutorialSteps!.length
          }`,
          exact: true,
        })
        .getByText("Open Build", {
          exact: true,
        }),
    ).toBeVisible({ timeout: 30000 });
    await expect(
      page.getByRole("region", { name: "Territory map workspace" }),
    ).toBeVisible({ timeout: 30000 });
  } finally {
    release();
    await page.unrouteAll({ behavior: "wait" });
  }
});
