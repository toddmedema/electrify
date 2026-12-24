import { expect, test } from "./fixtures";
import {
  minMapProjectCapacity,
  openBuild,
  openFleet,
  reviewBuildProject,
} from "./layout";

const theme = "dark";

// Heatwave + Drought starts with hydro, storage and a mixed fleet, and a new build adds a row
// under construction, so every kind of status line the list can show is on screen at once.
test("facility rows keep readings untruncated when narrow details reflow", async ({
  page,
}, testInfo) => {
  test.skip(
    !["desktop-chromium", "mobile-390px", "mobile-360px"].includes(
      testInfo.project.name,
    ),
  );
  await page.addInitScript(() => window.localStorage.clear());
  await page.goto("/?scenario=108");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const pane = page.locator(".facilities:visible");
  await openFleet(page);
  const build = await openBuild(page);
  await build.getByRole("tab", { name: "Generators", exact: true }).click();
  await minMapProjectCapacity(build, false);
  const project = await reviewBuildProject(build, "Solar");
  await project.getByRole("button", { name: "Cash", exact: true }).click();
  await openFleet(page);

  const rows = pane.locator(".facilityRow");
  await expect(rows.getByText(/^Building \d+%/)).toBeVisible();
  await expect(
    rows
      .getByText(/^(filling|draining|steady|spilling)$/)
      .filter({ visible: true }),
  ).toBeVisible();
  await expect(
    rows.getByText(/Wh stored · (charging|discharging|idle)/),
  ).toBeVisible();

  const lines = await rows
    .locator(
      ".MuiListItemText-primary, .facilityName, .facilityStatus, .facilityStatusDetail",
    )
    .evaluateAll((elements) =>
      elements.map((el) => ({
        text: el.textContent,
        lines: Math.round(
          el.getBoundingClientRect().height /
            parseFloat(getComputedStyle(el).lineHeight),
        ),
        truncated: el.scrollWidth > el.clientWidth + 1,
      })),
    );
  expect(lines.filter((line) => line.lines !== 1)).toEqual([]);
  expect(lines.filter((line) => line.truncated)).toEqual([]);
  const statusRows = await rows
    .locator(".MuiListItemText-secondary")
    .evaluateAll((elements) =>
      elements.map((el) => ({
        overflow: el.scrollWidth > el.clientWidth + 1,
        lines: Math.round(
          el.getBoundingClientRect().height /
            parseFloat(getComputedStyle(el).lineHeight),
        ),
      })),
    );
  expect(
    statusRows.every(
      (row) => !row.overflow && row.lines >= 1 && row.lines <= 2,
    ),
  ).toBe(true);
});

test.describe(() => {
  test(`hydro stays compact and idle icons stay distinct in ${theme}`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await page.goto("/?scenario=108");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    const pane = page.locator(".facilities:visible");
    await openFleet(page);
    await expect(page.getByText("Loading", { exact: true })).toBeHidden();
    const hydro = pane.locator('.facilityRow[data-fuel="Hydro"]');
    const subtitle = hydro.locator(".MuiListItemText-secondary");
    await expect(subtitle).not.toContainText("running");
    await expect(subtitle).toContainText(/filling|draining|steady|spilling/);
    await expect(subtitle).not.toContainText(/\d+%/);
    await expect(hydro.locator(".capacityProgressBar")).toBeVisible();
    const gauges = pane.locator(".facilityDragHandle .capacityProgressBar");
    await expect(gauges.first()).toBeVisible();
    const overflows = await gauges.evaluateAll((elements) =>
      elements.map((gauge) => {
        const handle = gauge.closest("button")!.getBoundingClientRect();
        const avatar = gauge
          .parentElement!.querySelector(".MuiAvatar-root")!
          .getBoundingClientRect();
        const bar = gauge.getBoundingClientRect();
        return Math.max(bar.right - handle.right, avatar.right - bar.left);
      }),
    );
    expect(Math.max(...overflows)).toBeLessThanOrEqual(0);
    const layout = await subtitle.evaluate((el) => ({
      height: el.getBoundingClientRect().height,
      lineHeight: parseFloat(getComputedStyle(el).lineHeight),
    }));
    expect(layout.height).toBeLessThanOrEqual(layout.lineHeight + 1);
    const idle = pane.locator('.facilityRow[data-facility="Solar"]');
    await expect(idle.locator(".facilityStatus")).toContainText("idle");
    await expect(idle.locator(".MuiAvatar-root")).toHaveCSS("opacity", "0.85");
    await expect(hydro.locator(".MuiAvatar-root")).toHaveCSS("opacity", "1");
    if (process.env.REVIEW_SCREENSHOT_DIR) {
      await page.screenshot({
        path: `${process.env.REVIEW_SCREENSHOT_DIR}/pr-${testInfo.project.name}-${theme}.png`,
      });
    }
  });
});
