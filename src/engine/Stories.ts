import { MINUTES_PER_MONTH } from "../helpers/DateTime";
import { cancelWindowMinutes } from "../helpers/RetrofitReceipts";
import { scenarioRules, scenarioRulesIdentity } from "../helpers/ScenarioRules";
import {
  scenarioRuleLoadOrder,
  scenarioRuleReplacedLoadIds,
} from "../helpers/ScenarioRuleDecisions";
import {
  captureRuleReportObservation,
  ruleConditionMet,
  ruleEffectsForOccurrence,
  ruleLoadKey,
  ruleEvents,
  scenarioRuleForecastOccurrences,
} from "../helpers/ScenarioRuleRuntime";
import { buildStoryPeriodSnapshot, buildStorySnapshot } from "../helpers/Story";
import { getFuelPricesPerMBTU } from "../data/FuelPrices";
import { combineStoryEffects, resolveStoryAtDate } from "../data/WorldEvents";
import { getScenario } from "../data/Scenarios";
import {
  ActiveWorldEventType,
  DateType,
  FuelPricesType,
  FuelNameType,
  GameType,
  WorldEventEffectsType,
} from "../Types";
import { logGameEvent } from "./Notices";

export const MAX_WORLD_EVENT_CHECKS = 2400;

/** All story entry points share the same definitions, activation facts and observations. */
export function storyContextAt(state: GameType, date = state.date) {
  const rules = scenarioRules(
    getScenario(state.scenarioId, state.customScenario),
    state,
  );
  return {
    rules,
    seed: state.seed,
    scenarioId: state.scenarioId,
    difficulty: state.difficulty,
    date,
    location: state.location,
    snapshot: buildStorySnapshot(
      state.monthlyHistory,
      state.facilities,
      date.minute,
    ),
    occurrences:
      rules && date.minute > state.date.minute
        ? scenarioRuleForecastOccurrences(
            rules,
            state.worldEvents.occurrences,
            date.monthsElapsed,
          )
        : state.worldEvents.occurrences,
    monthlyHistory: state.monthlyHistory,
    completedMonths: state.date.monthsElapsed,
    startingRateDollarsPerKWh: getScenario(
      state.scenarioId,
      state.customScenario,
    )?.dollarsPerkWh,
    endingRateDollarsPerKWh: state.dollarsPerkWh,
  };
}

export function openingRuleTransactions(state: GameType) {
  return state.worldEvents.occurrences
    .filter(
      (event) =>
        event.attributes.ruleEvent === true &&
        event.startsMinute === state.date.minute,
    )
    .reduce(
      (sum, event) =>
        sum +
        Number(event.attributes.upfrontGrant ?? 0) -
        Number(event.attributes.cost ?? 0),
      0,
    );
}

/** A standing program must outlive the bounded historical event log that records its changes. */
export function trimWorldEventOccurrences(state: GameType) {
  const occurrences = state.worldEvents.occurrences;
  if (occurrences.length <= MAX_WORLD_EVENT_CHECKS) return;
  const retained = occurrences.slice(-MAX_WORLD_EVENT_CHECKS);
  // Rules are bounded at compilation. Their receipts and onset identities are run facts,
  // independent of the rolling regional-hazard log.
  const retainedSet = new Set(retained);
  const rules = scenarioRules(
    getScenario(state.scenarioId, state.customScenario),
    state,
  );
  const declaredKeys = new Set(
    rules ? ruleEvents(rules).map((event) => event.key) : [],
  );
  state.worldEvents.occurrences = occurrences.filter(
    (event) =>
      retainedSet.has(event) ||
      // Keep payments until cancellation closes, including longer gas conversions.
      (event.attributes.retrofit === true &&
        event.startsMinute >=
          state.date.minute -
            (cancelWindowMinutes(event.attributes.upgrade) ??
              MINUTES_PER_MONTH)) ||
      declaredKeys.has(event.key) ||
      event.attributes.ruleEvent === true ||
      event.attributes.ruleEventEnd === true ||
      event.attributes.ruleObservation === true ||
      (rules &&
        event.attributes.scenarioChoice === true &&
        !event.key.startsWith("wildfire:")),
  );
}

/** Starts/ends authored events before this month's forecast is built. */
export function updateWorldEvents(state: GameType): Set<FuelNameType> {
  const storyPriceFuels = new Set<FuelNameType>();
  state.worldEvents.active.forEach((event) => {
    if (event.endsMinute <= state.date.minute) {
      Object.keys(event.effects.fuelPriceMultipliers || {}).forEach((fuel) =>
        storyPriceFuels.add(fuel as FuelNameType),
      );
    }
  });
  state.worldEvents.active = state.worldEvents.active.filter(
    (event) => event.endsMinute > state.date.minute,
  );
  if (
    state.storyEffectsDisabled ||
    !scenarioRules(getScenario(state.scenarioId, state.customScenario), state)
  ) {
    return storyPriceFuels;
  }
  const context = storyContextAt(state);
  captureRuleReportObservation(state, context);
  const resolved = resolveStoryAtDate({
    ...context,
    periodSnapshots: Object.fromEntries(
      [1, 2, 3, 4, 5, 6].map((months) => [
        months,
        buildStoryPeriodSnapshot(state.monthlyHistory, months),
      ]),
    ),
  });
  resolved.occurrences.forEach((occurrence) => {
    if (
      state.worldEvents.checkedKeys.includes(occurrence.key) ||
      state.worldEvents.occurrences.some(
        (event) => event.key === occurrence.key,
      )
    ) {
      return;
    }
    state.worldEvents.checkedKeys.push(occurrence.key);
    state.worldEvents.active.push(occurrence);
    state.worldEvents.occurrences.push(occurrence);
    Object.keys(occurrence.effects.fuelPriceMultipliers || {}).forEach((fuel) =>
      storyPriceFuels.add(fuel as FuelNameType),
    );
    logGameEvent(state, occurrence.kind, occurrence.message, {
      importance: occurrence.importance,
      actionTarget: occurrence.actionTarget,
      title: occurrence.title,
      concept: occurrence.concept,
      storyPhaseKey: occurrence.key,
      turningPointPriority: occurrence.turningPointPriority,
      reportedKey: occurrence.key,
      // The timeline showed these coming, so their arrival is the decision point the player was
      // waiting for. A phase the timeline never announced only stops the clock if it's critical
      pause:
        occurrence.forecastable !== false ||
        occurrence.importance === "CRITICAL",
    });
  });
  if (state.worldEvents.checkedKeys.length > MAX_WORLD_EVENT_CHECKS) {
    state.worldEvents.checkedKeys.splice(
      0,
      state.worldEvents.checkedKeys.length - MAX_WORLD_EVENT_CHECKS,
    );
  }
  trimWorldEventOccurrences(state);
  if (context.rules) {
    const replaced = scenarioRuleReplacedLoadIds(
      context.rules,
      state.worldEvents.occurrences,
    );
    for (const load of context.rules.loads) {
      const key = ruleLoadKey(context.rules, load.id);
      if (
        replaced.has(key) ||
        !ruleConditionMet(
          load.requiresChoice,
          context.rules,
          state.worldEvents.occurrences,
        ) ||
        state.loadAdditions.some((existing) => existing.id === key)
      )
        continue;
      const {
        eventId: _eventId,
        startMonth: _startMonth,
        requiresChoice: _requiresChoice,
        ...addition
      } = load;
      state.loadAdditions.push({ ...addition, id: key });
    }
    state.loadAdditions = scenarioRuleLoadOrder(state.loadAdditions);
  }
  return storyPriceFuels;
}

/**
 * Scheduled effects for any simulated date. Persisted live occurrences win over a newly resolved
 * copy, which is what preserves facility IDs and other onset-time attributes after they are drawn.
 */
const storyEffectsCache = new Map<string, WorldEventEffectsType>();

/** Drop cached effects after something outside this module edits the occurrences they were built from. */
export function clearStoryEffectsCache() {
  storyEffectsCache.clear();
}

/**
 * storyEffectsAt runs several times per forecast tick, and serializing every occurrence for each
 * call was a third of a simulated month's work. Occurrences are only ever appended, trimmed from
 * the front, or replaced wholesale -- never edited in place -- so an array whose length and last
 * entry are unchanged still serializes the same. Each distinct serialization is interned to a
 * short id so that cache keys stay cheap to hash.
 */
let occurrencesKeyCache = new WeakMap<
  ActiveWorldEventType[],
  { length: number; last: ActiveWorldEventType | undefined; id: number }
>();

const occurrencesKeyIds = new Map<string, number>();

function occurrencesKey(occurrences: ActiveWorldEventType[]): number {
  const last = occurrences[occurrences.length - 1];
  const cached = occurrencesKeyCache.get(occurrences);
  if (cached && cached.length === occurrences.length && cached.last === last) {
    return cached.id;
  }
  const json = JSON.stringify(
    occurrences.map((event) => [
      event.key,
      event.startsMinute,
      event.endsMinute,
      event.attributes,
      event.effects,
    ]),
  );
  let id = occurrencesKeyIds.get(json);
  if (id === undefined) {
    if (occurrencesKeyIds.size > 10000) {
      // Ids must never be reused for a different serialization while a key built on them is live
      occurrencesKeyIds.clear();
      occurrencesKeyCache = new WeakMap();
      storyEffectsCache.clear();
    }
    id = occurrencesKeyIds.size;
    occurrencesKeyIds.set(json, id);
  }
  occurrencesKeyCache.set(occurrences, {
    length: occurrences.length,
    last,
    id,
  });
  return id;
}

function scheduledStoryCacheKey(date: DateType, state: GameType): string {
  const fleetSensitive = !!scenarioRules(
    getScenario(state.scenarioId, state.customScenario),
    state,
  );
  const fleetKey = fleetSensitive
    ? state.facilities
        .map((facility) =>
          [
            facility.id,
            facility.fuel,
            facility.peakW,
            facility.yearsToBuildLeft <= 0,
            facility.paused,
            facility.renewal?.minute ?? facility.minuteOperational,
            facility.minuteCreated,
            facility.startingAssetId,
          ].join(":"),
        )
        .sort()
        .join(";")
    : "";
  return [
    state.scenarioId,
    state.customScenario?.mod?.runtimeDigest ??
      scenarioRulesIdentity(
        scenarioRules(
          getScenario(state.scenarioId, state.customScenario),
          state,
        ),
      ),
    state.difficulty,
    state.seed,
    date.monthsElapsed,
    fleetKey,
    occurrencesKey(state.worldEvents.occurrences),
  ].join("|");
}

export function storyEffectsAt(date: DateType, state: GameType) {
  const activeKey = state.worldEvents.active
    .map((event) => JSON.stringify([event.key, event.effects]))
    .join("|");
  const lastOccurrence = state.worldEvents.occurrences.at(-1);
  // Immer produces a fresh draft identity on every reducer call and forecasts use shallow state
  // copies, so an object-keyed WeakMap missed almost every lookup. These are the stable inputs
  // that can change a month's resolved effects; using them lets live play and both forecast
  // passes share one result without changing the authored story decision.
  // Persisted occurrences can start or end mid-month (a hail repair), so which of them cover
  // this minute is part of the key; the rest of the key only resolves to the month.
  const inWindowKey = state.worldEvents.active
    .filter(
      (event) =>
        date.minute >= event.startsMinute && date.minute < event.endsMinute,
    )
    .map((event) => event.key)
    .join("|");
  const cacheKey = [
    scheduledStoryCacheKey(date, state),
    state.storyEffectsDisabled ? 1 : 0,
    activeKey,
    inWindowKey,
    state.worldEvents.occurrences.length,
    lastOccurrence?.key || "",
  ].join("|");
  const cached = storyEffectsCache.get(cacheKey);
  if (cached) {
    return cached;
  }
  const context = storyContextAt(state, date);
  const persisted = state.worldEvents.active
    .filter(
      (event) =>
        date.minute >= event.startsMinute && date.minute < event.endsMinute,
    )
    .map((event) => ({
      ...event,
      effects: ruleEffectsForOccurrence(event, context),
    }));
  if (state.storyEffectsDisabled || !context.rules) {
    const effects = combineStoryEffects(persisted);
    storyEffectsCache.set(cacheKey, effects);
    return effects;
  }
  const persistedKeys = new Set(persisted.map((event) => event.key));
  const scheduled = resolveStoryAtDate({
    ...context,
  }).active.filter(
    (event) =>
      !persistedKeys.has(event.key) &&
      (event.forecastable !== false || date.minute <= state.date.minute),
  );
  const effects = combineStoryEffects([...persisted, ...scheduled]);
  if (storyEffectsCache.size > 10000) {
    storyEffectsCache.clear();
  }
  storyEffectsCache.set(cacheKey, effects);
  return effects;
}

export function effectiveCarbonFee(date: DateType, state: GameType): number {
  return storyEffectsAt(date, state).carbonFeePerKgCO2e ?? state.feePerKgCO2e;
}

export function getEffectiveFuelPrices(
  date: DateType,
  state: GameType,
  effects = storyEffectsAt(date, state),
): FuelPricesType {
  const prices = getFuelPricesPerMBTU(date, state.seed, state.location);
  const multipliers = effects.fuelPriceMultipliers;
  if (!multipliers) {
    return prices;
  }
  const effective = { ...prices };
  (Object.entries(multipliers) as [FuelNameType, number][]).forEach(
    ([fuel, multiplier]) => {
      const price = effective[fuel];
      if (multiplier !== undefined && price !== undefined) {
        effective[fuel] = price * multiplier;
      }
    },
  );
  return effective;
}
