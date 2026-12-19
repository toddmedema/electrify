import { contrastRatio, foregroundContrast } from "./contrast";
import { expect, test } from "./fixtures";
import { openPane } from "./layout";
import { reviewScreenshot } from "./review-screenshot";

test("Build and Insights stay legible in the slate UI @phone @minimum-phone", async ({
  page,
}, info) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("theme", "light");
    localStorage.setItem("audioEnabled", "false");
  });
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();

  const build = page.getByRole("region", { name: "Build", exact: true });
  await openPane(
    build,
    page.getByRole("button", { name: "Build", exact: true }),
  );
  await page.locator(".button-buildGenerator").click();
  const summary = build.locator(".buildOption").first();
  await expect(summary).toBeVisible();
  const metric = summary
    .locator(".buildOptionMetric .MuiTypography-caption")
    .first();
  await expect(metric).toBeVisible();
  expect(await foregroundContrast(metric)).toBeGreaterThanOrEqual(7);
  const surface = await summary.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      edge: style.borderTopColor,
      fill: style.backgroundColor,
      overflows: element.scrollWidth > element.clientWidth + 1,
    };
  });
  expect(contrastRatio(surface.edge, surface.fill)).toBeGreaterThanOrEqual(1.6);
  expect(surface.overflows).toBe(false);
  await summary
    .locator("img")
    .first()
    .evaluate((img) => (img as HTMLImageElement).decode());
  if (info.project.use.hasTouch)
    await reviewScreenshot(page, {
      path: info.outputPath("slate-build.png"),
      animations: "disabled",
    });

  await build.getByRole("button", { name: "Close Build", exact: true }).click();
  await expect(build).toBeHidden();
  const insights = page.getByRole("region", { name: "Insights", exact: true });
  await openPane(
    insights,
    page.getByRole("button", { name: "Insights", exact: true }),
  );
  await expect(
    insights.locator(".accessibleChart canvas").first(),
  ).toBeVisible();
  await expect(
    insights.getByRole("heading", { name: "Insights" }),
  ).toBeVisible();
  expect(
    await foregroundContrast(
      insights.getByRole("heading", { name: "Insights" }),
    ),
  ).toBeGreaterThanOrEqual(7);
  const chartPicker = insights
    .locator(".MuiOutlinedInput-notchedOutline")
    .first();
  await expect(chartPicker).toBeVisible();
  const pickerPaint = await chartPicker.evaluate((edge) => {
    const panel = edge.closest(".gameToolPanel")!;
    return {
      border: getComputedStyle(edge).borderTopColor,
      fill: getComputedStyle(panel).backgroundColor,
    };
  });
  expect(
    contrastRatio(pickerPaint.border, pickerPaint.fill),
  ).toBeGreaterThanOrEqual(3);
  await reviewScreenshot(page, {
    path: info.outputPath("slate-insights.png"),
    animations: "disabled",
  });
});
