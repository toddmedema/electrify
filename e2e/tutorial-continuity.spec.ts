import { expect, test } from "./fixtures";
import { reviewScreenshot } from "./review-screenshot";
import { startTutorialMission } from "./tutorial-fixture";

test("resizing keeps the Finances lesson waiting for its dock action", async ({
  page,
}, info) => {
  const dark = info.project.name.startsWith("mobile-");
  await startTutorialMission(page, 4, dark ? "dark" : "light");
  const hud = page.locator(".tutorialHud");
  const insights = page.getByRole("button", { name: "Insights", exact: true });
  const phoneWidth = info.project.name === "mobile-360px" ? 360 : 390;
  for (const width of [360, 390, 768, 884, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(hud).toContainText("Open Insights");
    await expect(insights).toHaveClass(/tutorialTarget/);
    await expect(insights).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".tutorialTargetRing:visible")).toHaveCount(1);
    if (width === 1280) {
      await expect(hud).toHaveAttribute("data-placement", "top");
      await expect
        .poll(async () => {
          const [box, dock, target] = await Promise.all([
            hud.boundingBox(),
            page.locator("#navfooter").boundingBox(),
            insights.boundingBox(),
          ]);
          if (!box || !dock || !target) return false;
          const gap = dock.y - (box.y + box.height);
          return (
            gap > 0 &&
            gap <= 32 &&
            box.x <= target.x + target.width / 2 &&
            box.x + box.width >= target.x + target.width / 2
          );
        })
        .toBe(true);
      if (!dark)
        await reviewScreenshot(page, {
          path: info.outputPath("tutorial-dock-desktop.png"),
        });
    } else {
      await expect(hud).not.toHaveAttribute("data-placement");
      if (width === phoneWidth && dark)
        await reviewScreenshot(page, {
          path: info.outputPath("tutorial-dock-phone.png"),
        });
    }
  }
  await insights.click();
  await expect(hud).toContainText("Compare revenue and costs");
  await page.getByRole("button", { name: /^Charts \(/ }).click();
  for (const name of ["Profit", "Finance details"]) {
    const layer = page.getByRole("checkbox", { name, exact: true });
    await expect(layer).toBeChecked();
    await expect(layer).toBeDisabled();
  }
});

test("Pricing preserves the chosen rate while switching to Insights and starting the challenge", async ({
  page,
}) => {
  await startTutorialMission(page, 3);
  await page.getByRole("button", { name: "Programs", exact: true }).click();
  const rate = page.locator("#rateSlider input");
  await rate.fill("0.061");
  await rate.press("ArrowLeft");
  const chosenRate = "0.06";
  const hud = page.locator(".tutorialHud");
  const next = hud.getByRole("button", { name: "Next", exact: true });
  await expect(hud).toContainText("Find customer growth in Insights");
  const clock = page.locator("#appbar [data-game-minute]");
  const minute = (await clock.getAttribute("data-game-minute"))!;
  await hud.getByRole("button", { name: "Back", exact: true }).click();
  await expect(hud).toContainText("Set a rate below the market price");
  await expect(rate).toBeVisible();
  await expect(rate).toHaveValue(chosenRate);
  await expect(page.locator("#rateSlider")).toHaveClass(/tutorialTarget/);
  await hud.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(hud).toContainText("Find customer growth in Insights");
  await expect(clock).toHaveAttribute("data-game-minute", minute);
  for (const width of [390, 768, 884, 1280]) {
    await page.setViewportSize({ width, height: 1024 });
    await expect(page.locator("#chartInsightsCustomers")).toHaveClass(
      /tutorialTarget/,
    );
  }
  await next.click();
  await expect(hud).toContainText("Grow customers 5%");
  await page.getByRole("button", { name: "slow speed", exact: true }).click();
  await page.getByRole("button", { name: "pause", exact: true }).click();
  const programs = page.getByRole("button", { name: "Programs", exact: true });
  if ((await programs.getAttribute("aria-expanded")) !== "true")
    await programs.click();
  await expect(rate).toHaveValue(chosenRate);
});

test("Forecasting can review the previous dock action and resume on its chart", async ({
  page,
}) => {
  await startTutorialMission(page, 5);
  const hud = page.locator(".tutorialHud");
  const insights = page.getByRole("button", { name: "Insights", exact: true });
  const chart = page.locator("#chartForecastSupplyDemand");
  await insights.click();
  await expect(hud).toContainText("Find the summer shortage");
  await expect(chart).toBeVisible();
  await hud.getByRole("button", { name: "Back", exact: true }).click();
  await expect(hud).toContainText("Open Insights");
  await expect(insights).toHaveClass(/tutorialTarget/);
  await expect(insights).toHaveAttribute("aria-expanded", "false");
  await hud.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(hud).toContainText("Find the summer shortage");
  await expect(chart).toHaveClass(/tutorialTarget/);
});

test("Forecasting Back shows the closed Build lesson and Resume restores sizing", async ({
  page,
}, info) => {
  await startTutorialMission(page, 5);
  const hud = page.locator(".tutorialHud");
  await page.getByRole("button", { name: "Insights", exact: true }).click();
  await expect(hud).toContainText("Find the summer shortage");
  await hud.getByRole("button", { name: "Next", exact: true }).click();
  await expect(hud).toContainText("Open Build");
  const build = page.locator("#buildNav");
  const rail = page.locator(".desktopBuildRail");
  const catalogue = page.getByRole("region", { name: "Build", exact: true });
  const sizing = info.project.use.hasTouch ? catalogue : rail;
  const sizingAction = info.project.use.hasTouch
    ? "Set Power to 70 MW"
    : "Set Generators to 70 MW";
  await build.click();
  await expect(hud).toContainText(sizingAction);
  await expect(sizing).toBeVisible();
  await hud.getByRole("button", { name: "Back", exact: true }).click();
  await expect(hud).toContainText("Open Build");
  await expect(sizing).toBeHidden();
  await expect(build).toHaveAttribute("aria-expanded", "false");
  await expect(build).toHaveClass(/tutorialTarget/);
  await hud.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(hud).toContainText(sizingAction);
  await expect(sizing).toBeVisible();
});
