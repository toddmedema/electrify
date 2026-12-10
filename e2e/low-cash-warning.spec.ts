import path from "path";
import { expect, Page, test } from "./fixtures";
import { editSavedGame, readSavedGame, readSaveRecords } from "./save-fixture";

const TITLE = "Bankruptcy imminent";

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
    const warning = page
      .locator(".gameNotification [data-notification-front]")
      .filter({ hasText: TITLE });
    await expect(warning).toBeVisible();
    await expect(page.getByRole("dialog", { name: TITLE })).toHaveCount(0);
    const button = warning.getByRole("button", {
      name: /^Raise rates [\d.,]+%$/,
    });
    const detail = await warning.locator(".notificationDetail").innerText();
    const rate = Number(detail.match(/New rate ([\d.]+)¢\/kWh/)![1]) / 100;
    await expect(button).toHaveAccessibleDescription(detail);
    await expect(button).toHaveClass(/MuiButton-outlined/);
    const bounds = (await warning.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(
      page.viewportSize()!.width,
    );
    const dismiss = warning.getByRole("button", {
      name: "Dismiss notification",
    });
    const controls = await Promise.all([
      button.boundingBox(),
      dismiss.boundingBox(),
    ]);
    expect(controls[0]!.x + controls[0]!.width).toBeLessThanOrEqual(
      controls[1]!.x,
    );
    for (const box of controls) {
      expect(box!.height).toBeGreaterThanOrEqual(
        info.project.use.hasTouch ? 44 : 40,
      );
    }
    await page.keyboard.press("2");
    await expect(
      page.getByRole("button", { name: "pause", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    if (
      process.env.REVIEW_SCREENSHOT_DIR &&
      info.project.name === "mobile-390px"
    ) {
      await page.mouse.move(0, 0);
      await warning.screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `low-cash-${info.project.name}-${theme}.png`,
        ),
        animations: "disabled",
      });
    }
    await button.click();
    await expect(warning).toHaveCount(0);
    const accepted = (await readSavedGame(page))!;
    expect(accepted.dollarsPerkWh).toBeCloseTo(rate, 10);
    expect(accepted.lowCashWarningMonth).toBe(0);
    await page.goto("/");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.locator("#appbar:visible")).toBeVisible();
    await expect(warning).toHaveCount(0);
  });
}

test("solvent low cash stays quiet and leaves guidance in Finance details", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem("audioEnabled", "false"));
  await prepareLowCash(page, 0.5);
  await expect(page.getByText(TITLE, { exact: true })).toHaveCount(0);
  await expect(page.locator(".gameNotification")).toHaveCount(0);
  await page
    .locator("#appbar:visible")
    .getByRole("button", { name: /^Next month profit forecast / })
    .click();
  const advice = page.getByRole("region", { name: "Cash buffer" });
  await expect(advice).toBeVisible();
  await expect(page.locator(".gameNotification")).toHaveCount(0);
  await expect(advice).toContainText("This month's forecast covers costs.");
  const saved = (await readSavedGame(page))!;
  expect(saved.lowCashWarningMonth).toBeUndefined();
  expect(saved.dollarsPerkWh).toBe(0.5);
});
