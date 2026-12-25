import type { Locator } from "@playwright/test";
import path from "node:path";
import { expect, test, weatherRequestTest } from "./fixtures";
import { foregroundContrast } from "./contrast";
import { openPane, openFleet } from "./layout";
import { reviewScreenshot } from "./review-screenshot";

const theme = "dark";

test.describe(() => {
  const filledLabelContrast = 4.5;
  test(`bundled typography stays readable without a font service in ${theme}`, async ({
    page,
  }) => {
    const fontRequests: string[] = [];
    page.on("request", (request) => {
      if (request.resourceType() === "font") fontRequests.push(request.url());
    });
    await page.route(/https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) =>
      route.abort(),
    );
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await page.goto("/?scenario=108");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    await expect(page.locator("#buildNav")).toBeVisible();
    await expect(page.locator("#buildNav")).toHaveCSS(
      "font-family",
      /^"IBM Plex Sans"/,
    );
    // The loading plug can disappear before the game has requested this font weight.
    await page.evaluate(() => document.fonts.load("600 15px IBM Plex Sans"));
    expect(
      await page.evaluate(() => document.fonts.check("600 15px IBM Plex Sans")),
    ).toBe(true);
    expect(
      fontRequests.some((url) =>
        /\/fonts\/plex\/latin\.[a-f0-9]{8}\.woff2$/.test(url),
      ),
    ).toBe(true);
    const origin = new URL(page.url()).origin;
    expect(fontRequests.every((url) => new URL(url).origin === origin)).toBe(
      true,
    );

    await openFleet(page);
    // The dock's Build action is an icon on the dock surface: measure the icon against the
    // nearest painted background, to the 3:1 non-text contrast an icon-only control needs.
    const build = page.locator("#buildNav");
    const contrast = await foregroundContrast(build);
    expect(contrast).toBeGreaterThanOrEqual(3);
    await build.click();
    await page.locator(".button-buildGenerator").click();
    await expect(page.locator(".buildOption").first()).toBeVisible();
    for (const card of await page.locator(".buildOption").all()) {
      expect(
        await card.evaluate(
          (element) => element.scrollWidth - element.clientWidth,
        ),
      ).toBeLessThanOrEqual(1);
    }
    const metrics = page.locator(".buildOptionMetric").first();
    const type = await metrics.evaluate((element) => {
      const value = element.querySelector(".MuiTypography-body2")!;
      const label = element.querySelector(".MuiTypography-caption")!;
      return {
        value: parseFloat(getComputedStyle(value).fontSize),
        label: parseFloat(getComputedStyle(label).fontSize),
        numeric: getComputedStyle(value).fontVariantNumeric,
      };
    });
    expect(type.value).toBeGreaterThan(type.label);
    expect(type.value).toBeGreaterThanOrEqual(14);
    expect(type.numeric).toContain("tabular-nums");
  });

  test(`upcoming event numbers meet small-text contrast in ${theme}`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await page.goto("/?scenario=106");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    await expect(page.locator("#mapPane")).toBeVisible();
    await page.keyboard.press("0");
    const insights = page.getByRole("region", {
      name: "Insights",
      exact: true,
    });
    await openPane(
      insights,
      page.getByRole("button", { name: "Insights", exact: true }),
    );
    // The compact mission header can prioritize a cash warning over the upcoming event.
    // Open the same event rail directly and include the announced years in its range. The
    // button is disabled once the rail already spans the full forecast, as it does here.
    const fitTimeline = insights.getByRole("button", {
      name: "Fit full timeline",
      exact: true,
    });
    if (await fitTimeline.isEnabled()) await fitTimeline.click();
    const numbers = page.locator(".insightEventNumber");
    await expect(numbers.first()).toBeVisible();
    for (const number of await numbers.all())
      expect(await foregroundContrast(number)).toBeGreaterThanOrEqual(
        filledLabelContrast,
      );
    const shots = process.env.REVIEW_SCREENSHOT_DIR;
    if (
      shots &&
      ["desktop-chromium", "mobile-390px"].includes(testInfo.project.name)
    ) {
      if (!testInfo.project.use.hasTouch)
        await insights.locator(".insightEventChip").first().click();
      await page.screenshot({
        path: path.join(
          shots,
          `event-numbers-${testInfo.project.name}-${theme}.png`,
        ),
        animations: "disabled",
      });
    }
  });
});

test("clock speed buttons show one, two, three and four chevrons", async ({
  page,
}, info) => {
  if (info.project.name === "desktop-chromium")
    await page.setViewportSize({ width: 1360, height: 800 });
  const hasUltraSpeed = page.viewportSize()!.width >= 900;
  await page.goto("/?scenario=108");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const speeds = page.getByRole("group", { name: "game speed", exact: true });
  for (const [name, count] of [
    ["slow speed", 1],
    ["normal speed", 2],
    ["fast speed", 3],
    ["ultra speed", 4],
  ] as const) {
    const button = speeds.getByRole("button", { name, exact: true });
    if (!hasUltraSpeed && count === 4) await expect(button).toHaveCount(0);
    else await expect(button.locator("svg path")).toHaveCount(count);
  }
});

weatherRequestTest(
  "Continue centers the loading plug and respects reduced motion",
  async ({ page }, info) => {
    await page.goto("/?scenario=108");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    await expect(
      page.locator("#appbar:visible [data-save-state]").first(),
    ).toHaveAttribute("data-save-state", "saved");

    let releaseWeather!: () => void;
    const weatherGate = new Promise<void>((resolve) => {
      releaseWeather = resolve;
    });
    await page.route("**/data/weather/*.bin", async (route) => {
      await weatherGate;
      await route.continue();
    });
    try {
      await page.goto("/");
      await Promise.all([
        page.waitForRequest("**/data/weather/*.bin"),
        page.getByRole("button", { name: "Continue", exact: true }).click(),
      ]);
      const status = page.getByText("Loading", { exact: true });
      await expect(status).toHaveRole("status");
      const art = page.locator(".missionLoadingArt");
      await expect(art).toBeVisible();
      await expect(art).toHaveAttribute("aria-hidden", "true");
      const box = (await art.boundingBox())!;
      const viewport = page.viewportSize()!;
      expect(
        Math.abs(box.x + box.width / 2 - viewport.width / 2),
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(box.y + box.height / 2 - viewport.height / 2),
      ).toBeLessThanOrEqual(1);
      await expect(art).toHaveCSS("animation-name", "missionLoadingSpin");
      await expect(art).toHaveCSS("animation-iteration-count", "infinite");
      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect(art).toHaveCSS("animation-name", "none");
      await expect(art.locator(".missionLoadingSpark").first()).toHaveCSS(
        "opacity",
        "1",
      );
      // The previous card is still painted until the crossfade ends.
      await expect(page.locator("#menuCard")).toHaveCount(0);
      await reviewScreenshot(page, {
        path: info.outputPath("scenario-loading-plug.png"),
        scale: "css",
      });
    } finally {
      releaseWeather();
    }
    await expect(page.locator("#appbar:visible")).toBeVisible();
  },
);

async function expectSectionHeadings(headings: Locator, name: string) {
  await expect(headings.first()).toBeVisible();
  const readings = await headings.evaluateAll((elements) =>
    elements.map((heading) => {
      const title = heading
        .closest(".gameToolPanel")!
        .querySelector(".gameToolTitle")!;
      const style = getComputedStyle(heading);
      return {
        size: style.fontSize,
        weight: style.fontWeight,
        inset: Math.round(
          heading.getBoundingClientRect().left +
            parseFloat(style.paddingLeft) -
            title.getBoundingClientRect().left,
        ),
      };
    }),
  );
  for (const reading of readings) {
    expect
      .soft(reading, name)
      .toEqual({ size: "16px", weight: "600", inset: 0 });
  }
}

test("game tools share a section hierarchy and text inset @phone @minimum-phone", async ({
  page,
}) => {
  await page.goto("/?scenario=108");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const sections = {
    Fleet: ".facilityDispatchHeader",
    Agreements:
      ".facilitySectionLabel, .powerAgreementSection > h3, .availableInterties > h3",
    Programs: ".programsPricingHeader h3, .customerProgramSection > h3",
    Insights: ".insightsTrackHeader > h3",
    Events: ".eventLogSectionHeader > h3",
    Scenario: "#scenario-goals-title",
  };
  for (const [name, selector] of Object.entries(sections)) {
    const pane = page.getByRole("region", { name, exact: true });
    await openPane(pane, page.getByRole("button", { name, exact: true }));
    const headings = pane.locator(selector);
    await expectSectionHeadings(headings, name);
  }
});

test("Agreements keeps the Interties heading aligned and restores Inspect on keyboard reopen @phone @minimum-phone", async ({
  page,
}) => {
  await page.goto("/?scenario=111");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const pane = page.getByRole("region", { name: "Agreements", exact: true });
  await openPane(
    pane,
    page.getByRole("button", { name: "Agreements", exact: true }),
  );
  const heading = pane
    .locator(".transmissionFleet .facilitySectionLabel")
    .and(pane.getByRole("heading", { name: /^Interties/ }));
  await expect(heading).toBeVisible();
  await expectSectionHeadings(heading, "Interties");

  const inspect = pane
    .locator('[data-corridor-id="california-north"]')
    .getByRole("button", { name: /^Inspect / });
  await inspect.focus();
  await page.keyboard.press("Escape");
  await expect(pane).toBeHidden();
  await page.keyboard.press("t");
  await expect(inspect).toBeFocused();
});

test("enlarged tool titles keep their scale beside Close @phone @minimum-phone", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem("interfaceScale", "2"));
  await page.goto("/?scenario=108");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const pane = page.getByRole("region", { name: "Agreements", exact: true });
  await openPane(
    pane,
    page.getByRole("button", { name: "Agreements", exact: true }),
  );
  const title = pane.getByRole("heading", { name: "Agreements", exact: true });
  await expect(title).toBeVisible();
  const line = await title.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      size: style.fontSize,
      height: el.clientHeight,
      line: parseFloat(style.lineHeight),
    };
  });
  expect.soft(line.size).toBe("40px");
  expect(line.height).toBeLessThanOrEqual(line.line + 1);
  await expect(
    pane.getByRole("button", { name: "Close Agreements" }),
  ).toBeInViewport();
});
