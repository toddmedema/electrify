import { initEconomy } from "../data/Economy";
import { initFuelPrices } from "../data/FuelPrices";
import { initWeather } from "../data/Weather";
import { waitForLoad } from "../helpers/WaitForLoad";
import type { LocationType } from "../Types";

/** Recorded inputs are shared across seeds. A failed input can be retried independently. */
export function createForecastDataLoader(): (
  location: LocationType,
) => Promise<void> {
  let economy: Promise<void> | undefined;
  let fuelPrices: Promise<void> | undefined;
  let weather: Promise<void> | undefined;
  let weatherKey: string | undefined;

  return async (location) => {
    economy ??= waitForLoad(initEconomy).catch((error: unknown) => {
      economy = undefined;
      throw error;
    });
    fuelPrices ??= waitForLoad(initFuelPrices).catch((error: unknown) => {
      fuelPrices = undefined;
      throw error;
    });
    const key = JSON.stringify([location.id, location.watershedId]);
    if (weatherKey !== key || !weather) {
      weatherKey = key;
      weather = waitForLoad((done) => initWeather(location, done)).catch(
        (error: unknown) => {
          weather = undefined;
          throw error;
        },
      );
    }
    // Settle every initializer before another request can reset location-dependent data.
    const results = await Promise.allSettled([economy, fuelPrices, weather]);
    const failure = results.find((result) => result.status === "rejected");
    if (failure?.status === "rejected") throw failure.reason;
  };
}
