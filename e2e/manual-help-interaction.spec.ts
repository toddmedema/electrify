import { expect, Page, test } from "./fixtures";
import { openBuild } from "./layout";
import { selectManualText } from "./manual-selection";

async function openWorkspaceHelp(
  page: Page,
  theme: "light" | "dark" = "light",
) {
  await page.addInitScript((mode) => {
    localStorage.clear();
    localStorage.setItem("theme", mode);
    localStorage.setItem("audioEnabled", "false");
  }, theme);
  await page.goto("/?scenario=111");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const build = await openBuild(page);
  // Once the forecast arrives, reviewable generators can move above this card.
  const option = build.locator('[data-build-option="Oil"]');
  await expect(option).toBeVisible();
  await expect(
    build.getByText("Calculating output and energy costs…", { exact: true }),
  ).toBeHidden();
  await option.getByRole("button", { name: "Show Oil details" }).click();
  const help = option.getByRole("button", { name: "What is build cost?" });
  await expect(help).toBeVisible();
  return { build, help };
}

for (const theme of ["dark"] as const) {
  test(`mouse help cues stay quiet until activated in ${theme}`, async ({
    page,
  }, testInfo) => {
    test.skip(!!testInfo.project.use.hasTouch, "Mouse hover affordance");
    const { build, help } = await openWorkspaceHelp(page, theme);
    const pinned = page.getByRole("dialog", { name: "Manual help" });
    const preview = page.getByRole("dialog", { name: "Manual preview" });
    const row = help.locator(
      "xpath=ancestor::*[contains(@class, 'manual-help-region')][1]",
    );
    await expect(help).toHaveCSS("cursor", "help");
    await expect(row).toHaveCSS("cursor", "help");
    await expect(row).toHaveCSS("background-image", "none");
    await help.hover();
    await expect(row).not.toHaveCSS("background-image", "none");
    await page.waitForTimeout(600);
    await expect(preview).toHaveCount(0);
    await expect(pinned).toHaveCount(0);
    await help.focus();
    await expect(preview).toHaveCount(0);
    await help.press("Enter");
    await expect(pinned).toBeVisible();
    await selectManualText(page, pinned.locator("p").first());
    await selectManualText(page, pinned.getByRole("heading").first());
    await page.keyboard.press("Escape");
    await expect(pinned).toHaveCount(0);
    await expect(help).toBeFocused();
    await expect(build).toBeVisible();
    await help.hover();
    await page.waitForTimeout(600);
    await expect(preview).toHaveCount(0);
    await expect(pinned).toHaveCount(0);
    await help.press("Space");
    await expect(pinned).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(pinned).toHaveCount(0);

    const status = page.getByRole("button", {
      name: /^Current grid status: NOW/,
    });
    await status.click();
    await expect(build).toHaveCount(0);
    const reserveHelp = page.getByRole("button", {
      name: "What is Lowest reserve?",
      exact: true,
    });
    await reserveHelp.click();
    await expect(
      pinned.getByRole("heading", { name: "Lowest reserve", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(pinned).toHaveCount(0);
    await expect(reserveHelp).toBeFocused();
  });
}

test("touch pins manual help and preserves its workspace on dismissal", async ({
  page,
}, testInfo) => {
  test.skip(!testInfo.project.use.hasTouch, "Tap-to-pin is the touch contract");
  const { build, help } = await openWorkspaceHelp(page);
  await help.tap();
  const pinned = page.getByRole("dialog", { name: "Manual help" });
  await expect(pinned).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "Manual preview" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(pinned).toHaveCount(0);
  await expect(build).toBeVisible();
  await expect(help).toBeVisible();
});
