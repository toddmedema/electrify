import {
  hasPhysicalWaterAsset,
  initPhysicalWaterAsset,
  PHYSICAL_WATER_ASSET_PATHS,
} from "./PhysicalSoloWaterAsset";
import {
  hasNeighborCities,
  initNeighborCities,
} from "../helpers/NeighborCities";

export const NEIGHBOR_CITIES_PATH = "/data/neighbor-cities-v1.json";
export const REGIONAL_ASSET_PATHS = [
  ...PHYSICAL_WATER_ASSET_PATHS,
  NEIGHBOR_CITIES_PATH,
] as const;
export type RegionalAssetPath = (typeof REGIONAL_ASSET_PATHS)[number];

export function hasRegionalAsset(path: RegionalAssetPath) {
  return path === NEIGHBOR_CITIES_PATH
    ? hasNeighborCities()
    : hasPhysicalWaterAsset(path);
}

export function initRegionalAsset(path: RegionalAssetPath, value: unknown) {
  if (path === NEIGHBOR_CITIES_PATH) initNeighborCities(value);
  else initPhysicalWaterAsset(path, value);
}
