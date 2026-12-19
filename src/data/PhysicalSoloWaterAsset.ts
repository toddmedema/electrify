export const PHYSICAL_SOLO_WATER_PATH = "/data/physical-solo-water-v5.json";
export const PHYSICAL_SHARED_WATER_PATH = "/data/physical-shared-water-v6.json";
export const PHYSICAL_WATER_ASSET_PATHS = [
  PHYSICAL_SOLO_WATER_PATH,
  PHYSICAL_SHARED_WATER_PATH,
] as const;

export type PhysicalWaterAssetPath =
  (typeof PHYSICAL_WATER_ASSET_PATHS)[number];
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

type AtlasRefinements = Readonly<Partial<Record<string, readonly number[]>>>;
let soloAtlas: { regions: AtlasRegions; refined: AtlasRefinements } | undefined;
let sharedWater: PhysicalWaterAtlas | undefined;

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

function readSoloWater(value: unknown) {
  const atlas = value as {
    version?: unknown;
    radius?: unknown;
    regions?: unknown;
    refined?: unknown;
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
  const regions = Object.freeze(
    Object.fromEntries(entries.map(([id, row]) => [id, readRow(row)])),
  );
  const { refined = {} } = atlas;
  if (!refined || typeof refined !== "object" || Array.isArray(refined))
    throw new Error("Invalid regional water refinements");
  const refinements = Object.entries(refined).map(([id, indices]) => {
    if (
      !Object.hasOwn(regions, id) ||
      !Array.isArray(indices) ||
      !indices.every(
        (index, i) =>
          Number.isInteger(index) &&
          index >= 0 &&
          index < MAX_CELLS &&
          (i === 0 || index > indices[i - 1]),
      )
    )
      throw new Error("Invalid regional water refinement indices");
    return [id, Object.freeze([...indices])] as const;
  });
  return { regions, refined: Object.freeze(Object.fromEntries(refinements)) };
}

/** Read the same record headers at installation and during lazy geometry decoding. */
export function waterBucketReader(packed: string) {
  const bytes = atob(packed);
  let offset = 0;
  const uint = () => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = bytes.charCodeAt(offset++);
      if (!Number.isFinite(byte) || (shift === 28 && byte > 15))
        throw new Error("Invalid shared regional water integer");
      value |= (byte & 127) << shift;
      if (!(byte & 128)) return value >>> 0;
    }
  };
  const next = () => {
    if (offset === bytes.length) return undefined;
    const kind = uint();
    if (kind === 7) return { reachCount: uint() };
    const id = kind === 0 ? 0 : uint();
    const polygon =
      kind <= 1 ||
      kind === 8 ||
      kind === 9 ||
      kind === 11 ||
      kind === 12 ||
      kind === 14;
    return { kind, id, rings: polygon ? 1 + uint() : 0 };
  };
  return { land: uint(), next, uint };
}

function validatePackedBucket(packed: string) {
  const { next, uint } = waterBucketReader(packed);
  const skip = (count: number) => {
    for (let i = 0; i < count; i++) uint();
  };
  for (let record = next(); record; record = next()) {
    if (record.reachCount !== undefined) {
      skip(record.reachCount + 2); // Reach IDs and a junction point.
    } else {
      // One line or marker path, or the exterior and holes of a polygon.
      for (let i = 0; i < (record.rings || 1); i++) skip(2 * uint());
    }
  }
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
  if (!entries.length) throw new Error("Invalid shared regional water buckets");
  for (const [key, packed] of entries) {
    // The sampler addresses each degree square by its canonical integer pair.
    const [long, lat] = key.split(",", 2).map(Number);
    if (
      !Number.isSafeInteger(long) ||
      !Number.isSafeInteger(lat) ||
      key !== `${long},${lat}` ||
      typeof packed !== "string" ||
      packed.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(packed)
    )
      throw new Error("Invalid shared regional water buckets");
    validatePackedBucket(packed);
  }
  return Object.freeze({
    scale: atlas.scale,
    preferredReachCount: atlas.preferredReachCount,
    buckets: Object.freeze(Object.fromEntries(entries)),
  });
}

export function hasPhysicalWaterAsset(path: PhysicalWaterAssetPath): boolean {
  return (
    (path === PHYSICAL_SHARED_WATER_PATH ? sharedWater : soloAtlas) !==
    undefined
  );
}

/** Install each atlas once per simulation context. Failed input leaves that asset retryable. */
export function initPhysicalWaterAsset(
  path: PhysicalWaterAssetPath,
  value: unknown,
): void {
  if (path === PHYSICAL_SHARED_WATER_PATH)
    sharedWater ??= readSharedWater(value);
  else soloAtlas ??= readSoloWater(value);
}

export function physicalSoloWaterRegions(): AtlasRegions {
  if (!soloAtlas) throw new Error("Regional water data has not loaded");
  return soloAtlas.regions;
}

export function physicalSoloWaterRefinements(): AtlasRefinements {
  if (!soloAtlas) throw new Error("Regional water data has not loaded");
  return soloAtlas.refined;
}

export function physicalSharedWater(): PhysicalWaterAtlas {
  if (!sharedWater)
    throw new Error("Shared regional water data has not loaded");
  return sharedWater;
}
