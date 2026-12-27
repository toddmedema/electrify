import { HOURS_PER_YEAR_REAL } from "../Constants";
import {
  GameType,
  GeneratorShoppingType,
  TickPresentFutureType,
  TerrainType,
  TerritoryTileId,
} from "../Types";
import {
  getTerrainModifiers,
  isOceanWindTile,
  terrainModifiers,
} from "./TerrainModifiers";
import { MINUTES_PER_MONTH } from "./DateTime";
import {
  getAirborneWindCapacityFactor,
  getOffshoreWindCapacityFactor,
  getOffshoreWindOutputFactor,
  getSolarCapacityFactor,
  getWindCapacityFactor,
  getWindOutputFactor,
} from "./Energy";

/**
 * How much of a generator's nameplate the weather allows, month by month, for build forecasts.
 */

type OutputTechnology = Pick<
  GeneratorShoppingType,
  "name" | "fuel" | "peakW" | "hydroWhPerMm"
>;

/** The weather readings needed by output charts, including authored technology overrides. */
export type OutputWeatherTick = Pick<
  TickPresentFutureType,
  | "minute"
  | "windKph"
  | "windOffshoreKph"
  | "windAirborneKph"
  | "solarIrradianceWM2"
  | "hydroRunoffMm"
  | "renewableCapacityFactors"
>;

export type ExpectedOutputKind = "weather" | "water-inflow" | "on-demand";
export type ExpectedOutputContext = {
  game: GameType;
  tileId?: TerritoryTileId;
};

export interface ExpectedOutputShape {
  kind: ExpectedOutputKind;
  monthly: number[]; // 12 values, Jan..Dec, 0..1 of nameplate (empty for on-demand)
  mean: number;
  lowMonth: number; // 0..11
}

const WEATHER_FUELS = new Set([
  "Sun",
  "Wind",
  "Offshore Wind",
  "Airborne Wind",
]);

/** Compare like-for-like wind output using the same regional forecast at each site. */
export function windOutputByTerrain(
  windSpeeds: number[],
): Partial<Record<TerrainType, number>> {
  const baseline = getWindCapacityFactor(windSpeeds);
  if (!baseline) return {};
  return Object.fromEntries(
    (["forest", "hills", "mountain"] as const).map((terrain) => {
      const { onshoreWindSpeed } = terrainModifiers(terrain, "Wind");
      return [
        terrain,
        getWindCapacityFactor(
          windSpeeds.map((speed) => speed * onshoreWindSpeed),
        ) / baseline,
      ];
    }),
  );
}

export function technologyCapacityFactor(
  technology: OutputTechnology,
  ticks: OutputWeatherTick[],
  context?: ExpectedOutputContext,
): number {
  if (
    ticks.every(
      (tick) => tick.renewableCapacityFactors?.[technology.name] !== undefined,
    )
  ) {
    return (
      ticks.reduce(
        (sum, tick) => sum + tick.renewableCapacityFactors![technology.name],
        0,
      ) / ticks.length
    );
  }
  if (
    context &&
    (context.tileId !== undefined || !!context.game.multiplayer?.territorial) &&
    (technology.fuel === "Wind" || technology.fuel === "Offshore Wind")
  ) {
    const { game, tileId } = context;
    // A forecast batch stays on one tile. Resolving the tile can walk every co-op claim,
    // so only do it once; still apply the turbine curve separately to every weather tick.
    if (technology.fuel === "Offshore Wind") {
      let hasOceanFallback: boolean | undefined;
      const fallbackOffshoreWind = (windKph: number): number => {
        hasOceanFallback ??= isOceanWindTile(game, tileId);
        return hasOceanFallback ? windKph : 0;
      };
      return (
        ticks.reduce(
          (total, tick) =>
            total +
            getOffshoreWindOutputFactor(
              tick.windOffshoreKph ?? fallbackOffshoreWind(tick.windKph),
            ),
          0,
        ) / ticks.length
      );
    }
    const { onshoreWindSpeed } = getTerrainModifiers(
      game,
      technology.fuel,
      tileId,
    );
    return (
      ticks.reduce(
        (total, tick) =>
          total + getWindOutputFactor(tick.windKph * onshoreWindSpeed),
        0,
      ) / ticks.length
    );
  }
  switch (technology.name) {
    case "Wind":
      return getWindCapacityFactor(ticks.map((tick) => tick.windKph));
    case "Offshore Wind":
      return getOffshoreWindCapacityFactor(
        ticks.flatMap((tick) =>
          tick.windOffshoreKph === undefined ? [] : [tick.windOffshoreKph],
        ),
      );
    case "Airborne Wind":
      return getAirborneWindCapacityFactor(
        ticks.map((tick) => tick.windAirborneKph),
      );
    case "Solar":
      return getSolarCapacityFactor(
        ticks.map((tick) => tick.solarIrradianceWM2),
      );
    case "Hydro": {
      // Water flowing into the reservoir rather than what the turbines deliver: the reservoir
      // smooths the inflow and the player decides when to release it
      const runoffMm =
        ticks.reduce((total, tick) => total + tick.hydroRunoffMm, 0) /
        ticks.length;
      const monthlyPotentialWh = (technology.hydroWhPerMm || 0) * runoffMm;
      return Math.min(
        1,
        monthlyPotentialWh / (technology.peakW * (HOURS_PER_YEAR_REAL / 12)),
      );
    }
    default:
      return 0;
  }
}

function groupTicks(
  timeline: OutputWeatherTick[],
  keyOf: (month: number) => number,
): Map<number, OutputWeatherTick[]> {
  const groups = new Map<number, OutputWeatherTick[]>();
  timeline.forEach((tick) => {
    const key = keyOf(Math.floor(tick.minute / MINUTES_PER_MONTH));
    const ticks = groups.get(key) || [];
    ticks.push(tick);
    groups.set(key, ticks);
  });
  return groups;
}

export function expectedOutputKind(fuel: string): ExpectedOutputKind {
  if (WEATHER_FUELS.has(fuel)) {
    return "weather";
  }
  return fuel === "Hydro" ? "water-inflow" : "on-demand";
}

/**
 * A typical calendar year, January to December, with each month averaged over every forecast year
 * that contains it. The game simulates one day per month, so a single year would mostly show
 * weather luck. Undefined until the forecast covers all twelve months, e.g. before weather loads.
 */
export function expectedMonthlyOutputShape(
  technology: OutputTechnology,
  timeline: OutputWeatherTick[],
  context?: ExpectedOutputContext,
): ExpectedOutputShape | undefined {
  const kind = expectedOutputKind(technology.fuel);
  if (kind === "on-demand") {
    return { kind, monthly: [], mean: 1, lowMonth: 0 };
  }
  const calendarMonths = groupTicks(timeline, (month) => month % 12);
  if (calendarMonths.size < 12) {
    return undefined;
  }
  const monthly = Array.from({ length: 12 }, (_, month) =>
    technologyCapacityFactor(technology, calendarMonths.get(month)!, context),
  );
  const lowMonth = monthly.reduce(
    (low, value, month) => (value < monthly[low] ? month : low),
    0,
  );
  const mean = monthly.reduce((total, value) => total + value, 0) / 12;
  return { kind, monthly, mean, lowMonth };
}
