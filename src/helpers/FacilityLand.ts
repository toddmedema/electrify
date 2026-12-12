import type { FacilityShoppingType, GameType, TerritoryTileId } from "../Types";
import { facilityAcreage } from "../data/FacilityAcreage";
import { getRegionalGeography } from "../data/RegionalGeography";
import { regionalLandPricePerAcre } from "../data/RegionalLandValues";
import { frontierCoordinates } from "../data/Territories";
import { getUtilityArea, UTILITY_AREAS } from "../data/UtilityExpansion";
import { isCityTerrain } from "./CityTerrain";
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
  const valleyTile = network ? getTerritoryTile(tileId) : undefined;
  const coordinate =
    !multiplayer && !network ? frontierCoordinates(tileId) : undefined;
  const geography =
    coordinate &&
    getRegionalGeography(
      game.location,
      game.startingYear,
      game.scenarioId,
      undefined,
      game.regionalMapVersion,
    );
  const urban =
    isCityTerrain(multiplayerTile ?? valleyTile) ||
    !!(
      geography &&
      coordinate &&
      (geography.terrainAt(coordinate) === "city" ||
        geography.urbanRiverAt(coordinate))
    );
  const valleyMarket = network
    ? (getUtilityArea(valleyTile?.territoryId) ?? UTILITY_AREAS.champlain)
        .location
    : undefined;
  const acrePrice =
    regionalLandPricePerAcre(
      multiplayerTile?.landMarket ?? valleyMarket ?? game.location,
      game.date.year,
      urban,
    ) * inflation;
  return (facility: FacilityShoppingType) =>
    Math.round((facilityAcreage(facility, game.date.year) ?? 0) * acrePrice);
}
