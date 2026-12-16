import type { ThunkAction, UnknownAction } from "@reduxjs/toolkit";
import type { AppThunk } from "../Store";
import type {
  AppStateType,
  CardNameType,
  EvidenceRequestType,
  EvidenceTargetType,
} from "../Types";
import { facilityDestination } from "./RegionalMap";
import { isSoloRegionalGame } from "./SoloMapVersion";
import { navigate } from "../reducers/Card";
import {
  acknowledgeEvidence,
  requestEvidence,
  setMapFocus,
  setPlanningMonth,
  selectFacility,
  viewForecastingOpening,
  snackbarOpen,
} from "../reducers/UI";
import { forecastingOpeningEvent } from "../data/TutorialConstruction";
import { revealControl } from "../components/base/RevealControl";

export function evidenceCard(
  target: EvidenceTargetType,
): CardNameType | undefined {
  if (target === "mission-details") return "SCENARIO";
  if (target === "supply-demand" || target === "interties") return "FLEET";
  if (target === "finances") return "INSIGHTS";
  if (target.card === "FACILITIES") {
    if (target.facilityId !== undefined) return "FACILITIES";
    return target.view === "BUILD_GENERATORS" ? "BUILD_GENERATORS" : "FLEET";
  }
  return target.card;
}

/** Presentation only: deliberate controls retain their own existing game actions. */
export const openEvidence =
  (
    target: EvidenceTargetType,
  ): ThunkAction<void, AppStateType, unknown, UnknownAction> =>
  (dispatch, getState) => {
    const { card, game } = getState();
    if (
      typeof target === "object" &&
      target.card === "FACILITIES" &&
      target.facilityId !== undefined
    ) {
      const { facilityId } = target;
      const facility = game.facilities.find(({ id }) => id === facilityId);
      if (!facility) {
        dispatch(snackbarOpen("This facility is no longer on your map."));
        return;
      }
      if (
        facilityDestination(
          isSoloRegionalGame(game),
          facility,
          game.startingMonth,
        ) === "FLEET"
      ) {
        if (card.name !== "FLEET") dispatch(navigate("FLEET"));
        dispatch(selectFacility(facilityId));
        return;
      }
      if (card.name !== "FACILITIES") dispatch(navigate("FACILITIES"));
      dispatch(setMapFocus({ inspectFacilityId: facilityId }));
      const opening = forecastingOpeningEvent(game);
      if (
        opening?.actionTarget?.card === "FACILITIES" &&
        opening.actionTarget.facilityId === facilityId
      ) {
        dispatch(viewForecastingOpening(opening.id));
      }
      return;
    }
    if (
      typeof target === "object" &&
      target.card === "INSIGHTS" &&
      target.planningMonth !== undefined &&
      getState().ui.advanceMonth === undefined
    )
      dispatch(setPlanningMonth(target.planningMonth));
    const name = evidenceCard(target);
    if (name && (name !== card.name || typeof target === "object")) {
      dispatch(
        navigate({
          name,
          replaceCurrentCard: name === card.name,
          storyTarget: typeof target === "object" ? target : undefined,
        }),
      );
    }
    dispatch(requestEvidence(target));
  };

/** Claim before focus: a second mounted effect (including StrictMode) cannot resolve twice. */
export const focusEvidence =
  (
    request: EvidenceRequestType,
    element: HTMLElement | null,
  ): AppThunk<boolean> =>
  (dispatch, getState) => {
    const state = getState();
    if (
      !element ||
      state.ui.facilityDragActive ||
      state.ui.evidenceRequest?.id !== request.id ||
      state.ui.evidenceRequest.runId !== request.runId ||
      (state.ui.evidenceRunId ?? 0) !== request.runId
    )
      return false;
    dispatch(acknowledgeEvidence(request));
    element.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    // "Nearest" shows the foot of a chart taller than its pane; its title matters more
    revealControl(element);
    element.focus({ preventScroll: true });
    return true;
  };
