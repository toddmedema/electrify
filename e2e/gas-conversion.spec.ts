import { expect, test } from "./fixtures";
import { openFleet } from "./layout";
import { expectDialogToFit } from "./dialog-layout";

for (const theme of ["light"] as const) {
  test(`peaker conversion can be reviewed, purchased and cancelled in ${theme}`, async ({
    page,
  }, info) => {
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await page.goto("/?scenario=104");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    const fleet = page.locator(".facilities:visible");
    await openFleet(page);
    const row = fleet.locator(".facilityRow").filter({
      has: page.locator(".facilityName", { hasText: /^Natural Gas Peaker$/ }),
    });
    await row.locator(".facilityDisclosure").click();
    const actions = row.locator(".facilityActions");
    await expect(row.getByText("Combined-cycle conversion")).toHaveCount(0);
    await expect(row.getByText(/output afterward/)).toHaveCount(0);
    const action = actions.getByRole("button", {
      name: "Convert",
      exact: true,
    });
    const labels = await actions.getByRole("button").allInnerTexts();
    const upgradeIndex = labels.findIndex((label) => label === "Upgrade");
    const convertIndex = labels.findIndex((label) =>
      label.startsWith("Convert"),
    );
    expect(upgradeIndex).toBeGreaterThanOrEqual(0);
    expect(convertIndex).toBeGreaterThan(upgradeIndex);
    await expect(action.locator("svg")).toBeVisible();
    await action.click();
    const dialog = page.getByRole("dialog");
    await expectDialogToFit(dialog);
    await expect(dialog).toContainText("6 months");
    // The conversion retains the starting peaker’s ten years of thermal wear.
    await expect(
      dialog.locator(".decisionImpactFact").filter({ hasText: "Fuel use" }),
    ).toContainText("11.2k → 6.39k Btu/kWh");
    await expect(
      dialog.locator(".decisionImpactFact").filter({ hasText: "Start time" }),
    ).toContainText("10 → 90 minutes");
    await expect(
      dialog
        .locator(".decisionImpactFact")
        .filter({ hasText: "Minimum output" }),
    ).toContainText("50% → 45%");
    await page.screenshot({
      path: info.outputPath("conversion.png"),
      animations: "disabled",
    });
    await dialog.getByRole("button", { name: /^Pay/ }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row).toContainText("combined-cycle generation");
    await row.getByRole("button", { name: /^Cancel upgrade of/ }).click();
    await expect(action).toBeVisible();
  });
}
