import { expect, test } from "./fixtures";
import { startTutorialMission } from "./tutorial-fixture";
import { reviewScreenshot } from "./review-screenshot";

async function openSettings(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
}

test("settings footer fits one row and the version opens cache reset", async ({
  page,
}, testInfo) => {
  await openSettings(page);
  const footer = page.locator(".screenPage footer");
  const version = footer.getByRole("button", {
    name: /^\d{2}[a-z]{3,4}\d{2}-\d{4}$/,
  });
  const response = await page.request.get("/package.json", { maxRedirects: 0 });
  const status = response.status();
  expect(
    status >= 300 && status < 400,
    `Unexpected /package.json redirect (${status})`,
  ).toBe(false);
  const metadata = response
    .headers()
    ["content-type"]?.includes("application/json")
    ? ((await response.json()) as { version: string })
    : undefined;
  await footer.scrollIntoViewIfNeeded();
  await expect(version).toHaveText(/^\d{2}[a-z]{3,4}\d{2}-\d{4}$/);
  if (metadata) await expect(version).toHaveText(metadata.version);
  await expect(
    footer.getByRole("button", { name: "Clear cache", exact: true }),
  ).toHaveCount(0);
  const rows = await footer
    .locator(":scope > *")
    .evaluateAll((elements) =>
      elements.map((element) =>
        Math.round(element.getBoundingClientRect().top),
      ),
    );
  expect(new Set(rows).size).toBe(1);
  await version.click();
  const reset = page.getByRole("dialog", { name: "Clear cache and reload?" });
  await expect(
    reset.getByRole("button", { name: "Clear and reload" }),
  ).toBeEnabled();
  await reset.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(reset).toBeHidden();
  const bounds = (await version.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
  if (testInfo.project.name === "mobile-360px") {
    await reviewScreenshot(footer, {
      path: testInfo.outputPath("settings-footer.png"),
      animations: "disabled",
    });
  }
  if (
    process.env.PR_SCREENSHOTS &&
    ["desktop-chromium", "mobile-390px"].includes(testInfo.project.name)
  ) {
    await page.screenshot({
      path: `pr-version-${testInfo.project.name}.png`,
      animations: "disabled",
    });
  }
});

test("settings fill the shared menu container on desktop", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-1440px");
  await openSettings(page);

  const preferences = page.getByRole("region", { name: "Preferences" });
  await expect
    .poll(async () => {
      const bounds = await preferences.boundingBox();
      if (!bounds) return Number.POSITIVE_INFINITY;
      return Math.abs(bounds.x + bounds.width / 2 - 1440 / 2);
    })
    .toBeLessThanOrEqual(1);

  const bounds = await preferences.boundingBox();
  expect(bounds).not.toBeNull();
  const body = page.locator(
    ".base_main:not([inert]) > .screenPage > .scrollable",
  );
  const inset = await body.evaluate((element) => {
    const style = getComputedStyle(element);
    const left = parseFloat(style.paddingLeft);
    const right = parseFloat(style.paddingRight);
    return {
      x: element.getBoundingClientRect().x + left,
      width: element.clientWidth - left - right,
    };
  });
  expect(bounds!.x).toBeCloseTo(inset.x, 0);
  expect(bounds!.width).toBeCloseTo(inset.width, 0);
});

// Every control sits at the row's right edge: labels anchor left, controls anchor right. The row's
// control wrapper can be flush while the control inside it is stranded mid-row, so this measures
// the rendered controls themselves (buttons, toggle groups, switches) rather than their wrapper.
test("settings controls are flush with each row's right edge", async ({
  page,
}) => {
  await openSettings(page);

  await page
    .getByRole("button", { name: "Advanced display", exact: true })
    .click();

  // Turn sound on so the volume sliders render too
  await page.getByRole("switch", { name: "Sound" }).check();
  await expect(
    page.getByRole("slider", { name: "Music volume" }),
  ).toBeVisible();

  const offsets = await page.evaluate(() => {
    const out: { control: string; offset: number }[] = [];
    document.querySelectorAll<HTMLElement>(".settingsRow").forEach((row) => {
      const contentRight =
        row.getBoundingClientRect().right -
        parseFloat(getComputedStyle(row).paddingRight);
      const controls = row.lastElementChild!.querySelectorAll<HTMLElement>(
        "button, .MuiSwitch-root, select",
      );
      const controlRight = Math.max(
        ...Array.from(controls).map((el) => el.getBoundingClientRect().right),
      );
      out.push({
        control: `${row.querySelector("p, label")?.textContent} row`,
        offset: contentRight - controlRight,
      });
    });
    // A slider must span its grid cell, not a fraction of it
    document
      .querySelectorAll<HTMLElement>(".MuiSlider-root")
      .forEach((slider) => {
        const cell = getComputedStyle(slider.parentElement!)
          .gridTemplateColumns.split(" ")
          .map(parseFloat)[1];
        out.push({
          control: `${slider.querySelector("input")?.getAttribute("aria-label")} slider`,
          offset: cell - slider.getBoundingClientRect().width,
        });
      });
    return out;
  });

  // All ten settings rows plus both volume sliders must be measured.
  expect(offsets).toHaveLength(12);
  for (const { control, offset } of offsets) {
    expect(Math.abs(offset), control).toBeLessThanOrEqual(2);
  }
});

test("settings controls and sound remain usable on phones", async ({
  page,
}, testInfo) => {
  test.skip(!testInfo.project.name.startsWith("mobile-"));
  await openSettings(page);

  await expect(page.getByRole("group", { name: "Appearance" })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Units" })).toBeVisible();
  const graphics = page.getByRole("group", { name: "Graphics quality" });
  await expect(graphics).toBeVisible();
  await expect(
    graphics.getByRole("button", { name: "Fast", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("group", { name: "Clock type", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Keyboard shortcuts" }),
  ).toBeHidden();
  await page.getByRole("switch", { name: "Sound" }).click();
  await expect(
    page.getByRole("slider", { name: "Music volume" }),
  ).toBeVisible();

  const overflow = await page
    .locator(".scrollable")
    .evaluate((element) =>
      Math.max(0, element.scrollWidth - element.clientWidth),
    );
  expect(overflow).toBeLessThanOrEqual(1);
});

test.describe("display currency", () => {
  test.use({ locale: "fr-CA" });
  test("uses the device region and remembers the choice across reloads @minimum-phone", async ({
    page,
  }) => {
    await openSettings(page);
    const group = page.getByRole("group", { name: "Display currency" });
    const scenario = group.getByRole("button", { name: "Scenario" });
    const system = group.getByRole("button", { name: "System (CAD)" });
    await expect(scenario).toHaveAttribute("aria-pressed", "true");
    await system.click();
    await expect(system).toHaveAttribute("aria-pressed", "true");
    await openSettings(page);
    await expect(system).toHaveAttribute("aria-pressed", "true");
    await startTutorialMission(page, 4);
    await page.getByRole("button", { name: "Insights", exact: true }).click();
    await expect(
      page.getByRole("table", { name: "Yearly profit comparison" }),
    ).toContainText("CA$");
    await openSettings(page);
    await scenario.click();
    await expect(scenario).toHaveAttribute("aria-pressed", "true");
  });
});
