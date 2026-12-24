import path from "path";
import { expect, test } from "./fixtures";
import { openFleet, openPane } from "./layout";
import { editSavedGame, readSavedGame } from "./save-fixture";
import { reviewScreenshot } from "./review-screenshot";

for (const theme of ["dark"] as const) {
  test(`facility selection, context actions and group drag in ${theme}`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.addInitScript(() => {
      localStorage.setItem("theme", "system");
      localStorage.setItem("audioEnabled", "false");
      Math.random = () => 0.25;
    });
    await page.goto("/?scenario=100");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    const pane = page.locator(".facilities:visible");
    await openFleet(page);
    const original = await editSavedGame(page, (save) => {
      const templates = save.game.facilities;
      save.game.facilities = Array.from({ length: 5 }, (_, i) => ({
        ...templates[i % templates.length],
        id: i + 1,
        paused: false,
        // Even after two sales these dispatchable fixtures must meet demand. The narrow
        // layout checks exercise the announced-event headline, which a shortage displaces.
        spinMinutes: 1,
      }));
      save.game.speed = "PAUSED";
      return save.game.facilities.map((f) => f.id);
    });
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.locator("#menuCard")).toBeHidden();
    await openFleet(page);
    const rows = pane.locator(".facilityRow");
    const heading = pane.locator("#dispatch-order");
    await expect(heading).toContainText("Generating");
    await expect(pane.getByText(/^Facilities \(/)).toHaveCount(0);
    // Only inspect collapsed rows: expanded details intentionally change fleet geometry.
    const fleetLayout = () =>
      pane.evaluate((element) =>
        [".facilitySupplyChart", "#dispatch-order", ".facilityRow"].map(
          (selector) => {
            const { y, height } = element
              .querySelector(selector)!
              .getBoundingClientRect();
            return { y, height };
          },
        ),
      );
    const disclosure = (index: number) =>
      rows.nth(index).locator(".facilityDisclosure");
    if (info.project.use.hasTouch) {
      await expect(pane.locator(".facilitySelectionBar")).toBeHidden();
      await disclosure(0).tap();
      await expect(disclosure(0)).toHaveAttribute("aria-expanded", "true");
      await expect(
        rows.first().getByRole("button", { name: /^Pause / }),
      ).toBeVisible();
      await expect(
        page.getByRole("menu", { name: "Facility actions" }),
      ).toHaveCount(0);
      await expect(pane).toHaveJSProperty(
        "scrollWidth",
        await pane.evaluate((el) => el.clientWidth),
      );
      if (process.env.PR_SCREENSHOTS && info.project.name === "mobile-390px") {
        await page.screenshot({
          path: path.join(
            process.env.PR_SCREENSHOTS,
            "facilities-mobile-dark.png",
          ),
        });
      }
      return;
    }
    const checkboxes = pane.getByRole("checkbox");
    await expect(checkboxes).toHaveCount(0);
    await disclosure(0).click({ trial: true });
    const idleLayout = await fleetLayout();
    await disclosure(0).click({ modifiers: ["Meta"] });
    await expect(heading.getByRole("status")).toHaveText("1 facility selected");
    await expect(heading).not.toContainText("Generating");
    expect(await fleetLayout()).toEqual(idleLayout);
    await heading.getByRole("button", { name: "Clear selection" }).click();
    await expect(heading).toContainText("Generating");
    expect(await fleetLayout()).toEqual(idleLayout);
    // Preview is reversible and keeps facility text in place, including when modifiers overlap.
    const textLayout = () =>
      rows.first().evaluate((row) => {
        const bounds = row.getBoundingClientRect();
        const text = row
          .querySelector(".facilityText")!
          .getBoundingClientRect();
        return {
          x: text.x - bounds.x,
          y: text.y - bounds.y,
          width: text.width,
          height: text.height,
        };
      });
    const textBox = await textLayout();
    await page.keyboard.down("Shift");
    // A modifier only previews; the row itself keeps its text in place.
    await expect(checkboxes).toHaveCount(0);
    expect(await textLayout()).toEqual(textBox);
    await page.keyboard.down("Control");
    await page.keyboard.up("Shift");
    await expect(checkboxes).toHaveCount(0);
    await page.keyboard.up("Control");
    await expect(checkboxes).toHaveCount(0);
    await disclosure(1).focus();
    await page.keyboard.down("Shift");
    await page.keyboard.press("Tab");
    await expect(rows.nth(1).locator(".facilityDragHandle")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(disclosure(0)).toBeFocused();
    await page.keyboard.up("Shift");
    await expect(disclosure(0)).toBeFocused();
    await expect(checkboxes).toHaveCount(0);
    // Canceling a keyboard drag clears deliberate selection even when only one is checked.
    await disclosure(0).click({ modifiers: ["Meta"] });
    await rows.first().locator(".facilityDragHandle").focus();
    await page.keyboard.press("Space");
    await expect(rows.first()).toHaveClass(/dragging/);
    await page.keyboard.press("Escape");
    await expect(checkboxes).toHaveCount(0);
    await expect(pane.locator(".bulkSelected")).toHaveCount(0);
    await disclosure(0).click();
    await expect(checkboxes).toHaveCount(0);
    await disclosure(2).click({ modifiers: ["Shift"] });
    await expect(checkboxes).toHaveCount(0);
    await expect(pane.locator(".bulkSelected")).toHaveCount(3);
    // Rows mark their own selection; a plain click inspects without toggling it.
    await expect(disclosure(3)).toHaveAttribute("aria-pressed", "false");
    await disclosure(3).click({ modifiers: ["Meta"] });
    await expect(disclosure(3)).toHaveAttribute("aria-expanded", "false");
    await expect(
      pane.locator(".facilitySelectionBar").getByRole("status"),
    ).toHaveText("4 facilities selected");
    await disclosure(3).click({ modifiers: ["Meta"] });
    await expect(pane.locator(".bulkSelected")).toHaveCount(3);
    await disclosure(4).click();
    await expect(disclosure(4)).toHaveAttribute("aria-expanded", "true");
    await expect(disclosure(4)).toHaveAttribute("aria-pressed", "false");
    const indicator = (index: number) =>
      rows
        .nth(index)
        .locator(".facilityRowHeader")
        .evaluate((header) => getComputedStyle(header).boxShadow);
    const inspected = await indicator(4);
    for (const index of [0, 1, 2]) {
      const selected = await indicator(index);
      expect(selected).toContain("inset");
      expect(selected).not.toBe(inspected);
    }
    await disclosure(4).click();
    await expect(
      pane.locator(".facilitySelectionBar").getByRole("status"),
    ).toHaveText("3 facilities selected");
    await disclosure(1).click({ modifiers: ["Control"] });
    await disclosure(4).click({ modifiers: ["Meta"] });
    await expect(
      pane.locator(".facilitySelectionBar").getByRole("status"),
    ).toHaveText("3 facilities selected");
    await disclosure(4).click({ modifiers: ["Meta"] });
    await expect(
      pane.locator(".facilitySelectionBar").getByRole("status"),
    ).toHaveText("2 facilities selected");
    // Escape also clears the group when focus has moved into the chart.
    const chart = pane.locator("#chartSupplyDemand");
    await chart.getByRole("img").press("Home");
    await expect(chart.locator(".chartTooltip")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(pane.locator(".bulkSelected")).toHaveCount(0);
    await expect(chart.locator(".chartTooltip")).toBeHidden();
    const selectPair = async () => {
      await disclosure(0).click();
      await disclosure(2).click({ modifiers: ["Meta"] });
    };
    await selectPair();
    await rows.first().scrollIntoViewIfNeeded();
    const actions = pane.getByRole("button", { name: "Actions", exact: true });
    await reviewScreenshot(pane, {
      path: info.outputPath(`facility-inline-selection-${theme}.png`),
    });
    await actions.click();
    const menu = page.getByRole("menu", { name: "Facility actions" });
    await page.keyboard.press("Escape");
    await expect(disclosure(0)).toBeFocused();
    await expect(checkboxes).toHaveCount(0);
    await expect(pane.locator(".bulkSelected")).toHaveCount(0);
    await selectPair();
    await actions.focus();
    await page.keyboard.press("Enter");
    await expect(menu).not.toContainText("facilities selected");
    await expect(menu).not.toContainText("Counts show eligible facilities");
    await page.keyboard.press("End");
    await expect(
      menu.getByRole("menuitem", { name: "Sell (2)", exact: true }),
    ).toBeFocused();
    await expect(page.locator(".facilityContextMenu")).toHaveCSS(
      "opacity",
      "1",
    );
    if (process.env.PR_SCREENSHOTS) {
      await pane.locator(".unifiedFacilitiesList").evaluate((list) => {
        list.scrollTop = 0;
      });
      await page.screenshot({
        path: path.join(
          process.env.PR_SCREENSHOTS,
          `facilities-selection-${theme}.png`,
        ),
      });
    }
    await menu
      .getByRole("menuitem", { name: "Pause (2)", exact: true })
      .click();
    expect(
      (await readSavedGame(page))!.facilities
        .filter((f) => f.paused)
        .map((f) => f.id),
    ).toEqual([original[0], original[2]]);
    await disclosure(0).click({ button: "right" });
    await menu
      .getByRole("menuitem", { name: "Resume (2)", exact: true })
      .click();
    await expect(menu).toBeHidden();
    expect((await readSavedGame(page))!.facilities.some((f) => f.paused)).toBe(
      false,
    );
    // Starting a drag settles the list first: an expanded row is taller than its
    // neighbours, and the drag would shove them around. A canceled drag exercises the
    // same start without any drop geometry to reason about.
    const compactHeight = (await rows.first().boundingBox())!.height;
    await disclosure(0).click();
    await expect(disclosure(0)).toHaveAttribute("aria-expanded", "true");
    await rows.first().locator(".facilityDragHandle").focus();
    await page.keyboard.press("Space");
    await expect(rows.first()).toHaveClass(/dragging/);
    await expect(disclosure(0)).toHaveAttribute("aria-expanded", "false");
    expect((await rows.first().boundingBox())!.height).toBeCloseTo(
      compactHeight,
      0,
    );
    await page.keyboard.press("Escape");
    await expect(rows.first()).not.toHaveClass(/dragging/);
    await expect(pane.locator(".facilitySelectionBar")).toHaveCount(0);
    // Re-derive the pair the group drags below expect.
    await disclosure(0).click();
    await disclosure(2).click({ modifiers: ["Meta"] });

    const drag = async (source: number, destination: number) => {
      // Keep every row collapsed before measuring: the drop index is judged by where the
      // pointer ends, and a taller source row would move the destination under it.
      const expanded = pane.locator(
        '.facilityDisclosure[aria-expanded="true"]',
      );
      if (await expanded.count()) await expanded.click();
      await expect(expanded).toHaveCount(0);
      await pane.locator(".unifiedFacilitiesList").evaluate((list) => {
        list.scrollTop = 0;
      });
      const handle = rows.nth(source).locator(".facilityDragHandle");
      const target = rows.nth(destination).locator(".facilityDragHandle");
      await handle.scrollIntoViewIfNeeded();
      await handle.click({ trial: true });
      await target.scrollIntoViewIfNeeded();
      await expect(handle).toBeInViewport({ ratio: 1 });
      await expect(target).toBeInViewport({ ratio: 1 });
      const from = (await handle.boundingBox())!;
      const x = from.x + from.width / 2;
      await page.mouse.move(x, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(x, from.y + from.height / 2 + 8, { steps: 2 });
      await expect(rows.nth(source)).toHaveClass(/dragging/);
      await expect(pane.locator(".facilityDragCount")).toHaveText(
        "2 facilities",
      );
      const to = (await target.boundingBox())!;
      await reviewScreenshot(page, {
        path: info.outputPath(`facility-group-drag-${theme}.png`),
      });
      await page.mouse.move(x, to.y + to.height / 2, { steps: 12 });
      // The live announcement reports the actual pending destination. A row's transient
      // transform is not the drop state, and can already be cleared at the final position.
      await expect(
        page
          .locator('[aria-live="assertive"]')
          .filter({ hasText: "You have moved the item" }),
      ).toContainText(
        `You have moved the item from position ${source + 1} to position ${destination + 1}`,
      );
      await page.mouse.up();
      await expect(pane.locator(".dragging")).toHaveCount(0);
    };
    await drag(2, 4);
    expect((await readSavedGame(page))!.facilities.map((f) => f.id)).toEqual([
      original[1],
      original[3],
      original[4],
      original[0],
      original[2],
    ]);
    await drag(3, 0);
    expect((await readSavedGame(page))!.facilities.map((f) => f.id)).toEqual([
      original[0],
      original[2],
      original[1],
      original[3],
      original[4],
    ]);
    // Lifting an unselected row leaves the group alone and must not imply a bulk drag.
    const speed = page.getByRole("group", { name: "game speed" });
    await speed
      .getByRole("button", { name: "slow speed", exact: true })
      .click();
    await rows.nth(3).locator(".facilityDragHandle").focus();
    await page.keyboard.press("Space");
    await expect(rows.nth(3)).toHaveClass(/dragging/);
    await expect(pane.locator(".facilityDragCount")).toHaveCount(0);
    await expect(rows.first()).toHaveCSS("opacity", "1");
    await page.keyboard.press("Escape");
    await expect(
      speed.getByRole("button", { name: "slow speed", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      pane.locator(".facilitySelectionBar").getByRole("status"),
    ).toHaveCount(0);
    await expect(pane.locator(".bulkSelected")).toHaveCount(0);
    await speed.getByRole("button", { name: "pause", exact: true }).click();
    // An unselected row has its own actions; dismissing a sale must leave the fleet intact.
    await disclosure(3).click({ button: "right" });
    await menu.getByRole("menuitem", { name: "Sell", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    // Dismissing a single facility's dialog keeps its existing inspection selection.
    await expect(pane.locator(".bulkSelected")).toHaveCount(1);
    await expect(rows).toHaveCount(5);
    await expect(disclosure(3)).toBeFocused();
    // Re-select a range and confirm the bulk sale using the real persisted game state.
    await disclosure(0).click();
    await disclosure(1).click({ modifiers: ["Shift"] });
    await disclosure(0).click({ button: "right" });
    await menu.getByRole("menuitem", { name: "Sell (2)", exact: true }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Sell", exact: true })
      .click();
    await expect(rows).toHaveCount(3);
    expect((await readSavedGame(page))!.facilities.map((f) => f.id)).toEqual([
      original[1],
      original[3],
      original[4],
    ]);
    // A narrow window can still have a mouse. The context menu must stay within it.
    for (const width of [600, 561, 560, 360]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(heading).toContainText("Generating");
      // The calendar keeps its name when the forecast fills in its description.
      const calendar = page
        .locator("#appbar > .gameStatusBar")
        .getByRole("button", { name: "Events", exact: true });
      await expect(calendar).toBeVisible();
      await expect(calendar).toHaveAccessibleDescription(
        /announced event: Retire your coal plant\?/i,
      );
      await expect(calendar.locator(".missionRiskText")).toContainText(
        "Retire your coal plant?",
      );
      // The responsive chrome and ResizeObserver-driven chart must settle before
      // recording the baseline; selection itself must still preserve it exactly.
      await disclosure(0).click({ trial: true });
      const narrowLayout = await fleetLayout();
      await disclosure(0).click({ modifiers: ["Meta"] });
      await disclosure(1).click({ modifiers: ["Meta"] });
      expect(await fleetLayout()).toEqual(narrowLayout);
      for (const button of await heading.getByRole("button").all()) {
        const box = (await button.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(40);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
      await reviewScreenshot(pane, {
        path: info.outputPath(
          `facility-inline-selection-${width}-${theme}.png`,
        ),
      });
      await expect(actions).toBeVisible();
      await expect(pane.locator(".bulkSelected")).toHaveCount(2);
      await expect(pane).toHaveJSProperty(
        "scrollWidth",
        await pane.evaluate((el) => el.clientWidth),
      );
      await actions.click();
      await expect(menu).toBeVisible();
      await expect(page.locator(".facilityContextMenu")).toHaveCSS(
        "transform",
        "none",
      );
      const box = (await menu.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      for (const item of await menu.getByRole("menuitem").all()) {
        expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(40);
      }
      await reviewScreenshot(page, {
        path: info.outputPath(`facility-menu-mouse-${width}-${theme}.png`),
      });
      if (process.env.PR_SCREENSHOTS) {
        await page.screenshot({
          path: path.join(
            process.env.PR_SCREENSHOTS,
            `facilities-selection-${width}-${theme}.png`,
          ),
        });
      }
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
      await expect(pane.locator(".bulkSelected")).toHaveCount(0);
      await expect(heading).toContainText("Generating");
    }
    // The retirement decision comes first. The later fee must still be announced.
    const log = page.locator(".eventLog");
    await openPane(
      log,
      page.getByRole("button", { name: "Events", exact: true }),
    );
    const upcoming = log.getByRole("region", {
      name: "Upcoming events",
      exact: true,
    });
    await expect(upcoming.locator(".eventLogItem").first()).toContainText(
      "Retire your coal plant?",
    );
    await expect(
      upcoming.getByText("Carbon fee rising", { exact: true }),
    ).toBeVisible();
  });
}

test("selling an open facility collapses its row before removing it", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const pane = page.locator(".facilities:visible");
  await openFleet(page);
  const row = pane.locator(".facilityRow").first();
  const id = (await row.getAttribute("data-facility-id"))!;
  const soldSelector = `.facilityRow[data-facility-id="${id}"]`;
  const sold = pane.locator(soldSelector);
  await sold.locator(".facilityDisclosure").click();
  await sold.getByRole("button", { name: /^Sell / }).click();
  const confirm = page.getByRole("dialog", { name: /Sell .* facility/ });
  const measurements = await sold.evaluateHandle((row) => {
    const wrapper = row.closest<HTMLElement>(".MuiCollapse-root")!;
    const sample = {
      started: wrapper.getBoundingClientRect().height,
      midpoint: 0,
    };
    // A slow compositor can skip every intermediate frame of this 200 ms exit.
    // Sample the browser's actual height transition halfway through its timeline.
    const observer = new MutationObserver(() => {
      if (!wrapper.inert) return;
      const exit = wrapper
        .getAnimations()
        .find(
          (animation) =>
            animation instanceof CSSTransition &&
            animation.transitionProperty === "height",
        );
      if (!exit?.effect) return;
      const duration = Number(exit.effect.getComputedTiming().activeDuration);
      if (duration <= 0) return;
      exit.currentTime = duration / 2;
      sample.midpoint = wrapper.getBoundingClientRect().height;
      observer.disconnect();
    });
    observer.observe(wrapper, { attributes: true });
    return sample;
  });
  await confirm.getByRole("button", { name: "Sell", exact: true }).click();
  await expect(page.locator(soldSelector)).toHaveCount(0);
  const { started, midpoint } = await measurements.jsonValue();
  expect(midpoint).toBeGreaterThan(1);
  expect(midpoint).toBeLessThan(started - 1);
});

test("Fleet headings blend into the card and stacked status icons align", async ({
  page,
  isMobile,
}) => {
  await page.addInitScript(() => {
    Math.random = () => 0.25;
  });
  await page.goto("/?scenario=108");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await openFleet(page);
  const heading = page.locator(".facilities:visible #dispatch-order");
  await expect(heading).toBeVisible();
  const title = heading.locator(".facilitySectionTitle");
  const flow = heading.locator(".facilitySectionFlow");
  expect
    .soft(await title.evaluate((el) => getComputedStyle(el).color))
    .toBe(await flow.evaluate((el) => getComputedStyle(el).color));
  expect
    .soft(await heading.evaluate((el) => getComputedStyle(el).backgroundImage))
    .toBe("none");
  expect
    .soft(await heading.evaluate((el) => getComputedStyle(el).backgroundColor))
    .toBe("rgba(0, 0, 0, 0)");
  if (isMobile) {
    await expect(page.locator("#appbar .missionRiskButton")).toBeVisible();
    const left = (selector: string) =>
      page.locator(selector).evaluate((el) => el.getBoundingClientRect().left);
    expect(await left("#appbar .mapEventStatus .MuiBadge-root")).toBeCloseTo(
      await left("#appbar .gridStatusGauge"),
      0,
    );
  }
});
