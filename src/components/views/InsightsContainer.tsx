import { currencyOverride } from "../../helpers/DisplayCurrency";
import {
  setPlanningMonth,
  delta as uiDelta,
  insightsChartExpanded,
} from "../../reducers/UI";
import { selectPresentedTutorialStep } from "../../reducers/Tutorial";
import { connectToStore } from "../base/ConnectToStore";
import type { AppDispatch } from "../../Store";
import { AppStateType } from "../../Types";
import Insights, {
  DispatchProps,
  StateProps,
  storyInsightLayer,
} from "./Insights";
import { selectUpcomingStoryEvents } from "./StoryEventSelectors";
import { focusEvidence } from "../../helpers/Evidence";

const mapStateToProps = (state: AppStateType): StateProps => {
  const result = selectPresentedTutorialStep(state)?.resultReview?.storyTarget;
  return {
    evidenceRequest: state.ui.evidenceRequest,
    planningMonth: state.ui.planningMonth,
    savedViewport: state.ui.insightsViewport,
    evidenceRunId: state.ui.evidenceRunId,
    activeCard: state.card.name,
    game: state.game,
    systemCurrency: currencyOverride(state.settings?.displayCurrency),
    live: true,
    selectedFacilityId: state.ui.selectedFacilityId,
    facilityDragActive: state.ui.facilityDragActive,
    upcomingEvents: selectUpcomingStoryEvents(state),
    tutorialResultLayer:
      result?.card === "INSIGHTS" ? storyInsightLayer(result.layer) : undefined,
    focusLayer:
      state.card.storyTarget?.card === "INSIGHTS"
        ? storyInsightLayer(state.card.storyTarget.layer)
        : undefined,
  };
};

const mapDispatchToProps = (dispatch: AppDispatch): DispatchProps => ({
  onPlanningMonth: (month) => dispatch(setPlanningMonth(month)),
  onViewportChange: (saved) => dispatch(uiDelta({ insightsViewport: saved })),
  onChartExpandedChange: (layer) => dispatch(insightsChartExpanded(layer)),
  onEvidenceReady: (request, element) => {
    dispatch(focusEvidence(request, element));
  },
});

export default connectToStore(mapStateToProps, mapDispatchToProps)(Insights);
