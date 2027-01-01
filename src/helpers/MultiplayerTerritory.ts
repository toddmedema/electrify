import { feederFactor } from "./Territories";
import { getMonthYearFromMinute } from "./DateTime";
import {
  quoteRoute,
  connectionRoutes,
  type ConnectionRoute,
} from "./ConnectionRoutes";
import { visibleLandmarkCity } from "../data/LandmarkNames";
import { compatible, landmarkOffsets } from "../data/LandmarkOffsets";
import { landmarkPlant } from "./LandmarkPlants";
import {
  claimConnectionMinute,
  pendingTileConnections,
  tileConnectionDuration,
} from "./TerritoryConnections";
import { bankDamSites } from "./WaterwayFlow";
import { isCityTerrain } from "./CityTerrain";
import {
  type CitySizeType,
  type FacilityOperatingType,
  type FacilityShoppingType,
  type FrontierTerritoryId,
  type GameType,
  type LocationType,
  type TerrainType,
  type TerritoryTileId,
} from "../Types";
import { getViableLocationCount } from "../data/FacilitySites";
import {
  getHydroAvailability,
  getHydroInventoryKey,
  isConventionalHydro,
  offeredHydroSiteIds,
  resolveHydroInventory,
  HYDRO_SITES,
} from "../data/HydroSites";
import {
  connectedCityTerrain,
  connectedCityTiles,
  CURRENT_REGIONAL_MAP_VERSION,
  getRegionalGeography,
  hexRadius,
  regionalGroundClimate,
  regionalHexes,
  REGIONAL_MAP_RADIUS,
  REGIONAL_MAP_TILE_KM,
  type HexCoordinate,
  type RegionalGroundClimate,
} from "../data/RegionalGeography";
import {
  isRegionalMultiplayerVersion,
  type TerritorialMapVersion,
  multiplayerOpeningSite,
  type MultiplayerOpeningSite,
  type RegionalOpeningPlot,
} from "../data/MultiplayerRegions";
import { physicalWater } from "../data/PhysicalWater";
import { catalogueWaterCoverage } from "../data/PhysicalSoloWater";
import {
  nearestRegionalHex,
  regionalProjection,
  sharedRegionalProjection,
} from "../data/RegionalProjection";
import {
  frontierCoordinates,
  territoryCoordinateHash,
} from "../data/Territories";
import type {
  InheritedDam,
  TerritoryTileDefinition,
} from "../data/TerritoryTiles";
import { CUSTOMER_MARKET_MULTIPLIER } from "./Customers";
import {
  HEX_NEIGHBORS,
  isSingleLakeTile,
  STARTING_TERRITORY_BUFFER,
  territoryFade,
} from "./HexNeighbors";
import { grownBoardRadius, MAX_REGIONAL_PLACEMENT_RADIUS } from "./BoardGrowth";
import { cos } from "./Libm";
import { terrainSuitsTechnology } from "./TechnologySiting";
import {
  territoryTilePowerLimit,
  tileFitsFacility,
  tileSupportsFacilityTechnology,
} from "./TerritoryTiles";
import type { TerritoryTileView } from "./TerritoryMapState";

type OpeningSite = MultiplayerOpeningSite;

export interface RegionalOpening {
  locations: LocationType[];
  plots: RegionalOpeningPlot[][];
  /**
   * Backup watts added to each company's generated fleet, in company order. Saved so a restore
   * rebuilds the same opening without forecasting it again.
   */
  backupW: number[];
}

export interface TerritorialState {
  version: TerritorialMapVersion;
  seatIndex: number;
  seatCount: number;
  /** Compact opening plant requirements. The running fleet does not alter the common board. */
  openingSites: OpeningSite[];
  /** Regional boards may give each city a different inherited fleet. */
  regionalOpening?: RegionalOpening;
  startingTileIds: FrontierTerritoryId[];
  homeTileId: FrontierTerritoryId;
  claims: {
    tileId: FrontierTerritoryId;
    minute: number;
    price: number;
    setup?: true;
    connectionMinute?: number;
  }[];
  /** Starting grids only: the plots of the dams that were traded for cash. */
  inheritedDams?: (InheritedDam & { tileId: FrontierTerritoryId })[];
}

type BoardTile = TerritoryTileDefinition & {
  id: FrontierTerritoryId;
  territoryId: FrontierTerritoryId;
  groundClimate?: RegionalGroundClimate;
  landMarket?: LocationType;
};
type BoardGame = Pick<
  GameType,
  "location" | "startingYear" | "scenarioId" | "seed" | "customScenario"
>;
type Cell = HexCoordinate & {
  id: FrontierTerritoryId;
  terrain: TerrainType;
  urbanRiver?: true;
  waterMask?: number;
  passageOnly?: true;
  bankedWater?: true;
  seasonalLake?: true;
  landMarket?: LocationType;
};
const idAt = (q: number, r: number): FrontierTerritoryId =>
  `frontier:${q}:${r}`;
const distance = (a: HexCoordinate, b: HexCoordinate) =>
  hexRadius({ q: a.q - b.q, r: a.r - b.r });
const neighbors = ({ q, r }: HexCoordinate) =>
  HEX_NEIGHBORS.map(([dq, dr]) => idAt(q + dq, r + dr));
const wet = (terrain: TerrainType) =>
  terrain === "river" || terrain === "lake" || terrain === "ocean";
const COMPACT_SITE_LIMIT_W = 1e9;
const OPENING_EMPTY_PLOTS = 2;
const OPENING_TIE_BREAK_ATTEMPTS = 4;
const HEADQUARTERS_DIRECTIONS = [
  [],
  [],
  [0, 3],
  [0, 2, 4],
  [0, 1, 3, 4],
] as const;

function openingSite(facility: FacilityOperatingType): OpeningSite {
  if (isConventionalHydro(facility)) return "hydro";
  if (facility.fuel === "Offshore Wind") return "offshore";
  if (facility.name === "Geothermal") return "geothermal";
  return "land";
}

interface Board {
  projection?: ReturnType<typeof regionalProjection>;
  byId: Map<FrontierTerritoryId, BoardTile>;
  homes: FrontierTerritoryId[];
  starts: FrontierTerritoryId[][];
  /** The outermost ring of `byId`. */
  radius: number;
  /** Unclaimed common land for a ring past the opening board. */
  outerTile: (cell: HexCoordinate) => BoardTile;
}

const cachedBoards = new WeakMap<
  BoardGame["location"],
  { key: string; board: Board }
>();
const boardsByOpening = new WeakMap<
  OpeningSite[] | RegionalOpening,
  { version: TerritorialMapVersion; map: Board }
>();

function boardFor(
  game: BoardGame,
  seatCount: number,
  openingSites: readonly OpeningSite[],
  version: TerritorialMapVersion,
  regionalOpening?: RegionalOpening,
  openingAttempt = 0,
): Board {
  const regional = isRegionalMultiplayerVersion(version);
  if (
    regional &&
    (regionalOpening?.locations.length !== seatCount ||
      regionalOpening.plots.length !== seatCount)
  )
    throw new Error("Invalid regional opening");
  const locations = regionalOpening?.locations ?? [game.location];
  const location = locations[0];
  const fleets =
    regionalOpening?.plots ??
    Array<RegionalOpeningPlot[]>(seatCount).fill(
      openingSites.map((kind) => ({ kind })),
    );
  const key = JSON.stringify([
    game.scenarioId,
    game.startingYear,
    game.seed,
    seatCount,
    regionalOpening ?? openingSites,
    version,
  ]);
  const cached = cachedBoards.get(location);
  if (cached?.key === key) return cached.board;
  const geographies = locations.map((city) =>
    getRegionalGeography(
      city,
      game.startingYear,
      game.scenarioId,
      undefined,
      regional ? CURRENT_REGIONAL_MAP_VERSION : version,
      // Only new regional boards allocate a city footprint to each company.
      regional,
    ),
  );
  const salt = `multiplayer-territory-v1:${location.id}:${game.seed}${openingAttempt ? `:opening-${openingAttempt}` : ""}`;
  const rank = ({ q, r }: HexCoordinate) => territoryCoordinateHash(q, r, salt);
  const rotation = rank({ q: 0, r: 0 }) % HEX_NEIGHBORS.length;
  const plotCount =
    Math.max(...fleets.map((sites) => sites.length)) + OPENING_EMPTY_PLOTS;
  const usualRadius = Math.max(
    REGIONAL_MAP_RADIUS +
      (regional &&
      fleets.some((fleet) => fleet.some(({ kind }) => kind === "offshore"))
        ? 3
        : 1),
    3 + Math.ceil(Math.sqrt(plotCount + 1)),
  );
  const usualAnchorDistance = Math.max(3, usualRadius - 4);
  // If the coarse board cannot fit both openings, sample more cells across the
  // same region. Keep every successful layout from the usual projection.
  const refineOpening =
    regional && openingAttempt >= OPENING_TIE_BREAK_ATTEMPTS;
  const anchorDistance = usualAnchorDistance + (refineOpening ? 1 : 0);
  const radius = refineOpening
    ? Math.ceil((usualRadius * anchorDistance) / usualAnchorDistance)
    : usualRadius;
  const mapRadius = radius + STARTING_TERRITORY_BUFFER + (seatCount - 2);
  const seatCenters = geographies.map(({ center }) => center);
  const projection = regional
    ? sharedRegionalProjection(seatCenters, anchorDistance)
    : undefined;
  const waterCoverage =
    projection && catalogueWaterCoverage(projection, mapRadius);
  const physical =
    projection &&
    physicalWater(projection, mapRadius, undefined, waterCoverage);
  const seatProjections = regional
    ? seatCenters.map((center) => regionalProjection(center))
    : [];
  const anchors = projection
    ? seatCenters.map((center) =>
        nearestRegionalHex(projection.project(center)),
      )
    : HEADQUARTERS_DIRECTIONS[seatCount].map((index) => {
        const [q, r] = HEX_NEIGHBORS[(index + rotation) % HEX_NEIGHBORS.length];
        return { q: q * anchorDistance, r: r * anchorDistance };
      });
  const localArea = (point: HexCoordinate) => {
    let area = 0;
    for (let index = 1; index < locations.length; index++)
      if (distance(point, anchors[index]) < distance(point, anchors[area]))
        area = index;
    return area;
  };
  const sample = (point: HexCoordinate, waterAt = physical): Cell => {
    const area = localArea(point);
    if (projection && waterAt) {
      const world = projection.coordinates(point);
      const local = seatProjections[area].project(world);
      const landCell =
        seatCenters[area] === locations[area]
          ? nearestRegionalHex(local)
          : local;
      const land = geographies[area].landTerrainAt(landCell);
      const water = waterAt(point);
      const urban = land === "city" && water?.terrain === "river";
      return {
        ...point,
        id: idAt(point.q, point.r),
        terrain: water?.terrain ?? land,
        ...(urban ? { urbanRiver: true as const } : {}),
        ...(water?.terrain ? { waterMask: water.mask } : {}),
        ...(water?.passageOnly ? { passageOnly: true as const } : {}),
        ...(water?.terrain === "ocean" && water.passageOnly
          ? { bankedWater: true as const }
          : {}),
        ...(water?.seasonalLake ? { seasonalLake: true as const } : {}),
        landMarket: locations[area],
      };
    }
    return {
      ...point,
      id: idAt(point.q, point.r),
      terrain: geographies[area].terrainAt(point),
      ...(geographies[area].urbanRiverAt(point)
        ? { urbanRiver: true as const }
        : {}),
    };
  };
  const cells = regionalHexes(radius).map((cell) => sample(cell));
  const byCell = new Map(cells.map((cell) => [cell.id, cell]));
  const used = new Map<FrontierTerritoryId, number>();
  const homes = anchors.map((anchor, seat) => {
    const cell = cells
      .filter(
        (cell) =>
          !used.has(cell.id) &&
          (!wet(cell.terrain) || (regional && cell.urbanRiver === true)) &&
          (!regional ||
            (hexRadius(cell) <= radius - 2 &&
              [...used.keys()].every(
                (id) => distance(byCell.get(id)!, cell) >= 1,
              ))),
      )
      .sort(
        (a, b) =>
          distance(a, anchor) - distance(b, anchor) || rank(a) - rank(b),
      )[0];
    used.set(cell.id, seat);
    return cell;
  });

  const unclaimedTile = (cell: Cell): BoardTile => {
    const area = localArea(cell);
    const offshore =
      cell.terrain === "ocean" && !cell.passageOnly && locations[area].offshore;
    return {
      ...cell,
      territoryId: cell.id,
      siteKind: offshore ? "wind" : "general",
      maxPeakW: offshore ? COMPACT_SITE_LIMIT_W : 0,
      ...(regional
        ? {
            groundClimate: geographies[area].groundClimate,
          }
        : {}),
    };
  };
  const byId = new Map<FrontierTerritoryId, BoardTile>(
    cells.map((cell) => [cell.id, unclaimedTile(cell)]),
  );
  homes.forEach((cell, seat) => {
    const geography = geographies[regional ? seat : 0];
    byId.set(cell.id, {
      ...cell,
      terrain: regional && cell.urbanRiver ? "river" : "city",
      territoryId: cell.id,
      city: { name: geography.city, size: "small" },
      ...(regional ? { groundClimate: geography.groundClimate } : {}),
    });
  });

  const landmarks = homes.map((home, seat) => {
    // Shared boards of versions 1 to 3 keep the layout they were drawn with.
    if (!regional) return undefined;
    const offset = landmarkOffsets.get(geographies[seat].city);
    if (!offset) return undefined;
    const id = idAt(home.q + offset[1], home.r + offset[2]);
    const tile = byId.get(id);
    if (!tile || tile.city || used.has(id)) return undefined;
    const plant = landmarkPlant(locations[seat].id, game.startingYear);
    // The shared board is drawn apart from this city, so its parcel can fall on water or
    // on ground the map cannot draw the landmark on. A parcel the scene would leave
    // empty stays ordinary and the plant takes an opening plot. A dam keeps its parcel
    // and is set up as one below.
    const fits =
      plant?.facility.hydroSiteId !== undefined ||
      (compatible(offset[0], tile, [...byId.values()]) &&
        (!plant || (!wet(tile.terrain) && tile.siteKind === "general")));
    if (!fits) return undefined;
    used.set(id, seat);
    byId.set(id, {
      ...tile,
      landmarkCity: geographies[seat].city,
      landmarkPlantName: plant?.label,
      landmark: plant ? "plant" : "protected",
    });
    return { id, plant };
  });

  const access = homes.map((home, seat) => {
    const urban = cells.filter(
      (cell) =>
        !used.has(cell.id) &&
        (regional
          ? localArea(cell) === seat
          : homes.every(
              (other, index) =>
                index === seat || distance(cell, home) < distance(cell, other),
            )),
    );
    const connected = connectedCityTiles(
      [{ ...home, terrain: "city" }, ...urban],
      home,
    ).slice(1);
    for (const { id } of connected) used.set(id, seat);
    return connected.map(({ id }) => id);
  });

  const namedHydro = new Set<FrontierTerritoryId>();
  const ordinaryPad = (tile: BoardTile) =>
    !isCityTerrain(tile) && !wet(tile.terrain) && tile.siteKind === "general";
  const freshwater = ({ terrain, seasonalLake, passageOnly }: BoardTile) =>
    !seasonalLake &&
    !passageOnly &&
    (terrain === "river" || terrain === "lake");
  const positionOfDam = (siteId: string) => {
    const { lat, lon } = HYDRO_SITES[siteId];
    return projection!.project({ lat, long: lon });
  };
  const damPlot = (tile: BoardTile, siteId: string): BoardTile => ({
    ...tile,
    city: undefined,
    terrain: freshwater(tile) ? tile.terrain : "lake",
    ...(!freshwater(tile) ? { waterMask: 0, schematicResource: true } : {}),
    siteKind: "hydro",
    hydroSiteId: siteId,
    maxPeakW: HYDRO_SITES[siteId].maxPeakW,
  });
  const sitedHydro = new Set(
    regionalOpening?.plots.flatMap((plots) =>
      plots.flatMap(({ hydroSiteId }) => (hydroSiteId ? [hydroSiteId] : [])),
    ),
  );
  const fallbackDams: { siteId: string; area: number }[] = [];
  const placeNamedDams = () =>
    locations.forEach((location, area) => {
      const inventory = resolveHydroInventory(
        location,
        getHydroInventoryKey({ ...game, location }),
      );
      if (
        inventory?.status !== "researched" ||
        inventory.newConstructionAllowed === false ||
        location.resources?.hydro === false
      )
        return;
      const offers = offeredHydroSiteIds(inventory);
      if (regional) {
        let hasMapped = false;
        for (const siteId of [...offers].sort(
          (a, b) =>
            HYDRO_SITES[b].maxPeakW - HYDRO_SITES[a].maxPeakW ||
            a.localeCompare(b, "en"),
        )) {
          if (sitedHydro.has(siteId)) {
            // An offer shared between local inventories can already have its
            // real plot. Count that without selecting another plot for the ID.
            if (
              [...namedHydro].some((id) => byId.get(id)?.hydroSiteId === siteId)
            )
              hasMapped = true;
            continue;
          }
          const position = positionOfDam(siteId);
          if (hexRadius(position) > radius + 0.5) continue;
          const candidate = byId.get(
            idAt(
              nearestRegionalHex(position).q,
              nearestRegionalHex(position).r,
            ),
          );
          const choices = candidate
            ? [
                candidate,
                ...neighbors(candidate).flatMap((id) => {
                  const nearby = byId.get(id);
                  return nearby ? [nearby] : [];
                }),
              ]
            : [];
          const mapped = choices
            .filter(
              (tile) =>
                !used.has(tile.id) &&
                !namedHydro.has(tile.id) &&
                freshwater(tile) &&
                distance(tile, position) <= 0.85,
            )
            .sort(
              (a, b) =>
                distance(a, position) - distance(b, position) ||
                rank(a) - rank(b),
            )[0];
          if (!mapped) continue;
          namedHydro.add(mapped.id);
          sitedHydro.add(siteId);
          hasMapped = true;
          byId.set(mapped.id, damPlot(mapped, siteId));
        }
        if (!hasMapped) {
          const siteId = offers.find((id) => !sitedHydro.has(id));
          if (siteId) fallbackDams.push({ siteId, area });
        }
        return;
      }
      for (const siteId of offers) {
        if (sitedHydro.has(siteId)) continue;
        const site = HYDRO_SITES[siteId];
        const kmPerDegree = 111.195;
        const latitude = location.lat - site.lat;
        const longitude = ((site.lon - location.long + 540) % 360) - 180;
        const r =
          (latitude * kmPerDegree * 2) / (Math.sqrt(3) * REGIONAL_MAP_TILE_KM);
        const q =
          (longitude * kmPerDegree * cos((location.lat * Math.PI) / 180)) /
            REGIONAL_MAP_TILE_KM -
          r / 2;
        const scale = Math.min(1, radius / hexRadius({ q, r }));
        const nearest = { q: q * scale, r: r * scale };
        const cell = cells
          .filter(
            (cell) =>
              !used.has(cell.id) &&
              !namedHydro.has(cell.id) &&
              cell.terrain !== "ocean" &&
              (wet(cell.terrain) ||
                // Reserve ordinary land for growth. Several real dams can fall in one
                // coarse cell; a sparse set of implied reservoirs preserves that scale.
                (cell.terrain !== "city" &&
                  rank(cell) % 4 === 0 &&
                  homes.every((home) => distance(home, cell) > 2))),
          )
          .sort(
            (a, b) =>
              distance(a, nearest) +
                (wet(a.terrain) ? 0 : 1) -
                distance(b, nearest) -
                (wet(b.terrain) ? 0 : 1) || rank(a) - rank(b),
          )[0];
        if (!cell) continue;
        namedHydro.add(cell.id);
        sitedHydro.add(siteId);
        byId.set(cell.id, {
          ...cell,
          terrain: wet(cell.terrain) ? cell.terrain : "lake",
          territoryId: cell.id,
          siteKind: "hydro",
          hydroSiteId: siteId,
          maxPeakW: site.maxPeakW,
        });
      }
    });

  const placeGeothermal = () =>
    locations.forEach((location, area) => {
      const inherited =
        regionalOpening?.plots[area].filter(({ kind }) => kind === "geothermal")
          .length ?? 0;
      const geothermal =
        (getViableLocationCount(location, "Geothermal") ?? 0) *
          (regional ? 1 : seatCount) -
        inherited;
      if (geothermal <= 0) return;
      cells
        .filter(
          (cell) =>
            // Conventional geothermal sits on relief; a plain gets no named site.
            terrainSuitsTechnology(cell.terrain, { fuel: "Geothermal" }) &&
            (!regional || localArea(cell) === area) &&
            !used.has(cell.id) &&
            !namedHydro.has(cell.id) &&
            homes.every((home) => distance(home, cell) > 1),
        )
        .sort((a, b) => rank(a) - rank(b))
        .slice(0, geothermal)
        .forEach((cell) => {
          byId.set(cell.id, {
            ...cell,
            ...(regional
              ? { groundClimate: byId.get(cell.id)?.groundClimate }
              : {}),
            territoryId: cell.id,
            siteKind: "geothermal",
            maxPeakW: COMPACT_SITE_LIMIT_W,
          });
        });
    });

  if (!regional) {
    placeNamedDams();
    placeGeothermal();
  }

  const starts = homes.map(({ id }) => [id]);
  // Grow all openings together. Favor compact neighborhoods and leave neutral border cells when
  // the terrain permits. The spare plots are assigned before inherited special facilities, so
  // every company can build immediately even with a very specialized opening fleet.
  const plotOrders = fleets.map((fleet) =>
    [
      ...fleet,
      ...Array<RegionalOpeningPlot>(OPENING_EMPTY_PLOTS).fill({ kind: "land" }),
    ]
      .map((plot, slot) => ({ ...plot, slot }))
      .sort((a, b) => Number(b.kind === "land") - Number(a.kind === "land")),
  );
  const openingPath = (initial: BoardTile[]) => {
    const visited = new Set([...used.keys(), ...initial.map(({ id }) => id)]);
    const steps = initial.map((tile) => ({
      tile,
      path: [] as FrontierTerritoryId[],
    }));
    for (const { tile, path } of steps) {
      if (namedHydro.has(tile.id) || tile.city) continue;
      for (const id of neighbors(tile)) {
        const next = byId.get(id);
        if (!next || visited.has(id) || namedHydro.has(id)) continue;
        visited.add(id);
        steps.push({ tile: next, path: [...path, tile.id] });
      }
    }
    return steps;
  };
  for (let index = 0; index < plotCount; index++) {
    for (const [seat, home] of homes.entries()) {
      const plotSpec = plotOrders[seat][index];
      if (!plotSpec) continue;
      const { kind, slot, hydroSiteId } = plotSpec;
      const owned = starts[seat];
      const landmark = landmarks[seat];
      if (
        landmark?.plant &&
        plotSpec.assetId === landmark.plant.facility.assetId &&
        !owned.includes(landmark.id)
      ) {
        owned[slot + 1] = landmark.id;
        // A named dam's parcel is a dam site like any other opening dam's.
        if (hydroSiteId)
          byId.set(landmark.id, damPlot(byId.get(landmark.id)!, hydroSiteId));
        continue;
      }
      const candidates = [
        ...new Set(
          [...owned, ...access[seat]]
            .filter(Boolean)
            .flatMap((id) => neighbors(byCell.get(id)!)),
        ),
      ]
        .filter((id) => !used.has(id) && !(hydroSiteId && namedHydro.has(id)))
        .flatMap((id) => {
          const tile = byId.get(id);
          return tile ? [tile] : [];
        });
      const native = (tile: BoardTile) =>
        kind === "land"
          ? (!wet(tile.terrain) || (regional && tile.urbanRiver === true)) &&
            tile.siteKind === "general"
          : kind === "offshore"
            ? tile.terrain === "ocean" && !tile.passageOnly
            : kind === "hydro"
              ? freshwater(tile)
              : kind === "pumpedHydro"
                ? tile.terrain === "hills" || tile.terrain === "mountain"
                : tile.siteKind === "geothermal" ||
                  (regional &&
                    terrainSuitsTechnology(tile.terrain, {
                      fuel: "Geothermal",
                    }));
      const cost = (tile: BoardTile) =>
        distance(tile, home) +
        (native(tile) ? 0 : wet(tile.terrain) ? 12 : 5) +
        (namedHydro.has(tile.id) ? 8 : 0) +
        (kind === "land" && tile.terrain === "city" ? 6 : 0) +
        (neighbors(tile).some(
          (near) => used.has(near) && used.get(near) !== seat,
        )
          ? 10
          : 0);
      let plot = candidates.sort(
        (a, b) => cost(a) - cost(b) || rank(a) - rank(b),
      )[0];
      if (regional && (!plot || !native(plot) || hydroSiteId)) {
        const position = hydroSiteId ? positionOfDam(hydroSiteId) : undefined;
        const outside = position !== undefined && hexRadius(position) > radius;
        const target =
          position && outside
            ? {
                q: (position.q * radius) / hexRadius(position),
                r: (position.r * radius) / hexRadius(position),
              }
            : position;
        const reachable = openingPath(candidates);
        const nativePlots = reachable.filter(
          ({ tile }) => !namedHydro.has(tile.id) && native(tile),
        );
        const preferred = nativePlots.filter(
          ({ tile }) => !position || distance(tile, position) <= 1.15,
        );
        const overlay =
          kind === "land"
            ? []
            : reachable.filter(({ tile }) => ordinaryPad(tile));
        // A named dam on the repaired map may also need reachable freshwater
        // if it lies inside the opening but cannot use any nearby plot.
        const nearby =
          preferred.length > 0
            ? preferred
            : overlay.length === 0 && hydroSiteId
              ? nativePlots
              : overlay;
        const selected = nearby.sort(
          (a, b) =>
            (target
              ? distance(a.tile, target) - distance(b.tile, target)
              : 0) ||
            a.path.length - b.path.length ||
            cost(a.tile) - cost(b.tile) ||
            rank(a.tile) - rank(b.tile),
        )[0];
        if (!selected) {
          // Try deterministic allocation orders at the usual resolution first.
          // Then retry at a finer resolution.
          const attempts = OPENING_TIE_BREAK_ATTEMPTS * 2;
          if (openingAttempt + 1 < attempts)
            return boardFor(
              game,
              seatCount,
              openingSites,
              version,
              regionalOpening,
              openingAttempt + 1,
            );
          throw new Error(
            `No space for a connected opening territory (${locations[seat].id}, ${kind})`,
          );
        }
        plot = selected.tile;
        for (const id of selected.path) {
          used.set(id, seat);
          access[seat].push(id);
        }
      }
      if (!plot) throw new Error("No space for a connected opening territory");
      used.set(plot.id, seat);
      owned[slot + 1] = plot.id;
      if (regional) {
        if (hydroSiteId) byId.set(plot.id, damPlot(plot, hydroSiteId));
        else if (kind === "offshore" || kind === "geothermal")
          byId.set(plot.id, {
            ...plot,
            city: undefined,
            terrain:
              kind === "offshore"
                ? "ocean"
                : native(plot)
                  ? plot.terrain
                  : "hills",
            siteKind: kind === "offshore" ? "wind" : "geothermal",
            maxPeakW: COMPACT_SITE_LIMIT_W,
            ...(!native(plot) ? { waterMask: 0, schematicResource: true } : {}),
          });
        else if ((kind === "pumpedHydro" || kind === "hydro") && !native(plot))
          byId.set(plot.id, {
            ...plot,
            terrain: kind === "pumpedHydro" ? "hills" : "lake",
            waterMask: 0,
            schematicResource: true,
          });
        continue;
      }
      if (hydroSiteId) {
        byId.set(plot.id, {
          ...plot,
          city: undefined,
          terrain: native(plot) ? plot.terrain : "lake",
          siteKind: "hydro",
          hydroSiteId,
          maxPeakW: HYDRO_SITES[hydroSiteId].maxPeakW,
        });
      }
      if (kind === "pumpedHydro" && !native(plot)) {
        byId.set(plot.id, {
          ...byCell.get(plot.id)!,
          groundClimate: plot.groundClimate,
          terrain: "hills",
          territoryId: plot.id,
          siteKind: "general",
          maxPeakW: 0,
        });
      }
      if (kind === "land" && !native(plot)) {
        // Opening grids have prepared industrial pads. Named resource plots stay unchanged.
        const cell = byCell.get(plot.id)!;
        byId.set(plot.id, {
          ...cell,
          terrain: wet(cell.terrain) ? "plains" : cell.terrain,
          territoryId: cell.id,
          siteKind: "general",
          maxPeakW: 0,
        });
      }
    }
  }
  if (regional) {
    placeNamedDams();
    placeGeothermal();
  }
  for (const { siteId, area } of fallbackDams) {
    if (sitedHydro.has(siteId)) continue;
    const position = positionOfDam(siteId);
    const scale = Math.min(1, radius / hexRadius(position));
    const target = { q: position.q * scale, r: position.r * scale };
    const reachable = new Set([...starts[area], ...access[area]]);
    for (const id of reachable) {
      for (const next of neighbors(byCell.get(id)!)) {
        const tile = byId.get(next);
        if (tile && !tile.city && (!used.has(next) || used.get(next) === area))
          reachable.add(next);
      }
    }
    const tile = [...reachable]
      .map((id) => byId.get(id)!)
      .filter((candidate) => !used.has(candidate.id) && ordinaryPad(candidate))
      .sort(
        (a, b) =>
          distance(a, target) - distance(b, target) || rank(a) - rank(b),
      )[0];
    if (!tile) continue;
    sitedHydro.add(siteId);
    byId.set(tile.id, damPlot(tile, siteId));
  }
  starts.forEach((owned, seat) => owned.push(...access[seat]));

  // Extra companies get more common frontier. Append it after siting headquarters, the
  // inherited fleet and named resources so saved companies retain their exact opening layout.
  for (const cell of regionalHexes(mapRadius)) {
    if (hexRadius(cell) <= radius) continue;
    const id = idAt(cell.q, cell.r);
    byId.set(id, unclaimedTile(sample(cell)));
  }

  for (const [id, tile] of byId) {
    if (
      !tile.schematicResource &&
      isSingleLakeTile(tile, ({ q, r }) =>
        physical
          ? physical({ q, r })?.terrain
          : (byId.get(idAt(q, r))?.terrain ?? sample({ q, r }).terrain),
      )
    )
      byId.set(id, { ...tile, singleLake: true });
  }

  // Rings past the opening are sampled from water traced out to the ring limit. The opening's
  // own water keeps its original extent, so growth never changes an existing tile.
  let outerWater: typeof physical;
  const grownWater = () =>
    projection &&
    (outerWater ??= physicalWater(
      projection,
      MAX_REGIONAL_PLACEMENT_RADIUS,
      undefined,
      catalogueWaterCoverage(projection, MAX_REGIONAL_PLACEMENT_RADIUS),
    ));
  const outerTile = (cell: HexCoordinate): BoardTile => {
    const water = grownWater();
    const tile = unclaimedTile(sample(cell, water));
    return !tile.schematicResource &&
      isSingleLakeTile(tile, (near) =>
        water ? water(near)?.terrain : sample(near).terrain,
      )
      ? { ...tile, singleLake: true }
      : tile;
  };

  const finishedTiles = new Map(
    connectedCityTerrain(
      bankDamSites([...byId.values()], (tile) => tile.siteKind === "hydro"),
    ).map((tile) => [tile.id, tile] as const),
  );
  if (waterCoverage?.refinements?.length) {
    // Dam siting may turn a wet cell into a dry bank. Close the remaining
    // face on its neighbor too; do not touch edges leaving the visible board.
    for (const tile of finishedTiles.values()) {
      if (!wet(tile.terrain) || tile.schematicResource || !tile.waterMask)
        continue;
      const waterMask = neighbors(tile).reduce((mask, id, edge) => {
        const neighbor = finishedTiles.get(id);
        return neighbor && !wet(neighbor.terrain) && wet(byId.get(id)!.terrain)
          ? mask & ~(1 << edge)
          : mask;
      }, tile.waterMask);
      if (waterMask !== tile.waterMask)
        finishedTiles.set(tile.id, { ...tile, waterMask });
    }
  }
  const board = {
    byId: finishedTiles,
    projection,
    homes: homes.map(({ id }) => id),
    starts,
    radius: mapRadius,
    outerTile,
  };
  cachedBoards.set(location, { key, board });
  return board;
}

export function createMultiplayerTerritory(
  game: GameType,
  seatIndex: number,
  seatCount: number,
  version: TerritorialMapVersion,
  regionalOpening?: RegionalOpening,
): GameType {
  if (
    !game.multiplayer ||
    !Number.isInteger(seatIndex) ||
    seatIndex < 0 ||
    seatIndex >= seatCount ||
    !Number.isInteger(seatCount) ||
    seatCount < 2 ||
    seatCount > 4
  ) {
    throw new Error("Invalid company placement");
  }
  const openingFleet = [...game.facilities].sort((a, b) => a.id - b.id);
  const regionalPlots = regionalOpening?.plots[seatIndex];
  const openingSites =
    regionalPlots?.map(({ kind }) => kind) ?? openingFleet.map(openingSite);
  const board = boardFor(
    game,
    seatCount,
    openingSites,
    version,
    regionalOpening,
  );
  const startingTileIds = [...board.starts[seatIndex]];
  const remainingPlots = openingSites.map((kind, slot) => ({
    kind,
    id: startingTileIds[slot + 1],
    hydroSiteId: regionalPlots?.[slot].hydroSiteId,
    label: regionalPlots?.[slot].label,
    assetId: regionalPlots?.[slot].assetId,
  }));
  const tileForFacility = new Map(
    openingFleet.map((facility) => {
      // A generic land slot can precede the named plant. Match the label
      // before considering anonymous plots of the same technology.
      const named = remainingPlots.findIndex(
        (plot) =>
          plot.assetId === facility.startingAssetId &&
          plot.label === facility.name &&
          (!regionalPlots || plot.hydroSiteId === facility.hydroSiteId),
      );
      const slot =
        named >= 0
          ? named
          : remainingPlots.findIndex(
              ({ kind, hydroSiteId, label }) =>
                !label &&
                kind ===
                  (regionalPlots
                    ? multiplayerOpeningSite(facility)
                    : openingSite(facility)) &&
                (!regionalPlots || hydroSiteId === facility.hydroSiteId),
            );
      if (slot === -1) throw new Error("Missing regional opening plot");
      return [facility.id, remainingPlots.splice(slot, 1)[0].id] as const;
    }),
  );
  const inheritedDams =
    game.multiplayer.buildingStartingGrid || !regionalOpening
      ? openingFleet.flatMap((plant) =>
          isConventionalHydro(plant) && plant.hydroSiteId
            ? [
                {
                  tileId: tileForFacility.get(plant.id)!,
                  hydroSiteId: plant.hydroSiteId,
                  maxPeakW: plant.peakW,
                },
              ]
            : [],
        )
      : [];
  return {
    ...game,
    facilities: game.facilities.map((facility) => ({
      ...facility,
      tileId: tileForFacility.get(facility.id),
    })),
    multiplayer: {
      ...game.multiplayer,
      territorial: {
        version,
        seatIndex,
        seatCount,
        openingSites,
        ...(regionalOpening ? { regionalOpening } : {}),
        startingTileIds,
        homeTileId: board.homes[seatIndex],
        claims: [],
        ...(inheritedDams.length > 0 && { inheritedDams }),
      },
    },
  };
}

const grownBoards = new WeakMap<Board, Map<number, Board>>();

const tileRings = new Map<string, number>();
function tileRing(id: string): number {
  let ring = tileRings.get(id);
  if (ring === undefined) {
    const position = frontierCoordinates(id);
    tileRings.set(id, (ring = position ? hexRadius(position) : 0));
  }
  return ring;
}

/**
 * The common board grows as companies do: every company's land keeps spare rings beyond it
 * (`grownBoardRadius`). Each client reads all companies' land from the shared owners, so they
 * draw the same board; a claim always borders the claimant's own land, which is enough to
 * check it. Rings are appended, so the opening board and its tiles never change.
 */
function grown(game: GameType, board: Board): Board {
  // Every tile lookup checks this, and catalogue quotes can treat hundreds of
  // reachable tiles as claimed, so avoid reparsing or copying the id lists.
  let farthest = 0;
  const reach = (id: string) => {
    farthest = Math.max(farthest, tileRing(id));
  };
  const state = game.multiplayer?.territorial;
  state?.startingTileIds.forEach(reach);
  state?.claims.forEach(({ tileId }) => reach(tileId));
  Object.keys(game.multiplayer?.tileOwners ?? {}).forEach(reach);
  const radius = grownBoardRadius(board.radius, [farthest]);
  if (radius === board.radius) return board;
  let sizes = grownBoards.get(board);
  if (!sizes) grownBoards.set(board, (sizes = new Map()));
  let result = sizes.get(radius);
  if (!result) {
    const tiles = [...board.byId.values()];
    for (const cell of regionalHexes(radius))
      if (hexRadius(cell) > board.radius) tiles.push(board.outerTile(cell));
    const byId = new Map(
      connectedCityTerrain(tiles).map((tile) => [tile.id, tile]),
    );
    result = { ...board, byId, radius };
    sizes.set(radius, result);
  }
  return result;
}

function openingBoard(game: GameType) {
  const state = game.multiplayer?.territorial;
  if (!state) return undefined;
  const openings = state.regionalOpening ?? state.openingSites;
  let board = boardsByOpening.get(openings);
  if (!board || board.version !== state.version) {
    board = {
      version: state.version,
      map: boardFor(
        game,
        state.seatCount,
        state.openingSites,
        state.version,
        state.regionalOpening,
      ),
    };
    boardsByOpening.set(openings, board);
  }
  return board.map;
}

/** Opening retries can refine the projection. Claims never change it. */
export function multiplayerTerritoryProjection(game: GameType) {
  return openingBoard(game)?.projection;
}

function territories(game: GameType) {
  const board = openingBoard(game);
  return board && grown(game, board);
}

const damTiles = new WeakMap<InheritedDam, BoardTile>();

/** An inherited dam's plot can rebuild that dam even on older shared boards. */
function withInheritedDam(game: GameType, tile: BoardTile): BoardTile {
  if (
    tile.landmarkCity &&
    !visibleLandmarkCity(tile.landmarkCity, game.date.year)
  )
    tile = { ...tile, landmarkCity: undefined };
  const dam = game.multiplayer?.territorial?.inheritedDams?.find(
    ({ tileId }) => tileId === tile.id,
  );
  if (!dam || tile.city) return tile;
  let marked = damTiles.get(dam);
  if (!marked) {
    const { hydroSiteId, maxPeakW } = dam;
    marked = { ...tile, inheritedDam: { hydroSiteId, maxPeakW } };
    damTiles.set(dam, marked);
  }
  return marked;
}

/** One board for a whole pass: resolving it rechecks every claim. */
function tileLookup(game: GameType) {
  const board = territories(game);
  return (id: unknown) => {
    const tile =
      typeof id === "string"
        ? board?.byId.get(id as FrontierTerritoryId)
        : undefined;
    return tile && withInheritedDam(game, tile);
  };
}

export function multiplayerTerritoryTile(game: GameType, id: unknown) {
  return tileLookup(game)(id);
}

export function multiplayerTerritoryTiles(game: GameType) {
  return [...(territories(game)?.byId.values() ?? [])].map((tile) =>
    withInheritedDam(game, tile),
  );
}

export function multiplayerOwnedTileIds(game: GameType): FrontierTerritoryId[] {
  const state = game.multiplayer?.territorial;
  return state
    ? [...state.startingTileIds, ...state.claims.map(({ tileId }) => tileId)]
    : [];
}

export function multiplayerTerritoryClaimable(tile: TerritoryTileDefinition) {
  return (
    !tile.city &&
    tile.landmark !== "protected" &&
    (tile.terrain === "river" ||
      tile.singleLake ||
      !wet(tile.terrain) ||
      (tile.terrain === "ocean"
        ? tile.siteKind === "wind"
        : !!tile.hydroSiteId))
  );
}

const claimPrice: Record<TerrainType, number> = {
  plains: 2_400_000,
  city: 2_400_000,
  forest: 3_000_000,
  hills: 2_800_000,
  mountain: 3_500_000,
  river: 3_000_000,
  lake: 3_000_000,
  ocean: 3_500_000,
};

function claimRoutes(game: GameType, tiles: BoardTile[]) {
  return connectionRoutes(
    tiles,
    new Set(multiplayerOwnedTileIds(game)),
    pendingTileConnections(game),
    (tile) =>
      multiplayerTerritoryClaimable(tile) &&
      !game.multiplayer?.tileOwners?.[tile.id],
  );
}

function quoteClaim(
  game: GameType,
  route: ConnectionRoute,
  tileAt: ReturnType<typeof tileLookup>,
) {
  const duration = game.multiplayer?.buildingStartingGrid
    ? 0
    : tileConnectionDuration(game.difficulty);
  const factor = feederFactor(
    getMonthYearFromMinute(game.date.minute, game.startingYear).year,
  );
  return {
    ...quoteRoute(route, game.date.minute, duration, (tileId) => ({
      price: claimPrice[tileAt(tileId)!.terrain] * factor,
    })),
    territorial: true as const,
  };
}

/** Every reachable tile's route in one pass. Quote many tiles from this. */
export function multiplayerClaimRoutes(game: GameType) {
  return claimRoutes(game, multiplayerTerritoryTiles(game));
}

export function multiplayerClaimQuote(
  game: GameType,
  id: unknown,
  knownRoute?: ConnectionRoute,
) {
  const tileAt = tileLookup(game);
  const tile = tileAt(id);
  if (
    !tile ||
    !multiplayerTerritoryClaimable(tile) ||
    game.multiplayer?.tileOwners?.[tile.id] ||
    multiplayerOwnedTileIds(game).includes(tile.id)
  )
    return undefined;
  const route = knownRoute ?? multiplayerClaimRoutes(game).get(tile.id);
  return route && quoteClaim(game, route, tileAt);
}

export function multiplayerClaimQuotes(game: GameType) {
  const tileAt = tileLookup(game);
  return [...multiplayerClaimRoutes(game).values()].map((route) =>
    quoteClaim(game, route, tileAt),
  );
}

/** Replay validates one receipt at a time, including upstream construction delays. */
export function validClaimStep(
  game: GameType,
  receipt: TerritorialState["claims"][number],
) {
  const tile = multiplayerTerritoryTile(game, receipt.tileId);
  if (
    !tile ||
    !multiplayerTerritoryClaimable(tile) ||
    claimPrice[tile.terrain] *
      feederFactor(
        getMonthYearFromMinute(receipt.minute, game.startingYear).year,
      ) !==
      receipt.price
  )
    return false;
  const owned = new Set(multiplayerOwnedTileIds(game));
  const adjacent = neighbors(tile).filter((id) => owned.has(id));
  if (!adjacent.length) return false;
  const claims = game.multiplayer!.territorial!.claims;
  if (receipt.connectionMinute === undefined) {
    // Separate orders can build in parallel, but at least one adjacent
    // starting tile or earlier purchase must be live by this tower's finish.
    const finish = claimConnectionMinute(receipt, game.difficulty);
    return adjacent.some((id) => {
      const parent = claims.find((c) => c.tileId === id);
      return (
        !parent || claimConnectionMinute(parent, game.difficulty) <= finish
      );
    });
  }
  // A route step never finishes before a tower of its own could.
  if (
    receipt.setup ||
    receipt.connectionMinute <
      receipt.minute + tileConnectionDuration(game.difficulty)
  )
    return false;
  return adjacent.some((id) => {
    const parent = claims.find((c) => c.tileId === id);
    return (
      parent &&
      claimConnectionMinute(parent, game.difficulty) > receipt.minute &&
      (receipt.connectionMinute ===
        claimConnectionMinute(parent, game.difficulty) ||
        receipt.connectionMinute ===
          claimConnectionMinute(parent, game.difficulty) +
            tileConnectionDuration(game.difficulty))
    );
  });
}

/** Ready can end setup without advancing the clock. Keep the phase on the receipt. */
export function multiplayerClaimReceipt(
  game: GameType,
  {
    tileId,
    price,
    connectionMinute,
  }: Pick<
    TerritorialState["claims"][number],
    "tileId" | "price" | "connectionMinute"
  >,
): TerritorialState["claims"][number] {
  return {
    tileId,
    price,
    minute: game.date.minute,
    ...(game.multiplayer?.buildingStartingGrid && { setup: true }),
    ...(connectionMinute !== undefined &&
      connectionMinute >
        game.date.minute + tileConnectionDuration(game.difficulty) && {
        connectionMinute,
      }),
  };
}

/** Use prospective rights for site and Hydro inventory pricing without spending cash. */
export function withMultiplayerProjectClaims(
  game: GameType,
  claims: readonly Pick<
    TerritorialState["claims"][number],
    "tileId" | "price"
  >[],
): GameType {
  const multiplayer = game.multiplayer;
  const territory = multiplayer?.territorial;
  if (!multiplayer || !territory || !claims.length) return game;
  return {
    ...game,
    multiplayer: {
      ...multiplayer,
      territorial: {
        ...territory,
        claims: [
          ...territory.claims,
          ...claims.map((claim) => multiplayerClaimReceipt(game, claim)),
        ],
      },
    },
  };
}

/** Maximum bipartite matching. A new border may free another pair by
 * switching which neighbor an existing tile connects to. */
export function borderPairs(
  here: readonly FrontierTerritoryId[],
  there: ReadonlySet<string>,
) {
  const matches = new Map<FrontierTerritoryId, FrontierTerritoryId>();
  const pair = (
    id: FrontierTerritoryId,
    seen: Set<FrontierTerritoryId>,
  ): boolean => {
    const cell = frontierCoordinates(id);
    if (!cell) return false;
    for (const next of neighbors(cell).sort()) {
      if (!there.has(next) || seen.has(next)) continue;
      seen.add(next);
      const previous = matches.get(next);
      if (previous === undefined || pair(previous, seen)) {
        matches.set(next, id);
        return true;
      }
    }
    return false;
  };
  for (const id of [...here].sort()) pair(id, new Set());
  return Array.from(matches, ([b, a]) => ({ a, b }));
}

export function borderCapacityW(baseW: number, pairs: number) {
  return pairs ? baseW * (1 + (pairs - 1) / 2) : 0;
}

export function multiplayerBorderPairs(
  gameA: GameType,
  gameB: GameType,
  completedBy?: number,
) {
  const eligible = (game: GameType) => {
    const state = game.multiplayer?.territorial;
    if (!state) return [];
    if (completedBy === undefined) return multiplayerOwnedTileIds(game);
    return [
      ...state.startingTileIds,
      ...state.claims
        .filter((c) => claimConnectionMinute(c, game.difficulty) <= completedBy)
        .map((c) => c.tileId),
    ];
  };
  return borderPairs(eligible(gameA), new Set(eligible(gameB)));
}

export function multiplayerBorderConnection(
  gameA: GameType,
  gameB: GameType,
  completedBy?: number,
) {
  return multiplayerBorderPairs(gameA, gameB, completedBy)[0];
}

/** Compare completed routes, including already purchased construction on both sides. */
export function borderCapacityChanges(
  game: GameType,
  purchases: readonly { tileId: FrontierTerritoryId }[],
) {
  const mp = game.multiplayer;
  if (!mp?.territorial || !mp.tileOwners || !purchases.length) return [];
  const here = multiplayerOwnedTileIds(game);
  const after = [...here, ...purchases.map((step) => step.tileId)];
  const owners = Object.entries(mp.tileOwners);
  return (mp.peers ?? []).flatMap((peer) => {
    if (peer.retired) return [];
    const there = new Set(
      owners.flatMap(([id, owner]) => (owner?.seat === peer.id ? [id] : [])),
    );
    const before = borderPairs(here, there).length;
    const count = borderPairs(after, there).length;
    if (count <= before) return [];
    const base = peer.trading?.baseCapacityW ?? peer.corridor.capacityW;
    return [
      {
        name: peer.name,
        pending: owners.some(
          ([, owner]) =>
            owner?.connection &&
            (owner.seat === peer.id || owner.seat === mp.seat),
        ),
        fromW: borderCapacityW(base, before),
        toW: borderCapacityW(base, count),
      },
    ];
  });
}

export function multiplayerHydroAvailability(
  game: GameType,
  peakW: number,
  tileId?: TerritoryTileId,
) {
  const own = multiplayerOwnedTileIds(game).filter(
    (id) => tileId === undefined || tileId === id,
  );
  const sites = new Map<string, number>();
  const offer = (siteId: string, limit: number) =>
    sites.set(siteId, Math.max(limit, sites.get(siteId) ?? 0));
  const tileAt = tileLookup(game);
  for (const id of own) {
    const tile = tileAt(id);
    if (!tile || game.facilities.some((facility) => facility.tileId === id))
      continue;
    const { inheritedDam, hydroSiteId } = tile;
    if (inheritedDam) offer(inheritedDam.hydroSiteId, inheritedDam.maxPeakW);
    if (hydroSiteId) offer(hydroSiteId, Infinity);
  }
  const availability = getHydroAvailability(
    game,
    peakW,
    undefined,
    undefined,
    sites,
  );
  const inherited = multiplayerTerritoryTile(game, tileId)?.inheritedDam;
  const replacement =
    inherited &&
    availability.eligible.find(({ id }) => id === inherited.hydroSiteId);
  return replacement
    ? { ...availability, selected: replacement }
    : availability;
}

type SiteFacility = Pick<
  FacilityShoppingType,
  "name" | "fuel" | "peakW" | "peakWh"
>;

export function multiplayerBuildAvailability(
  game: GameType,
  facility: SiteFacility,
  tileId?: TerritoryTileId,
): {
  buildable: boolean;
  tileId?: FrontierTerritoryId;
  reason?: string;
  remaining: number;
  total: number;
  maxPeakW: number;
  openLimitW?: readonly number[];
} {
  const own = new Set(multiplayerOwnedTileIds(game));
  const occupied = new Set(game.facilities.map((plant) => plant.tileId));
  const sourceIds = tileId === undefined ? own : [tileId];
  const tileAt = tileLookup(game);
  const compatible = [...sourceIds].flatMap((id) => {
    const tile = tileAt(id);
    return tile &&
      own.has(tile.id) &&
      tileSupportsFacilityTechnology(tile, facility)
      ? [tile]
      : [];
  });
  const hydro = isConventionalHydro(facility);
  const available = compatible.flatMap((tile) => {
    if (occupied.has(tile.id)) return [];
    const sites = hydro
      ? multiplayerHydroAvailability(game, facility.peakW, tile.id)
      : undefined;
    if (sites && !sites.largest) return [];
    // A legacy plot can have two dam sites. Only the remaining offers count.
    const limit = Math.min(
      territoryTilePowerLimit(tile, facility),
      sites?.largest?.maxPeakW ?? Infinity,
    );
    const fits =
      (!sites || sites.status === "available") &&
      tileFitsFacility(tile, facility);
    return [{ tile, limit, fits }];
  });
  // A dam takes the tightest of its old plots; anything else leaves those plots free.
  const preference = ({ inheritedDam }: TerritoryTileDefinition) =>
    hydro
      ? (inheritedDam?.maxPeakW ?? Number.MAX_VALUE)
      : Number(!!inheritedDam);
  const selected = available
    .filter(({ fits }) => fits)
    .sort(
      (a, b) =>
        preference(a.tile) - preference(b.tile) ||
        Number(isCityTerrain(a.tile)) - Number(isCityTerrain(b.tile)),
    )[0]?.tile;
  const openLimitW = available.flatMap(({ limit }) =>
    limit > 0 ? [limit] : [],
  );
  const maxPeakW = openLimitW.reduce(
    (limit, value) => Math.max(limit, value),
    0,
  );
  const reason = selected
    ? undefined
    : tileId !== undefined && !own.has(tileId as FrontierTerritoryId)
      ? "Claim this tile before building."
      : available.length
        ? "This facility exceeds the available site capacity."
        : "No vacant owned sites support this facility.";
  return {
    buildable: !!selected,
    tileId: selected?.id,
    reason,
    remaining: available.length,
    total: compatible.length,
    maxPeakW,
    openLimitW,
  };
}

export function multiplayerTerritoryViews(game: GameType): TerritoryTileView[] {
  const state = game.multiplayer?.territorial;
  if (!state) return [];
  const own = new Set(multiplayerOwnedTileIds(game));
  const pending = pendingTileConnections(game);
  const reservoirSites = new Set(
    game.multiplayer?.tileReservoirs ?? game.commissionedHydroSiteIds,
  );
  const facilities = new Map(
    game.facilities.map((facility) => [facility.tileId, facility]),
  );
  const customers = game.customerMarketSize / CUSTOMER_MARKET_MULTIPLIER;
  const homeSize: CitySizeType =
    customers < 50_000 ? "small" : customers < 500_000 ? "medium" : "large";
  const ownName = game.multiplayer!.clock?.players.find(
    ({ id }) => id === game.multiplayer!.seat,
  )?.name;
  const groundClimate = regionalGroundClimate(game.location);
  const tiles = multiplayerTerritoryTiles(game);
  const routes = claimRoutes(game, tiles);
  const fade = territoryFade(tiles.filter(({ id }) => own.has(id)));
  return tiles.map((tile) => {
    const owned = own.has(tile.id);
    const owner = game.multiplayer?.tileOwners?.[tile.id];
    const connection = owned ? pending.get(tile.id) : owner?.connection;
    const operatingFacility = facilities.get(tile.id);
    const facility =
      operatingFacility ?? game.multiplayer?.tileFacilities?.[tile.id];
    return {
      tile: tile.city
        ? { ...tile, city: { ...tile.city, size: homeSize } }
        : tile,
      groundClimate: tile.groundClimate ?? groundClimate,
      ownerKey: owned ? "you" : owner && `peer:${owner.seat}`,
      ownerName: owned
        ? (owner?.name ?? ownName ?? "")
        : (owner?.name ?? "Unclaimed territory"),
      owned,
      developed: (owned || !!owner) && !connection && !owner?.connectionHalted,
      connection,
      connectable: routes.has(tile.id),
      route: routes.get(tile.id),
      operatingFacility,
      facility,
      reserved: !!facility || tile.landmark === "protected",
      reservoirSite: !!tile.hydroSiteId && reservoirSites.has(tile.hydroSiteId),
      visibilityDistance: fade(tile),
    };
  });
}
