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
  Reach,
} from "./PhysicalWater";
import {
  PHYSICAL_SOLO_WATER_RADIUS,
  PHYSICAL_SOLO_WATER_DIGITS as digits,
  physicalSoloWaterRegions,
} from "./PhysicalSoloWaterAsset";

const terrain = [undefined, "ocean", "lake", "river"] as const;
const cells = regionalHexes(PHYSICAL_SOLO_WATER_RADIUS);
const indices = new Map(cells.map(({ q, r }, index) => [`${q}:${r}`, index]));
function indexedRegions(version: 4 | 5) {
  return Object.entries(physicalSoloWaterRegions(version)).flatMap(
    ([id, entry], index) => {
      if (!entry) return [];
      const [lat, long, grid, passages, seasonalLakes] = entry;
      const center = { lat, long };
      return [
        {
          id,
          center,
          grid,
          version,
          passages: new Set(passages),
          seasonalLakes: new Set(seasonalLakes),
          projection: regionalProjection(center),
          index,
        },
      ];
    },
  );
}

const regions = new Map<4 | 5, ReturnType<typeof indexedRegions>>();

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
  version: 4 | 5,
) {
  const entries = physicalSoloWaterRegions(version);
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
          kind:
            region.version === 4
              ? riverEnds.length === 0
                ? 5
                : 2
              : riverEnds.length === 0
                ? seaPassage
                  ? 4
                  : 5
                : tidal
                  ? 3
                  : 2,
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

/** Supplement the worldwide fallback with catalogue geometry in the shared world frame. */
export function catalogueWaterCoverage(
  projection: RegionalProjection,
  radius: number,
  version: 4 | 5 = 5,
): LocalWaterCoverage {
  let indexed = regions.get(version);
  if (!indexed) regions.set(version, (indexed = indexedRegions(version)));
  const relevant = indexed.filter(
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
  return {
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
