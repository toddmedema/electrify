import { expect, test } from "./fixtures";
import {
  openBuild,
  openFleet,
  reviewBuildProject,
  setMapProjectCapacity,
} from "./layout";
import { wToSliderTick } from "../src/helpers/BuildSizing";

for (const theme of ["dark"] as const) {
  test(`Deep Freeze offers permanent construction and retrofit winterization in ${theme}`, async ({
    page,
  }, info) => {
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await page.goto("/?scenario=107");
    await page.getByRole("button", { name: "Beginner", exact: true }).click();
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    for (const name of ["Natural Gas Peaker", "Coal", "Nuclear", "Wind"]) {
      const build = await openBuild(page);
      await setMapProjectCapacity(build, false, String(wToSliderTick(100e6)));
      const dialog = await reviewBuildProject(build, name);
      await expect(dialog).toContainText(/100\s?MW/);
      const option = dialog.getByRole("checkbox", {
        name: /^Cold-weather package/,
      });
      await expect(option).not.toBeChecked();
      await option.check();
      await expect(option).toBeChecked();
      await dialog
        .getByRole("button", { name: "Close project", exact: true })
        .click();
      await expect(dialog).toBeHidden();
    }
    const fleet = await openFleet(page);
    const row = fleet.locator('.facilityRow[data-fuel="Natural Gas"]').first();
    await row.locator(".facilityDisclosure").click();
    await row
      .getByRole("group", { name: "Facility actions" })
      .getByRole("button", { name: "Add cold-weather package", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("90% of capacity available for a month");
    await dialog.getByRole("button", { name: /^Pay \(\$/ }).click();
    await expect(row).toContainText("90% capacity available");
    await expect(
      row.getByRole("img", { name: /installing winterization/ }),
    ).toBeVisible();
    await expect(row.locator(".outputProgressBar")).toBeVisible();
    await page.screenshot({
      path: info.outputPath(`winterization-${theme}.png`),
      animations: "disabled",
    });
  });
}
