export const PHYSICAL_SOLO_WATER_PATH = "/data/physical-solo-water-v4.json";
export const PHYSICAL_SOLO_WATER_RADIUS = 19;
export const PHYSICAL_SOLO_WATER_DIGITS = ".123456789ABCDEFGHIJKLMNOPQRSTUV";
const MAX_CELLS =
  1 + 3 * PHYSICAL_SOLO_WATER_RADIUS * (PHYSICAL_SOLO_WATER_RADIUS + 1);

type AtlasRow = readonly [
  lat: number,
  long: number,
  grid: string,
  passageIndices?: readonly number[],
  seasonalLakeIndices?: readonly number[],
];
type AtlasRegions = Readonly<Partial<Record<string, AtlasRow>>>;

let regions: AtlasRegions | undefined;

function readRow(value: unknown): AtlasRow {
  if (!Array.isArray(value) || value.length < 3 || value.length > 5)
    throw new Error("Invalid regional water region");
  const [lat, long, grid, passageIndices, seasonalLakeIndices] = value;
  if (
    !Number.isFinite(lat) ||
    Math.abs(lat) > 90 ||
    !Number.isFinite(long) ||
    Math.abs(long) > 180 ||
    typeof grid !== "string" ||
    grid.length > MAX_CELLS ||
    /[^.1-9A-V]/.test(grid)
  ) {
    throw new Error("Invalid regional water region");
  }
  if (value.length === 3) return Object.freeze([lat, long, grid]);
  const readIndices = (
    indices: unknown,
    terrainCode: number,
  ): readonly number[] => {
    if (
      !Array.isArray(indices) ||
      !indices.every(
        (index, i) =>
          Number.isInteger(index) &&
          index >= 0 &&
          index < grid.length &&
          (i === 0 || index > indices[i - 1]) &&
          (PHYSICAL_SOLO_WATER_DIGITS.indexOf(grid[index]) & 3) === terrainCode,
      )
    )
      throw new Error("Invalid regional water feature indices");
    return Object.freeze([...indices]);
  };
  const passages = readIndices(passageIndices, 1);
  if (value.length === 4) return Object.freeze([lat, long, grid, passages]);
  return Object.freeze([
    lat,
    long,
    grid,
    passages,
    readIndices(seasonalLakeIndices, 2),
  ]);
}

/** Install once per simulation context. Failed input must leave it empty for retry. */
export function initPhysicalSoloWater(value: unknown): void {
  if (regions) return;
  const atlas = value as {
    version?: unknown;
    radius?: unknown;
    regions?: unknown;
  } | null;
  if (
    atlas?.version !== 1 ||
    atlas.radius !== PHYSICAL_SOLO_WATER_RADIUS ||
    !atlas.regions ||
    typeof atlas.regions !== "object" ||
    Array.isArray(atlas.regions)
  ) {
    throw new Error("Invalid regional water atlas");
  }
  const entries = Object.entries(atlas.regions);
  if (!entries.length) throw new Error("Empty regional water atlas");
  regions = Object.freeze(
    Object.fromEntries(entries.map(([id, row]) => [id, readRow(row)])),
  );
}

export function hasPhysicalSoloWater(): boolean {
  return regions !== undefined;
}

export function physicalSoloWaterRegions(): AtlasRegions {
  if (!regions) throw new Error("Regional water data has not loaded");
  return regions;
}
