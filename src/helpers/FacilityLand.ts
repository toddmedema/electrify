import type { FacilityShoppingType, GameType, TerritoryTileId } from "../Types";
import { facilityAcreage } from "../data/FacilityAcreage";
import { regionalLandPricePerAcre } from "../data/RegionalLandValues";
import { regionalTile } from "./RegionalMap";
import { isCityTerrain } from "./CityTerrain";
import { multiplayerTerritoryTile } from "./MultiplayerTerritory";

/** Resolve the local per-acre market once for all technologies quoted against this site. */
export function facilityLandMarket(
  game: GameType,
  inflation: number,
  tileId?: TerritoryTileId,
) {
  const multiplayer = game.multiplayer?.territorial;
  const multiplayerTile = multiplayer
    ? multiplayerTerritoryTile(game, tileId)
    : undefined;
  const urban = isCityTerrain(
    multiplayer ? multiplayerTile : regionalTile(game, tileId),
  );
  const acrePrice =
    regionalLandPricePerAcre(
      multiplayerTile?.landMarket ?? game.location,
      game.date.year,
      urban,
    ) * inflation;
  return (facility: FacilityShoppingType) =>
    Math.round((facilityAcreage(facility, game.date.year) ?? 0) * acrePrice);
}
