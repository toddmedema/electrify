import "../Store";
import { sharedRegionalProjection } from "../data/RegionalProjection";
import { serialize } from "node:v8";
import { isCityTerrain } from "../helpers/CityTerrain";
import { HEX_NEIGHBORS } from "../helpers/HexNeighbors";
import {
  multiplayerTerritoryProjection,
  multiplayerTerritoryTiles,
  multiplayerTerritoryViews,
} from "../helpers/MultiplayerTerritory";
import { COOP_TEST_SPEC, coopSeats } from "../testing/MultiplayerFixtures";
import { getSimLocation, loadSimData } from "../testing/SimData";
import { newMatchSpec } from "./WorkerProtocol";
import { createWorld } from "./World";

test.each([
  ["SJU", "SantoDomingo"],
  ["Surabaya", "Denpasar"],
  ["Denpasar", "Surabaya"],
  ["Queenstown", "Christchurch"],
])(
  "%s and %s get connected co-op openings in their shared geography",
  (host, guest) => {
    const location = getSimLocation(host)!;
    const locations = [location, getSimLocation(guest)!];
    for (const city of locations) loadSimData(city.id);
    const spec = newMatchSpec(
      {
        ...COOP_TEST_SPEC,
        customScenario: {
          ...COOP_TEST_SPEC.customScenario!,
          locationId: host,
          location,
          seed: 931,
        },
      },
      2,
      locations,
    );
    const { grids } = createWorld(
      spec,
      coopSeats(2),
      "opening-capacity",
      "epoch",
    );
    const board = multiplayerTerritoryTiles(grids[0]);
    // A view can cross a structured-clone boundary without carrying projection functions.
    expect(() => serialize(multiplayerTerritoryViews(grids[0]))).not.toThrow();
    const tileAt = new Map(board.map((tile) => [tile.id, tile]));
    const allocated = new Set();
    for (const grid of grids) {
      // These openings need the finer retry. Test a point away from the shared center.
      const point = { q: 1, r: 0 };
      expect(multiplayerTerritoryProjection(grid)?.coordinates(point)).toEqual(
        sharedRegionalProjection(locations, 4).coordinates(point),
      );
      const territory = grid.multiplayer!.territorial!;
      const occupied = new Set(grid.facilities.map(({ tileId }) => tileId));
      const owned = new Set(territory.startingTileIds);
      expect(tileAt.get(territory.homeTileId)?.city?.name).toBeDefined();
      const connected = new Set([territory.homeTileId]);
      for (const id of connected) {
        const { q, r } = tileAt.get(id)!;
        for (const [dq, dr] of HEX_NEIGHBORS) {
          const adjacent = `frontier:${q + dq}:${r + dr}` as const;
          if (owned.has(adjacent)) connected.add(adjacent);
        }
      }
      expect(connected).toEqual(owned);
      for (const id of owned) {
        expect(allocated.has(id)).toBe(false);
        allocated.add(id);
      }
      const vacantLand = territory.startingTileIds.filter((id) => {
        const tile = tileAt.get(id)!;
        return (
          !occupied.has(id) &&
          tile.siteKind === "general" &&
          (isCityTerrain(tile) ||
            !["river", "lake", "ocean"].includes(tile.terrain))
        );
      });
      expect(vacantLand.length).toBeGreaterThanOrEqual(2);
    }
  },
);
