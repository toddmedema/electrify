import { expect, Page, test } from "./fixtures";
import path from "path";

const theme = "dark";

async function expectPageLayout(page: Page, title: string) {
  // A page opened from the in-game menu can re-mount while it settles, leaving a box measured a
  // moment earlier detached. Measure again until the page holds still.
  await expect(() => measurePageLayout(page, title)).toPass();
  const labels: Record<string, string> = {
    "Choose a game": ".missionSectionHeader h2",
    Settings: ".settingsGroup > .sectionLabel",
    Manual: ".manual-group",
  };
  if (labels[title]) {
    const heading = page.locator(labels[title]).first();
    await expect(heading).toBeVisible();
    expect
      .soft(
        await heading.evaluate((el) => getComputedStyle(el).fontSize),
        title,
      )
      .toBe("16px");
  }
}

async function measurePageLayout(page: Page, title: string) {
  const frame = page.locator(".base_main:not([inert]) > .screenPage");
  await expect(frame.locator(".screenHeaderTitle")).toHaveText(title);
  const header = frame.locator(".screenHeader");
  const toolbar = header.locator(".screenHeaderBar");
  const bounds = (await frame.boundingBox())!;
  const viewport = page.viewportSize()!;
  const container = (await page
    .locator(".app_container.menu-layout")
    .boundingBox())!;
  expect(bounds.width).toBeCloseTo(viewport.width, 0);
  expect(bounds.width).toBeCloseTo(container.width, 0);
  expect(bounds.x).toBeCloseTo(container.x, 0);
  expect(bounds.x).toBeCloseTo((viewport.width - bounds.width) / 2, 0);
  const body = frame.locator(":scope > .scrollable");
  for (const element of [header, body]) {
    const box = (await element.boundingBox())!;
    expect(box.x).toBeCloseTo(bounds.x, 0);
    expect(box.width).toBeCloseTo(bounds.width, 0);
  }
  const toolbarBox = (await toolbar.boundingBox())!;
  expect(toolbarBox.width).toBeCloseTo(bounds.width, 0);
  expect(toolbarBox.x).toBeCloseTo(bounds.x, 0);
  expect(
    await header.evaluate(
      (element) => getComputedStyle(element, "::after").content,
    ),
  ).toBe("none");
  const inset = await body.evaluate((element) => {
    const style = getComputedStyle(element);
    const left = parseFloat(style.paddingLeft);
    const right = parseFloat(style.paddingRight);
    return {
      x: element.getBoundingClientRect().x + left,
      width: element.clientWidth - left - right,
    };
  });
  const contentSelectors: Record<string, string[]> = {
    "Choose a game": [".groupedList", ".challengeFilters"],
    "Custom setup": [".locationPicker", ".customSetupColumns"],
    "Game details": [".scenarioDossier", ".leaderboard"],
    "Challenge unavailable": [],
    Settings: [".settingsGroup"],
    Manual: [".manual-entry"],
    Achievements: [".achievementSummary", ".achievementList"],
    "Saved games": [".savedGames"],
    "Explore data center growth": [".dataCenterSetupContent"],
  };
  for (const selector of contentSelectors[title]) {
    const element = body.locator(selector).first();
    await expect(element).toBeAttached();
    const box = (await element.boundingBox())!;
    expect(box.x, title + " " + selector).toBeCloseTo(inset.x, 0);
    expect(box.width, title + " " + selector).toBeCloseTo(inset.width, 0);
  }
  const surfaces = await frame.evaluate((element) => {
    const background = (node: Element): string => {
      const color = getComputedStyle(node).backgroundColor;
      return color === "rgba(0, 0, 0, 0)" && node.parentElement
        ? background(node.parentElement)
        : color;
    };
    return {
      page: background(element),
      header: background(element.querySelector(".screenHeader")!),
      body: background(element.querySelector(".scrollable")!),
      gutter: background(document.body),
      overflow: element.scrollWidth - element.clientWidth,
    };
  });
  expect(surfaces.header).toBe(surfaces.page);
  expect(surfaces.body).toBe(surfaces.page);
  expect(surfaces.gutter).toBe(surfaces.page);
  expect(surfaces.overflow).toBeLessThanOrEqual(1);
}

async function captureReview(page: Page, filename: string) {
  await page.evaluate(() => document.fonts.ready);
  // Outgoing pages keep their headings until the slide transition finishes.
  await expect(page.locator(".screenPage")).toHaveCount(1);
  await page.locator(".screenHeaderTitle").click();
  await page.mouse.move(0, 0);
  const leaderboard = filename.startsWith("pr-details")
    ? await page.locator(".leaderboard").boundingBox()
    : null;
  const viewport = page.viewportSize()!;
  await page.screenshot({
    clip: leaderboard
      ? {
          x: 0,
          y: 0,
          width: viewport.width,
          height: Math.min(viewport.height, leaderboard.y - 8),
        }
      : undefined,
    path: path.join(process.env.REVIEW_SCREENSHOT_DIR!, filename),
    animations: "disabled",
  });
}

test.describe(() => {
  test(
    "menu pages share the Game details frame in " + theme,
    async ({ page }, testInfo) => {
      test.skip(
        !["desktop-chromium", "mobile-390px", "mobile-360px"].includes(
          testInfo.project.name,
        ),
      );
      if (testInfo.project.name === "desktop-chromium")
        await page.setViewportSize({ width: 1920, height: 1080 });
      await page.addInitScript((mode) => {
        localStorage.clear();
        localStorage.setItem("theme", mode);
        localStorage.setItem("audioEnabled", "false");
        localStorage.setItem(
          "plays",
          JSON.stringify({
            plays: [
              { scenarioId: 0, timesPlayed: 1, date: new Date().toString() },
            ],
          }),
        );
      }, theme);
      const screenshots = process.env.REVIEW_SCREENSHOT_DIR;
      const back = async () => {
        await expect(page.locator(".screenPage")).toHaveCount(1);
        await page.getByRole("button", { name: "Back", exact: true }).click();
      };
      await page.goto("/");
      await expect(page.locator(".app_container.menu-layout")).toBeVisible();
      const home = (await page.locator(".app_container").boundingBox())!;
      expect(home.width).toBeCloseTo(page.viewportSize()!.width, 0);
      await page.getByRole("button", { name: "Play", exact: true }).click();
      await expectPageLayout(page, "Choose a game");
      if (screenshots && testInfo.project.name === "desktop-chromium")
        await captureReview(page, "pr-menu-dark-desktop.png");
      await page
        .getByRole("button", { name: "View Custom Game details" })
        .click();
      await expectPageLayout(page, "Custom setup");
      const selects = page.locator(
        ".customSetupColumns .MuiSelect-select:visible",
      );
      await expect(selects.first()).toBeVisible();
      const minimum = testInfo.project.use.hasTouch ? 44 : 40;
      const heights = await selects.evaluateAll((elements) =>
        elements.map((el) => el.getBoundingClientRect().height),
      );
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(minimum);
      // The outgoing catalogue still has a header during the page transition.
      await expect(page.locator(".screenPage")).toHaveCount(1);
      const start = page.locator("#topbar").getByRole("button", {
        name: "Start",
        exact: true,
      });
      await expect(start).toBeInViewport({ ratio: 1 });
      const title = page.locator(".screenHeaderTitle");
      const header = page.locator(".screenHeader");
      const [startBox, titleBox, headerBox] = await Promise.all([
        start.boundingBox(),
        title.boundingBox(),
        header.boundingBox(),
      ]);
      expect(startBox!.x).toBeGreaterThan(titleBox!.x + titleBox!.width);
      expect(startBox!.y).toBeGreaterThanOrEqual(headerBox!.y);
      expect(startBox!.y + startBox!.height).toBeLessThanOrEqual(
        headerBox!.y + headerBox!.height + 1,
      );
      const scroller = page.locator(".screenPage > .scrollable");
      await scroller.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      await expect(start).toBeInViewport({ ratio: 1 });
      const pinned = (await start.boundingBox())!;
      expect(pinned.y).toBeCloseTo(startBox!.y, 0);
      await expect(
        page.getByRole("combobox", {
          name: "Search playable cities",
          exact: true,
        }),
      ).not.toBeDisabled();
      if (screenshots && testInfo.project.name === "desktop-chromium") {
        await page
          .getByRole("checkbox", { name: "Custom starting facilities" })
          .check();
        await expect(page.locator(".customSetupOutlook-ready")).toBeVisible({
          timeout: 60000,
        });
        await captureReview(
          page,
          "pr-custom-" + theme + "-" + testInfo.project.name + ".png",
        );
      }
      await back();
      await expectPageLayout(page, "Choose a game");
      await page
        .getByRole("button", { name: "View Deep Freeze details" })
        .click();
      await expectPageLayout(page, "Game details");
      if (screenshots && testInfo.project.name === "mobile-390px")
        await captureReview(page, "pr-details-dark-mobile-390px.png");
      await back();
      await back();
      for (const title of ["Settings", "Manual", "Achievements"]) {
        await page.getByRole("button", { name: title, exact: true }).click();
        await expectPageLayout(page, title);
        if (
          screenshots &&
          ["desktop-chromium", "mobile-390px"].includes(
            testInfo.project.name,
          ) &&
          title === "Achievements"
        )
          await captureReview(
            page,
            `pr-achievements-${testInfo.project.name}.png`,
          );
        await back();
      }
      await page.goto("/?scenario=100");
      await page
        .getByRole("button", { name: "Start game", exact: true })
        .click();
      await expect(page.locator("#appbar:visible")).toBeVisible();
      await expect(page.locator(".app_container")).not.toHaveClass(
        /menu-layout/,
      );
      await page.getByRole("button", { name: "menu", exact: true }).click();
      const menu = page.getByRole("dialog", { name: "Game menu" });
      const manual = menu.getByRole("button", { name: "Manual", exact: true });
      const settings = menu.getByRole("button", {
        name: "Settings",
        exact: true,
      });
      await expect(manual).toHaveCSS(
        "color",
        await settings.evaluate((element) => getComputedStyle(element).color),
      );
      await menu
        .getByRole("button", { name: "Saved games", exact: true })
        .click();
      // The lazy fallback has the same title but no scrollable content.
      await expect(page.locator(".savedGames")).toBeVisible();
      await expectPageLayout(page, "Saved games");
      await page.goto("/?dataCenters=1");
      await expectPageLayout(page, "Explore data center growth");
      await page.goto("/?challenge=invalid");
      await expectPageLayout(page, "Challenge unavailable");
    },
  );
});
