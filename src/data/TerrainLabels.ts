import type { TerritoryTileDefinition } from "./TerritoryTiles";
import type { TerrainType } from "../Types";
export const TERRAIN_LABELS: Record<TerrainType, string> = {
  plains: "Plains",
  city: "City",
  forest: "Forest",
  hills: "Hills",
  mountain: "Mountain",
  river: "River",
  lake: "Lake",
  ocean: "Ocean",
};

export function terrainLabel(
  tile: Pick<TerritoryTileDefinition, "terrain" | "urbanRiver">,
) {
  return tile.terrain === "river" && tile.urbanRiver
    ? "City riverbank"
    : TERRAIN_LABELS[tile.terrain];
}
