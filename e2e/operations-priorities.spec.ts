import { reviewScreenshot } from "./review-screenshot";
import { expect, test } from "./fixtures";

for (const layout of [
  { width: 1024, height: 800, theme: "light", pane: true },
  { width: 1440, height: 1000, theme: "dark", pane: true },
  { width: 3440, height: 1440, theme: "light", pane: true },
  { width: 844, height: 690, theme: "dark", pane: true },
  { width: 390, height: 844, theme: "light", pane: false },
]) {
  test(`operations priorities at ${layout.width}px in ${layout.theme}`, async ({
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
    if (layout.pane) {
      await expect(page.getByRole("heading", { name: "Goals" })).toBeVisible();
      await expect(page.locator(".operationsGoals .eventLogItem")).toHaveCount(
        3,
      );
      await page.locator(".eventHistory").scrollIntoViewIfNeeded();
      await expect(
        page.getByRole("button", { name: "Filter event history, All events" }),
      ).toBeVisible();
      const goals = page.getByRole("button", { name: "Choose pinned goals" });
      await goals.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("menuitemcheckbox").first()).toBeVisible();
      const minimum = await page.evaluate(() =>
        Math.max(
          matchMedia("(pointer: coarse)").matches ? 44 : 40,
          parseFloat(
            getComputedStyle(document.documentElement).getPropertyValue(
              "--control-size",
            ),
          ) || 40,
        ),
      );
      // A visible MUI menu can still be at its initial entrance scale. Measure all
      // choices together and wait for the actual control-size contract, not a delay.
      await expect
        .poll(() =>
          page
            .getByRole("menu", { name: "Pinned goals" })
            .locator(".MuiMenuItem-root")
            .evaluateAll((items) =>
              items.length
                ? Math.min(
                    ...items.map((item) => item.getBoundingClientRect().height),
                  )
                : 0,
            ),
        )
        .toBeGreaterThanOrEqual(minimum);
      await page.keyboard.press("Escape");
      await expect(goals).toBeFocused();
      for (const row of await page
        .locator(".operationsPriorities .eventLogItem")
        .all()) {
        expect(
          await row.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
        // Like the Events history, the icon keeps its own gutter: no text wraps beneath it.
        expect(
          await row.evaluate((el) => {
            const icon = el.querySelector(".eventLogIcon")!;
            const iconRight = icon.getBoundingClientRect().right;
            return (
              Math.min(
                ...Array.from(el.children)
                  .filter((child) => child !== icon)
                  .map((child) => child.getBoundingClientRect().left),
              ) - iconRight
            );
          }),
        ).toBeGreaterThanOrEqual(0);
      }
      await expect(
        page.getByRole("button", { name: /Stay solvent/ }),
      ).toBeVisible();
      await expect(page.getByText(/^Calculating forecast/)).toHaveCount(0, {
        timeout: 45000,
      });
      await page.getByRole("heading", { name: "Goals" }).click();
      await reviewScreenshot(page, {
        path: testInfo.outputPath(
          `operations-${layout.width}-${layout.theme}.png`,
        ),
      });
      await page.getByRole("button", { name: /Stay solvent/ }).click();
      await expect(page.locator('[data-layer="financeDetails"]')).toBeVisible();
    } else {
      await expect(page.locator(".operationsPriorities")).toHaveCount(0);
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
  const upcoming = page.getByRole("region", { name: "Upcoming", exact: true });
  await expect(upcoming).toBeVisible();
  expect(await upcoming.locator(".eventLogItem").count()).toBeGreaterThan(1);
  await expect(
    page.getByRole("region", { name: /upcoming events/i }),
  ).toHaveCount(0);
  await page.locator(".eventHistory").scrollIntoViewIfNeeded();
  await expect(
    page.getByRole("button", { name: "Filter event history, All events" }),
  ).toBeInViewport({ ratio: 1 });
  await reviewScreenshot(page, {
    path: testInfo.outputPath("history-short-pane.png"),
  });

  const event = upcoming.getByRole("button").last();
  const header = upcoming.getByRole("heading", { name: "Upcoming" });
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
