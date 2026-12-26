import path from "path";
import { expectSignInButtonsToFit, openSavedGames } from "./layout";
import { expect, Page, test, TestInfo } from "./fixtures";
import { editSavedGame, readSavedGame, readSaveRecords } from "./save-fixture";

// Exercise the real invitation on a fresh device, without the gameplay fixture's dismissal.
test.use({ showCloudSaveInvitation: true });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("audioEnabled", "false"));
});

async function startGame(page: Page) {
  await page.goto("/?scenario=101");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await expect.poll(async () => (await readSaveRecords(page)).length).toBe(1);
}

async function checkDialogLayout(page: Page, name: string, info: TestInfo) {
  const dialog = page.getByRole("dialog", { name, exact: true });
  const bounds = (await dialog.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height + 1);
  expect(
    await dialog.evaluate(
      (element) => element.scrollWidth - element.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
  for (const button of await dialog.getByRole("button").all()) {
    const buttonBounds = (await button.boundingBox())!;
    expect(buttonBounds.height).toBeGreaterThanOrEqual(
      info.project.use.hasTouch ? 44 : 40,
    );
    expect(buttonBounds.x + buttonBounds.width).toBeLessThanOrEqual(
      bounds.x + bounds.width + 1,
    );
  }
}

/** Dispatch a cloud sync result into the running app, as the sync service would. */
async function setSaveLibrary(page: Page, payload: Record<string, unknown>) {
  await page.evaluate((payload) => {
    type FixtureStore = {
      dispatch(action: { type: string; payload: unknown }): void;
      getState(): unknown;
    };
    type Fiber = {
      return: Fiber | null;
      memoizedProps?: { store?: FixtureStore };
    };
    // Read the Redux Provider already mounted by React. Development-only webpack module IDs
    // disappear in a minified production build; no test hook is added to the shipped app.
    const element = document.querySelector("#root")?.firstElementChild;
    if (!element) throw new Error("The app has not mounted");
    const key = Object.keys(element).find((name) =>
      name.startsWith("__reactFiber$"),
    );
    let fiber = key ? (element as unknown as Record<string, Fiber>)[key] : null;
    while (fiber) {
      const store = fiber.memoizedProps?.store;
      if (
        typeof store?.dispatch === "function" &&
        typeof store.getState === "function"
      ) {
        store.dispatch({ type: "saves/sessionChanged", payload });
        return;
      }
      fiber = fiber.return;
    }
    throw new Error("Could not find the mounted Redux Provider");
  }, payload);
}

async function screenshot(
  page: Page,
  info: TestInfo,
  name: string,
  parkMouse = true,
) {
  if (!process.env.REVIEW_SCREENSHOT_DIR) return;
  if (parkMouse) await page.mouse.move(0, 0);
  await page.screenshot({
    path: path.join(process.env.REVIEW_SCREENSHOT_DIR, name),
    animations: "disabled",
  });
}

for (const theme of ["dark"] as const) {
  test(`cloud status sits beside the title and explains itself in ${theme} @phone`, async ({
    page,
  }, info) => {
    await page.addInitScript((mode) => {
      localStorage.setItem("theme", mode);
      localStorage.setItem("electrify-cloud-save-prompt-seen", "true");
    }, theme);
    await startGame(page);
    await openSavedGames(page);
    const touch = !!info.project.use.hasTouch;
    const title = page.getByRole("heading", {
      name: "Saved games",
      exact: true,
    });
    for (const [cloudState, label, message] of [
      ["synced", "Cloud backup up to date", "Cloud backup up to date."],
      ["syncing", "Syncing cloud backup", "Syncing cloud backup."],
      ["offline", "Cloud backup offline", "You're offline."],
      ["failed", "Cloud backup couldn't finish", "Some saves couldn't sync."],
    ] as const) {
      await setSaveLibrary(page, {
        cloudUid: "review-fixture",
        cloudState,
        cloudError:
          cloudState === "failed"
            ? "Some saves couldn't sync. Your device copies are still available. We'll retry automatically."
            : undefined,
      });
      const icon = page.getByRole("button", { name: label, exact: true });
      await expect(icon).toBeVisible();
      const titleBox = (await title.boundingBox())!;
      const iconBox = (await icon.boundingBox())!;
      expect(iconBox.x).toBeGreaterThanOrEqual(titleBox.x + titleBox.width - 1);
      expect(
        Math.abs(
          iconBox.y + iconBox.height / 2 - (titleBox.y + titleBox.height / 2),
        ),
      ).toBeLessThanOrEqual(4);
      expect(iconBox.height).toBeGreaterThanOrEqual(touch ? 44 : 40);
      expect(iconBox.x + iconBox.width).toBeLessThanOrEqual(
        page.viewportSize()!.width,
      );
      // Routine state is only in the header; a failure is also announced
      await expect(page.locator(".savedGames").getByText(message)).toHaveCount(
        0,
      );
      const preview = page.getByRole("tooltip");
      if (!touch) {
        // A resting mouse previews the explanation without pinning anything
        await icon.hover();
        await expect(preview).toContainText(message);
        if (cloudState === "synced" || cloudState === "failed")
          await screenshot(
            page,
            info,
            `cloud-status-${cloudState}-hover-${info.project.name}-${theme}.png`,
            false,
          );
        await icon.click();
      } else {
        await icon.tap();
      }
      const popover = page.getByRole("dialog", { name: label });
      await expect(popover).toContainText(message);
      await expect(preview).toHaveCount(0);
      const box = (await popover.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      // The card hangs just below the header rather than across its divider
      expect(box.y).toBeGreaterThanOrEqual(iconBox.y + iconBox.height);
      await expect(
        popover.getByRole("button", { name: "Retry now", exact: true }),
      ).toHaveCount(cloudState === "failed" ? 1 : 0);
      await screenshot(
        page,
        info,
        `cloud-status-${cloudState}-${info.project.name}-${theme}.png`,
      );
      await page.keyboard.press("Escape");
      await expect(popover).toBeHidden();
      // Focus returns to the glyph without the preview popping straight back up
      await expect(icon).toBeFocused();
      await page.waitForTimeout(400);
      await expect(preview).toHaveCount(0);
      await icon.blur();
      // The preview waits for the mouse to leave the glyph before it can open again
      if (!touch) await page.mouse.move(0, 0);
    }
  });

  test(`incompatible backups stay separate from playable device saves in ${theme}`, async ({
    page,
  }, info) => {
    await page.addInitScript((mode) => {
      localStorage.setItem("theme", mode);
      localStorage.setItem("electrify-cloud-save-prompt-seen", "true");
    }, theme);
    await startGame(page);
    await openSavedGames(page);
    const before = (await readSaveRecords(page)).map(
      (entry) => entry.metadata.id,
    );
    // Seed the real view with a known sync result. Jest covers transport, account
    // changes and reconciliation; this fixture checks layout without a live account.
    await setSaveLibrary(page, {
      cloudUid: "review-fixture",
      cloudState: "synced",
      incompatibleCloudSaves: [
        { id: "austin", version: "1", code: "incompatible" },
        { id: "pittsburgh", version: "1", code: "unsupported" },
      ],
    });
    const older = page.getByRole("alert").filter({ hasText: "older format" });
    await expect(older).toBeVisible();
    await expect(older.getByRole("button")).toHaveCount(1);
    const remove = older.getByRole("button", {
      name: "Delete backup for Backup pittsburgh",
      exact: true,
    });
    const deviceRecords = await readSaveRecords(page);
    await remove.click();
    const confirmation = page.getByRole("dialog", {
      name: "Delete cloud backup?",
    });
    await expect(confirmation).toContainText("Backup pittsburgh");
    await confirmation.getByRole("button", { name: "Cancel" }).click();
    await expect(confirmation).toBeHidden();
    await expect(remove).toBeEnabled();
    expect(await readSaveRecords(page)).toEqual(deviceRecords);
    expect(
      await older.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    const warning = page
      .getByRole("alert")
      .filter({ hasText: "Some backups need the latest version" });
    await expect(warning).toContainText("Some backups need the latest version");
    await expect(warning).toContainText("safe in your account");
    await expect(
      warning.getByRole("button", { name: "Refresh to update" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Retry cloud backup" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Load", exact: true }),
    ).toBeEnabled();
    for (const button of await warning.getByRole("button").all()) {
      const bounds = (await button.boundingBox())!;
      expect(bounds.height).toBeGreaterThanOrEqual(
        info.project.use.hasTouch ? 44 : 40,
      );
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(
        page.viewportSize()!.width + 1,
      );
    }
    expect(
      await warning.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    expect(
      (await readSaveRecords(page)).map((entry) => entry.metadata.id),
    ).toEqual(before);
    if (
      info.project.name === "desktop-chromium" ||
      info.project.name === "mobile-390px"
    )
      await screenshot(
        page,
        info,
        `refresh-to-update-${info.project.name}-${theme}.png`,
      );
  });

  test(`the cloud invitation is optional, once per device, and fits in ${theme}`, async ({
    page,
  }, info) => {
    await page.addInitScript(
      (mode) => localStorage.setItem("theme", mode),
      theme,
    );
    await startGame(page);
    const invitation = page.getByRole("dialog", {
      name: "Back up your saves to the cloud",
    });
    await expect(invitation).toBeHidden();
    await expect(page.locator("#appbar:visible .saveStatus")).toHaveCount(0);
    await page.getByRole("button", { name: "menu", exact: true }).click();
    const gameMenu = page.getByRole("dialog", { name: "Game menu" });
    await expect(gameMenu.getByRole("button", { name: /Rename/ })).toHaveCount(
      0,
    );
    await gameMenu
      .getByRole("button", { name: "Save & Quit", exact: true })
      .click();
    await expect(invitation).toBeVisible();
    await expectSignInButtonsToFit(invitation);
    await expect(invitation).toContainText("even offline");
    await expect(invitation).toContainText("sign in later from Saved games");
    await checkDialogLayout(page, "Back up your saves to the cloud", info);
    await screenshot(
      page,
      info,
      `cloud-invitation-${info.project.name}-${theme}.png`,
    );
    await invitation
      .getByRole("button", { name: "Continue without syncing", exact: true })
      .click();
    await expect(invitation).toBeHidden();
    const originalId = (await readSaveRecords(page))[0].metadata.id;
    const primary = page.getByRole("region", { name: "Primary actions" });
    const expectedActions = ["Continue", "Play", "Tutorial", "Saves"];
    if (
      await primary
        .getByRole("button", { name: "Play online", exact: true })
        .isVisible()
    )
      expectedActions.push("Play online");
    await expect(primary.getByRole("button")).toHaveText(expectedActions);
    await expect(
      primary.getByRole("button", { name: "Saves", exact: true }),
    ).toHaveClass(/MuiButton-text/);
    if (info.project.name === "mobile-390px") {
      await screenshot(page, info, "main-menu-mobile-dark.png");
    }
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await openSavedGames(page);
    await expect(
      page.getByText(
        "Saves stay on this device. Sign in for cloud backup and access on other devices.",
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Sign in with Google", exact: true }),
    ).toBeVisible();
    await expectSignInButtonsToFit(page);
    await expect(page.getByLabel("Save game file")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Import", exact: true }),
    ).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.locator("#appbar:visible")).toBeVisible();
    await expect(invitation).toBeHidden();
    expect((await readSaveRecords(page))[0].metadata.id).toBe(originalId);
  });

  test(`sharing explains the snapshot and account requirement in ${theme}`, async ({
    page,
  }, info) => {
    await page.addInitScript((mode) => {
      localStorage.setItem("theme", mode);
      localStorage.setItem("electrify-cloud-save-prompt-seen", "true");
    }, theme);
    await startGame(page);
    await openSavedGames(page);
    const records = await readSaveRecords(page);
    await page
      .locator("article.saveEntry")
      .getByRole("button", { name: /^Actions for/ })
      .click();
    await expect(
      page.getByRole("menuitem", { name: "Export", exact: true }),
    ).toHaveCount(0);
    await page.getByRole("menuitem", { name: "Share", exact: true }).click();
    const sharing = page.getByRole("dialog", { name: "Share a frozen copy" });
    await expect(sharing).toContainText("Your later changes won't affect it");
    await expect(sharing).toContainText(
      "expires after a year without being opened",
    );
    await expect(sharing).toContainText("No account is needed to open it");
    await expectSignInButtonsToFit(sharing);
    await expect(
      sharing.getByRole("button", { name: "Sign in with Google", exact: true }),
    ).toBeEnabled();
    await checkDialogLayout(page, "Share a frozen copy", info);
    const close = sharing.getByRole("button", { name: "Close", exact: true });
    const providers = sharing.getByRole("group", { name: "Sign in" });
    const providerBounds = (await providers.boundingBox())!;
    expect((await close.boundingBox())!.y).toBeGreaterThanOrEqual(
      providerBounds.y + providerBounds.height,
    );
    if (info.project.name === "mobile-390px") {
      await screenshot(page, info, "share-save-mobile-dark.png");
    }
    await close.click();
    await expect(sharing).toBeHidden();
    expect(
      (await readSaveRecords(page)).map((entry) => entry.metadata.id),
    ).toEqual(records.map((entry) => entry.metadata.id));
  });
}

test("an invalid shared link is explained and closing keeps other URL parameters", async ({
  page,
}, info) => {
  await page.goto("/?game=invalid!&scenario=101");
  const shared = page.getByRole("dialog", { name: "Shared game", exact: true });
  await expect(shared).toBeVisible();
  await expect(shared.getByRole("alert")).toHaveText(
    "This share link is invalid.",
  );
  await checkDialogLayout(page, "Shared game", info);
  await shared.getByRole("button", { name: "Close", exact: true }).click();
  await expect(shared).toBeHidden();
  expect(new URL(page.url()).searchParams.has("game")).toBe(false);
  expect(new URL(page.url()).searchParams.get("scenario")).toBe("101");
  expect(await readSaveRecords(page)).toHaveLength(0);
});

test("Settings leaves saved games in the main menu", async ({ page }, info) => {
  await page.addInitScript(() =>
    localStorage.setItem("electrify-cloud-save-prompt-seen", "true"),
  );
  await startGame(page);
  await page.goto("/");
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  if (info.project.use.hasTouch) await settings.tap();
  else await settings.click();
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Game data", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Manage saves", exact: true }),
  ).toHaveCount(0);
  await screenshot(page, info, `settings-${info.project.name}.png`);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("button", { name: "Saves", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Saved games", exact: true }),
  ).toBeVisible();
});
