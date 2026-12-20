import { saveRunOutcome } from "./SaveSession";
import {
  continueTutorialCampaign,
  leaveTutorialCampaign,
} from "./TutorialCampaign";
import { chapterCompletion } from "./components/tutorials/ChapterPrompts";
import { tutorialCompleteDialog } from "./components/tutorials/CompleteDialog";
import { isLegacyCampaignScenario } from "./data/LegacyCampaign";
import { getNextTutorial, getScenario } from "./data/Scenarios";
import {
  dialogOpen,
  quit,
  tutorialCampaignRestart,
  victoryOpen,
} from "./reducers/GameActions";
import type { MiddlewareAPI } from "@reduxjs/toolkit";
import type { ThunkDispatch, UnknownAction } from "@reduxjs/toolkit";
import { logEvent } from "./Globals";
import { recordScenarioPlayed } from "./LocalStorage";
import { submitHighscore, type HighscoreSubmissionType } from "./reducers/User";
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

export type RunEffectDispatch = ThunkDispatch<
  AppStateType,
  unknown,
  UnknownAction
>;

export const runEffects = {
  logEvent,
  recordScenarioPlayed,
  submitHighscore(
    submission: HighscoreSubmissionType,
    dispatch: RunEffectDispatch,
  ) {
    void dispatch(submitHighscore(submission));
  },
};

type RunEndStore = MiddlewareAPI<RunEffectDispatch, AppStateType>;

/** Publish the committed solo result while the previous personal best is still available. */
function presentRunVictory(store: RunEndStore, victory: VictoryType): void {
  const { scenarioId, difficulty, score, outcome, breakdown } = victory;
  const previousBest = competitiveBest(
    store.getState().user.bests,
    scenarioId,
  )?.score;
  if (victory.ranked && !isLegacyCampaignScenario(scenarioId))
    runEffects.recordScenarioPlayed(scenarioId);
  runEffects.logEvent("scenario_end", {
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
    runEffects.logEvent("challenge_complete", { scenarioId, outcome });
  store.dispatch(victoryOpen({ ...victory, previousBest }));
  if (victory.ranked && outcome === "completed")
    runEffects.submitHighscore(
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
): void {
  if (verdict.outcome === "inProgress") return;
  const victory = scoredMonthEnd(game, verdict);
  if (victory) {
    saveRunOutcome(game, victory);
    presentRunVictory(store, victory);
    return;
  }
  const { scenarioId, difficulty, tutorialCampaign } = game;
  const scenario = getScenario(scenarioId, game.customScenario);
  if (!scenario?.tutorialSteps) return;
  if (verdict.outcome === "completed") {
    const score = computeScoreBreakdown(
      scenario,
      summarizeHistory(game.monthlyHistory),
      startingDollarRevenue(game.monthlyHistory, game.startingYear, game.seed),
    );
    runEffects.logEvent("scenario_end", {
      id: scenarioId,
      difficulty,
      type: "win",
      score: totalScore(score),
    });
    const nextTutorial = getNextTutorial(scenarioId);
    store.dispatch(
      tutorialCompleteDialog(store.dispatch, {
        title: scenario.endTitle || "Mission complete!",
        message: chapterCompletion[scenarioId] ?? scenario.endMessage,
        nextTutorial,
        campaign: tutorialCampaign
          ? {
              exit: () => leaveTutorialCampaign(store.dispatch),
              next: nextTutorial
                ? () =>
                    void continueTutorialCampaign(
                      store.dispatch,
                      nextTutorial.id,
                    )
                : undefined,
            }
          : undefined,
      }),
    );
  } else {
    runEffects.logEvent("scenario_end", {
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
