import type { TerritoryTileDefinition } from "../data/TerritoryTiles";

type TerrainTile = Pick<
  TerritoryTileDefinition,
  "terrain" | "urbanRiver" | "city" | "passageOnly" | "bankedWater"
>;

export function isCityMarinePassage(tile: TerrainTile | undefined): boolean {
  return tile?.terrain === "ocean" && tile.passageOnly === true && !!tile.city;
}

export function isCityRiver(tile: TerrainTile | undefined): boolean {
  return tile?.terrain === "river" && tile.urbanRiver === true;
}

export function isCityTerrain(tile: TerrainTile | undefined): boolean {
  return (
    tile?.terrain === "city" ||
    isCityRiver(tile) ||
    isCityMarinePassage(tile) ||
    (tile?.terrain === "lake" && !!tile.bankedWater && !!tile.city)
  );
}
