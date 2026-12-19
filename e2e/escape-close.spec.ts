import path from "path";
import { readSavedGame } from "./save-fixture";
import { expect, Locator, Page, test } from "./fixtures";

test.setTimeout(90_000);
test.use({ actionTimeout: 12_000 });

// Observe the outgoing card before closing it, so even a fast browser cannot miss the
// animation. Keep the result on the persistent transition group after the card unmounts.
async function observeExit(screen: Locator): Promise<void> {
  await screen.evaluate((element) => {
    const card = element.closest("main")!;
    const group = card.parentElement!;
    delete group.dataset.exitProperty;
    delete group.dataset.exitTransform;
    const observer = new MutationObserver(() => {
      if (
        !Array.from(card.classList).some((name) =>
          name.endsWith("-exit-active"),
        )
      )
        return;
      const style = getComputedStyle(card);
      group.dataset.exitProperty = style.transitionProperty;
      group.dataset.exitTransform = style.transform;
      observer.disconnect();
    });
    observer.observe(card, { attributes: true, attributeFilter: ["class"] });
  });
}

async function expectBuildClosed(page: Page): Promise<void> {
  await expect(page.locator(".buildFacilities")).toHaveCount(0);
  await expect(page.locator("#mapPane")).toBeVisible();
  await expect(page.locator("main.base_main")).toHaveCount(1);
}

for (const theme of ["dark"] as const) {
  test(`Escape matches Close across every build category in ${theme}`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await page.goto("/?scenario=111");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    await expect(page.locator("#mapPane")).toBeVisible();
    await expect(page.locator("main.base_main")).toHaveCount(1);
    await page.keyboard.press("0");

    for (const { category, from, open } of [
      { category: "Generators", from: "w", open: "g" },
      { category: "Storage", from: "r", open: "Shift+s" },
      { category: "Generators", from: "q", open: "g" },
    ]) {
      for (const close of ["button", "Escape"]) {
        await page.keyboard.press(from);
        await expect(page.locator("main.base_main")).toHaveCount(1);
        await page.keyboard.press(open);
        const catalog = page.locator(".buildFacilities");
        await expect(catalog).toBeVisible();
        await expect(page.locator("main.base_main")).toHaveCount(1);
        // Exercise replacement history as well as opening the category directly.
        await catalog
          .getByRole("tab", { name: "Storage", exact: true })
          .click();
        await catalog.getByRole("tab", { name: category, exact: true }).click();
        await expect(
          catalog.getByRole("tab", { name: category, exact: true }),
        ).toHaveAttribute("aria-selected", "true");

        const shots = process.env.REVIEW_SCREENSHOT_DIR;
        if (
          shots &&
          category === "Generators" &&
          close === "Escape" &&
          testInfo.project.name === "mobile-390px"
        ) {
          await page.screenshot({
            animations: "disabled",
            path: path.join(
              shots,
              `build-${testInfo.project.name}-${theme}.png`,
            ),
          });
        }

        if (close === "button") {
          await page
            .getByRole("button", { name: "Close Build", exact: true })
            .click();
        } else {
          // Escape also works when a capacity slider has retained keyboard focus.
          const slider = catalog.getByRole("slider").first();
          if (await slider.count()) await slider.focus();
          else
            await catalog
              .getByRole("tab", { name: category, exact: true })
              .focus();
          await page.keyboard.press("Escape");
        }
        await expectBuildClosed(page);
      }
    }
  });
}

test("Escape closes the site picker and dismisses catalogue help before closing Build", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem("audioEnabled", "false");
  });
  await page.goto("/?scenario=111");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await expect(page.locator("#mapPane")).toBeVisible();
  await expect(page.locator("main.base_main")).toHaveCount(1);
  await page.keyboard.press("g");
  const catalog = page.locator(".buildFacilities");
  await expect(catalog).toBeVisible();
  await expect(page.locator("main.base_main")).toHaveCount(1);
  await catalog
    .locator('button[aria-label^="Select site for"]:enabled')
    .first()
    .click();
  const purchase = page.getByRole("dialog");
  await expect(purchase).toBeVisible();
  const layers = page.getByRole("button", { name: "Map layers", exact: true });
  await layers.focus();
  await expect(layers).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(purchase).toHaveCount(0);
  await expect(catalog).toHaveCount(0);
  const build = page.getByRole("button", { name: "Build", exact: true });
  await expect(build).toBeFocused();
  await expect(build).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("g");
  await expect(catalog).toBeVisible();

  const firstOption = catalog.locator(".buildOption").first();
  await firstOption.getByRole("button", { name: /^Show .* details$/ }).click();
  await firstOption
    .getByRole("button", { name: /^What is / })
    .first()
    .click();
  const help = page.getByRole("dialog", { name: "Manual help" });
  await expect(help).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(help).toHaveCount(0);
  // The hotkey guard remains active until the popover's exit transition unmounts it.
  await expect(page.locator('[data-manual-help="true"]')).toHaveCount(0);
  await expect(
    page.getByRole("dialog", { name: "Manual preview", exact: true }),
  ).toHaveCount(0);
  await expect(catalog).toBeVisible();

  await catalog.getByRole("tab", { name: "Generators", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expectBuildClosed(page);
  await expect(build).toBeFocused();
  await expect(build).toHaveCSS("outline-style", "solid");
});

test("Escape matches Back for Manual, Settings, and Saved games", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem("audioEnabled", "false");
  });
  await page.goto("/?scenario=111");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await expect(page.locator("#mapPane")).toBeVisible();
  await expect(page.locator("main.base_main")).toHaveCount(1);
  await page.keyboard.press("0");

  for (const title of ["Manual", "Settings", "Saved games"]) {
    for (const close of ["Back", "Escape"]) {
      await page.keyboard.press("e");
      await expect(page.locator("main.base_main")).toHaveCount(1);
      await page.locator(".gameMenuButton").click();
      await page
        .getByRole("dialog", { name: "Game menu" })
        .getByRole("button", { name: title, exact: true })
        .click();
      const heading = page.getByRole("heading", { name: title, exact: true });
      await expect(heading).toBeVisible();
      await expect(page.locator("main.base_main")).toHaveCount(1);
      await observeExit(heading);
      if (close === "Back")
        await page.getByRole("button", { name: "Back", exact: true }).click();
      else {
        if (title === "Manual")
          await page
            .getByRole("textbox", { name: "Search the manual" })
            .focus();
        await page.keyboard.press("Escape");
      }
      await expect(page.locator(".cardTransitions")).toHaveAttribute(
        "data-exit-property",
        "opacity",
      );
      await expect(page.locator(".cardTransitions")).toHaveAttribute(
        "data-exit-transform",
        "none",
      );
      await expect(heading).toHaveCount(0);
      await expect(page.locator("main.base_main")).toHaveCount(1);
      await expect(page.locator(".gameMenuButton")).toBeVisible();
    }
  }
});

test("Escape returns from main menu pages without starting a game", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("audioEnabled", "false");
    localStorage.setItem(
      "plays",
      JSON.stringify({
        plays: [{ scenarioId: 0, timesPlayed: 1, date: new Date().toString() }],
      }),
    );
  });
  await page.goto("/");
  for (const [button, title] of [
    ["Manual", "Manual"],
    ["Settings", "Settings"],
    ["Achievements", "Achievements"],
    ["Play", "Choose a game"],
  ]) {
    await page.getByRole("button", { name: button, exact: true }).click();
    await expect(
      page.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    // Exercise the global fallback even on pages that also handle Escape on their controls.
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    if (title === "Manual")
      await page.getByRole("textbox", { name: "Search the manual" }).focus();
    await page.keyboard.press("Escape");
    await expect(page.locator("#menuCard")).toBeVisible();
    await expect(page.locator(".screenPage")).toHaveCount(0);
  }
  await page.goto("/?scenario=103");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await expect.poll(async () => Boolean(await readSavedGame(page))).toBe(true);
  await page.goto("/");
  await page.getByRole("button", { name: "Saves", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Saved games", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#menuCard")).toBeVisible();
  await expect(page.locator(".screenPage")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator("#menuCard")).toBeVisible();
});

test("Escape opens the center game menu when nothing is selected and closes it", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem("audioEnabled", "false");
  });
  await page.goto("/?scenario=111");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await expect(page.locator("#mapPane")).toBeVisible();
  await expect(page.locator("main.base_main")).toHaveCount(1);
  await page.keyboard.press("0");
  for (const online of [true, false]) {
    await page.evaluate((connected) => {
      // Exercise both menu layouts independently of the host's network status.
      Object.defineProperty(navigator, "onLine", {
        configurable: true,
        value: connected,
      });
      window.dispatchEvent(new Event(connected ? "online" : "offline"));
      (document.activeElement as HTMLElement | null)?.blur();
    }, online);
    await page.keyboard.press("Escape");
    const menu = page.getByRole("dialog", { name: "Game menu" });
    await expect(menu).toBeVisible();
    await expect(menu).toHaveCSS("transform", "none");
    const notice = menu.getByText("Offline: saving to this device only", {
      exact: true,
    });
    if (online) await expect(notice).toHaveCount(0);
    else await expect(notice).toBeVisible();
    await expect(menu.locator(".pauseMenuWordmark")).toBeVisible();
    const fit = await menu.evaluate((dialog) => {
      const buttons = Array.from(dialog.querySelectorAll("button"));
      const dialogBox = dialog.getBoundingClientRect();
      const union = buttons.reduce(
        (bounds, button) => {
          const box = button.getBoundingClientRect();
          return {
            top: Math.min(bounds.top, box.top),
            left: Math.min(bounds.left, box.left),
            right: Math.max(bounds.right, box.right),
            bottom: Math.max(bounds.bottom, box.bottom),
          };
        },
        { top: Infinity, left: Infinity, right: 0, bottom: 0 },
      );
      const message = dialog
        .querySelector(".pauseMenuOffline")
        ?.getBoundingClientRect();
      // The wordmark precedes both the optional offline notice and the actions.
      const logo = dialog
        .querySelector(".pauseMenuWordmark")!
        .getBoundingClientRect();
      return {
        logoGap: (message?.top ?? union.top) - logo.bottom,
        logoWidth: logo.width,
        logoHeight: logo.height,
        noticeGap: message ? union.top - message.bottom : null,
        noticeHeight: message?.height,
        dialogHeight: dialogBox.height,
        buttonHeight: union.bottom - union.top,
        count: buttons.length,
        widthGap: dialogBox.width - (union.right - union.left),
        heightGap: dialogBox.height - (union.bottom - logo.top),
      };
    });
    await test.info().attach(online ? "online menu" : "offline menu", {
      body: JSON.stringify(fit),
      contentType: "application/json",
    });
    expect(fit.logoWidth).toBeCloseTo(144, 1);
    expect(fit.logoHeight).toBeCloseTo(33.6, 1);
    if (online && test.info().project.name === "desktop-chromium")
      await menu.screenshot({ path: test.info().outputPath("pause-menu.png") });
    expect(fit.logoGap).toBeCloseTo(8, 1);
    if (!online) expect(fit.noticeGap).toBeCloseTo(8, 1);
    expect(fit.count).toBeGreaterThan(1);
    // 16px of padding on each side, plus the dialog border. Extra actions add height only.
    expect(fit.widthGap).toBeGreaterThanOrEqual(24);
    expect(fit.widthGap).toBeLessThanOrEqual(40);
    expect(fit.heightGap).toBeGreaterThanOrEqual(24);
    expect(fit.heightGap).toBeLessThanOrEqual(40);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(page.locator("#mapPane")).toBeVisible();
  }
});
