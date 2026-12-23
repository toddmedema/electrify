import type { TerritoryTileDefinition } from "../../data/TerritoryTiles";

/** The crossing needs a single ocean hex between downtown and the Marin shore.
 * Anchor it to the city because shared regional boards can move the origin. */
export function goldenGateCrossing(tiles: readonly TerritoryTileDefinition[]) {
  const city = tiles.find(
    (tile) => !tile.city?.municipal && tile.city?.name === "San Francisco",
  );
  if (!city) return;
  const north = (steps: number) =>
    tiles.find((tile) => tile.q === city.q && tile.r === city.r - steps);
  const water = north(1);
  const shore = north(2);
  if (
    water?.terrain === "ocean" &&
    water.landmarkCity === city.city?.name &&
    shore &&
    !["ocean", "river", "lake"].includes(shore.terrain)
  )
    return { city: city.id, water: water.id };
}
