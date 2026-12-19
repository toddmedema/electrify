import type { LocationType } from "../Types";
import { HEX_NEIGHBORS } from "../helpers/HexNeighbors";
import {
  hexRadius,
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
const indices = new Map(cells.map(({ q, r }, index) => [`${q}:${r}`, index]));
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
          refined: physicalSoloWaterRefinements()[id] ?? [],
          index,
        },
      ];
    },
  );
}

let regions: ReturnType<typeof indexedRegions> | undefined;

function nextAt({ q, r }: HexCoordinate, edge: number) {
  const [dq, dr] = HEX_NEIGHBORS[edge];
  return { q: q + dq, r: r + dr };
}

function codeAt(grid: string, { q, r }: HexCoordinate): number {
  const index = indices.get(`${q}:${r}`);
  return index === undefined || index >= grid.length
    ? 0
    : digits.indexOf(grid[index]);
}

function sampleAt(
  grid: string,
  cell: HexCoordinate,
  passages?: ReadonlySet<number>,
  seasonalLakes?: ReadonlySet<number>,
): PhysicalWaterSample | undefined {
  if (hexRadius(cell) > PHYSICAL_SOLO_WATER_RADIUS) return undefined;
  const code = codeAt(grid, cell);
  const surface = terrain[code & 3];
  if (!surface) return { mask: 0 };
  let mask = code >> 2;
  for (let edge = 3; edge < 6; edge++) {
    const other = codeAt(grid, nextAt(cell, edge)) >> 2;
    if (other & (1 << (edge - 3))) mask |= 1 << edge;
  }
  const index = indices.get(`${cell.q}:${cell.r}`);
  return {
    terrain: surface,
    mask,
    ...(index !== undefined && passages?.has(index)
      ? { passageOnly: true }
      : {}),
    ...(index !== undefined && seasonalLakes?.has(index)
      ? { seasonalLake: true }
      : {}),
  };
}

export function catalogueWater(
  location: Pick<LocationType, "id" | "lat" | "long">,
) {
  const entries = physicalSoloWaterRegions();
  if (!Object.hasOwn(entries, location.id)) return undefined;
  const [lat, long, grid, passages, seasonalLakes] = entries[location.id]!;
  if (
    Math.abs(lat - location.lat) >= 0.05 ||
    Math.abs(long - location.long) >= 0.05
  )
    return undefined;
  const connectors = new Set(passages);
  const seasonal = new Set(seasonalLakes);
  return (cell: HexCoordinate) => sampleAt(grid, cell, connectors, seasonal);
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
    if (visited.has(index) || !sampleAt(region.grid, cell)?.mask) continue;
    const id = 100_000 + region.index * edgeLimit + index;
    const pending = [cell];
    visited.add(index);
    for (const point of pending) {
      const mask = sampleAt(region.grid, point)?.mask ?? 0;
      for (let edge = 0; edge < 6; edge++) {
        if ((mask & (1 << edge)) === 0) continue;
        const other = nextAt(point, edge);
        const otherIndex = indices.get(`${other.q}:${other.r}`);
        if (otherIndex === undefined) continue;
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
        const tidal = riverEnds.every((end) => {
          const index = indices.get(`${end.q}:${end.r}`)!;
          return region.passages.has(index);
        });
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
  const refinements = physicalSoloWaterRefinements();
  if (!Object.hasOwn(refinements, location.id)) return undefined;
  const sample = catalogueWater(location);
  if (!sample) return undefined;
  const marked = new Set(refinements[location.id]);
  if (!marked.size) return undefined;
  return (cell: HexCoordinate) => {
    const index = indices.get(`${cell.q}:${cell.r}`);
    if (index !== undefined && marked.has(index)) return sample(cell);
    // Include a boundary's reciprocal face without replacing unrelated water.
    for (let edge = 0; edge < 6; edge++) {
      const neighbor = nextAt(cell, edge);
      const next = indices.get(`${neighbor.q}:${neighbor.r}`);
      if (
        next !== undefined &&
        marked.has(next) &&
        (sample(cell)?.mask ?? 0) & (1 << edge)
      )
        return sample(cell);
    }
  };
}

function projectRefinements(
  region: Region,
  projection: RegionalProjection,
  radius: number,
): ProjectedWaterRefinement[] {
  if (!region.refined.length) return [];
  const result = new Map<string, ProjectedWaterRefinement>();
  const key = ({ q, r }: HexCoordinate) => `${q}:${r}`;
  const marked = new Set(region.refined);
  const sample = (cell: HexCoordinate) =>
    sampleAt(region.grid, cell, region.passages, region.seasonalLakes);
  const target = (cell: HexCoordinate) =>
    nearestRegionalHex(projection.project(region.projection.coordinates(cell)));
  const atTargetCenter = (cell: HexCoordinate) =>
    nearestRegionalHex(region.projection.project(projection.coordinates(cell)));
  const replace = (
    cell: HexCoordinate,
    terrain?: PhysicalWaterSample["terrain"],
    passageOnly?: true,
    replaceFaces = false,
  ) => {
    const previous = result.get(key(cell));
    if (previous) {
      if (replaceFaces) previous.replaceFaces = true;
      // A shared hex can collect both fresh and tidal river reaches.
      if (previous.terrain === "river" && terrain === "river" && passageOnly)
        previous.passageOnly = true;
      if (
        previous.terrain === "ocean" ||
        (previous.terrain === "river" && terrain !== "ocean") ||
        (!terrain && previous.terrain) ||
        previous.terrain === terrain
      )
        return previous;
    }
    const patch = {
      cell,
      terrain,
      passageOnly,
      replaceFaces: replaceFaces || previous?.replaceFaces === true,
      mask: previous?.mask ?? 0,
    };
    result.set(key(cell), patch);
    return patch;
  };

  for (const index of marked) {
    const source = cells[index];
    const cell = target(source);
    if (hexRadius(cell) > radius + 1) continue;
    const center = atTargetCenter(cell);
    const centerIndex = indices.get(key(center));
    if (centerIndex === undefined || !marked.has(centerIndex)) continue;
    const surface = sample(center);
    if (!surface?.terrain) replace(cell, undefined, undefined, true);
  }

  for (const index of marked) {
    const source = cells[index];
    const from = target(source);
    const surface = sample(source);
    if (!surface?.mask || hexRadius(from) > radius + 1) continue;
    for (let edge = 0; edge < 6; edge++) {
      if (!(surface.mask & (1 << edge))) continue;
      const adjacent = nextAt(source, edge);
      const other = sample(adjacent);
      if (!other?.terrain) continue;
      const to = target(adjacent);
      if (hexRadius(to) > radius + 1) continue;
      const face = HEX_NEIGHBORS.findIndex(
        ([dq, dr]) => from.q + dq === to.q && from.r + dr === to.r,
      );
      // If both source vertices fall inside the same coarse hex there is no
      // target face to open.
      if (face < 0) {
        if (key(from) === key(to)) {
          if (surface.terrain === "ocean")
            replace(from, "ocean", surface.passageOnly);
          if (other.terrain === "ocean")
            replace(to, "ocean", other.passageOnly);
        }
        continue;
      }
      const left = replace(
        from,
        surface.terrain,
        surface.passageOnly,
        marked.has(indices.get(key(atTargetCenter(from))) ?? -1),
      );
      const right = replace(
        to,
        other.terrain,
        other.passageOnly,
        marked.has(indices.get(key(atTargetCenter(to))) ?? -1),
      );
      if (left && right) {
        left.mask |= 1 << face;
        right.mask |= 1 << ((face + 3) % 6);
      }
    }
  }
  return [...result.values()];
}

/** Supplement the worldwide fallback with catalogue geometry in the shared world frame. */
export function catalogueWaterCoverage(
  projection: RegionalProjection,
  radius: number,
): LocalWaterCoverage {
  regions ??= indexedRegions();
  const relevant = regions.filter(
    ({ center }) =>
      hexRadius(projection.project(center)) <=
      radius + 2 + (PHYSICAL_SOLO_WATER_RADIUS * 12) / projection.tileKm,
  );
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
    for (const patch of projectRefinements(region, projection, radius)) {
      const key = `${patch.cell.q}:${patch.cell.r}`;
      const distance = hexRadius(
        region.projection.project(projection.coordinates(patch.cell)),
      );
      const previous = refinements.get(key);
      if (!previous || distance < previous.distance)
        refinements.set(key, { patch, distance });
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
          region.grid,
          nearestRegionalHex(region.projection.project(point)),
          region.passages,
          region.seasonalLakes,
        )
      );
    },
    reaches: relevant.flatMap((region) =>
      reachesFor(region).filter(({ line }) => {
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
