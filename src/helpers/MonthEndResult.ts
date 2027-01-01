import cloneDeep from "lodash.clonedeep";
import { CUSTOM_SCENARIO_ID, getScenario, SCENARIOS } from "../data/Scenarios";
import {
  isLegacyCampaignScenario,
  LEGACY_CAMPAIGN_ID,
} from "../data/LegacyCampaign";
import type { GameType, VictoryType } from "../Types";
import { currencyForLocation } from "./Currency";
import { summarizeHistory } from "./DateTime";
import { buildVictoryDebrief } from "./Debrief";
import { formatSummaryMoney, formatSummaryRetailRate } from "./SummaryFormat";
import { isCompletedLegacyCampaign } from "./LegacyCampaign";
import {
  gameObjectiveResults,
  type MonthEndVerdict,
  type RunFailureType,
} from "./ObjectiveRules";
import { scoreVersionFromStart } from "./ScoreSeason";
import {
  computeScoreBreakdown,
  legacyCampaignScore,
  startingDollarRevenue,
  totalScore,
} from "./Scoring";

export function failureMessage(failure: RunFailureType): string {
  return failure.outcome === "bankrupt"
    ? "You've run out of money."
    : failure.reason || "The utility board ended your term.";
}

/** A completed generation hands off its company; only the final generation earns a score. */
export function scoredMonthEnd(
  state: GameType,
  verdict: MonthEndVerdict,
): VictoryType | undefined {
  const { outcome } = verdict;
  if (
    outcome === "inProgress" ||
    state.multiplayer ||
    state.campaign?.pendingHandover
  )
    return;
  const scenario =
    getScenario(state.scenarioId, state.customScenario) || SCENARIOS[0];
  if (scenario.tutorialSteps) return;
  const history = state.monthlyHistory;
  const summary = summarizeHistory(history);
  const revenue = startingDollarRevenue(
    history,
    state.startingYear,
    state.seed,
  );
  const currency = currencyForLocation(state.location, state.startingYear);
  const score = state.campaign
    ? legacyCampaignScore(history)
    : computeScoreBreakdown(scenario, summary, revenue);
  const finalScore = totalScore(score);
  const completedCampaign = isCompletedLegacyCampaign(state);
  const scoredScenarioId = completedCampaign ? LEGACY_CAMPAIGN_ID : scenario.id;
  const scenarioName = completedCampaign ? "Legacy campaign" : scenario.name;

  const debrief = buildVictoryDebrief(
    scenario,
    summary,
    state.facilities,
    state.eventLog,
    state.monthlyHistory,
    state.dollarsPerkWh,
    state.worldEvents.occurrences,
    gameObjectiveResults(state),
  );
  if (state.campaign) {
    const opening = state.campaign.completedTerms[0]?.debrief;
    debrief.startingCash = opening?.startingCash ?? state.campaign.openingCash;
    debrief.startingFleet = cloneDeep(
      opening?.startingFleet ?? state.campaign.openingFleet,
    );
  }
  // History counts playable months and spans the whole career in a campaign.
  const tenureMonths = history.length;
  const lifetimeRate =
    summary.supplyWh > 0 ? revenue / (summary.supplyWh / 1000) : undefined;
  debrief.scenarioMetrics = [
    {
      concept: "money",
      ...(scenario.ownership === "Investor"
        ? { dollars: summary.netWorth }
        : lifetimeRate === undefined
          ? {}
          : { dollars: lifetimeRate, rateYear: state.startingYear }),
      label:
        scenario.ownership === "Investor"
          ? "final net worth"
          : `lifetime rate · ${state.startingYear} ${currency.code === "USD" ? "dollars" : currency.code}`,
      value:
        scenario.ownership === "Investor"
          ? formatSummaryMoney(summary.netWorth, currency)
          : lifetimeRate !== undefined
            ? `${formatSummaryRetailRate(lifetimeRate, currency)}/kWh`
            : "No electricity supplied",
    },
    ...(outcome === "completed"
      ? []
      : [
          {
            concept: "time" as const,
            label: "tenure",
            value:
              tenureMonths >= 12
                ? `${Math.floor(tenureMonths / 12)} ${tenureMonths < 24 ? "year" : "years"}`
                : `${tenureMonths} ${tenureMonths === 1 ? "month" : "months"}`,
          },
        ]),
    ...(debrief.scenarioMetrics ?? []),
  ];

  return {
    runIdentity: state.runIdentity,
    challenge: state.challenge,
    scenarioId: scoredScenarioId,
    scenarioName,
    difficulty: state.difficulty,
    score: finalScore,
    scoreVersion: scoreVersionFromStart(
      scoredScenarioId,
      state.scoreVersionAtStart,
    ),
    breakdown: score,
    endTitle:
      verdict.outcome !== "completed"
        ? verdict.title
        : completedCampaign
          ? "Campaign complete!"
          : scenario.endTitle,
    endMessage:
      verdict.outcome !== "completed"
        ? failureMessage(verdict)
        : completedCampaign
          ? "Your utility has completed nine CEO generations, from 1882 through 2061."
          : scenario.endMessage,
    ranked:
      outcome === "completed" &&
      (completedCampaign ||
        (scenario.id !== CUSTOM_SCENARIO_ID &&
          !isLegacyCampaignScenario(scenario.id))),
    modded: !!state.customScenario?.mod,
    outcome,
    debrief,
  };
}
