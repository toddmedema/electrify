import { pauseBrowserClock } from "./browser-clock";
import { reviewScreenshot } from "./review-screenshot";
import {
  openBuild,
  openFleet,
  openPane,
  selectOwnedProjectSite,
} from "./layout";
import { expect, Page, test } from "./fixtures";
import path from "node:path";
import { editSavedGame, readSavedGame } from "./save-fixture";
import { TICK_MS, YEARS_PER_TICK } from "../src/Constants";

const theme = "dark";

test.setTimeout(90_000);

const monthlyProfitText = /^[+−-]?\$[\d.,]+[kMBT]?\/mo$/;

async function startGame(
  page: Page,
  theme: "light" | "dark",
  scenarioId = 100,
  scale = 1,
  autoPauseOnFacilityCompletion = true,
  padding = 0,
) {
  await page.addInitScript(
    ({ mode, scale, autoPauseOnFacilityCompletion, padding }) => {
      localStorage.clear();
      localStorage.setItem("screenEdgePadding", String(padding));
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
      localStorage.setItem("interfaceScale", String(scale));
      localStorage.setItem(
        "autoPauseOnFacilityCompletion",
        String(autoPauseOnFacilityCompletion),
      );
      // Layout assertions need the same weather and risk headline on every visit.
      Math.random = () => 0.25;
    },
    { mode: theme, scale, autoPauseOnFacilityCompletion, padding },
  );
  await page.goto(`/?scenario=${scenarioId}`);
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await expect(page.locator("#mapPane")).toBeVisible();
  await page.keyboard.press("0");
  await expect(page.locator("#mapPane > .paneHeader")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Facilities", exact: true }),
  ).toHaveCount(0);
}

for (const [width, padding, available] of [
  [1000, 0, false],
  [1350, 0, true],
  [1350, 4, false],
] as const) {
  test(`Ultra shortcut respects the toolbar at ${width}px with ${padding}% padding`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await startGame(page, "light", 100, 1.5, true, padding);
    const pause = page.getByRole("button", { name: "pause", exact: true });
    const ultra = page.getByRole("button", {
      name: "ultra speed",
      exact: true,
    });
    await expect(pause).toHaveAttribute("aria-pressed", "true");
    await expect(ultra).toHaveCount(available ? 1 : 0);
    const arrows = page.locator(
      '#speedChangeButtons button[aria-label$=" speed"] svg',
    );
    await expect(arrows).toHaveCount(available ? 4 : 3);
    for (const arrow of await arrows.all()) {
      await expect(arrow).toHaveCSS("height", "24px");
    }
    await page.keyboard.press("4");
    await expect(available ? ultra : pause).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
}

async function settleSheets(page: Page) {
  await page.locator(".gameToolPanel").evaluateAll(async (panels) => {
    await Promise.all(
      panels.flatMap((panel) =>
        panel.getAnimations().map((animation) => animation.finished),
      ),
    );
  });
}

async function commissionPlants(page: Page, theme: "light" | "dark") {
  await startGame(page, theme, 111, 1, false);
  await editSavedGame(page, ({ game }) => {
    game.facilities[0].name = "Offshore Wind Farm";
    // Each project finishes on its own tick to exercise the ordinary snackbar queue.
    game.facilities.slice(0, 4).forEach((facility, index) => {
      facility.yearsToBuildLeft = (index + 0.5) * YEARS_PER_TICK;
    });
  });
  await page.clock.install();
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "pause", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await pauseBrowserClock(page);
  await page.getByRole("button", { name: "normal speed", exact: true }).click();
  await page.clock.runFor(6 * TICK_MS.NORMAL);
  await page.getByRole("button", { name: "pause", exact: true }).click();
  await page.clock.resume();
  const host = page.locator(".gameNotification");
  await expect(
    host.getByRole("button", { name: "Show on map", exact: true }),
  ).toHaveAccessibleDescription(/ complete$/);
  return host;
}

test("snackbars clear the fixed-size desktop dock", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop-chromium");
  await page.setViewportSize({ width: 1280, height: 1080 });
  const snackbar = await commissionPlants(page, "light");
  const dimensions = () =>
    page
      .locator("#navfooter")
      .evaluate((el) => [
        el.clientWidth,
        el.clientHeight,
        el.querySelector("svg")!.getBoundingClientRect().width,
      ]);
  const normal = await dimensions();
  for (const width of [1600, 2200]) {
    await page.setViewportSize({ width, height: 1080 });
    await expect(snackbar).toBeVisible();
    await expect.poll(dimensions).toEqual(normal);
    await expect
      .poll(async () => {
        const [toast, dock] = await Promise.all([
          snackbar.boundingBox(),
          page.locator("#navfooter").boundingBox(),
        ]);
        return toast!.y + toast!.height - dock!.y;
      })
      .toBeLessThanOrEqual(-8);
    await snackbar
      .getByRole("button", { name: "Dismiss notification", exact: true })
      .click();
  }
});

test("a notice stack exposes one action and at most two pending card edges @minimum-phone", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const host = await commissionPlants(page, "dark");
  const front = host.locator("[data-notification-front]");
  const edges = host.locator("[data-notification-edge]");
  const dismiss = host.getByRole("button", {
    name: "Dismiss notification",
    exact: true,
  });

  await expect(edges).toHaveCount(2);
  await expect(host).toHaveCSS("position", "fixed");
  await expect(dismiss).toHaveCount(1);
  const eye = front.getByRole("button", { name: "Show on map" }).locator("svg");
  const [iconBox, dismissBox] = await Promise.all([
    eye.boundingBox(),
    dismiss.boundingBox(),
  ]);
  expect(
    Math.abs(
      iconBox!.y +
        iconBox!.height / 2 -
        (dismissBox!.y + dismissBox!.height / 2),
    ),
  ).toBeLessThan(2);
  let bottom = await front.evaluate(
    (node) => node.getBoundingClientRect().bottom,
  );
  for (const order of ["1", "2"]) {
    const edge = host.locator('[data-notification-edge="' + order + '"]');
    await expect(edge).toHaveAttribute("aria-hidden", "true");
    const edgeBottom = await edge.evaluate(
      (node) => node.getBoundingClientRect().bottom,
    );
    expect(edgeBottom).toBeGreaterThan(bottom);
    bottom = edgeBottom;
  }

  const first = await front.innerText();
  await dismiss.click();
  await expect(edges).toHaveCount(2);
  await expect(front).not.toHaveText(first);
  await dismiss.click();
  await expect(edges).toHaveCount(1);
  await dismiss.click();
  await expect(edges).toHaveCount(0);
  await dismiss.click();
  await expect(host).toHaveCount(0);
});

test("swiping either way on a linked notification dismisses one card @phone @minimum-phone", async ({
  page,
}, info) => {
  test.skip(!info.project.use.hasTouch);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const host = await commissionPlants(page, "dark");
  const link = host.getByRole("button", { name: "Show on map" });
  const message = host.locator("label.notificationLink");
  const session = await page.context().newCDPSession(page);
  for (const direction of [-1, 1]) {
    // Check that the eye is reachable on each new card.
    await link.tap({ trial: true });
    const before = await message.innerText();
    await expect(link).toHaveAccessibleDescription(before);
    const target = direction < 0 ? link : message;
    // The header can resize after the clock resumes. Wait for the target to
    // settle before sending touch events at fixed screen coordinates.
    await target.tap({ trial: true });
    const box = (await target.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y }],
    });
    for (const distance of [24, 48, 80]) {
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: x + direction * distance, y }],
      });
    }
    await session.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await expect(message).not.toHaveText(before, { timeout: 1500 });
  }
  await expect(host.locator("[data-notification-edge]")).toHaveCount(1);
  await link.tap();
  await expect(host.locator("[data-notification-edge]")).toHaveCount(0);
});

test("map notifications stay centered below the header on desktop and phones", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  if (!info.project.use.hasTouch)
    await page.setViewportSize({ width: 1119, height: 800 });
  const snackbar = await commissionPlants(page, "light");
  const header = page.locator("#appbar");
  const dock = page.locator("#navfooter");
  await expect(snackbar).toBeVisible();

  const expectBelowHeader = async () => {
    await expect
      .poll(async () => {
        const [toast, bar] = await Promise.all([
          snackbar.boundingBox(),
          header.boundingBox(),
        ]);
        return Math.round(toast!.y - bar!.y - bar!.height);
      })
      .toBe(8);
    const toast = (await snackbar.boundingBox())!;
    expect(toast.x + toast.width / 2).toBeCloseTo(
      page.viewportSize()!.width / 2,
      0,
    );
  };
  await expectBelowHeader();
  if (info.project.use.hasTouch) {
    const toast = (await snackbar.boundingBox())!;
    expect(toast.y + toast.height).toBeLessThan((await dock.boundingBox())!.y);
    return;
  }
  await expect(header).not.toHaveClass(/appbarSingleRow/);
  await reviewScreenshot(page, {
    path: info.outputPath("desktop-map-notification.png"),
  });
  await snackbar.getByRole("button", { name: "Dismiss notification" }).click();

  // A wider header folds into a single row. The toast tracks it even over an open tool.
  await page.setViewportSize({ width: 1600, height: 900 });
  await expect(header).toHaveClass(/appbarSingleRow/);
  const insights = page.getByRole("region", { name: "Insights", exact: true });
  await openPane(insights, dock.getByRole("button", { name: "Insights" }));
  await expect(snackbar).toBeVisible();
  await expectBelowHeader();
});

for (const floating of [false, true]) {
  test(`purchases close Build from ${floating ? "a floating window" : "the compact panel"}`, async ({
    page,
  }, info) => {
    test.skip(
      floating && !!info.project.use.hasTouch,
      "Floating window coverage uses the desktop project",
    );
    const width = floating
      ? 1300
      : info.project.use.hasTouch
        ? page.viewportSize()!.width
        : 899;
    await page.setViewportSize({ width, height: page.viewportSize()!.height });
    await startGame(page, "dark", 100);
    for (const [category, purchase] of [
      ["Generators", "Solar"],
      ["Storage", "Pumped Hydro"],
    ]) {
      const fleet = await openFleet(page);
      const rows = fleet.locator(".facilityRow, .transmissionLine");
      const before = await rows.count();
      const build = await openBuild(page);
      if (floating) await expect(fleet).toBeVisible();
      await build.getByRole("tab", { name: category, exact: true }).click();
      await build
        .getByRole("button", {
          name: `Select site for ${purchase}`,
          exact: true,
        })
        .click();
      const project = await selectOwnedProjectSite(page);
      await project
        .getByRole("button", {
          name: "Loan",
          exact: true,
        })
        .click();
      await expect(project).toHaveCount(0);
      await expect(build).toHaveCount(0);
      await expect(fleet).toBeVisible();
      await expect(rows).toHaveCount(before + 1);
      await page.getByRole("button", { name: "Close Fleet" }).click();
    }
  });
}

test.describe(() => {
  test(`mission header uses regular event text and matching button hover in ${theme}`, async ({
    page,
  }, testInfo) => {
    await startGame(page, theme, 111);
    // Keep the scheduled event at the top of a solvent scenario's risk list.
    await expect
      .poll(async () => (await readSavedGame(page))?.scenarioId)
      .toBe(111);
    await editSavedGame(page, ({ game }) => {
      game.dollarsPerkWh = 0.17;
      game.rateFollowsInflation = false;
    });
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const event = page.locator(".missionRiskEvent");
    await expect(event).toBeVisible();
    await expect(event.locator(".missionRiskText")).toHaveCSS(
      "font-weight",
      "400",
    );
    const months = page.getByRole("button", { name: "Scenario", exact: true });
    if (!testInfo.project.use.hasTouch) {
      const background = await months.evaluate(
        (element) => getComputedStyle(element).backgroundColor,
      );
      await event.hover();
      await expect(event).not.toHaveCSS("background-color", background);
      const hover = await event.evaluate(async (element) => {
        await Promise.all(
          element.getAnimations().map((animation) => animation.finished),
        );
        return getComputedStyle(element).backgroundColor;
      });
      await months.hover();
      await expect(months).toHaveCSS("background-color", hover);
    }
    await page.mouse.move(0, 0);
    await reviewScreenshot(page, {
      path: testInfo.outputPath(`mission-header-${theme}.png`),
      animations: "disabled",
    });
    await months.click();
    await expect(
      page.getByRole("region", { name: "Scenario", exact: true }),
    ).toBeVisible();
  });

  test(`mobile grid status keeps the power visible during a blackout in ${theme}`, async ({
    page,
  }, testInfo) => {
    test.skip(page.viewportSize()!.width >= 700);
    await startGame(page, theme);
    const status = page.locator(".gridHealth");
    await expect(status).toHaveClass(/gridHealth-stable/);
    await openFleet(page);
    await page
      .getByRole("button", { name: "Inspect Coal", exact: true })
      .click();
    await page.getByRole("button", { name: "Pause Coal", exact: true }).click();
    await expect(status).toHaveClass(/gridHealth-blackout/);
    const readout = status.getByRole("button", {
      name: /^Current grid status: NOW .* short/,
    });
    const now = readout.locator(".gridStatusNow");
    await expect(now).toBeVisible();
    await expect(now).toContainText(/\d.*MW.*short/);
    expect((await readout.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(
      await readout.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await readout.tap();
    await expect(
      page.getByRole("region", {
        name: "Lowest reserve evidence",
        exact: true,
      }),
    ).toBeVisible();
    await reviewScreenshot(status, {
      path: testInfo.outputPath(`grid-blackout-${theme}.png`),
      animations: "disabled",
    });
  });

  test(`program statuses always sit below their names in ${theme}`, async ({
    page,
  }, testInfo) => {
    await startGame(page, theme, 111);
    await page.locator("#programsNav").click();
    const programs = page.getByRole("region", {
      name: "Programs",
      exact: true,
    });
    await settleSheets(page);
    await expect(programs.locator(".customerProgramTitle")).toHaveCount(5);
    for (const title of await programs.locator(".customerProgramTitle").all()) {
      const name = await title.locator(":scope > span").first().boundingBox();
      const status = await title
        .locator(".customerProgramStatus")
        .boundingBox();
      expect(name).not.toBeNull();
      expect(status).not.toBeNull();
      expect(status!.y).toBeGreaterThanOrEqual(name!.y + name!.height - 1);
      expect(Math.abs(status!.x - name!.x)).toBeLessThanOrEqual(1);
    }
    expect(
      await programs.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    if (
      process.env.REVIEW_SCREENSHOT_DIR &&
      testInfo.project.name === "mobile-390px"
    ) {
      await programs.locator(".customerProgramsBody").evaluate((body) => {
        body.scrollTop = body.scrollHeight;
      });
      await settleSheets(page);
      await programs.locator(".customerProgramList").screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          "programs-mobile-light.png",
        ),
        animations: "disabled",
      });
    }
  });

  test(`touch closes dock tools without a lingering highlight in ${theme}`, async ({
    page,
  }, testInfo) => {
    test.skip(!testInfo.project.use.hasTouch);
    await startGame(page, theme);
    const insights = page.locator("#insightsNav");
    const build = page.locator("#buildNav");
    const insightsPane = page.getByRole("region", {
      name: "Insights",
      exact: true,
    });
    await insights.tap();
    await expect(insightsPane).toBeVisible();
    await expect(insights).toHaveAttribute("aria-expanded", "true");
    await insights.tap();
    await expect(insightsPane).toHaveCount(0);
    await expect(insights).toHaveAttribute("aria-expanded", "false");
    // Some phone browsers retain :hover after a tap. Exercise that state explicitly.
    const session = await page.context().newCDPSession(page);
    await session.send("DOM.enable");
    await session.send("CSS.enable");
    const { root } = await session.send("DOM.getDocument");
    const { nodeId } = await session.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector: "#insightsNav",
    });
    await session.send("CSS.forcePseudoState", {
      nodeId,
      forcedPseudoClasses: ["hover"],
    });
    await expect(insights).toHaveCSS(
      "background-color",
      await build.evaluate((el) => getComputedStyle(el).backgroundColor),
    );
    await session.detach();
    await expect(insights).not.toHaveClass(/Mui-focusVisible/);
    // A physical keyboard on the same touch device still receives visible focus when closing.
    await page.keyboard.press("i");
    await expect(insightsPane).toBeVisible();
    const title = insightsPane.getByRole("heading", {
      name: "Insights",
      exact: true,
    });
    await expect(title).toBeFocused();
    await expect(title).toHaveCSS("outline-style", "none");
    await page.keyboard.press("Escape");
    await expect(insights).toBeFocused();
    await expect(insights).toHaveCSS("outline-style", "solid");
    await expect(insights).toHaveCSS("outline-width", "2px");
  });
});

test("Escape closes the game menu before an unsaved program decision", async ({
  page,
}) => {
  await startGame(page, "dark");
  await page.locator("#programsNav").click();
  const programs = page.getByRole("region", { name: "Programs", exact: true });
  await programs.getByRole("button", { name: /^Time-of-use tariff ·/ }).click();
  await programs.getByLabel("Daily window").selectOption("22");
  await page.locator(".gameMenuButton").click();
  await expect(page.getByRole("dialog", { name: "Game menu" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Game menu" })).toHaveCount(0);
  await expect(
    programs.getByRole("region", { name: "Program details" }),
  ).toBeVisible();
  await expect(programs.getByLabel("Daily window")).toBeVisible();
  await expect(programs.getByLabel("Daily window")).toHaveValue("22");
  await programs
    .getByRole("heading", { name: "Time-of-use tariff", exact: true })
    .focus();
  await page.keyboard.press("Escape");
  await expect(
    programs.getByRole("region", { name: "Electricity pricing" }),
  ).toBeVisible();
});

test("opening Fleet focuses its heading and inspecting a facility keeps keyboard focus on the row", async ({
  page,
}) => {
  await startGame(page, "dark");
  const fleet = await openFleet(page);
  const title = page.getByRole("heading", { name: "Fleet", exact: true });
  await expect(title).toBeFocused();
  if (await page.locator(".gameWorkspace").getAttribute("data-map-windows")) {
    await page.getByRole("button", { name: "Pin Fleet" }).click();
    const build = await openBuild(page);
    await build.getByRole("button", { name: "Pin Build" }).click();
    await expect(fleet).toBeVisible();
    await openPane(
      page.getByRole("region", { name: "Insights", exact: true }),
      page.getByRole("button", { name: "Insights", exact: true }),
    );
    await expect(title).not.toBeFocused();
    await openFleet(page);
    await expect(title).toBeFocused();
    await expect(build).toBeVisible();
  }
  const inspect = fleet.getByRole("button", {
    name: "Inspect Coal",
    exact: true,
  });
  await expect(inspect).toHaveAttribute("aria-expanded", "false");
  await inspect.press("Enter");
  await expect(inspect).toHaveAttribute("aria-expanded", "true");
  await expect(inspect).toBeFocused();
});

test("Build and Programs restore selections and scrolling across compact tools", async ({
  page,
}) => {
  // One tool at a time: switching tools hides the other instead of opening beside it.
  if (page.viewportSize()!.width >= 900)
    await page.setViewportSize({ width: 899, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await startGame(page, "dark");
  const build = page.getByRole("region", { name: "Build", exact: true });
  await page.locator("#insightsNav").click();
  await page.locator("#buildNav").click();
  const size = build.locator(".constructionCapacitySlider input");
  await size.focus();
  await size.press("ArrowRight");
  const generatorSize = await size.inputValue();
  // Measure tab restoration after forecast charts have finished laying out the list.
  await expect(
    build.getByText("Calculating output and energy costs…", { exact: true }),
  ).toHaveCount(0);
  const list = build.locator(".cardList");
  const left = await list.evaluate((element) =>
    Math.min(240, element.scrollHeight - element.clientHeight),
  );
  expect(left).toBeGreaterThan(0);
  await list.evaluate((element, position) => {
    element.scrollTop = position;
  }, left);
  const scrollPosition = () => list.evaluate((element) => element.scrollTop);
  await expect.poll(scrollPosition).toBe(left);
  // Let the scroll event land before switching tabs.
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(resolve)),
  );
  await page.getByRole("tab", { name: "Storage", exact: true }).click();
  await size.focus();
  await size.press("ArrowRight");
  await size.press("ArrowRight");
  const storageSize = await size.inputValue();
  await page.locator("#buildNav").click();
  await expect(page.getByRole("region", { name: "Insights" })).toBeVisible();
  const closedColor = await page
    .locator("#buildNav")
    .evaluate((element) => getComputedStyle(element).color);
  await page.locator("#buildNav").click();
  await expect(
    page.getByRole("tab", { name: "Storage", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(size).toHaveValue(storageSize);
  await page.getByRole("tab", { name: "Generators", exact: true }).click();
  await expect(size).toHaveValue(generatorSize);
  await expect.poll(scrollPosition).toBe(left);
  await page.getByRole("tab", { name: "Storage", exact: true }).click();
  await expect(size).toHaveValue(storageSize);

  await page.locator("#programsNav").click();
  const programs = page.getByRole("region", { name: "Programs", exact: true });
  const body = programs.locator(".customerProgramsBody");
  const rebate = programs.getByRole("button", {
    name: /^Efficiency rebates ·/,
  });
  await rebate.scrollIntoViewIfNeeded();
  // A real click can scroll its target after the initial visibility check.
  // Record the opening position during click capture, before React opens details.
  const openingPosition = await body.evaluateHandle((element) => {
    const position = { scrollTop: Number.NaN };
    element.addEventListener(
      "click",
      () => {
        position.scrollTop = element.scrollTop;
      },
      { capture: true, once: true },
    );
    return position;
  });
  await rebate.click();
  const listScroll = await openingPosition.evaluate(
    (position) => position.scrollTop,
  );
  await openingPosition.dispose();
  expect(Number.isFinite(listScroll)).toBe(true);
  await expect(
    programs.getByRole("button", { name: "Start next month", exact: true }),
  ).toBeEnabled({ timeout: 60_000 });
  const detailScroll = await body.evaluate((element) => {
    element.scrollTop = Math.min(
      120,
      element.scrollHeight - element.clientHeight,
    );
    return element.scrollTop;
  });
  expect(detailScroll).toBeGreaterThan(0);
  await expect
    .poll(() => body.evaluate((element) => element.scrollTop))
    .toBe(detailScroll);
  await page.locator("#buildNav").click();
  await expect(size).toHaveValue(storageSize);
  await page.locator("#programsNav").click();
  await expect(
    programs.getByRole("heading", { name: "Efficiency rebates", exact: true }),
  ).toBeVisible();
  await expect
    .poll(() => body.evaluate((element) => element.scrollTop))
    .toBe(detailScroll);
  await programs
    .getByRole("button", { name: "Back to programs", exact: true })
    .click();
  await expect
    .poll(() => body.evaluate((element) => element.scrollTop))
    .toBe(listScroll);
  await page.locator("#programsNav").click();
  await expect(page.locator(".gameToolPanel:visible")).toHaveCount(0);
  await page.locator("#programsNav").click();
  await expect
    .poll(() => body.evaluate((element) => element.scrollTop))
    .toBe(listScroll);
  // Blue remains the interaction cue even with the pointer resting on a closed dock action.
  await expect(page.locator("#buildNav")).toHaveCSS("color", closedColor);
});

test("Map tools reopen at the scroll position the player left", async ({
  page,
}) => {
  // Short enough that all five panes overflow on every project; a phone's Events sheet holds
  // only the upcoming card and an empty history at the start of a run.
  await page.setViewportSize({
    width: page.viewportSize()!.width,
    height: 400,
  });
  await startGame(page, "light");
  for (const [nav, pane] of [
    ["#insightsNav", "#insightsPane"],
    ["#fleetNav", "#facilitiesPane"],
    ["#scenarioNav", "#scenarioPane"],
    ["#agreementsNav", "#agreementsPane"],
    ["#eventsNav", "#eventsPane"],
  ] as const) {
    if (nav === "#eventsNav") {
      // A named notice explicitly jumps to its card. Keep that card in the
      // list but put a cash warning in the header to exercise plain navigation.
      await editSavedGame(page, ({ game }) => {
        game.lowCashWarningMonth = game.date.monthsElapsed;
        for (const tick of game.timeline) tick.cash = -100;
      });
      await page.reload();
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(page.locator(".missionRiskButton")).toContainText(
        "Check finances",
      );
    }
    await page.locator(nav).click();
    const scroller = page.locator(`${pane} .scrollable`).first();
    // Insights renders a placeholder until its forecast arrives.
    await expect
      .poll(() =>
        scroller.evaluate(
          (element) => element.scrollHeight - element.clientHeight,
        ),
      )
      .toBeGreaterThanOrEqual(32);
    const left = await scroller.evaluate((element) => {
      element.scrollTop = Math.min(
        120,
        element.scrollHeight - element.clientHeight,
      );
      return element.scrollTop;
    });
    expect(left).toBeGreaterThanOrEqual(32);
    // Let the scroll event land before the pane unmounts.
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(resolve)),
    );
    await page.locator(nav).click();
    await expect(page.locator(".gameToolPanel:visible")).toHaveCount(0);
    await page.locator(nav).click();
    await expect
      .poll(() => scroller.evaluate((element) => element.scrollTop), {
        message: pane,
      })
      .toBe(left);
    await page.locator(nav).click();
  }
});

test("profit takes priority over the remembered Insights position @minimum-phone", async ({
  page,
}) => {
  await startGame(page, "light", 111);
  const nav = page.locator("#insightsNav");
  const scroller = page.locator("#insightsPane .scrollable");
  await nav.click();
  await expect(page.locator("#insightsPreset")).toBeVisible();
  await expect
    .poll(() =>
      scroller.evaluate((pane) => pane.scrollHeight - pane.clientHeight),
    )
    .toBeGreaterThanOrEqual(120);
  await scroller.evaluate((pane) => {
    pane.scrollTop = 120;
  });
  await nav.click();
  await expect(scroller).toHaveCount(0);
  await nav.click();
  await expect
    .poll(() => scroller.evaluate((pane) => pane.scrollTop))
    .toBe(120);
  await nav.click();
  await expect(scroller).toHaveCount(0);

  await page
    .locator("#appbar")
    .getByLabel(/^Next month profit forecast /)
    .click();
  const details = page.getByRole("region", {
    name: "Finance details evidence",
  });
  await expect(details).toBeFocused();
  await expect(details).toBeInViewport();
});

async function expectWorkspaceDock(page: Page) {
  await expect(async () => {
    const { stage, map, dock, width, height } = await page.evaluate(() => {
      const box = (selector: string) => {
        const { x, y, width, height } = document
          .querySelector(selector)!
          .getBoundingClientRect();
        return { x, y, width, height };
      };
      return {
        stage: box(".gameStage"),
        map: box(".gameMapStage"),
        dock: box("#navfooter"),
        width: window.innerWidth,
        height: window.innerHeight,
      };
    });
    expect(map).toEqual(stage);
    expect(dock.height).toBeGreaterThanOrEqual(44);
    // The dock floats over the map on every screen; it never sits below the stage as a bar.
    expect(dock.y).toBeLessThan(stage.y + stage.height - 1);
    expect(dock.y + dock.height).toBeLessThanOrEqual(height + 1);
    expect(dock.x).toBeGreaterThanOrEqual(0);
    expect(dock.x + dock.width).toBeLessThanOrEqual(width + 1);
    expect(Math.abs(dock.x + dock.width / 2 - width / 2)).toBeLessThanOrEqual(
      1,
    );
  }).toPass({ timeout: 12000 });
}

async function expectWindowsToClearDock(page: Page) {
  const dock = (await page.locator("#navfooter").boundingBox())!;
  const panels = await page
    .locator(".gameToolPanel:visible")
    .evaluateAll((elements) =>
      elements.map((element) => {
        const { width, bottom } = element.getBoundingClientRect();
        return { width, bottom };
      }),
    );
  for (const panel of panels) {
    expect(panel.width).toBeGreaterThanOrEqual(360);
    expect(panel.width).toBeLessThanOrEqual(480);
    expect(panel.bottom).toBeLessThanOrEqual(dock.y + 1);
  }
  await expectWorkspaceDock(page);
}

test.describe(() => {
  test(`game dock and tools stay usable in ${theme}`, async ({
    page,
  }, testInfo) => {
    await startGame(page, theme);
    const dock = page.locator("#navfooter");
    await expect(page.locator(".gameToolPanel")).toHaveCount(0);
    for (const name of ["Events", "Scenario"]) {
      const control = page
        .locator("#appbar")
        .getByRole("button", { name, exact: true });
      await expect(control).not.toContainText(name);
      await expect(control.locator("svg")).toBeVisible();
      const box = (await control.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(
        testInfo.project.use.hasTouch ? 44 : 40,
      );
      await expect(control).toBeInViewport({ ratio: 1 });
    }
    if (page.viewportSize()!.width < 600) {
      // The mission row sits below the grid readout whether or not the forecast worker
      // has delivered a notice yet. Read one frame so the measurements agree.
      const { grid, calendar, scenario } = await page
        .locator("#appbar")
        .evaluate((bar) => {
          const rect = (selector: string) =>
            bar.querySelector(selector)!.getBoundingClientRect().toJSON();
          return {
            grid: rect(".gridStatusButton"),
            calendar: rect("#eventsNav"),
            scenario: rect("#scenarioNav"),
          };
        });
      expect(scenario.x).toBeGreaterThanOrEqual(calendar.right);
      for (const box of [calendar, scenario]) {
        expect(box.y).toBeGreaterThanOrEqual(grid.bottom);
        expect(box.y + box.height / 2).toBeCloseTo(
          calendar.y + calendar.height / 2,
          0,
        );
      }
    }
    const labels = ["Fleet", "Build", "Agreements", "Programs", "Insights"];
    await expect(dock.getByRole("button")).toHaveCount(labels.length);
    for (const label of labels) {
      const action = dock.getByRole("button", { name: label, exact: true });
      await expect(action).toBeVisible();
      await expect(action).toContainText(label);
      await expect(action).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      const box = (await action.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(
        testInfo.project.use.hasTouch ? 44 : 40,
      );
    }
    await expectWorkspaceDock(page);
    await reviewScreenshot(page, {
      path: testInfo.outputPath(`workspace-facilities-${theme}.png`),
      animations: "disabled",
    });

    const map = page.locator(".gameMapStage");
    await map.evaluate((element) =>
      element.setAttribute("data-test-mounted", "kept"),
    );
    await dock.getByRole("button", { name: "Insights", exact: true }).click();
    const insights = page.getByRole("region", {
      name: "Insights",
      exact: true,
    });
    await expect(insights).toBeVisible();
    await expect(page.locator("#insightsNav")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(map).toHaveAttribute("data-test-mounted", "kept");
    await expect(page.locator("#rateSlider")).toHaveCount(0);
    await expect(insights.locator("#chartForecastSupplyDemand")).toBeVisible({
      timeout: 60_000,
    });
    const fleet = await openFleet(page);
    const chart = fleet.locator("#chartSupplyDemand").getByRole("img");
    await chart.focus();
    await chart.press("Enter");
    await expect(page.locator(".chartTooltip:visible")).toHaveCount(1);
    await chart.press("Escape");
    await expect(page.locator(".chartTooltip:visible")).toHaveCount(0);
    await page
      .getByRole("button", { name: "Close Fleet", exact: true })
      .click();
    await openPane(
      insights,
      dock.getByRole("button", { name: "Insights", exact: true }),
    );
    await expect(
      insights.getByRole("heading", { name: "Insights", exact: true }),
    ).toBeVisible();
    await expectWorkspaceDock(page);
    expect(
      await insights.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await reviewScreenshot(page, {
      path: testInfo.outputPath(`workspace-insights-${theme}.png`),
      // Keep review images focused on the layout after keyboard assertions above.
      style:
        ".gameToolTitle:focus { outline: none !important; box-shadow: none !important; }",
      animations: "disabled",
    });
    await page
      .getByRole("button", { name: "Close Insights", exact: true })
      .click();
    await expect(page.locator(".gameToolPanel")).toHaveCount(0);
    await expect(page.locator("#insightsNav")).toBeFocused();
    await expect(map).toHaveAttribute("data-test-mounted", "kept");

    const calendar = page.locator('#appbar [data-concept="forecast"]');
    await expect(calendar).toHaveCount(1);
    await calendar.click();
    const eventsPanel = page.getByRole("region", {
      name: "Events",
      exact: true,
    });
    await expect(eventsPanel).toBeVisible();
    await expect(
      eventsPanel.locator('.gameToolTitle [data-concept="forecast"]'),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".gameToolPanel")).toHaveCount(0);
    await expect(page.locator("#eventsNav")).toBeFocused();
    expect(
      await page
        .locator(".gameWorkspace")
        .evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBeLessThanOrEqual(1);
  });
});

test("Scenario readout ends with the trophy @phone", async ({ page }) => {
  await startGame(page, "light", 103);
  const scenario = page.getByRole("button", { name: "Scenario", exact: true });
  const term = scenario.locator(".missionTerm");
  const trophy = scenario.locator('[data-concept="goal"]');
  await expect(term).toBeVisible();
  await expect(trophy).toBeVisible();

  const termBox = (await term.boundingBox())!;
  const trophyBox = (await trophy.boundingBox())!;
  expect(trophyBox.x).toBeGreaterThanOrEqual(termBox.x + termBox.width);
});

test("dock labels support pointer, keyboard and touch without accidental tool activation", async ({
  page,
}, testInfo) => {
  await startGame(page, "light");
  const dock = page.locator("#navfooter");
  const status = page.locator(".gridHealth");
  const labels = ["Fleet", "Build", "Agreements", "Programs", "Insights"];
  await expect(dock.getByRole("button")).toHaveCount(labels.length);
  for (const name of labels) {
    const action = dock.getByRole("button", { name, exact: true });
    await expect(action).toBeVisible();
    await expect(action).toContainText(name);
  }
  const readout = status.getByRole("button", {
    name: /^Current grid status: NOW/,
  });
  const now = readout.locator(".gridStatusNow");
  await expect(now).toBeVisible();
  await expect(now).toContainText(/\d.*W.*reserve/);
  await expect(readout).toHaveCSS("text-align", "left");
  await readout.click();
  const reserve = page.getByRole("region", {
    name: "Lowest reserve evidence",
    exact: true,
  });
  await expect(reserve).toBeVisible();
  await page
    .getByRole("button", { name: "Close Insights", exact: true })
    .click();
  await expect(reserve).toHaveCount(0);
  await expect(status).toHaveCSS("border-right-width", "0px");

  await page.mouse.move(0, 0);
  await page.keyboard.press("Tab");
  const mission = page.locator(".missionSummaryMonths:visible");
  const goal = mission.locator(".missionSummaryHeadline");
  const compactGoal = await goal.innerText();
  const goalId = await mission.locator(".missionTerm").getAttribute("id");
  const description = await mission.getAttribute("aria-describedby");
  expect(description).toBe(goalId);
  const time = await mission.locator(".missionTime").innerText();
  await mission.focus();
  await expect(mission).toBeFocused();
  const missionTooltip = page.getByRole("tooltip", {
    name: /^Retain the community:/,
  });
  await expect(missionTooltip).toBeVisible();
  const fullGoal = await mission.getAttribute("data-themed-tooltip");
  expect(fullGoal).toMatch(/^Retain the community:/);
  await expect(missionTooltip).toHaveText(fullGoal!);
  await expect(mission).toHaveAccessibleDescription(
    `${time} ${compactGoal} ${fullGoal}`,
  );
  await expect(mission).not.toHaveAttribute("title");
  await page.keyboard.press("Escape");
  await expect(missionTooltip).toHaveCount(0);
  await expect(mission).toHaveAttribute("aria-describedby", goalId!);
  await expect(mission).toHaveAccessibleDescription(`${time} ${compactGoal}`);

  if (!testInfo.project.use.hasTouch) {
    const header = page.locator("#appbar");
    await header.getByRole("button", { name: "Events", exact: true }).hover();
    await expect(page.getByRole("tooltip", { name: /^Events/ })).toBeVisible();
    await page.mouse.move(0, 0);
    await page.keyboard.press("Tab");
    await header.getByRole("button", { name: "Scenario", exact: true }).focus();
    await expect(missionTooltip).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tooltip")).toHaveCount(0);

    // Pointer and keyboard users see each tool's shortcut key.
    await page.locator("#buildNav").hover();
    await expect(
      page.getByRole("tooltip", { name: "Build (B)", exact: true }),
    ).toBeVisible();
    await page.mouse.move(0, 0);
    // The diagnostic exercised pointer input; switch back to real keyboard modality.
    await page.keyboard.press("Tab");
    await page.locator("#programsNav").focus();
    await expect(
      page.getByRole("tooltip", { name: "Programs (P)", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await expect(page.locator(".gameToolPanel")).toHaveCount(0);
    return;
  }

  const session = await page.context().newCDPSession(page);
  const dockBox = (await dock.boundingBox())!;
  const y = dockBox.y + dockBox.height / 2;
  for (const name of ["Events", "Scenario"]) {
    const action = page
      .locator("#appbar")
      .getByRole("button", { name, exact: true });
    const box = (await action.boundingBox())!;
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
    });
    await expect(
      page.getByRole("tooltip", { name, exact: true }),
    ).toBeVisible();
    await session.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await expect(action).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".gameToolPanel")).toHaveCount(0);
  }
  if (page.viewportSize()!.width < 700) {
    // Holding owns the slide preview; a quick swipe still scrolls the compact rail.
    const actions = ["Build", "Agreements", "Programs", "Insights"];
    for (const label of actions) {
      const action = dock.getByRole("button", { name: label, exact: true });
      await expect(action).toContainText(label);
    }
    // Switching to touch also dismisses a tooltip opened by the mouse elsewhere.
    await page.locator(".missionSummaryHeadline:visible").hover();
    await expect(missionTooltip).toBeVisible();
    const build = (await page.locator("#buildNav").boundingBox())!;
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: build.x + build.width / 2, y }],
    });
    await expect(missionTooltip).toHaveCount(0);
    await page.waitForTimeout(600);
    await expect(
      page.getByRole("tooltip", { name: "Build", exact: true }),
    ).toBeVisible();
    for (const label of actions.slice(1)) {
      const action = dock.getByRole("button", { name: label, exact: true });
      const box = (await action.boundingBox())!;
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: box.x + box.width / 2, y }],
      });
      await expect(
        page.getByRole("tooltip", { name: label, exact: true }),
      ).toBeVisible();
      await expect(action).toContainText(label);
      await expect(page.locator(".gameToolPanel")).toHaveCount(0);
    }
    await session.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await expect(page.locator(".gameToolPanel")).toHaveCount(0);
    await dock.getByRole("button", { name: "Build", exact: true }).tap();
    await expect(
      page.getByRole("region", { name: "Build", exact: true }),
    ).toBeVisible();
    await session.detach();
    return;
  }
  // Start on the bar's padding, then move across every icon while holding the same finger.
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: dockBox.x + 2, y }],
  });
  await page.waitForTimeout(600);
  for (const [id, label] of [
    ["buildNav", "Build"],
    ["programsNav", "Programs"],
    ["insightsNav", "Insights"],
    ["agreementsNav", "Agreements"],
  ]) {
    const box = (await page.locator(`#${id}`).boundingBox())!;
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: box.x + box.width / 2, y }],
    });
    await expect(
      page.getByRole("tooltip", { name: label, exact: true }),
    ).toBeVisible();
    await expect(page.locator(".gameToolPanel")).toHaveCount(0);
  }
  await reviewScreenshot(page, {
    path: testInfo.outputPath("workspace-touch-labels.png"),
    animations: "disabled",
  });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await expect(page.locator(".gameToolPanel")).toHaveCount(0);
  // Starting on an icon also works when native capture transfers from the button to the bar.
  const programs = (await page.locator("#programsNav").boundingBox())!;
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: programs.x + programs.width / 2, y }],
  });
  await expect(
    page.getByRole("tooltip", { name: "Programs", exact: true }),
  ).toBeVisible();
  await session.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: dockBox.x - 20, y }],
  });
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  const build = (await page.locator("#buildNav").boundingBox())!;
  await session.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: build.x + build.width / 2, y }],
  });
  await expect(
    page.getByRole("tooltip", { name: "Build", exact: true }),
  ).toBeVisible();
  await session.send("Input.dispatchTouchEvent", {
    type: "touchCancel",
    touchPoints: [],
  });
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await expect(page.locator(".gameToolPanel")).toHaveCount(0);
  await page.touchscreen.tap(build.x + build.width / 2, y);
  await expect(
    page.getByRole("region", { name: "Build", exact: true }),
  ).toBeVisible();
  await session.detach();
});

test("comparison controls keep keyboard focus when the Build layout changes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await startGame(page, "light");
  await openBuild(page);
  await page.getByRole("button", { name: "Compare Coal", exact: true }).click();
  const clear = page.getByRole("button", { name: "Clear", exact: true });
  await clear.focus();
  await clear.press("Tab");
  const remove = page.getByRole("button", {
    name: "Remove Coal from comparison",
  });
  await expect(remove).toBeFocused();
  for (const width of [390, 1280, 360, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    if (width < 700)
      await expect(page.locator(".gameWorkspace")).not.toHaveAttribute(
        "data-map-windows",
        "true",
      );
    else
      await expect(page.locator(".gameWorkspace")).toHaveAttribute(
        "data-map-windows",
        "true",
      );
    await expect(remove).toBeFocused();
    await expect(
      page.getByRole("region", { name: "Generator comparison" }),
    ).toContainText("Comparing 1/3");
  }
  await clear.focus();
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(clear).toBeFocused();
  await clear.press("Enter");
  await expect(
    page.getByRole("region", { name: "Generator comparison" }),
  ).toHaveCount(0);
});

test("quick touch swipes scroll the enlarged dock without opening a tool", async ({
  page,
}, info) => {
  test.skip(!info.project.use.hasTouch);
  await page.setViewportSize({
    width: page.viewportSize()!.width,
    height: 1080,
  });
  // Edge padding keeps more than 50px of swipe room with the five-button dock.
  await startGame(page, "light", 100, 2, true, 4);
  // Park the mouse outside the dock so a
  // button scrolling under the stationary cursor cannot produce a hover label.
  await page.mouse.move(0, 0);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  const dock = page.locator("#navfooter");
  const box = (await dock.boundingBox())!;
  // Maximum interface scale gives the compact dock a horizontal scroll range.
  expect(
    await dock.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeGreaterThan(50);
  const session = await page.context().newCDPSession(page);
  const y = box.y + box.height / 2;
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: box.x + box.width - 24, y }],
  });
  for (let step = 1; step <= 5; step++) {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        { x: box.x + box.width - 24 - (step * (box.width - 48)) / 5, y },
      ],
    });
  }
  await session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await expect
    .poll(() => dock.evaluate((element) => element.scrollLeft))
    .toBeGreaterThan(20);
  await expect(page.locator(".gameToolPanel")).toHaveCount(0);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await session.detach();
});

test("Programs keeps points visible through monthly forecast refreshes", async ({
  page,
}, testInfo) => {
  await startGame(page, testInfo.project.use.hasTouch ? "light" : "dark", 107);
  await page.locator("#programsNav").click();
  const pricing = page.getByRole("region", { name: "Electricity pricing" });
  const points = pricing.locator(".insightsRateScore");
  await expect(points).toHaveText(/[±+−]\d[\d,]* pts/);
  await pricing.getByRole("slider").press("ArrowLeft");
  await expect(points).toHaveText(/\+\d[\d,]* pts/);
  await pricing.evaluate((element) => {
    const months = new Set<string>();
    const sample = () => {
      if (
        element
          .querySelector(".insightsRateScore")
          ?.textContent?.includes("Calculating")
      ) {
        element.setAttribute("data-score-blanked", "true");
      }
      const month = document
        .querySelector(".gameStatus .weak")
        ?.textContent?.match(/^\w+ \d+/)?.[0];
      if (month) months.add(month);
      element.setAttribute("data-observed-months", String(months.size));
    };
    sample();
    const observer = new MutationObserver(sample);
    const options = { subtree: true, childList: true, characterData: true };
    observer.observe(element, options);
    observer.observe(document.querySelector("#appbar")!, options);
  });
  await page.getByRole("button", { name: "fast speed", exact: true }).click();
  await expect
    .poll(
      async () => Number(await pricing.getAttribute("data-observed-months")),
      { timeout: 60_000 },
    )
    .toBeGreaterThanOrEqual(3);
  await page.getByRole("button", { name: "pause", exact: true }).click();
  await expect(pricing).not.toHaveAttribute("data-score-blanked", "true");
  await settleSheets(page);
  await page.mouse.move(0, 0);
  await reviewScreenshot(page, {
    path: testInfo.outputPath("programs-points-estimate.png"),
    animations: "disabled",
  });
  await page.locator("#insightsNav").click();
  await expect(
    page.getByRole("button", { name: "Zoom out", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByLabel("Displayed date range: 2017–23", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Monthly forecast ranges show/)).toHaveCount(0);
  if (testInfo.project.use.hasTouch) {
    await settleSheets(page);
    await page.mouse.move(0, 0);
    await reviewScreenshot(page, {
      path: testInfo.outputPath("insights-scenario-range.png"),
      animations: "disabled",
    });
  }
});

test("pricing keeps changing customer forecasts on one line", async ({
  page,
}, info) => {
  await startGame(page, "dark");
  await page.locator("#programsNav").click();
  const pricing = page.getByRole("region", { name: "Electricity pricing" });
  await expect(pricing).toBeVisible();
  await settleSheets(page);
  const rate = pricing.getByRole("slider");
  for (const key of ["Home", "End", "ArrowLeft", "ArrowLeft", "ArrowLeft"]) {
    await rate.press(key);
    const metric = pricing.locator(".insightsRateMetric").last();
    const value = metric.locator(".insightsRateMetricValue");
    await expect(value).toContainText(/^[+-]?\d.*\(.*%\)$/);
    const geometry = await value.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return {
        lines: range.getClientRects().length,
        overflow: element.scrollWidth - element.clientWidth,
      };
    });
    expect(geometry.lines).toBe(1);
    expect(geometry.overflow).toBeLessThanOrEqual(1);
    expect(
      await pricing
        .locator(".insightsRateMetrics")
        .evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBeLessThanOrEqual(1);
  }
  await settleSheets(page);
  await pricing.getByRole("heading", { name: "Electricity pricing" }).click();
  await page.mouse.move(0, 0);
  await reviewScreenshot(page, {
    path: info.outputPath("pricing-customer-forecast.png"),
    animations: "disabled",
  });
});

test("Programs applies the breakeven tick and keeps manual pricing available @minimum-phone", async ({
  page,
}) => {
  await startGame(page, "light", 107);
  await page.locator("#programsNav").click();
  const pricing = page.getByRole("region", { name: "Electricity pricing" });
  const slider = pricing.getByRole("slider");
  const follow = pricing.getByRole("switch", { name: "Follow inflation" });
  const action = pricing.getByRole("button", { name: /Set to breakeven/ });
  await expect(action).toBeVisible();
  const benchmark = pricing.getByRole("button", { name: /target/i });
  const targetTick = benchmark.locator(".programsRateTick");
  const original = await slider.inputValue();
  const rail = pricing.locator(".MuiSlider-rail");
  const tick = action.locator(".programsRateTick");
  await expect(benchmark).toBeVisible();
  const track = (await rail.boundingBox())!;
  const above = (await tick.boundingBox())!;
  const below = (await targetTick.boundingBox())!;
  expect(above.y + above.height).toBeLessThan(track.y);
  expect(below.y).toBeGreaterThan(track.y + track.height);

  // Drag across the benchmark while the value bubble is open.
  const center = track.x + track.width / 2;
  const y = track.y + track.height / 2;
  await page.mouse.move(center, y);
  await page.mouse.down();
  await page.mouse.move(center + 20, y);
  await expect(benchmark).toBeVisible();
  await expect(tick).toBeVisible();
  await expect(action).toBeVisible();
  await page.mouse.up();
  await expect(action).toBeVisible();
  const label = await action.innerText();
  await tick.click();
  await expect(
    pricing.getByRole("button", { name: "At breakeven" }),
  ).toBeVisible();
  await expect(pricing.locator(".insightsRateMetricValue").first()).toHaveText(
    label.replace("Breakeven ", "") + "/kWh",
  );
  await expect(follow).toBeChecked();
  await slider.press("Home");
  await expect(slider).toHaveValue("0");
  await action.click();
  await expect(slider).not.toHaveValue("0");
  await targetTick.click();
  await expect(slider).toHaveValue(original);
  await expect(benchmark).toBeDisabled();
  await slider.press("Home");
  await benchmark.click();
  await expect(slider).toHaveValue(original);
  await expect(follow).toBeChecked();
});

test("Programs owns pricing and Build keeps purchase dialogs above its sheet", async ({
  page,
}, testInfo) => {
  await startGame(page, "dark");
  await page.locator("#programsNav").click();
  const programs = page.getByRole("region", { name: "Programs", exact: true });
  await expect(programs).toBeVisible();
  const rate = page.locator("#rateSlider input");
  const original = Number(await rate.inputValue());
  await rate.focus();
  await rate.press("ArrowRight");
  const changed = Number(await rate.inputValue());
  expect(changed).toBeGreaterThan(original);
  await settleSheets(page);
  await reviewScreenshot(page, {
    path: testInfo.outputPath("workspace-programs-overview.png"),
    animations: "disabled",
  });
  await programs.getByRole("button", { name: /^Efficiency rebates ·/ }).click();
  await expect(
    programs.getByRole("heading", { name: "Efficiency rebates", exact: true }),
  ).toBeVisible();
  await expect(
    programs.getByRole("button", { name: "Start next month", exact: true }),
  ).toBeEnabled({ timeout: 60_000 });
  await reviewScreenshot(page, {
    path: testInfo.outputPath("workspace-programs-detail.png"),
    animations: "disabled",
  });
  await programs.locator(".customerProgramsBody").evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(
    programs.getByRole("img", { name: /^Estimated demand:/ }),
  ).toBeInViewport();
  await reviewScreenshot(page, {
    path: testInfo.outputPath("workspace-programs-detail-impact.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await expect(rate).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(programs).toHaveCount(0);
  await page.locator("#programsNav").click();
  await expect(rate).toHaveValue(String(changed));

  await page.locator(".button-buildFacility").click();
  const build = page.getByRole("region", { name: "Build", exact: true });
  await expect(build).toBeVisible();
  if (await page.locator(".gameWorkspace").getAttribute("data-map-windows")) {
    await expect(programs).toBeVisible();
  } else {
    await expect(programs).toBeHidden();
  }
  const storageTab = page.getByRole("tab", { name: "Storage", exact: true });
  await storageTab.click();
  await expect(storageTab).toBeFocused();
  await build
    .getByRole("button", { name: /Select site for/ })
    .first()
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(build).toHaveCount(0);
  await expect(programs).toBeVisible();
  await openBuild(page);
  await page.getByRole("button", { name: "Close Build", exact: true }).click();
  await expect(build).toHaveCount(0);
  await expect(page.locator("#mapPane")).toBeVisible();
});

test("desktop map windows restore after narrowing around the active tool", async ({
  page,
}, testInfo) => {
  test.skip(
    !!testInfo.project.use.hasTouch,
    "Desktop windows use a fine pointer",
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await startGame(page, "light");
  const map = page.locator(".gameMapStage");
  await map.evaluate((element) =>
    element.setAttribute("data-test-mounted", "kept"),
  );
  await openFleet(page);
  await page.getByRole("button", { name: "Pin Fleet" }).click();
  await page.locator("#programsNav").click();
  const programs = page.getByRole("region", { name: "Programs", exact: true });
  const rate = programs.locator("#rateSlider input");
  await rate.focus();
  const value = await rate.inputValue();
  await expect(page.locator(".gameToolPanel:visible")).toHaveCount(2);
  await expectWindowsToClearDock(page);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".gameToolPanel:visible")).toHaveCount(1);
  await expect(rate).toBeFocused();
  await expect(rate).toHaveValue(value);
  await expect(map).toHaveAttribute("data-test-mounted", "kept");

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator(".gameToolPanel:visible")).toHaveCount(2);
  await expect(rate).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(programs).toHaveCount(0);
  await expect(page.locator("#facilitiesPane")).toBeVisible();
  await expect(map).toHaveAttribute("data-test-mounted", "kept");
});

test("restoring desktop dock tools keeps the map tile selected", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await startGame(page, "light");
  await openFleet(page);
  const map = page.locator(".gameWorkspace");
  const tile = map
    .locator('[data-map-facility="Coal"][data-owned="true"]')
    .first();
  await tile.press("Enter");
  const inspector = page.getByRole("dialog", { name: "Coal", exact: true });
  await expect(inspector).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(map).not.toHaveAttribute("data-map-windows", "true");
  await expect(inspector).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(map).toHaveAttribute("data-map-windows", "true");
  await expect(inspector).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Fleet", exact: true }),
  ).toHaveAttribute("data-map-window-front", "false");
});

for (const theme of ["dark"] as const) {
  test(`header and desktop speed changes preserve focus in ${theme}`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium");
    await page.setViewportSize({ width: 1119, height: 800 });
    await startGame(page, theme, 111);
    await page.locator("#programsNav").click();
    const rate = page.locator("#rateSlider input");
    await rate.focus();
    await rate.press("ArrowRight");
    const value = await rate.inputValue();
    const appbar = page.locator("#appbar");
    const ultra = page.getByRole("button", {
      name: "ultra speed",
      exact: true,
    });
    for (const width of [899, 900, 1119, 1120, 1440, 899]) {
      await page.setViewportSize({ width, height: 800 });
      const desktop = width >= 900;
      const profit = appbar.getByLabel(/^Next month profit forecast /);
      await expect(profit).toBeVisible();
      await expect(profit).toHaveText(monthlyProfitText);
      expect(await profit.evaluate((el) => el.getClientRects().length)).toBe(1);
      const [cashBox, profitBox, dateBox] = await Promise.all([
        appbar.locator(".gameStatusValue").first().boundingBox(),
        profit.boundingBox(),
        appbar.locator(".gameStatusValue.weak").boundingBox(),
      ]);
      expect(profitBox!.x).toBeGreaterThan(cashBox!.x + cashBox!.width);
      expect(dateBox!.x).toBeGreaterThan(profitBox!.x + profitBox!.width);
      if (width >= 1120) {
        await expect(appbar).toHaveClass(/appbarSingleRow/);
      } else {
        await expect(appbar).not.toHaveClass(/appbarSingleRow/);
      }
      if (desktop) {
        await expect(ultra).toBeInViewport();
        await expectWindowsToClearDock(page);
      } else {
        await expect(ultra).toHaveCount(0);
      }
      await expect(rate).toBeFocused();
      await expect(rate).toHaveValue(value);
      await expect(page.locator("#navfooter")).toBeInViewport();
      expect(
        await appbar.evaluate(
          (element) => element.scrollWidth - element.clientWidth,
        ),
      ).toBeLessThanOrEqual(1);
    }
    await page.locator("#programsNav").click();
    if (process.env.REVIEW_SCREENSHOT_DIR) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.mouse.move(0, 0);
      await page.screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `monthly-profit-${theme}.png`,
        ),
      });
      await appbar.locator(".gameStatus").screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `monthly-profit-detail-${theme}.png`,
        ),
      });
    }
    for (const width of [700, 699, 390, 360]) {
      await page.setViewportSize({ width, height: 800 });
      const profit = appbar.getByLabel(/^Next month profit forecast /);
      await expect(profit).toBeVisible();
      expect(
        await appbar.evaluate(
          (element) => element.scrollWidth - element.clientWidth,
        ),
      ).toBeLessThanOrEqual(1);
    }
  });
}

for (const theme of ["light"] as const) {
  test(`enlarged phone status and edge-padded diagnosis remain readable in ${theme} @minimum-phone`, async ({
    page,
  }, info) => {
    test.skip(!info.project.use.hasTouch, "Phone status reflow");
    await startGame(page, theme, 111);
    for (const scale of ["1.25", "1.5", "2"]) {
      await page.getByRole("button", { name: "menu", exact: true }).click();
      await page
        .getByRole("dialog", { name: "Game menu" })
        .getByRole("button", { name: "Settings", exact: true })
        .click();
      await page
        .getByRole("combobox", { name: "Interface scale", exact: true })
        .selectOption(scale);
      const advanced = page.getByRole("button", {
        name: "Advanced display",
        exact: true,
      });
      if ((await advanced.getAttribute("aria-expanded")) !== "true")
        await advanced.click();
      await page.getByRole("button", { name: "4%", exact: true }).click();
      await page.getByRole("button", { name: "Back", exact: true }).click();
      const appbar = page.locator("#appbar");
      await expect(appbar).toBeVisible();
      const geometry = await appbar
        .locator(".gameStatus")
        .evaluate((status) => {
          const box = status.getBoundingClientRect();
          return {
            overflow: status.scrollWidth - status.clientWidth,
            clipped: Array.from(
              status.querySelectorAll(".gameStatusValue, .gameMonthlyProfit"),
            ).map((value) => {
              const rect = value.getBoundingClientRect();
              return Math.max(
                box.left - rect.left,
                rect.right - box.right,
                box.top - rect.top,
                rect.bottom - box.bottom,
              );
            }),
          };
        });
      expect(geometry.overflow, `status width at ${scale}`).toBeLessThanOrEqual(
        1,
      );
      expect(
        Math.max(...geometry.clipped),
        `cash, profit and date at ${scale}`,
      ).toBeLessThanOrEqual(1);
      expect(
        await appbar.evaluate(
          (element) => element.scrollWidth - element.clientWidth,
        ),
      ).toBeLessThanOrEqual(1);
      await expect(page.locator("#navfooter")).toBeInViewport();
      await expect(
        page.getByRole("button", { name: "menu", exact: true }),
      ).toBeInViewport();
      const status = appbar.getByRole("button", {
        name: /^Current grid status:/,
      });
      await status.tap();
      const reserve = page.getByRole("region", {
        name: "Lowest reserve evidence",
        exact: true,
      });
      await expect(reserve).toBeVisible();
      await expect(reserve).toBeFocused();
      const close = page.getByRole("button", {
        name: "Close Insights",
        exact: true,
      });
      await expect(close).toBeInViewport({ ratio: 1 });
      await close.click();
      await expect(reserve).toHaveCount(0);
    }
  });

  test(`phone profit stacks beneath cash and opens finances in ${theme} @minimum-phone`, async ({
    page,
  }, info) => {
    test.skip(!info.project.use.hasTouch || page.viewportSize()!.width >= 700);
    await startGame(page, theme, 111);
    const appbar = page.locator("#appbar");
    const cash = appbar.locator(".gameStatusValue").first();
    const profit = appbar.getByLabel(/^Next month profit forecast /);
    await expect(profit).toBeVisible();
    await expect(profit).toHaveText(monthlyProfitText);
    const [cashBox, profitBox, dateBox, speedsBox] = await Promise.all([
      cash.boundingBox(),
      profit.boundingBox(),
      appbar.locator(".gameStatusValue.weak").boundingBox(),
      appbar.locator("#speedChangeButtons").boundingBox(),
    ]);
    expect(profitBox!.y).toBeGreaterThanOrEqual(cashBox!.y + cashBox!.height);
    expect(Math.abs(profitBox!.x - cashBox!.x)).toBeLessThanOrEqual(1);
    expect(dateBox!.x + dateBox!.width).toBeLessThanOrEqual(speedsBox!.x);
    expect(profitBox!.x + profitBox!.width).toBeLessThanOrEqual(speedsBox!.x);
    expect(
      await appbar.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page.mouse.move(0, 0);
    await reviewScreenshot(page, {
      path: info.outputPath(`phone-profit-${theme}.png`),
      animations: "disabled",
    });
    await profit.click();
    await expect(
      page.getByRole("region", { name: "Insights", exact: true }),
    ).toBeVisible();
    await expect(
      page.locator('.insights [data-layer="financeDetails"]'),
    ).toBeInViewport();
    await expect(
      page.getByRole("region", { name: "Finance details evidence" }),
    ).toBeFocused();
  });

  test(`desktop profit opens the finance details while the clock runs in ${theme}`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "desktop-chromium");
    await startGame(page, theme, 111);
    const insights = page.getByRole("region", {
      name: "Insights",
      exact: true,
    });
    const details = insights.getByRole("region", {
      name: "Finance details evidence",
    });
    // Leave the planning forecast mounted so the running-clock shortcut tests
    // revealing and focusing finance even on slow forecast workers.
    await openPane(
      insights,
      page.getByRole("button", { name: "Insights", exact: true }),
    );
    await expect(insights.locator("#insightsPreset")).toBeVisible();
    await expect(details).toHaveCount(0);

    const clock = page.locator("#appbar [data-game-minute]");
    const before = Number(await clock.getAttribute("data-game-minute"));
    const fast = page.getByRole("button", { name: "fast speed", exact: true });
    await fast.click();
    await expect(fast).toHaveAttribute("aria-pressed", "true");
    await page
      .locator("#appbar")
      .getByLabel(/^Next month profit forecast /)
      .click();
    await expect(details).toBeFocused();
    await expect(details).toBeInViewport();
    await expect(fast).toHaveAttribute("aria-pressed", "true");
    await expect
      .poll(async () => Number(await clock.getAttribute("data-game-minute")))
      .toBeGreaterThan(before);
  });
}

for (const theme of ["dark"] as const) {
  test(`desktop profit and warning controls fit with a large negative balance in ${theme}`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "desktop-chromium");
    await page.setViewportSize({ width: 1300, height: 800 });
    await startGame(page, theme, 111);
    await editSavedGame(page, (save) => {
      save.game.lowCashWarningMonth = save.game.date.monthsElapsed;
      for (const tick of save.game.timeline) {
        tick.cash = -999999999999;
        tick.revenue = 0;
        tick.expensesFuel = 99999999;
        tick.supplyW = tick.demandW * 0.9;
      }
    });
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const appbar = page.locator("#appbar");
    for (const width of [1300, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(
        appbar.getByLabel(/^Next month profit forecast /),
      ).toBeVisible();
      await expect(
        appbar.getByRole("button", { name: "ultra speed", exact: true }),
      ).toBeInViewport();
      expect(
        await appbar.evaluate(
          (element) => element.scrollWidth - element.clientWidth,
        ),
      ).toBeLessThanOrEqual(1);
      if (process.env.REVIEW_SCREENSHOT_DIR && width === 1300) {
        await page.mouse.move(0, 0);
        await page.screenshot({
          path: path.join(
            process.env.REVIEW_SCREENSHOT_DIR,
            `monthly-profit-warning-${theme}.png`,
          ),
          animations: "disabled",
        });
      }
    }
  });
}

test("short desktop windows keep their heading, scroll body, and floating dock reachable", async ({
  page,
}, testInfo) => {
  test.skip(!!testInfo.project.use.hasTouch, "A short desktop viewport");
  await page.setViewportSize({ width: 1300, height: 480 });
  await startGame(page, "dark");
  await page.locator("#insightsNav").click();
  const insights = page.getByRole("region", { name: "Insights", exact: true });
  await expect(insights.locator("#chartForecastSupplyDemand")).toBeVisible({
    timeout: 60_000,
  });
  await settleSheets(page);
  const [panel, stage] = await Promise.all([
    insights.boundingBox(),
    page.locator(".gameStage").boundingBox(),
  ]);
  expect(panel!.y).toBeGreaterThanOrEqual(stage!.y);
  expect(panel!.y + panel!.height).toBeLessThanOrEqual(
    stage!.y + stage!.height,
  );
  await expectWindowsToClearDock(page);
  await expect(
    page.getByRole("button", { name: "Close Insights", exact: true }),
  ).toBeInViewport();
  await insights
    .locator(".scrollable")
    .first()
    .evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
  expect(
    await insights
      .locator(".scrollable")
      .first()
      .evaluate((element) => element.scrollTop),
  ).toBeGreaterThan(0);
  await expect(page.locator("#eventsNav")).toBeInViewport();
  await reviewScreenshot(page, {
    path: testInfo.outputPath("workspace-short-desktop.png"),
    animations: "disabled",
  });
});

for (const width of [360]) {
  test(`compact ${width}px tools and final actions stay above the dock`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 640 });
    await startGame(page, "dark");
    await expect(page.locator(".gameWorkspace")).not.toHaveAttribute(
      "data-map-windows",
      "true",
    );
    await expectWorkspaceDock(page);
    const fleet = await openFleet(page);
    await fleet
      .getByRole("button", { name: "Inspect Coal", exact: true })
      .click();
    await fleet.locator(".facilitiesBody").evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    const [lastRow, dock] = await Promise.all([
      fleet.locator(".facilityRow").last().boundingBox(),
      page.locator("#navfooter").boundingBox(),
    ]);
    expect(lastRow!.y + lastRow!.height).toBeLessThanOrEqual(dock!.y + 1);

    await page.locator("#programsNav").click();
    const programs = page.getByRole("region", {
      name: "Programs",
      exact: true,
    });
    await programs
      .getByRole("button", { name: /^Efficiency rebates ·/ })
      .click();
    const commit = programs.getByRole("button", {
      name: "Start next month",
      exact: true,
    });
    await expect(commit).toBeEnabled({ timeout: 60_000 });
    await settleSheets(page);
    const [panel, stage, commitBox, dockBox] = await Promise.all([
      programs.boundingBox(),
      page.locator(".gameStage").boundingBox(),
      commit.boundingBox(),
      page.locator("#navfooter").boundingBox(),
    ]);
    expect(panel!.y + panel!.height).toBeLessThanOrEqual(
      stage!.y + stage!.height + 1,
    );
    expect(commitBox!.y + commitBox!.height).toBeLessThanOrEqual(
      dockBox!.y + 1,
    );
    // The sheet already stops above the dock, so its footer must not reserve dock room again.
    expect(
      panel!.y + panel!.height - (commitBox!.y + commitBox!.height),
    ).toBeLessThanOrEqual(24);
    expect(
      await commit.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const top = document.elementFromPoint(
          box.x + box.width / 2,
          box.y + box.height / 2,
        );
        return top === element || element.contains(top);
      }),
    ).toBe(true);
    await programs.locator(".customerProgramsBody").evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect(
      programs.getByRole("img", { name: /^Estimated demand:/ }),
    ).toBeInViewport();
    expect(
      await page
        .locator(".gameWorkspace")
        .evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBeLessThanOrEqual(1);
    await expect(page.locator("#eventsNav")).toBeInViewport();
    await reviewScreenshot(page, {
      path: testInfo.outputPath(`workspace-floating-dock-${width}.png`),
      animations: "disabled",
    });
  });
}

test("maximum scale keeps the Insights and Programs sheets usable @minimum-phone", async ({
  page,
}) => {
  await startGame(page, theme, 108, 2);
  await page.locator("#insightsNav").click();
  const timeline = page.locator(".insightsViewportToolbar");
  await expect(timeline).toBeVisible();
  await settleSheets(page);
  const fits = (selector: string) =>
    page
      .locator(selector)
      .evaluate((element) => element.scrollWidth <= element.clientWidth + 1);
  for (const selector of [
    ".insightsHeader",
    ".insightsPresetName",
    ".insightsViewportToolbar",
  ]) {
    expect.soft(await fits(selector), selector).toBe(true);
  }
  const chip = page.locator(".insightEventChip").first();
  await chip.scrollIntoViewIfNeeded();
  await expect.soft(chip).toBeInViewport({ ratio: 0.95 });
  await page.locator("#programsNav").click();
  await expect(page.locator(".programsRateFollow")).toBeVisible();
  await settleSheets(page);
  expect.soft(await fits(".customerProgramsBody")).toBe(true);
  await expect
    .soft(page.locator(".programsPricingHeader"))
    .toBeInViewport({ ratio: 0.95 });
});

test("players can reveal grid status from Insights with large text @minimum-phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await startGame(page, theme, 108, 2);
  await page.locator("#insightsNav").click();
  await expect(page.locator(".insightsViewportToolbar")).toBeVisible();
  const toggle = page.getByRole("button", {
    name: "Grid and events",
    exact: true,
  });
  await expect(toggle).toBeInViewport({ ratio: 1 });
  // Guided targets and controller pane cycling require rendered, focusable
  // destinations even before the player opens the status controls.
  for (const id of ["#eventsNav", "#scenarioNav"]) {
    const target = page.locator(id);
    expect.soft(await target.isVisible(), id).toBe(true);
  }
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".gridStatusButton")).toBeInViewport({
    ratio: 0.95,
  });
  await expect(page.locator("#scenarioNav")).toBeInViewport({ ratio: 0.95 });
  await page.locator("#eventsNav").click();
  await expect(page.locator("#eventsPane")).toBeInViewport();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
});
