import path from "node:path";
import { expect, test } from "./fixtures";
import { openFleet } from "./layout";
import { reviewScreenshot } from "./review-screenshot";
import {
  exitSettingsWithBodyArrow,
  openSettingsWithKeyboard,
  verifyMenuKeyboard,
} from "./menu-keyboard";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("menu-keyboard-seeded")) return;
    sessionStorage.setItem("menu-keyboard-seeded", "true");
    localStorage.clear();
    localStorage.setItem("theme", "system");
    localStorage.setItem("audioEnabled", "false");
    localStorage.setItem("musicVolume", "0.5");
    localStorage.setItem("soundEffectsVolume", "0.5");
  });
});

test("main menu and settings work entirely with the keyboard", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#appStartup")).toHaveCount(0);
  await verifyMenuKeyboard(page, "web");
});

test("Space activates Play", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#appStartup")).toHaveCount(0);
  const start = page.getByRole("button", {
    name: "Play",
    exact: true,
  });
  await start.focus();
  await expect(start).toBeFocused();
  await page.keyboard.press("Space");
  await expect(
    page.getByRole("heading", { name: "Choose a game", exact: true }),
  ).toBeVisible();
});

test("interface scale persists and scales controls with text at every display height", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const scale = page.getByRole("combobox", {
    name: "Interface scale",
    exact: true,
  });
  await expect(scale.getByRole("option")).toHaveText([
    "100%",
    "125%",
    "150%",
    "175%",
    "200%",
  ]);
  const standardHeight = await scale.evaluate(
    (element) => element.getBoundingClientRect().height,
  );
  await scale.selectOption("1.5");
  await expect(page.locator("html")).toHaveCSS("font-size", "24px");
  const enlargedHeight = await scale.evaluate(
    (element) => element.getBoundingClientRect().height,
  );
  expect(enlargedHeight / standardHeight).toBeCloseTo(1.5, 1);
  const originalViewport = page.viewportSize()!;
  for (const height of [1080, 2160]) {
    await page.setViewportSize({ ...originalViewport, height });
    await expect(page.locator("html")).toHaveCSS("font-size", "24px");
  }
  await page.reload();
  await expect(page.locator("html")).toHaveCSS("font-size", "24px");
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeVisible();
  await expect(scale).toHaveValue("1.5");
  await scale.selectOption("2");
  await expect(page.locator("html")).toHaveCSS("font-size", "32px");
  await page.setViewportSize(originalViewport);
  await expect(scale).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
});

for (const theme of ["dark"] as const) {
  test(`scaled location picker stacks until both columns fit in ${theme}`, async ({
    page,
  }) => {
    await page.addInitScript((mode) => {
      localStorage.setItem("interfaceScale", "2");
      localStorage.setItem("theme", mode);
      localStorage.setItem(
        "plays",
        JSON.stringify({
          plays: [
            { scenarioId: 0, timesPlayed: 1, date: new Date().toString() },
          ],
        }),
      );
    }, theme);
    await page.goto("/");
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await page
      .getByRole("button", { name: "View Custom Game details" })
      .click();
    const picker = page.locator(".locationPicker");
    await expect(picker).toBeVisible();
    const geometry = () =>
      picker.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const map = element.querySelector(".worldMap")!.getBoundingClientRect();
        const details = element
          .querySelector(".locationPickerDetails")!
          .getBoundingClientRect();
        return {
          width: box.width,
          map: { x: map.x, y: map.y, width: map.width },
          details: { x: details.x, y: details.y, width: details.width },
        };
      });
    const originalViewport = page.viewportSize()!;
    for (const width of [originalViewport.width, 700, 1280]) {
      await page.setViewportSize({ width, height: originalViewport.height });
      await expect
        .poll(async () => (await geometry()).map.width)
        .toBeGreaterThanOrEqual(width - 100);
      const current = await geometry();
      expect(current.map.width).toBeCloseTo(current.width, 0);
      expect(current.details.width).toBeCloseTo(current.width, 0);
      expect(current.map.y).toBeGreaterThan(current.details.y);
    }
    await page.setViewportSize({ width: 1920, height: 1080 });
    // The full one-rem column gap at the chosen scale, minus rounding tolerance.
    await expect
      .poll(async () => {
        const current = await geometry();
        return current.details.x - current.map.x - current.map.width;
      })
      .toBeGreaterThanOrEqual(31);
    const wide = await geometry();
    expect(wide.map.width).toBeGreaterThanOrEqual(960);
    expect(wide.details.width).toBeGreaterThanOrEqual(640);
    await expect(page.locator("html")).toHaveCSS("font-size", "32px");
  });
}

test("Space toggles Sound", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const sound = page.getByRole("switch", { name: "Sound", exact: true });
  await sound.focus();
  await expect(sound).toBeFocused();
  await expect(sound).not.toBeChecked();
  await page.keyboard.press("Space");
  await expect(sound).toBeChecked();
  await page.keyboard.press("Space");
  await expect(sound).not.toBeChecked();
});

test("screen-edge padding persists independently and reaches dialogs at every scale", async ({
  page,
}, info) => {
  await page.goto("/");
  const frame = page.locator(".appFrame");
  await expect(frame).toHaveCSS("padding-left", "0px");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const advanced = page.getByRole("button", {
    name: "Advanced display",
    exact: true,
  });
  const padding = page.getByRole("group", {
    name: "Screen-edge padding",
    exact: true,
  });
  await expect(advanced).toHaveAttribute("aria-expanded", "false");
  // The accordion keeps the controls mounted. Check the element itself while it is
  // excluded from role queries, then locate it by its accessible role after opening.
  const collapsedPadding = page.getByLabel("Screen-edge padding", {
    exact: true,
  });
  await expect(collapsedPadding).toBeAttached();
  await expect(collapsedPadding).toBeHidden();
  await advanced.click();
  await expect(advanced).toHaveAttribute("aria-expanded", "true");
  await expect(padding).toBeVisible();
  for (const name of ["0%", "2%", "4%"]) {
    await expect(
      padding.getByRole("button", { name, exact: true }),
    ).toBeVisible();
  }
  await expect(
    padding.getByRole("button", { name: "0%", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await padding.getByRole("button", { name: "4%", exact: true }).click();
  const viewport = page.viewportSize()!;
  const margin = Math.ceil(Math.min(viewport.width, viewport.height) * 0.04);
  await expect(frame).toHaveCSS("padding-left", `${margin}px`);
  await expect(frame).toHaveCSS("padding-top", `${margin}px`);
  await page.reload();
  await expect(frame).toHaveCSS("padding-left", `${margin}px`);
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Advanced display", exact: true })
    .click();
  await expect(
    padding.getByRole("button", { name: "4%", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const scale = page.getByRole("combobox", {
    name: "Interface scale",
    exact: true,
  });
  await expect(
    page.getByRole("group", { name: "Workspace", exact: true }),
  ).toHaveCount(0);
  await expect(scale).toBeVisible();
  await expect(scale).toHaveValue("1");
  await scale.selectOption("1.5");
  await expect(frame).toHaveCSS("padding-left", `${margin}px`);
  await page
    .getByRole("region", { name: "Display", exact: true })
    .scrollIntoViewIfNeeded();
  await reviewScreenshot(page, {
    path: info.outputPath("display-padding.png"),
    animations: "disabled",
  });
  await scale.selectOption("2");
  await expect(frame).toHaveCSS("padding-left", `${margin}px`);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
  await page
    .getByRole("button", { name: /^\d{2}[a-z]{3,4}\d{2}-\d{4}$/ })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Clear cache and reload?",
    exact: true,
  });
  await expect(dialog).toBeVisible();
  const bounds = (await dialog.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(margin);
  expect(bounds.y).toBeGreaterThanOrEqual(margin);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(
    viewport.width - margin + 1,
  );
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(
    viewport.height - margin + 1,
  );
});

for (const { pointerTarget, deferPlayFocus } of [
  { pointerTarget: null, deferPlayFocus: false },
  { pointerTarget: "Settings", deferPlayFocus: false },
  { pointerTarget: "Manual", deferPlayFocus: false },
  { pointerTarget: null, deferPlayFocus: true },
] as const) {
  test(`a background arrow during Settings exit preserves volume and restores focus${pointerTarget ? ` with the pointer over ${pointerTarget}` : ""}${deferPlayFocus ? " with deferred Play focus" : ""}`, async ({
    page,
  }) => {
    await page.goto("/");
    await page.clock.install();
    await page.reload();
    const settings = page.getByRole("button", {
      name: "Settings",
      exact: true,
    });
    const menuBounds = pointerTarget
      ? await page
          .getByRole("button", { name: pointerTarget, exact: true })
          .boundingBox()
      : null;
    if (pointerTarget) expect(menuBounds).not.toBeNull();
    await settings.click();
    await page.getByRole("switch", { name: "Sound", exact: true }).check();
    const effects = page.getByRole("slider", {
      name: "Effects volume",
      exact: true,
    });
    await effects.focus();
    await effects.press("Home");
    await expect(effects).toHaveAttribute("aria-valuenow", "0");
    if (deferPlayFocus) {
      await page.evaluate(() => {
        // Native startup updates can prevent the entering menu's initial focus from settling.
        // Keep that state until the real background arrow, then allow normal return focus.
        const defer = (event: FocusEvent) => {
          const target = event.target;
          if (
            target instanceof HTMLElement &&
            target.matches("[data-main-action]")
          )
            target.blur();
        };
        const release = (event: KeyboardEvent) => {
          if (event.key !== "ArrowUp") return;
          document.removeEventListener("focusin", defer, true);
          document.removeEventListener("keydown", release, true);
        };
        document.addEventListener("focusin", defer, true);
        document.addEventListener("keydown", release, true);
      });
    }
    // Returning may reveal a menu control beneath a stationary pointer. Hover can
    // select it before the delayed Settings focus restoration.
    if (pointerTarget) {
      await page.mouse.move(
        menuBounds!.x + menuBounds!.width / 2,
        menuBounds!.y + menuBounds!.height / 2,
      );
    }
    await exitSettingsWithBodyArrow(page);
    await page.clock.runFor(1000);
    await expect(
      page.getByRole("button", { name: "Play", exact: true }),
    ).toBeFocused();
    expect(
      await page.evaluate(() => localStorage.getItem("soundEffectsVolume")),
    ).toBe("0");
    await page.clock.resume();
    await page.reload();
    await settings.click();
    await expect(effects).toHaveAttribute("aria-valuenow", "0");
  });
}

test("Space activates game navigation while body Space pauses", async ({
  page,
}) => {
  await page.goto("/?scenario=106");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const speed = page.getByRole("group", { name: "game speed", exact: true });
  await expect(speed).toBeVisible();
  await page.keyboard.press("1");
  const slow = speed.getByRole("button", { name: "slow speed", exact: true });
  const paused = speed.getByRole("button", { name: "pause", exact: true });
  await expect(slow).toHaveAttribute("aria-pressed", "true");
  const events = page.getByRole("button", { name: "Events", exact: true });
  await events.focus();
  await expect(events).toBeFocused();
  await page.keyboard.press("Space");
  await expect(
    page.getByRole("region", { name: "Events", exact: true }),
  ).toBeVisible();
  await expect(slow).toHaveAttribute("aria-pressed", "true");
  await expect(paused).toHaveAttribute("aria-pressed", "false");
  // Blur the tool heading onto the game surface: this Space still owns the global pause.
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect(page.locator("body")).toBeFocused();
  await page.keyboard.press("Space");
  await expect(paused).toHaveAttribute("aria-pressed", "true");
});

test("global shortcuts keep shifted fleet actions and manual typing separate", async ({
  page,
}) => {
  await page.goto("/?scenario=111");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await openFleet(page);
  await page.keyboard.press("0");
  const paused = page
    .getByRole("group", { name: "game speed", exact: true })
    .getByRole("button", { name: "pause", exact: true });
  await expect(paused).toHaveAttribute("aria-pressed", "true");
  const first = page.locator(".facilityRow").first();
  const name = await first.getAttribute("data-facility");
  expect(name).toBeTruthy();
  await first.locator(".facilityDisclosure").click();
  const pausePlant = first.getByRole("button", {
    name: "Pause " + name,
    exact: true,
  });
  const resumePlant = first.getByRole("button", {
    name: "Resume " + name,
    exact: true,
  });
  const notice = page.locator(".gameNotification");
  await expect(pausePlant).toBeVisible();
  await page.keyboard.press("Shift+1");
  await expect(resumePlant).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(paused).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Shift+1");
  await expect(pausePlant).toBeVisible();
  await expect(notice).toHaveCount(0);

  await pausePlant.click();
  await expect(resumePlant).toBeVisible();
  await expect(notice).toHaveCount(0);
  await resumePlant.click();
  await expect(pausePlant).toBeVisible();
  await expect(notice).toHaveCount(0);

  await page.keyboard.press("Shift+/");
  const search = page.getByRole("textbox", {
    name: "Search the manual",
    exact: true,
  });
  await expect(search).toBeVisible();
  await search.pressSequentially("q?123");
  await expect(search).toHaveValue("q?123");
  await search.press("Escape");
  await expect(search).toHaveCount(0);
  await expect(page.locator("#facilitiesPane")).toBeVisible();
  await expect(paused).toHaveAttribute("aria-pressed", "true");
});

test("selection is visible in both themes without horizontal overflow", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeFocused();
  const shots = process.env.REVIEW_SCREENSHOT_DIR;
  if (shots && testInfo.project.name === "desktop-chromium")
    await page.screenshot({
      path: path.join(shots, "menu-selection-light.png"),
      animations: "disabled",
    });
  await openSettingsWithKeyboard(page);
  const appearance = page.getByRole("group", { name: "Appearance" });
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  const dark = appearance.getByRole("button", { name: "Dark", exact: true });
  await expect(dark).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dark).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  if (shots && testInfo.project.name === "mobile-390px")
    await page.screenshot({
      path: path.join(shots, "settings-selection-phone.png"),
      animations: "disabled",
    });
});

test("touch hides button focus rings while inputs and keyboard navigation retain focus indicators @phone", async ({
  page,
}, info) => {
  test.skip(!info.project.use.hasTouch, "Requires actual touch input");
  await page.goto("/");
  const start = page.getByRole("button", {
    name: "Play",
    exact: true,
  });
  await expect(start).toBeFocused();
  await expect(start).toHaveCSS("outline-style", "none");
  await page.getByRole("button", { name: "Settings", exact: true }).tap();
  const system = page.getByRole("button", { name: "System", exact: true });
  await expect(system).toBeFocused();
  await expect(system).toHaveCSS("outline-style", "none");
  await page.keyboard.press("Tab");
  await expect(
    page
      .getByRole("group", { name: "Graphics quality", exact: true })
      .getByRole("button", { pressed: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("switch", { name: "Reduce motion", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  const scale = page.getByRole("combobox", {
    name: "Interface scale",
    exact: true,
  });
  await expect(scale).toBeFocused();
  await expect(scale.locator("..").locator("fieldset")).toHaveCSS(
    "border-width",
    "2px",
  );
  // The outlined native select carries its focus on the fieldset. Continue by Tab
  // to test the separate button ring without replacing normal keyboard navigation.
  for (
    let i = 0;
    i < 8 && (await page.locator("button:focus").count()) === 0;
    i++
  ) {
    await page.keyboard.press("Tab");
  }
  const focusedButton = page.locator("button:focus");
  await expect(focusedButton).toHaveCount(1);
  await expect(focusedButton).toHaveCSS("outline-style", "solid");
  await expect(focusedButton).toHaveCSS("outline-width", "2px");
  await focusedButton.tap();
  await expect(focusedButton).toHaveCSS("outline-style", "none");
  await page.goto("/?dataCenters=1");
  const search = page.getByRole("combobox", {
    name: "Select a city",
    exact: true,
  });
  await search.tap();
  await expect(search).toBeFocused();
  await expect(search).toHaveCSS("outline-style", "none");
  await expect(search.locator("..").locator("fieldset")).toHaveCSS(
    "border-width",
    "2px",
  );
});
