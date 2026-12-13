export const PHYSICAL_SOLO_WATER_PATHS = {
  4: "/data/physical-solo-water-v4.json",
  5: "/data/physical-solo-water-v5.json",
} as const;
export const PHYSICAL_SHARED_WATER_PATHS = {
  5: "/data/physical-shared-water-v5.json",
  6: "/data/physical-shared-water-v6.json",
} as const;
export const PHYSICAL_WATER_ASSET_PATHS = [
  PHYSICAL_SOLO_WATER_PATHS[4],
  PHYSICAL_SOLO_WATER_PATHS[5],
  PHYSICAL_SHARED_WATER_PATHS[5],
  PHYSICAL_SHARED_WATER_PATHS[6],
] as const;

export type PhysicalWaterAssetPath =
  (typeof PHYSICAL_WATER_ASSET_PATHS)[number];
export type PhysicalSoloWaterVersion = keyof typeof PHYSICAL_SOLO_WATER_PATHS;
type PhysicalSharedWaterVersion = keyof typeof PHYSICAL_SHARED_WATER_PATHS;
export type PhysicalWaterAtlas = {
  readonly scale: number;
  readonly preferredReachCount?: number;
  readonly buckets: Readonly<Partial<Record<string, string>>>;
};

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

const soloRegions: Partial<Record<PhysicalSoloWaterVersion, AtlasRegions>> = {};
const sharedWater: Partial<
  Record<PhysicalSharedWaterVersion, PhysicalWaterAtlas>
> = {};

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
    ...terrainCodes: number[]
  ): readonly number[] => {
    if (
      !Array.isArray(indices) ||
      !indices.every(
        (index, i) =>
          Number.isInteger(index) &&
          index >= 0 &&
          index < grid.length &&
          (i === 0 || index > indices[i - 1]) &&
          terrainCodes.includes(
            PHYSICAL_SOLO_WATER_DIGITS.indexOf(grid[index]) & 3,
          ),
      )
    )
      throw new Error("Invalid regional water feature indices");
    return Object.freeze([...indices]);
  };
  const passages = readIndices(passageIndices, 1, 3);
  if (value.length === 4) return Object.freeze([lat, long, grid, passages]);
  return Object.freeze([
    lat,
    long,
    grid,
    passages,
    readIndices(seasonalLakeIndices, 2),
  ]);
}

function readSoloWater(value: unknown): AtlasRegions {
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
  return Object.freeze(
    Object.fromEntries(entries.map(([id, row]) => [id, readRow(row)])),
  );
}

function readSharedWater(value: unknown): PhysicalWaterAtlas {
  const atlas = value as
    (Partial<PhysicalWaterAtlas> & { version?: unknown }) | null;
  if (
    atlas?.version !== 1 ||
    typeof atlas.scale !== "number" ||
    !Number.isSafeInteger(atlas.scale) ||
    atlas.scale <= 0 ||
    (atlas.preferredReachCount !== undefined &&
      (!Number.isSafeInteger(atlas.preferredReachCount) ||
        atlas.preferredReachCount < 1)) ||
    !atlas.buckets ||
    typeof atlas.buckets !== "object" ||
    Array.isArray(atlas.buckets)
  ) {
    throw new Error("Invalid shared regional water atlas");
  }
  const entries = Object.entries(atlas.buckets);
  if (
    !entries.length ||
    entries.some(
      ([key, packed]) =>
        !/^-?\d+,-?\d+$/.test(key) ||
        typeof packed !== "string" ||
        packed.length % 4 !== 0 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(packed),
    )
  ) {
    throw new Error("Invalid shared regional water buckets");
  }
  return Object.freeze({
    scale: atlas.scale,
    preferredReachCount: atlas.preferredReachCount,
    buckets: Object.freeze(Object.fromEntries(entries)),
  });
}

function soloVersion(
  path: (typeof PHYSICAL_SOLO_WATER_PATHS)[PhysicalSoloWaterVersion],
) {
  return path === PHYSICAL_SOLO_WATER_PATHS[4] ? 4 : 5;
}

export function hasPhysicalWaterAsset(path: PhysicalWaterAssetPath): boolean {
  if (path === PHYSICAL_SHARED_WATER_PATHS[5])
    return sharedWater[5] !== undefined;
  if (path === PHYSICAL_SHARED_WATER_PATHS[6])
    return sharedWater[6] !== undefined;
  return soloRegions[soloVersion(path)] !== undefined;
}

/** Install each atlas once per simulation context. Failed input leaves that asset retryable. */
export function initPhysicalWaterAsset(
  path: PhysicalWaterAssetPath,
  value: unknown,
): void {
  if (path === PHYSICAL_SHARED_WATER_PATHS[5])
    sharedWater[5] ??= readSharedWater(value);
  else if (path === PHYSICAL_SHARED_WATER_PATHS[6])
    sharedWater[6] ??= readSharedWater(value);
  else soloRegions[soloVersion(path)] ??= readSoloWater(value);
}

export function physicalSoloWaterRegions(
  version: PhysicalSoloWaterVersion,
): AtlasRegions {
  const regions = soloRegions[version];
  if (!regions) throw new Error("Regional water data has not loaded");
  return regions;
}

export function physicalSharedWater(
  version: PhysicalSharedWaterVersion = 6,
): PhysicalWaterAtlas {
  const atlas = sharedWater[version];
  if (!atlas) throw new Error("Shared regional water data has not loaded");
  return atlas;
}
