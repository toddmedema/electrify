import type { FacilityShoppingType, GameType, TerritoryTileId } from "../Types";
import { facilityAcreage } from "../data/FacilityAcreage";
import { getRegionalGeography } from "../data/RegionalGeography";
import { regionalLandPricePerAcre } from "../data/RegionalLandValues";
import { frontierCoordinates } from "../data/Territories";
import { multiplayerTerritoryTile } from "./MultiplayerTerritory";
import { getTerritoryTile, hasTerritoryNetwork } from "./TerritoryTiles";

/** Resolve the local per-acre market once for all technologies quoted against this site. */
export function facilityLandMarket(
  game: GameType,
  inflation: number,
  tileId?: TerritoryTileId,
) {
  const multiplayer = game.multiplayer?.territorial;
  const network = hasTerritoryNetwork(game);
  const multiplayerTile = multiplayer && multiplayerTerritoryTile(game, tileId);
  const coordinate =
    !multiplayer && !network ? frontierCoordinates(tileId) : undefined;
  const terrain =
    multiplayerTile?.terrain ??
    (network ? getTerritoryTile(tileId)?.terrain : undefined) ??
    (coordinate &&
      getRegionalGeography(
        game.location,
        game.startingYear,
        game.scenarioId,
        undefined,
        game.regionalMapVersion,
      ).terrainAt(coordinate));
  const acrePrice =
    regionalLandPricePerAcre(
      multiplayerTile?.landMarket ?? game.location,
      game.date.year,
      terrain === "city",
    ) * inflation;
  return (facility: FacilityShoppingType) =>
    Math.round((facilityAcreage(facility, game.date.year) ?? 0) * acrePrice);
}
