import { expect, test } from "./fixtures";
import {
  openAvailableInterties,
  openPane,
  openFleet,
  returnToTerritoryMap,
} from "./layout";
import { stageConstruction, editSavedGame } from "./save-fixture";
import { reviewScreenshot } from "./review-screenshot";
import { buildTutorialProject } from "./tutorial-fixture";
import type { GameType } from "../src/Types";
import { regionalMapViews } from "../src/helpers/RegionalMap";

/** The regional board places the opening fleet, so its plants carry no stored tile until built. */
const plantTile = (game: GameType, facility: { id: number; tileId?: string }) =>
  facility.tileId ??
  regionalMapViews(game).find(
    ({ operatingFacility }) => operatingFacility?.id === facility.id,
  )!.tile.id;

for (const theme of ["light"] as const) {
  test(`facility motion preserves facts and layout in ${theme}`, async ({
    page,
  }, info) => {
    test.setTimeout(90_000);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript((theme) => {
      localStorage.setItem("theme", theme);
      localStorage.setItem("audioEnabled", "false");
      // The board places Burlington's plants from the run's seed. Pin it so every run starts
      // from the same board and the same project sites.
      Math.random = () => 0.25;
      // Observe real CSS starts: a brief effect can finish before a locator polls it.
      const watchToasts = () => {
        if (
          document
            .querySelector(
              ".snackbarContent:not(.constructionPause) .notificationLink",
            )
            ?.textContent?.includes(" complete")
        )
          document.documentElement.dataset.duplicateCompletionToast = "true";
      };
      new MutationObserver(watchToasts).observe(document, {
        childList: true,
        subtree: true,
        characterData: true,
      });
      document.addEventListener("animationstart", (event) => {
        const name = (event as AnimationEvent).animationName;
        document.documentElement.dataset.motionSeen = `${document.documentElement.dataset.motionSeen || ""} ${name}`;
      });
    }, theme);
    await page.goto("/?scenario=116");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    const pane = page.locator(".facilities:visible");
    await openFleet(page);
    await buildTutorialProject(page, "Solar", {
      openMap: await returnToTerritoryMap(page),
    });
    await openFleet(page);
    await expect(page.locator("html")).toHaveAttribute(
      "data-motion-seen",
      /facilityArrival/,
    );
    // The new row is highlighted but left collapsed
    await expect(pane.locator(".facilityRow.selected")).toHaveCount(0);

    // Resume a real saved run just before commissioning; loading must not celebrate it.
    const commissioned = await editSavedGame(page, (save) => {
      const plant = save.game.facilities.reduce((latest, candidate) =>
        candidate.id > latest.id ? candidate : latest,
      );
      plant.yearsToBuildLeft = 0.00005;
      plant.paused = true;
      const other = save.game.facilities.find(
        (candidate) => candidate !== plant,
      )!;
      stageConstruction(other, plant.yearsToBuildLeft);
      return {
        id: plant.id,
        tile: plantTile(save.game, plant),
        other: { name: other.name, tile: plantTile(save.game, other) },
      };
    });
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await openFleet(page);
    const completion = page.getByRole("region", {
      name: "Construction complete",
    });
    await expect(completion).toHaveCount(0);
    await expect(pane.locator(".facilityReadyLabel")).toHaveCount(0);
    await expect(page.locator("html")).not.toHaveAttribute(
      "data-motion-seen",
      /facilityArrival/,
    );
    const row = pane.locator(`[data-rfd-draggable-id="f${commissioned.id}"]`);
    await row.locator(".facilityDisclosure").click();
    await row
      .locator(".facilityRowHeader")
      .evaluate((element) => element.scrollIntoView({ block: "start" }));
    await page.evaluate(() => document.fonts.ready);
    await page
      .getByRole("button", { name: "normal speed", exact: true })
      .click();
    await expect(row.locator(".facilityReadyLabel")).toHaveText("Ready");
    await expect(completion).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute(
      "data-motion-seen",
      /ribbonScissors/,
    );
    const closeFleet = page.getByRole("button", {
      name: "Close Fleet",
      exact: true,
    });
    await closeFleet.click({ trial: true });
    if (info.project.use.hasTouch) {
      const popup = (await completion.boundingBox())!;
      const titleControl = (await closeFleet.boundingBox())!;
      expect(popup.y).toBeGreaterThanOrEqual(
        titleControl.y + titleControl.height,
      );
    }
    await expect(page.locator("html")).not.toHaveAttribute(
      "data-duplicate-completion-toast",
      "true",
    );
    const list = page.getByRole("menu", { name: "Completed projects" });
    const showProjects = () =>
      completion.getByRole("button", { name: "Show projects" }).click();
    await expect(
      page.getByRole("button", { name: "pause", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await reviewScreenshot(completion, {
      path: info.outputPath("completion-pause.png"),
    });
    await completion
      .getByRole("button", { name: "Show projects" })
      .press("Enter");
    await expect(
      list.getByRole("menuitem", { name: /Show .* on map/ }),
    ).toHaveCount(2);
    await list
      .getByRole("menuitem", { name: "Show Solar on map" })
      .press("Enter");
    const map = page.locator(".territoryMapViewport:visible");
    const pulse = map.locator(`[data-completion-tile="${commissioned.tile}"]`);
    await expect(pulse).toHaveCount(1);
    await expect(pulse).toHaveCSS("animation-iteration-count", "1");
    const centered = await map
      .locator(`[data-map-target="${commissioned.tile}"]`)
      .evaluate((element) => {
        const tile = element.getBoundingClientRect();
        const viewport = element
          .closest(".territoryMapViewport")!
          .getBoundingClientRect();
        return Math.hypot(
          tile.x + tile.width / 2 - viewport.x - viewport.width / 2,
          tile.y + tile.height / 2 - viewport.y - viewport.height / 2,
        );
      });
    expect(centered).toBeLessThan(2);
    await expect(page.locator(".tileWorkspaceInspector:visible")).toHaveCount(
      0,
    );
    await expect(page.locator(".eventLog:visible")).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "Construction complete" }),
    ).toHaveCount(1);
    await expect(list).toHaveCount(0);
    await expect(map).toBeFocused();
    await expect(
      page.getByRole("button", { name: "pause", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await reviewScreenshot(page, {
      path: info.outputPath("completion-inspection.png"),
    });
    await expect(pulse).toHaveCount(0);
    const motion = await page.locator("html").getAttribute("data-motion-seen");
    expect(motion?.match(/ribbonScissors/g)).toHaveLength(1);
    expect(motion?.match(/ribbonSnip/g)).toHaveLength(2);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(completion.locator(".commissioningRibbon")).toBeHidden();
    await showProjects();
    await list.getByRole("menuitem", { name: "Show Solar on map" }).click();
    await expect(pulse).toHaveAttribute("data-motion", "false");
    await expect(pulse).toHaveCSS("animation-name", "none");
    await expect(pulse).toHaveCount(0);
    await showProjects();
    await list
      .getByRole("menuitem", {
        name: `Show ${commissioned.other.name} on map`,
        exact: true,
      })
      .click();
    const otherFlash = map.locator(
      `[data-completion-tile="${commissioned.other.tile}"]`,
    );
    await expect(otherFlash).toHaveCount(1);
    await expect(pulse).toHaveCount(0);
    await completion
      .getByRole("button", { name: "Resume", exact: true })
      .press("Enter");
    await expect(completion).toHaveCount(0);
    const normal = page.getByRole("button", {
      name: "normal speed",
      exact: true,
    });
    await expect(normal).toHaveAttribute("aria-pressed", "true");
    await expect(normal).toBeFocused();
    await page.screenshot({
      path: info.outputPath(`commissioned-${theme}.png`),
    });
    await page.getByRole("button", { name: "pause", exact: true }).click();
    await openFleet(page);
    await expect(row.locator(".facilityStatus")).toContainText("paused");
    expect(
      await row.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await expect(row.locator(".facilityReadyLabel")).toHaveCount(0);
    await page.emulateMedia({ reducedMotion: "reduce" });
    if (await row.locator(".facilityDetails").isVisible())
      await row.locator(".facilityDisclosure").click();
    await row.locator(".facilityDisclosure").click();
    await expect(row.locator(".facilityDetails")).toHaveCSS(
      "animation-name",
      "none",
    );
  });
}

test("exchange direction stays readable on narrow screens and with reduced motion", async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    localStorage.setItem("theme", "dark");
    localStorage.setItem("audioEnabled", "false");
    localStorage.setItem("insightsLayers", JSON.stringify(["powerExchange"]));
  });
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await openFleet(page);
  await openAvailableInterties(page);
  await page
    .getByRole("button", {
      name: "Review purchase of Pacific Northwest intertie",
    })
    .first()
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Pay cash" })
    .click();
  await editSavedGame(page, (save) => {
    save.game.transmission!.lines[0].yearsToBuildLeft = 0;
    // Guarantee a local shortfall: a gas plant can cover demand even with coal paused.
    // This test exercises import presentation, not the scenario's generation balance.
    for (const plant of save.game.facilities) {
      plant.paused = true;
      plant.currentW = 0;
    }
  });
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const insights = page.locator(".insights:visible");
  await openPane(
    insights,
    page.getByRole("button", { name: "Insights", exact: true }),
  );
  const exchange = page.locator(".powerExchangeSummary");
  await exchange.scrollIntoViewIfNeeded();
  // Loading restores the saved timeline. Let dispatch refresh the edited fleet and line.
  await expect(page.getByRole("group", { name: "game speed" })).toHaveCount(1);
  await page.getByRole("button", { name: "normal speed", exact: true }).click();
  await expect(
    exchange.getByRole("heading", { name: "Importing" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "pause", exact: true }).click();
  await expect(
    exchange.getByRole("heading", { name: "Importing" }),
  ).toBeVisible();
  await expect(exchange.locator(".powerExchangeArrow")).not.toHaveAttribute(
    "data-moving",
  );
  // Phone navigation briefly keeps both cards mounted during the existing slide.
  await expect(page.getByRole("group", { name: "game speed" })).toHaveCount(1);
  await page.getByRole("button", { name: "normal speed", exact: true }).click();
  await expect(
    exchange.getByRole("heading", { name: "Importing" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "pause", exact: true }).click();
  await expect(exchange.locator(".powerExchangeArrow")).not.toHaveAttribute(
    "data-moving",
  );
  expect(
    await exchange.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  // The reading is one part of the layer: imports are also plotted over time, and expand like
  // any other chart
  const track = insights.locator('[data-layer="powerExchange"]');
  await expect(
    track.locator("#chartForecastPowerExchange .uplot"),
  ).toBeVisible();
  await track.getByRole("button", { name: "Expand Agreements chart" }).click();
  const expanded = page.getByRole("dialog", {
    name: "Agreements",
    exact: true,
  });
  await expect(expanded.locator(".uplot")).toBeVisible();
  await expect(
    expanded.getByRole("button", { name: /^What is / }),
  ).toBeVisible();
  await expanded
    .getByRole("button", { name: "Close Agreements chart" })
    .click();
  await expect(expanded).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("exchange-dark.png") });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(exchange.locator(".powerExchangeArrow svg")).toHaveCSS(
    "animation-name",
    "none",
  );
});

test.describe("map tools", () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(() => {
      localStorage.setItem("audioEnabled", "false");
      Math.random = () => 0.25;
    });
    await page.goto("/?scenario=108");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
  });

  test("tool entry moves only the opening panel", async ({ page }, info) => {
    const phone = !!info.project.use.hasTouch;
    const trigger = page.locator("#agreementsNav");
    await trigger.waitFor();
    // Sample the actual entry before a slow frame can finish the animation.
    const samples = await trigger.evaluate(async (button) => {
      const panel = "#tool-AGREEMENTS";
      (button as HTMLElement).click();
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
      const tool = document.querySelector(panel)!;
      // React can commit the start and active classes in separate frames.
      while (
        tool.parentElement?.matches(
          ".mapPanelSlide-enter:not(.mapPanelSlide-enter-active)",
        )
      )
        await new Promise(requestAnimationFrame);
      const motions = [
        ...tool.getAnimations(),
        ...tool.parentElement!.getAnimations(),
      ];
      const bounds = () => {
        const { x, y } = tool.getBoundingClientRect();
        return {
          x,
          y,
          opacity:
            Number(getComputedStyle(tool).opacity) *
            Number(getComputedStyle(tool.parentElement!).opacity),
        };
      };
      const frames = [0, 40, 80, 160].map((time) => {
        for (const motion of motions) {
          motion.pause();
          motion.currentTime = time;
        }
        return bounds();
      });
      for (const motion of motions) motion.finish();
      const final = bounds();
      // Close and reopen within the entry timeout, before a sheet can unmount.
      (button as HTMLElement).click();
      await Promise.resolve();
      const inactive = !tool.isConnected || !!tool.closest("[inert]");
      (button as HTMLElement).click();
      return {
        frames,
        final,
        inactive,
        overflow: document.documentElement.scrollWidth - innerWidth,
      };
    });
    const [start, early, mid, end] = samples.frames;
    const axis = phone ? "y" : "x";
    expect(start[axis] - end[axis]).toBeCloseTo(24, 0);
    expect(mid[axis]).toBeGreaterThan(end[axis]);
    expect(mid[axis]).toBeLessThan(early[axis]);
    expect(early.opacity).toBeGreaterThan(0);
    expect(early.opacity).toBeLessThan(1);
    expect(mid.opacity).toBe(1);
    expect(end).toEqual(samples.final);
    expect(samples.overflow).toBeLessThanOrEqual(0);
    expect(samples.inactive).toBe(true);
    const title = page.locator("#tool-AGREEMENTS .gameToolTitle");
    await expect(title).toHaveCount(1);
    await expect(title).toBeFocused();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await trigger.click();
    await expect(page.locator("#tool-AGREEMENTS")).toHaveCount(0);
    await trigger.click();
    await expect(title).toBeFocused();
    expect(
      await title.evaluate((el) => {
        const panel = el.closest(".gameToolPanel")!;
        return (
          panel.getAnimations().length +
          panel.parentElement!.getAnimations().length
        );
      }),
    ).toBe(0);
  });

  test("Build underline follows selection without delaying content", async ({
    page,
  }) => {
    await page.locator("#buildNav").click();
    const tabs = page.locator(".constructionTabs");
    await tabs.waitFor();
    const storage = tabs.getByRole("tab", { name: "Storage" });
    const indicator = tabs.locator(".MuiTabs-indicator");
    await expect(indicator).toHaveCSS("height", "3px");
    await tabs.getByRole("tab", { name: "Generators" }).press("ArrowRight");
    await expect(storage).toBeFocused();
    await storage.press("Enter");
    await expect(storage).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel", { name: "Storage" })).toBeVisible();
    const aligned = () =>
      indicator.evaluate((el) => {
        const tab = el
          .closest(".constructionTabs")!
          .querySelector("[aria-selected=true]")!
          .getBoundingClientRect();
        const line = el.getBoundingClientRect();
        return (
          Math.abs(tab.left - line.left) + Math.abs(tab.right - line.right)
        );
      });
    await expect.poll(aligned).toBeLessThan(2);
    // Reverse a live transition halfway through. The catalogue switches first.
    const glide = await indicator.evaluate(async (line) => {
      const root = line.closest(".constructionTabs")!;
      const [generators, storage] =
        root.querySelectorAll<HTMLElement>('[role="tab"]');
      const start = line.getBoundingClientRect().left;
      generators.click();
      await Promise.resolve();
      const [motion] = line.getAnimations();
      motion.pause();
      motion.currentTime = 80;
      const middle = line.getBoundingClientRect().left;
      const selected = generators.getAttribute("aria-selected");
      storage.click();
      await Promise.resolve();
      return {
        start,
        middle,
        selected,
        redirected: line.getBoundingClientRect().left,
        target: generators.getBoundingClientRect().left,
        duration: motion.effect!.getTiming().duration,
      };
    });
    expect(glide.duration).toBe(160);
    expect(glide.selected).toBe("true");
    expect(glide.middle).toBeGreaterThan(glide.target);
    expect(glide.middle).toBeLessThan(glide.start);
    expect(glide.redirected).toBeCloseTo(glide.middle, 0);
    await expect.poll(aligned).toBeLessThan(2);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await tabs.getByRole("tab", { name: "Generators" }).click();
    expect(await aligned()).toBeLessThan(2);
    expect(await indicator.evaluate((el) => el.getAnimations().length)).toBe(0);
  });

  test("Build rises from below where it is a bottom sheet", async ({
    page,
  }, info) => {
    test.skip(!!info.project.use.hasTouch, "Needs a narrow mouse window");
    // Wider than the compact breakpoint, while Build is still a bottom sheet.
    await page.setViewportSize({ width: 720, height: 800 });
    const trigger = page.locator("#buildNav");
    await trigger.waitFor();
    // Read the start in the same task as the class change, before it can finish.
    const from = await trigger.evaluate(
      (button) =>
        new Promise<string>((resolve) => {
          const observer = new MutationObserver(() => {
            const slide = document
              .querySelector("#tool-BUILD_GENERATORS")
              ?.getAnimations()
              .find(
                (motion) =>
                  motion instanceof CSSTransition &&
                  motion.transitionProperty === "translate",
              );
            if (!slide) return;
            observer.disconnect();
            const [first] = (slide.effect as KeyframeEffect).getKeyframes();
            resolve(String(first.translate));
          });
          observer.observe(document.body, {
            subtree: true,
            childList: true,
            attributeFilter: ["class"],
          });
          (button as HTMLElement).click();
        }),
    );
    expect(from).toBe("0px 24px");
  });

  test("only opening Build slides its rail", async ({ page }, info) => {
    test.skip(!!info.project.use.hasTouch, "The rail needs a desktop window");
    // Count each new rail's transitions in the task that inserts it.
    const watchRails = () => {
      const runs: number[] = [];
      const seen = new WeakSet<Element>();
      Object.assign(window, { railRuns: runs });
      new MutationObserver(() => {
        const rail = document.querySelector(".desktopBuildRail");
        if (!rail || seen.has(rail)) return;
        seen.add(rail);
        runs.push(rail.getAnimations().length);
      }).observe(document, { subtree: true, childList: true });
    };
    const runs = () =>
      page.evaluate(
        () => (window as unknown as { railRuns: number[] }).railRuns,
      );
    const rail = page.locator(".desktopBuildRail");
    await page.locator("#buildNav").waitFor();
    await page.evaluate(watchRails);
    await page.locator("#buildNav").click();
    await page.getByRole("button", { name: "Pin Build" }).click();
    await expect.poll(runs).toEqual([2]);
    // Widening the window brings the pinned rail back where it was.
    await page.setViewportSize({ width: 800, height: 800 });
    await expect(rail).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect.poll(runs).toEqual([2, 0]);
    // So does starting the game again with the rail still pinned.
    await page.addInitScript(watchRails);
    await page.goto("/?scenario=108");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    await expect(rail).toBeVisible();
    expect(await runs()).toEqual([0]);
  });
});
