import type { TerritoryTileDefinition } from "../data/TerritoryTiles";
import type { TerrainType } from "../Types";
import {
  FIRE_SPREAD_MINUTES,
  wildfireFront,
} from "../helpers/TerritoryWildfire";

function testTile(
  q: number,
  r: number,
  terrain: TerrainType,
): TerritoryTileDefinition {
  return {
    id: `parcel-1:site-${q + r * 10}`,
    q,
    r,
    terrain,
    territoryId: "parcel-1",
    siteKind: "open-land",
    maxPeakW: 1,
  };
}

it.each(["plains", "lake", "river", "ocean", "city", "settlement"] as const)(
  "never jumps over a %s firebreak",
  (terrain) => {
    const origin = testTile(0, 0, "forest");
    const middle = testTile(
      1,
      0,
      terrain === "settlement" ? "forest" : terrain,
    );
    const firebreak =
      terrain === "settlement"
        ? {
            id: middle.id,
            territoryId: middle.territoryId,
            terrain: middle.terrain,
            q: middle.q,
            r: middle.r,
            city: { size: "small" as const },
          }
        : middle;
    const mountain = testTile(2, 0, "mountain");
    const hill = testTile(0, 1, "hills");
    const board = [origin, firebreak, mountain, hill];
    expect(wildfireFront(board, origin, 0, 3)).toEqual([
      { tileId: origin.id, ignitesMinute: 0 },
      { tileId: hill.id, ignitesMinute: FIRE_SPREAD_MINUTES },
    ]);
    expect(wildfireFront([...board].reverse(), origin, 0, 3)).toEqual(
      wildfireFront(board, origin, 0, 3),
    );
  },
);
