import { generateForecastTimeline } from "../engine/Forecast";
import type { GameType } from "../Types";
import {
  deriveExpandedSummary,
  MINUTES_PER_MONTH,
  summarizeTimeline,
} from "./DateTime";
import { activeScenarioOrDefault, currentTick } from "./GameSelectors";

export type BreakevenRate = number | "unavailable" | "above-range";

/** Use the same hourly resolution and profit definition as the planning forecast.
 * Re-run dispatch at each price so customer switching and program billing are included. */
export function annualRateForecast(game: GameType, dollarsPerkWh: number) {
  const now = currentTick(game);
  if (!now) return undefined;
  const timeline = generateForecastTimeline(
    { ...game, dollarsPerkWh },
    now.cash,
    now.customers,
    (12 * MINUTES_PER_MONTH) / 60,
    60,
  );
  return deriveExpandedSummary(summarizeTimeline(timeline, game.startingYear));
}

export function breakevenRate(game: GameType, maximum: number): BreakevenRate {
  // Quote in tenths of a cent, including a fractional endpoint at the exact cap.
  const rate = (units: number) => Math.min(maximum, units / 1000);
  let low = 0;
  let high = Math.ceil(maximum * 1000);
  // A higher investor rate can lose customers, so a loss at the top of the
  // slider does not rule out a profitable price below it.
  if (activeScenarioOrDefault(game).ownership === "Investor") {
    let sales = false;
    for (let units = 0; units <= high; units++) {
      const forecast = annualRateForecast(game, rate(units));
      if (!forecast || !Number.isFinite(forecast.profit)) return "unavailable";
      if (forecast.supplyWh <= 0) continue;
      sales = true;
      if (forecast.profit >= 0) return rate(units);
    }
    return sales ? "above-range" : "unavailable";
  }
  const upper = annualRateForecast(game, maximum);
  if (!upper?.supplyWh || !Number.isFinite(upper.profit)) return "unavailable";
  if (upper.profit < 0) return "above-range";
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const forecast = annualRateForecast(game, rate(mid));
    if (!forecast || !Number.isFinite(forecast.profit)) return "unavailable";
    if (forecast.profit >= 0 && forecast.supplyWh > 0) high = mid;
    else low = mid + 1;
  }
  return rate(low);
}
