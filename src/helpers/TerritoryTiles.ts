import {
  isStorage,
  type FacilityOperatingType,
  type FacilityShoppingType,
  type GameType,
  type TerrainType,
  type TerritoryId,
  type TerritoryTileId,
} from "../Types";
import {
  TERRITORIES,
  purchasedLandTerritories,
  isLandTerritoryId,
  type TerritorySiteKind,
} from "../data/Territories";
import {
  TERRITORY_TILES,
  VALLEY_BOARD,
  getAuthoredTerritoryTile,
  getGeneratedTerritoryTile,
  type TerritoryTileDefinition,
} from "../data/TerritoryTiles";
import { UTILITY_AREAS } from "../data/UtilityExpansion";
import { isTutorialMapGame, isUtilityExpansionGame } from "./ExpansionContext";
import { TUTORIAL_BOARD, TUTORIAL_STARTER_TILES } from "../data/TutorialMap";
import { getTutorialStep } from "../data/Scenarios";
import { isConventionalHydro } from "../data/HydroSites";
import { HEX_NEIGHBORS, territoryFade } from "./HexNeighbors";
import { terrainBuildingPowerLimit } from "./TerritoryCapacity";
import { isCityRiver, isCityTerrain } from "./CityTerrain";
import { requiredTerrain, terrainSuitsTechnology } from "./TechnologySiting";
import {
  pendingTileConnections,
  tileConnectionDuration,
} from "./TerritoryConnections";

export function hasTerritoryNetwork(
  game: Pick<GameType, "scenarioId" | "customScenario" | "territoryNetwork">,
): boolean {
  return (
    game.territoryNetwork?.version === 3 &&
    (isUtilityExpansionGame(game) || isTutorialMapGame(game))
  );
}
export function ownedTerritories(game: GameType): TerritoryId[] {
  if (!hasTerritoryNetwork(game)) return ["champlain"];
  return [
    ...TERRITORIES.filter(
      ({ id }) =>
        id === "champlain" ||
        (!isLandTerritoryId(id) &&
          game.utilityExpansion?.acquisitions.some(
            ({ targetId }) => targetId === id,
          )),
    ),
    ...purchasedLandTerritories(game, game.date.minute),
  ].map(({ id }) => id);
}
export function facilityTerritoryId(
  facility: Pick<FacilityOperatingType, "territoryId" | "startingAssetId">,
): TerritoryId {
  return (
    facility.territoryId ??
    Object.values(UTILITY_AREAS).find((area) =>
      area.facilities.some(
        ({ assetId }) => assetId === facility.startingAssetId,
      ),
    )?.id ??
    "champlain"
  );
}
type SiteTechnology = Pick<FacilityShoppingType, "fuel" | "peakWh"> &
  Partial<Pick<FacilityShoppingType, "name">>;

export function territorySiteKind(
  facility: SiteTechnology,
): Exclude<TerritorySiteKind, "general"> {
  if (isStorage(facility)) return "open-land";
  if (facility.fuel === "Hydro") return "hydro";
  if (facility.fuel === "Geothermal" && facility.name !== "Enhanced Geothermal")
    return "geothermal";
  if (
    facility.fuel === "Wind" ||
    facility.fuel === "Offshore Wind" ||
    facility.fuel === "Airborne Wind"
  )
    return "wind";
  return facility.fuel === "Sun" ? "open-land" : "industrial";
}
const water = (terrain: TerrainType) =>
  terrain === "river" || terrain === "lake" || terrain === "ocean";
/** Legacy industrial/wind/open-land labels describe ordinary land, not exclusive technologies. */
export function isGeneralBuildingLand(tile: TerritoryTileDefinition): boolean {
  return (
    !tile.city &&
    (isCityRiver(tile) ||
      (!water(tile.terrain) &&
        tile.siteKind !== "hydro" &&
        tile.siteKind !== "geothermal"))
  );
}
/** Catalogue compatibility ignores size, ownership, occupancy and affordability. */
export function tileSupportsFacilityTechnology(
  tile: TerritoryTileDefinition,
  facility: SiteTechnology,
): boolean {
  if (tile.city) return false;
  // A dam goes back where it stood, as the inherited one did, whatever the ground.
  if (tile.inheritedDam && isConventionalHydro(facility)) return true;
  // The physical resource comes first: a named or general site label never overrides terrain.
  if (!terrainSuitsTechnology(tile.terrain, facility)) return false;
  if (isCityRiver(tile) && requiredTerrain(facility) === undefined) return true;
  if (tile.terrain === "ocean")
    return (
      !isStorage(facility) &&
      facility.fuel === "Offshore Wind" &&
      tile.siteKind === "wind"
    );
  if (facility.fuel === "Offshore Wind") return false;
  const kind = territorySiteKind(facility);
  if (water(tile.terrain)) return kind === "hydro" && tile.siteKind === "hydro";
  return (
    tile.siteKind === kind ||
    (isGeneralBuildingLand(tile) && kind !== "hydro" && kind !== "geothermal")
  );
}
/** Technology-specific siting allowance; omitted technology reports physical inventory. */
export function territoryTilePowerLimit(
  tile: TerritoryTileDefinition,
  facility?: Pick<FacilityShoppingType, "fuel" | "peakWh">,
): number {
  if (tile.city) return 0;
  const river = isCityRiver(tile);
  const limit =
    isGeneralBuildingLand(tile) &&
    (!river || !facility || !isConventionalHydro(facility))
      ? terrainBuildingPowerLimit(river ? "city" : tile.terrain, facility)
      : tile.maxPeakW;
  const dam = facility && isConventionalHydro(facility) && tile.inheritedDam;
  if (!dam) return limit;
  // A plot with a named dam site of its own keeps that allowance too.
  return tile.hydroSiteId ? Math.max(limit, dam.maxPeakW) : dam.maxPeakW;
}
/**
 * A dam using a different site from the tile's named reservoir is limited to its inherited plot.
 */
export function inheritedDamReplacementLimit(
  tile: TerritoryTileDefinition,
  facility: Pick<FacilityOperatingType, "fuel" | "peakWh" | "hydroSiteId">,
): number | undefined {
  const dam = tile.inheritedDam;
  if (
    dam &&
    isConventionalHydro(facility) &&
    facility.hydroSiteId === dam.hydroSiteId &&
    dam.hydroSiteId !== tile.hydroSiteId
  )
    return dam.maxPeakW;
}

/** Technology eligibility and one-site power limits are separate from ownership/occupancy. */
export function tileFitsFacility(
  tile: TerritoryTileDefinition,
  facility: SiteTechnology & Pick<FacilityShoppingType, "peakW">,
): boolean {
  return (
    Number.isFinite(facility.peakW) &&
    facility.peakW > 0 &&
    (facility.peakWh === undefined ||
      (Number.isFinite(facility.peakWh) && facility.peakWh > 0)) &&
    facility.peakW <= territoryTilePowerLimit(tile, facility) &&
    tileSupportsFacilityTechnology(tile, facility)
  );
}
type TileGame = Pick<GameType, "facilities"> &
  Partial<
    Pick<
      GameType,
      | "scenarioId"
      | "customScenario"
      | "territoryNetwork"
      | "tutorialStep"
      | "utilityExpansion"
      | "date"
      | "transmission"
      | "multiplayer"
    >
  >;
export function getTerritoryTile(
  id: unknown,
): TerritoryTileDefinition | undefined {
  return getAuthoredTerritoryTile(id) ?? getGeneratedTerritoryTile(id);
}

type OwnershipGame = Pick<GameType, "territoryNetwork" | "utilityExpansion">;
/** Short-lived lookup for one view/quote pass; never cached across mutable game updates. */
export function createTerritoryTileOwnership(game: OwnershipGame) {
  const regions = new Set<TerritoryId>([
    "champlain",
    ...(game.utilityExpansion?.acquisitions.map(({ targetId }) => targetId) ??
      []),
  ]);
  const cells = new Set(
    game.territoryNetwork?.tilePurchases?.map(({ tileId }) => tileId) ?? [],
  );
  if (game.territoryNetwork?.tutorialStarter) {
    for (const id of TUTORIAL_STARTER_TILES) cells.add(id);
    regions.delete("champlain");
  }
  return (tile: TerritoryTileDefinition) =>
    regions.has(tile.territoryId) || cells.has(tile.id);
}
export function ownsTerritoryTile(
  game: OwnershipGame,
  tileOrId: TerritoryTileDefinition | TerritoryTileId,
): boolean {
  const tile =
    typeof tileOrId === "string" ? getTerritoryTile(tileOrId) : tileOrId;
  return !!tile && createTerritoryTileOwnership(game)(tile);
}
export const territoryHexDistance = (
  a: { q: number; r: number },
  b: { q: number; r: number },
) =>
  Math.max(
    Math.abs(a.q - b.q),
    Math.abs(a.r - b.r),
    Math.abs(a.q + a.r - b.q - b.r),
  );
/** Purchase frontiers use physical company property; remote visibility never grants adjacency. */
export function ownedTerritoryTiles(
  game: TileGame,
  owns = createTerritoryTileOwnership(game),
): TerritoryTileDefinition[] {
  return [
    ...TERRITORY_TILES,
    ...(game.territoryNetwork?.tilePurchases ?? []).flatMap(({ tileId }) => {
      const tile = getTerritoryTile(tileId);
      return tile ? [tile] : [];
    }),
  ].filter(owns);
}
/** Construction can overlap, and a new tower energizes through the earliest live neighbor. */
export function createTileConnectionSchedule(
  game: GameType,
  owned: readonly TerritoryTileDefinition[],
) {
  const pending = pendingTileConnections(game);
  const availableAt = new Map(
    owned.map(({ id, q, r }) => [
      `${q},${r}`,
      pending.get(id)?.connectionMinute ?? game.date.minute,
    ]),
  );
  const towerMinute =
    game.date.minute + tileConnectionDuration(game.difficulty);
  return ({ q, r }: TerritoryTileDefinition) =>
    Math.max(
      towerMinute,
      Math.min(
        ...HEX_NEIGHBORS.map(
          ([dq, dr]) => availableAt.get(`${q + dq},${r + dr}`) ?? Infinity,
        ),
      ),
    );
}

/** Index physical property once per quote pass; each candidate checks only six neighbors. */
export function createTerritoryTileAdjacency(
  owned: readonly TerritoryTileDefinition[],
) {
  const coordinates = new Set(owned.map(({ q, r }) => `${q},${r}`));
  return ({ q, r }: TerritoryTileDefinition) =>
    coordinates.has(`${q + 1},${r}`) ||
    coordinates.has(`${q - 1},${r}`) ||
    coordinates.has(`${q},${r + 1}`) ||
    coordinates.has(`${q},${r - 1}`) ||
    coordinates.has(`${q + 1},${r - 1}`) ||
    coordinates.has(`${q - 1},${r + 1}`);
}
export function isAdjacentToOwnedTerritoryTile(
  game: TileGame,
  tile: TerritoryTileDefinition,
  owned = ownedTerritoryTiles(game),
): boolean {
  return createTerritoryTileAdjacency(owned)(tile);
}
export interface VisibleTerritoryTile {
  tile: TerritoryTileDefinition;
  visibilityDistance: 0 | 1 | 2 | 3;
}
/** The whole scenario board is visible from the start. */
export function scenarioMapTiles(
  game: TileGame,
  guidedTutorial = false,
): VisibleTerritoryTile[] {
  const owned = ownedTerritoryTiles(game);
  const board =
    game.territoryNetwork?.tutorialStarter && guidedTutorial
      ? TUTORIAL_BOARD
      : VALLEY_BOARD;
  const fade = territoryFade(owned);
  return board.map((tile) => ({
    tile,
    visibilityDistance: fade(tile),
  }));
}

const territoryCatalogue = [
  ...TERRITORY_TILES,
  ...VALLEY_BOARD.filter(({ id }) => !getAuthoredTerritoryTile(id)),
];

export function getTerritoryTiles(
  game?: TileGame,
): readonly TerritoryTileDefinition[] {
  return game ? territoryCatalogue : TERRITORY_TILES;
}

export function isTerritoryTileId(value: unknown): value is TerritoryTileId {
  return !!getTerritoryTile(value);
}

export function getFacilityTile(
  facility: Pick<FacilityOperatingType, "tileId" | "startingAssetId">,
): TerritoryTileDefinition | undefined {
  return facility.tileId
    ? getTerritoryTile(facility.tileId)
    : TERRITORY_TILES.find(
        (tile) =>
          !!facility.startingAssetId &&
          tile.startingAssetId === facility.startingAssetId,
      );
}
export const facilityTileId = (
  facility: Pick<FacilityOperatingType, "tileId" | "startingAssetId">,
): TerritoryTileId | undefined =>
  facility.tileId ?? getFacilityTile(facility)?.id;
export function facilityOnTile(
  game: Pick<GameType, "facilities">,
  id: TerritoryTileId,
): FacilityOperatingType | undefined {
  return game.facilities.find((facility) => facilityTileId(facility) === id);
}
function tileReserved(game: TileGame, tile: TerritoryTileDefinition) {
  const tutorialStep =
    game.territoryNetwork?.tutorialStarter &&
    game.scenarioId !== undefined &&
    game.tutorialStep !== undefined
      ? getTutorialStep({
          scenarioId: game.scenarioId,
          customScenario: game.customScenario,
          tutorialStep: game.tutorialStep,
        })
      : undefined;
  return (
    tile.id === tutorialStep?.reservedBuildSite ||
    !!facilityOnTile(game, tile.id)
  );
}
/** Physical inventory stays available for a too-large quote so the UI can offer a smaller size. */
export function territoryTileInventory(
  game: TileGame,
  id: unknown,
  facility?: Pick<FacilityShoppingType, "fuel" | "peakWh">,
): {
  remaining: number;
  total: number;
  maxPeakW: number;
  openLimitW: readonly number[];
} {
  const tile = getTerritoryTile(id);
  if (!tile || tile.city)
    return { remaining: 0, total: 0, maxPeakW: 0, openLimitW: [] as number[] };
  const limit = territoryTilePowerLimit(tile, facility);
  return {
    remaining: tileReserved(game, tile) ? 0 : 1,
    total: 1,
    maxPeakW: limit,
    openLimitW: limit > 0 ? [limit] : [],
  };
}
/** Default orders use available outlying parcels before buying city land. */
export function preferredTerritoryBuildTile(
  available: readonly TerritoryTileDefinition[],
) {
  return available.find((tile) => !isCityTerrain(tile)) ?? available[0];
}
export function availableTerritoryTiles(
  game: GameType,
  facility: FacilityShoppingType,
  id: TerritoryId,
): readonly TerritoryTileDefinition[] {
  return technologyTiles(game, facility, id).filter(
    (tile) => tileFitsFacility(tile, facility) && !tileReserved(game, tile),
  );
}
function technologyTiles(
  game: GameType,
  facility: SiteTechnology,
  id: TerritoryId,
): TerritoryTileDefinition[] {
  const owns = createTerritoryTileOwnership(game);
  const pending = pendingTileConnections(game);
  return getTerritoryTiles(game).filter(
    (tile) =>
      tile.territoryId === id &&
      owns(tile) &&
      !pending.has(tile.id) &&
      tileSupportsFacilityTechnology(tile, facility),
  );
}

export function territoryFacilityInventory(
  game: GameType,
  facility: Pick<FacilityShoppingType, "name" | "fuel" | "peakW" | "peakWh">,
  id: TerritoryId,
) {
  const compatible = technologyTiles(game, facility, id);
  const free = compatible.filter((tile) => !tileReserved(game, tile));
  const openLimitW = free.flatMap((tile) => {
    const limit = territoryTilePowerLimit(tile, facility);
    return limit > 0 ? [limit] : [];
  });
  return {
    total: compatible.length,
    remaining: free.length,
    maxPeakW: openLimitW.reduce((limit, value) => Math.max(limit, value), 0),
    openLimitW,
    available: free.filter((tile) => tileFitsFacility(tile, facility)),
  };
}
/** Assign missing placements only; explicit invalid/duplicate placements are never silently repaired. */
export function assignTerritoryTiles(game: GameType): boolean {
  if (!hasTerritoryNetwork(game)) return true;
  const occupied = new Set<TerritoryTileId>();
  const owns = game.territoryNetwork?.tutorialStarter
    ? createTerritoryTileOwnership(game)
    : undefined;
  const ordered = [...game.facilities].sort(
    (a, b) =>
      (!!b.startingAssetId ? 1 : 0) - (!!a.startingAssetId ? 1 : 0) ||
      a.id - b.id,
  );
  for (const facility of ordered) {
    const territoryId = facilityTerritoryId(facility);
    const fits = (tile: TerritoryTileDefinition) =>
      (!owns || owns(tile)) && tileFitsFacility(tile, facility);
    if (facility.tileId !== undefined) {
      const tile = getTerritoryTile(facility.tileId);
      if (
        !tile ||
        tile.territoryId !== territoryId ||
        occupied.has(tile.id) ||
        !fits(tile)
      )
        return false;
      occupied.add(tile.id);
      continue;
    }
    const candidates = getTerritoryTiles(game).filter(
      (tile) =>
        tile.territoryId === territoryId &&
        !occupied.has(tile.id) &&
        fits(tile),
    );
    const tile =
      candidates.find(
        (tile) =>
          !!facility.startingAssetId &&
          tile.startingAssetId === facility.startingAssetId,
      ) ?? candidates[0];
    if (!tile) return false;
    facility.tileId = tile.id;
    occupied.add(facility.tileId);
  }
  return true;
}
export function territorySiteInventory(
  game: TileGame,
  id: TerritoryId,
  kind: TerritorySiteKind,
  facility?: Pick<FacilityShoppingType, "fuel" | "peakWh">,
): { remaining: number; total: number; maxPeakW: number } {
  const tiles = getTerritoryTiles(game).filter(
    (tile) =>
      tile.territoryId === id &&
      tile.siteKind === kind &&
      ownsTerritoryTile(game, tile),
  );
  return {
    total: tiles.length,
    remaining: tiles.filter((tile) => !tileReserved(game, tile)).length,
    maxPeakW: Math.max(
      0,
      ...tiles.map((tile) => territoryTilePowerLimit(tile, facility)),
    ),
  };
}
