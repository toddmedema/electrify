import "../Store";
import { COOP_TEST_SPEC, coopSeats } from "../testing/MultiplayerFixtures";
import { getSimLocation, loadSimData, simCities } from "../testing/SimData";
import { tileFitsFacility } from "../helpers/TerritoryTiles";
import { multiplayerTerritoryTile } from "../helpers/MultiplayerTerritory";
import { createWorld } from "./World";
import { newMatchSpec } from "./WorkerProtocol";

// Every shared board is a different draw, so scan the cities whose opening landmark is a
// power plant and check where each seat's plant is placed.
it.each([
  ["Copenhagen", 2],
  ["Copenhagen", 4],
  ["BurlingtonVT", 2],
  ["BurlingtonVT", 3],
  ["Manama", 2],
  ["Vienna", 3],
  ["Cleveland", 3],
  ["Anchorage", 2],
  ["CAMountains", 2],
  ["CAMountains", 3],
])(
  "sites %s's landmark plant on ground that can host it with %i seats",
  (id, count) => {
    loadSimData(id);
    try {
      const spec = newMatchSpec(
        {
          ...COOP_TEST_SPEC,
          customScenario: {
            ...COOP_TEST_SPEC.customScenario!,
            locationId: id,
            location: getSimLocation(id)!,
            startingYear: 2020,
          },
        },
        count,
        simCities(),
      );
      const world = createWorld(spec, coopSeats(count), "landmark", "epoch");
      const plants = world.grids.flatMap((grid) =>
        grid.facilities
          .filter(
            (f) =>
              f.startingAssetId?.startsWith("landmark-") ||
              f.startingAssetId === "scenario-116-champlain-mcneil",
          )
          .map((f) => ({ grid, f })),
      );
      expect(plants.length).toBeGreaterThan(0);
      for (const { grid, f } of plants) {
        const tile = multiplayerTerritoryTile(grid, f.tileId!)!;
        expect({
          plant: f.name,
          terrain: tile.terrain,
          fits: tileFitsFacility(tile, f),
        }).toMatchObject({ fits: true });
      }
    } finally {
      loadSimData("SF");
    }
  },
);
