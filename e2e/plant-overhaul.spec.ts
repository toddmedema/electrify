import { expect, test } from "./fixtures";
import {
  openFleet,
  returnToTerritoryMap,
  selectTerritoryMapTile,
  openFacilityInspectorDetails,
} from "./layout";
import { expectDialogToFit } from "./dialog-layout";
import { reviewScreenshot } from "./review-screenshot";
import { readSavedGame, waitForSavedGame } from "./save-fixture";
import { regionalMapViews } from "../src/helpers/RegionalMap";
import { loadSimData } from "../src/testing/SimData";

test("an aging coal plant runs at half capacity during its planned retrofit", async ({
  page,
}, info) => {
  await page.addInitScript(() => localStorage.setItem("audioEnabled", "false"));
  await page.goto("/?scenario=102");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await openFleet(page);
  const fleet = page.locator(".facilities:visible");
  const opening = await waitForSavedGame(
    page,
    (game) =>
      game.scenarioId === 102 && game.facilities.some((f) => f.peakW === 200e6),
    "Opening fleet saved",
  );
  const plant = opening!.facilities.find((f) => f.peakW === 200e6)!;
  const row = fleet.locator(`.facilityRow[data-facility-id="${plant.id}"]`);
  await row.locator(".facilityDisclosure").click();
  await row.getByRole("button", { name: /^Retrofit/ }).click();
  const review = page.getByRole("dialog", { name: "Retrofit Coal?" });
  await expectDialogToFit(review);
  await expect(review).toContainText("50% of normal capacity");
  await expect(review).toContainText("one month");
  await expect(review).toContainText(
    "Lowest reserve this month without retrofit",
  );
  await reviewScreenshot(review, {
    path: info.outputPath("retrofit-review.png"),
    animations: "disabled",
  });
  await review.getByRole("button", { name: /^Pay / }).click();
  await expect(review).toHaveCount(0);
  await expect(
    row.getByRole("button", { name: "Cancel retrofit of Coal" }),
  ).toBeVisible();
  await expect(row.getByRole("button", { name: "Sell Coal" })).toHaveCount(0);
  // The row's state and time left stay whole at every width.
  await expect
    .poll(() =>
      row
        .locator(".facilityStatusDetail")
        .evaluate((detail) => detail.scrollWidth - detail.clientWidth),
    )
    .toBeLessThanOrEqual(0);
  await expect
    .poll(
      async () =>
        (await readSavedGame(page))?.facilities.find((f) => f.id === plant.id)
          ?.upgradeInProgress?.upgrade,
    )
    .toBe("renewal");
  const paid = await readSavedGame(page);
  expect(paid!.facilities.find((f) => f.id === plant.id)?.renewal).toEqual(
    plant.renewal,
  );
  await reviewScreenshot(row, {
    path: info.outputPath("retrofit-running.png"),
    animations: "disabled",
  });
  // The map and fleet use the same staged project and cancel action.
  loadSimData(opening.location);
  const tile = regionalMapViews(opening).find(
    (view) => view.operatingFacility?.id === plant.id,
  )!.tile;
  await returnToTerritoryMap(page);
  await selectTerritoryMapTile(page, tile);
  const inspector = page.getByRole("dialog", { name: "Coal", exact: true });
  await expect(
    inspector.getByRole("button", { name: "Cancel retrofit of Coal" }),
  ).toBeVisible();
  await openFacilityInspectorDetails(inspector);
  await expect(inspector).toContainText("50% capacity when running");
  await reviewScreenshot(inspector, {
    path: info.outputPath("retrofit-map.png"),
    animations: "disabled",
  });
  await inspector
    .getByRole("button", { name: "Cancel retrofit of Coal" })
    .click();
  await expect(
    inspector.getByRole("button", { name: /^Retrofit/ }),
  ).toBeVisible();
  // The cancel button is gone, so focus moves to a control that stays.
  await expect(
    inspector.getByRole("button", { name: "Details", exact: true }),
  ).toBeFocused();
  await expect
    .poll(
      async () =>
        (await readSavedGame(page))?.facilities.find((f) => f.id === plant.id)
          ?.upgradeInProgress,
    )
    .toBeUndefined();
});
