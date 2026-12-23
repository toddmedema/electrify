import type { LocationType, TerrainType } from "../Types";
import { isCityTerrain } from "../helpers/CityTerrain";
import { closestHexEdge, HEX_NEIGHBORS } from "../helpers/HexNeighbors";
import { cos } from "../helpers/Libm";
import type { DataCenterCustomerSources } from "./DataCenterCustomers";
import { territoryCoordinateHash } from "./Territories";
import type { TerritoryTileDefinition } from "./TerritoryTiles";
import terrainAtlas from "./RegionalTerrain.json";
import urbanAtlas from "./RegionalUrban.json";
import {
  LA_WILDFIRE_FOOTPRINT,
  LA_WILDFIRE_SCENARIO_ID,
} from "./WildfireFootprints";
import waterAtlas from "./RegionalWater.json";
import { coarsePhysicalWater } from "./PhysicalWater";
import { catalogueWater } from "./PhysicalSoloWater";
import {
  nearestRegionalHex,
  regionalAtlasCenter,
  regionalProjection,
} from "./RegionalProjection";

export interface HexCoordinate {
  q: number;
  r: number;
}

export const REGIONAL_MAP_RADIUS = waterAtlas.radius;
export const REGIONAL_MAP_TILE_KM = waterAtlas.tileKm;
export const hexRadius = ({ q, r }: HexCoordinate): number =>
  Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));

export function regionalHexes(radius: number): HexCoordinate[] {
  const cells: HexCoordinate[] = [];
  for (let q = -radius; q <= radius; q++) {
    const firstR = Math.max(-radius, -radius - q);
    const lastR = Math.min(radius, radius - q);
    for (let r = firstR; r <= lastR; r++) cells.push({ q, r });
  }
  return cells;
}

type Ridge = readonly [q: number, r: number, width: number];
export type RegionalMapVersion = 1 | 2 | 3 | 5;
export type RegionalGroundClimate = "arid" | "dry" | "temperate" | "lush";
export const CURRENT_REGIONAL_MAP_VERSION = 5;

const terrainEntries: Readonly<
  Partial<Record<string, readonly (string | number)[]>>
> = terrainAtlas.regions;
const terrainIndices = new Map(
  regionalHexes(terrainAtlas.radius).map(({ q, r }, index) => [
    `${q}:${r}`,
    index,
  ]),
);
const SAMPLED_TERRAIN: Readonly<Partial<Record<string, TerrainType>>> = {
  f: "forest",
  h: "hills",
  m: "mountain",
};

function terrainSample(
  location: LocationType,
): { groundClimate: RegionalGroundClimate; terrain: string } | undefined {
  if (!Object.hasOwn(terrainEntries, location.id)) return undefined;
  const [lat, long, groundClimate, terrain] = terrainEntries[location.id]!;
  if (
    Math.abs(Number(lat) - location.lat) >= 0.05 ||
    Math.abs(Number(long) - location.long) >= 0.05 ||
    typeof terrain !== "string" ||
    (groundClimate !== "arid" &&
      groundClimate !== "dry" &&
      groundClimate !== "temperate" &&
      groundClimate !== "lush")
  )
    return undefined;
  return { groundClimate, terrain };
}

export function regionalGroundClimate(location: LocationType) {
  return terrainSample(location)?.groundClimate;
}

interface ResearchedRegion {
  city: string;
  utility: readonly (readonly [since: number, name: string])[];
  relief?: readonly Ridge[];
  treeCover?: "sparse" | "wooded";
  /** Small waterways identifiable from local maps but below the global layer's resolution. */
  river?: readonly (readonly [q: number, r: number])[];
  /** Later samples omitted when reconstructing a published version 1 board. */
  riverAddedInVersion2?: readonly (readonly [q: number, r: number])[];
}

/** Local source notes and historical utility attribution are in docs/regional-maps.md. */
const RESEARCHED_REGIONS: Readonly<Partial<Record<string, ResearchedRegion>>> =
  {
    SF: {
      city: "San Francisco",
      utility: [[1905, "Pacific Gas and Electric"]],
      relief: [
        [-1, 2, 2],
        [3, -4, 3],
        [4, 0, 2],
      ],
      treeCover: "wooded",
    },
    PIT: {
      city: "Pittsburgh",
      utility: [[1912, "Duquesne Light Company"]],
      relief: [
        [0, -3, 3],
        [-3, 4, 3],
        [4, -2, 3],
      ],
      treeCover: "wooded",
    },
    HNL: {
      city: "Honolulu",
      utility: [[1891, "Hawaiian Electric"]],
      relief: [
        [0, -2, 2],
        [-1, -3, 2],
        [-1, -5, 2],
      ],
      treeCover: "wooded",
    },
    SJU: {
      city: "San Juan",
      utility: [
        [2021, "LUMA Energy"],
        [1979, "Puerto Rico Electric Power Authority"],
      ],
      relief: [
        [-2, 5, 3],
        [-4, 4, 2],
        [0, 5, 2],
      ],
      treeCover: "wooded",
    },
    Manassas: {
      city: "Manassas",
      utility: [[2020, "City of Manassas Electric Department"]],
      relief: [
        [-3, 0, 2],
        [-4, 1, 2],
      ],
      treeCover: "wooded",
      river: [
        [-1, -2],
        [0, -2],
        [1, -2],
        [1, -1],
        [1, 0],
        [0, 1],
      ],
    },
    Austin: {
      city: "Austin",
      utility: [
        [2012, "Austin Energy"],
        [1893, "City of Austin electric utility"],
      ],
      relief: [
        [-4, 1, 3],
        [-3, -1, 2],
      ],
      treeCover: "sparse",
      riverAddedInVersion2: [
        [-2, 1],
        [2, 2],
      ],
      river: [
        [-5, 1],
        [-4, 0],
        [-3, 0],
        [-2, 0],
        [-1, 1],
        [0, 1],
        [1, 1],
        [2, 1],
        [3, 2],
      ],
    },
    Madrid: {
      city: "Madrid",
      utility: [[2018, "UFD Distribución Electricidad"]],
      relief: [
        [-2, -3, 3],
        [-3, -1, 2],
      ],
      treeCover: "sparse",
      river: [
        [0, -5],
        [-1, -4],
        [-1, -3],
        [-1, -2],
        [-1, -1],
        [-1, 0],
        [-1, 1],
        [0, 1],
        [0, 2],
        [0, 3],
      ],
    },
    Paris: {
      city: "Paris",
      utility: [
        [2016, "Enedis"],
        [2008, "ERDF"],
        [1946, "Électricité de France"],
      ],
      treeCover: "wooded",
    },
    London: {
      city: "London",
      utility: [
        [2010, "UK Power Networks"],
        [2003, "EDF Energy Networks"],
        [1999, "24seven Utility Services"],
        [1990, "London Electricity"],
        [1948, "London Electricity Board"],
      ],
    },
    LA: {
      city: "Los Angeles",
      utility: [[1937, "Los Angeles Department of Water and Power"]],
      relief: [
        [-3, 0, 3],
        [1, -4, 3],
        [3, -4, 2],
      ],
      treeCover: "sparse",
    },
    Johannesburg: {
      city: "Johannesburg",
      utility: [[2001, "City Power Johannesburg"]],
      relief: [
        [-2, 0, 2],
        [1, 0, 2],
      ],
      treeCover: "sparse",
    },
    Lusaka: {
      city: "Lusaka",
      utility: [[1970, "ZESCO"]],
      relief: [
        [-3, 4, 2],
        [-1, 4, 2],
      ],
      treeCover: "sparse",
    },
    Delhi: {
      city: "Delhi",
      utility: [[2002, "BSES and Tata Power-DDL"]],
      relief: [
        [-3, 4, 2],
        [-2, 3, 2],
        [-1, 0, 1],
      ],
      treeCover: "sparse",
    },
    Bengaluru: {
      city: "Bengaluru",
      utility: [
        [2002, "Bangalore Electricity Supply Company"],
        [2000, "Karnataka Power Transmission Corporation"],
        [1973, "Karnataka Electricity Board"],
      ],
    },
    BurlingtonVT: {
      city: "Burlington",
      utility: [[1905, "Burlington Electric Department"]],
      relief: [
        [-4, 1, 3],
        [4, -1, 3],
        [4, 1, 3],
      ],
      treeCover: "wooded",
    },
    Kyiv: {
      city: "Kyiv",
      utility: [
        [2018, "DTEK Kyiv Electric Networks"],
        [1930, "Kyivenergo"],
      ],
      relief: [
        [-3, 1, 2],
        [-2, 2, 2],
      ],
      treeCover: "wooded",
    },
  };

// The customer research checked undated utility references in 2026.
const CUSTOMER_RESEARCH_YEAR = 2026;
const WATER_TERRAIN = { o: "ocean", l: "lake", r: "river" } as const;
const waterEntries: Readonly<
  Partial<Record<string, readonly (string | number)[]>>
> = waterAtlas.regions;
export const coreHexes: readonly HexCoordinate[] =
  regionalHexes(REGIONAL_MAP_RADIUS);
const urbanRegions: Readonly<Partial<Record<string, string>>> =
  urbanAtlas.regions;
const urbanIndices = new Map(
  regionalHexes(urbanAtlas.radius).map(({ q, r }, index) => [
    `${q}:${r}`,
    index,
  ]),
);

/** City terrain joined to the grid hub by adjacent City hexes. */
export function connectedCityTiles<
  T extends HexCoordinate &
    Pick<
      TerritoryTileDefinition,
      "terrain" | "urbanRiver" | "passageOnly" | "waterMask"
    >,
>(tiles: Iterable<T>, home: HexCoordinate): T[] {
  const key = ({ q, r }: HexCoordinate) => `${q}:${r}`;
  const urban = new Map(
    Array.from(tiles)
      .filter(
        (tile) =>
          isCityTerrain(tile) ||
          ((tile.passageOnly ||
            (tile.terrain === "lake" && !!tile.waterMask)) &&
            tile.q === home.q &&
            tile.r === home.r),
      )
      .map((tile) => [key(tile), tile]),
  );
  const core = urban.get(key(home));
  if (!core) return [];
  const connected = [core];
  urban.delete(key(home));
  for (const { q, r } of connected) {
    for (const [dq, dr] of HEX_NEIGHBORS) {
      const neighbor = key({ q: q + dq, r: r + dr });
      const tile = urban.get(neighbor);
      if (!tile) continue;
      connected.push(tile);
      urban.delete(neighbor);
    }
  }
  return connected;
}

/** Only downtown tiles carry demand. Keep urban terrain within their contiguous footprints. */
export function connectedCityTerrain<T extends TerritoryTileDefinition>(
  tiles: T[],
): T[] {
  const urban = tiles.filter(isCityTerrain);
  const connected = new Set(
    urban
      .filter((tile) => tile.city && !tile.city.municipal)
      .flatMap((center) => connectedCityTiles(urban, center)),
  );
  return tiles.map((tile) => {
    if (!isCityTerrain(tile) || connected.has(tile)) return tile;
    return tile.terrain === "city"
      ? { ...tile, terrain: "plains" }
      : { ...tile, urbanRiver: undefined };
  });
}

const regionalWaterCells = new Map(
  coreHexes.map((cell) => [
    `${cell.q}:${cell.r}`,
    {
      radius: hexRadius(cell),
      ring: HEX_NEIGHBORS.map(([dq, dr]) => `${cell.q + dq}:${cell.r + dr}`),
    },
  ]),
);

function classifyInlandWater(water: Map<string, TerrainType>) {
  const unclassified = new Set(
    Array.from(water).flatMap(([id, terrain]) =>
      terrain === "ocean" ? [id] : [],
    ),
  );
  for (const root of unclassified) {
    const basin = [root];
    unclassified.delete(root);
    for (const id of basin) {
      for (const neighbor of regionalWaterCells.get(id)!.ring)
        if (unclassified.delete(neighbor)) basin.push(neighbor);
    }
    const reachesEdge = basin.some(
      (id) => regionalWaterCells.get(id)!.radius === REGIONAL_MAP_RADIUS,
    );
    // An isolated sample at the edge is weak evidence of a coast.
    if (reachesEdge && basin.length > 1) continue;
    for (const id of basin) water.set(id, "lake");
  }
}

function routeRivers(water: Map<string, TerrainType>) {
  const rivers = new Set(
    Array.from(water).flatMap(([id, terrain]) =>
      terrain === "river" && id !== "0:0" && regionalWaterCells.has(id)
        ? [id]
        : [],
    ),
  );
  const ring = (id: string) => regionalWaterCells.get(id)!.ring;
  const neighbors = (id: string) => ring(id).filter((next) => rivers.has(next));
  // Adjacent entries in each ring also border each other. Two consecutive river
  // neighbors would draw a tiny loop at the corner shared by all three tiles.
  const trianglesAt = (id: string) =>
    ring(id).filter(
      (next, edge, cells) =>
        rivers.has(next) && rivers.has(cells[(edge + 1) % cells.length]),
    ).length;
  const outlet = (id: string) =>
    ring(id).some(
      (next) => water.get(next) === "ocean" || water.get(next) === "lake",
    );

  function component(start: string) {
    const reached = new Set([start]);
    // Set iteration visits appended entries in order, giving a breadth-first walk.
    for (const id of reached)
      for (const next of neighbors(id)) reached.add(next);
    return reached;
  }

  function removeRedundant(id: string) {
    const entries = neighbors(id);
    if (outlet(id) && !entries.some(outlet)) return false;
    rivers.delete(id);
    const reached = component(entries[0]);
    if (entries.every((entry) => reached.has(entry))) return true;
    rivers.add(id);
    return false;
  }

  function moveJunction(id: string) {
    const entries = neighbors(id);
    const original = component(id);
    const triangles = trianglesAt(id);
    const needsOutlet = outlet(id) && !entries.some(outlet);
    const candidates = ring(id).filter(
      (next) =>
        next !== "0:0" &&
        regionalWaterCells.has(next) &&
        !rivers.has(next) &&
        water.get(next) !== "ocean" &&
        water.get(next) !== "lake",
    );
    rivers.delete(id);
    for (const candidate of candidates) {
      if (
        trianglesAt(candidate) >= triangles ||
        (needsOutlet && !outlet(candidate)) ||
        neighbors(candidate).some((next) => !original.has(next))
      )
        continue;
      rivers.add(candidate);
      const reached = component(candidate);
      if (entries.every((entry) => reached.has(entry))) return true;
      rivers.delete(candidate);
    }
    rivers.add(id);
    return false;
  }

  function severedLength(id: string) {
    const entries = neighbors(id);
    rivers.delete(id);
    const seen = new Set<string>();
    let longest = 0;
    for (const entry of entries) {
      if (seen.has(entry)) continue;
      const branch = component(entry);
      longest = Math.max(longest, branch.size);
      for (const next of branch) seen.add(next);
    }
    rivers.add(id);
    return seen.size - longest;
  }

  function thinRivers() {
    for (;;) {
      const crowded = [...rivers]
        .map((id) => ({ id, triangles: trianglesAt(id) }))
        .filter(({ triangles }) => triangles > 0)
        .sort(
          (a, b) =>
            b.triangles - a.triangles ||
            regionalWaterCells.get(b.id)!.radius -
              regionalWaterCells.get(a.id)!.radius,
        );
      if (crowded.length === 0) break;
      if (crowded.some(({ id }) => removeRedundant(id))) continue;
      if (crowded.some(({ id }) => moveJunction(id))) continue;

      // There may be no room for a confluence. Favor the longest connected reach
      // and leave a gap to the smaller branch.
      const cuts = crowded.map(({ id }) => ({
        id,
        mouth: outlet(id) && !neighbors(id).some(outlet),
        severed: severedLength(id),
      }));
      cuts.sort(
        (a, b) => Number(a.mouth) - Number(b.mouth) || a.severed - b.severed,
      );
      rivers.delete(cuts[0].id);
    }
  }

  const boundary = (id: string) =>
    regionalWaterCells.get(id)!.radius === REGIONAL_MAP_RADIUS;
  const dry = (id: string) =>
    id !== "0:0" &&
    regionalWaterCells.has(id) &&
    !rivers.has(id) &&
    water.get(id) !== "ocean" &&
    water.get(id) !== "lake";

  function joinNearbyReaches() {
    for (const end of rivers) {
      if (boundary(end) || outlet(end) || neighbors(end).length > 1) continue;
      const own = component(end);
      const bridge = ring(end).find(
        (next) => dry(next) && neighbors(next).some((other) => !own.has(other)),
      );
      if (bridge) rivers.add(bridge);
    }
  }

  function extendToOutlet(starts: readonly string[]) {
    const path = [...starts];
    const previous = new Map<string, string | undefined>(
      starts.map((id) => [id, undefined]),
    );
    for (const id of path) {
      if (!rivers.has(id) && (boundary(id) || outlet(id))) {
        for (
          let step: string | undefined = id;
          step && !rivers.has(step);
          step = previous.get(step)
        )
          rivers.add(step);
        return true;
      }
      // Leave room around an extension so it joins the starting reach only.
      const contacts = rivers.has(id) ? 1 : 0;
      for (const next of ring(id)) {
        if (
          previous.has(next) ||
          !dry(next) ||
          neighbors(next).length !== contacts
        )
          continue;
        previous.set(next, id);
        path.push(next);
      }
    }
    return false;
  }

  function completeReaches() {
    const visited = new Set<string>();
    for (const id of [...rivers]) {
      if (visited.has(id)) continue;
      const reach = [...component(id)];
      for (const tile of reach) visited.add(tile);
      if (reach.length === 1 && !outlet(id)) {
        // A lone sample that failed to join a reach is usually a clipped bend.
        rivers.delete(id);
        continue;
      }
      const ends = reach.filter((tile) => neighbors(tile).length <= 1);
      if (reach.some(outlet) || ends.some(boundary)) continue;
      if (extendToOutlet(ends.length ? ends : reach)) continue;
      // Where the board can't fit a route to the edge, form a receiving lake.
      const basin = ends[0] ?? id;
      rivers.delete(basin);
      water.set(basin, "lake");
    }
  }

  thinRivers();
  joinNearbyReaches();
  thinRivers();
  completeReaches();

  for (const [id, terrain] of water)
    if (terrain === "river" && regionalWaterCells.has(id) && !rivers.has(id))
      water.delete(id);
  for (const id of rivers) water.set(id, "river");
}

type RiverExit = HexCoordinate & { dq: number; dr: number };

const cross = (aq: number, ar: number, bq: number, br: number) =>
  aq * br - ar * bq;

function exitsTouch(a: RiverExit, b: RiverExit) {
  const determinant = cross(a.dq, a.dr, b.dq, b.dr);
  return [[0, 0], ...HEX_NEIGHBORS].some(([dq, dr]) => {
    const q = b.q + dq - a.q;
    const r = b.r + dr - a.r;
    if (determinant) {
      const alongA = cross(q, r, b.dq, b.dr) / determinant;
      const alongB = cross(q, r, a.dq, a.dr) / determinant;
      return (
        alongA >= 1 &&
        alongB >= 1 &&
        Number.isInteger(alongA) &&
        Number.isInteger(alongB)
      );
    }
    if (cross(q, r, a.dq, a.dr) !== 0) return false;
    // Parallel lines can meet after any number of rings. Opposing lines meet
    // only if there is room to take at least one step from each start.
    return (
      (a.dq === b.dq && a.dr === b.dr) || (a.dq ? q / a.dq : r / a.dr) >= 2
    );
  });
}

// Keep edge channels going when the board grows beyond the sampled region.
function riverExits(water: ReadonlyMap<string, TerrainType>) {
  const exits: RiverExit[] = [];
  const tileAt = ({ q, r }: HexCoordinate) => water.get(`${q}:${r}`);
  for (const cell of coreHexes) {
    if (hexRadius(cell) !== REGIONAL_MAP_RADIUS || tileAt(cell) !== "river")
      continue;
    const around = HEX_NEIGHBORS.map(([dq, dr]) => ({
      q: cell.q + dq,
      r: cell.r + dr,
    }));
    const wet = around.flatMap((next, edge) =>
      tileAt(next) === "river" ? [edge] : [],
    );
    if (
      wet.length !== 1 ||
      around.some((next) => tileAt(next) === "ocean" || tileAt(next) === "lake")
    )
      continue;
    const exposed = around.flatMap((next, edge) => {
      if (hexRadius(next) <= REGIONAL_MAP_RADIUS) return [];
      const attached = HEX_NEIGHBORS.filter(
        ([dq, dr]) => tileAt({ q: next.q + dq, r: next.r + dr }) === "river",
      );
      const [dq, dr] = HEX_NEIGHBORS[edge];
      return attached.length === 1 &&
        !exits.some((other) => exitsTouch({ ...cell, dq, dr }, other))
        ? [edge]
        : [];
    });
    const exit = closestHexEdge(exposed, (wet[0] + 3) % HEX_NEIGHBORS.length);
    if (exit === undefined) continue;
    const [dq, dr] = HEX_NEIGHBORS[exit];
    exits.push({ ...cell, dq, dr });
  }
  return exits;
}

type GeographicPoint = Pick<LocationType, "lat" | "long">;
const offshorePoints = Object.values(waterEntries).flatMap((entry) => {
  const lat = entry?.[3];
  const long = entry?.[4];
  return typeof lat === "number" && typeof long === "number"
    ? [{ lat, long }]
    : [];
});

function towardOffshore(location: LocationType, point: GeographicPoint) {
  const longitude = ((point.long - location.long + 540) % 360) - 180;
  const east = longitude * cos((location.lat * Math.PI) / 180);
  const south = location.lat - point.lat;
  // Engines implement Math.hypot differently. Square root is correctly rounded everywhere,
  // so every crossplay device derives the same coastline.
  return { east, south, distance: Math.sqrt(east * east + south * south) };
}

function nearestOffshore(location: LocationType): GeographicPoint | undefined {
  let nearest: GeographicPoint | undefined;
  let shortest = Infinity;
  for (const point of offshorePoints) {
    const { distance } = towardOffshore(location, point);
    if (distance > 0 && distance < shortest) {
      nearest = point;
      shortest = distance;
    }
  }
  return nearest;
}

export interface RegionalGeography {
  center: GeographicPoint;
  city: string;
  utility: string;
  offshore?: GeographicPoint;
  groundClimate?: RegionalGroundClimate;
  terrainAt: (cell: HexCoordinate) => TerrainType;
  urbanRiverAt: (cell: HexCoordinate) => boolean;
  landTerrainAt: (cell: HexCoordinate) => TerrainType;
  waterMaskAt?: (cell: HexCoordinate) => number | undefined;
  passageOnlyAt?: (cell: HexCoordinate) => boolean;
  seasonalLakeAt?: (cell: HexCoordinate) => boolean;
}

export function getRegionalGeography(
  location: LocationType,
  startingYear: number,
  scenarioId: number,
  sources?: DataCenterCustomerSources,
  version: RegionalMapVersion | "authored" = 2,
  includeCity = true,
): RegionalGeography {
  const sample = terrainSample(location);
  const entry = Object.hasOwn(waterEntries, location.id)
    ? waterEntries[location.id]
    : undefined;
  const sameLocation =
    entry &&
    Math.abs(Number(entry[0]) - location.lat) < 0.05 &&
    Math.abs(Number(entry[1]) - location.long) < 0.05;
  const surveyed = version === CURRENT_REGIONAL_MAP_VERSION;
  const atlasCenter =
    surveyed || version === "authored"
      ? regionalAtlasCenter(location)
      : undefined;
  const center = surveyed && atlasCenter ? atlasCenter : location;
  const anchorMoved = center !== location;
  const survey = atlasCenter
    ? catalogueWater({ id: location.id, ...atlasCenter })
    : undefined;
  const physical = surveyed ? survey : undefined;
  // Wildfire Emergency and separate co-op grids keep their five-ring layout.
  // Beyond it, continue the surveyed ocean without moving their inland sites.
  const outerCoast = version === "authored" ? survey : undefined;
  const surveyFrame =
    outerCoast && atlasCenter && atlasCenter !== location
      ? regionalProjection(atlasCenter)
      : undefined;
  const localFrame = surveyFrame && regionalProjection(location);
  const oceanAt = (cell: HexCoordinate) => {
    if (!outerCoast || hexRadius(cell) <= REGIONAL_MAP_RADIUS) return;
    const sample = outerCoast(
      surveyFrame && localFrame
        ? nearestRegionalHex(surveyFrame.project(localFrame.coordinates(cell)))
        : cell,
    );
    return sample?.terrain === "ocean" ? sample : undefined;
  };
  const projection =
    physical || anchorMoved ? regionalProjection(center) : undefined;
  const sampleProjection = anchorMoved
    ? regionalProjection(location)
    : undefined;
  // Elevation and urban footprints were sampled around the weather location.
  const sampledKey = (q: number, r: number) => {
    if (!sampleProjection || !projection) return `${q}:${r}`;
    const cell = nearestRegionalHex(
      sampleProjection.project(projection.coordinates({ q, r })),
    );
    return `${cell.q}:${cell.r}`;
  };
  const region =
    sameLocation && Object.hasOwn(RESEARCHED_REGIONS, location.id)
      ? RESEARCHED_REGIONS[location.id]
      : undefined;
  const city =
    region?.city ?? (location.name.split(",")[0].trim() || location.name);
  const reference =
    !region && sources && sameLocation && Object.hasOwn(sources, location.id)
      ? sources[location.id]
      : undefined;
  const sourcedUtility =
    reference &&
    startingYear >= (reference.sourceYear ?? CUSTOMER_RESEARCH_YEAR)
      ? reference.serviceArea
      : undefined;
  // Load Shedding models Eskom's generation system at regional scale.
  const utility =
    (scenarioId === 113 && region?.city === "Johannesburg"
      ? "Eskom"
      : region?.utility.find(([year]) => startingYear >= year)?.[1]) ??
    sourcedUtility ??
    `${city} model grid`;
  const [, , samples, offshoreLat, offshoreLong] = sameLocation ? entry : [];
  const mappedCoast =
    typeof offshoreLat === "number" && typeof offshoreLong === "number"
      ? { lat: offshoreLat, long: offshoreLong }
      : undefined;
  const offshore =
    mappedCoast ?? (location.offshore ? nearestOffshore(location) : undefined);
  const water = new Map<string, TerrainType>();
  if (!physical && typeof samples === "string") {
    coreHexes.forEach(({ q, r }, index) => {
      const terrain =
        WATER_TERRAIN[samples[index] as keyof typeof WATER_TERRAIN];
      if (terrain) water.set(`${q}:${r}`, terrain);
    });
    // A vetted offshore reference preserves sampled tidal water where the atlas
    // is too coarse to show a narrow strait. Explicit lake samples stay lakes.
    if (version !== 1 && !mappedCoast) classifyInlandWater(water);
  }
  const additions = version !== 1 ? region?.riverAddedInVersion2 : undefined;
  for (const [q, r] of physical
    ? []
    : [...(region?.river ?? []), ...(additions ?? [])]) {
    const key = `${q}:${r}`;
    if (!water.has(key)) water.set(key, "river");
  }
  // Fill missing coverage for an explicitly declared resource. An offshore weather
  // point supplies the direction. A watershed without sampled geography gets a schematic river.
  const salt = `regional-landscape-v1:${location.id}:${location.lat}:${location.long}`;
  if (!physical && offshore && ![...water.values()].includes("ocean")) {
    const { east, south, distance } = towardOffshore(location, offshore);
    for (const { q, r } of coreHexes) {
      const projection =
        ((q + r / 2) * east + ((r * Math.sqrt(3)) / 2) * south) / distance;
      const key = `${q}:${r}`;
      if (!water.has(key) && projection > REGIONAL_MAP_RADIUS - 2)
        water.set(key, "ocean");
    }
  }
  const declaredHydro = location.resources?.hydro ?? !!location.watershedId;
  if (!sameLocation && declaredHydro) {
    const axis = territoryCoordinateHash(0, 0, salt) % 3;
    for (const { q, r } of coreHexes) {
      const key = `${q}:${r}`;
      if (!water.has(key) && [q, r, q + r][axis] === 1) water.set(key, "river");
    }
  }
  // Version 1 match saves replay the published board from the original samples.
  if (version !== 1) routeRivers(water);
  const exits = version !== 1 ? riverExits(water) : [];
  const sampledTerrain = surveyed || version === 3;
  const extendsCoast = sampledTerrain && [...water.values()].includes("ocean");
  // Texture between landmarks is schematic and fixed to the location, across starts and saves.
  const treeChance =
    region?.treeCover === "wooded"
      ? 45
      : region?.treeCover === "sparse"
        ? 12
        : 25;
  const urban =
    sameLocation && Object.hasOwn(urbanRegions, location.id)
      ? urbanRegions[location.id]
      : undefined;
  const wildfireTerrain =
    scenarioId === LA_WILDFIRE_SCENARIO_ID
      ? new Set<string>(LA_WILDFIRE_FOOTPRINT)
      : undefined;
  const urbanLand = (q: number, r: number) => {
    const cell = anchorMoved ? nearestRegionalHex({ q, r }) : { q, r };
    const index = urbanIndices.get(sampledKey(q, r));
    return (
      includeCity &&
      !wildfireTerrain?.has(`frontier:${cell.q}:${cell.r}`) &&
      ((cell.q === 0 && cell.r === 0) ||
        (index !== undefined && urban?.[index] === "u"))
    );
  };
  const wetAt = ({ q, r }: HexCoordinate) =>
    physical && projection
      ? (
          physical({ q, r }) ?? {
            terrain: coarsePhysicalWater(projection, { q, r }),
          }
        ).terrain
      : (oceanAt({ q, r })?.terrain ?? water.get(`${q}:${r}`));
  const urbanRiverAt = ({ q, r }: HexCoordinate) =>
    wetAt({ q, r }) === "river" &&
    (urbanLand(q, r) ||
      HEX_NEIGHBORS.filter(
        ([dq, dr]) =>
          !wetAt({ q: q + dq, r: r + dr }) && urbanLand(q + dq, r + dr),
      ).length >= 3);
  const landTerrainAt = ({ q, r }: HexCoordinate): TerrainType => {
    if (urbanLand(q, r)) return "city";
    if (sampledTerrain && sample) {
      const index = terrainIndices.get(sampledKey(q, r));
      const code = index === undefined ? "" : (sample.terrain[index] ?? "");
      return SAMPLED_TERRAIN[code] ?? "plains";
    }
    const roll = territoryCoordinateHash(q, r, salt) % 100;
    for (const [centerQ, centerR, width] of region?.relief ?? []) {
      const distance = hexRadius({ q: q - centerQ, r: r - centerR });
      if (distance < width - 1 && width >= 3) return "mountain";
      if (distance < width) return "hills";
    }
    if (!region && (location.elevation ?? 0) > 800 && roll >= 82)
      return "hills";
    return roll < treeChance ? "forest" : "plains";
  };
  const hub = includeCity ? physical?.({ q: 0, r: 0 }) : undefined;
  const coastalHub = hub?.terrain === "ocean" && hub.mask !== 0;
  const terrainAt = ({ q, r }: HexCoordinate): TerrainType => {
    const wet = wetAt({ q, r });
    if (q === 0 && r === 0) {
      if (physical && includeCity) {
        if (wet === "river") return "river";
        if (coastalHub) return "ocean";
        if (hub?.terrain === "lake" && hub.mask !== 0) return "lake";
      }
      return includeCity ? "city" : "plains";
    }
    if (wet) return wet;
    if (urbanLand(q, r)) return "city";
    const beyondAtlas = hexRadius({ q, r }) - REGIONAL_MAP_RADIUS;
    if (
      beyondAtlas > 0 &&
      exits.some(
        (exit) =>
          q === exit.q + beyondAtlas * exit.dq &&
          r === exit.r + beyondAtlas * exit.dr,
      )
    )
      return "river";
    if (beyondAtlas > 0 && extendsCoast && sample) {
      const index = terrainIndices.get(sampledKey(q, r));
      if (index !== undefined && sample.terrain[index] === "o") return "ocean";
    }
    return landTerrainAt({ q, r });
  };
  return {
    center,
    city,
    utility,
    offshore,
    groundClimate: sample?.groundClimate,
    terrainAt,
    urbanRiverAt,
    landTerrainAt,
    ...(outerCoast && {
      passageOnlyAt: (cell: HexCoordinate) =>
        oceanAt(cell)?.passageOnly === true,
    }),
    ...(physical
      ? {
          waterMaskAt: (cell: HexCoordinate) => physical(cell)?.mask,
          seasonalLakeAt: (cell: HexCoordinate) =>
            physical(cell)?.seasonalLake === true,
          passageOnlyAt: (cell: HexCoordinate) =>
            (coastalHub && cell.q === 0 && cell.r === 0) ||
            physical(cell)?.passageOnly === true,
        }
      : {}),
  };
}
