import { MINUTES_PER_MONTH } from "../../helpers/DateTime";
import {
  expectedOutputKind,
  technologyCapacityFactor,
  type ExpectedOutputContext,
  type OutputWeatherTick,
} from "../../helpers/ExpectedOutput";
import {
  getTerrainModifiers,
  isOceanWindTile,
} from "../../helpers/TerrainModifiers";
import type { GeneratorShoppingType } from "../../Types";

const HOURS_PER_DAY = 24;
const MONTHS_PER_YEAR = 12;
type DayProfile = readonly number[];
export type GeneratorDays = readonly DayProfile[];
type Technology = Pick<GeneratorShoppingType, "name" | "fuel">;

const profilesByForecast = new WeakMap<
  OutputWeatherTick[],
  { hours: OutputWeatherTick[][]; profiles: Map<string, GeneratorDays> }
>();

/** Average the same weather samples as the monthly chart, grouped by hour as well as month. */
export function generatorDayProfiles(
  technology: Technology,
  timeline: OutputWeatherTick[] | undefined,
  context?: ExpectedOutputContext,
): GeneratorDays | undefined {
  const kind = expectedOutputKind(technology.fuel);
  if (!timeline?.length || kind === "on-demand") return undefined;
  let forecast = profilesByForecast.get(timeline);
  if (!forecast) {
    const hours: OutputWeatherTick[][] = Array.from(
      { length: MONTHS_PER_YEAR * HOURS_PER_DAY },
      () => [],
    );
    for (const tick of timeline) {
      const month =
        Math.floor(tick.minute / MINUTES_PER_MONTH) % MONTHS_PER_YEAR;
      const hour = Math.floor(tick.minute / 60) % HOURS_PER_DAY;
      hours[month * HOURS_PER_DAY + hour].push(tick);
    }
    forecast = { hours, profiles: new Map() };
    profilesByForecast.set(timeline, forecast);
  }
  const regionalContext =
    context?.tileId !== undefined || context?.game.multiplayer?.territorial
      ? context
      : undefined;
  const windMultiplier =
    regionalContext && technology.fuel === "Wind"
      ? getTerrainModifiers(
          regionalContext.game,
          "Wind",
          regionalContext.tileId,
        ).onshoreWindSpeed
      : 1;
  const offshoreFallback =
    !!regionalContext &&
    technology.fuel === "Offshore Wind" &&
    isOceanWindTile(regionalContext.game, regionalContext.tileId);
  // Only resource and site inputs matter. Capacity never changes a normalized daily profile.
  const key = JSON.stringify([
    technology.name,
    technology.fuel,
    windMultiplier,
    offshoreFallback,
    !!regionalContext && technology.fuel === "Offshore Wind",
  ]);
  const cached = forecast.profiles.get(key);
  if (cached) return cached;

  const nameplate = { ...technology, peakW: 1 };
  const output = forecast.hours.map((ticks) => {
    if (!ticks.length) return 0;
    if (kind === "water-inflow")
      return (
        ticks.reduce((sum, tick) => sum + tick.hydroRunoffMm, 0) / ticks.length
      );
    const adjusted =
      windMultiplier !== 1
        ? ticks.map((tick) => ({
            ...tick,
            windKph: tick.windKph * windMultiplier,
          }))
        : regionalContext && technology.fuel === "Offshore Wind"
          ? ticks.map((tick) => ({
              ...tick,
              windOffshoreKph:
                tick.windOffshoreKph ?? (offshoreFallback ? tick.windKph : 0),
            }))
          : ticks;
    return technologyCapacityFactor(nameplate, adjusted);
  });
  // Hydro shows the weather's relative water availability, not a dispatch schedule or the chosen
  // turbine size. Scale it to the wettest hour so changing MW doesn't change the bars.
  const waterCeiling = kind === "water-inflow" ? Math.max(...output) || 1 : 1;
  const profiles = Array.from({ length: MONTHS_PER_YEAR }, (_, month) =>
    output
      .slice(month * HOURS_PER_DAY, (month + 1) * HOURS_PER_DAY)
      .map((fraction) => Math.min(1, Math.max(0, fraction / waterCeiling))),
  );
  forecast.profiles.set(key, profiles);
  return profiles;
}
