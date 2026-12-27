import {
  LEGACY_GENERATION_MONTHS,
  LEGACY_GENERATIONS,
} from "../data/LegacyCampaign";
import { legacyCompletedMonths } from "../helpers/LegacyCampaign";
import { needsObjectiveEnergyMeters } from "../helpers/ScenarioRules";
import { desktopSimulationHooks } from "../achievements/SimulationHooks";
import {
  generatorsAboveDemandFloor,
  mothballAdvice,
} from "../helpers/Mothball";
import {
  monthEndVerdict,
  MonthEndVerdict,
  recordGameObjectiveMonth,
  gameObjectiveResults,
} from "../helpers/ObjectiveRules";
import { POLICIES } from "../data/Policies";
import { policyChoiceLabel } from "../helpers/PolicyWindow";
import cloneDeep from "lodash.clonedeep";
import {
  getDateFromMinute,
  summarizeHistory,
  summarizeTimeline,
} from "../helpers/DateTime";
import { getTotalDebt } from "../helpers/Financials";
import { getRateInflationIndex } from "../data/Economy";
import { buildVictoryDebrief } from "../helpers/Debrief";
import { TICK_MINUTES } from "../Constants";
import { getScenario, getTutorialStep, SCENARIOS } from "../data/Scenarios";
import { type LiveTickReceipt } from "../LiveTick";
import { GameType, ScenarioType, TickPresentFutureType } from "../Types";
import { type CompletedMonthObserver, type TickOptions } from "./WorkingState";
import { refreshInterestRate } from "./Finance";
import { updateWorldEvents, openingRuleTransactions } from "./Stories";
import {
  recordExpansionMilestones,
  logGameEvent,
  announceConstructionCompletion,
} from "./Notices";
import { updateWeatherHazards, updateTerritoryWeather } from "./Hazards";
import { advanceGamePolicies } from "./Demand";
import { followsInflation } from "./Rates";
import { generateNewTimeline, preRollOpeningSupply } from "./Forecast";
import { resolveAutomaticScenarioChoices } from "./Decisions";
import { logFuelPriceMoves, logFuelCrossovers } from "./FuelCosts";

/** Observe the settled timeline before replacing it. Evaluate the verdict after
 * opening events and construction, using the previous month's closing balances. */
export function closeMonth(
  state: GameType,
  now: TickPresentFutureType,
  onCompletedMonth?: CompletedMonthObserver,
  { live, verdictScenario }: TickOptions = {},
): MonthEndVerdict {
  const history = state.monthlyHistory;
  const { cash, customers } = now;
  state.customerRate = now.customerRate;

  // Observe the same settled frames as history, before rollover.
  onCompletedMonth?.(state.timeline);
  history.unshift(
    summarizeTimeline(
      state.timeline,
      state.startingYear,
      undefined,
      needsObjectiveEnergyMeters(state),
    ),
  );
  recordGameObjectiveMonth(state, history[0]);
  // Reprice the company's credit off the year that just closed, before the forecast is built
  // against it. Operating results reprice monthly; new borrowing reprices immediately.
  refreshInterestRate(state, cash, now.netWorth);

  openNextMonth(state, cash, customers, live);
  const scenario =
    getScenario(state.scenarioId, state.customScenario) || SCENARIOS[0];
  const verdict = monthEndVerdict(
    state,
    scenario,
    now,
    verdictScenario?.id === state.scenarioId ? verdictScenario : undefined,
  );
  if (state.multiplayer) {
    if (!state.multiplayer.ending && verdict.outcome !== "inProgress") {
      const month = state.date.monthsElapsed;
      state.multiplayer.ending =
        verdict.outcome === "completed"
          ? {
              month,
              outcome: "completed",
              title: scenario.endTitle || "Mission complete!",
            }
          : {
              month,
              outcome: verdict.outcome,
              title: verdict.title,
              ...(verdict.reason !== undefined && {
                reason: verdict.reason,
              }),
            };
    }
    return verdict;
  }

  desktopSimulationHooks()?.month(
    state,
    verdict.outcome === "inProgress" &&
      verdict.month < (scenario.durationMonths || 12 * 20),
  );

  if (verdict.outcome === "completed")
    recordCompletedTerm(state, scenario, cash, customers);
  if (
    verdict.outcome !== "inProgress" &&
    !scenario.tutorialSteps &&
    !state.campaign?.pendingHandover
  ) {
    desktopSimulationHooks()?.finish(state, verdict.outcome);
  }
  if (
    verdict.outcome === "inProgress" &&
    verdict.atTerm &&
    !getTutorialStep(state)?.capstone
  ) {
    // The walkthrough must reach its own capstone before it can graduate.
    state.speed = "PAUSED";
  }

  return verdict;
}

function openNextMonth(
  state: GameType,
  cash: number,
  customers: number,
  live?: LiveTickReceipt,
) {
  const storyPriceFuels = updateWorldEvents(state);
  recordExpansionMilestones(state);
  // Resolve recurring regional hazards after the authored story effects.
  updateWeatherHazards(state).forEach((fuel) => storyPriceFuels.add(fuel));
  updateTerritoryWeather(state);
  const activatedPrograms = advanceGamePolicies(
    state,
    state.date.monthsElapsed,
  );
  activatedPrograms.forEach((id) =>
    logGameEvent(
      state,
      "WORLD_EVENT",
      `${POLICIES[id].name}: ${policyChoiceLabel(id, state.policies!.programs[id])} starts this month.`,
    ),
  );
  if (followsInflation(state)) {
    // The retail index steps once a year, in January; carry the rate across that step.
    const previousDate = getDateFromMinute(
      state.date.minute - TICK_MINUTES,
      state.startingYear,
    );
    const previousIndex = getRateInflationIndex(
      previousDate,
      state.startingYear,
      state.seed,
    );
    const index = getRateInflationIndex(
      state.date,
      state.startingYear,
      state.seed,
    );
    if (index !== previousIndex) {
      state.dollarsPerkWh = (state.dollarsPerkWh * index) / previousIndex;
    }
  }
  state.timeline = generateNewTimeline(
    state,
    cash + openingRuleTransactions(state),
    customers,
  );
  resolveAutomaticScenarioChoices(state);
  logFuelPriceMoves(state, storyPriceFuels);
  logFuelCrossovers(state);
  // Advised once per plant: a paused-and-resumed plant is the player's informed choice
  generatorsAboveDemandFloor(
    state.facilities,
    state.monthlyHistory[0],
    state.date.minute,
  ).forEach((generator) =>
    logGameEvent(state, "WORLD_EVENT", mothballAdvice(generator), {
      title: "Plant running above demand",
      concept: "fuel",
      importance: "NOTABLE",
      actionTarget: { card: "FACILITIES", view: "FLEET" },
      reportedKey: `above-demand-floor:${generator.id}`,
    }),
  );

  // Pre-roll compensates for temperature and demand jumps at the start of the month.
  // It moves the real construction clock but leaves announcements to this live tick.
  const pendingFacilities = state.multiplayer
    ? undefined
    : state.facilities.filter(({ yearsToBuildLeft }) => yearsToBuildLeft > 0);
  preRollOpeningSupply(state);
  pendingFacilities?.forEach((facility) => {
    if (facility.yearsToBuildLeft === 0)
      announceConstructionCompletion(state, facility, live);
  });
}

function recordCompletedTerm(
  state: GameType,
  scenario: ScenarioType,
  cash: number,
  customers: number,
) {
  if (
    state.campaign &&
    legacyCompletedMonths(state) === LEGACY_GENERATION_MONTHS &&
    state.campaign.completedTerms.length === state.campaign.generationIndex
  ) {
    const campaign = state.campaign;
    const termHistory = state.monthlyHistory.filter(
      (month) =>
        (month.year - state.startingYear) * 12 + month.month - 1 >=
        campaign.termStartMonth,
    );
    const summary = summarizeHistory(termHistory);
    const objectiveResults = cloneDeep(gameObjectiveResults(state));
    const debrief = buildVictoryDebrief(
      scenario,
      summary,
      state.facilities,
      state.eventLog,
      termHistory,
      state.dollarsPerkWh,
      state.worldEvents.occurrences,
      objectiveResults,
    );
    debrief.startingCash = campaign.openingCash;
    debrief.startingFleet = cloneDeep(campaign.openingFleet);
    debrief.finalCash = cash;
    debrief.finalCustomers = customers;
    campaign.completedTerms.push({
      generationIndex: campaign.generationIndex,
      scenarioId: state.scenarioId,
      openingCustomers: campaign.openingCustomers,
      referenceRate: campaign.referenceRate,
      peakMW: campaign.peakMW,
      northCapacityMW: campaign.northCapacityMW,
      debtAllowance: campaign.debtAllowance,
      goalRateIndex: campaign.goalRateIndex,
      goalCostIndex: campaign.goalCostIndex,
      emissionsBudgetTonnes: campaign.emissionsBudgetTonnes,
      inheritedDemandMultiplier: campaign.inheritedDemandMultiplier,
      closingCash: cash,
      closingCustomers: customers,
      closingDebt: getTotalDebt([
        ...state.facilities,
        ...(state.transmission?.lines ?? []),
      ]),
      objectiveProgress: cloneDeep(state.objectiveProgress!),
      objectiveResults,
      debrief,
    });
    state.speed = "PAUSED";
    if (campaign.generationIndex < LEGACY_GENERATIONS.length - 1) {
      campaign.pendingHandover = true;
    }
  }
}
