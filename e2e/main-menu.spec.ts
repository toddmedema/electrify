import { expect, test, Locator, Page } from "./fixtures";
import {
  contrastRatio,
  expectReadableText,
  foregroundContrast,
} from "./contrast";
import { pauseBrowserClock } from "./browser-clock";
import { TUTORIALS } from "../src/data/Scenarios";
import { tutorialChapterName } from "../src/TutorialCampaign";
import { readSavedGame } from "./save-fixture";
import { reviewScreenshot } from "./review-screenshot";
import { tutorialJournal } from "./tutorial-fixture";

const theme = "dark";

function actionAfterPlay(page: Page) {
  // Tutorial always sits directly after Play, so it is the first control ArrowDown reaches.
  return page.getByRole("button", { name: /^(Resume )?tutorial$/i });
}

async function expectFooterTooltip(page: Page, action: Locator) {
  const footerAction = await action.evaluate(
    (element) => !!element.closest(".mainMenuFooter"),
  );
  const tooltip = page.getByRole("tooltip");
  if (footerAction) {
    await expect(tooltip).toHaveText(
      (await action.getAttribute("aria-label"))!,
    );
  } else {
    await expect(tooltip).toHaveCount(0);
  }
}

// The bundle delays must control repeat visits even when production caching is available.
test.use({ serviceWorkers: "block" });

test("loading hands off to a smooth logo rise and individually staggered controls", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({
    reducedMotion: "no-preference",
    colorScheme: testInfo.project.name.startsWith("mobile") ? "dark" : "light",
  });
  await page.addInitScript(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args);
      if (this.closest("#menuCard")) {
        animation.pause();
        animation.currentTime = 0;
      }
      return animation;
    };
  });
  let releaseBundle!: () => void;
  const bundleReady = new Promise<void>((resolve) => (releaseBundle = resolve));
  await page.route("**/static/js/*.js", async (route) => {
    await bundleReady;
    await route.continue();
  });
  await page.goto("/", { waitUntil: "commit" });
  const loadingLogo = page.locator("#appStartup .homeLogo");
  await expect(
    loadingLogo.getByRole("img", { name: "Electrify" }),
  ).toBeVisible();
  const startupFilter = await loadingLogo
    .locator(".homeWordmark")
    .evaluate((image) => getComputedStyle(image).filter);
  const before = (await loadingLogo.boundingBox())!;
  releaseBundle();
  await expect(page.locator("#appStartup")).toHaveCount(0);
  const menuLogo = page.locator("#menuCard .homeLogo");
  const controls = page.locator("#centeredMenu button");
  const duration = await menuLogo.evaluate((logo) =>
    Number(logo.getAnimations()[0].effect!.getTiming().duration),
  );
  const advance = (time: number) =>
    page.locator("#menuCard").evaluate((menu, currentTime) => {
      for (const animation of menu.getAnimations({ subtree: true })) {
        if (
          animation instanceof Animation &&
          !(animation instanceof CSSAnimation)
        )
          animation.currentTime = currentTime;
      }
    }, time);
  expect(
    await menuLogo
      .locator(".homeWordmark")
      .evaluate((image) => getComputedStyle(image).filter),
  ).toBe(startupFilter);
  const start = (await menuLogo.boundingBox())!;
  expect(start.y).toBeCloseTo(before.y, 0);
  expect(start.width).toBeCloseTo(before.width, 0);
  const delays = await controls.evaluateAll((elements) =>
    elements.map((element) =>
      Number(element.getAnimations()[0].effect!.getTiming().delay),
    ),
  );
  expect(delays.length).toBeGreaterThanOrEqual(3);
  for (let index = 1; index < delays.length; index++)
    expect(delays[index]).toBeGreaterThan(delays[index - 1]);
  await expect(controls.first()).toHaveCSS("opacity", "0");
  await advance(delays[1]);
  expect(
    Number(
      await controls
        .first()
        .evaluate((element) => getComputedStyle(element).opacity),
    ),
  ).toBeGreaterThan(0);
  await expect(controls.nth(1)).toHaveCSS("opacity", "0");
  const restingAction = (await controls.first().boundingBox())!;
  let previousY = start.y;
  for (const time of [duration / 3, (duration * 2) / 3, duration]) {
    await advance(time);
    const bounds = (await menuLogo.boundingBox())!;
    expect(bounds.y).toBeLessThan(previousY);
    previousY = bounds.y;
    expect(bounds.x + bounds.width / 2).toBeCloseTo(
      page.viewportSize()!.width / 2,
      0,
    );
    const firstAction = (await controls.first().boundingBox())!;
    expect(firstAction.y).toBe(restingAction.y);
    if (time >= delays[0])
      expect(firstAction.y).toBeGreaterThanOrEqual(bounds.y + bounds.height);
  }
  await advance(delays.at(-1)! + 250);
  for (const control of await controls.all())
    await expect(control).toHaveCSS("opacity", "1");
  await expect(controls.first()).toHaveCSS("width", "208px");
  if (process.env.PR_SCREENSHOTS)
    await page.locator("#menuCard").screenshot({
      path: `.tmp/pr-startup-${testInfo.project.name}.png`,
    });
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeFocused();
});

test("a finished player keeps the tutorial on the home screen, and it replays from the start", async ({
  page,
}) => {
  await page.addInitScript(
    ({ key, value }) => {
      localStorage.setItem(key, value);
    },
    tutorialJournal(TUTORIALS.map((tutorial) => tutorial.id)),
  );
  await page.goto("/");
  const play = page.getByRole("button", { name: "Play", exact: true });
  await expect(play).toBeVisible();
  const tutorials = page.getByRole("button", {
    name: "Tutorial",
    exact: true,
  });
  await expect(tutorials).toBeVisible();

  await play.click();
  await expect(
    page.getByRole("heading", { name: "Choose a game", exact: true }),
  ).toBeVisible();
  // The catalog no longer lists lessons, finished or not.
  await expect(page.getByRole("heading", { name: /Tutorials/i })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(play).toBeVisible();

  // With no stored checkpoint, the completed journal still starts the campaign, which
  // replays the first chapter.
  await tutorials.click();
  const electricity = TUTORIALS[0];
  await expect(
    page.getByRole("heading", {
      name: `${tutorialChapterName(electricity.id)} 1 of ${electricity.tutorialSteps!.length}`,
      exact: true,
    }),
  ).toBeVisible({ timeout: 60000 });
  await expect(
    page.getByText("Inspect the coal plant on the map", { exact: true }),
  ).toBeVisible();
});

test("warm reloads and new tabs keep the minimum loading time and animate again", async ({
  page,
  context,
}) => {
  await context.addInitScript(() => {
    new MutationObserver((records) => {
      for (const record of records)
        for (const removed of record.removedNodes) {
          if (removed instanceof HTMLElement && removed.id === "appStartup")
            document.documentElement.dataset.startupDuration = String(
              performance.now() - Number(removed.dataset.startedAt),
            );
        }
    }).observe(document, { childList: true, subtree: true });
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      if (this.matches("#menuCard .homeLogo"))
        document.documentElement.dataset.startupAnimated = "true";
      return animate.apply(this, args);
    };
  });
  for (const returningPage of [page, page, await context.newPage()]) {
    await returningPage.emulateMedia({ reducedMotion: "no-preference" });
    await returningPage.goto("/");
    await expect(returningPage.locator("#appStartup")).toHaveCount(0);
    expect(
      Number(
        await returningPage
          .locator("html")
          .getAttribute("data-startup-duration"),
      ),
    ).toBeGreaterThanOrEqual(500);
    await expect(returningPage.locator("html")).toHaveAttribute(
      "data-startup-animated",
      "true",
    );
    await expect(
      returningPage.getByRole("button", { name: "Play", exact: true }),
    ).toBeEnabled();
  }
});

test("keyboard and pointer actions work during the entrance", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args);
      if (this.closest("#menuCard")) {
        animation.pause();
        animation.currentTime = 0;
      }
      return animation;
    };
  });
  await page.goto("/");
  await expect(page.locator("#appStartup")).toHaveCount(0);
  await page.keyboard.press("ArrowDown");
  const next = await actionAfterPlay(page);
  await expect(next).toBeFocused();
  await expect(next).toHaveCSS("opacity", "1");
  await page.reload();
  await expect(page.locator("#appStartup")).toHaveCount(0);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Choose a game", exact: true }),
  ).toBeVisible();
});

test("hovering a home control makes it the active button, and keyboard continues from there", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" }); // skip the entrance stagger
  await page.goto("/");
  const play = page.getByRole("button", { name: "Play", exact: true });
  const settings = page.getByRole("button", {
    name: "Settings",
    exact: true,
  });
  await expect(page.locator("#appStartup")).toHaveCount(0); // the menu is revealed
  await settings.hover();
  await expect(settings).toBeFocused(); // the pointer moved the active button to Settings
  await page.keyboard.press("ArrowUp");
  const previous = page.getByRole("button", {
    name: "Play online",
    exact: true,
  });
  // Continue from the hovered control through the full order of the actions.
  if (await previous.isVisible()) {
    await expect(previous).toBeFocused();
    await page.keyboard.press("ArrowUp");
  }
  // Tutorial always sits between Play and the friends/settings group.
  await expect(
    page.getByRole("button", { name: /^(Resume )?tutorial$/i }),
  ).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(play).toBeFocused();
});

test.describe(() => {
  test(`arrow selection paints only the current item on the next frame in ${theme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(
      (value) => localStorage.setItem("theme", value),
      theme,
    );
    await page.goto("/");
    await expect(page.locator("#appStartup")).toHaveCount(0);
    // Finish the entrance, then exercise the selection with normal motion enabled.
    await page.keyboard.press("ArrowDown");
    await page.locator("#centeredMenu").evaluate(async (menu) => {
      for (const animation of menu.getAnimations({ subtree: true }))
        animation.finish();
      await new Promise(requestAnimationFrame);
    });
    const frames = await page.locator("#menuCard").evaluate(async (menu) => {
      const buttons = Array.from(menu.querySelectorAll("button,a[href]"));
      const label = (element: Element) =>
        element.getAttribute("aria-label") || element.textContent!;
      const frames: { selected: string; painted: string[] }[] = [];
      for (const key of [
        "ArrowDown",
        "ArrowDown",
        "ArrowUp",
        "ArrowUp",
        "ArrowDown",
      ]) {
        document.activeElement!.dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
          }),
        );
        await new Promise(requestAnimationFrame);
        frames.push({
          selected: label(document.activeElement!),
          painted: buttons
            .filter(
              (button) => getComputedStyle(button).outlineStyle === "solid",
            )
            .map(label),
        });
      }
      return frames;
    });
    for (const frame of frames) expect(frame.painted).toEqual([frame.selected]);
  });
});

for (const exit of ["Back", "Escape"]) {
  test(`returning home with ${exit} resets to the first action without a delayed jump`, async ({
    page,
  }) => {
    await page.clock.install();
    await page.goto("/");
    const play = page.getByRole("button", { name: "Play", exact: true });
    await expect(play).toBeFocused();
    for (const destination of ["Manual", "Settings", "Achievements"]) {
      await page
        .getByRole("button", { name: destination, exact: true })
        .click();
      await expect(
        page.getByRole("heading", { name: destination, exact: true }),
      ).toBeVisible();
      if (exit === "Back")
        await page.getByRole("button", { name: "Back", exact: true }).click();
      else await page.keyboard.press("Escape");
      await expect(play).toBeFocused();
      await page.clock.runFor(1000);
      await expect(play).toBeFocused();
      // A fresh return must also leave subsequent navigation alone.
      await page.keyboard.press("ArrowDown");
      const next = await actionAfterPlay(page);
      await expect(next).toBeFocused();
      await page.clock.runFor(1000);
      await expect(next).toBeFocused();
    }
  });
}

test("waits for saved games before revealing the returning menu in order", async ({
  page,
}) => {
  await page.goto("/?scenario=103");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await expect.poll(async () => Boolean(await readSavedGame(page))).toBe(true);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    const success = Object.getOwnPropertyDescriptor(
      IDBRequest.prototype,
      "onsuccess",
    )!;
    const release = new Promise<void>((resolve) => {
      document.addEventListener("release-save-catalog", () => resolve(), {
        once: true,
      });
    });
    IDBFactory.prototype.open = function (...args) {
      const request = open.apply(this, args);
      if (args[0] === "electrify-saves") {
        Object.defineProperty(request, "onsuccess", {
          set(callback: (event: Event) => void) {
            success.set!.call(request, (event: Event) => {
              document.documentElement.dataset.saveCatalogHeld = "true";
              void release.then(() => callback.call(request, event));
            });
          },
        });
      }
      return request;
    };
    document.addEventListener(
      "electrify-ready",
      () => {
        const labels = [
          ...document.querySelectorAll("#centeredMenu .mainActions button"),
        ].map((button) => button.textContent);
        document.documentElement.dataset.openingActions = labels.join(",");
      },
      { once: true },
    );
  });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute(
    "data-save-catalog-held",
    "true",
  );
  await expect(page.locator("#menuCard")).toBeAttached();
  await expect(page.locator("#appStartup")).toBeVisible();
  await expect(page.locator("#root")).toHaveAttribute("inert", "");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).not.toBeFocused();
  await page.evaluate(() =>
    document.dispatchEvent(new Event("release-save-catalog")),
  );
  await expect(page.locator("#appStartup")).toHaveCount(0);
  const friends = page.getByRole("button", {
    name: "Play online",
    exact: true,
  });
  await expect(page.locator("html")).toHaveAttribute(
    "data-opening-actions",
    (await friends.isVisible())
      ? "Continue,Play,Tutorial,Saves,Play online"
      : "Continue,Play,Tutorial,Saves",
  );
});

test("loading and returning from Saved games select Continue at the top", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/?scenario=103");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await expect.poll(async () => Boolean(await readSavedGame(page))).toBe(true);
  await page.goto("/");
  const first = page.getByRole("button", { name: "Continue", exact: true });
  await expect(first).toBeFocused();
  await page.getByRole("button", { name: "Saves", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Saved games", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(first).toBeFocused();
  await page.clock.runFor(1000);
  await expect(first).toBeFocused();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Choose a game", exact: true }),
  ).toBeVisible();
});

test("footer icons have equal optical gaps beside Share", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#appStartup")).toHaveCount(0);
  const edges = await page
    .locator(
      '.mainMenuFooter :is([aria-label="Join the Electrify Discord"],[aria-label="Send feedback"],[aria-label="Share Electrify"]) svg',
    )
    .evaluateAll((icons) =>
      icons.map((icon) => {
        const svg = icon as SVGSVGElement;
        const bounds = svg.getBBox();
        const matrix = svg.getScreenCTM()!;
        return {
          left: new DOMPoint(bounds.x, 0).matrixTransform(matrix).x,
          right: new DOMPoint(bounds.x + bounds.width, 0).matrixTransform(
            matrix,
          ).x,
        };
      }),
    );
  expect(edges).toHaveLength(3);
  expect(edges[2].left - edges[1].right).toBeCloseTo(
    edges[1].left - edges[0].right,
    1,
  );
});

const HOME_BUTTON = "rgb(28, 35, 44)";
const HOME_PRIMARY = "rgb(255, 198, 97)";
const HOME_INK = "rgb(255, 249, 235)";

test.describe(() => {
  test(`home uses one readable palette and leaves the valley exposed in ${theme} @phone @minimum-phone`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(
      (value) => localStorage.setItem("theme", value),
      theme,
    );
    await page.goto("/");
    await expect(page.locator("#appStartup")).toHaveCount(0);
    const menu = page.locator("#menuCard");
    const play = menu.getByRole("button", { name: "Play", exact: true });
    const online = menu.getByRole("button", { name: "Play online" });
    await expect(play).toBeVisible();
    await expect(menu.locator("[data-main-action]")).toHaveCount(1);
    await expect(play).toHaveCSS("background-color", HOME_PRIMARY);
    for (const control of [
      online,
      menu.getByRole("button", { name: "Tutorial", exact: true }),
      menu.getByRole("button", { name: "Settings", exact: true }),
      menu.getByRole("button", { name: "Manual", exact: true }),
      menu.getByRole("link", { name: "Classroom", exact: true }),
    ]) {
      await expect(control).toHaveCSS("background-color", HOME_BUTTON);
      await expect(control).toHaveCSS("color", HOME_INK);
      expect(contrastRatio(HOME_INK, HOME_BUTTON)).toBeGreaterThanOrEqual(4.5);
    }
    expect(
      contrastRatio(
        await play.evaluate((el) => getComputedStyle(el).color),
        HOME_PRIMARY,
      ),
    ).toBeGreaterThanOrEqual(4.5);
    await expect(menu.locator(".homeWordmark")).toHaveCSS(
      "filter",
      /brightness\(0\)/,
    );
    for (const puff of await menu.locator(".homeSmokePuff").all())
      await expect(puff).toHaveCSS("fill", HOME_INK);
    for (const selector of [
      "#logo",
      "#centeredMenu",
      ".mainMenuFooter",
      ".homeExplore",
    ]) {
      const group = menu.locator(selector);
      await expect(group).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(group).toHaveCSS("background-image", "none");
      await expect(group).toHaveCSS("backdrop-filter", "none");
    }
    if (!test.info().project.use.hasTouch) {
      await online.focus();
      await expect(online).toBeFocused();
      await expect(online).toHaveCSS("outline-style", "solid");
      await expect(online).toHaveCSS("outline-offset", "2px");
      await expect(play).toHaveCSS("background-color", HOME_PRIMARY);
    }
  });
});

test("a returning player sees Continue as the only primary action, not Play online too", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?scenario=103");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await expect.poll(async () => Boolean(await readSavedGame(page))).toBe(true);
  await page.goto("/");
  await expect(page.locator("#appStartup")).toHaveCount(0);
  const resume = page.getByRole("button", { name: "Continue", exact: true });
  await expect(resume).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect(page.locator("#menuCard [data-main-action]")).toHaveCount(1);
  await expect(resume).toHaveCSS("background-color", HOME_PRIMARY);
  for (const name of ["Play", "Saves", "Play online"])
    await expect(page.getByRole("button", { name, exact: true })).toHaveCSS(
      "background-color",
      HOME_BUTTON,
    );
});

test("a failed load can be retried", async ({ page }) => {
  // Returning players with stored preferences use the full bootstrap immediately.
  await page.addInitScript(() => localStorage.setItem("interfaceScale", "1"));
  await page.route("**/*achievements*.js", (route) => route.abort());
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText(
    "Electrify couldn't finish loading",
  );
  await page.unroute("**/*achievements*.js");
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeEnabled();
});

test("the crescent rises and sets at the mountains without a dark disk or detached cloud streaks", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install();
  await pauseBrowserClock(page);
  await page.goto("/");
  const valley = page.locator("#menuCard canvas[aria-hidden=true]");
  // Production waits for two animation frames after checking stored data.
  // The sky clock starts at handoff, once the menu owns the canvas.
  await expect
    .poll(async () => {
      if (!(await valley.count())) await page.clock.runFor(16);
      else if (await page.locator("#appStartup").count())
        await page.clock.runFor(500);
      return valley.evaluateAll(([canvas]) => canvas?.getAttribute("width"));
    })
    .toBe("1280");
  await expect(valley).toBeVisible();
  // A clear strip under the high eastern cloud should follow the sky gradient.
  const streak = await valley.evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext("2d")!;
    const red = (y: number) => ctx.getImageData(910, y, 1, 1).data[0];
    return Math.abs(red(96) - red(99));
  });
  expect.soft(streak).toBeLessThan(10);
  // Look for a bright limb just above either ridge in the first and last
  // two seconds of night, before the old midair fade would show the moon.
  const hasLimb = (x: number) =>
    valley.evaluate((canvas: HTMLCanvasElement, left) => {
      const pixels = canvas
        .getContext("2d")!
        .getImageData(left, 205, 80, 60).data;
      return pixels.some(
        (v, i) =>
          i % 4 === 0 && v > 200 && pixels[i + 1] > 220 && pixels[i + 2] > 230,
      );
    }, x);
  await page.clock.fastForward(16700);
  expect.soft(await hasLimb(120)).toBe(true);
  await page.clock.fastForward(5800);
  // At midnight the crescent's hollow should show the softly lit sky.
  const [hollow, below] = await valley.evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext("2d")!;
    return [40, 92].map((y) => ctx.getImageData(630, y, 1, 1).data[2]);
  });
  expect.soft(below).toBeGreaterThan(110);
  expect.soft(hollow).toBeGreaterThan(110);
  expect.soft(hollow).toBeLessThan(220);
  // Halfway out from the center is still sky. Only the outer rim is lit.
  const [inside, rim] = await valley.evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext("2d")!;
    return [650, 661].map((x) => ctx.getImageData(x, 60, 1, 1).data[0]);
  });
  expect.soft(inside).toBeLessThan(180);
  expect(rim).toBeGreaterThan(200);
  await page.clock.fastForward(5800);
  expect(await hasLimb(1080)).toBe(true);
});

test("turbines and waterfront sails frame the home menu as the valley narrows", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const valley = page.locator("#menuCard canvas[aria-hidden=true]");
  await expect(valley).toBeVisible();
  for (const width of [1280, 760, 600, 360]) {
    await page.setViewportSize({ width, height: 760 });
    await expect(valley).toHaveAttribute("width", String(width));
    // This daylight transect crosses the white turbine towers and Canada Place sails.
    const [west, center, east] = await valley.evaluate(
      (canvas: HTMLCanvasElement) => {
        const row = canvas
          .getContext("2d")!
          .getImageData(0, (420 * canvas.height) / 720, canvas.width, 1).data;
        const counts = [0, 0, 0];
        for (let x = 0; x < canvas.width; x++) {
          if (row[4 * x] > 245 && row[4 * x + 1] > 245)
            counts[Math.floor((3 * x) / canvas.width)]++;
        }
        return counts;
      },
    );
    expect.soft(west).toBeGreaterThan(0);
    expect.soft(center).toBe(0);
    expect.soft(east).toBeGreaterThan(0);
  }
});

test("the reservoir reaches both spillways as the valley narrows", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const valley = page.locator("#menuCard canvas[aria-hidden=true]");
  await expect(valley).toBeVisible();
  // At 760px high, sample just above each outer gate, between railway piers.
  for (const [width, y, left, right] of [
    [900, 572, 290, 610],
    [360, 530, 80, 216],
  ]) {
    await page.setViewportSize({ width, height: 760 });
    await expect(valley).toHaveAttribute("width", String(width));
    for (const x of [left, right]) {
      const blue = await valley.evaluate(
        (canvas: HTMLCanvasElement, point) =>
          canvas
            .getContext("2d")!
            .getImageData(point.x, (point.y * canvas.height) / 720, 1, 1)
            .data[2],
        { x, y },
      );
      // Daylight lake and ripples are brighter than either wooded bank.
      expect(blue).toBeGreaterThan(150);
    }
  }
});

test("spillways replace the powerhouse below 600px", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const valley = page.locator("#menuCard canvas[aria-hidden=true]");
  await expect(valley).toBeVisible();
  for (const width of [599, 600]) {
    await page.setViewportSize({ width, height: 760 });
    await expect(valley).toHaveAttribute("width", String(width));
    // The same spot just right of center shows bright falling water or a dark vent.
    const blue = await valley.evaluate(
      (canvas: HTMLCanvasElement) =>
        canvas
          .getContext("2d")!
          .getImageData(284, (562 * canvas.height) / 720, 1, 1).data[2],
    );
    expect.soft(blue > 160).toBe(width === 599);
  }
});

test("the center pier between the phone spillways has no seam or double highlight", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 599, height: 760 });
  await page.goto("/");
  const valley = page.locator("#menuCard canvas[aria-hidden=true]");
  await expect(valley).toBeVisible();
  await expect(valley).toHaveAttribute("width", "599");
  // The two mirrored wings meet at x = 263.5. Read the deck and the pier
  // beneath it across the middle twelve columns of the shared pier.
  const spread = await valley.evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext("2d")!;
    return [574, 578].map((y) => {
      const { data } = ctx.getImageData(258, y, 12, 1);
      const reds = Array.from({ length: 12 }, (_, i) => data[4 * i]);
      return Math.max(...reds) - Math.min(...reds);
    });
  });
  // One flat concrete face: a seam or a cream edge strip shifts red by 40+.
  expect(spread[0]).toBeLessThan(12);
  expect(spread[1]).toBeLessThan(12);
});

test("the valley moves only when motion is enabled @phone @minimum-phone", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem("reduceMotion", "true"));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const valley = page.locator("#menuCard canvas[aria-hidden=true]");
  await expect(valley).toBeVisible();
  const still = () =>
    valley.evaluate(async (canvas: HTMLCanvasElement) => {
      const before = canvas.toDataURL();
      for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
      return before === canvas.toDataURL();
    });
  await expect.poll(still).toBe(true);
  // Check the full-bleed valley and downstream current, not a fixed logo wash.
  await page.locator(".homeExplore").scrollIntoViewIfNeeded();
  const bottom = await valley.evaluate((canvas: HTMLCanvasElement) => {
    const pixel = canvas
      .getContext("2d")!
      .getImageData(canvas.width / 2, canvas.height - 1, 1, 1).data;
    return Array.from(pixel.slice(0, 3));
  });
  expect(Math.min(...bottom)).toBeLessThan(200);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect.poll(still).toBe(false);
  // The downstream current moves independently of the sky and train above it.
  const riverMoves = () =>
    valley.evaluate(async (canvas: HTMLCanvasElement) => {
      const context = canvas.getContext("2d")!;
      const sample = () =>
        context.getImageData(
          canvas.width * 0.4,
          canvas.height * 0.94,
          canvas.width * 0.2,
          canvas.height * 0.06,
        ).data;
      const before = sample();
      for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
      // Ignore a uniform shift in daylight. Ripples change local contrast.
      const after = sample();
      const daylight = after[1] - before[1];
      for (let i = 1; i < after.length; i += 4) {
        if (Math.abs(after[i] - before[i] - daylight) > 12) return true;
      }
      return false;
    });
  await expect.poll(riverMoves).toBe(true);
  // A single repaint on the media change must not count as ongoing motion.
  expect(await still()).toBe(false);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(still).toBe(true);
  expect(await riverMoves()).toBe(false);
});

test("reduced motion skips the logo movement and stagger", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      // Remember requests even if an entrance finishes before the assertions run.
      if (this.closest("#menuCard"))
        document.documentElement.dataset.menuAnimationRequested = "true";
      return animate.apply(this, args);
    };
  });
  await page.goto("/");
  // A visible logo can precede the startup handoff and its motion decision.
  await expect(page.locator("#appStartup")).toHaveCount(0);
  const logo = page.locator("#menuCard .homeLogo");
  await expect(logo).toBeVisible();
  expect(
    await logo.evaluate(
      (element) => element.getAnimations({ subtree: true }).length,
    ),
  ).toBe(0);
  // Control feedback can still be settling after the startup handoff. The audit below
  // rejects entrance motion even if it finishes before this animation count settles.
  await expect
    .poll(() =>
      page
        .locator("#menuCard")
        .evaluate((element) => element.getAnimations({ subtree: true }).length),
    )
    .toBe(0);
  expect(
    await page.locator("html").getAttribute("data-menu-animation-requested"),
  ).toBeNull();
});

for (const theme of ["dark"] as const) {
  test(`the home menu leads directly to play in ${theme} @phone`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(
      (value) => localStorage.setItem("theme", value),
      theme,
    );
    await page.goto("/");
    const description = page
      .locator("#centeredMenu")
      .getByText("An electricity strategy game.", { exact: true });
    await expect(description).toHaveCount(0);
    const logo = (await page.locator("#logo").boundingBox())!;
    const primary = (await page
      .getByRole("button", { name: "Play", exact: true })
      .boundingBox())!;
    expect(primary.y).toBeGreaterThanOrEqual(logo.y + logo.height);
    expect(primary.x).toBeGreaterThanOrEqual(0);
    expect(primary.x + primary.width).toBeLessThanOrEqual(
      page.viewportSize()!.width,
    );
  });

  test(`home install and sound prompts update independently in ${theme} @phone`, async ({
    page,
  }) => {
    await page.addInitScript(
      (value) => localStorage.setItem("theme", value),
      theme,
    );
    await page.goto("/");
    const sound = page.getByRole("button", { name: "Turn on sound" });
    const install = page.getByRole("button", { name: "Install app" });
    await expect(sound).toBeVisible();
    await expect(install).toBeHidden();
    await page.evaluate(() => {
      window.dispatchEvent(
        new Event("beforeinstallprompt", { cancelable: true }),
      );
    });
    await expect(install).toBeVisible();
    await expect(install.locator("svg")).toHaveCount(1);
    await expect(
      page
        .locator(".mainMenuFooter")
        .getByRole("button", { name: "Install app" }),
    ).toBeVisible();
    await expect(sound.locator("svg")).toHaveCount(0);
    await sound.click();
    await expect(sound).toBeHidden();
    await expect(install).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
    await expect(install).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Play", exact: true }),
    ).toBeEnabled();
  });
}

test("home actions and resources remain reachable at low height with and without a save @minimum-phone", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "mobile-360px");
  await page.setViewportSize({ width: 360, height: 320 });
  for (const hasSave of [false, true]) {
    if (hasSave) {
      await page.goto("/?scenario=103");
      await page
        .getByRole("button", { name: "Start game", exact: true })
        .click();
      await expect
        .poll(async () => Boolean(await readSavedGame(page)))
        .toBe(true);
    }
    await page.goto("/");
    const primary = page.getByRole("region", { name: "Primary actions" });
    await expect(
      primary.getByRole("button", {
        name: hasSave ? "Continue" : "Play",
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator("#menuCard")).toHaveCSS("overflow-y", "auto");
    await primary.getByRole("button").first().scrollIntoViewIfNeeded();
    await expect(primary.getByRole("button").first()).toBeInViewport();
    const logo = (await page.locator("#logo").boundingBox())!;
    const menu = (await page.locator("#centeredMenu").boundingBox())!;
    const footer = (await page.locator(".mainMenuFooter").boundingBox())!;
    expect(menu.y).toBeGreaterThanOrEqual(logo.y + logo.height);
    expect(footer.y).toBeGreaterThanOrEqual(menu.y + menu.height);
    for (const button of await primary.getByRole("button").all()) {
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeInViewport();
    }
    const discord = page.getByRole("link", {
      name: "Join the Electrify Discord",
    });
    await discord.scrollIntoViewIfNeeded();
    await expect(discord).toBeInViewport();
    expect(
      await page
        .locator("#menuCard")
        .evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBeLessThanOrEqual(1);
  }
});

test.describe(() => {
  test(`all home menu buttons share the primary action width in ${theme} @minimum-phone`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(
      (value) => localStorage.setItem("theme", value),
      theme,
    );
    for (const hasSave of [false, true]) {
      if (hasSave) {
        await page.goto("/?scenario=103");
        await page
          .getByRole("button", { name: "Start game", exact: true })
          .click();
        await expect
          .poll(async () => Boolean(await readSavedGame(page)))
          .toBe(true);
      }
      await page.goto("/");
      const primary = page.getByRole("button", {
        name: "Play",
        exact: true,
      });
      await expect(primary).toBeVisible();
      await page.evaluate(() =>
        window.dispatchEvent(
          new Event("beforeinstallprompt", { cancelable: true }),
        ),
      );
      await expect(
        page.getByRole("button", { name: "Install app" }),
      ).toBeVisible();
      const bounds = (await primary.boundingBox())!;
      for (const button of await page.locator("#centeredMenu button").all()) {
        await expectReadableText(button);
        const box = (await button.boundingBox())!;
        expect(box.width, await button.innerText()).toBeCloseTo(
          bounds.width,
          0,
        );
        expect(box.x, await button.innerText()).toBeCloseTo(bounds.x, 0);
      }
      if (
        hasSave &&
        process.env.REVIEW_SCREENSHOT_DIR &&
        ["desktop-chromium", "mobile-390px"].includes(testInfo.project.name)
      ) {
        await page.mouse.move(0, 0);
        await page.getByRole("button", { name: "Manual", exact: true }).focus();
        await page.screenshot({
          path: `${process.env.REVIEW_SCREENSHOT_DIR}/menu-${theme}-${testInfo.project.name}.png`,
          animations: "disabled",
        });
      }
    }
  });
});

test.describe(() => {
  for (const reducedMotion of ["reduce", "no-preference"] as const) {
    test(`home touch feedback releases cleanly in ${theme}, motion ${reducedMotion} @phone`, async ({
      page,
      context,
    }, testInfo) => {
      test.skip(!testInfo.project.use.hasTouch);
      await page.emulateMedia({ reducedMotion });
      await page.addInitScript(
        (value) => localStorage.setItem("theme", value),
        theme,
      );
      await page.goto("/");
      await expect(page.locator("#appStartup")).toHaveCount(0);
      const play = page.getByRole("button", { name: "Play", exact: true });
      const manual = page.getByRole("button", { name: "Manual", exact: true });
      const settings = page.getByRole("button", {
        name: "Settings",
        exact: true,
      });
      const sound = page.getByRole("button", { name: "Turn on sound" });
      await expect(sound).toHaveCSS("opacity", "1");
      // Establish the keyboard selection before checking that a touch drag leaves it alone.
      await play.focus();
      await expect(play).toBeFocused();
      await expect(play).toHaveCSS("background-color", HOME_PRIMARY);
      await expect(manual).toHaveCSS("background-color", HOME_BUTTON);

      const touch = await context.newCDPSession(page);
      try {
        for (const button of [play, settings]) {
          await button.scrollIntoViewIfNeeded();
          const box = (await button.boundingBox())!;
          await touch.send("Input.dispatchTouchEvent", {
            type: "touchStart",
            touchPoints: [
              { x: box.x + box.width / 2, y: box.y + box.height / 2 },
            ],
          });
          await expect(button).toHaveAttribute("data-touch-pressed", "");
          await button.evaluate((element) =>
            Promise.all(
              element.getAnimations().map((animation) => animation.finished),
            ).then(() => undefined),
          );
          await expectReadableText(button);
          await touch.send("Input.dispatchTouchEvent", {
            type: "touchCancel",
            touchPoints: [],
          });
        }
        await manual.scrollIntoViewIfNeeded();
        const manualBox = (await manual.boundingBox())!;
        expect(manualBox.height).toBeGreaterThanOrEqual(44);
        const point = {
          x: manualBox.x + manualBox.width / 2,
          y: manualBox.y + manualBox.height / 2,
        };
        await touch.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [point],
        });
        await expect(manual).toHaveCSS("background-color", "rgb(52, 62, 73)");
        await expect(manual.locator(".MuiTouchRipple-root")).toBeHidden();
        if (reducedMotion === "reduce") {
          await expect(manual).toHaveCSS("transform", "none");
          expect(
            await manual.evaluate((element) =>
              getComputedStyle(element)
                .transitionDuration.split(",")
                .every((duration) => parseFloat(duration) <= 0.001),
            ),
          ).toBe(true);
        } else {
          await expect(manual).not.toHaveCSS("transform", "none");
        }
        await touch.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: point.x + 3, y: point.y }],
        });
        await expect(play).toBeFocused();
        await touch.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: manualBox.x - 20, y: point.y }],
        });
        await expect(manual).toHaveCSS("background-color", HOME_BUTTON);
        await touch.send("Input.dispatchTouchEvent", {
          type: "touchCancel",
          touchPoints: [],
        });
        await expect(manual).toHaveCSS("background-color", HOME_BUTTON);
        await expect(manual).toHaveCSS("transform", "none");
        await expect(play).toHaveCSS("background-color", HOME_PRIMARY);
      } finally {
        await touch.detach();
      }

      await settings.tap();
      await expect(
        page.getByRole("heading", { name: "Settings", exact: true }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Back", exact: true }).tap();
      await expect(play).toBeFocused();
      await expect(settings).toHaveCSS("background-color", HOME_BUTTON);
      await expect(play).toHaveCSS("background-color", HOME_PRIMARY);

      // A physical keyboard on a touch device immediately restores selection feedback.
      await page.keyboard.press("ArrowDown");
      await expect(
        page.getByRole("button", { name: /^(Resume )?tutorial$/i }),
      ).toBeFocused();
      await page.keyboard.press("ArrowDown");
      const friends = page.getByRole("button", {
        name: "Play online",
        exact: true,
      });
      if (await friends.isVisible()) {
        await expect(friends).toBeFocused();
        await page.keyboard.press("ArrowDown");
      }
      await expect(settings).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(sound).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(manual).toBeFocused();
      await expect(manual).toHaveCSS("outline-style", "solid");
      await expect(play).toHaveCSS("background-color", HOME_PRIMARY);
      await expect(play).toHaveCSS("outline-style", "none");
      await page.keyboard.press("ArrowUp");
      await expect(sound).toBeFocused();
      await page.keyboard.press("ArrowUp");
      await expect(settings).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(
        page.getByRole("heading", { name: "Settings", exact: true }),
      ).toBeVisible();
    });
  }
});

// The catalog shares cardList, whose responsive padding must not add a gutter here.
test("catalog and manual preserve spacing across responsive scales", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.clear();
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Choose a game" }),
  ).toBeVisible();
  // The catalog stays flush while the general card spacing scales with the viewport.
  const originalViewport = page.viewportSize()!;
  for (const viewport of [
    { width: 360, height: 640 },
    { width: 699, height: 900 },
    { width: 700, height: 900 },
    { width: 1299, height: 900 },
    { width: 1300, height: 900 },
    { width: 1440, height: 900 },
    { width: 390, height: 1024 },
    { width: 390, height: 1025 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(page.locator(".missionList")).toHaveCSS("padding-top", "0px");
    await page
      .getByRole("button", { name: "View Deep Freeze details" })
      .click({ trial: true });
  }
  await page.setViewportSize(originalViewport);

  // The Manual keeps its root flush and scales the first content gutter instead.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("button", { name: "Manual", exact: true }).click();
  for (const [width, height, margin] of [
    [360, 640, "7.2px"],
    [700, 900, "12.8125px"],
    [1440, 900, "8px"],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(page.locator("#manual")).toHaveCSS("padding-top", "0px");
    await expect(page.locator("#manual > :first-child")).toHaveCSS(
      "margin-top",
      margin,
    );
  }
});

test.describe(() => {
  test(`footer icons join the arrow-key loop with visible selection in ${theme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(
      (value) => localStorage.setItem("theme", value),
      theme,
    );
    await page.goto("/");
    await expect(page.locator("#appStartup")).toHaveCount(0);
    await page.evaluate(() =>
      window.dispatchEvent(
        new Event("beforeinstallprompt", { cancelable: true }),
      ),
    );
    const footer = page.locator(".mainMenuFooter");
    await expect(
      footer.getByRole("button", { name: "Install app" }),
    ).toBeVisible();
    const actions = page.locator("#menuCard button, #menuCard a[href]");
    const count = await actions.count();
    const footerActions = footer.locator("button,a[href]");
    await expect(footerActions).toHaveCount(6);
    for (const action of await footerActions.all()) {
      const bounds = (await action.boundingBox())!;
      expect(bounds.width).toBeGreaterThanOrEqual(44);
      expect(bounds.height).toBeGreaterThanOrEqual(44);
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(
        page.viewportSize()!.width,
      );
    }
    const play = page.getByRole("button", { name: "Play", exact: true });
    // Play is the first home control, so it is the loop's starting point.
    await expect(play).toBeFocused();
    await expect(actions.first()).toBeFocused();
    for (const key of ["ArrowDown", "ArrowRight"]) {
      for (let index = 1; index <= count; index++) {
        await page.keyboard.press(key);
        const selected = actions.nth(index % count);
        await expect(selected).toBeFocused();
        await expectFooterTooltip(page, selected);
        await expect(selected).toHaveCSS("outline-style", "solid");
      }
    }
    for (const key of ["ArrowUp", "ArrowLeft"]) {
      for (let index = count - 1; index >= 0; index--) {
        await page.keyboard.press(key);
        await expect(actions.nth(index)).toBeFocused();
        await expectFooterTooltip(page, actions.nth(index));
      }
    }
    await footer.getByRole("button", { name: "Achievements" }).hover();
    await expect(
      footer.getByRole("button", { name: "Achievements" }),
    ).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(
      footer.getByRole("button", { name: "Install app" }),
    ).toBeFocused();
    await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
    await expect(play).toBeFocused();
    await expect(page.getByRole("tooltip")).toHaveCount(0);
  });
});

test("background clicks and returning to the page restore the first home action", async ({
  page,
  context,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const first = page.getByRole("button", { name: "Play", exact: true });
  await expect(first).toBeFocused();
  // The first action stays visibly selected even before focus recovery gets a frame.
  const fallback = await first.evaluate((button) => {
    (document.activeElement as HTMLElement)?.blur();
    return getComputedStyle(button).backgroundColor;
  });
  expect(fallback).not.toBe("rgba(0, 0, 0, 0)");
  await expect(first).toBeFocused();
  await page.getByRole("button", { name: "Settings", exact: true }).hover();
  await page.locator("#logo").click();
  await expect(first).toBeFocused();
  const other = await context.newPage();
  await other.goto("about:blank");
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await page.bringToFront();
  await expect(first).toBeFocused();
  await other.close();
});

// The amber default stays put; losing focus on exit must not flash a new ring.
test("leaving home does not move selection to the top action while fading out", async ({
  page,
}, testInfo) => {
  test.skip(
    !["desktop-chromium", "desktop-1440px"].includes(testInfo.project.name),
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const play = page.getByRole("button", { name: "Play", exact: true });
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await expect(page.locator("#appStartup")).toHaveCount(0);
  await expect(play).toBeFocused();
  await settings.hover();
  await expect(settings).toBeFocused(); // the pointer moved the active button to Settings
  // Capture the exit state in the browser before the outgoing menu can unmount.
  const exitState = await play.evaluateHandle((button) => {
    const screen = button.closest("main")!;
    const state = { inert: false, background: "", outline: "" };
    const observer = new MutationObserver(() => {
      if (!screen.inert) return;
      state.inert = screen.inert;
      state.background = getComputedStyle(button).backgroundColor;
      state.outline = getComputedStyle(button).outlineStyle;
      observer.disconnect();
    });
    observer.observe(screen, { attributes: true, attributeFilter: ["inert"] });
    return state;
  });
  await settings.click();
  // The snapshot remains available even when the test reads it after the fade.
  await expect(page.locator("#menuCard")).toHaveCount(0);
  expect(await exitState.jsonValue()).toEqual({
    inert: true,
    background: HOME_PRIMARY,
    outline: "none",
  });
  await exitState.dispose();
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeVisible();
});

test.describe(() => {
  test(`every footer icon has a consistent readable tooltip in ${theme}`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(
      (value) => localStorage.setItem("theme", value),
      theme,
    );
    await page.goto("/");
    await expect(page.locator("#appStartup")).toHaveCount(0);
    await page.evaluate(() =>
      window.dispatchEvent(
        new Event("beforeinstallprompt", { cancelable: true }),
      ),
    );
    const footer = page.locator(".mainMenuFooter");
    const actions = footer.locator("button,a[href]");
    await expect(actions).toHaveCount(6);
    const styles: Record<string, string>[] = [];
    for (const action of await actions.all()) {
      const name = (await action.getAttribute("aria-label"))!;
      await action.hover();
      const tooltip = page.getByRole("tooltip");
      await expect(tooltip).toHaveText(name);
      await expect(tooltip).toHaveAttribute("data-popper-placement", "top");
      await expect(tooltip).toHaveCSS("pointer-events", "none");
      const surface = tooltip.locator(".mainMenuTooltip");
      expect(await foregroundContrast(surface), name).toBeGreaterThanOrEqual(
        4.5,
      );
      // An immediate label can be visible before Popper's first position update.
      await expect
        .poll(async () => {
          const [tip, button] = await Promise.all([
            tooltip.boundingBox(),
            action.boundingBox(),
          ]);
          return tip && button ? button.y - tip.y - tip.height : -1;
        }, `${name} tooltip clears its icon`)
        .toBeGreaterThanOrEqual(7);
      const bounds = (await tooltip.boundingBox())!;
      const icon = (await action.boundingBox())!;
      expect(bounds.x, name).toBeGreaterThanOrEqual(7);
      expect(bounds.x + bounds.width, name).toBeLessThanOrEqual(
        page.viewportSize()!.width - 7,
      );
      expect(bounds.y, name).toBeGreaterThanOrEqual(0);
      expect(icon.y - bounds.y - bounds.height, name).toBeGreaterThanOrEqual(7);
      expect(icon.y - bounds.y - bounds.height, name).toBeLessThanOrEqual(9);
      styles.push(
        await surface.evaluate((element) => {
          const style = getComputedStyle(element);
          return {
            fontFamily: style.fontFamily,
            fontSize: style.fontSize,
            fontWeight: style.fontWeight,
            lineHeight: style.lineHeight,
            padding: style.padding,
            border: style.border,
            borderRadius: style.borderRadius,
            background: style.backgroundColor,
            color: style.color,
            shadow: style.boxShadow,
          };
        }),
      );
      const capture =
        process.env.REVIEW_SCREENSHOT_DIR &&
        ((info.project.name === "desktop-chromium" &&
          name === "Join the Electrify Discord") ||
          (info.project.name === "mobile-360px" && name === "Manual") ||
          (info.project.name === "mobile-390px" && name === "Share Electrify"));
      if (capture) {
        const first = (await actions.first().boundingBox())!;
        const last = (await actions.last().boundingBox())!;
        const left = Math.max(0, Math.floor(Math.min(first.x, bounds.x) - 8));
        const top = Math.max(0, Math.floor(bounds.y - 8));
        const right = Math.min(
          page.viewportSize()!.width,
          Math.ceil(Math.max(last.x + last.width, bounds.x + bounds.width) + 8),
        );
        const bottom = Math.min(
          page.viewportSize()!.height,
          Math.ceil(last.y + last.height),
        );
        await page.screenshot({
          path: `${process.env.REVIEW_SCREENSHOT_DIR}/tooltip-${theme}-${info.project.name}.png`,
          ...(info.project.name === "desktop-chromium"
            ? {}
            : {
                clip: {
                  x: left,
                  y: top,
                  width: right - left,
                  height: bottom - top,
                },
              }),
          animations: "disabled",
        });
      }
    }
    for (const style of styles) expect(style).toEqual(styles[0]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    const exploreLinks = page
      .getByRole("navigation", { name: "Explore Electrify" })
      .getByRole("link");
    for (const link of await exploreLinks.all()) {
      await page.keyboard.press("ArrowDown");
      await expect(link).toBeFocused();
      await expect(page.getByRole("tooltip")).toHaveCount(0);
    }
    await page.keyboard.press("ArrowDown");
    await expect(
      page.getByRole("button", { name: "Play", exact: true }),
    ).toBeFocused();
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    for (let index = (await exploreLinks.count()) - 1; index >= 0; index--) {
      await page.keyboard.press("ArrowUp");
      await expect(exploreLinks.nth(index)).toBeFocused();
    }
    await page.keyboard.press("ArrowUp");
    await expectFooterTooltip(page, actions.last());
  });
});

test("construction starts on the unchanged valley and finishes once in 20 seconds", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install();
  await pauseBrowserClock(page);
  await page.addInitScript(() => {
    // Record painted landmarks instead of testing the animation's schedule constants.
    const fill = CanvasRenderingContext2D.prototype.fillRect;
    CanvasRenderingContext2D.prototype.fillRect = function (x, y, w, h) {
      if (y === 0 || y === 444 || y === 551 || y === -51 || y === 266) {
        if (this.canvas.closest("#menuCard")) {
          const data = this.canvas.dataset;
          if (x === 0 && y === 0) data.layers = "";
          if (x === 792 && y === 444) data.layers += "quay ";
          if (x === 0 && y === 551 && h === 10) data.layers += "rail ";
          if (x === -57 && y === 0 && w === 114 && h === 8)
            data.layers += "dam ";
          if (x === -4 && y === -51) data.layers += "solar ";
          if (x === 848 && y === 266)
            data.tower = String(this.getTransform().d);
        }
      }
      return fill.call(this, x, y, w, h);
    };
    document.addEventListener("DOMContentLoaded", () => {
      const terrain = document
        .querySelector<HTMLCanvasElement>("#appStartup canvas")
        ?.toDataURL();
      document.addEventListener("electrify-ready", () =>
        queueMicrotask(() => {
          const menu =
            document.querySelector<HTMLCanvasElement>("#menuCard canvas")!;
          menu.dataset.matched = String(menu.toDataURL() === terrain);
        }),
      );
    });
  });
  await page.goto("/?utm_source=homescreen");
  const menu = page.locator("#menuCard canvas");
  await expect(menu).toBeAttached();
  await page.clock.runFor(501);
  await expect(menu).toHaveAttribute("data-matched", "true");
  await expect(menu).toHaveAttribute("data-layers", "");
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeEnabled();
  await page.clock.fastForward(4000);
  await expect(menu).toHaveAttribute("data-layers", "quay ");
  await page.clock.fastForward(4000);
  await expect(menu).toHaveAttribute("data-layers", "quay rail ");
  await page.clock.fastForward(4000);
  await expect(menu).toHaveAttribute("data-layers", "quay rail dam ");
  await page.clock.fastForward(6000);
  await expect(menu).toHaveAttribute("data-layers", /dam solar/);
  const height = Number(await menu.getAttribute("data-tower"));
  expect(height).toBeGreaterThan(0);
  expect(height).toBeLessThan(1);
  await page.clock.fastForward(2100);
  await expect(menu).toHaveAttribute("data-tower", "1");
  await page.setViewportSize({ width: 1200, height: 720 });
  await page.clock.runFor(32);
  await expect(menu).toHaveAttribute("width", "1200");
  await expect(menu).toHaveAttribute("data-layers", /dam solar/);
});

test("the installed launch keeps the valley fixed as infrastructure appears @phone @minimum-phone", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", { value: true });
    // Capture the actual hill outlines in screen coordinates, including the
    // additional translation of the foreground on narrow screens.
    const ellipse = CanvasRenderingContext2D.prototype.ellipse;
    CanvasRenderingContext2D.prototype.ellipse = function (...args) {
      if (this.canvas.closest("#appStartup, #menuCard")) {
        const [x, y, rx, ry] = args;
        const transform = this.getTransform();
        const point = transform.transformPoint({ x, y });
        const { left, top } = this.canvas.getBoundingClientRect();
        const hills = JSON.parse(this.canvas.dataset.hills || "[]");
        hills.push([
          left + point.x,
          top + point.y,
          rx * transform.a,
          ry * transform.d,
        ]);
        this.canvas.dataset.hills = JSON.stringify(hills.slice(-5));
      }
      return ellipse.apply(this, args);
    };
  });
  const { start_url } = await (await page.request.get("/manifest.json")).json();
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/static/js/*.js", async (route) => {
    await held;
    await route.continue();
  });
  const size = page.viewportSize()!;
  const sizes = [size, { width: size.height, height: size.width }];
  const before = [];
  try {
    await page.goto(start_url, { waitUntil: "commit" });
    for (const viewport of sizes) {
      await page.setViewportSize(viewport);
      const layer = page.locator("#appStartup .startupValley");
      await expect(layer).toBeVisible();
      await expect(layer).toHaveAttribute("width", String(viewport.width));
      before.push(await layer.getAttribute("data-hills"));
    }
  } finally {
    release();
  }
  await expect(page.locator("#appStartup")).toHaveCount(0);
  const menu = page.locator("#menuCard canvas");
  for (const viewport of sizes.reverse()) {
    await page.setViewportSize(viewport);
    await expect(menu).toHaveAttribute("width", String(viewport.width));
    const expected = before.pop();
    expect(expected).toBeTruthy();
    await expect(menu).toHaveAttribute("data-hills", expected!);
  }
});

test("valley circles stay round across viewport changes", async ({ page }) => {
  // Measure the painted axes before clouds, mountains or the menu obscure them.
  await page.addInitScript(() => {
    const arc = CanvasRenderingContext2D.prototype.arc;
    CanvasRenderingContext2D.prototype.arc = function (...args) {
      if (this.canvas.closest("#menuCard")) {
        const { a, b, c, d } = this.getTransform();
        const ratio = Math.hypot(a, c) / Math.hypot(b, d);
        const data = this.canvas.dataset;
        if (data.frameWidth !== String(this.canvas.width)) {
          data.frameWidth = String(this.canvas.width);
          data.distortion = "0";
        }
        data.distortion = String(
          Math.max(Number(data.distortion), Math.abs(1 - ratio)),
        );
      }
      return arc.apply(this, args);
    };
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const valley = page.locator("#menuCard canvas[aria-hidden=true]");
  for (const [width, height] of [
    [360, 800],
    [1280, 720],
    [1920, 600],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(valley).toHaveAttribute("data-frame-width", String(width));
    expect
      .soft(Number(await valley.getAttribute("data-distortion")), String(width))
      .toBeLessThan(0.00001);
  }
});

test("the quay supports the last waterfront towers on ultrawide screens", async ({
  page,
}) => {
  await page.setViewportSize({ width: 2304, height: 720 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const valley = page.locator("#menuCard canvas[aria-hidden=true]");
  await expect(valley).toHaveAttribute("width", "2304");
  const overhang = await valley.evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext("2d")!;
    // At noon the waterfront towers and quay are dark against the lake.
    const edge = (y: number) => {
      const row = ctx.getImageData(0, y, canvas.width, 1).data;
      for (let x = 2000; x >= 0; x--) if (row[4 * x + 1] < 150) return x;
      return -1;
    };
    return edge(443) - edge(448);
  });
  expect(overhang).toBeLessThanOrEqual(0);
});
