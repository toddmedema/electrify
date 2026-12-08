import { reviewScreenshot } from "./review-screenshot";
import { expect, test } from "./fixtures";

for (const layout of [
  { width: 1024, height: 800, theme: "light", pane: true },
  { width: 1440, height: 1000, theme: "dark", pane: true },
  { width: 3440, height: 1440, theme: "light", pane: true },
  { width: 844, height: 690, theme: "dark", pane: true },
  { width: 390, height: 844, theme: "light", pane: false },
]) {
  test(`operations pane at ${layout.width}px in ${layout.theme}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: layout.width, height: layout.height });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript((theme) => {
      localStorage.clear();
      localStorage.setItem("theme", theme);
    }, layout.theme);
    await page.goto("/?scenario=106");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    // Tools open from the dock at every width; nothing opens Events automatically.
    await page
      .locator("#navfooter")
      .getByRole("button", { name: "Events", exact: true })
      .click();
    // Goals live in the Scenario tool, so the Events pane never renders them.
    await expect(page.getByRole("heading", { name: "Goals" })).toHaveCount(0);
    if (layout.pane) {
      await page.locator(".eventHistory").scrollIntoViewIfNeeded();
      await expect(
        page.getByRole("button", { name: "Filter event history, All events" }),
      ).toBeVisible();
      await expect(page.getByText(/^Calculating forecast/)).toHaveCount(0, {
        timeout: 45000,
      });
      const scroller = page.locator(".operationsPane > .scrollable");
      await scroller.evaluate((element) => element.scrollTo(0, 0));
      await reviewScreenshot(page, {
        path: testInfo.outputPath(
          `operations-${layout.width}-${layout.theme}.png`,
        ),
      });
    } else {
      await expect(
        page.getByRole("button", { name: "Filter event history, All events" }),
      ).toBeVisible();
      await reviewScreenshot(page, {
        path: testInfo.outputPath("operations-phone-unchanged.png"),
      });
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });
}

test("all upcoming events stay accessible above history in a short pane", async ({
  page,
}, testInfo) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem("audioEnabled", "false");
    localStorage.setItem(
      "plays",
      JSON.stringify({
        plays: [{ scenarioId: 0, timesPlayed: 1, date: new Date().toString() }],
      }),
    );
  });
  // Heatwave + Drought opens with several events ahead of it.
  await page.goto("/?scenario=108");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await page
    .locator("#navfooter")
    .getByRole("button", { name: "Events", exact: true })
    .click();
  const scroller = page.locator(".operationsPane > .scrollable");
  await expect(scroller).toBeVisible();
  await scroller.evaluate((element) => {
    Object.assign((element as HTMLElement).style, {
      height: "210px",
      maxHeight: "210px",
      flex: "0 0 210px",
    });
  });
  const upcoming = page.getByRole("region", {
    name: "Upcoming events",
    exact: true,
  });
  await expect(upcoming).toBeVisible();
  await expect(
    page.getByRole("region", { name: "More upcoming events", exact: true }),
  ).toHaveCount(0);
  expect(await upcoming.locator(".eventLogItem").count()).toBeGreaterThan(1);
  await page.locator(".eventHistory").scrollIntoViewIfNeeded();
  await expect(
    page.getByRole("button", { name: "Filter event history, All events" }),
  ).toBeInViewport({ ratio: 1 });
  await reviewScreenshot(page, {
    path: testInfo.outputPath("history-short-pane.png"),
  });

  const event = upcoming.getByRole("button").last();
  const header = upcoming.getByRole("heading", {
    name: "Upcoming events",
    exact: true,
  });
  // Evidence navigation reveals the requested event with nearest-edge alignment.
  await event.evaluate((element) => {
    element.scrollIntoView({ block: "nearest", inline: "nearest" });
    element.focus({ preventScroll: true });
  });
  await expect(event).toBeFocused();
  const headerBottom = await header.evaluate(
    (element) => element.parentElement!.getBoundingClientRect().bottom,
  );
  expect((await event.boundingBox())!.y).toBeGreaterThanOrEqual(
    headerBottom - 1,
  );
});
