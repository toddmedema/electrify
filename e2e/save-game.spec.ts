import path from "path";
import { openSavedGames } from "./layout";
import { expect, test, Page } from "./fixtures";
import { difficultyLabel } from "../src/Constants";
import { decodeSave } from "../src/SaveEncoding";
import type { SaveGameType } from "../src/Types";
import { copySavedGame, readSavedGame, readSaveRecords } from "./save-fixture";
import { SAVE_DATABASE_NAME } from "../src/SaveRepository";

async function startGame(page: Page) {
  await page.goto("/?scenario=101");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await expect(page.locator("#appbar:visible")).toBeVisible();
  await expect.poll(async () => (await readSaveRecords(page)).length).toBe(1);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("audioEnabled", "false"));
});

test("an independent local copy preserves compact save data and resumes paused", async ({
  page,
}) => {
  await startGame(page);
  await openSavedGames(page);
  const original = (await readSaveRecords(page))[0];
  const originalId = original.metadata.id;
  const wire = original.save as {
    game: { timeline: { shapes: unknown[]; rows: unknown[] } };
  };
  expect(wire.game.timeline.shapes.length).toBeGreaterThan(0);
  expect(wire.game.timeline.rows).toHaveLength(96);
  const exported = decodeSave(original.save) as SaveGameType;
  await copySavedGame(page, originalId);
  await expect(page.locator("article.saveEntry")).toHaveCount(2);
  const records = await readSaveRecords(page);
  const imported = records.find((record) => record.metadata.id !== originalId)!;
  expect(imported.metadata.lastPlayedAt).toBeUndefined();
  const importedRow = page.locator(`[data-save-id="${imported.metadata.id}"]`);
  const load = importedRow.getByRole("button", { name: "Load", exact: true });
  const menu = importedRow.getByRole("button", { name: /^Actions for / });
  const menuBox = (await menu.boundingBox())!;
  const loadBox = (await load.boundingBox())!;
  expect(loadBox.x).toBeGreaterThanOrEqual(menuBox.x + menuBox.width);
  expect(loadBox.y).toBeLessThan(menuBox.y + menuBox.height);
  await load.click();
  await expect(page.locator("#appbar:visible")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "pause", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const restored = (await readSavedGame(page))!;
  expect(restored.date).toEqual(exported.game.date);
  expect(restored.facilities).toEqual(exported.game.facilities);
  expect(restored.timeline).toEqual(exported.game.timeline);
  expect(restored.monthlyHistory).toEqual(exported.game.monthlyHistory);
});

test("a saved game visibly collapses after delete confirmation closes", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await startGame(page);
  await openSavedGames(page);
  const [original] = await readSaveRecords(page);
  const copyId = await copySavedGame(page, original.metadata.id);
  const row = page.locator(`[data-save-id="${copyId}"]`);
  await row.getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Delete saved game?" });
  await row.evaluate((element) => {
    const collapse = element.closest(".MuiCollapse-root")!;
    const expandedHeight = collapse.getBoundingClientRect().height;
    const observe = () => {
      if (!collapse.isConnected) return;
      const height = collapse.getBoundingClientRect().height;
      if (height > 0 && height < expandedHeight) {
        document.body.dataset.saveCollapse = document.querySelector(
          "#delete-save-title",
        )
          ? "obscured"
          : "visible";
      } else requestAnimationFrame(observe);
    };
    requestAnimationFrame(observe);
  });
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(row).toHaveCount(0);
  // A real intermediate height must be visible after the modal exits.
  expect(await page.locator("body").getAttribute("data-save-collapse")).toBe(
    "visible",
  );
});

for (const theme of ["light", "dark"]) {
  test(`save management preserves independent copies and fits in ${theme}`, async ({
    page,
  }, info) => {
    await page.addInitScript(
      (mode) => localStorage.setItem("theme", mode),
      theme,
    );
    await startGame(page);
    await openSavedGames(page);
    const original = (await readSaveRecords(page))[0];
    const originalRow = page.locator(
      `[data-save-id="${original.metadata.id}"]`,
    );
    await expect(originalRow.getByRole("heading")).toHaveText(
      original.metadata.scenarioName,
    );
    const subtitle = originalRow.getByText(
      `${original.metadata.date.month} ${original.metadata.date.year} · ${difficultyLabel(original.metadata.difficulty)} · ${original.metadata.locationName}`,
      { exact: true },
    );
    await expect(subtitle).toBeVisible();
    const titleBounds = (await originalRow.getByRole("heading").boundingBox())!;
    const menuIcon = (await originalRow
      .getByRole("button", { name: /^Actions for/ })
      .locator("svg")
      .boundingBox())!;
    expect
      .soft(
        Math.abs(
          titleBounds.y +
            titleBounds.height / 2 -
            menuIcon.y -
            menuIcon.height / 2,
        ),
      )
      .toBeLessThanOrEqual(1);
    const subtitleBounds = (await subtitle.boundingBox())!;
    expect
      .soft(subtitleBounds.y - titleBounds.y - titleBounds.height)
      .toBeLessThanOrEqual(5);
    const loadBounds = (await originalRow
      .getByRole("button", { name: "Load", exact: true })
      .boundingBox())!;
    expect
      .soft(menuIcon.x + menuIcon.width)
      .toBeGreaterThanOrEqual(loadBounds.x + loadBounds.width - 4);
    expect(
      await subtitle.evaluate((element) => {
        const style = getComputedStyle(element);
        return (
          element.getBoundingClientRect().height <=
          parseFloat(style.lineHeight) + 1
        );
      }),
    ).toBe(true);
    await expect(originalRow.locator("time")).toHaveText(
      `Saved ${new Date(original.metadata.savedAt).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })}`,
    );
    await expect(originalRow).not.toContainText("In progress");
    await expect(page.getByText(/Currently open/)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /^(Return to game|Resume)$/ }),
    ).toHaveCount(0);
    const liveGame = await readSavedGame(page, original.metadata.id);
    await originalRow
      .getByRole("button", { name: "Load", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "menu", exact: true }),
    ).toBeFocused();
    expect(await readSavedGame(page, original.metadata.id)).toEqual(liveGame);
    expect(await readSaveRecords(page)).toHaveLength(1);
    await openSavedGames(page);
    await originalRow.getByRole("button", { name: /^Actions for/ }).click();
    await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
    const rename = page.getByRole("dialog", { name: "Rename saved game" });
    await rename.getByRole("textbox", { name: "Save name" }).fill("   ");
    await rename.getByRole("button", { name: "Rename", exact: true }).click();
    await expect(rename.getByText(/Enter a name/)).toBeVisible();
    const name = "Renewables experiment ⚡ — a longer name for this strategy";
    await rename.getByRole("textbox", { name: "Save name" }).fill(name);
    await rename.getByRole("textbox", { name: "Save name" }).press("Enter");
    const renamedTitle = originalRow.getByRole("heading", {
      name,
      exact: true,
    });
    await expect(renamedTitle).toBeVisible();
    const renamedTitleBounds = (await renamedTitle.boundingBox())!;
    const renamedMenuIcon = (await originalRow
      .getByRole("button", { name: /^Actions for/ })
      .locator("svg")
      .boundingBox())!;
    if (info.project.use.isMobile) {
      expect(renamedTitleBounds.height).toBeGreaterThan(titleBounds.height);
    }
    // Wrapping the title must leave the menu anchored beside its first line.
    expect(
      Math.abs(
        renamedMenuIcon.y - renamedTitleBounds.y - (menuIcon.y - titleBounds.y),
      ),
    ).toBeLessThanOrEqual(1);
    await copySavedGame(page, original.metadata.id);
    await expect(page.locator("article.saveEntry")).toHaveCount(2);
    await expect(
      page.getByRole("textbox", { name: "Search saves" }),
    ).toHaveCount(0);
    const records = await readSaveRecords(page);
    const copy = records.find(
      (record) => record.metadata.id !== original.metadata.id,
    )!;
    const copyRow = page.locator(`[data-save-id="${copy.metadata.id}"]`);
    await copyRow.getByRole("button", { name: /^Actions for/ }).click();
    await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
    await rename
      .getByRole("textbox", { name: "Save name" })
      .fill("Low carbon utility");
    await rename.getByRole("textbox", { name: "Save name" }).press("Enter");
    const extraIds = [
      await copySavedGame(page, original.metadata.id),
      await copySavedGame(page, original.metadata.id),
    ];
    await expect(page.locator("article.saveEntry")).toHaveCount(4);
    const search = page.getByRole("textbox", { name: "Search saves" });
    const searchField = search.locator("..");
    const searchLabel = page
      .locator("label")
      .filter({ hasText: "Search saves" });
    const fieldBounds = (await searchField.boundingBox())!;
    const labelBounds = (await searchLabel.boundingBox())!;
    expect
      .soft(
        Math.abs(
          labelBounds.y +
            labelBounds.height / 2 -
            fieldBounds.y -
            fieldBounds.height / 2,
        ),
      )
      .toBeLessThanOrEqual(1);
    await search.fill("Low carbon");
    await expect(page.locator("article.saveEntry")).toHaveCount(1);
    await page.getByRole("textbox", { name: "Search saves" }).fill("");
    await expect(page.locator("article.saveEntry")).toHaveCount(4);
    if (
      process.env.REVIEW_SCREENSHOT_DIR &&
      ((theme === "light" && info.project.name === "desktop-chromium") ||
        (theme === "dark" && info.project.name === "mobile-390px"))
    ) {
      const dismissNotice = page
        .getByRole("alert")
        .getByRole("button", { name: "Close", exact: true });
      if (await dismissNotice.count()) await dismissNotice.click();
      await page
        .getByRole("heading", { name: "Saved games", exact: true })
        .click();
      await expect(searchLabel).not.toHaveClass(/MuiInputLabel-shrink/);
      await page.mouse.move(0, 0);
      await page.screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `saves-${info.project.name}-${theme}.png`,
        ),
        animations: "disabled",
      });
    }
    for (const id of extraIds) {
      await page
        .locator(`[data-save-id="${id}"]`)
        .getByRole("button", { name: /^Actions for/ })
        .click();
      await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
      await page
        .getByRole("dialog", { name: "Delete saved game?" })
        .getByRole("button", { name: "Delete", exact: true })
        .click();
    }
    await expect(page.locator("article.saveEntry")).toHaveCount(2);
    await expect(
      page.getByRole("textbox", { name: "Search saves" }),
    ).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(1);
    for (const button of await page.locator("article.saveEntry button").all()) {
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(
        info.project.use.hasTouch ? 44 : 40,
      );
    }
    await copyRow.getByRole("button", { name: /^Actions for/ }).click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    const deleting = page.getByRole("dialog", { name: "Delete saved game?" });
    await expect(
      deleting.getByRole("button", { name: "Cancel", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(copyRow).toBeVisible();
    await copyRow.getByRole("button", { name: /^Actions for/ }).click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await deleting.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(copyRow).toHaveCount(0);
    await expect(originalRow).toBeVisible();
    await originalRow.getByRole("button", { name: /^Actions for/ }).click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await deleting.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Continue", exact: true }),
    ).toHaveCount(0);
    await expect.poll(async () => (await readSaveRecords(page)).length).toBe(0);
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Continue", exact: true }),
    ).toHaveCount(0);
  });
}

test("another tab cannot resume the live save", async ({ page, context }) => {
  await startGame(page);
  const original = (await readSaveRecords(page))[0];
  const other = await context.newPage();
  await other.goto("/");
  await other.getByRole("button", { name: "Saves", exact: true }).click();
  await other
    .locator(`[data-save-id="${original.metadata.id}"]`)
    .getByRole("button", { name: "Load", exact: true })
    .click();
  await expect(
    other
      .getByRole("dialog", { name: "Could not open this save" })
      .filter({ hasText: /another tab/ }),
  ).toBeVisible();
  await expect(page.locator("#appbar:visible")).toBeVisible();
  await expect(
    page.locator("#appbar:visible [data-save-state]").first(),
  ).toHaveAttribute("data-save-state", "saved");
  expect((await readSaveRecords(page))[0].metadata.id).toBe(
    original.metadata.id,
  );
});

test("a popup with copied session storage cannot take the writer token after reloading", async ({
  page,
}) => {
  await startGame(page);
  const popupPromise = page.waitForEvent("popup");
  await page.evaluate(() => window.open("/", "_blank"));
  const popup = await popupPromise;
  await popup.waitForLoadState();
  await popup.reload();
  await popup.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(
    popup.getByRole("dialog", { name: "Could not open this save" }),
  ).toContainText("another tab");
  await expect(popup.locator("#appbar:visible")).toHaveCount(0);
  await expect(page.locator("#appbar:visible")).toBeVisible();
});

test("the same tab can reload or navigate home and resume without waiting for lease expiry", async ({
  page,
}) => {
  await startGame(page);
  const original = (await readSaveRecords(page))[0];
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.locator("#appbar:visible")).toBeVisible();
  await page.goto("/");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.locator("#appbar:visible")).toBeVisible();
  expect((await readSaveRecords(page))[0].metadata.id).toBe(
    original.metadata.id,
  );
  expect(await readSaveRecords(page)).toHaveLength(1);
});

test("a blocked delete releases the dialog at six seconds and can be retried", async ({
  page,
}, info) => {
  await page.addInitScript(
    (theme) => localStorage.setItem("theme", theme),
    info.project.name === "mobile-390px" ? "dark" : "light",
  );
  await startGame(page);
  await openSavedGames(page);
  const original = (await readSaveRecords(page))[0];
  const row = page.locator(`[data-save-id="${original.metadata.id}"]`);
  await row.getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  // A real conflicting IndexedDB transaction reproduces an unavailable storage
  // operation without replacing the app's delete API or using the network.
  await page.evaluate(
    (databaseName) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(databaseName);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction(
            ["saves", "payloads", "sessions", "sync"],
            "readwrite",
          );
          const store = tx.objectStore("saves");
          let blocking = true;
          Object.assign(window, {
            releaseDeleteBlocker: () => {
              blocking = false;
            },
          });
          tx.oncomplete = () => db.close();
          tx.onabort = () => db.close();
          const keepBusy = () => {
            const pending = store.get("__delete_blocker__");
            pending.onsuccess = () => {
              if (blocking) keepBusy();
            };
          };
          keepBusy();
          resolve();
        };
      }),
    SAVE_DATABASE_NAME,
  );
  const dialog = page.getByRole("dialog", { name: "Delete saved game?" });
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(
    dialog.getByRole("button", { name: "Deleting…" }),
  ).toBeDisabled();
  const toast = page.getByText(
    "Delete may have failed. Please try again later.",
    { exact: true },
  );
  await expect(toast).toBeVisible({ timeout: 8000 });
  await expect(dialog).toHaveCount(0);
  await expect(
    row.getByRole("button", { name: "Load", exact: true }),
  ).toBeEnabled();
  if (
    process.env.REVIEW_SCREENSHOT_DIR &&
    ["desktop-chromium", "mobile-390px"].includes(info.project.name)
  ) {
    await page.screenshot({
      path: path.join(
        process.env.REVIEW_SCREENSHOT_DIR,
        `delete-timeout-${info.project.name}.png`,
      ),
      animations: "disabled",
    });
  }
  await page.evaluate(() => {
    (
      window as unknown as { releaseDeleteBlocker: () => void }
    ).releaseDeleteBlocker();
  });
  // An aborted queued delete must not run later when storage becomes available.
  await expect.poll(async () => (await readSaveRecords(page)).length).toBe(1);
  await row.getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "No saved games yet" }),
  ).toBeVisible();
});
