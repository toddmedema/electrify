import type { LocationType } from "../Types";
import { HEX_NEIGHBORS } from "../helpers/HexNeighbors";
import {
  hexRadius,
  REGIONAL_MAP_TILE_KM,
  regionalHexes,
  type HexCoordinate,
} from "./RegionalGeography";
import {
  nearestRegionalHex,
  regionalProjection,
  type GeographicPoint,
  type RegionalProjection,
} from "./RegionalProjection";
import type {
  PhysicalWaterSample,
  LocalWaterCoverage,
  ProjectedWaterRefinement,
  Reach,
} from "./PhysicalWater";
import {
  PHYSICAL_SOLO_WATER_RADIUS,
  PHYSICAL_SOLO_WATER_DIGITS as digits,
  physicalSoloWaterRegions,
  physicalSoloWaterRefinements,
} from "./PhysicalSoloWaterAsset";

const terrain = [undefined, "ocean", "lake", "river"] as const;
const cells = regionalHexes(PHYSICAL_SOLO_WATER_RADIUS);
const key = ({ q, r }: HexCoordinate) => `${q}:${r}`;
const indices = new Map(cells.map((cell, index) => [key(cell), index]));
const indexOf = (cell: HexCoordinate) => indices.get(key(cell)) ?? -1;
function indexedRegions() {
  return Object.entries(physicalSoloWaterRegions()).flatMap(
    ([id, entry], index) => {
      if (!entry) return [];
      const [lat, long, grid, passages, seasonalLakes] = entry;
      const center = { lat, long };
      return [
        {
          id,
          center,
          grid,
          passages: new Set(passages),
          seasonalLakes: new Set(seasonalLakes),
          projection: regionalProjection(center),
          refined: new Set(physicalSoloWaterRefinements()[id]),
          index,
        },
      ];
    },
  );
}

let regions: Map<string, Region> | undefined;
function regionsById() {
  return (regions ??= new Map(
    indexedRegions().map((region) => [region.id, region]),
  ));
}

function nextAt({ q, r }: HexCoordinate, edge: number) {
  const [dq, dr] = HEX_NEIGHBORS[edge];
  return { q: q + dq, r: r + dr };
}

function codeAt(grid: string, cell: HexCoordinate): number {
  const index = indexOf(cell);
  return index < 0 || index >= grid.length ? 0 : digits.indexOf(grid[index]);
}

function sampleAt(
  region: Region,
  cell: HexCoordinate,
): PhysicalWaterSample | undefined {
  const index = indexOf(cell);
  if (index < 0) return undefined;
  const code = codeAt(region.grid, cell);
  const surface = terrain[code & 3];
  if (!surface) return { mask: 0 };
  let mask = code >> 2;
  for (let edge = 3; edge < 6; edge++) {
    const other = codeAt(region.grid, nextAt(cell, edge)) >> 2;
    if (other & (1 << (edge - 3))) mask |= 1 << edge;
  }
  return {
    terrain: surface,
    mask,
    ...(region.passages.has(index) && { passageOnly: true }),
    ...(region.seasonalLakes.has(index) && { seasonalLake: true }),
  };
}

export function catalogueWater(
  location: Pick<LocationType, "id" | "lat" | "long">,
) {
  const region = regionsById().get(location.id);
  if (
    !region ||
    Math.abs(region.center.lat - location.lat) >= 0.05 ||
    Math.abs(region.center.long - location.long) >= 0.05
  )
    return undefined;
  return (cell: HexCoordinate) => sampleAt(region, cell);
}

type Region = ReturnType<typeof indexedRegions>[number];
const regionReaches = new WeakMap<Region, Reach[]>();

function reachesFor(region: Region): Reach[] {
  const cached = regionReaches.get(region);
  if (cached) return cached;
  const visited = new Set<number>();
  const reaches: Reach[] = [];
  const edgeLimit = cells.length;
  const terrainAt = (cell: HexCoordinate) =>
    terrain[codeAt(region.grid, cell) & 3];
  for (const [index, cell] of cells.entries()) {
    if (visited.has(index) || !sampleAt(region, cell)!.mask) continue;
    const id = 100_000 + region.index * edgeLimit + index;
    const pending = [cell];
    visited.add(index);
    for (const point of pending) {
      const mask = sampleAt(region, point)!.mask;
      for (let edge = 0; edge < 6; edge++) {
        if ((mask & (1 << edge)) === 0) continue;
        const other = nextAt(point, edge);
        const otherIndex = indexOf(other);
        if (otherIndex < 0) continue;
        if (!visited.has(otherIndex)) {
          pending.push(other);
          visited.add(otherIndex);
        }
        if (edge >= 3) continue;
        const a = region.projection.coordinates(point);
        const b = region.projection.coordinates(other);
        const riverEnds = [point, other].filter(
          (cell) => terrainAt(cell) === "river",
        );
        const seaPassage = [point, other].some(
          (cell) => terrainAt(cell) === "ocean",
        );
        const tidal = riverEnds.every((end) =>
          region.passages.has(indexOf(end)),
        );
        reaches.push({
          id,
          kind: riverEnds.length === 0 ? (seaPassage ? 4 : 5) : tidal ? 3 : 2,
          line: [
            [a.long, a.lat],
            [b.long, b.lat],
          ],
        });
      }
    }
  }
  regionReaches.set(region, reaches);
  return reaches;
}

/** The exact curated sample for authored maps that keep their original start. */
export function catalogueRefinedWater(
  location: Pick<LocationType, "id" | "lat" | "long">,
) {
  const marked = regionsById().get(location.id)?.refined;
  if (!marked?.size) return undefined;
  const sample = catalogueWater(location);
  if (!sample) return undefined;
  return (cell: HexCoordinate) => {
    const water = sample(cell);
    // Include only reciprocal boundary faces of marked survey cells.
    if (
      marked.has(indexOf(cell)) ||
      (water &&
        HEX_NEIGHBORS.some(
          (_, edge) =>
            water.mask & (1 << edge) && marked.has(indexOf(nextAt(cell, edge))),
        ))
    )
      return water;
  };
}

// These tidal channels are rivers on a city's own 10 km map. Coarser shared tiles can't
// resolve them: drawn as river there they overwrite whole tiles of sea and shore, so those
// boards read the sea that was there. A third value marks a cell that was already
// restricted sea, with no offshore wind.
type ChannelCell = readonly [q: number, r: number, restricted?: true];
const CITY_MAP_CHANNELS: Partial<Record<string, readonly ChannelCell[]>> = {
  Baltimore: [[10, -2]],
  Belem: [[-15, 2]],
  Brisbane: [[1, 0, true]],
  Chittagong: [
    [1, 0],
    [-11, -5],
    [-8, -9],
  ],
  Dhaka: [
    [-14, 18],
    [-6, 16],
    [-2, 6],
    [-2, 8],
    [-1, 7],
    [-4, 10],
    [-4, 13],
  ],
  Edinburgh: [
    [-6, 13],
    [4, -6],
  ],
  Georgetown: [[0, 0, true]],
  Guangzhou: [
    [2, 1],
    [4, 0],
    [-5, 9],
  ],
  Guayaquil: [[2, -2]],
  Hanoi: [[9, 1]],
  HoChiMinhCity: [
    [-9, 9],
    [-8, 11],
    [-1, 4],
    [-13, 12],
  ],
  Hobart: [
    [0, -2, true],
    [0, -1, true],
  ],
  HongKong: [
    [-9, 0],
    [-2, -9],
  ],
  Kolkata: [
    [-6, 4],
    [13, 5],
    [-5, 5],
    [-5, 6],
    [-6, 7],
    [7, 9],
  ],
  London: [[5, 0]],
  Manchester: [
    [12, -3],
    [14, -3],
  ],
  NewYork: [
    [-16, 11],
    [3, -4],
  ],
  Porto: [[0, 0, true]],
  Riga: [[0, -1, true]],
  Shanghai: [
    [-5, -10],
    [4, -7],
    [-2, -10],
  ],
  Shenzhen: [
    [-9, 0],
    [-3, -7],
  ],
  Taipei: [[-1, -1, true]],
  Yangon: [
    [0, 1],
    [12, 6],
    [14, 4],
  ],
};

const channelFreeViews = new WeakMap<Region, Region>();
/** The survey as a shared board with tiles this wide reads it. */
function surveyAt(region: Region, tileKm: number): Region {
  const channels = CITY_MAP_CHANNELS[region.id];
  if (!channels || tileKm <= REGIONAL_MAP_TILE_KM) return region;
  let view = channelFreeViews.get(region);
  if (!view) {
    const grid = Array.from(region.grid);
    const passages = new Set(region.passages);
    const refined = new Set(region.refined);
    for (const [q, r, restricted] of channels) {
      const index = indexOf({ q, r });
      // Each digit is a face mask above two terrain bits; 1 is ocean.
      grid[index] = digits[(digits.indexOf(grid[index]) & ~3) | 1];
      refined.delete(index);
      if (!restricted) passages.delete(index);
    }
    view = { ...region, grid: grid.join(""), passages, refined };
    channelFreeViews.set(region, view);
  }
  return view;
}

function projectRefinements(
  region: Region,
  projection: RegionalProjection,
  radius: number,
): ProjectedWaterRefinement[] {
  const marked = region.refined;
  if (!marked.size) return [];
  const result = new Map<string, ProjectedWaterRefinement>();
  const target = (cell: HexCoordinate) =>
    nearestRegionalHex(projection.project(region.projection.coordinates(cell)));
  const centerIndex = (cell: HexCoordinate) =>
    indexOf(
      nearestRegionalHex(
        region.projection.project(projection.coordinates(cell)),
      ),
    );
  // Ocean wins over river, then lake, then dry ground. A shared river
  // stays restricted if any contributing reach is tidal.
  const priority = [undefined, "lake", "river", "ocean"];
  const replace = (
    cell: HexCoordinate,
    surface: PhysicalWaterSample,
    replaceFaces: boolean,
  ) => {
    const id = key(cell);
    let patch = result.get(id);
    if (!patch) {
      patch = { cell, mask: 0, replaceFaces };
      result.set(id, patch);
    }
    if (replaceFaces) patch.replaceFaces = true;
    if (priority.indexOf(surface.terrain) > priority.indexOf(patch.terrain)) {
      patch.terrain = surface.terrain;
      patch.passageOnly = surface.passageOnly;
    } else if (
      patch.terrain === "river" &&
      surface.terrain === "river" &&
      surface.passageOnly
    )
      patch.passageOnly = true;
    return patch;
  };

  for (const index of marked) {
    const cell = target(cells[index]);
    if (hexRadius(cell) > radius + 1) continue;
    const center = centerIndex(cell);
    if (marked.has(center)) {
      const water = sampleAt(region, cells[center])!;
      if (!water.terrain) replace(cell, water, true);
    }
  }

  for (const index of marked) {
    const source = cells[index];
    const from = target(source);
    const surface = sampleAt(region, source)!;
    if (!surface.mask || hexRadius(from) > radius + 1) continue;
    for (let edge = 0; edge < 6; edge++) {
      if (!(surface.mask & (1 << edge))) continue;
      const adjacent = nextAt(source, edge);
      const other = sampleAt(region, adjacent);
      if (!other?.terrain) continue;
      const to = target(adjacent);
      if (hexRadius(to) > radius + 1) continue;
      if (key(from) === key(to)) {
        // A coarse tile can retain a bay even when both ends collapse.
        if (surface.terrain === "ocean") replace(from, surface, false);
        if (other.terrain === "ocean") replace(to, other, false);
        continue;
      }
      const face = HEX_NEIGHBORS.findIndex(
        ([dq, dr]) => from.q + dq === to.q && from.r + dr === to.r,
      );
      if (face < 0) continue;
      replace(from, surface, marked.has(centerIndex(from))).mask |= 1 << face;
      replace(to, other, marked.has(centerIndex(to))).mask |=
        1 << ((face + 3) % 6);
    }
  }
  return [...result.values()];
}

// The narrow Carquinez and Delta approaches (docs/regional-maps.md) are rivers
// on a city's own map. Shared boards' coarser tiles can't resolve them: drawn as
// river there they overwrite the bay and flood its shore, so they stay bay.
const SHARED_BAY: Partial<Record<string, readonly HexCoordinate[]>> = {
  SF: [
    { q: 3, r: -3 },
    { q: 4, r: -4 },
    { q: 4, r: -3 },
  ],
  Sacramento: [
    { q: -10, r: 7 },
    { q: -9, r: 7 },
    { q: -8, r: 6 },
  ],
};

const sharedViews = new WeakMap<Region, Region>();
function sharedView(region: Region): Region {
  const approaches = SHARED_BAY[region.id];
  if (!approaches) return region;
  let view = sharedViews.get(region);
  if (!view) {
    const bay = new Set(approaches.map(indexOf));
    view = {
      ...region,
      // Each digit is a face mask above two terrain bits; 1 is ocean.
      grid: Array.from(region.grid, (digit, index) =>
        bay.has(index) ? digits[(digits.indexOf(digit) & ~3) | 1] : digit,
      ).join(""),
      refined: new Set([...region.refined].filter((index) => !bay.has(index))),
    };
    sharedViews.set(region, view);
  }
  return view;
}

/** Supplement the worldwide fallback with catalogue geometry in the shared world frame. */
export function catalogueWaterCoverage(
  projection: RegionalProjection,
  radius: number,
): LocalWaterCoverage {
  const relevant = [...regionsById().values()]
    .filter(
      ({ center }) =>
        hexRadius(projection.project(center)) <=
        radius + 2 + (PHYSICAL_SOLO_WATER_RADIUS * 12) / projection.tileKm,
    )
    .map(sharedView);
  const nearest = (point: GeographicPoint) => {
    let best: Region | undefined;
    let closest = Infinity;
    for (const region of relevant) {
      const coordinate = region.projection.project(point);
      const separation = hexRadius(coordinate);
      if (separation < closest && separation <= PHYSICAL_SOLO_WATER_RADIUS) {
        best = region;
        closest = separation;
      }
    }
    return best;
  };
  // Unlike ordinary coverage, a curated edit remains authoritative near a
  // neighboring catalogue center. Choose only among regions with edits here.
  const refinements = new Map<
    string,
    { patch: ProjectedWaterRefinement; distance: number }
  >();
  for (const region of relevant)
    for (const patch of projectRefinements(
      surveyAt(region, projection.tileKm),
      projection,
      radius,
    )) {
      const id = key(patch.cell);
      const distance = hexRadius(
        region.projection.project(projection.coordinates(patch.cell)),
      );
      const previous = refinements.get(id);
      if (!previous || distance < previous.distance)
        refinements.set(id, { patch, distance });
    }
  return {
    ...(refinements.size && {
      refinements: [...refinements.values()].map(({ patch }) => patch),
    }),
    sample(point) {
      const region = nearest(point);
      return (
        region &&
        sampleAt(
          surveyAt(region, projection.tileKm),
          nearestRegionalHex(region.projection.project(point)),
        )
      );
    },
    reaches: relevant.flatMap((region) =>
      reachesFor(surveyAt(region, projection.tileKm)).filter(({ line }) => {
        const [long, lat] = line[0];
        const point = { lat, long };
        return (
          hexRadius(projection.project(point)) <= radius + 2 &&
          nearest(point) === region
        );
      }),
    ),
  };
}
