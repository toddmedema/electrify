import type { TerritoryTileDefinition } from "../../../data/TerritoryTiles";
import type { TerrainType } from "../../../Types";
import { HEX_NEIGHBORS } from "../../../helpers/HexNeighbors";
import { waterwayOutlet } from "../../../helpers/WaterwayFlow";
import { tilePosition3D } from "./Projection";

export { regionalDrainage, waterwayFlow } from "../../../helpers/WaterwayFlow";

/** Use the final drainage route. The bank survey can predate a channel change. */
export function damBearing(
  tile: TerritoryTileDefinition,
  terrainAt: ReadonlyMap<string, TerrainType>,
  flow: ReadonlyMap<string, number>,
  offMapRiverEdge?: number | null,
) {
  const downstream =
    flow.get(`${tile.q},${tile.r}`) ??
    waterwayOutlet(tile, terrainAt, flow, offMapRiverEdge);
  const [q, r] = HEX_NEIGHBORS[downstream];
  const [x, , z] = tilePosition3D({ q, r });
  return Math.round(Math.atan2(x, z) / (Math.PI / 6));
}
