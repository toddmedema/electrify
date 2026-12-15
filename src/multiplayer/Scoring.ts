import type { GameType, MonthlyHistoryType } from "../Types";
import { summarizeHistory } from "../helpers/DateTime";
import { activeScenario } from "../helpers/GameSelectors";
import {
  computeScoreBreakdown,
  startingDollarRevenue,
  totalScore,
} from "../helpers/Scoring";

/** Each company uses the solo scoring rules through its last completed month. */
export function companyScore(
  game: GameType,
  summary: MonthlyHistoryType = summarizeHistory(game.monthlyHistory),
): number {
  const scenario = activeScenario(game);
  if (!scenario || !game.monthlyHistory.length) return 0;
  return totalScore(
    computeScoreBreakdown(
      scenario,
      summary,
      startingDollarRevenue(game.monthlyHistory, game.startingYear, game.seed),
    ),
  );
}

export function combinedScore(companies: readonly { score: number }[]) {
  return companies.reduce((score, company) => score + company.score, 0);
}
