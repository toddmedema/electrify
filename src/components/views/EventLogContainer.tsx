import { connect } from "react-redux";
import { AppStateType, StoryActionTargetType } from "../../Types";
import EventLog, { DispatchProps, StateProps } from "./EventLog";
import type { AppDispatch } from "../../Store";
import { markEventsRead } from "../../reducers/Game";
import { selectPresentedTutorialStep } from "../../reducers/Tutorial";
import { forecastingOpeningEvent } from "../../data/TutorialConstruction";
import { focusEvidence, openEvidence } from "../../helpers/Evidence";
import { TickThrottle } from "../../helpers/RenderThrottle";
import { getDateFromMinute } from "../../helpers/DateTime";
import {
  selectUpcomingStoryEvents,
  UpcomingStoryEventType,
} from "./StoryEventSelectors";

import { getScenario } from "../../data/Scenarios";
import { scenarioRules } from "../../helpers/ScenarioRules";
import {
  scenarioHistoryDetails,
  scenarioRuleEventDetail,
  scenarioWildfireDetail,
} from "./ScenarioEventDetails";

const NO_ONGOING: UpcomingStoryEventType[] = [];

export function selectOngoing(state: AppStateType): UpcomingStoryEventType[] {
  const game = state.game;
  if (game.worldEvents.active.length === 0) return NO_ONGOING;
  const rules = game.customScenario?.mod
    ? scenarioRules(getScenario(game.scenarioId, game.customScenario), game)
    : undefined;
  const ongoing = game.worldEvents.active
    .filter(
      (event) =>
        event.endsMinute > game.date.minute && event.message !== undefined,
    )
    .map((event) => {
      const through = getDateFromMinute(
        event.endsMinute - 1,
        game.startingYear,
      );
      return {
        key: event.key,
        startsMinute: event.startsMinute,
        endsMinute: event.endsMinute,
        label: `Through ${through.month} ${through.year}`,
        title: event.title,
        message: event.message!,
        detail:
          scenarioRuleEventDetail(event.key, rules) ??
          scenarioWildfireDetail(game, event),
        concept: event.concept,
        importance: event.importance,
        actionTarget: event.actionTarget,
      };
    });
  return ongoing.length > 0 ? ongoing : NO_ONGOING;
}

function sameOngoing(
  a: UpcomingStoryEventType[],
  b: UpcomingStoryEventType[],
): boolean {
  return (
    a.length === b.length &&
    a.every((event, i) =>
      (Object.keys(event) as (keyof UpcomingStoryEventType)[])
        .concat(Object.keys(b[i]) as (keyof UpcomingStoryEventType)[])
        .every((field) => event[field] === b[i][field]),
    )
  );
}

export const makeMapStateToProps = () => {
  const throttle = new TickThrottle();
  let previous: AppStateType | undefined;
  let presented: StateProps | undefined;
  return (state: AppStateType): StateProps => {
    const game = state.game;
    // The rail is an overview, not a tick display. Keep direct interactions, incidents and
    // month boundaries immediate; FAST/ULTRA can share one presentation every ten ticks.
    if (
      !previous ||
      !presented ||
      (game.speed !== "FAST" && game.speed !== "ULTRA") ||
      game.speed !== previous.game.speed ||
      game.date.monthsElapsed !== previous.game.date.monthsElapsed ||
      game.eventLog !== previous.game.eventLog ||
      game.scenarioId !== previous.game.scenarioId ||
      game.seed !== previous.game.seed ||
      game.inGame !== previous.game.inGame ||
      state.ui.evidenceRequest !== previous.ui.evidenceRequest ||
      throttle.due(game.date.minute, 10)
    ) {
      // The history list does not depend on the tick: keep the same arrays while their inputs
      // are unchanged so the list below can bail out of rendering.
      const selected = selectOngoing(state);
      const priorOngoing = presented?.ongoing ?? NO_ONGOING;
      const ongoing = sameOngoing(priorOngoing, selected)
        ? priorOngoing
        : selected;
      const sameHistory =
        !!presented &&
        !!previous &&
        previous.game.eventLog === game.eventLog &&
        priorOngoing.length === ongoing.length &&
        priorOngoing.every((event, i) => event.key === ongoing[i].key);
      const ongoingKeys = new Set(ongoing.map((event) => event.key));
      const events = sameHistory
        ? presented!.events
        : game.eventLog.filter(
            (event) =>
              !event.storyPhaseKey || !ongoingKeys.has(event.storyPhaseKey),
          );
      presented = {
        game,
        events,
        historyDetails:
          sameHistory &&
          previous?.game.worldEvents.occurrences ===
            game.worldEvents.occurrences
            ? presented!.historyDetails
            : scenarioHistoryDetails(game, events),
        ongoing,
        upcoming: selectUpcomingStoryEvents(state),
      };
      throttle.rendered(game.date.minute);
      previous = state;
    }
    return {
      ...presented,
      evidenceRequest: state.ui.evidenceRequest,
      blackoutSummary: state.ui.fastForwardBlackouts,
      tutorialOpening:
        selectPresentedTutorialStep(state)?.phase === "FORECASTING_OPENING"
          ? forecastingOpeningEvent(game)
          : undefined,
      facilityDragActive: state.ui.facilityDragActive,
    };
  };
};

const mapDispatchToProps = (dispatch: AppDispatch): DispatchProps => ({
  onEvidence: (target) => {
    dispatch(openEvidence(target));
  },
  onEvidenceReady: (request, element) => {
    dispatch(focusEvidence(request, element));
  },
  onOpen: () => dispatch(markEventsRead()),
  onSelect: (target?: StoryActionTargetType) => {
    if (target) {
      dispatch(openEvidence(target));
    }
  },
});

const EventLogContainer = connect(
  makeMapStateToProps,
  mapDispatchToProps,
)(EventLog);

export default EventLogContainer;
