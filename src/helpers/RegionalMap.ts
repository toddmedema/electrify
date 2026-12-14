import type {
  CitySizeType,
  FacilityOperatingType,
  FacilityShoppingType,
  TerritoryTileId,
  FrontierTerritoryId,
  GameType,
  TerrainType,
} from "../Types";
import type { DataCenterCustomerSources } from "../data/DataCenterCustomers";
import { CHERNOBYL_SCENARIO_ID } from "../data/ChernobylScenario";
import { isLegacyEraGame, LEGACY_HYDRO_SITES } from "../data/LegacyEra";
import {
  getHydroAvailability,
  getHydroSite,
  isConventionalHydro,
  type HydroSite,
} from "../data/HydroSites";
import {
  connectedCityTiles,
  coreHexes,
  getRegionalGeography,
  hexRadius,
  regionalHexes,
  REGIONAL_MAP_RADIUS,
  REGIONAL_MAP_TILE_KM,
  type HexCoordinate,
  type RegionalGeography,
  type RegionalGroundClimate,
} from "../data/RegionalGeography";
import {
  nearestRegionalHex,
  regionalProjection,
  type GeographicPoint,
} from "../data/RegionalProjection";
import { territoryCoordinateHash } from "../data/Territories";
import type { TerritoryTileDefinition } from "../data/TerritoryTiles";
import { CUSTOMER_MARKET_MULTIPLIER } from "./Customers";
import { scenarioOpeningMinute } from "./DateTime";
import {
  HEX_NEIGHBORS,
  isSingleLakeTile,
  STARTING_TERRITORY_BUFFER,
  territoryFade,
} from "./HexNeighbors";
import { cos } from "./Libm";
import { isSoloRegionalGame } from "./ExpansionContext";
import { requiredTerrain } from "./TechnologySiting";
import { readTerritoryDisasters } from "./TerritoryDisasters";
import { isCityRiver, isCityTerrain } from "./CityTerrain";
import { pendingTileConnections } from "./TerritoryConnections";
import type { TerritoryTileView } from "./TerritoryMapState";

const HOME = { q: 0, r: 0 };
const MIN_CONNECTED_BUILD_SITES = 2;
/** Regional co-op grids without shared territory offer illustrative reservoirs. */
const MIN_RESERVOIR_OFFERS = 2;
/** Use the same local matching tolerance as the surveyed shared map. */
const MAX_SURVEYED_DAM_DISTANCE = 0.85;
const KM_PER_DEGREE = 111.195;
const distance = (a: HexCoordinate, b: HexCoordinate) =>
  hexRadius({ q: a.q - b.q, r: a.r - b.r });
const tileId = ({ q, r }: HexCoordinate): FrontierTerritoryId =>
  `frontier:${q}:${r}`;
const compareIdentifier = (a: string, b: string) =>
  a === b ? 0 : a < b ? -1 : 1;

interface Cell extends HexCoordinate {
  terrain: TerrainType;
  urbanRiver?: true;
  waterMask?: number;
  passageOnly?: true;
  bankedWater?: true;
  seasonalLake?: true;
  schematicResource?: true;
}
type RegionalTile = TerritoryTileDefinition & {
  id: FrontierTerritoryId;
  territoryId: FrontierTerritoryId;
};

const land = ({ terrain }: Cell) =>
  terrain !== "ocean" && terrain !== "lake" && terrain !== "river";
const buildingLand = (cell: Cell) => land(cell) || isCityRiver(cell);
const offshoreWater = ({ terrain, passageOnly }: Cell) =>
  terrain === "ocean" && !passageOnly;
export const regionalConnectionTerrain = (tile: TerritoryTileDefinition) =>
  buildingLand(tile) || tile.terrain === "river" || tile.singleLake === true;

const freshwater = ({ terrain, seasonalLake, passageOnly }: Cell) =>
  !seasonalLake && !passageOnly && (terrain === "river" || terrain === "lake");

// The four historical reactors share one site northwest of the Dnipro in the Kyiv region.
// Their compressed schematic positions leave their runtime identities and dispatch untouched.
const CHERNOBYL_REACTOR_CELLS: Readonly<
  Partial<Record<string, HexCoordinate>>
> = {
  "chernobyl-unit-1": { q: -1, r: -4 },
  "chernobyl-unit-2": { q: 0, r: -4 },
  "chernobyl-unit-3": { q: -1, r: -3 },
  "chernobyl-unit-4": { q: 0, r: -3 },
};

function isChernobyl(game: Pick<GameType, "scenarioId" | "location">) {
  return (
    game.scenarioId === CHERNOBYL_SCENARIO_ID && game.location.id === "Kyiv"
  );
}

function plotNear(
  center: GeographicPoint,
  lat: number,
  long: number,
): HexCoordinate {
  const latitudeKm = (center.lat - lat) * KM_PER_DEGREE;
  const longitude = ((long - center.long + 540) % 360) - 180;
  const longitudeKm =
    longitude * KM_PER_DEGREE * cos((center.lat * Math.PI) / 180);
  const r = (latitudeKm / REGIONAL_MAP_TILE_KM) * (2 / Math.sqrt(3));
  const q = longitudeKm / REGIONAL_MAP_TILE_KM - r / 2;
  const scale = Math.min(1, REGIONAL_MAP_RADIUS / hexRadius({ q, r }));
  return { q: q * scale, r: r * scale };
}

function firstSite(
  sites: readonly Cell[],
  id: number,
  available: (cell: Cell) => boolean,
  near?: HexCoordinate,
): Cell | undefined {
  if (near) {
    return sites
      .filter(available)
      .reduce<Cell | undefined>(
        (best, cell) =>
          best && distance(best, near) <= distance(cell, near) ? best : cell,
        undefined,
      );
  }
  const offset = Math.max(0, id - 1) % Math.max(1, sites.length);
  return (
    sites.slice(offset).find(available) ??
    sites.slice(0, offset).find(available)
  );
}

function growCitySize(
  game: Pick<GameType, "customerMarketSize">,
): CitySizeType {
  const customers = game.customerMarketSize / CUSTOMER_MARKET_MULTIPLIER;
  return customers < 50_000
    ? "small"
    : customers < 500_000
      ? "medium"
      : "large";
}

/** Unbuilt named dams, largest first, or none where this game may not build them. */
function remainingNamedDams(
  game: Pick<
    GameType,
    | "location"
    | "scenarioId"
    | "customScenario"
    | "commissionedHydroSiteIds"
    | "date"
    | "utilityExpansion"
    | "territoryNetwork"
  >,
  facilities: readonly FacilityOperatingType[],
  namedSiting: boolean,
): HydroSite[] {
  const { status, remaining } = getHydroAvailability(
    {
      ...game,
      date: namedSiting ? game.date : undefined,
      facilities: [...facilities],
    },
    1e6,
  );
  return status === "prohibited" || status === "unavailable"
    ? []
    : [...remaining].reverse();
}

function layoutFor(
  game: Pick<
    GameType,
    | "seed"
    | "location"
    | "scenarioId"
    | "customScenario"
    | "commissionedHydroSiteIds"
    | "date"
    | "retiredRegionalDams"
    | "startingMonth"
    | "utilityExpansion"
    | "territoryNetwork"
    | "regionalMapVersion"
  >,
  geography: RegionalGeography,
  facilities: readonly FacilityOperatingType[],
  citySize: CitySizeType,
  namedSiting: boolean,
  bought: ReadonlySet<FrontierTerritoryId> = new Set(),
) {
  const physical = geography.waterMaskAt !== undefined;
  const bankedWater = game.regionalMapVersion === 5;
  const sample = (cell: HexCoordinate): Cell => {
    const terrain = geography.terrainAt(cell);
    const passageOnly = geography.passageOnlyAt?.(cell);
    return {
      ...cell,
      terrain,
      ...(geography.urbanRiverAt(cell) ? { urbanRiver: true } : {}),
      ...(passageOnly ? { passageOnly: true } : {}),
      ...(bankedWater &&
      ((terrain === "ocean" && passageOnly) ||
        (terrain === "lake" && cell.q === HOME.q && cell.r === HOME.r))
        ? { bankedWater: true }
        : {}),
      ...(geography.seasonalLakeAt?.(cell) ? { seasonalLake: true } : {}),
      ...(physical &&
      (terrain === "river" || terrain === "lake" || terrain === "ocean")
        ? { waterMask: geography.waterMaskAt?.(cell) ?? 0 }
        : {}),
    };
  };
  const schematic = physical
    ? { waterMask: 0, schematicResource: true as const }
    : {};
  // Physical geography imports Hydro. Read its grid only after both modules load.
  const cells = new Map(coreHexes.map((cell) => [tileId(cell), sample(cell)]));
  const reserved = new Set([tileId(HOME)]);
  const reshaped = new Set<FrontierTerritoryId>();
  const placements = new Map<FrontierTerritoryId, FacilityOperatingType>();
  if (isChernobyl(game)) {
    for (const cell of Object.values(CHERNOBYL_REACTOR_CELLS)) {
      if (!cell) continue;
      const id = tileId(cell);
      reserved.add(id);
      cells.set(id, { ...cell, terrain: "plains" });
    }
  }

  // Each plant initially addresses its own spot in a seeded permutation, regardless of
  // dispatch order. Alternate sites are only probed if a special site or a very large fleet
  // needs the same cell. More rings append spare land and preserve the opening landscape.
  const placementSalt = `regional-plant-placement-v1:${game.location.id}:${game.seed}`;
  const shuffleRank = (cell: HexCoordinate) =>
    territoryCoordinateHash(cell.q, cell.r, placementSalt);
  let radius = REGIONAL_MAP_RADIUS;
  const plotOrder = [...cells.values()]
    .filter((cell) => !reserved.has(tileId(cell)))
    .sort(
      (a, b) =>
        Number(hexRadius(a) > 3) - Number(hexRadius(b) > 3) ||
        shuffleRank(a) - shuffleRank(b),
    );
  const ordinary = plotOrder.filter(land);
  const reservoirs = plotOrder.filter(freshwater);
  const sea = plotOrder.filter(offshoreWater);
  const offshoreSite =
    geography.offshore &&
    plotNear(geography.center, geography.offshore.lat, geography.offshore.long);
  const available = (cell: HexCoordinate) =>
    !placements.has(tileId(cell)) && !reserved.has(tileId(cell));
  // Illustrative reservoirs stay off paid land so the permanent connection keeps its terrain.
  const unbought = (cell: HexCoordinate) =>
    available(cell) &&
    !isCityTerrain(cells.get(tileId(cell))) &&
    !bought.has(tileId(cell));

  const addRing = () => {
    radius++;
    for (const coordinates of regionalHexes(radius)) {
      if (hexRadius(coordinates) !== radius) continue;
      const extra = sample(coordinates);
      cells.set(tileId(extra), extra);
      if (land(extra)) ordinary.push(extra);
      if (freshwater(extra)) reservoirs.push(extra);
    }
  };
  const spareLand = (isAvailable: (cell: Cell) => boolean = available) => {
    while (!ordinary.some(isAvailable)) addRing();
    return ordinary;
  };
  // Keep each previously used plot pinned while laying out the rest of the board.
  const retired = new Set<string>();
  const pinnedDams = new Map<FrontierTerritoryId, HydroSite>();
  for (const receipt of game.retiredRegionalDams ?? []) {
    const position = regionalTileCoordinates(receipt.tileId);
    const site = getHydroSite(receipt.siteId);
    if (!position || !site) continue;
    while (radius < hexRadius(position)) addRing();
    const id = tileId(position);
    const cell = cells.get(id)!;
    cells.set(id, {
      ...cell,
      terrain: freshwater(cell) ? cell.terrain : "lake",
      ...(!freshwater(cell) ? schematic : {}),
    });
    reserved.add(id);
    reshaped.add(id);
    retired.add(receipt.siteId);
    pinnedDams.set(id, site);
  }

  // Reserve chosen plots before assigning illustrative positions to older plants.
  const projectedFacilities = new Set<number>();
  for (const facility of facilities) {
    const position = regionalTileCoordinates(facility.tileId);
    if (!position) continue;
    while (radius < hexRadius(position)) addRing();
    const id = tileId(position);
    const cell = cells.get(id);
    if (
      !cell ||
      placements.has(id) ||
      (reserved.has(id) &&
        (!facility.hydroSiteId ||
          pinnedDams.get(id)?.id !== facility.hydroSiteId))
    )
      continue;
    const hydro =
      isConventionalHydro(facility) || facility.name === "Pumped Hydro";
    const offshore = facility.fuel === "Offshore Wind";
    if (
      namedSiting &&
      isConventionalHydro(facility) &&
      !operatingAtOpening(game.startingMonth, facility) &&
      !freshwater(cell)
    )
      continue;
    if (!(
      buildingLand(cell) ||
      (hydro && freshwater(cell)) ||
      (offshore && offshoreWater(cell))
    ))
      continue;
    if (offshore) cells.set(id, { ...cell, terrain: "ocean" });
    // A closed-loop project on purchased land keeps the terrain used to price its connection.
    else if (hydro && !(facility.name === "Pumped Hydro" && bought.has(id)))
      cells.set(id, {
        ...cell,
        terrain: freshwater(cell) ? cell.terrain : "lake",
        ...(!freshwater(cell) ? schematic : {}),
      });
    placements.set(id, facility);
    projectedFacilities.add(facility.id);
  }

  // Commissioned reservoirs keep their illustrative placements on older map versions.
  const namedHydro = new Map(
    facilities.flatMap((facility) =>
      isConventionalHydro(facility) && facility.hydroSiteId
        ? [[facility.hydroSiteId, facility] as const]
        : [],
    ),
  );
  for (const siteId of new Set([
    ...game.commissionedHydroSiteIds,
    ...namedHydro.keys(),
  ])) {
    if (retired.has(siteId)) continue;
    const namedFacility = namedHydro.get(siteId);
    if (namedFacility && projectedFacilities.has(namedFacility.id)) continue;
    // The opening fleet keeps its illustrative placement. Later untiled projects
    // supply the grid from the wider region.
    if (
      namedSiting &&
      (!namedFacility || !operatingAtOpening(game.startingMonth, namedFacility))
    )
      continue;
    const site = getHydroSite(siteId);
    if (!site) continue;
    const position = plotNear(geography.center, site.lat, site.lon);
    const nearby = firstSite(reservoirs, 1, available, position);
    const cell =
      nearby && distance(nearby, position) <= 2
        ? nearby
        : {
            ...firstSite(spareLand(unbought), 1, unbought, position)!,
            terrain: "lake" as const,
            ...schematic,
          };
    const id = tileId(cell);
    // Reserve the geometry itself, even when there is no operating asset.
    cells.set(id, cell);
    reserved.add(id);
    if (game.commissionedHydroSiteIds.includes(siteId)) reshaped.add(id);
    if (namedFacility) {
      placements.set(id, namedFacility);
      projectedFacilities.add(namedFacility.id);
    }
  }

  for (const facility of facilities) {
    if (projectedFacilities.has(facility.id)) continue;
    if (isOffMapRegionalHydro(namedSiting, facility, game.startingMonth))
      continue;
    const fixed =
      isChernobyl(game) &&
      facility.startingAssetId &&
      Object.hasOwn(CHERNOBYL_REACTOR_CELLS, facility.startingAssetId)
        ? CHERNOBYL_REACTOR_CELLS[facility.startingAssetId]
        : undefined;
    if (fixed && !placements.has(tileId(fixed))) {
      placements.set(tileId(fixed), facility);
      continue;
    }
    const hydro =
      isConventionalHydro(facility) || facility.name === "Pumped Hydro";
    const offshore = facility.fuel === "Offshore Wind";
    const sites = hydro ? reservoirs : offshore ? sea : ordinary;
    // A build without a selected parcel pays the outlying land price.
    const availableSite = (cell: Cell) =>
      available(cell) &&
      ((facility.minuteOperational !== undefined &&
        facility.minuteOperational <= 0) ||
        cell.terrain !== "city");
    let cell = firstSite(sites, facility.id, availableSite);
    if (!cell) {
      // Off-window water resources use an illustrative site in their general direction.
      const fallback = firstSite(
        spareLand(unbought),
        facility.id,
        unbought,
        offshore ? offshoreSite : undefined,
      )!;
      cell = {
        ...fallback,
        terrain: hydro ? "lake" : offshore ? "ocean" : fallback.terrain,
        ...(hydro || offshore ? schematic : {}),
      };
      cells.set(tileId(cell), cell);
    }
    placements.set(tileId(cell), facility);
  }

  if (!namedSiting) {
    // Regional grids outside solo play use their inventory for untargeted offers.
    for (const dam of remainingNamedDams(game, facilities, namedSiting)) {
      if (reservoirs.filter(available).length >= MIN_RESERVOIR_OFFERS) break;
      const spare = firstSite(
        spareLand(unbought),
        1,
        unbought,
        plotNear(geography.center, dam.lat, dam.lon),
      )!;
      const reservoir = { ...spare, terrain: "lake" as const, ...schematic };
      cells.set(tileId(reservoir), reservoir);
      ordinary.splice(ordinary.indexOf(spare), 1);
      reservoirs.push(reservoir);
    }
  }

  // The existing renderer uses the developed hex graph to draw suspended and submerged
  // connections. Trace representative paths to the home city without adding dispatch rules.
  const developed = new Set(
    connectedCityTiles(cells.values(), HOME).map(tileId),
  );
  const connectToCity = (cell: Cell) => {
    let current = cell;
    while (!developed.has(tileId(current))) {
      developed.add(tileId(current));
      const { q, r } = current;
      const distanceFromCity = hexRadius(current);
      const next = HEX_NEIGHBORS.flatMap(([dq, dr]) => {
        const adjacent = cells.get(tileId({ q: q + dq, r: r + dr }));
        return adjacent && hexRadius(adjacent) < distanceFromCity
          ? [adjacent]
          : [];
      });
      current =
        next.find((cell) => developed.has(tileId(cell))) ??
        next.find(land) ??
        next[0];
    }
  };
  // A plant on a bought tile is already wired by its receipt. Tracing a representative path
  // from it would hand over every tile along the way without paying for them.
  for (const id of placements.keys())
    if (!bought.has(id)) connectToCity(cells.get(id)!);

  // Keep space for the next projects, even when all current wires end at occupied sites.
  // Choose the nearest vacant land after placing the fleet to preserve plant positions.
  const vacant = (cell: Cell) => available(cell) && buildingLand(cell);
  const connectedVacant = (cell: Cell) =>
    vacant(cell) && developed.has(tileId(cell));
  const unconnectedVacant = (cell: Cell) =>
    vacant(cell) && !developed.has(tileId(cell));
  const outskirts = (cell: Cell) => cell.terrain !== "city";
  while (
    ordinary.filter((cell) => outskirts(cell) && connectedVacant(cell)).length <
    MIN_CONNECTED_BUILD_SITES
  ) {
    const site = firstSite(
      spareLand((cell) => outskirts(cell) && unconnectedVacant(cell)),
      1,
      (cell) => outskirts(cell) && unconnectedVacant(cell),
      HOME,
    )!;
    connectToCity(site);
  }

  const buildSites = new Set(
    [...cells.values()].filter(connectedVacant).map(tileId),
  );
  // Extend after siting and wiring the fleet so the extra land never moves an opening plot.
  const openingExtent = Math.max(
    ...Array.from(developed, (id) => hexRadius(cells.get(id)!)),
  );
  while (radius < openingExtent + STARTING_TERRITORY_BUFFER) addRing();

  // Keep paid sites on the board even after the fleet shrinks. Extend the layout
  // after siting plants and their connections so purchased rings cannot move them.
  for (const id of bought) {
    const position = regionalTileCoordinates(id);
    if (!position) continue;
    while (radius < hexRadius(position)) addRing();
  }

  const siteOnTile = new Map(pinnedDams);
  const offMapHydroSites: HydroSite[] = [];
  if (namedSiting) {
    const dams = remainingNamedDams(game, facilities, namedSiting).filter(
      ({ id }) => !retired.has(id),
    );
    const projection = regionalProjection(geography.center);
    const candidates = dams.flatMap((site) => {
      const position = projection.project({ lat: site.lat, long: site.lon });
      const { q, r } = nearestRegionalHex(position);
      return [[0, 0], ...HEX_NEIGHBORS].flatMap(([dq, dr]) => {
        const id = tileId({ q: q + dq, r: r + dr });
        const cell = cells.get(id);
        if (
          !cell ||
          !regionalTileCoordinates(id) ||
          !available(cell) ||
          isCityTerrain(cell) ||
          !freshwater(cell) ||
          geography.waterMaskAt?.(cell) === undefined
        )
          return [];
        const span = distance(position, cell);
        return span <= MAX_SURVEYED_DAM_DISTANCE ? [{ id, site, span }] : [];
      });
    });
    candidates.sort(
      (a, b) =>
        a.span - b.span ||
        compareIdentifier(a.site.id, b.site.id) ||
        compareIdentifier(a.id, b.id),
    );
    const mapped = new Set<string>();
    for (const { id, site } of candidates) {
      if (mapped.has(site.id) || siteOnTile.has(id)) continue;
      mapped.add(site.id);
      siteOnTile.set(id, site);
    }
    offMapHydroSites.push(...dams.filter(({ id }) => !mapped.has(id)));
  }

  for (const id of pinnedDams.keys()) reserved.delete(id);
  const tiles: RegionalTile[] = [];
  const offMapRiverEdges = new Map<FrontierTerritoryId, number | null>();
  for (const [id, cell] of cells) {
    if (cell.terrain === "river" && cell.waterMask === undefined) {
      const edge = HEX_NEIGHBORS.findIndex(([dq, dr]) => {
        const next = { q: cell.q + dq, r: cell.r + dr };
        return (
          !cells.has(tileId(next)) && geography.terrainAt(next) === "river"
        );
      });
      offMapRiverEdges.set(id, edge >= 0 ? edge : null);
    }
    const singleLake =
      cell.terrain === "lake" &&
      geography.terrainAt(cell) === "lake" &&
      isSingleLakeTile(cell, geography.terrainAt);
    const base = {
      ...cell,
      id,
      territoryId: id,
      ...(singleLake ? { singleLake: true as const } : {}),
    };
    const facility = placements.get(id);
    const named = siteOnTile.get(id);
    const occupiedSiteId = facility?.hydroSiteId;
    const hydroSiteId = named?.id ?? occupiedSiteId;
    tiles.push(
      id === tileId(HOME)
        ? { ...base, city: { name: geography.city, size: citySize } }
        : {
            ...base,
            siteKind:
              freshwater(cell) && (!namedSiting || hydroSiteId)
                ? "hydro"
                : offshoreWater(cell)
                  ? "wind"
                  : "general",
            maxPeakW:
              named?.maxPeakW ??
              (namedSiting && occupiedSiteId
                ? getHydroSite(occupiedSiteId)?.maxPeakW
                : undefined) ??
              facility?.peakW ??
              0,
            ...(hydroSiteId ? { hydroSiteId } : {}),
          },
    );
  }
  return {
    tiles,
    offMapRiverEdges,
    offMapHydroSites,
    developed,
    reserved,
    reshaped,
    buildSites,
    facilityIds: new Map(
      [...placements].map(([id, facility]) => [id, facility.id]),
    ),
  };
}

const layouts = new WeakMap<
  GameType["location"],
  {
    key: string;
    utility: string;
    groundClimate?: RegionalGroundClimate;
    sources?: DataCenterCustomerSources;
    layout: ReturnType<typeof layoutFor>;
  }
>();

function regionalLayout(
  game: GameType,
  sources?: DataCenterCustomerSources,
  namedSiting = isSoloRegionalGame(game),
) {
  const facilities = [...game.facilities].sort((a, b) => a.id - b.id);
  const citySize = growCitySize(game);
  const legacyHydroOffers =
    namedSiting && isLegacyEraGame(game)
      ? LEGACY_HYDRO_SITES.filter(
          ({ availableFromYear }) => game.date.year >= availableFromYear,
        ).length
      : undefined;
  const key = JSON.stringify([
    game.scenarioId,
    game.customScenario?.hydroInventoryKey,
    game.seed,
    game.startingYear,
    game.startingMonth,
    game.regionalMapVersion,
    namedSiting,
    citySize,
    legacyHydroOffers,
    game.commissionedHydroSiteIds,
    game.retiredRegionalDams,
    game.regionalConnections?.map(({ tileId }) => tileId),
    facilities.map(
      ({
        id,
        fuel,
        name,
        startingAssetId,
        hydroSiteId,
        minuteOperational,
        peakW,
        tileId,
      }) => [
        id,
        fuel,
        name,
        startingAssetId,
        hydroSiteId,
        minuteOperational,
        peakW,
        tileId,
      ],
    ),
  ]);
  let cached = layouts.get(game.location);
  if (!cached || cached.key !== key || cached.sources !== sources) {
    const geography = getRegionalGeography(
      game.location,
      game.startingYear,
      game.scenarioId,
      sources,
      game.regionalMapVersion,
    );
    cached = {
      key,
      utility: geography.utility,
      groundClimate: geography.groundClimate,
      sources,
      layout: layoutFor(
        game,
        geography,
        facilities,
        citySize,
        namedSiting,
        new Set(game.regionalConnections?.map(({ tileId }) => tileId)),
      ),
    };
    layouts.set(game.location, cached);
  }
  return cached;
}

/** An inherited plant is already operating at the scenario's actual opening minute. */
export function operatingAtOpening(
  startingMonth: number | undefined,
  facility: Pick<FacilityOperatingType, "minuteOperational">,
): boolean {
  return (
    facility.minuteOperational !== undefined &&
    facility.minuteOperational <= scenarioOpeningMinute(startingMonth)
  );
}

/** A constructed regional dam without a tile is supplied from the wider region. */
export function isOffMapRegionalHydro(
  soloRegional: boolean,
  facility: FacilityOperatingType,
  startingMonth?: number,
): boolean {
  return (
    soloRegional &&
    isConventionalHydro(facility) &&
    !!facility.hydroSiteId &&
    facility.tileId === undefined &&
    !operatingAtOpening(startingMonth, facility)
  );
}

/** Remaining names without a surveyed, vacant freshwater hex on the active board. */
export function regionalOffMapHydroSites(game: GameType): readonly HydroSite[] {
  if (!isSoloRegionalGame(game)) return [];
  return regionalLayout(game, layouts.get(game.location)?.sources).layout
    .offMapHydroSites;
}

/** Project the fleet onto the regional board and draw its illustrative links. */
export function regionalMapViews(
  game: GameType,
  sources?: DataCenterCustomerSources,
): TerritoryTileView[] {
  const {
    layout: {
      tiles,
      offMapRiverEdges,
      developed,
      reserved,
      reshaped,
      buildSites,
      facilityIds,
    },
    utility,
    groundClimate,
  } = regionalLayout(game, sources);
  const current = new Map(
    game.facilities.map((facility) => [facility.id, facility]),
  );
  const readDisaster = readTerritoryDisasters(game);
  // Layout wiring is derived, so older saves keep their property. Receipts add to it: a bought
  // tile is owned at once and becomes a live, buildable site when its connection completes.
  const receipts = new Set(
    (game.regionalConnections ?? []).map(({ tileId }) => tileId),
  );
  const pending = pendingTileConnections(game);
  const owns = ({ id }: RegionalTile) => developed.has(id) || receipts.has(id);
  const fade = territoryFade(tiles.filter(owns));
  const views = tiles.map((tile): TerritoryTileView => {
    const bought = receipts.has(tile.id);
    const connection = pending.get(tile.id);
    const owned = owns(tile);
    const wired = developed.has(tile.id) || (bought && !connection);
    const facilityId = facilityIds.get(tile.id);
    const facility =
      facilityId === undefined ? undefined : current.get(facilityId);
    return {
      tile,
      groundClimate,
      offMapRiverEdge: offMapRiverEdges.get(tile.id),
      ownerName: owned ? utility : "Regional terrain",
      ownerKey: owned ? "you" : undefined,
      owned,
      developed: wired,
      ...(connection ? { connection } : {}),
      facility,
      operatingFacility: facility,
      buildSite:
        buildSites.has(tile.id) ||
        (bought &&
          wired &&
          !facility &&
          !reserved.has(tile.id) &&
          buildingLand(tile)),
      reserved: !!facility || reserved.has(tile.id),
      reservoirSite: reshaped.has(tile.id),
      visibilityDistance: fade(tile),
      disaster: readDisaster(tile, facility),
    };
  });
  if (game.multiplayer) return views;
  // Company property, including a tower still going up, can anchor another connection.
  const reached = new Set(
    views.filter(({ owned }) => owned).map(({ tile }) => tile.id),
  );
  return views.map((view) => {
    const { tile } = view;
    return !view.owned &&
      !view.reserved &&
      !tile.city &&
      regionalConnectionTerrain(tile) &&
      HEX_NEIGHBORS.some(([dq, dr]) =>
        reached.has(tileId({ q: tile.q + dq, r: tile.r + dr })),
      ) &&
      regionalTileCoordinates(tile.id)
      ? { ...view, connectable: true }
      : view;
  });
}

/** Regional plots can extend beyond the original atlas as a fleet grows. */
export function regionalTileCoordinates(
  id: unknown,
): HexCoordinate | undefined {
  if (typeof id !== "string") return undefined;
  const match = /^frontier:(-?\d{1,2}):(-?\d{1,2})$/.exec(id);
  if (!match) return undefined;
  const position = { q: Number(match[1]), r: Number(match[2]) };
  // Allow validated plots in the new outer rings as well as the original placement area.
  const maxRadius = REGIONAL_MAP_RADIUS + 8 + STARTING_TERRITORY_BUFFER;
  return tileId(position) === id &&
    hexRadius(position) > 0 &&
    hexRadius(position) <= maxRadius
    ? position
    : undefined;
}

/**
 * Sites a project may use. A technology that needs a physical resource (see `requiredTerrain`)
 * is offered only the vacant tiles that have it. It never falls back to ordinary land, so a map
 * without that resource offers no site rather than a wrong one. Other technologies use vacant
 * land connected to the city or, when buying a connection, vacant land they can connect.
 */
export function regionalProjectSites(
  views: readonly TerritoryTileView[],
  facility: Pick<FacilityShoppingType, "name" | "fuel" | "peakWh">,
  includeConnectable = false,
): Array<Extract<TerritoryTileDefinition, { maxPeakW: number }>> {
  const available = views.filter(
    (
      view,
    ): view is TerritoryTileView & {
      tile: Extract<TerritoryTileDefinition, { maxPeakW: number }>;
    } =>
      !view.reserved &&
      !view.tile.city &&
      !!regionalTileCoordinates(view.tile.id),
  );
  const conventionalHydro = isConventionalHydro(facility);
  const required = requiredTerrain(facility);
  return (
    required
      ? available.filter(
          ({ tile }) =>
            required.includes(tile.terrain) &&
            !tile.seasonalLake &&
            !tile.passageOnly &&
            (!conventionalHydro || tile.siteKind === "hydro"),
        )
      : available.filter(
          ({ buildSite, connectable, tile }) =>
            buildSite ||
            (includeConnectable && connectable && buildingLand(tile)),
        )
  ).map(({ tile }) => tile);
}

export const regionalProjectSite = (
  views: readonly TerritoryTileView[],
  facility: Pick<FacilityShoppingType, "name" | "fuel" | "peakWh">,
  id: TerritoryTileId,
  includeConnectable = false,
) =>
  regionalProjectSites(views, facility, includeConnectable).find(
    ({ id: candidate }) => candidate === id,
  );

export function validRegionalPlacements(
  game: GameType,
  projectedCoop = false,
): boolean {
  const placements = game.facilities.filter(
    ({ tileId }) => tileId !== undefined,
  );
  if (!placements.length) return true;
  // Shared checkpoints validate a solo-shaped copy of the grid. Keep its shared siting rules.
  const { facilityIds } = regionalLayout(
    game,
    undefined,
    !projectedCoop && isSoloRegionalGame(game),
  ).layout;
  return placements.every(({ id, tileId: plot }) => {
    const position = regionalTileCoordinates(plot);
    return position !== undefined && facilityIds.get(tileId(position)) === id;
  });
}
