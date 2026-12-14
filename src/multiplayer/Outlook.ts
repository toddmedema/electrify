import type { CompanyOutcomeType, GameType } from "../Types";
import { activeScenario, currentTick } from "../helpers/GameSelectors";
import {
  scenarioLossSummary,
  scenarioScoreProjection,
} from "../components/base/ScenarioOutlook";
import { projectMission } from "../helpers/MissionProjection";
import { selectProjection } from "../helpers/Projection";
import { MINUTES_PER_MONTH } from "../helpers/DateTime";
import { legacyMonthOffset } from "../helpers/LegacyCampaign";
import type { Seat } from "./Types";

export interface CompanyForecast {
  status: "win" | "loss" | "unknown";
  reasons: string[];
  projectedScore?: number;
}

export interface CoopCompanyOutlook extends Seat {
  score: number;
  ending?: CompanyOutcomeType;
  forecast?: CompanyForecast;
}

export interface CoopOutlook {
  companies: CoopCompanyOutlook[];
  updating: boolean;
}

export function forecastCompany(game: GameType): CompanyForecast {
  const gameNow = currentTick(game);
  const scenario = activeScenario(game);
  if (!gameNow || !scenario) return { status: "unknown", reasons: [] };
  const termEnd =
    (scenario.durationMonths + legacyMonthOffset(game)) * MINUTES_PER_MONTH;
  const forecast = selectProjection(
    game,
    gameNow,
    undefined,
    "planning",
    termEnd,
  );
  const mission = projectMission(game, forecast);
  return {
    status: mission.status,
    reasons: scenarioLossSummary(game, mission).failures.map(
      ({ text }) => text,
    ),
    projectedScore: scenarioScoreProjection(game, scenario, forecast)?.final,
  };
}
