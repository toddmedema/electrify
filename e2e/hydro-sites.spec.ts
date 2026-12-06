import { expect, test } from "./fixtures";
import { openBuild, openFleet, reviewBuildProject } from "./layout";
import { readSavedGame, waitForSavedGame } from "./save-fixture";

for (const theme of ["dark"] as const) {
  test(`Hydro whole-site purchase details reflow in ${theme}`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
    }, theme);
    await page.goto("/?scenario=103");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    const build = await openBuild(page);
    await page.getByRole("tab", { name: "Generators", exact: true }).click();
    const hydro = page.locator(".buildOption").filter({
      has: page.getByRole("button", {
        name: "Select site for Hydro",
        exact: true,
      }),
    });
    await expect(
      hydro.getByRole("button", { name: "Select site for Hydro", exact: true }),
    ).toBeEnabled();
    const hydroBefore = (await readSavedGame(page))!.facilities.filter(
      (facility) => facility.name === "Hydro",
    ).length;
    const minimumTarget = testInfo.project.use.hasTouch ? 44 : 40;
    const cashButton = () =>
      page
        .locator(".tileWorkspaceProject:visible")
        .getByRole("button", { name: "Cash", exact: true });

    // Choosing a technology starts a project; the first highlighted site prices it.
    await reviewBuildProject(build, "Hydro");
    await expect(
      page
        .locator(".tileWorkspaceProject")
        .getByRole("table", { name: "Cash and loan comparison" })
        .getByRole("row", { name: /^Due now/ }),
    ).toBeVisible();
    await expect(
      page
        .locator(".tileWorkspaceProject")
        .getByText("Estimated online", { exact: true }),
    ).toBeVisible();
    expect(
      await page
        .locator(".tileWorkspaceProject:visible")
        .first()
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await expect(cashButton()).toBeEnabled();
    const cashBounds = (await cashButton().boundingBox())!;
    expect(cashBounds.height).toBeGreaterThanOrEqual(minimumTarget);
    await page.screenshot({
      path: testInfo.outputPath(`hydro-project-${theme}.png`),
      animations: "disabled",
    });

    await cashButton().click();
    await waitForSavedGame(
      page,
      (game) =>
        game.facilities.filter((facility) => facility.name === "Hydro")
          .length ===
        hydroBefore + 1,
      "the hydro plant is under construction",
    );

    await openFleet(page);
    const plant = page
      .locator(".facilityRow")
      .filter({ has: page.locator(".facilityName", { hasText: /^Hydro$/ }) });
    await plant.locator(".facilityDisclosure").click();
    await plant
      .getByRole("button", { name: "Cancel construction of Hydro" })
      .click();
    await expect(page.getByRole("dialog")).toContainText(/You will receive/);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Cancel construction", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await waitForSavedGame(
      page,
      (game) =>
        game.facilities.filter((facility) => facility.name === "Hydro")
          .length === hydroBefore,
      "the canceled hydro plant is gone",
    );
  });
}
