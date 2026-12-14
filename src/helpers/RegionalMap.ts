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
import { getTutorialStep } from "../data/Scenarios";
import { type TutorialBuildGuide, withinGuidedMap } from "../data/TutorialMap";
import {
  getHydroAvailability,
  getHydroSite,
  isConventionalHydro,
  type HydroSite,
} from "../data/HydroSites";
import {
  connectedCityTiles,
  getRegionalGeography,
  hexRadius,
  regionalHexes,
  REGIONAL_MAP_RADIUS,
  REGIONAL_MAP_TILE_KM,
  type HexCoordinate,
  type RegionalGeography,
  type RegionalGroundClimate,
} from "../data/RegionalGeography";
import { territoryCoordinateHash } from "../data/Territories";
import type { TerritoryTileDefinition } from "../data/TerritoryTiles";
import { CUSTOMER_MARKET_MULTIPLIER } from "./Customers";
import { HEX_NEIGHBORS, isSingleLakeTile, territoryFade } from "./HexNeighbors";
import { grownBoardRadius, MAX_REGIONAL_PLACEMENT_RADIUS } from "./BoardGrowth";
import { cos } from "./Libm";
import { marketCompetitor, utilityMarketFor } from "./UtilityMarket";
import { requiredTerrain } from "./TechnologySiting";
import { readTerritoryDisasters } from "./TerritoryDisasters";
import { isCityRiver, isCityTerrain } from "./CityTerrain";
import { pendingTileConnections } from "./TerritoryConnections";
import type { TerritoryTileView } from "./TerritoryMapState";

const HOME = { q: 0, r: 0 };
const CORE_CELLS = regionalHexes(REGIONAL_MAP_RADIUS);
const MIN_CONNECTED_BUILD_SITES = 2;
/** Vacant reservoirs kept on the board while named dams remain to be built. */
const MIN_RESERVOIR_OFFERS = 2;
// Allow validated plots in the new outer rings as well as the original placement area.
const KM_PER_DEGREE = 111.195;
const distance = (a: HexCoordinate, b: HexCoordinate) =>
  hexRadius({ q: a.q - b.q, r: a.r - b.r });
const tileId = ({ q, r }: HexCoordinate): FrontierTerritoryId =>
  `frontier:${q}:${r}`;

interface Cell extends HexCoordinate {
  terrain: TerrainType;
  urbanRiver?: true;
  waterMask?: number;
  passageOnly?: true;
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

const freshwater = ({ terrain, seasonalLake }: Cell) =>
  !seasonalLake && (terrain === "river" || terrain === "lake");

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
  location: GameType["location"],
  lat: number,
  long: number,
): HexCoordinate {
  const { q, r } = towards(location, lat, long);
  const scale = Math.min(1, REGIONAL_MAP_RADIUS / hexRadius({ q, r }));
  return { q: q * scale, r: r * scale };
}

/** Rings from the home city, without the opening board's scale-down. */
function towards(
  location: GameType["location"],
  lat: number,
  long: number,
): HexCoordinate {
  const latitudeKm = (location.lat - lat) * KM_PER_DEGREE;
  const longitude = ((long - location.long + 540) % 360) - 180;
  const longitudeKm =
    longitude * KM_PER_DEGREE * cos((location.lat * Math.PI) / 180);
  const r = (latitudeKm / REGIONAL_MAP_TILE_KM) * (2 / Math.sqrt(3));
  const q = longitudeKm / REGIONAL_MAP_TILE_KM - r / 2;
  return { q, r };
}

/** Hexes ordered by distance from a point, then by a fixed sweep, for stable tie-breaking. */
function nearestCells(near: HexCoordinate, maxRadius: number): HexCoordinate[] {
  const centre = { q: Math.round(near.q), r: Math.round(near.r) };
  return regionalHexes(maxRadius)
    .filter((cell) => hexRadius(cell) > 0)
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
  location: GameType["location"],
  geography: RegionalGeography,
  competitors: readonly UtilityCompetitorType[],
) {
  const sites = new Map<FrontierTerritoryId, CompetitorSite>();
  const terrain = new Map<FrontierTerritoryId, TerrainType>();
  const terrainAt = (cell: HexCoordinate) =>
    terrain.get(tileId(cell)) ?? geography.terrainAt(cell);
  const free = (cell: HexCoordinate) => !sites.has(tileId(cell));
  const isLand = (cell: HexCoordinate) =>
    land({ ...cell, terrain: terrainAt(cell) });
  for (const competitor of competitors) {
    const target = towards(location, competitor.lat, competitor.long);
    const scale = Math.min(
      1,
      (MAX_REGIONAL_PLACEMENT_RADIUS - 1) / Math.max(1, hexRadius(target)),
    );
    const candidates = nearestCells(
      { q: target.q * scale, r: target.r * scale },
      MAX_REGIONAL_PLACEMENT_RADIUS - 1,
    ).filter((cell) => free(cell) && hexRadius(cell) > 1);
    // A board that is nearly all water, such as a small island's, fills in land for the town.
    const town = candidates.find(isLand) ?? candidates[0];
    if (!isLand(town)) terrain.set(tileId(town), "plains");
    sites.set(tileId(town), { competitor });
    const around = nearestCells(town, MAX_REGIONAL_PLACEMENT_RADIUS).filter(
      (cell) => hexRadius(cell) > 1,
    );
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
            }),
        );
      const cell =
        reservoir ||
        around.find((cell) => free(cell) && isLand(cell)) ||
        around.find(free)!;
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
    | "utilityExpansion"
  >,
  facilities: readonly FacilityOperatingType[],
): HydroSite[] {
  // The year is left out so every unbuilt dam shows its direction, whatever its start date.
  const { status, remaining } = getHydroAvailability(
    { ...game, facilities: [...facilities] },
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
    | "retiredRegionalDams"
    | "utilityExpansion"
  >,
  geography: RegionalGeography,
  facilities: readonly FacilityOperatingType[],
  citySize: CitySizeType,
  bought: ReadonlySet<FrontierTerritoryId> = new Set(),
  competitors: readonly UtilityCompetitorType[] = [],
  acquired: ReadonlySet<string> = new Set(),
) {
  const physical = geography.waterMaskAt !== undefined;
  const sample = (cell: HexCoordinate): Cell => {
    const terrain = geography.terrainAt(cell);
    return {
      ...cell,
      terrain,
      ...(geography.urbanRiverAt(cell) ? { urbanRiver: true } : {}),
      ...(geography.passageOnlyAt?.(cell) ? { passageOnly: true } : {}),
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
  const cells = new Map(CORE_CELLS.map((cell) => [tileId(cell), sample(cell)]));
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
    plotNear(game.location, geography.offshore.lat, geography.offshore.long);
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
  const competition = placeCompetitors(game.location, geography, competitors);
  const competitorSites = competition.sites;
  const acquiredSites = new Set<FrontierTerritoryId>();
  for (const [id, site] of competitorSites) {
    const position = regionalTileCoordinates(id)!;
    while (
      radius < Math.min(MAX_REGIONAL_PLACEMENT_RADIUS, hexRadius(position) + 1)
    )
      addRing();
    const terrain = competition.terrain.get(id);
    if (terrain) cells.set(id, { ...cells.get(id)!, terrain });
    reserved.add(id);
    if (acquired.has(site.competitor.id)) acquiredSites.add(id);
  }
  // An acquired plant keeps its seller's site while the company operates it.
  const acquiredPlantSite = (id: FrontierTerritoryId) =>
    acquiredSites.has(id) &&
    !!competitorSites.get(id)?.assetId &&
    !placements.has(id);

  const retired = new Set<string>();
  for (const receipt of game.retiredRegionalDams ?? []) {
    const position = regionalTileCoordinates(receipt.tileId);
    if (!position) continue;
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
  }

  // Reserve chosen plots before assigning illustrative positions to older plants.
  const projectedFacilities = new Set<number>();
  for (const facility of facilities) {
    const position = regionalTileCoordinates(facility.tileId);
    if (!position) continue;
    while (radius < hexRadius(position)) addRing();
    const id = tileId(position);
    const cell = cells.get(id);
    if (!cell || !(available(cell) || acquiredPlantSite(id))) continue;
    const hydro =
      isConventionalHydro(facility) || facility.name === "Pumped Hydro";
    const offshore = facility.fuel === "Offshore Wind";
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

  // A conventional site's reservoir remains after the plant retires. The existing
  // commissioned inventory keeps its place reserved when several dams share one direction.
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
    const site = getHydroSite(siteId);
    if (!site) continue;
    const position = plotNear(game.location, site.lat, site.lon);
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
      available(cell) && (opening || cell.terrain !== "city");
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

  // A named dam outside the window is drawn as an illustrative reservoir in its direction, as
  // for the commissioned dams above. A new dam therefore always has a reservoir to claim and is
  // never offered dry land. Placed after the fleet, so no existing plant moves.
  for (const dam of remainingNamedDams(game, facilities)) {
    if (reservoirs.filter(available).length >= MIN_RESERVOIR_OFFERS) break;
    const spare = firstSite(
      spareLand(unbought),
      1,
      unbought,
      plotNear(game.location, dam.lat, dam.lon),
    )!;
    const reservoir = { ...spare, terrain: "lake" as const, ...schematic };
    cells.set(tileId(reservoir), reservoir);
    ordinary.splice(ordinary.indexOf(spare), 1);
    reservoirs.push(reservoir);
  }

  // The existing renderer uses the developed hex graph to draw suspended and submerged
  // connections. Trace representative paths to the home city without adding dispatch rules.
  // The home city's own urban area is wired; a competitor's town and plants stop it.
  const developed = new Set(
    connectedCityTiles(
      [...cells.values()].filter((cell) => !competitorSites.has(tileId(cell))),
      HOME,
    ).map(tileId),
  );
  const connectToCity = (cell: Cell) => {
    let current = cell;
    while (!developed.has(tileId(current))) {
      developed.add(tileId(current));
      const { q, r } = current;
      const distanceFromCity = hexRadius(current);
      const inward = HEX_NEIGHBORS.flatMap(([dq, dr]) => {
        const adjacent = cells.get(tileId({ q: q + dq, r: r + dr }));
        return adjacent && hexRadius(adjacent) < distanceFromCity
          ? [adjacent]
          : [];
      });
      // Wires route around a competitor's town and plants where they can.
      const open = inward.filter(
        (cell) =>
          !competitorSites.has(tileId(cell)) || acquiredSites.has(tileId(cell)),
      );
      const next = open.length ? open : inward;
      current =
        next.find((cell) => developed.has(tileId(cell))) ??
        next.find(land) ??
        next[0];
    }
  };
  // A plant on a bought tile is already wired by its receipt. Tracing a representative path
  // from it would hand over every tile along the way without paying for them.
  for (const id of placements.keys())
    if (!bought.has(id) && !acquiredSites.has(id))
      connectToCity(cells.get(id)!);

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
  // A bought company's town and plants are wired by the purchase itself.
  for (const id of acquiredSites) developed.add(id);
  // Extend after siting and wiring the fleet so the extra land never moves an opening plot.
  const openingExtent = Math.max(
    ...Array.from(developed, (id) => hexRadius(cells.get(id)!)),
  );
  // The board grows as the company does: wired, acquired and bought land keeps spare rings
  // beyond it. Paid sites stay on the board even after the fleet shrinks. Rings are appended
  // after siting plants and their connections, so growth never moves an existing tile.
  const boardRadius = grownBoardRadius(radius, [
    openingExtent,
    ...[...bought].flatMap((id) => {
      const position = regionalTileCoordinates(id);
      return position ? [hexRadius(position)] : [];
    }),
  ]);
  while (radius < boardRadius) addRing();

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
    const competitorTown = competitorSites.get(id);
    tiles.push(
      id === tileId(HOME)
        ? { ...base, city: { name: geography.city, size: citySize } }
        : competitorTown && !competitorTown.assetId
          ? {
              ...base,
              city: {
                name: competitorTown.competitor.town,
                size: citySizeFor(competitorTown.competitor.customers),
              },
            }
          : {
              ...base,
              siteKind: freshwater(cell)
                ? "hydro"
                : offshoreWater(cell)
                  ? "wind"
                  : "general",
              maxPeakW: facility?.peakW ?? 0,
              ...(facility?.hydroSiteId
                ? { hydroSiteId: facility.hydroSiteId }
                : {}),
            },
    );
  }
  return {
    tiles,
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
    layout: ReturnType<typeof layoutFor>;
  }
>();

/** Project the fleet onto the regional board and draw its illustrative links. */
export function regionalMapViews(
  game: GameType,
  sources?: DataCenterCustomerSources,
): TerritoryTileView[] {
  const facilities = [...game.facilities].sort((a, b) => a.id - b.id);
  const citySize = growCitySize(game);
  const key = JSON.stringify([
    game.scenarioId,
    game.customScenario?.hydroInventoryKey,
    game.seed,
    game.startingYear,
    game.regionalMapVersion,
    citySize,
    game.commissionedHydroSiteIds,
    game.retiredRegionalDams,
    game.regionalConnections?.map(({ tileId }) => tileId),
    game.utilityExpansion?.acquisitions.map(({ targetId }) => targetId),
    facilities.map(
      ({ id, fuel, name, startingAssetId, hydroSiteId, peakW, tileId }) => [
        id,
        fuel,
        name,
        startingAssetId,
        hydroSiteId,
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
        new Set(game.regionalConnections?.map(({ tileId }) => tileId)),
        utilityMarketFor(game)?.competitors,
        new Set(
          game.utilityExpansion?.acquisitions.map(({ targetId }) => targetId),
        ),
      ),
    };
    layouts.set(game.location, cached);
  }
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
  } = cached;
  const current = new Map(
    facilities.map((facility) => [facility.id, facility]),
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
  const homeUtility = utilityMarketFor(game)?.home.id;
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
  const offered = views.map((view) => {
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
  return holdLessonSite(game, offered);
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
  return tileId(position) === id &&
    hexRadius(position) > 0 &&
    hexRadius(position) <= MAX_REGIONAL_PLACEMENT_RADIUS
    ? position
    : undefined;
}

/**
 * Sites a project may use. A technology that needs a physical resource (see `requiredTerrain`)
 * is offered only the vacant tiles that have it. It never falls back to ordinary land, so a map
 * without that resource offers no site rather than a wrong one. Other technologies use the
 * vacant land already connected to the city.
 */
export function regionalProjectSites(
  views: readonly TerritoryTileView[],
  facility: Pick<FacilityShoppingType, "name" | "fuel" | "peakWh">,
): TerritoryTileDefinition[] {
  const available = views.filter(
    ({ tile, reserved }) =>
      !reserved && !tile.city && regionalTileCoordinates(tile.id),
  );
  const required = requiredTerrain(facility);
  return (
    required
      ? available.filter(
          ({ tile }) =>
            required.includes(tile.terrain) &&
            !tile.seasonalLake &&
            (facility.fuel !== "Offshore Wind" || offshoreWater(tile)),
        )
      : available.filter(({ buildSite }) => buildSite)
  ).map(({ tile }) => tile);
}

export const regionalProjectSite = (
  views: readonly TerritoryTileView[],
  facility: Pick<FacilityShoppingType, "name" | "fuel" | "peakWh">,
  id: TerritoryTileId,
) =>
  regionalProjectSites(views, facility).find(
    ({ id: candidate }) => candidate === id,
  );

export function validRegionalPlacements(game: GameType): boolean {
  const placements = game.facilities.filter(
    ({ tileId }) => tileId !== undefined,
  );
  if (!placements.length) return true;
  if (!placements.every(({ tileId }) => regionalTileCoordinates(tileId)))
    return false;
  const sites = new Map(
    regionalMapViews(game).map(({ tile, operatingFacility }) => [
      tile.id,
      operatingFacility?.id,
    ]),
  );
  return placements.every(({ id, tileId }) => sites.get(tileId!) === id);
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

/** A competitor can be bought once wired company land borders one of its tiles. */
export function bordersCompetitor(
  game: GameType,
  competitorId: string,
): boolean {
  if (!marketCompetitor(utilityMarketFor(game), competitorId)) return false;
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
