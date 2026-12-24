import {
  TRANSITION_GRANT_KEY,
  transitionPlant,
  TRANSITION_TERMS,
} from "../data/CarbonTransition";
import { scenarioRules } from "../helpers/ScenarioRules";
import { canonicalRuleJson } from "../helpers/RuleIdentity";
import { scenarioRuleChoiceLoadPlan } from "../helpers/ScenarioRuleDecisions";
import type {
  CompiledRuleChoice,
  CompiledRuleOption,
  CompiledScenarioRules,
} from "../data/ScenarioRules";
import {
  pendingScenarioChoice,
  pendingScenarioRuleChoice,
  scenarioChoicesForGame,
  isBulkWinterizationChoice,
  validScenarioResponse,
} from "../helpers/ScenarioChoices";
import cloneDeep from "lodash.clonedeep";
import { getTimeFromTimeline, MINUTES_PER_MONTH } from "../helpers/DateTime";
import { recordMeaningfulDecision } from "../helpers/MeaningfulDecisions";
import { bulkWinterizationQuote } from "../helpers/Hazards";
import { getScenario } from "../data/Scenarios";
import { GameType, TickPresentFutureType } from "../Types";
import { logGameEvent } from "./Notices";
import { reforecastSupply, generateNewTimeline } from "./Forecast";
import { storyEffectsAt, updateWorldEvents } from "./Stories";
import { applyRetrofitFacility } from "./Upgrades";
import { reforecastWeatherAndPrices } from "./Demand";

/** Immediate company transfers are separate from delivered-energy sales and facility income. */
function bookScenarioTransaction(
  now: TickPresentFutureType,
  cost: number,
  grant: number,
): void {
  now.cash += grant - cost;
  now.netWorth += grant - cost;
  now.revenue += grant;
  now.revenueGrants = (now.revenueGrants ?? 0) + grant;
  now.expensesOM += cost;
}

/** Accepts one authored choice for live play and headless simulation. */
export function applyScenarioResponse(
  state: GameType,
  payload: unknown,
): boolean {
  if (!validScenarioResponse(payload)) return false;
  const compiled = pendingScenarioRuleChoice(state);
  if (compiled?.key === payload.decisionId) {
    const rules = scenarioChoicesForGame(state).rules!;
    const option = compiled.options.find(
      (option) => option.id === payload.optionId,
    );
    if (
      !option ||
      !applyCompiledScenarioResponse(state, rules, compiled, option)
    )
      return false;
    resolveAutomaticScenarioChoices(state);
    return true;
  }
  // A pending story choice the clock waits on, or an optional one the player chose to take up
  const decision = pendingScenarioChoice(state);
  if (!decision || decision.id !== payload.decisionId) return false;
  const option = decision.options.find(
    (option) => option.id === payload.optionId,
  );
  const now = getTimeFromTimeline(state.date.minute, state.timeline);
  if (!option || !now) return false;
  const cost = option.cost(state.difficulty);
  if (!Number.isFinite(cost) || cost < 0 || (cost > 0 && now.cash < cost))
    return false;
  const upfrontGrant = option.upfrontGrant?.(state.difficulty) ?? 0;
  if (!Number.isFinite(upfrontGrant) || upfrontGrant < 0) return false;
  bookScenarioTransaction(now, cost, upfrontGrant);
  if (option.loadAdditions)
    state.loadAdditions = cloneDeep(option.loadAdditions);
  state.worldEvents.occurrences.push({
    key: decision.id,
    definitionId: decision.id,
    startsMinute: state.date.minute,
    endsMinute: state.date.minute,
    attributes: {
      choice: option.id,
      cost,
      upfrontGrant,
      scenarioChoice: true,
    },
    effects: {},
    title: decision.title,
    message: option.message,
  });
  logGameEvent(state, "WORLD_EVENT", option.message, {
    title: decision.title,
    importance: "NOTABLE",
    storyPhaseKey: decision.id,
    turningPointPriority: 115,
  });
  if (option.meaningful !== false)
    recordMeaningfulDecision(state, {
      lever: decision.id,
      label: decision.title,
      kind: "policy",
      before: "undecided",
      after: option.id,
    });
  state.timeline = reforecastSupply(state, { simulated: true });
  return true;
}

function applyCompiledScenarioResponse(
  state: GameType,
  rules: CompiledScenarioRules,
  decision: CompiledRuleChoice,
  option: CompiledRuleOption,
): boolean {
  const sharedStoryRules = !!scenarioRules(
    getScenario(state.scenarioId, state.customScenario),
    state,
  );
  const bulk =
    isBulkWinterizationChoice(decision) && option.id === "winterize"
      ? bulkWinterizationQuote(state)
      : undefined;
  const cost = bulk?.cost ?? option.cost;
  const now = getTimeFromTimeline(state.date.minute, state.timeline);
  if (
    !now ||
    state.date.minute !== decision.dueMonth * MINUTES_PER_MONTH ||
    state.worldEvents.occurrences.some((event) => event.key === decision.key) ||
    !Number.isFinite(cost) ||
    cost < 0 ||
    (cost > 0 && now.cash < cost) ||
    !Number.isFinite(option.grant) ||
    option.grant < 0
  )
    return false;
  const loads = scenarioRuleChoiceLoadPlan(state, rules, decision, option);
  if (!loads) return false;
  const before = new Set(
    state.worldEvents.occurrences.map((event) => event.key),
  );
  const beforeEffects = sharedStoryRules
    ? storyEffectsAt(state.date, state)
    : undefined;
  const previousLoadIds = new Set(state.loadAdditions.map((load) => load.id));
  if (decision.key === TRANSITION_GRANT_KEY && option.id === "retire") {
    const plant = transitionPlant(state);
    if (!plant) return false;
    Object.assign(plant, TRANSITION_TERMS);
  }
  // Each asset owns its payment/refund; the choice receipt must not book it again.
  bookScenarioTransaction(now, bulk ? 0 : cost, option.grant);
  for (const item of bulk?.facilities ?? []) {
    applyRetrofitFacility(
      state,
      { facilityId: item.facilityId, upgrade: "coldWeatherPackage" },
      true,
    );
  }
  state.loadAdditions = loads;
  const message = decision.automatic
    ? `Resolved automatically: ${option.label}. ${option.message}`
    : option.message;
  state.worldEvents.occurrences.push({
    key: decision.key,
    definitionId: decision.key,
    startsMinute: state.date.minute,
    endsMinute: state.date.minute,
    attributes: {
      choice: option.id,
      cost: bulk ? 0 : cost,
      ...(bulk
        ? {
            retrofitCost: cost,
            retrofitFacilityIds: bulk.facilities.map((item) => item.facilityId),
          }
        : {}),
      upfrontGrant: option.grant,
      scenarioChoice: true,
      ...(rules.namespace.kind === "mod" || !decision.source
        ? { ruleChoice: true, automatic: !!decision.automatic }
        : {}),
    },
    effects: {},
    title: decision.title,
    message,
  });
  logGameEvent(state, "WORLD_EVENT", message, {
    title: decision.title,
    importance: "NOTABLE",
    storyPhaseKey: decision.key,
    turningPointPriority: 115,
  });
  if (!decision.automatic && option.meaningful !== false)
    recordMeaningfulDecision(state, {
      lever: decision.key,
      label: decision.title,
      kind: "policy",
      before: "undecided",
      after: option.id,
    });
  if (sharedStoryRules && (rules.namespace.kind === "mod" || !decision.source))
    updateWorldEvents(state);
  for (const event of state.worldEvents.occurrences) {
    if (
      before.has(event.key) ||
      event.attributes.ruleEvent !== true ||
      event.startsMinute !== state.date.minute
    )
      continue;
    const grant = Number(event.attributes.upfrontGrant ?? 0),
      cost = Number(event.attributes.cost ?? 0);
    bookScenarioTransaction(now, cost, grant);
  }
  // Keeping the existing terms only adds a receipt. Replaying the opening
  // supply frame would advance the rolling customer bill a second time.
  if (
    rules.namespace.kind === "official" &&
    decision.source &&
    !cost &&
    !option.grant &&
    !option.replaceLoad &&
    !isBulkWinterizationChoice(decision) &&
    option.id === decision.freeOptionId
  )
    return true;
  const effects = sharedStoryRules
    ? storyEffectsAt(state.date, state)
    : undefined;
  const connectsNow = state.loadAdditions.some(
    (load) =>
      !previousLoadIds.has(load.id) &&
      (load.startsYear - state.startingYear) * 12 +
        (load.startsMonth ?? 1) -
        1 <=
        state.date.monthsElapsed,
  );
  // A future connection or protection commitment must not project customer growth a second
  // time into this already forecast frame. Rebuild demand only when this opening changes it.
  if (
    connectsNow ||
    effects?.demandMultiplier !== beforeEffects?.demandMultiplier ||
    effects?.temperatureOffsetC !== beforeEffects?.temperatureOffsetC
  ) {
    state.timeline = generateNewTimeline(
      state,
      now.cash,
      now.customers,
      state.timeline.length,
    );
  } else {
    if (
      effects?.hydroRunoffMultiplier !== beforeEffects?.hydroRunoffMultiplier ||
      canonicalRuleJson(effects?.fuelPriceMultipliers ?? {}) !==
        canonicalRuleJson(beforeEffects?.fuelPriceMultipliers ?? {})
    )
      state.timeline = reforecastWeatherAndPrices(state);
    // Native and imported catalog commitments already booked their transfers.
    // Unless delivery changed, start both forecast passes on the next tick so
    // the rolling bill cannot age while paused. Retrofits change the fleet directly.
    state.timeline = reforecastSupply(state, {
      simulated: true,
      preserveCurrentFrame:
        !!decision.source &&
        !isBulkWinterizationChoice(decision) &&
        canonicalRuleJson(effects) === canonicalRuleJson(beforeEffects),
    });
  }
  return true;
}

/** Automatic arc branches use the same atomic transition, without a player decision. */
export function resolveAutomaticScenarioChoices(state: GameType): void {
  let choice = pendingScenarioRuleChoice(state, true);
  while (choice) {
    const rules = scenarioChoicesForGame(state).rules!;
    const freeOptionId = choice.freeOptionId;
    const option = choice.options.find((option) => option.id === freeOptionId);
    if (!option || !applyCompiledScenarioResponse(state, rules, choice, option))
      return;
    choice = pendingScenarioRuleChoice(state, true);
  }
}
