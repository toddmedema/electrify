import { expect, Page } from "@playwright/test";

/** Wait for the lazy desktop input runtime before dispatching its first native frame. */
export async function waitForDesktopInput(page: Page): Promise<void> {
  await expect(page.locator("html")).toHaveAttribute(
    "data-mock-input-context",
    "Menu",
  );
}

/** The caller installs the clock before loading; keep return focus pending for a body key. */
export async function exitSettingsWithBodyArrow(page: Page): Promise<void> {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await page.keyboard.press("Escape");
  // Hover can focus a control revealed beneath the pointer. Wait for the menu,
  // not a particular selection, while the exit and return-focus timers are paused.
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await expect(page.locator("main[inert] #gameCard")).toHaveCount(1);
  // Native state can finish loading and refocus the initial menu after a bare blur.
  // Hold this fixture's background precondition only until the real arrow is dispatched.
  await page.evaluate(() => {
    const blur = () => (document.activeElement as HTMLElement)?.blur();
    document.addEventListener("focusin", blur, true);
    document.addEventListener(
      "keydown",
      () => document.removeEventListener("focusin", blur, true),
      { capture: true, once: true },
    );
    blur();
  });
  await expect(page.locator("body")).toBeFocused();
  await page.keyboard.press("ArrowUp");
}

export async function openSettingsWithKeyboard(page: Page): Promise<void> {
  // The menu can briefly focus Play before the startup overlay locks input.
  // Don't begin until the actual handoff restores an interactive menu.
  await expect(page.locator("#appStartup")).toHaveCount(0);
  const start = page.getByRole("button", {
    name: "Play",
    exact: true,
  });
  await expect(start).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(
    page.getByRole("button", { name: "Tutorial", exact: true }),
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

  const mods = page.getByRole("button", { name: "Mods", exact: true });
  if (await mods.isVisible()) {
    await expect(mods).toBeFocused();
    await page.keyboard.press("ArrowDown");
  }
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await expect(settings).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeVisible();
}

/** The same keyboard-only journey runs in Chromium and the packaged game. */
export async function verifyMenuKeyboard(
  page: Page,
  target: "web" | "desktop",
): Promise<void> {
  await openSettingsWithKeyboard(page);
  const fullscreen =
    target === "desktop"
      ? page.getByRole("switch", { name: "Fullscreen", exact: true })
      : undefined;
  // Arrow and Tab traversal skip the native control until display state arrives.
  if (fullscreen) await expect(fullscreen).toBeEnabled();

  const appearance = page.getByRole("group", {
    name: "Appearance",
    exact: true,
  });
  const system = appearance.getByRole("button", {
    name: "System",
    exact: true,
  });
  const light = appearance.getByRole("button", { name: "Light", exact: true });
  await expect(system).toBeFocused();
  await expect(system).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ArrowRight");
  await expect(light).toBeFocused();
  // Moving the cursor doesn't silently change a preference; Enter confirms it.
  await expect(system).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Enter");
  await expect(light).toHaveAttribute("aria-pressed", "true");

  await page.keyboard.press("ArrowDown");
  const graphics = page.getByRole("group", {
    name: "Graphics quality",
    exact: true,
  });
  const low = graphics.getByRole("button", { name: "Low", exact: true });
  const high = graphics.getByRole("button", { name: "High", exact: true });
  const startsHigh = (await high.getAttribute("aria-pressed")) === "true";
  const [selectedGraphics, otherGraphics] = startsHigh
    ? [high, low]
    : [low, high];
  await expect(selectedGraphics).toBeFocused();
  await page.keyboard.press(startsHigh ? "ArrowLeft" : "ArrowRight");
  await expect(otherGraphics).toBeFocused();
  await expect(selectedGraphics).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Enter");
  await expect(otherGraphics).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press(startsHigh ? "ArrowRight" : "ArrowLeft");
  await expect(selectedGraphics).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(selectedGraphics).toHaveAttribute("aria-pressed", "true");

  await page.keyboard.press("ArrowDown");
  await expect(
    page.getByRole("switch", { name: "Reduce motion", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("ArrowDown");
  const scale = page.getByRole("combobox", {
    name: "Interface scale",
    exact: true,
  });
  await expect(scale).toBeFocused();
  await expect(scale).toHaveValue("1");
  // Arrow keys carry focus on past a dropdown, and back, instead of opening or changing it;
  // Enter, Space and a controller's A open it.
  const advanced = page.getByRole("button", {
    name: "Advanced display",
    exact: true,
  });
  await page.keyboard.press("ArrowDown");
  if (fullscreen) {
    await expect(fullscreen).toBeFocused();
    await expect(scale).toHaveValue("1");
    await page.keyboard.press("ArrowDown");
    const resolution = page.getByRole("combobox", {
      name: "Resolution",
      exact: true,
    });
    if (await resolution.isVisible()) {
      await expect(resolution).toBeFocused();
      await page.keyboard.press("ArrowDown");
    }
  }
  await expect(advanced).toBeFocused();
  await expect(scale).toHaveValue("1");
  await page.keyboard.press("ArrowUp");
  for (
    let i = 0;
    i < 4 && !(await scale.evaluate((el) => el === document.activeElement));
    i++
  ) {
    await page.keyboard.press("ArrowUp");
  }
  await expect(scale).toBeFocused();
  await expect(scale).toHaveValue("1");
  // Native typeahead works with both desktop popups and mobile pickers; Tab commits the choice.
  await page.keyboard.type("125%");
  await page.keyboard.press("Tab");
  await expect(scale).toHaveValue("1.25");
  await expect(page.locator("html")).toHaveCSS("font-size", "20px");
  await page.keyboard.press("Shift+Tab");
  await expect(scale).toBeFocused();
  await page.keyboard.type("100%");
  await page.keyboard.press("Tab");
  await expect(scale).toHaveValue("1");
  await expect(page.locator("html")).toHaveCSS("font-size", "16px");
  if (fullscreen) await expect(fullscreen).toBeFocused();
  else await expect(advanced).toBeFocused();
  // The desktop renderer can expose additional display controls before Sound.
  const sound = page.getByRole("switch", { name: "Sound", exact: true });
  for (
    let i = 0;
    i < 8 && !(await sound.evaluate((el) => el === document.activeElement));
    i++
  ) {
    await page.keyboard.press("Tab");
  }
  await expect(sound).toBeFocused();
  await expect(sound).not.toBeChecked();
  await page.keyboard.press("Enter");
  await expect(sound).toBeChecked();
  await page.keyboard.press("ArrowDown");
  const music = page.getByRole("slider", { name: "Music volume", exact: true });
  await expect(music).toBeFocused();
  await expect(music).toHaveAttribute("aria-valuenow", "50");
  await page.keyboard.press("ArrowRight");
  await expect(music).toHaveAttribute("aria-valuenow", "51");
  await expect(music).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("slider", { name: "Effects volume", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");

  const start = page.getByRole("button", {
    name: "Play",
    exact: true,
  });
  await expect(start).toBeVisible();
  await expect(start).toBeFocused();
  const tutorials = page.getByRole("button", {
    name: "Tutorial",
    exact: true,
  });
  await page.keyboard.press("ArrowDown");
  await expect(tutorials).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(start).toBeFocused();
  // Up wraps from the first action to the final menu control, including Explore links.
  const last = page.locator("#menuCard button,#menuCard a[href]").last();
  await page.keyboard.press("ArrowUp");
  await expect(last).toBeFocused();
  await page.keyboard.press("ArrowDown");

  await expect(start).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Choose a game", exact: true }),
  ).toBeVisible();
}
