import { riverProjectPlacement } from "./CityRiverBank";
import { getTerrainModel } from "./TerrainModels";

test("fits a dry project plot when several river channels share one city tile", () => {
  const river = getTerrainModel("river", { ports: [0, 1, 2, 3, 4, 5] });
  expect(
    riverProjectPlacement(river, {
      west: -0.3,
      east: 0.3,
      north: -0.3,
      south: 0.3,
    }),
  ).toBeDefined();
});
