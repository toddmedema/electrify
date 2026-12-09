import {
  accessContextForGame,
  effectiveCorridor,
} from "../../data/IntertieAccess";
import { intertieApprovedMessage } from "../../helpers/BuildConsequences";
import type { AppDispatch } from "../../Store";
import { getTutorialStep } from "../../data/Scenarios";
import { acquireUtility } from "../../reducers/GameActions";
import { connectToStore } from "../base/ConnectToStore";
import { navigate } from "../../reducers/Card";
import {
  sellFacility,
  setSpeed,
  togglePauseFacility,
  reprioritizeFacility,
  reprioritizePowerAgreement,
  retrofitFacility,
  cancelRetrofit,
  buildTransmissionLine,
  cancelTransmissionLine,
  togglePauseTransmissionLine,
  setBuyingRule,
  setSellingRule,
} from "../../reducers/Game";
import {
  selectFacility,
  acknowledgeFacilityArrival,
  setFacilityDragActive,
  snackbarOpen,
  snackbarDiscardGroup,
} from "../../reducers/UI";
import { AppStateType, GameType } from "../../Types";
import Facilities, { DispatchProps, StateProps } from "./Facilities";
import { focusEvidence } from "../../helpers/Evidence";
import { multiplayerRuntime } from "../../multiplayer/Registry";
import {
  requestFacilityExpansion,
  requestCancelFacilityExpansion,
} from "../../helpers/RequestFacilityExpansion";

const mapStateToProps = (state: AppStateType): StateProps => {
  return {
    evidenceRequest: state.ui.evidenceRequest,
    facilityDragActive: state.ui.facilityDragActive,
    game: state.game,
    selectedFacilityId: state.ui.selectedFacilityId,
    arrivingFacilityId: state.ui.arrivingFacilityId,
    tutorialPauseFacilityAssetId:
      state.game.inGame && !state.ui.tutorialReview
        ? getTutorialStep(state.game)?.facilityPauseAssetId
        : undefined,
  };
};

const mapDispatchToProps = (dispatch: AppDispatch): DispatchProps => {
  const finishDrag = (
    resumeSpeed: GameType["speed"],
    action?: ReturnType<
      typeof reprioritizeFacility | typeof reprioritizePowerAgreement
    >,
  ) => {
    dispatch(setFacilityDragActive(false));
    if (action) dispatch(action);
    if (resumeSpeed !== "PAUSED" && !multiplayerRuntime())
      dispatch(setSpeed(resumeSpeed));
  };
  return {
    onArrivalShown: (id) => dispatch(acknowledgeFacilityArrival(id)),
    onEvidenceReady: (request, element) => {
      dispatch(focusEvidence(request, element));
    },

    onSell: (id) => {
      // Ids are handed out monotonically, so a stale selection can't come back to life on a
      // later facility - but a pane still shouldn't go on reporting one that isn't there
      dispatch(selectFacility(null));
      dispatch(sellFacility(id));
      dispatch(snackbarDiscardGroup(`facility-pause:${id}`));
    },
    onTogglePause: (id) => {
      dispatch(togglePauseFacility(id));
      dispatch(snackbarDiscardGroup(`facility-pause:${id}`));
    },
    onPause: (id, name) => {
      dispatch((send, getState) => {
        const runId = getState().ui.evidenceRunId ?? 0;
        const online = !!getState().game.multiplayer && !!multiplayerRuntime();
        const isPaused = () =>
          getState().game.facilities.find((facility) => facility.id === id)
            ?.paused;
        send(togglePauseFacility(id));
        if (!online && !isPaused()) return;
        send(
          snackbarOpen({
            message: `Paused ${name}`,
            actionLabel: "Undo",
            group: `facility-pause:${id}`,
            runId,
            action: () => {
              if (online || isPaused()) send(togglePauseFacility(id));
            },
            open: true,
            timeout: 6000,
          }),
        );
      });
    },
    onReprioritize: (spotInList: number, delta: number) => {
      dispatch(reprioritizeFacility({ spotInList, delta }));
    },
    onExpand: (payload) => dispatch(requestFacilityExpansion(payload)),
    onCancelExpansion: (id, quoteKey) =>
      dispatch(requestCancelFacilityExpansion(id, quoteKey)),
    onRetrofit: (payload) => {
      dispatch(retrofitFacility(payload));
    },
    onCancelRetrofit: (id) => {
      dispatch(cancelRetrofit(id));
    },
    onFacilityDragStart: (speed) => {
      dispatch(setFacilityDragActive(true));
      if (speed !== "PAUSED" && !multiplayerRuntime()) {
        dispatch(setSpeed("PAUSED"));
      }
    },
    onFacilityDragEnd: (sourceIndex, destinationIndex, resumeSpeed) => {
      finishDrag(
        resumeSpeed,
        destinationIndex === null
          ? undefined
          : reprioritizeFacility({
              spotInList: sourceIndex,
              delta: destinationIndex - sourceIndex,
            }),
      );
    },
    onAgreementDragEnd: (move, resumeSpeed) => {
      finishDrag(
        resumeSpeed,
        move ? reprioritizePowerAgreement(move) : undefined,
      );
    },
    onSelect: (id) => {
      dispatch(selectFacility(id));
    },
    onStorageBuild: () => {
      dispatch(navigate({ name: "BUILD_STORAGE", dontRemember: true }));
    },
    onTransmissionBuild: (corridorId, financed) => {
      dispatch((send, getState) => {
        const game = getState().game;
        const corridor = effectiveCorridor(
          corridorId,
          accessContextForGame(game),
        );
        send(buildTransmissionLine({ corridorId, financed }));
        if (corridor)
          send(snackbarOpen(intertieApprovedMessage(corridor.yearsToBuild)));
      });
    },
    onTransmissionCancel: (id) => {
      dispatch(cancelTransmissionLine(id));
      dispatch(snackbarDiscardGroup(`intertie-pause:${id}`));
    },
    onTransmissionPause: (id, name, paused) => {
      dispatch((send, getState) => {
        const group = `intertie-pause:${id}`;
        const runId = getState().ui.evidenceRunId ?? 0;
        const online = !!getState().game.multiplayer && !!multiplayerRuntime();
        const isPaused = () =>
          getState().game.transmission?.lines.find((line) => line.id === id)
            ?.paused;
        send(togglePauseTransmissionLine(id));
        if (paused) send(snackbarDiscardGroup(group));
        else if (online || isPaused())
          send(
            snackbarOpen({
              message: `Paused ${name}`,
              actionLabel: "Undo",
              group,
              runId,
              action: () => {
                if (online || isPaused()) send(togglePauseTransmissionLine(id));
              },
              open: true,
              timeout: 6000,
            }),
          );
      });
    },
    onUtilityAcquire: async (payload) => {
      return dispatch((dispatch, getState) => {
        const before = getState().game;
        dispatch(acquireUtility(payload));
        return getState().game !== before;
      });
    },
    onBuyingRule: (rule) => {
      dispatch(setBuyingRule(rule));
    },
    onSellingRule: (rule) => {
      dispatch(setSellingRule(rule));
    },
  };
};

const FacilitiesContainer = connectToStore(
  mapStateToProps,
  mapDispatchToProps,
)(Facilities);

export default FacilitiesContainer;
