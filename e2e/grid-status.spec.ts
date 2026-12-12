/* eslint-disable testing-library/prefer-screen-queries -- Playwright owns browser queries. */
import { expect, test } from "./fixtures";
import { reviewScreenshot } from "./review-screenshot";

for (const theme of ["dark"] as const) {
  test(`reserve opens the lowest-reserve chart in ${theme}`, async ({
    page,
  }, info) => {
    test.setTimeout(120000);
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
      localStorage.setItem("insightsLayers", JSON.stringify(["cash"]));
      Math.random = () => 0.25;
    }, theme);
    await page.goto("/?scenario=116");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    const status = page.getByRole("button", {
      name: /^Current grid status: NOW/,
    });
    await expect(status).toBeVisible();
    await expect(status).toContainText(/NOW.*\d.*MW.*reserve/);
    await expect(status).toHaveAccessibleName(/Open Lowest reserve/);
    const power = status.locator(".gridStatusPower");
    await expect(power).toBeVisible();
    expect(
      await status.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    expect((await status.boundingBox())!.height).toBeGreaterThanOrEqual(
      info.project.use.hasTouch ? 44 : 40,
    );
    await reviewScreenshot(page.locator("#appbar"), {
      path: info.outputPath(`grid-status-header-${theme}.png`),
      animations: "disabled",
    });
    if (info.project.use.hasTouch) {
      await status.tap();
    } else {
      const wide = page.viewportSize()!;
      const header = page.locator("#appbar");
      await page.setViewportSize({ ...wide, width: 1119 });
      await expect(header).not.toHaveClass(/appbarSingleRow/);
      await status.focus();
      await page.setViewportSize(wide);
      await expect(header).toHaveClass(/appbarSingleRow/);
      await expect(status).toBeFocused();
      await page.keyboard.press("Enter");
    }
    await expect(
      page.getByRole("dialog", { name: "Grid status", exact: true }),
    ).toHaveCount(0);
    const forecast = page
      .getByRole("region", { name: "Insights", exact: true })
      .getByRole("region", {
        name: "Lowest reserve evidence",
        exact: true,
      });
    await expect(
      forecast.getByRole("img", {
        name: /Monthly lowest reserve/,
      }),
    ).toBeVisible({ timeout: 60_000 });
    await expect(forecast.locator("#chartMonthlySpareCapacity")).toBeVisible();
    await expect(forecast).toBeFocused();
    expect(
      await page.evaluate(() => localStorage.getItem("insightsLayers")),
    ).toBe(JSON.stringify(["cash"]));
  });
}
