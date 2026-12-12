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
import atlas from "./PhysicalSoloWaterAtlas.json";

const terrain = [undefined, "ocean", "lake", "river"] as const;
const digits = ".123456789ABCDEFGHIJKLMNOPQRSTUV";
const cells = regionalHexes(atlas.radius);
const indices = new Map(cells.map(({ q, r }, index) => [`${q}:${r}`, index]));
const entries: Readonly<
  Partial<Record<string, readonly (number | string | number[])[]>>
> = atlas.regions;

const regions = Object.entries(entries).map(([id, entry], index) => {
  const [lat, long, grid, passages] = entry!;
  const center = { lat: Number(lat), long: Number(long) };
  return {
    id,
    center,
    grid: String(grid),
    passages: new Set(Array.isArray(passages) ? passages : []),
    projection: regionalProjection(center),
    index,
  };
});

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
): PhysicalWaterSample | undefined {
  if (hexRadius(cell) > atlas.radius) return undefined;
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
  };
}

export function catalogueWater(location: LocationType) {
  if (!Object.hasOwn(entries, location.id)) return undefined;
  const [lat, long, grid, passages] = entries[location.id]!;
  if (
    Math.abs(Number(lat) - location.lat) >= 0.05 ||
    Math.abs(Number(long) - location.long) >= 0.05
  )
    return undefined;
  const connectors = new Set(Array.isArray(passages) ? passages : []);
  return (cell: HexCoordinate) => sampleAt(String(grid), cell, connectors);
}

type Region = (typeof regions)[number];
const regionReaches = new WeakMap<Region, Reach[]>();

function reachesFor(region: Region): Reach[] {
  const cached = regionReaches.get(region);
  if (cached) return cached;
  const visited = new Set<number>();
  const reaches: Reach[] = [];
  const edgeLimit = cells.length;
  const hasRiver = (cell: HexCoordinate) =>
    terrain[codeAt(region.grid, cell) & 3] === "river";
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
        reaches.push({
          id,
          kind: hasRiver(point) || hasRiver(other) ? 2 : 5,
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
): LocalWaterCoverage {
  const relevant = regions.filter(
    ({ center }) =>
      hexRadius(projection.project(center)) <=
      radius + 2 + (atlas.radius * 12) / projection.tileKm,
  );
  const nearest = (point: GeographicPoint) => {
    let best: Region | undefined;
    let closest = Infinity;
    for (const region of relevant) {
      const coordinate = region.projection.project(point);
      const separation = hexRadius(coordinate);
      if (separation < closest && separation <= atlas.radius) {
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
