import { hasEconomy, initEconomy } from "./Economy";
import { hasFuelPrices, initFuelPrices } from "./FuelPrices";
import { initWeather } from "./Weather";
import {
  hasPhysicalSoloWater,
  initPhysicalSoloWater,
  PHYSICAL_SOLO_WATER_PATH,
} from "./PhysicalSoloWaterAsset";
import { simulationDataRequest } from "../helpers/SimulationDataIntegrity";
import { waitForLoad } from "../helpers/WaitForLoad";
import type { LocationType } from "../Types";

let economy: Promise<void> | undefined;
let fuel: Promise<void> | undefined;
let physicalSoloWater: Promise<void> | undefined;

/** Save validation and all simulation workers use this same verified atlas. */
export async function loadPhysicalSoloWater(): Promise<void> {
  if (hasPhysicalSoloWater()) return;
  const { integrity } = simulationDataRequest(PHYSICAL_SOLO_WATER_PATH);
  if (!integrity)
    throw new Error("Regional water data is absent from this build");
  return (physicalSoloWater ??= fetch(PHYSICAL_SOLO_WATER_PATH, {
    integrity,
    mode: "same-origin",
    cache: "no-cache",
  })
    .then(async (response) => {
      if (!response.ok)
        throw new Error(`Regional water data: HTTP ${response.status}`);
      initPhysicalSoloWater(await response.json());
    })
    .finally(() => {
      physicalSoloWater = undefined;
    }));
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
    loadPhysicalSoloWater(),
    waitForLoad((done) => initWeather(location, done)),
  ]);
  const failure = results.find((result) => result.status === "rejected");
  if (failure?.status === "rejected") throw failure.reason;
}
