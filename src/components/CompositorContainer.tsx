import { activeScenario } from "../helpers/GameSelectors";
import type { AppDispatch } from "../Store";
import { keepClockPaused } from "../LiveGameReducer";
import { multiplayerRuntime } from "../multiplayer/Registry";
import { connect } from "react-redux";
import { tutorialChapterName } from "../TutorialCampaign";
import { changeTutorialStep, reviewTutorialStep } from "../reducers/Tutorial";
import {
  BANKRUPTCY_NOTICE_GROUP,
  dialogClose,
  selectBankruptcyNotice,
  snackbarClose,
  snackbarDismiss,
} from "../reducers/UI";
import {
  AppStateType,
  ScenarioType,
  TransitionClassType,
  TutorialStepChangeType,
} from "../Types";
import Compositor, { DispatchProps, isNavCard, StateProps } from "./Compositor";
import { selectConstructionPause } from "./base/FacilityCompletionNotice";

const mapStateToProps = (state: AppStateType): StateProps => {
  let transition: TransitionClassType = "next";
  if (state === undefined || Object.keys(state).length === 0) {
    transition = "instant";
  } else if (state.card.toPrevious) {
    transition = "prev";
  } else if (isNavCard(state.card.name)) {
    transition = "nav";
  } else if (
    ["BUILD_GENERATORS", "BUILD_STORAGE", "BUILD_INTERTIES"].indexOf(
      state.card.name,
    ) !== -1
  ) {
    // Build screens share the game panes' fade transition.
    transition = "nav";
  }

  return {
    card: state.card,
    settings: state.settings,
    ui: state.ui,
    showConstructionPause: !!selectConstructionPause(state),
    transition,
    scenarioId: state.game.scenarioId,
    tutorialStep: state.game.tutorialStep,
    tutorialChapter: state.game.tutorialCampaign
      ? tutorialChapterName(state.game.scenarioId)
      : undefined,
    tutorialSteps: (activeScenario(state.game) || ({} as Partial<ScenarioType>))
      .tutorialSteps,
  };
};

export const mapDispatchToProps = (dispatch: AppDispatch): DispatchProps => {
  return {
    closeDialog(): void {
      dispatch(dialogClose());
    },
    dismissSnackbar(id, onRetained): void {
      if (id === undefined) return;
      void dispatch(async (send, getState) => {
        const { game, ui } = getState();
        if (selectBankruptcyNotice(ui)?.id === id) {
          if (game.multiplayer) {
            const runtime = multiplayerRuntime();
            if (!runtime) {
              onRetained?.();
              return;
            }
            const restoreCurrentNotice = () => {
              const current = getState().ui;
              if (
                current.evidenceRunId === ui.evidenceRunId &&
                selectBankruptcyNotice(current)?.id === id
              )
                onRetained?.();
            };
            try {
              await runtime.submit({ kind: "speed", speed: "PAUSED" });
            } catch {
              // Keep the activity hold and restore the retained card for retry.
              restoreCurrentNotice();
              return;
            }
            const current = getState().ui;
            if (
              multiplayerRuntime() !== runtime ||
              current.evidenceRunId !== ui.evidenceRunId ||
              selectBankruptcyNotice(current)?.id !== id
            ) {
              restoreCurrentNotice();
              return;
            }
          } else send(keepClockPaused());
        }
        send(snackbarDismiss(id));
      });
    },
    closeSnackbar(id, event): void {
      if (!event) {
        dispatch(snackbarClose(id));
        return;
      }
      dispatch((send, getState) => {
        const { snackbar, evidenceRunId } = getState().ui;
        if (!snackbar.open || snackbar.id !== id) return;
        if (!snackbar.resumeSpeed && snackbar.group !== BANKRUPTCY_NOTICE_GROUP)
          send(snackbarClose(id));
        if (getState().ui.evidenceRunId === evidenceRunId)
          snackbar.action?.(event);
      });
    },
    onTutorialStep(change: TutorialStepChangeType): void {
      // Shared with the gate middleware, so a tooltip button and a satisfied gate fire
      // identical side effects
      changeTutorialStep(dispatch, change);
    },
    onTutorialReview(step: number): void {
      dispatch(reviewTutorialStep(step));
    },
  };
};

const CompositorContainer = connect(
  mapStateToProps,
  mapDispatchToProps,
)(Compositor);

export default CompositorContainer;
