import { effectiveHeatRate, facilityOutputFactor } from "../helpers/Financials";
import { getDateFromMinute } from "../helpers/DateTime";
import { getInflationIndex } from "../data/Economy";
import { retrofitOutputMultiplier } from "../helpers/Hazards";
import {
  FUELS,
  feeableKgCO2ePerBtu,
  GAME_TO_REAL_YEARS,
  TICK_MINUTES,
} from "../Constants";
import {
  DateType,
  GameType,
  GeneratorOperatingType,
  TickPresentFutureType,
} from "../Types";
import { storyEffectsAt } from "./Stories";

/**
 * How far a facility's non-fuel operating costs have escalated since it was bought. Its O&M,
 * variable O&M and start costs are quoted in purchase-month dollars; labour and parts rise with
 * inflation afterwards, just as fuel and the market's rate do.
 */
export function operatingCostEscalation(
  state: GameType,
  facility: { costIndexAtBuild?: number },
  date: { year: number; monthNumber: number },
): number {
  return (
    getInflationIndex(date, state.startingYear, state.seed) /
    (facility.costIndexAtBuild || 1)
  );
}

/** Variable cost of holding one generator at its minimum output for one game tick. */
export function minimumStableOperatingCost(
  state: GameType,
  generator: GeneratorOperatingType,
  tick: TickPresentFutureType,
  stepMinutes = TICK_MINUTES,
  effectsAt = (date: DateType) => storyEffectsAt(date, state),
): number {
  // An installation outage cannot incur the variable cost of staying online.
  if (retrofitOutputMultiplier(generator, tick.minute) === 0) return 0;
  const ticksPerHour = 60 / stepMinutes;
  const renewalLimit =
    generator.upgradeInProgress?.upgrade === "renewal"
      ? retrofitOutputMultiplier(generator, tick.minute)
      : 1;
  const minimumW =
    generator.peakW *
    facilityOutputFactor(generator, tick.minute) *
    Math.min(generator.minimumStableOutput || 0, renewalLimit);
  const generatedWh = (minimumW / ticksPerHour) * GAME_TO_REAL_YEARS;
  const tickDate = getDateFromMinute(tick.minute, state.startingYear);
  const effects = effectsAt(tickDate);
  const operatingCostMultiplier =
    effects.operatingCostMultipliersByFuel?.[generator.fuel] || 1;
  const variableOM =
    (generatedWh / 1000000) *
    (generator.variableOperatingCostPerMWh || 0) *
    operatingCostMultiplier *
    operatingCostEscalation(state, generator, tickDate);
  const fuel = FUELS[generator.fuel];
  if (!fuel) {
    return variableOM;
  }
  const fuelBtu =
    ((minimumW * effectiveHeatRate(generator, tick.minute)) / ticksPerHour) *
    GAME_TO_REAL_YEARS;
  const fuelCost = (fuelBtu * (tick[generator.fuel] ?? 0)) / 1000000;
  const carbonCost =
    fuelBtu *
    feeableKgCO2ePerBtu(generator.fuel) *
    (effects.carbonFeePerKgCO2e ?? state.feePerKgCO2e);
  return variableOM + fuelCost + carbonCost;
}

export function forecastIndexAt(state: GameType, minute: number): number {
  if (state.timeline.length === 0) {
    return 0;
  }
  const stepMinutes =
    state.timeline.length > 1
      ? state.timeline[1].minute - state.timeline[0].minute
      : TICK_MINUTES;
  return Math.max(
    0,
    Math.round((minute - state.timeline[0].minute) / stepMinutes),
  );
}
