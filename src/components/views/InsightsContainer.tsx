import { delta as uiDelta, insightsChartExpanded } from "../../reducers/UI";
import { selectPresentedTutorialStep } from "../../reducers/Tutorial";
import { connectToStore } from "../base/ConnectToStore";
import type { AppDispatch } from "../../Store";
import { AppStateType } from "../../Types";
import Insights, {
  DispatchProps,
  InsightLayerId,
  StateProps,
} from "./Insights";
import { selectUpcomingStoryEvents } from "./StoryEventSelectors";
import { focusEvidence } from "../../helpers/Evidence";

const STORY_INSIGHT_LAYERS: Record<string, InsightLayerId> = {
  FINANCES: "financeDetails",
  SUPPLY_DEMAND: "supplyDemand",
  SPARE_CAPACITY: "spareCapacity",
  FUEL_PRICES: "fuelPrices",
};

const mapStateToProps = (state: AppStateType): StateProps => {
  const result = selectPresentedTutorialStep(state)?.resultReview?.storyTarget;
  return {
    evidenceRequest: state.ui.evidenceRequest,
    savedViewport: state.ui.insightsViewport,
    evidenceRunId: state.ui.evidenceRunId,
    activeCard: state.card.name,
    game: state.game,
    live: true,
    selectedFacilityId: state.ui.selectedFacilityId,
    facilityDragActive: state.ui.facilityDragActive,
    upcomingEvents: selectUpcomingStoryEvents(state),
    tutorialResultLayer:
      result?.card === "INSIGHTS" && result.layer
        ? STORY_INSIGHT_LAYERS[result.layer]
        : undefined,
    focusLayer:
      state.card.storyTarget?.card === "INSIGHTS" &&
      state.card.storyTarget.layer
        ? STORY_INSIGHT_LAYERS[state.card.storyTarget.layer]
        : undefined,
  };
};

const mapDispatchToProps = (dispatch: AppDispatch): DispatchProps => ({
  onViewportChange: (saved) => dispatch(uiDelta({ insightsViewport: saved })),
  onChartExpandedChange: (layer) => dispatch(insightsChartExpanded(layer)),
  onEvidenceReady: (request, element) => {
    dispatch(focusEvidence(request, element));
  },
});

export default connectToStore(mapStateToProps, mapDispatchToProps)(Insights);
