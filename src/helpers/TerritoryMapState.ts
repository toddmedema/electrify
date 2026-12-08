import type {
  FacilityOperatingType,
  FuelNameType,
  GameType,
  TerritoryTileId,
  UtilityAcquisitionId,
} from "../Types";
import type { RegionalGroundClimate } from "../data/RegionalGeography";
import { UTILITY_AREAS } from "../data/UtilityExpansion";
import { isLandTerritoryId } from "../data/Territories";
import {
  VALLEY_BOARD,
  valleyRiverExit,
  type TerritoryTileDefinition,
} from "../data/TerritoryTiles";
import {
  facilityTileId,
  hasTerritoryNetwork,
  scenarioMapTiles,
  createTerritoryTileOwnership,
} from "./TerritoryTiles";
import { municipalUtilityAt } from "../data/MunicipalUtilities";
import {
  pendingTileConnections,
  type TileConnection,
} from "./TerritoryConnections";
import { createTilePurchaseEligibility } from "./Territories";
import {
  readTerritoryDisasters,
  type TileDisaster,
} from "./TerritoryDisasters";
export interface TileFacilityView {
  name: FacilityOperatingType["name"];
  fuel?: FuelNameType;
  peakW: number;
  peakWh?: number;
  yearsToBuildLeft: number;
  yearsToBuild?: number;
}
/** Retained facility IDs are company-local; the map identifies them by physical position. */
export type TerritoryMapTileKey = TerritoryTileId;

export function territoryMapTileKey({
  id,
}: Pick<TerritoryTileDefinition, "id">): TerritoryMapTileKey {
  return id;
}

export interface TerritoryTileView {
  tile: TerritoryTileDefinition;
  groundClimate?: RegionalGroundClimate;
  /** The regional river's continuation outside the visible board, or null for a mapped source. */
  offMapRiverEdge?: number | null;
  ownerKey?: string;
  ownerName: string;
  owned: boolean;
  developed: boolean;
  connection?: TileConnection;
  facility?: TileFacilityView;
  operatingFacility?: FacilityOperatingType;
  reservoirSite?: boolean;
  /** A vacant, connected plot represented by the regional map. */
  buildSite?: boolean;
  connectable?: boolean;
  acquisitionId?: UtilityAcquisitionId;
  reserved?: boolean;
  visibilityDistance: 0 | 1 | 2 | 3;
  disaster?: TileDisaster;
}

const authoredValleyTiles = new Set(VALLEY_BOARD);

/** Only an unmodified, built-in solo board can opt into the inland shader. */
export function territoryMapBoard(game: GameType, guidedTutorial = false) {
  const views = territoryTileViews(game, guidedTutorial);
  const authoredInland: true | undefined =
    !game.customScenario &&
    !game.multiplayer &&
    hasTerritoryNetwork(game) &&
    (views.length === VALLEY_BOARD.length ||
      (guidedTutorial && game.territoryNetwork?.tutorialStarter)) &&
    views.every(({ tile }) => authoredValleyTiles.has(tile))
      ? true
      : undefined;
  return { views, authoredInland };
}

/** One truthful foreground per cell; peer structures are projected by the shared world. */
export function territoryTileViews(
  game: GameType,
  guidedTutorial = false,
): TerritoryTileView[] {
  const readDisaster = readTerritoryDisasters(game);
  const owns = createTerritoryTileOwnership(game);
  const pending = pendingTileConnections(game);
  const connectable = createTilePurchaseEligibility(game, owns);
  const facilities = new Map<
    TerritoryTileView["tile"]["id"],
    FacilityOperatingType
  >();
  for (const facility of game.facilities) {
    const id = facilityTileId(facility);
    if (id && !facilities.has(id)) facilities.set(id, facility);
  }
  const usedHydroSites = new Set(game.commissionedHydroSiteIds);
  const inherited = Object.values(UTILITY_AREAS).flatMap(
    (area) => area.facilities,
  );
  const visible = scenarioMapTiles(game, guidedTutorial);
  return visible.map(({ tile, visibilityDistance }) => {
    const isOwned = owns(tile);
    const connection = isOwned ? pending.get(tile.id) : undefined;
    const municipal = isOwned ? undefined : municipalUtilityAt(tile);
    const acquisitionId = !isOwned
      ? municipal?.plant
        ? municipal.id
        : tile.territoryId === "valley-electric" ||
            tile.territoryId === "ridge-electric"
          ? tile.territoryId
          : undefined
      : undefined;
    const unclaimedHomeLot =
      !isOwned &&
      game.territoryNetwork?.tutorialStarter &&
      tile.territoryId === "champlain";
    const ownerKey = isOwned
      ? "you"
      : !unclaimedHomeLot && !isLandTerritoryId(tile.territoryId)
        ? tile.territoryId
        : municipal && `municipal:${municipal.city.id}`;
    const utility =
      (!unclaimedHomeLot && tile.territoryId === "champlain") ||
      tile.territoryId === "valley-electric" ||
      tile.territoryId === "ridge-electric"
        ? UTILITY_AREAS[tile.territoryId]
        : undefined;
    const ownerName = isOwned
      ? ""
      : (utility?.name ?? municipal?.name ?? "Unowned land");
    const operatingFacility = isOwned ? facilities.get(tile.id) : undefined;
    const asset =
      !isOwned && !unclaimedHomeLot && tile.startingAssetId
        ? inherited.find((asset) => asset.assetId === tile.startingAssetId)
        : undefined;
    const facility: TileFacilityView | undefined =
      operatingFacility ??
      (municipal?.plant?.tileId === tile.id
        ? municipal.plant.facility
        : undefined) ??
      (asset
        ? {
            name: asset.name ?? asset.fuel ?? "Generator",
            ...(asset.fuel !== undefined ? { fuel: asset.fuel } : {}),
            peakW: asset.peakW ?? 0,
            ...(asset.peakWh !== undefined ? { peakWh: asset.peakWh } : {}),
            yearsToBuildLeft: 0,
          }
        : undefined);
    const reservoirSite =
      !!tile.hydroSiteId && usedHydroSites.has(tile.hydroSiteId);
    return {
      tile,
      visibilityDistance,
      offMapRiverEdge:
        tile.terrain === "river" ? valleyRiverExit(tile) : undefined,
      ownerKey,
      ownerName,
      owned: isOwned,
      developed: !!ownerKey && !connection,
      connection,
      facility,
      operatingFacility,
      disaster: readDisaster(tile, operatingFacility),
      connectable: connectable(tile),
      acquisitionId,
      reservoirSite,
      reserved: !!operatingFacility || reservoirSite,
    };
  });
}
