import path from "path";
import { expect, test } from "./fixtures";
import { openPane, openFleet } from "./layout";
import { editSavedGame, readSavedGame } from "./save-fixture";

for (const theme of ["light"] as const) {
  test(`wildfire intertie outage is clear and inspectable in ${theme}`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(120000);
    await page.clock.install();
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
      // A new game mints its seed from Math.random, and the seed decides which hazards strike.
      // Critical ones such as hail pause the clock for the player, so an unseeded run could stop
      // years before the outage. A constant pins the seed however many other draws come first.
      Math.random = () => 0.25;
    }, theme);
    await page.goto("/?scenario=111");
    await expect(
      page.getByRole("heading", { name: "Wildfire Emergency" }),
    ).toBeVisible();
    await expect(
      page.getByText(/Your existing northern intertie will be limited to 4 MW/),
    ).toBeVisible();
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    // This run has no pausing hazard before the outage
    await expect
      .poll(async () => (await readSavedGame(page))?.seed)
      .toBe(0.25 * 2 ** 32);
    // Fund operations through the outage without changing its timing or the grid.
    await editSavedGame(page, ({ game }) => {
      game.dollarsPerkWh = 0.06;
      game.rateFollowsInflation = false;
    });
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const fleet = await openFleet(page);
    await expect(
      fleet.getByRole("button", { name: /Inspect Northern intertie/ }),
    ).toBeVisible();
    const events = page.locator(".eventLog");
    await openPane(
      events,
      page.getByRole("button", { name: "Events", exact: true }),
    );
    const appbar = page.locator("#appbar:visible");
    await appbar.getByRole("button", { name: "fast speed" }).first().click();
    const ongoing = page.locator(".ongoingEvents:visible");
    const outage = ongoing.getByText("Northern intertie limited to 4 MW", {
      exact: true,
    });
    const paused = appbar
      .getByRole("button", { name: "pause", exact: true })
      .and(page.locator('[aria-pressed="true"]'))
      .first();
    // Advance the real animation-frame reducer within its one-second frame-gap
    // bound. Stop at the outage or an unexpected pause, preserving the failure
    // below instead of dismissing hazards or jumping directly to a saved date.
    for (let second = 0; second < 90; second++) {
      if ((await outage.isVisible()) || (await paused.isVisible())) break;
      await page.clock.fastForward(1000);
    }
    await expect(outage.or(paused).first()).toBeVisible({ timeout: 90000 });
    await expect(
      outage,
      "the seeded run paused for an event before the outage",
    ).toBeVisible({ timeout: 1000 });
    await expect(ongoing).toContainText("Through Feb 2025");
    await expect(ongoing).toContainText("4 MW through February");
    await expect(paused).toBeVisible();
    const pauseNotice = page
      .locator(".gameNotification")
      .getByRole("alert")
      .filter({ hasText: "Northern intertie limited to 4 MW" });
    await expect(pauseNotice).toBeVisible();
    const actions = pauseNotice.getByRole("button");
    await expect
      .soft(actions.first())
      .toHaveAccessibleName("Resume", { timeout: 1000 });
    await expect
      .soft(actions.nth(1))
      .toHaveAccessibleName(/^(Show on map|View event)$/, { timeout: 1000 });
    await expect
      .soft(actions.last())
      .toHaveAccessibleName("Dismiss notification");
    await expect
      .soft(ongoing)
      .toHaveCSS("padding-bottom", "0px", { timeout: 1000 });
    const surfaces = await events
      .locator(".eventLogItem:visible")
      .evaluateAll((rows) =>
        rows.map((row) => {
          const style = getComputedStyle(row);
          return [style.backgroundColor, style.backgroundImage];
        }),
      );
    expect
      .soft([...new Set(surfaces.flat())].sort())
      .toEqual(["none", "rgba(0, 0, 0, 0)"]);
    await page.mouse.move(0, 0);
    await page.clock.fastForward(10000);
    await expect(
      pauseNotice.getByRole("button", { name: "Resume", exact: true }),
    ).toBeVisible();
    await pauseNotice
      .getByRole("button", { name: "Dismiss notification", exact: true })
      .click();
    await expect(pauseNotice).toBeHidden();
    await expect(paused).toBeVisible();
    const screenshotDir = process.env.REVIEW_SCREENSHOT_DIR;
    if (screenshotDir) {
      await page.mouse.move(0, 0);
      await page.screenshot({
        path: path.join(
          screenshotDir,
          `wildfire-events-${testInfo.project.name}.png`,
        ),
        fullPage: true,
      });
    }
    await openFleet(page);
    const line = page.locator(".transmissionLine").filter({
      has: page.getByRole("button", { name: /Inspect Northern intertie/ }),
    });
    const limit = line.getByLabel(
      "Temporarily limited to 7% of rated capacity",
    );
    await expect(limit).toBeVisible();
    await expect(limit).toHaveText("7% limit");
    const name = line.getByText("Northern intertie", { exact: true });
    const [nameBox, limitBox] = await Promise.all([
      name.boundingBox(),
      limit.boundingBox(),
    ]);
    expect(nameBox).not.toBeNull();
    expect(limitBox).not.toBeNull();
    expect(limitBox!.x).toBeGreaterThanOrEqual(nameBox!.x + nameBox!.width);
    expect(
      Math.abs(
        nameBox!.y + nameBox!.height / 2 - limitBox!.y - limitBox!.height / 2,
      ),
    ).toBeLessThanOrEqual(2);
    const inspect = line.getByRole("button", {
      name: /Inspect Northern intertie/,
    });
    if ((await inspect.getAttribute("aria-expanded")) !== "true")
      await inspect.click();
    await expect(
      line.getByText("Import available now", { exact: true }),
    ).toBeVisible();
    expect(
      await line.evaluate((el) => Math.max(0, el.scrollWidth - el.clientWidth)),
    ).toBeLessThanOrEqual(1);
    if (screenshotDir) {
      await page.mouse.move(0, 0);
      await page.screenshot({
        path: path.join(
          screenshotDir,
          `wildfire-route-${testInfo.project.name}.png`,
        ),
        fullPage: true,
      });
    }
  });
}
