import { expect, type Locator } from "@playwright/test";

export async function expectFleetRowColumns(fleet: Locator, row: Locator) {
  const plant = fleet.locator(".facilityRow:has(.facilityDragHandle)").first();
  for (const [plantSelector, rowSelector] of [
    [".facilityRowIcon", ".transmissionListIcon"],
    [".facilityText", ".facilityText"],
  ]) {
    const [plantBox, rowBox] = await Promise.all([
      plant.locator(plantSelector).boundingBox(),
      row.locator(rowSelector).boundingBox(),
    ]);
    expect.soft(rowBox!.x, rowSelector).toBeCloseTo(plantBox!.x, 0);
  }
}
