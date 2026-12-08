import { hasEconomy, initEconomy } from "./Economy";
import { hasFuelPrices, initFuelPrices } from "./FuelPrices";
import { initWeather } from "./Weather";
import { waitForLoad } from "../helpers/WaitForLoad";
import type { LocationType } from "../Types";

let economy: Promise<void> | undefined;
let fuel: Promise<void> | undefined;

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
    waitForLoad((done) => initWeather(location, done)),
  ]);
  const failure = results.find((result) => result.status === "rejected");
  if (failure?.status === "rejected") throw failure.reason;
}
