import path from "path";
import { expect, Page, test } from "./fixtures";
import { expectDialogToFit } from "./dialog-layout";
import { editSavedGame, readSavedGame, readSaveRecords } from "./save-fixture";

const TITLE = "Low on cash. Raise rates?";

async function prepareLowCash(page: Page, dollarsPerkWh = 0.04) {
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await expect.poll(async () => (await readSaveRecords(page)).length).toBe(1);
  await editSavedGame(page, (save) => {
    save.game.dollarsPerkWh = dollarsPerkWh;
    save.game.timeline[0].cash = 90_000;
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.locator("#appbar:visible")).toBeVisible();
}

for (const theme of ["dark"] as const) {
  test(`cash warning pauses play and applies its exact quote in ${theme}`, async ({
    page,
  }, info) => {
    await page.addInitScript((mode) => {
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await prepareLowCash(page);
    const dialog = page.getByRole("dialog", { name: TITLE });
    await expect(dialog).toBeVisible();
    await expectDialogToFit(dialog);
    const message = await dialog.locator(".MuiDialogContent-root").innerText();
    await expect(dialog).toHaveAccessibleDescription(message);
    expect(message).toMatch(
      /Raise rates to [\d.]+¢\/kWh \(\+[\d.]+%\) to avoid bankruptcy this month\./,
    );
    const rate = Number(message.match(/to ([\d.]+)¢\/kWh/)![1]) / 100;
    for (const button of await dialog.getByRole("button").all()) {
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(
        info.project.use.hasTouch ? 44 : 40,
      );
    }
    // Neither dismissal nor speed shortcuts can bypass the decision.
    await page.keyboard.press("Escape");
    await page.keyboard.press("2");
    await expect(dialog).toBeVisible();
    await expect(
      page.locator('button[aria-label="pause"]').first(),
    ).toHaveAttribute("aria-pressed", "true");
    if (
      process.env.REVIEW_SCREENSHOT_DIR &&
      info.project.name === "mobile-390px"
    ) {
      await page.mouse.move(0, 0);
      await page.screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `low-cash-${info.project.name}-${theme}.png`,
        ),
        animations: "disabled",
      });
    }
    await dialog
      .getByRole("button", { name: "Raise rates", exact: true })
      .click();
    await expect(dialog).not.toBeVisible();
    const accepted = (await readSavedGame(page))!;
    expect(accepted.dollarsPerkWh).toBeCloseTo(rate, 10);
    expect(accepted.lowCashWarningMonth).toBe(0);
    await page.goto("/");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.locator("#appbar:visible")).toBeVisible();
    await expect(dialog).not.toBeVisible();
  });
}

test("solvent low cash stays quiet and leaves guidance in Finance details", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem("audioEnabled", "false"));
  await prepareLowCash(page, 0.5);
  await expect(page.getByRole("dialog", { name: /Low on cash/ })).toHaveCount(
    0,
  );
  await expect(page.locator(".gameNotification")).toHaveCount(0);
  await page
    .locator("#appbar:visible")
    .getByRole("button", { name: /Monthly profit forecast/ })
    .click();
  const advice = page.getByRole("region", { name: "Cash buffer" });
  await expect(advice).toBeVisible();
  await expect(page.locator(".gameNotification")).toHaveCount(0);
  await expect(advice).toContainText("This month's forecast covers costs.");
  const saved = (await readSavedGame(page))!;
  expect(saved.lowCashWarningMonth).toBeUndefined();
  expect(saved.dollarsPerkWh).toBe(0.5);
});
