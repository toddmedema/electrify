/* eslint-disable testing-library/prefer-screen-queries -- Playwright owns browser queries. */
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { exposeValleyShortage } from "./layout";
import { reviewScreenshot } from "./review-screenshot";

async function checkPhoneLayout(page: Page, status: Locator) {
  const gauge = status.locator(".gridStatusGauge");
  const reserve = status.locator(".gridStatusNow");
  expect((await reserve.boundingBox())!.x).toBeGreaterThanOrEqual(
    (await gauge.boundingBox())!.x + (await gauge.boundingBox())!.width,
  );
  const warning = status.locator(".gridStatusFuture");
  await expect(warning).toBeVisible();
  const warningTextLeft = await warning.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return range.getBoundingClientRect().left;
  });
  expect(warningTextLeft).toBeCloseTo(
    (await reserve.locator(".gridStatusPower").boundingBox())!.x,
    0,
  );
  // A future shortage must not tint a healthy present-day meter amber.
  const health = page.locator(".gridHealth-stable");
  const neutral = await health.evaluate((element) => {
    const probe = document.createElement("span");
    probe.style.backgroundColor = "var(--bg-raised)";
    element.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  });
  await expect(health).toHaveCSS("background-color", neutral);
  const calendar = page.locator("#appbar .mapEventStatus .MuiBadge-root");
  expect((await calendar.boundingBox())!.x).toBeCloseTo(
    (await gauge.boundingBox())!.x,
    0,
  );
  const mission = page.locator(".gameStatusBar .missionSummary");
  await expect(mission).toBeVisible();
  expect((await mission.boundingBox())!.y).toBeGreaterThanOrEqual(
    (await status.boundingBox())!.y + (await status.boundingBox())!.height - 1,
  );
}

async function openWithKeyboard(page: Page, status: Locator) {
  const wide = page.viewportSize()!;
  const header = page.locator("#appbar");
  const explanation = page
    .getByRole("tooltip")
    .filter({ hasText: /extra demand.*15 minutes/i });
  await status.locator(".gridStatusNow").hover();
  await expect(explanation).toBeVisible();
  await page.mouse.move(0, wide.height - 1);
  await expect(explanation).toBeHidden();
  await page.setViewportSize({ ...wide, width: 1119 });
  await expect(header).not.toHaveClass(/appbarSingleRow/);
  await status.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(explanation).toBeVisible();
  await page.setViewportSize(wide);
  await expect(header).toHaveClass(/appbarSingleRow/);
  await expect(status).toBeFocused();
  await page.keyboard.press("Enter");
}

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
    await expect(status).toContainText(/Supply.*Demand.*\d.*MW.*reserve/);
    await expect(status).toHaveAccessibleName(/Open Lowest reserve/);
    if (page.viewportSize()!.width < 600) {
      await exposeValleyShortage(page);
      await checkPhoneLayout(page, status);
    }
    const power = status.locator(".gridStatusNow .gridStatusPower");
    await expect(power).toBeVisible();
    for (const selector of [".gridStatusPower", ".gridStatusUnit"]) {
      const sizes = await status
        .locator(selector)
        .evaluateAll((elements) =>
          elements.map((element) => getComputedStyle(element).fontSize),
        );
      expect(sizes).toEqual([sizes[0], sizes[0], sizes[0]]);
    }
    await expect(status).toHaveAccessibleName(/Supply .*W.*Demand .*W/);
    const tracks = status.locator(".gridStatusGaugeTrack");
    await expect(tracks).toHaveCount(2);
    const [supply, demand] = await tracks.evaluateAll((elements) =>
      elements.map((track) => {
        const { width, left, height } = track.getBoundingClientRect();
        return { width, left, height };
      }),
    );
    expect(supply).toEqual(demand);
    // A colored dash cannot communicate a useful quantitative comparison.
    expect(supply.width).toBeGreaterThanOrEqual(55);

    expect(supply.height).toBe(6);
    expect(
      await status
        .locator(".gridStatusGaugeFill")
        .first()
        .evaluate((fill) => getComputedStyle(fill).transitionDuration),
    ).toBe("0s");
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
      await openWithKeyboard(page, status);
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

test("the shared grid gauge fits larger text on a narrow screen @minimum-phone", async ({
  page,
}, info) => {
  test.setTimeout(120000);
  await page.addInitScript(() => {
    localStorage.setItem("interfaceScale", "1.5");
    localStorage.setItem("audioEnabled", "false");
    Math.random = () => 0.25;
  });
  await page.goto("/?scenario=108");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const status = page.getByRole("button", {
    name: /^Current grid status: NOW/,
  });
  await expect(status).toHaveAccessibleName(/Supply .*W.*Demand .*W/);
  await expect(page.locator("html")).toHaveAttribute(
    "data-interface-scale",
    "1.5",
  );
  await expect(page.locator("#speedChangeButtons")).toBeVisible();
  const check = await status.evaluate((element) => {
    const button = element.getBoundingClientRect();
    const gauge = element
      .querySelector(".gridStatusGauge")!
      .getBoundingClientRect();
    const speed = document
      .querySelector("#speedChangeButtons")!
      .getBoundingClientRect();
    const mission = document
      .querySelector(".gameStatusBar .missionSummary")!
      .getBoundingClientRect();
    return {
      gaugeFits:
        gauge.left >= button.left &&
        gauge.right <= button.right + 0.5 &&
        Array.from(element.querySelector(".gridStatusGauge")!.children).every(
          (child) => child.getBoundingClientRect().right <= button.right + 0.5,
        ),
      buttonFits: button.left >= 0 && button.right <= window.innerWidth + 0.5,
      speedFits: speed.left >= 0 && speed.right <= window.innerWidth + 0.5,
      missionFits:
        mission.left >= 0 && mission.right <= window.innerWidth + 0.5,
    };
  });
  expect(check).toEqual({
    gaugeFits: true,
    buttonFits: true,
    speedFits: true,
    missionFits: true,
  });
  await reviewScreenshot(page.locator("#appbar"), {
    path: info.outputPath("grid-status-enlarged.png"),
    animations: "disabled",
  });

  const fill = status.locator(".gridStatusGaugeFill").first();
  const speed = page.locator("#speedChangeButtons");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await speed.getByRole("button", { name: "slow speed", exact: true }).click();
  await expect(fill).toHaveCSS("transition-duration", "0.12s");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(fill).toHaveCSS("transition-duration", "0s");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await speed.getByRole("button", { name: "pause", exact: true }).click();
  await expect(fill).toHaveCSS("transition-duration", "0s");
});
