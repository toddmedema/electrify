import "../Store";
import { COOP_TEST_SPEC, coopSeats } from "../testing/MultiplayerFixtures";
import { getSimLocation, loadSimData, simCities } from "../testing/SimData";
import { tileFitsFacility } from "../helpers/TerritoryTiles";
import {
  multiplayerTerritoryTile,
  multiplayerTerritoryTiles,
} from "../helpers/MultiplayerTerritory";
import { compatible, landmarkOffsets } from "../data/LandmarkOffsets";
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
      // A flagged plant parcel is one the map can draw: the scene applies the same
      // setting test beside each city, so a parcel it could not draw stays ordinary.
      const undrawn = world.grids.flatMap((grid) => {
        const tiles = multiplayerTerritoryTiles(grid);
        return tiles
          .filter((t) => t.city)
          .flatMap((home) => {
            const site = landmarkOffsets.get(home.city?.name ?? "");
            const parcel =
              site &&
              tiles.find(
                (t) => t.q === home.q + site[1] && t.r === home.r + site[2],
              );
            return site &&
              parcel?.landmark === "plant" &&
              !parcel.hydroSiteId &&
              !compatible(site[0], parcel, tiles)
              ? [parcel.id]
              : [];
          });
      });
      expect(undrawn).toEqual([]);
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

it("reveals a shared landmark without replacing the reserved parcel", () => {
  loadSimData("Dubai");
  try {
    const spec = newMatchSpec(
      {
        ...COOP_TEST_SPEC,
        customScenario: {
          ...COOP_TEST_SPEC.customScenario!,
          locationId: "Dubai",
          location: getSimLocation("Dubai")!,
          startingYear: 2005,
          seed: 1,
        },
      },
      2,
      simCities(),
    );
    const grid = createWorld(spec, coopSeats(2), "landmark", "epoch").grids[0];
    const later = { ...grid, date: { ...grid.date, year: 2007 } };
    const site = multiplayerTerritoryTiles(later).find(
      (tile) => tile.landmarkCity === "Abu Dhabi",
    )!;
    expect(site.landmark).toBe("protected");
    const before = multiplayerTerritoryTile(grid, site.id)!;
    expect(
      multiplayerTerritoryTiles(grid).some((t) => t.landmarkCity === "Dubai"),
    ).toBe(true);
    expect(before.landmarkCity).toBeUndefined();
    expect(before.landmark).toBe("protected");
    expect(multiplayerTerritoryTile(later, site.id)?.landmarkCity).toBe(
      "Abu Dhabi",
    );
  } finally {
    loadSimData("SF");
  }
});
