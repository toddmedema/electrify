import { hasEconomy, initEconomy } from "./Economy";
import { hasFuelPrices, initFuelPrices } from "./FuelPrices";
import { initWeather } from "./Weather";
import {
  hasPhysicalWaterAsset,
  initPhysicalWaterAsset,
  PHYSICAL_WATER_ASSET_PATHS,
  type PhysicalWaterAssetPath,
} from "./PhysicalSoloWaterAsset";
import { simulationDataRequest } from "../helpers/SimulationDataIntegrity";
import { waitForLoad } from "../helpers/WaitForLoad";
import type { LocationType } from "../Types";

let economy: Promise<void> | undefined;
let fuel: Promise<void> | undefined;
const waterLoads: Partial<Record<PhysicalWaterAssetPath, Promise<void>>> = {};

async function loadWaterAsset(path: PhysicalWaterAssetPath): Promise<void> {
  if (hasPhysicalWaterAsset(path)) return;
  const { integrity } = simulationDataRequest(path);
  if (!integrity) throw new Error(`Missing build integrity for ${path}`);
  return (waterLoads[path] ??= fetch(path, {
    integrity,
    mode: "same-origin",
    cache: "no-cache",
  })
    .then(async (response) => {
      if (!response.ok)
        throw new Error(
          `Regional water data: HTTP ${response.status} loading ${path}`,
        );
      initPhysicalWaterAsset(path, await response.json());
    })
    .finally(() => {
      delete waterLoads[path];
    }));
}

/** Save validation and all simulation workers use the same set of verified atlases. */
export async function loadPhysicalWater(): Promise<void> {
  await Promise.all(PHYSICAL_WATER_ASSET_PATHS.map(loadWaterAsset));
}

/** Share immutable inputs in this window or worker. A failed request releases only its own input. */
export async function loadSimulationData(
  location: LocationType,
): Promise<void> {
  if (!hasEconomy())
    economy ??= waitForLoad(initEconomy).finally(() => {
      economy = undefined;
    });
  if (!hasFuelPrices())
    fuel ??= waitForLoad(initFuelPrices).finally(() => {
      fuel = undefined;
    });
  const results = await Promise.allSettled([
    economy,
    fuel,
    loadPhysicalWater(),
    waitForLoad((done) => initWeather(location, done)),
  ]);
  const failure = results.find((result) => result.status === "rejected");
  if (failure?.status === "rejected") throw failure.reason;
}
