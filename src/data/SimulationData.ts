import { hasEconomy, initEconomy } from "./Economy";
import { hasFuelPrices, initFuelPrices } from "./FuelPrices";
import { initWeather } from "./Weather";
import {
  hasRegionalAsset,
  initRegionalAsset,
  REGIONAL_ASSET_PATHS,
  type RegionalAssetPath,
} from "./RegionalAssets";
import { simulationDataRequest } from "../helpers/SimulationDataIntegrity";
import { waitForLoad } from "../helpers/WaitForLoad";
import type { LocationType } from "../Types";

let economy: Promise<void> | undefined;
let fuel: Promise<void> | undefined;
const regionalLoads: Partial<Record<RegionalAssetPath, Promise<void>>> = {};

async function loadRegionalAsset(path: RegionalAssetPath): Promise<void> {
  if (hasRegionalAsset(path)) return;
  const { integrity } = simulationDataRequest(path);
  if (!integrity) throw new Error(`Missing build integrity for ${path}`);
  return (regionalLoads[path] ??= fetch(path, {
    integrity,
    mode: "same-origin",
    cache: "no-cache",
  })
    .then(async (response) => {
      if (!response.ok)
        throw new Error(
          `Regional data: HTTP ${response.status} loading ${path}`,
        );
      initRegionalAsset(path, await response.json());
    })
    .finally(() => {
      delete regionalLoads[path];
    }));
}

/** Save validation and all simulation workers use the same verified atlases. */
export async function loadRegionalAssets(): Promise<void> {
  await Promise.all(REGIONAL_ASSET_PATHS.map(loadRegionalAsset));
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
    loadRegionalAssets(),
    waitForLoad((done) => initWeather(location, done)),
  ]);
  const failure = results.find((result) => result.status === "rejected");
  if (failure?.status === "rejected") throw failure.reason;
}
