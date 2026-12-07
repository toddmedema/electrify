import { isLegacyCampaignScenario } from "./data/LegacyCampaign";
import { getNextTutorial, getScenario } from "./data/Scenarios";
import { tutorialCompleteDialog } from "./reducers/Game";
import {
  dialogOpen,
  quit,
  tutorialCampaignRestart,
  victoryOpen,
} from "./reducers/GameActions";
import type { MiddlewareAPI } from "@reduxjs/toolkit";
import { getGameEffects, type RunEffectDispatch } from "./StoreRegistry";
import { scoredMonthEnd, failureMessage } from "./helpers/MonthEndResult";
import type { MonthEndVerdict } from "./helpers/ObjectiveRules";
import { summarizeHistory } from "./helpers/DateTime";
import {
  competitiveBest,
  computeScoreBreakdown,
  startingDollarRevenue,
  totalScore,
} from "./helpers/Scoring";
import type { AppStateType, GameType, VictoryType } from "./Types";

type RunEndStore = MiddlewareAPI<RunEffectDispatch, AppStateType>;

/** Publish the committed solo result while the previous personal best is still available. */
function presentRunVictory(store: RunEndStore, victory: VictoryType): void {
  const { scenarioId, difficulty, score, outcome, breakdown } = victory;
  const effects = getGameEffects();
  const previousBest = competitiveBest(
    store.getState().user.bests,
    scenarioId,
  )?.score;
  if (victory.ranked && !isLegacyCampaignScenario(scenarioId))
    effects.recordScenarioPlayed(scenarioId);
  effects.logEvent("scenario_end", {
    id: scenarioId,
    difficulty,
    score,
    type:
      outcome === "completed"
        ? "win"
        : outcome === "fired"
          ? "blackouts"
          : "bankrupt",
  });
  if (victory.challenge)
    effects.logEvent("challenge_complete", { scenarioId, outcome });
  store.dispatch(victoryOpen({ ...victory, previousBest }));
  if (victory.ranked && outcome === "completed")
    effects.submitHighscore(
      {
        outcome,
        score,
        scoreBreakdown: breakdown,
        scenarioId,
        difficulty,
      },
      store.dispatch,
    );
}

export function presentMonthEnd(
  store: RunEndStore,
  game: GameType,
  verdict: MonthEndVerdict,
  save?: (game: GameType, victory: VictoryType) => void,
): void {
  if (verdict.outcome === "inProgress") return;
  const victory = scoredMonthEnd(game, verdict);
  if (victory) {
    save?.(game, victory);
    presentRunVictory(store, victory);
    return;
  }
  const { scenarioId, difficulty, tutorialCampaign } = game;
  const scenario = getScenario(scenarioId, game.customScenario);
  if (!scenario?.tutorialSteps) return;
  const effects = getGameEffects();
  if (verdict.outcome === "completed") {
    const score = computeScoreBreakdown(
      scenario,
      summarizeHistory(game.monthlyHistory),
      startingDollarRevenue(game.monthlyHistory, game.startingYear, game.seed),
    );
    effects.logEvent("scenario_end", {
      id: scenarioId,
      difficulty,
      type: "win",
      score: totalScore(score),
    });
    store.dispatch(
      tutorialCompleteDialog({
        title: scenario.endTitle || "Mission complete!",
        message: scenario.endMessage,
        nextTutorial: getNextTutorial(scenarioId),
      }),
    );
  } else {
    effects.logEvent("scenario_end", {
      id: scenarioId,
      difficulty,
      type: verdict.outcome === "fired" ? "blackouts" : "bankrupt",
    });
    store.dispatch(
      dialogOpen({
        title: verdict.title,
        message: failureMessage(verdict),
        open: true,
        notCancellable: true,
        actionLabel: "Try again",
        action: () =>
          store.dispatch(
            tutorialCampaign
              ? tutorialCampaignRestart()
              : quit({ toScenarioList: true }),
          ),
      }),
    );
  }
}
