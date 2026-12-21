import { getRateInflationIndex } from "../data/Economy";
import { publicRateCap } from "../helpers/Customers";
import { getScenario } from "../data/Scenarios";
import { DateType, GameType } from "../Types";

/**
 * Whether this run's rate can follow inflation: solo utilities outside tutorials.
 */
export function canFollowInflation(state: GameType): boolean {
  const scenario = getScenario(state.scenarioId, state.customScenario);
  return !!scenario && !scenario.tutorialSteps && !state.multiplayer;
}

/**
 * Whether the rate moves with inflation: the saved setting, honoured only where following is
 * allowed, so an edited save cannot change tutorial or multiplayer pricing.
 */
export function followsInflation(state: GameType): boolean {
  return !!state.rateFollowsInflation && canFollowInflation(state);
}

/**
 * The rate a following utility charges at `date`: the current rate carried forward by
 * whatever inflation has passed since now, mirroring the live rollover's January step.
 */
function inflationAdjustedRateAt(state: GameType, date: DateType): number {
  const base = getRateInflationIndex(
    state.date,
    state.startingYear,
    state.seed,
  );
  return (
    (state.dollarsPerkWh *
      getRateInflationIndex(date, state.startingYear, state.seed)) /
    base
  );
}

/** Current-month edits stay in force; future months carry the rate forward with inflation. */
export function customerBaseRateAt(state: GameType, date: DateType): number {
  return date.monthsElapsed > state.date.monthsElapsed &&
    followsInflation(state)
    ? inflationAdjustedRateAt(state, date)
    : state.dollarsPerkWh;
}

/**
 * Turning following on starts adjusting the current rate with inflation. Changing the rate
 * leaves that switch alone. Deltas that also pick the scenario are setup, which initGame settles.
 */
export function normalizeRateDelta(
  state: GameType,
  payload: Partial<GameType>,
) {
  const setup = "scenarioId" in payload || "customScenario" in payload;
  if (payload.rateFollowsInflation === true && !setup) {
    // No snap to the target: the rate keeps its current level and starts moving with inflation.
    if (!canFollowInflation(state)) delete payload.rateFollowsInflation;
  }
  if (typeof payload.dollarsPerkWh === "number") {
    payload.dollarsPerkWh = capRateForScenario(state, payload);
  }
}

/**
 * A public utility's board caps its rate (see publicRateCap); investors are left to competition.
 * Deltas that also pick the scenario are setup, not a player's rate choice, and pass unchanged.
 */
function capRateForScenario(
  state: GameType,
  payload: Partial<GameType>,
): number {
  const rate = payload.dollarsPerkWh as number;
  if (
    !Number.isFinite(rate) ||
    "scenarioId" in payload ||
    "customScenario" in payload
  ) {
    return rate;
  }
  const scenario = getScenario(state.scenarioId, state.customScenario);
  if (!scenario || scenario.ownership !== "Public" || scenario.tutorialSteps) {
    return rate;
  }
  return Math.min(
    rate,
    publicRateCap(
      scenario.dollarsPerkWh,
      state.date,
      state.startingYear,
      state.seed,
    ),
  );
}
