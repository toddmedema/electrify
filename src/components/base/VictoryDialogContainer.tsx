import { connect } from "react-redux";
import { store, type AppDispatch } from "../../Store";
import { delta, quit, start, startLegacyCampaign } from "../../reducers/Game";
import { runSaveTransition } from "../../SaveSession";
import { feedbackOpen, snackbarOpen, victoryClose } from "../../reducers/UI";
import { logEvent } from "../../Globals";
import { AppStateType, VictoryType } from "../../Types";
import VictoryDialog, { DispatchProps, StateProps } from "./VictoryDialog";
import { isLegacyCampaignScenario } from "../../data/LegacyCampaign";

const mapStateToProps = (state: AppStateType): StateProps => {
  return {
    victory: state.ui.victory,
    loggedIn: Boolean(state.user.uid),
    uid: state.user.uid,
    displayName: state.user.displayName,
  };
};

export const mapDispatchToProps = (dispatch: AppDispatch): DispatchProps => {
  return {
    onClose: () => {
      dispatch(victoryClose());
    },
    onQuit: () => {
      const continueMusic = !store.getState().game.multiplayer;
      void runSaveTransition(() => {
        dispatch(victoryClose());
        dispatch(quit({ toScenarioList: true, continueMusic }));
      });
    },
    onRetry: (victory: VictoryType) => {
      const { utilityLogo, multiplayer } = store.getState().game;
      const continueMusic = !multiplayer;
      void runSaveTransition(() => {
        dispatch(victoryClose());
        if (isLegacyCampaignScenario(victory.scenarioId)) {
          startLegacyCampaign(
            dispatch,
            victory.difficulty,
            utilityLogo,
            continueMusic,
          );
          return;
        }
        dispatch(quit(continueMusic ? { continueMusic } : undefined));
        dispatch(
          delta({
            difficulty: victory.difficulty,
            ...(utilityLogo && { utilityLogo }),
          }),
        );
        dispatch(start(victory.scenarioId));
      });
    },
    onShared: (victory: VictoryType, method: string) => {
      logEvent("score_share", {
        scenarioId: victory.scenarioId,
        difficulty: victory.difficulty,
        score: victory.score,
        method,
      });
      if (method === "clipboard") {
        // A platform share sheet is its own confirmation; a silent clipboard write isn't
        dispatch(
          snackbarOpen({
            message: "Copied! Paste it wherever you like.",
            open: true,
            timeout: VICTORY_TOAST_MS,
            overModal: true,
          }),
        );
      }
    },
    onFeedback: ({ scenarioId, outcome }) => {
      dispatch(feedbackOpen({ source: "scenario", scenarioId, outcome }));
    },
    onShareFailed: () => {
      dispatch(
        snackbarOpen({
          message: "Couldn't share that from this browser.",
          open: true,
          timeout: VICTORY_TOAST_MS,
          overModal: true,
        }),
      );
    },
  };
};

const VICTORY_TOAST_MS = 3500;

const VictoryDialogContainer = connect(
  mapStateToProps,
  mapDispatchToProps,
)(VictoryDialog);

export default VictoryDialogContainer;
