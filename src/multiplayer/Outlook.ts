import { currencyForLocation } from "../helpers/Currency";
import type { CompanyOutcomeType, GameType } from "../Types";
import { activeScenario, currentTick } from "../helpers/GameSelectors";
import {
  scenarioLossReasons,
  type ScenarioLossReason,
  scenarioOpenMonth,
  scenarioScoreProjection,
} from "../components/base/ScenarioOutlook";
import { projectMission } from "../helpers/MissionProjection";
import { selectProjection } from "../helpers/Projection";
import { MINUTES_PER_MONTH } from "../helpers/DateTime";
import { legacyMonthOffset } from "../helpers/LegacyCampaign";
import { needsObjectiveEnergyMeters } from "../helpers/ScenarioRules";
import type { Seat } from "./Types";

export interface CompanyForecast {
  status: "win" | "loss" | "unknown";
  reasons: ScenarioLossReason[];
  currencyCode?: string;
  projectedScore?: number;
  /** Present when the planning horizon ends before the scenario does. */
  partialThrough?: string;
}

export interface CoopCompanyOutlook extends Seat {
  score: number;
  ending?: CompanyOutcomeType;
  forecast?: CompanyForecast;
}

export interface CoopOutlook {
  companies: CoopCompanyOutlook[];
  updating: boolean;
  canTrade?: boolean;
}

export function forecastCompany(
  game: GameType,
  maxMonths = Infinity,
): CompanyForecast {
  const gameNow = currentTick(game);
  const scenario = activeScenario(game);
  if (!gameNow || !scenario) return { status: "unknown", reasons: [] };
  const termEnd =
    (scenario.durationMonths + legacyMonthOffset(game)) * MINUTES_PER_MONTH;
  const planningEnd = Math.min(
    termEnd,
    game.date.minute + maxMonths * MINUTES_PER_MONTH,
  );
  const forecast = selectProjection(
    game,
    gameNow,
    undefined,
    "planning",
    planningEnd,
  );
  const openMonth = scenarioOpenMonth(
    forecast,
    game.startingYear,
    needsObjectiveEnergyMeters(game),
  );
  const mission = projectMission(
    game,
    openMonth
      ? {
          ...forecast,
          financeProjected: [openMonth, ...forecast.financeProjected.slice(1)],
        }
      : forecast,
  );
  const lastMinute = forecast.forecast.at(-1)?.minute;
  // Keep every projected hour for loss detection. Score extrapolation needs
  // whole months, even when the bounded fallback stops mid-month.
  const completeMonths =
    lastMinute === undefined
      ? 0
      : Math.floor(
          (lastMinute + forecast.projectionStepMinutes) / MINUTES_PER_MONTH,
        ) - Math.floor(game.date.minute / MINUTES_PER_MONTH);
  const scoreForecast = {
    ...forecast,
    financeProjected: forecast.financeProjected.slice(0, completeMonths),
  };
  return {
    status: mission.status,
    reasons: scenarioLossReasons(game, mission).reasons,
    currencyCode: currencyForLocation(game.location, game.startingYear).code,
    projectedScore: scenarioScoreProjection(game, scenario, scoreForecast)
      ?.final,
    partialThrough:
      lastMinute !== undefined &&
      lastMinute + forecast.projectionStepMinutes < termEnd
        ? mission.through
        : undefined,
  };
}
