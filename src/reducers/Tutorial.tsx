import { chapterCompletion } from "../components/tutorials/ChapterPrompts";
import { tutorialCompleteDialog } from "../components/tutorials/CompleteDialog";
import {
  tutorialMessage,
  tutorialPresentation,
} from "../components/tutorials/Presentation";
import type { Dispatch, Middleware } from "@reduxjs/toolkit";
import { createAction, createSelector } from "@reduxjs/toolkit";
import { logEvent } from "../Globals";
import { recordScenarioPlayed } from "../LocalStorage";
import { achievementJournal } from "../achievements/Journal";
import { getNextTutorial, getScenario, TUTORIALS } from "../data/Scenarios";
import type { AppDispatch } from "../Store";
import {
  AppStateType,
  GameType,
  TutorialActionType,
  TutorialStepChangeType,
  TutorialStepType,
  TutorialUiIdType,
  isGatedStep,
} from "../Types";
import { navigate } from "./Card";
import { tutorialCampaignRestart } from "./GameActions";
import { delta, quit, setSpeed, start } from "./Game";
import { delta as uiDelta, dialogOpen, setMapFocus } from "./UI";
import {
  continueTutorialCampaign,
  isActiveTutorialCampaign,
  leaveTutorialCampaign,
  resetTutorialCampaignExercise,
  restartTutorialChapter,
  TUTORIAL_PRACTICE_STEP,
} from "../TutorialCampaign";

const completeTutorial = createAction("game/completeTutorial");
const NOTHING_HIDDEN: TutorialUiIdType[] = [];

/** Authored order, rather than play history, also supports jumping directly into a lesson. */
export const tutorialActionsForGame = createSelector(
  [
    (game: GameType) => getScenario(game.scenarioId, game.customScenario),
    (game: GameType) => game.tutorialStep,
  ],
  (scenario, stepIndex): TutorialActionType[] | undefined => {
    if (!scenario?.tutorialSteps || stepIndex === TUTORIAL_PRACTICE_STEP)
      return undefined;
    const previous = TUTORIALS.slice(
      0,
      Math.max(
        0,
        TUTORIALS.findIndex((item) => item.id === scenario.id),
      ),
    );
    const steps = [
      ...previous.flatMap((item) => item.tutorialSteps || []),
      ...scenario.tutorialSteps.slice(0, stepIndex + 1),
    ];
    return Array.from(
      new Set(steps.flatMap((step) => step.revealActions || [])),
    );
  },
);

export const selectTutorialActions = (state: AppStateType) =>
  tutorialActionsForGame(state.game);

/** The step displayed in the tutorial HUD, including when reviewing an earlier step. */
export function selectPresentedTutorialStep(state: AppStateType) {
  const { game, ui } = state;
  const stepIndex = ui.tutorialReview?.step ?? game.tutorialStep;
  return getScenario(game.scenarioId, game.customScenario)?.tutorialSteps?.[
    stepIndex
  ];
}

/** The game chrome the current tutorial step keeps out of the way; empty outside a walkthrough. */
export function selectTutorialHiddenUi(
  state: AppStateType,
): TutorialUiIdType[] {
  return state.game.inGame
    ? (tutorialPresentation(selectPresentedTutorialStep(state))?.hideUi ??
        NOTHING_HIDDEN)
    : NOTHING_HIDDEN;
}

export const reviewTutorialStep =
  (step: number) =>
  (dispatch: Dispatch, getState: () => AppStateType): void => {
    const { game, card, ui } = getState();
    const liveStep = game.tutorialStep;
    const steps = getScenario(
      game.scenarioId,
      game.customScenario,
    )?.tutorialSteps;
    if (
      !steps ||
      liveStep < 0 ||
      liveStep > steps.length ||
      step < 0 ||
      step > liveStep
    )
      return;

    const review = ui.tutorialReview;
    const returnCard = review?.returnCard ?? card.name;
    const returnSpeed = review?.returnSpeed ?? game.speed;
    const resuming = step === liveStep;
    if (!resuming) {
      dispatch(uiDelta({ tutorialReview: { step, returnCard, returnSpeed } }));
    }
    const reviewDestination = steps[step]?.resultReview;
    const destination = resuming
      ? reviewDestination?.name === returnCard
        ? reviewDestination
        : returnCard
      : (reviewDestination ?? steps[step].card ?? "FACILITIES");
    const target =
      typeof destination === "string" ? { name: destination } : destination;
    if (target.name !== card.name || target.storyTarget) {
      dispatch(
        navigate({
          ...target,
          replaceCurrentCard: true,
        }),
      );
    }
    const assetId = steps[step]?.reviewFacilityAssetId;
    if (assetId) {
      const facility = game.facilities.find(
        ({ startingAssetId }) => startingAssetId === assetId,
      );
      if (facility) dispatch(setMapFocus({ inspectFacilityId: facility.id }));
    }
    // Restore the live panel before gates can see any navigation from review mode.
    if (resuming && review) {
      dispatch(uiDelta({ tutorialReview: undefined }));
      const state = getState();
      if (
        returnSpeed !== "PAUSED" &&
        state.game.inGame &&
        state.game.tutorialStep === liveStep &&
        !state.ui.dialog.open
      ) {
        dispatch(setSpeed(returnSpeed));
      }
    }
  };

/**
 * Restores a capstone's authored state while keeping the player on the capstone objective.
 *
 * Tutorial scenarios are not autosaved. Reusing their normal start path is consequently both
 * faster and safer than maintaining a second partial snapshot format: cash, clock, fleet, event
 * log and all derived forecasts are rebuilt together, and a scenario seed makes the rebuild
 * deterministic. LoadingContainer preserves the requested step instead of reopening step zero.
 * Capstones that build directly on guided progress do not use this path on entry.
 */
export function restartTutorialAtStep(
  dispatch: AppDispatch,
  scenarioId: number,
  tutorialStep: number,
): void {
  if (resetTutorialCampaignExercise(dispatch, scenarioId, tutorialStep)) return;
  dispatch(quit());
  dispatch(start(scenarioId));
  dispatch(delta({ tutorialStep }));
}

// Moves a live walkthrough between two steps, whether a HUD button or a satisfied gate
// asked for it - both paths need the same side effects, in the same order
export function changeTutorialStep(
  dispatch: AppDispatch,
  {
    fromStep,
    toStep,
    tutorialSteps,
    scenarioId,
    currentCard,
    practice,
  }: TutorialStepChangeType,
): void {
  const steps = tutorialSteps || [];

  // Only leaving a step forwards runs its one-way side effects - Back has no way to undo
  // them, and repeating the previous step's would fire an effect nobody triggered
  const leaving = toStep > fromStep ? steps[fromStep] : undefined;
  if (leaving && leaving.onNext) {
    dispatch(leaving.onNext());
  }

  const entering = steps[toStep];
  // Steps declare the card their target lives on, and every step change navigates there
  // regardless of direction. Otherwise Back leaves the player on whatever card the
  // forward step navigated to, where the objective's target treatment cannot find its control
  const destination = entering?.card;
  if (destination) {
    const name =
      typeof destination === "string" ? destination : destination.name;
    if (name !== currentCard || entering?.resultReview) {
      dispatch(navigate(entering?.resultReview ?? destination));
    }
  }

  if (
    toStep > fromStep &&
    entering?.capstone &&
    !entering.capstone.preserveProgress
  ) {
    restartTutorialAtStep(dispatch, scenarioId, toStep);
    return;
  }

  // Hold a completed demonstration or capstone so the player can read its result.
  if (
    leaving?.capstone ||
    leaving?.pauseOnAdvance ||
    leaving?.pauseAtMinute !== undefined
  ) {
    dispatch(setSpeed("PAUSED"));
  }

  dispatch(delta({ tutorialStep: toStep }));

  if (toStep < steps.length) {
    return;
  }

  // Finishing the walkthrough is what counts as doing the tutorial - the rest of the
  // scenario is optional practice, and requiring it meant a checkmark cost up to four
  // minutes of watching the sim run
  const played = achievementJournal.getSnapshot().progress.tutorials;
  const allTutorialsCompleted =
    !played.includes(scenarioId) &&
    TUTORIALS.every(({ id }) => id === scenarioId || played.includes(id));
  recordScenarioPlayed(scenarioId);
  const ending = chapterCompletion[scenarioId];
  dispatch(completeTutorial());
  if (practice && leaving?.resultReview) return;
  const campaign = isActiveTutorialCampaign();
  const nextTutorial = getNextTutorial(scenarioId);
  const completion = tutorialCompleteDialog(dispatch, {
    title: campaign
      ? nextTutorial
        ? "Chapter complete!"
        : "Tutorial campaign complete!"
      : ending
        ? "Mission complete!"
        : "Tutorial complete!",
    message:
      (leaving?.capstone && tutorialMessage(leaving.capstone.successMessage)) ||
      ending ||
      "Walkthrough complete.",
    nextTutorial,
    campaign: campaign
      ? {
          exit: () => leaveTutorialCampaign(dispatch),
          next: nextTutorial
            ? () => continueTutorialCampaign(dispatch, nextTutorial.id)
            : undefined,
        }
      : undefined,
  });
  dispatch(dialogOpen({ ...completion.payload, allTutorialsCompleted }));
}

function matchesActionGate(
  step: TutorialStepType,
  action: unknown,
  state: AppStateType,
): boolean {
  const gate = step.advanceOnAction;
  if (typeof gate === "function") return gate(action, state);
  return (
    gate !== undefined &&
    typeof action === "object" &&
    action !== null &&
    "type" in action &&
    typeof action.type === "string" &&
    ([] as string[]).concat(gate).includes(action.type)
  );
}

// True while a gate-driven advance is mid-flight. changeTutorialStep's own dispatches
// (onNext, navigate, delta, dialog) re-enter this middleware before tutorialStep has
// moved off the satisfied step, which would re-advance the same step without end - the
// loop below does the chaining deliberately instead.
let advancing = false;

// The "play, don't tell" engine: after every dispatch, a gated step advances the moment
// its deed is done. A middleware rather than the tick loop because deeds happen while
// paused too (buying, re-ordering), and rather than store.subscribe because subscribers
// never see action types, which advanceOnAction needs.
export const tutorialGateMiddleware: Middleware =
  (api) => (next) => (action) => {
    if (tutorialCampaignRestart.match(action)) {
      restartTutorialChapter(api.dispatch as AppDispatch);
      return action;
    }
    if (
      setSpeed.match(action) &&
      action.payload !== "PAUSED" &&
      (api.getState() as AppStateType).ui.tutorialReview
    ) {
      return action;
    }
    const result = next(action);
    // Capstones finish in the walkthrough, even when the month verdict stays in progress.
    if (completeTutorial.match(action)) {
      const { scenarioId, difficulty } = (api.getState() as AppStateType).game;
      logEvent("scenario_end", { id: scenarioId, difficulty, type: "win" });
    }
    if (advancing) {
      return result;
    }
    advancing = true;
    try {
      // The dispatched action can only satisfy the step it landed on; steps reached by
      // chaining advance solely on state predicates that are already true - a player who
      // did a deed early skips its step the moment they arrive on it
      let freshAction = true;
      for (;;) {
        const state = api.getState() as AppStateType;
        if (state.ui.tutorialReview) {
          // Navigation and other pause owners can restore the clock without setSpeed.
          if (state.game.speed !== "PAUSED") api.dispatch(setSpeed("PAUSED"));
          break;
        }
        const stepIndex = state.game.tutorialStep;
        if (stepIndex < 0) {
          break;
        }
        const scenario = getScenario(
          state.game.scenarioId,
          state.game.customScenario,
        );
        const steps = scenario && scenario.tutorialSteps;
        const step = steps && steps[stepIndex];
        // Fleet can cancel the peaker before construction advances. Also
        // repair checkpoints saved between cancellation and the rewind.
        if (steps && step?.id === "generators.watchConstruction") {
          const order = steps.findIndex(
            (item) => item.id === "generators.orderPeaker",
          );
          const purchased = steps[order]?.advanceOn;
          if (purchased && !purchased(state)) {
            api.dispatch(setSpeed("PAUSED"));
            api.dispatch(delta({ tutorialStep: order }));
            break;
          }
        }
        if (!step || (!isGatedStep(step) && !step.continueOn)) {
          break;
        }
        let byAction = false;
        let byState = false;
        let capstoneFailed = false;
        try {
          byAction = freshAction && matchesActionGate(step, action, state);
          byState = !!(
            (step.advanceOn && step.advanceOn(state)) ||
            (step.continueOn && step.continueOn(state)) ||
            (step.capstone && step.capstone.success(state))
          );
          capstoneFailed = !!(
            step.capstone?.failure && step.capstone.failure(state)
          );
        } catch {
          // A broken gate must not kill the dispatch it rides on
        }
        if (!byState && capstoneFailed && step.capstone) {
          const { failureMessage, retryFromPreviousStep } = step.capstone;
          const retryStep = retryFromPreviousStep
            ? Math.max(0, stepIndex - 1)
            : stepIndex;
          // Freeze the failed state before presenting it. Otherwise a fast clock can keep
          // mutating the consequence behind the modal while the player is deciding what to do.
          (api.dispatch as AppDispatch)(setSpeed("PAUSED"));
          api.dispatch(
            dialogOpen({
              title: "Final challenge needs another try",
              message: tutorialMessage(
                typeof failureMessage === "function"
                  ? failureMessage(state)
                  : failureMessage,
              ),
              open: true,
              notCancellable: true,
              secondaryLabel: "Exit tutorial",
              secondaryAction: () => {
                const dispatch = api.dispatch as AppDispatch;
                if (isActiveTutorialCampaign()) leaveTutorialCampaign(dispatch);
                else dispatch(quit());
              },
              actionLabel: "Retry final challenge",
              action: () =>
                restartTutorialAtStep(
                  api.dispatch as AppDispatch,
                  state.game.scenarioId,
                  retryStep,
                ),
            }),
          );
          break;
        }
        if (!byAction && !byState) {
          break;
        }
        changeTutorialStep(api.dispatch as AppDispatch, {
          fromStep: stepIndex,
          toStep: stepIndex + 1,
          tutorialSteps: steps,
          scenarioId: state.game.scenarioId,
          currentCard: state.card.name,
        });
        freshAction = false;
        // Bail rather than spin if the step somehow didn't move
        if ((api.getState() as AppStateType).game.tutorialStep === stepIndex) {
          break;
        }
      }
    } finally {
      advancing = false;
    }
    return result;
  };
