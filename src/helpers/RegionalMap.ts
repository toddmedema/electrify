import { connectionRoutes } from "./ConnectionRoutes";
import { municipalReach, surveyedMunicipalMarket } from "./MunicipalUtilities";
import { neighborCities } from "./NeighborCities";
import { visibleLandmarkCity } from "../data/LandmarkNames";
import { landmarkOffsets } from "../data/LandmarkOffsets";
import { landmarkPlant } from "./LandmarkPlants";
import type {
  CitySizeType,
  FacilityOperatingType,
  FacilityShoppingType,
  TerritoryTileId,
  FrontierTerritoryId,
  GameType,
  TerrainType,
  UtilityCompetitorType,
} from "../Types";
import type { DataCenterCustomerSources } from "../data/DataCenterCustomers";
import { CHERNOBYL_SCENARIO_ID } from "../data/ChernobylScenario";
import { LA_WILDFIRE_SCENARIO_ID } from "../data/WildfireFootprints";
import { getTutorialStep } from "../data/Scenarios";
import { type TutorialBuildGuide, withinGuidedMap } from "../data/TutorialMap";
import {
  getHydroAvailability,
  getHydroInventoryKey,
  getHydroSite,
  inheritedUtilityDamSite,
  isConventionalHydro,
  resolveHydroInventory,
  type HydroSite,
} from "../data/HydroSites";
import {
  connectedCityTerrain,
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
import { catalogueRefinedWater } from "../data/PhysicalSoloWater";
import type { TerritoryTileDefinition } from "../data/TerritoryTiles";
import { CUSTOMER_MARKET_MULTIPLIER } from "./Customers";
import { scenarioOpeningMinute } from "./DateTime";
import {
  HEX_NEIGHBORS,
  isSingleLakeTile,
  territoryFade,
  waterPorts,
} from "./HexNeighbors";
import {
  DAM_WATER_RADIUS,
  grownBoardRadius,
  MAX_REGIONAL_PLACEMENT_RADIUS,
} from "./BoardGrowth";
import { cos } from "./Libm";
import { bankDamSites, regionalDrainage } from "./WaterwayFlow";
import { isSoloRegionalGame } from "./SoloMapVersion";
import { marketCompetitor, acquisitionMarketFor } from "./UtilityMarket";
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
const neighborIds = ({ q, r }: HexCoordinate) =>
  HEX_NEIGHBORS.map(([dq, dr]) => tileId({ q: q + dq, r: r + dr }));
const offshoreWater = ({ terrain, passageOnly }: Cell) =>
  terrain === "ocean" && !passageOnly;
export const regionalConnectionTerrain = (tile: TerritoryTileDefinition) =>
  buildingLand(tile) ||
  tile.terrain === "river" ||
  tile.singleLake === true ||
  !!tile.hydroSiteId;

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
  const { q, r } = towards(center, lat, long);
  const scale = Math.min(1, REGIONAL_MAP_RADIUS / hexRadius({ q, r }));
  return { q: q * scale, r: r * scale };
}

/** Rings from the board's center, without the opening board's scale-down. */
function towards(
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
  return { q, r };
}

/** Hexes ordered by distance from a point, then by a fixed sweep, for stable tie-breaking. */
function nearestCells(
  near: HexCoordinate,
  maxRadius: number,
  localRadius?: number,
): HexCoordinate[] {
  const centre = { q: Math.round(near.q), r: Math.round(near.r) };
  const cells =
    localRadius === undefined
      ? regionalHexes(maxRadius)
      : regionalHexes(localRadius).map(({ q, r }) => ({
          q: q + centre.q,
          r: r + centre.r,
        }));
  return cells
    .filter((cell) => hexRadius(cell) > 0 && hexRadius(cell) <= maxRadius)
    .map((cell) => ({
      cell,
      key:
        (cell.q - near.q) ** 2 +
        (cell.q - near.q) * (cell.r - near.r) +
        (cell.r - near.r) ** 2,
      ring: distance(cell, centre),
    }))
    .sort(
      (a, b) =>
        a.ring - b.ring ||
        a.key - b.key ||
        a.cell.q - b.cell.q ||
        a.cell.r - b.cell.r,
    )
    .map(({ cell }) => cell);
}

function citySizeFor(customers: number): CitySizeType {
  return customers < 50_000
    ? "small"
    : customers < 500_000
      ? "medium"
      : "large";
}

interface CompetitorSite {
  competitor: UtilityCompetitorType;
  /** Absent on the competitor's town. */
  assetId?: string;
  facility?: UtilityCompetitorType["facilities"][number];
}

/**
 * Competitors' towns and plants, placed from their real coordinates and the regional terrain
 * only. A town that lands on water or another site moves to the nearest free land hex; each
 * plant takes the nearest free suitable hex to its town. Every site stays within the board's
 * limit, and neither the company's fleet nor its purchases can move them.
 */
function placeCompetitors(
  geography: RegionalGeography,
  competitors: readonly UtilityCompetitorType[],
  homeCity: ReadonlySet<FrontierTerritoryId>,
  municipalTowns?: ReadonlyMap<string, HexCoordinate>,
  municipalReserved?: ReadonlySet<FrontierTerritoryId>,
) {
  const sites = new Map<FrontierTerritoryId, CompetitorSite>();
  const terrain = new Map<FrontierTerritoryId, TerrainType>();
  const terrainAt = (cell: HexCoordinate) =>
    terrain.get(tileId(cell)) ?? geography.terrainAt(cell);
  const isLand = (cell: HexCoordinate) =>
    land({ ...cell, terrain: terrainAt(cell) });
  if (municipalTowns)
    for (const competitor of competitors) {
      const town = municipalTowns.get(competitor.id);
      if (town) sites.set(tileId(town), { competitor });
    }
  for (const competitor of competitors) {
    // No site touches the home city or another company, so every purchase needs its own link.
    const free = (cell: HexCoordinate) =>
      !sites.has(tileId(cell)) &&
      (municipalTowns || !homeCity.has(tileId(cell))) &&
      !municipalReserved?.has(tileId(cell)) &&
      (municipalTowns ||
        neighborIds(cell).every((id) => {
          const site = sites.get(id);
          return !homeCity.has(id) && (!site || site.competitor === competitor);
        }));
    const town =
      municipalTowns?.get(competitor.id) ??
      (() => {
        const target = towards(
          geography.center,
          competitor.lat,
          competitor.long,
        );
        const scale = Math.min(
          1,
          (MAX_REGIONAL_PLACEMENT_RADIUS - 1) / Math.max(1, hexRadius(target)),
        );
        const candidates = nearestCells(
          { q: target.q * scale, r: target.r * scale },
          MAX_REGIONAL_PLACEMENT_RADIUS - 1,
        ).filter((cell) => free(cell) && hexRadius(cell) > 1);
        // Authored markets may fill in land for a town on an illustrative island.
        return candidates.find(isLand) ?? candidates[0];
      })();
    if (!town) continue;
    if (!municipalTowns && !isLand(town)) terrain.set(tileId(town), "plains");
    sites.set(tileId(town), { competitor });
    const around = nearestCells(
      town,
      MAX_REGIONAL_PLACEMENT_RADIUS,
      municipalTowns ? 3 : undefined,
    ).filter((cell) => hexRadius(cell) > 1);
    for (const facility of competitor.facilities) {
      const hydro =
        isConventionalHydro(facility) || facility.name === "Pumped Hydro";
      const reservoir =
        hydro &&
        around.find(
          (cell) =>
            free(cell) &&
            distance(cell, town) <= 2 &&
            freshwater({
              ...cell,
              terrain: terrainAt(cell),
              ...(geography.seasonalLakeAt?.(cell)
                ? { seasonalLake: true as const }
                : {}),
              ...(geography.passageOnlyAt?.(cell)
                ? { passageOnly: true as const }
                : {}),
            }),
        );
      const cell = municipalTowns
        ? around.find(
            (cell) => free(cell) && isLand(cell) && terrainAt(cell) !== "city",
          )
        : reservoir ||
          around.find((cell) => free(cell) && isLand(cell)) ||
          around.find(free);
      if (!cell) continue;
      if (hydro && !reservoir) terrain.set(tileId(cell), "lake");
      else if (!reservoir && !isLand(cell)) terrain.set(tileId(cell), "plains");
      sites.set(tileId(cell), {
        competitor,
        assetId: facility.assetId,
        facility,
      });
    }
  }
  return { sites, terrain };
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

/** The sites of an inventory whose dams keep surveyed places, or none. */
function fixedHydroSites(
  game: Pick<GameType, "location" | "scenarioId" | "customScenario">,
): HydroSite[] {
  const inventory = resolveHydroInventory(
    game.location,
    getHydroInventoryKey(game),
  );
  return inventory?.fixedSites
    ? inventory.siteIds.map((id) => getHydroSite(id)!)
    : [];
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
    | "startingYear"
    | "startingMonth"
    | "utilityExpansion"
    | "municipalUtilities"
    | "campaign"
    | "startingDemandScale"
    | "regionalMapVersion"
  >,
  geography: RegionalGeography,
  facilities: readonly FacilityOperatingType[],
  citySize: CitySizeType,
  namedSiting: boolean,
  bought: ReadonlySet<FrontierTerritoryId> = new Set(),
  competitors: readonly UtilityCompetitorType[] = [],
  acquired: ReadonlySet<string> = new Set(),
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
  const projection = regionalProjection(geography.center);
  // Dated projects occupy fixed, surveyed water independent of the year's offers,
  // fleet, or board extent. Reserve even hidden sites before assigning parcels.
  const fixedDams = new Map<FrontierTerritoryId, HydroSite>();
  if (namedSiting) {
    for (const site of fixedHydroSites(game)) {
      const position = nearestRegionalHex(
        projection.project({ lat: site.lat, long: site.lon }),
      );
      if (
        hexRadius(position) > MAX_REGIONAL_PLACEMENT_RADIUS ||
        !freshwater(sample(position)) ||
        isCityTerrain(sample(position)) ||
        geography.waterMaskAt?.(position) === undefined
      )
        continue;
      const id = tileId(position);
      fixedDams.set(id, site);
      reserved.add(id);
    }
  }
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
  const offset = landmarkOffsets.get(geography.city);
  const plant = landmarkPlant(game.location.id, game.startingYear);
  const landmarkTile = offset && tileId({ q: offset[1], r: offset[2] });
  // Scenery never takes back land an older save already paid for.
  const parcel =
    landmarkTile && (plant || !bought.has(landmarkTile))
      ? landmarkTile
      : undefined;
  const inherited =
    plant &&
    facilities.find((f) => f.startingAssetId === plant.facility.assetId);
  if (parcel && cells.has(parcel)) {
    reserved.add(parcel);
    if (inherited) {
      placements.set(parcel, inherited);
      if (isConventionalHydro(inherited)) {
        const cell = cells.get(parcel)!;
        if (!freshwater(cell))
          cells.set(parcel, { ...cell, terrain: "lake", ...schematic });
        reshaped.add(parcel);
      }
    }
  }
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
    clear(cell) &&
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
    while (
      !ordinary.some(isAvailable) &&
      radius < MAX_REGIONAL_PLACEMENT_RADIUS
    )
      addRing();
    if (!ordinary.some(isAvailable)) {
      // A small island's board can run out of land within the ring limit. Fill in the
      // open water nearest home rather than growing past the limit.
      const fill = [...cells.values()]
        .filter(
          (cell) =>
            !land(cell) &&
            isAvailable({ q: cell.q, r: cell.r, terrain: "plains" }),
        )
        .sort(
          (a, b) =>
            hexRadius(a) - hexRadius(b) || shuffleRank(a) - shuffleRank(b),
        )[0];
      if (fill) {
        const plot: Cell = { q: fill.q, r: fill.r, terrain: "plains" };
        cells.set(tileId(plot), plot);
        ordinary.push(plot);
        const water = reservoirs.findIndex(
          (cell) => tileId(cell) === tileId(plot),
        );
        if (water >= 0) reservoirs.splice(water, 1);
        const marine = sea.findIndex((cell) => tileId(cell) === tileId(plot));
        if (marine >= 0) sea.splice(marine, 1);
      }
    }
    return ordinary;
  };
  // Competitors are drawn before anything the company owns, so buying never moves them.
  const cities = game.municipalUtilities ? neighborCities(game.location) : [];
  const homeParcels = new Set(
    cities
      .filter((city) =>
        game.municipalUtilities?.excludedTownIds.includes(city.id),
      )
      .map(tileId),
  );
  const competition = placeCompetitors(
    geography,
    competitors,
    new Set([
      ...reserved,
      ...connectedCityTiles([...cells.values()], HOME).map(tileId),
    ]),
    game.municipalUtilities
      ? new Map(cities.map((city) => [city.id, city]))
      : undefined,
    game.municipalUtilities
      ? new Set([
          ...game.municipalUtilities.openingTiles,
          ...cities.map(tileId),
        ])
      : undefined,
  );
  const competitorSites = competition.sites;
  const reach = municipalReach(game);
  if (reach && game.municipalUtilities) {
    const active = new Set(
      acquisitionMarketFor(game)?.competitors.map((c) => c.id),
    );
    for (const [id, site] of competitorSites) {
      if (!active.has(site.competitor.id)) {
        reserved.add(id);
        competitorSites.delete(id);
      }
    }
  }
  // The company is handed nothing beside a competitor: its plants, spare sites and opening
  // lines all keep clear, and land that touches a competitor has to be bought or built to.
  const besideCompetitor = new Set(
    (game.municipalUtilities ? [] : [...competitorSites.keys()])
      .flatMap((id) => neighborIds(regionalTileCoordinates(id)!))
      .filter((id) => !competitorSites.has(id)),
  );
  const clear = (cell: HexCoordinate) =>
    available(cell) && !besideCompetitor.has(tileId(cell));
  const acquiredSites = new Set<FrontierTerritoryId>();
  for (const [id, site] of competitorSites) {
    const position = regionalTileCoordinates(id)!;
    if (game.municipalUtilities) {
      reserved.add(id);
      if (acquired.has(site.competitor.id)) acquiredSites.add(id);
      continue;
    }
    while (
      radius < Math.min(MAX_REGIONAL_PLACEMENT_RADIUS, hexRadius(position) + 1)
    )
      addRing();
    const terrain = competition.terrain.get(id);
    if (terrain) {
      // The town or plant replaces whatever water the survey drew there.
      const { q, r } = cells.get(id)!;
      cells.set(id, {
        q,
        r,
        terrain,
        ...(terrain === "lake" ? schematic : {}),
      });
    }
    reserved.add(id);
    if (acquired.has(site.competitor.id)) acquiredSites.add(id);
  }
  // An acquired plant keeps its seller's site while the company operates it.
  const acquiredPlantSite = (id: FrontierTerritoryId) =>
    acquiredSites.has(id) &&
    !!competitorSites.get(id)?.assetId &&
    !placements.has(id);

  const retired = new Set<string>();
  const pinnedDams = new Map<FrontierTerritoryId, HydroSite>();
  for (const receipt of game.retiredRegionalDams ?? []) {
    const position = regionalTileCoordinates(receipt.tileId);
    const site =
      inheritedUtilityDamSite(game, receipt.siteId) ??
      getHydroSite(receipt.siteId);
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

  // Survey the full inventory, including projects already ordered. Taking a
  // dam out of the matching pool would move its neighbors on the next build.
  if (namedSiting && fixedDams.size === 0) {
    const opening = facilities.filter((f) =>
      operatingAtOpening(game.startingMonth, f),
    );
    const dams = remainingNamedDams(game, opening, true).filter(
      (site) => !retired.has(site.id),
    );
    if (dams.length) {
      const occupied = new Set(
        facilities
          .filter(
            (f) =>
              !isConventionalHydro(f) ||
              operatingAtOpening(game.startingMonth, f),
          )
          .map((f) => f.tileId),
      );
      const survey = regionalHexes(MAX_REGIONAL_PLACEMENT_RADIUS)
        .map(sample)
        .filter(
          (cell) =>
            !isCityTerrain(cell) && clear(cell) && !occupied.has(tileId(cell)),
        );
      const water = survey.filter(freshwater);
      const spare = survey.filter(
        (cell) =>
          land(cell) &&
          // Keep a surveyed reservoir on its original tile after the route is paid.
          // The authored Wildfire board has no freshwater. Leave its opening
          // fleet, fire ground and the first ring of connection offers intact.
          (game.scenarioId !== LA_WILDFIRE_SCENARIO_ID ||
            (cell.terrain === "plains" &&
              hexRadius(cell) > REGIONAL_MAP_RADIUS + 1)),
      );
      const mapped = new Set<string>();
      const assign = (site: HydroSite, cell: Cell) => {
        const id = tileId(cell);
        mapped.add(site.id);
        fixedDams.set(id, site);
        reserved.add(id);
      };
      // Give local matches first choice before compressing distant sites.
      const candidates = dams
        .flatMap((site) => {
          const position = projection.project({
            lat: site.lat,
            long: site.lon,
          });
          return water.flatMap((cell) => {
            const span = distance(position, cell);
            return span <= MAX_SURVEYED_DAM_DISTANCE
              ? [{ site, cell, span }]
              : [];
          });
        })
        .sort(
          (a, b) => a.span - b.span || compareIdentifier(a.site.id, b.site.id),
        );
      for (const { site, cell } of candidates)
        if (!mapped.has(site.id) && available(cell)) assign(site, cell);
      // Keep distant dams in their compass direction. Use a schematic
      // reservoir on spare land only when the survey runs out of water.
      for (const site of dams) {
        if (mapped.has(site.id)) continue;
        const near = plotNear(geography.center, site.lat, site.lon);
        const cell =
          firstSite(water, 1, available, near) ??
          firstSite(spare, 1, available, near);
        if (cell) assign(site, cell);
      }
    }
  }
  const damCells = new Map([...fixedDams].map(([id, site]) => [site.id, id]));
  // Reserve chosen plots before assigning illustrative positions to older plants.
  const projectedFacilities = new Set<number>(inherited ? [inherited.id] : []);
  const bankProjects = new Map<FrontierTerritoryId, FacilityOperatingType>();
  for (const facility of facilities) {
    const position = regionalTileCoordinates(
      facility.tileId ??
        (facility.hydroSiteId && damCells.get(facility.hydroSiteId)),
    );
    if (!position) continue;
    while (radius < hexRadius(position)) addRing();
    const id = tileId(position);
    const cell = cells.get(id);
    const pinned = pinnedDams.get(id) ?? fixedDams.get(id);
    if (
      !cell ||
      placements.has(id) ||
      (pinned
        ? pinned.id !== facility.hydroSiteId
        : reserved.has(id) &&
          !acquiredPlantSite(id) &&
          // Older saves can already own a project here. New orders still
          // require regionalProjectSite, which rejects this reserved tile.
          id !== parcel)
    )
      continue;
    // Some paid plots are plains only after a surveyed dam extends its bank.
    // Keep the plant out of automatic siting and let the same survey decide
    // whether this plot is dry before accepting its saved placement.
    if (bought.has(id) && !buildingLand(cell) && !requiredTerrain(facility)) {
      bankProjects.set(id, facility);
      projectedFacilities.add(facility.id);
      continue;
    }
    const hydro =
      isConventionalHydro(facility) || facility.name === "Pumped Hydro";
    const offshore = facility.fuel === "Offshore Wind";
    if (
      namedSiting &&
      isConventionalHydro(facility) &&
      !operatingAtOpening(game.startingMonth, facility) &&
      !pinned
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
    if (namedSiting && !namedFacility) continue;
    const site = getHydroSite(siteId);
    if (!site) continue;
    const position = plotNear(geography.center, site.lat, site.lon);
    const nearby = firstSite(reservoirs, 1, clear, position);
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
    // A build without a selected parcel pays the outlying land price, and leaves land the
    // company connected for a project of its own choosing.
    const opening =
      facility.minuteOperational !== undefined &&
      facility.minuteOperational <= 0;
    const availableSite = (cell: Cell) =>
      clear(cell) && (opening || cell.terrain !== "city");
    let cell =
      (!opening &&
        firstSite(
          sites,
          facility.id,
          (cell) => availableSite(cell) && !bought.has(tileId(cell)),
        )) ||
      firstSite(sites, facility.id, availableSite);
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
  // The home city's own urban area is wired; a competitor's town and plants stop it.
  const core = connectedCityTiles(
    [...cells.values()].filter((cell) => !competitorSites.has(tileId(cell))),
    HOME,
  );
  // Survey the full footprint for the board and municipal siting, then wire and paint only
  // the streets the opening network reaches. Existing plants and receipts keep their lines.
  // The board and its named dams are sized around the whole city, so they hold still as it grows.
  const coreRings = core.map(hexRadius);
  if (reach && game.municipalUtilities) {
    for (const tile of core.splice(reach)) {
      if (tile.terrain === "city") tile.terrain = "plains";
    }
  }
  const developed = new Set(core.map(tileId));
  const clearForLine = (cell: Cell) =>
    !competitorSites.has(tileId(cell)) && !besideCompetitor.has(tileId(cell));
  /** The shortest line to company land that stays clear of every competitor. */
  const lineAround = (
    from: Cell,
    network: ReadonlySet<FrontierTerritoryId>,
  ) => {
    const previous = new Map<Cell, Cell | undefined>([[from, undefined]]);
    for (const [cell] of previous) {
      for (const id of neighborIds(cell)) {
        const next = cells.get(id);
        if (!next || previous.has(next) || !clearForLine(next)) continue;
        previous.set(next, cell);
        if (!network.has(id)) continue;
        const line: Cell[] = [];
        for (let at: Cell | undefined = cell; at; at = previous.get(at))
          line.push(at);
        return line;
      }
    }
    return undefined;
  };
  const connectToCity = (cell: Cell, network = developed) => {
    let current = cell;
    while (!network.has(tileId(current))) {
      network.add(tileId(current));
      const { q, r } = current;
      const distanceFromCity = hexRadius(current);
      const inward = HEX_NEIGHBORS.flatMap(([dq, dr]) => {
        const adjacent = cells.get(tileId({ q: q + dq, r: r + dr }));
        return adjacent && hexRadius(adjacent) < distanceFromCity
          ? [adjacent]
          : [];
      });
      // Wires route around a competitor's town and plants where they can.
      const open = inward.filter(clearForLine);
      const detour = open.length ? undefined : lineAround(current, network);
      if (detour) {
        for (const step of detour) network.add(tileId(step));
        return;
      }
      const next = open.length ? open : inward;
      current =
        next.find((cell) => network.has(tileId(cell))) ??
        next.find(land) ??
        next[0];
    }
  };
  // A plant on a bought tile is already wired by its receipt. Tracing a representative path
  // from it would hand over every tile along the way without paying for them.
  for (const [id] of placements) {
    if (bought.has(id) || acquiredSites.has(id)) continue;
    connectToCity(cells.get(id)!);
  }

  // A sold plant leaves a wired parcel. Never reassign another inherited plant to it.
  if (parcel && plant && !inherited && cells.has(parcel)) {
    reserved.delete(parcel);
    developed.add(parcel);
  }

  // Keep space for the next projects, even when all current wires end at occupied sites.
  // Choose the nearest vacant land after placing the fleet to preserve plant positions.
  const vacant = (cell: Cell) => clear(cell) && buildingLand(cell);
  const connectedVacant = (cell: Cell) =>
    vacant(cell) && developed.has(tileId(cell));
  const unconnectedVacant = (cell: Cell) =>
    vacant(cell) && !developed.has(tileId(cell));
  // An absorbed settlement can become part of the city footprint during
  // final terrain painting. Keep two genuinely outlying plots in addition.
  const outskirts = (cell: Cell) =>
    cell.terrain !== "city" && !homeParcels.has(tileId(cell));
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
  // Survey the opening board before including acquisitions.
  const surveyedRadius = grownBoardRadius(radius, [
    ...coreRings,
    Math.max(...Array.from(developed, (id) => hexRadius(cells.get(id)!))),
  ]);
  // A bought company's town and plants are wired by the purchase itself.
  for (const id of acquiredSites) developed.add(id);
  // Extend after siting and wiring the fleet so the extra land never moves an opening plot.
  const openingExtent = Math.max(
    ...Array.from(developed, (id) =>
      hexRadius(cells.get(id) ?? regionalTileCoordinates(id)!),
    ),
  );
  // The board grows as the company does: wired, acquired and bought land keeps spare rings
  // beyond it. Paid sites stay on the board even after the fleet shrinks. Rings are appended
  // after siting plants and their connections, so growth never moves an existing tile.
  const boardRadius = Math.max(
    grownBoardRadius(radius, [
      ...coreRings,
      openingExtent,
      ...[...bought].flatMap((id) => {
        const position = regionalTileCoordinates(id);
        return position ? [hexRadius(position)] : [];
      }),
    ]),
    ...[...fixedDams].flatMap(([id, site]) =>
      game.date.year >= (site.availableFromYear ?? 0)
        ? [hexRadius(regionalTileCoordinates(id)!)]
        : [],
    ),
  );
  // Survey the entire inventory even before dated unlocks, keeping river
  // banks stable as the visible board grows. Include the adjacent outlet/bank ring.
  const waterRadius = Math.max(
    surveyedRadius,
    DAM_WATER_RADIUS,
    ...[...fixedDams.keys()].map(
      (id) => hexRadius(regionalTileCoordinates(id)!) + 1,
    ),
  );
  while (radius < Math.max(boardRadius, waterRadius)) addRing();

  for (const id of fixedDams.keys()) {
    const cell = cells.get(id)!;
    if (!freshwater(cell))
      cells.set(id, { ...cell, terrain: "lake", ...schematic });
  }
  const siteOnTile = new Map(pinnedDams);
  if (namedSiting) {
    const dams = remainingNamedDams(game, facilities, namedSiting).filter(
      ({ id }) => !retired.has(id),
    );
    const availableDams = new Set(dams.map(({ id }) => id));
    for (const [id, site] of fixedDams) {
      if (availableDams.has(site.id)) {
        siteOnTile.set(id, site);
        reserved.delete(id);
      }
    }
  }

  for (const id of pinnedDams.keys()) reserved.delete(id);
  // Keep the competitor layout fixed through the survey, then release sold parcels.
  for (const id of acquiredSites) {
    if (acquiredPlantSite(id) && buildingLand(cells.get(id)!)) {
      reserved.delete(id);
      buildSites.add(id);
    }
  }
  // The authored grids keep their opening plots. A curated survey refinement
  // follows siting. A connection alone must not change the surveyed terrain
  // or close the opposite river face on the neighboring tile.
  const refine =
    game.regionalMapVersion === undefined
      ? catalogueRefinedWater(game.location)
      : undefined;
  const bankRiverEdges = new Map<FrontierTerritoryId, number | null>();
  const refinedIds = new Set<FrontierTerritoryId>();
  if (refine) {
    for (const [id, cell] of cells) {
      if (
        reserved.has(id) ||
        developed.has(id) ||
        buildSites.has(id) ||
        reshaped.has(id) ||
        placements.has(id) ||
        siteOnTile.has(id) ||
        competitorSites.has(id)
      )
        continue;
      const patch = refine(cell);
      if (!patch) continue;
      refinedIds.add(id);
      const { passageOnly: _passage, waterMask: _mask, ...unchanged } = cell;
      cells.set(id, {
        ...unchanged,
        terrain:
          patch.terrain ??
          (land(cell) ? cell.terrain : geography.landTerrainAt(cell)),
        ...(patch.terrain && { waterMask: patch.mask }),
        ...(patch.passageOnly && { passageOnly: true }),
      });
    }
    closeSurveyFaces(cells);
  }
  // Before siting, clip surveyed openings to the authored board. After
  // siting, check both sides of every correction, including inferred banks.
  function closeSurveyFaces<T extends Cell>(
    board: Map<FrontierTerritoryId, T>,
    terrainAt?: Map<string, string>,
  ) {
    for (const [id, tile] of board) {
      if (
        terrainAt ? land(tile) : !refine!(tile) || tile.waterMask === undefined
      )
        continue;
      let blocked = 0;
      const lakeEdges: number[] = [];
      neighborIds(tile).forEach((neighborId, edge) => {
        const other = board.get(neighborId);
        if (!other) return;
        if (tile.terrain === "lake" && other.terrain === "lake")
          lakeEdges.push(edge);
        if (terrainAt && !refinedIds.has(id) && !refinedIds.has(neighborId))
          return;
        if (
          land(other) ||
          (other.waterMask !== undefined &&
            !(other.waterMask & (1 << ((edge + 3) % 6))))
        )
          blocked |= 1 << edge;
      });
      if (!blocked) continue;
      // Unsurveyed lakes and dam banks can infer an opening toward a
      // corrected river. Materialize the remaining openings only.
      const mask =
        tile.waterMask ??
        [
          ...waterPorts(tile, terrainAt!, bankRiverEdges.get(id)),
          ...lakeEdges,
        ].reduce((bits, edge) => bits | (1 << edge), 0);
      if (mask & blocked)
        board.set(id, { ...tile, waterMask: mask & ~blocked });
    }
  }
  const tiles: RegionalTile[] = [];
  // Unsurveyed rivers leave a board by its rim: the drawn one, and the banks' wider one.
  const offMapRiverEdges = new Map<FrontierTerritoryId, number | null>();
  const riverExit = (cell: Cell, rings: number) => {
    const edge = HEX_NEIGHBORS.findIndex(([dq, dr]) => {
      const next = { q: cell.q + dq, r: cell.r + dr };
      return (
        !(cells.has(tileId(next)) && hexRadius(next) <= rings) &&
        geography.terrainAt(next) === "river"
      );
    });
    return edge >= 0 ? edge : null;
  };
  for (const [id, cell] of cells) {
    if (cell.terrain === "river" && cell.waterMask === undefined) {
      offMapRiverEdges.set(id, riverExit(cell, boardRadius));
      bankRiverEdges.set(id, riverExit(cell, waterRadius));
    }
    const singleLake =
      cell.terrain === "lake" &&
      geography.terrainAt(cell) === "lake" &&
      isSingleLakeTile(cell, geography.terrainAt);
    const base = {
      ...cell,
      id,
      territoryId: id,
      ...(id === parcel
        ? {
            landmarkCity: visibleLandmarkCity(geography.city, game.date.year),
            landmarkPlantName: plant?.label,
            landmark: plant ? ("plant" as const) : ("protected" as const),
          }
        : {}),
      ...(singleLake ? { singleLake: true as const } : {}),
    };
    const facility = placements.get(id);
    const competitorTown = competitorSites.get(id);
    const named = siteOnTile.get(id);
    const occupiedSiteId = facility?.hydroSiteId;
    const hydroSiteId = named?.id ?? occupiedSiteId;
    tiles.push(
      id === tileId(HOME)
        ? { ...base, city: { name: geography.city, size: citySize } }
        : competitorTown && !competitorTown.assetId
          ? {
              ...base,
              city: {
                name: competitorTown.competitor.town,
                ...(game.municipalUtilities
                  ? { municipal: true as const }
                  : {}),
                size: citySizeFor(competitorTown.competitor.customers),
              },
            }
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
  const occupiedDam = ({ id }: RegionalTile) => {
    const facility = placements.get(id) ?? competitorSites.get(id)?.facility;
    return reshaped.has(id) || (!!facility && isConventionalHydro(facility));
  };
  const banked = new Map(
    bankDamSites(
      tiles.filter((tile) => hexRadius(tile) <= waterRadius),
      (tile) =>
        fixedDams.has(tile.id) ||
        tile.siteKind === "hydro" ||
        occupiedDam(tile),
      regionalDrainage(game.location),
      bankRiverEdges,
    ).map((tile) => [tile.id, tile] as const),
  );
  if (refinedIds.size) {
    const terrainAt = new Map(
      [...banked.values()].map((tile) => [`${tile.q},${tile.r}`, tile.terrain]),
    );
    closeSurveyFaces(banked, terrainAt);
  }
  const bankedTiles = tiles
    .filter((tile) => hexRadius(tile) <= boardRadius)
    .map((tile) => banked.get(tile.id) ?? tile);
  for (const tile of bankedTiles) {
    const project = bankProjects.get(tile.id);
    if (project && tile.terrain === "plains" && available(tile))
      placements.set(tile.id, project);
  }
  // Keep the surveyed urban footprint through towns that interrupt the
  // company's wires. Apply municipal buildings after the terrain survey,
  // and keep the home city first for maps centered on the original hub.
  const surveyed = connectedCityTerrain(bankedTiles);
  // A wire or an opening plant may reach a town beyond the urban core.
  // Keep its parcel ordinary and unlabeled, without overwriting water or relief.
  // A small grid does not urbanize every parcel its wires cross.
  for (const tile of surveyed) {
    if (reach || !homeParcels.has(tile.id) || !developed.has(tile.id)) continue;
    if (tile.terrain === "plains") tile.terrain = "city";
    if (tile.terrain === "river") tile.urbanRiver = true;
  }
  // A named settlement absorbed by an opening wire is not necessarily
  // continuous with the home city's built-up footprint. Keep its ordinary
  // land instead of introducing an isolated city patch.
  const urbanSurveyed = game.municipalUtilities
    ? connectedCityTerrain(surveyed)
    : surveyed;
  const displayTiles = game.municipalUtilities
    ? urbanSurveyed.filter(
        (tile) =>
          !competitorSites.has(tile.id) ||
          !!competitorSites.get(tile.id)?.assetId,
      )
    : urbanSurveyed;
  if (game.municipalUtilities) {
    for (const tile of urbanSurveyed) {
      if (
        !competitorSites.has(tile.id) ||
        competitorSites.get(tile.id)?.assetId
      )
        continue;
      displayTiles.push(
        tile.terrain === "river"
          ? { ...tile, urbanRiver: true }
          : { ...tile, terrain: "city" },
      );
    }
  }
  return {
    tiles: displayTiles,
    offMapRiverEdges,
    developed,
    reserved,
    reshaped,
    buildSites,
    competitorSites,
    acquiredSites,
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
    city: string;
    visibleCity?: string;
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
  const datedSiteOffers = namedSiting
    ? fixedHydroSites(game).filter(
        ({ availableFromYear }) => game.date.year >= (availableFromYear ?? 0),
      ).length
    : undefined;
  const bought = game.regionalConnections?.map(({ tileId }) => tileId);
  const acquired = game.utilityExpansion?.acquisitions.map(
    ({ targetId }) => targetId,
  );
  const key = JSON.stringify([
    game.scenarioId,
    game.customScenario?.hydroInventoryKey,
    game.seed,
    game.startingYear,
    game.startingMonth,
    game.regionalMapVersion,
    game.municipalUtilities,
    municipalReach(game),
    game.startingDemandScale,
    game.demandShapeExponent,
    game.customScenario?.startingCustomers,
    namedSiting,
    citySize,
    datedSiteOffers,
    game.commissionedHydroSiteIds,
    game.retiredRegionalDams,
    bought,
    acquired,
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
  if (
    !cached ||
    cached.key !== key ||
    cached.sources !== sources ||
    cached.visibleCity !== visibleLandmarkCity(cached.city, game.date.year)
  ) {
    const geography = getRegionalGeography(
      game.location,
      game.startingYear,
      game.scenarioId,
      sources,
      game.regionalMapVersion ?? "authored",
    );
    cached = {
      key,
      city: geography.city,
      visibleCity: visibleLandmarkCity(geography.city, game.date.year),
      utility: geography.utility,
      groundClimate: geography.groundClimate,
      sources,
      layout: layoutFor(
        game,
        geography,
        facilities,
        citySize,
        namedSiting,
        new Set(bought),
        (game.municipalUtilities
          ? surveyedMunicipalMarket(game)
          : acquisitionMarketFor(game)
        )?.competitors,
        new Set(acquired),
      ),
    };
    layouts.set(game.location, cached);
  }
  return cached;
}

/** Freeze the original wires before reserving towns. Later builds and sales
 * must never turn a home parcel into a seller or remove a neighbor. */
export function openingMunicipalities(
  game: GameType,
): NonNullable<GameType["municipalUtilities"]> {
  const cities = neighborCities(game.location);
  const { developed, reserved, facilityIds } = regionalLayout(game).layout;
  const opening = new Set([...developed, ...reserved, ...facilityIds.keys()]);
  return {
    excludedTownIds: cities
      .filter((city) => opening.has(tileId(city)))
      .map((city) => city.id),
    openingTiles: [...opening].sort(),
  };
}

/** An inherited plant is already operating at the scenario's actual opening minute. */
function operatingAtOpening(
  startingMonth: number | undefined,
  facility: Pick<FacilityOperatingType, "minuteOperational">,
): boolean {
  return (
    facility.minuteOperational !== undefined &&
    facility.minuteOperational <= scenarioOpeningMinute(startingMonth)
  );
}

/** Quotes use the finished board, including any changes to the sampled city footprint. */
export function regionalTile(game: GameType, id: TerritoryTileId | undefined) {
  if (!id?.startsWith("frontier:")) return undefined;
  return regionalTiles(game).find((tile) => tile.id === id);
}

export function regionalTiles(
  game: GameType,
): readonly TerritoryTileDefinition[] {
  return regionalLayout(game, layouts.get(game.location)?.sources).layout.tiles;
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
      competitorSites,
      acquiredSites,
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
  // A competitor's town and plants stay its own until the company buys it.
  const competitorOwned = (id: FrontierTerritoryId) =>
    competitorSites.has(id) && !acquiredSites.has(id);
  const owns = ({ id }: RegionalTile) =>
    !competitorOwned(id) && (developed.has(id) || receipts.has(id));
  const fade = territoryFade(tiles.filter(owns));
  const homeUtility = acquisitionMarketFor(game)?.home.id;
  const cityUtility = ({ id, city }: TerritoryTileDefinition) => {
    const utilityId =
      city &&
      (competitorSites.get(id as FrontierTerritoryId)?.competitor.id ??
        homeUtility);
    return utilityId ? { utilityId } : {};
  };
  const views = tiles.map((tile): TerritoryTileView => {
    const bought = receipts.has(tile.id);
    const connection = pending.get(tile.id);
    const owned = owns(tile);
    const wired = developed.has(tile.id) || (bought && !connection);
    const facilityId = facilityIds.get(tile.id);
    const facility =
      facilityId === undefined ? undefined : current.get(facilityId);
    const seller = competitorOwned(tile.id)
      ? competitorSites.get(tile.id)
      : undefined;
    if (seller) {
      const asset = seller.facility;
      return {
        tile,
        groundClimate,
        offMapRiverEdge: offMapRiverEdges.get(tile.id),
        ownerName: seller.competitor.name,
        ownerKey: seller.competitor.id,
        owned: false,
        developed: true,
        acquisitionId: seller.competitor.id,
        ...cityUtility(tile),
        ...(asset
          ? {
              facility: {
                name: asset.name ?? asset.fuel ?? "Generator",
                ...(asset.fuel !== undefined ? { fuel: asset.fuel } : {}),
                peakW: asset.peakW ?? 0,
                ...(asset.peakWh !== undefined ? { peakWh: asset.peakWh } : {}),
                yearsToBuildLeft: 0,
              },
            }
          : {}),
        reserved: true,
        visibilityDistance: fade(tile),
        disaster: readDisaster(tile, undefined),
      };
    }
    return {
      tile,
      groundClimate,
      offMapRiverEdge: offMapRiverEdges.get(tile.id),
      ownerName: owned ? utility : "Regional terrain",
      ownerKey: owned ? "you" : undefined,
      owned,
      developed: wired,
      ...cityUtility(tile),
      ...(connection ? { connection } : {}),
      facility,
      operatingFacility: facility,
      buildSite:
        buildingLand(tile) &&
        (buildSites.has(tile.id) ||
          (bought && wired && !facility && !reserved.has(tile.id))),
      reserved: !!facility || reserved.has(tile.id),
      reservoirSite: reshaped.has(tile.id),
      visibilityDistance: fade(tile),
      disaster: readDisaster(tile, facility),
    };
  });
  if (game.multiplayer) return views;
  const protectedViews = holdLessonSite(game, views);
  const blocked = new Set(
    protectedViews.filter((v) => v.reserved).map((v) => v.tile.id),
  );
  const routes = connectionRoutes(
    tiles,
    new Set(tiles.filter(owns).map((t) => t.id)),
    pending,
    (tile) =>
      !blocked.has(tile.id) &&
      !tile.city &&
      regionalConnectionTerrain(tile) &&
      !!regionalTileCoordinates(tile.id),
  );
  return protectedViews.map((view) => {
    const route = routes.get(view.tile.id);
    return route ? { ...view, connectable: true, route } : view;
  });
}

/**
 * The connected site nearest home, inside the guided view, that suits a lesson's project.
 * Outlying land comes first: a city parcel costs a lesson's budget far more.
 */
export function guidedProjectSite(
  views: readonly TerritoryTileView[],
  guide: TutorialBuildGuide,
): TerritoryTileDefinition | undefined {
  const technology = {
    name: guide.name,
    fuel: guide.fuel,
    peakWh: guide.storage ? guide.size : undefined,
  } as Pick<FacilityShoppingType, "name" | "fuel" | "peakWh">;
  return regionalProjectSites(views, technology)
    .filter((tile) => withinGuidedMap(tile))
    .sort(
      (a, b) =>
        Number(isCityTerrain(a)) - Number(isCityTerrain(b)) ||
        hexRadius(a) - hexRadius(b) ||
        a.q - b.q ||
        a.r - b.r,
    )[0];
}

/** A lesson step that prepares an order keeps other projects off the site it will guide to. */
function holdLessonSite(
  game: GameType,
  views: TerritoryTileView[],
): TerritoryTileView[] {
  const guide =
    game.tutorialStep >= 0
      ? getTutorialStep(game)?.reservedBuildGuide
      : undefined;
  const held = guide && guidedProjectSite(views, guide)?.id;
  return held
    ? views.map((view) =>
        view.tile.id === held
          ? { ...view, buildSite: false, reserved: true }
          : view,
      )
    : views;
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
  const maxRadius = MAX_REGIONAL_PLACEMENT_RADIUS;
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
  // Shared checkpoints validate a solo-shaped copy of the grid. Keep its shared siting rules.
  const namedSiting = !projectedCoop && isSoloRegionalGame(game);
  // Only inherited dams can be projected without a chosen plot. A paid
  // project keeps its build index even if a save backdates commissioning.
  if (
    namedSiting &&
    game.facilities.some((facility) => {
      if (!isConventionalHydro(facility)) return false;
      if (!operatingAtOpening(game.startingMonth, facility))
        return facility.tileId === undefined;
      return (
        facility.yearsToBuildLeft !== 0 ||
        facility.costIndexAtBuild !== undefined ||
        (facility.minuteCreated !== scenarioOpeningMinute(game.startingMonth) &&
          !inheritedUtilityDamSite(game, facility.hydroSiteId ?? ""))
      );
    })
  )
    return false;
  const placements = game.facilities.filter(
    ({ tileId }) => tileId !== undefined,
  );
  if (!placements.length) return true;
  const { facilityIds } = regionalLayout(game, undefined, namedSiting).layout;
  return placements.every(({ id, tileId: plot }) => {
    const position = regionalTileCoordinates(plot);
    return position !== undefined && facilityIds.get(tileId(position)) === id;
  });
}

/** Where each competitor's town and plants stand on this game's regional board. */
export function regionalCompetitorSites(
  game: GameType,
): ReadonlyMap<
  FrontierTerritoryId,
  { competitorId: string; assetId?: string }
> {
  regionalMapViews(game);
  const sites = layouts.get(game.location)?.layout.competitorSites;
  return new Map(
    [...(sites ?? [])].map(([id, site]) => [
      id,
      {
        competitorId: site.competitor.id,
        ...(site.assetId ? { assetId: site.assetId } : {}),
      },
    ]),
  );
}

/**
 * A competitor can be bought once company territory touches it: any wired tile the company
 * owns, on land or water, beside one of the competitor's tiles.
 */
export function bordersCompetitor(
  game: GameType,
  competitorId: string,
): boolean {
  if (!marketCompetitor(acquisitionMarketFor(game), competitorId)) return false;
  const views = regionalMapViews(game);
  const wired = new Set(
    views
      .filter(
        ({ owned, developed, connection }) => owned && developed && !connection,
      )
      .map(({ tile }) => tileId(tile)),
  );
  return views.some(
    ({ tile, acquisitionId }) =>
      acquisitionId === competitorId &&
      HEX_NEIGHBORS.some(([dq, dr]) =>
        wired.has(tileId({ q: tile.q + dq, r: tile.r + dr })),
      ),
  );
}
