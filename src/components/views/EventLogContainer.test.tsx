import { act, render, screen, within } from "@testing-library/react";
import { Provider } from "react-redux";
import * as Globals from "../../Globals";
import { store } from "../../Store";
import { loaded, quit, resume } from "../../reducers/Game";
import EventLogContainer, {
  makeMapStateToProps,
  selectOngoing,
} from "./EventLogContainer";
import { createNextState as produce } from "@reduxjs/toolkit";
import { getScenario } from "../../data/Scenarios";
import { initialUI, requestEvidence } from "../../reducers/UI";
import { TICK_MINUTES } from "../../Constants";
import { createGame } from "../../testing/Simulator";
import { AppStateType } from "../../Types";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { selectUpcomingStoryEvents } from "./StoryEventSelectors";

jest.mock("../../data/ScenarioEventDetailsCopy", () => ({
  SCENARIO_EVENT_DETAILS: {
    "story:107:texas-deep-freeze:uri": {
      body: "Arctic air settled over Texas.",
      forecast: "An Arctic front is expected to reach Texas.",
    },
    "story:107:texas-deep-freeze:winterization":
      "Plant crews made an emergency winter plan.",
    "story:107:texas-deep-freeze:winterization:winterize":
      "The board sent crews to retrofit its plants.",
  },
}));

test("FAST presents a bounded rail snapshot while evidence and incidents update immediately", () => {
  const game = createGame({ scenarioId: 106 });
  game.speed = "FAST";
  const state = { game, ui: initialUI } as AppStateType;
  const select = makeMapStateToProps();
  const first = select(state);
  const next = produce(state, (draft) => {
    draft.game.date.minute += TICK_MINUTES;
  });
  const held = select(next);
  expect(held.game).toBe(first.game);
  expect(held.events).toBe(first.events);
  const inspect = produce(next, (draft) => {
    draft.ui.evidenceRequest = { id: 1, runId: 0, target: "finances" };
  });
  expect(select(inspect).game).toBe(inspect.game);
  const incident = produce(inspect, (draft) => {
    draft.game.eventLog.unshift({
      id: 400,
      kind: "BLACKOUT",
      label: "Now",
      message: "Supply is short.",
    });
  });
  expect(select(incident).events).toHaveLength(first.events.length + 1);
});

test("keeps the construction event available while reviewing its earlier lesson", () => {
  const game = createGame({ scenarioId: 5 });
  const openingStep = getScenario(5)!.tutorialSteps!.findIndex(
    ({ phase }) => phase === "FORECASTING_OPENING",
  );
  game.tutorialStep = openingStep + 1;
  const project = game.facilities.find(
    (facility) => !("currentWh" in facility),
  )!;
  delete project.startingAssetId;
  const opening = {
    id: 400,
    kind: "CONSTRUCTION",
    label: "Aug 2020",
    message: "Generator online",
    actionTarget: { card: "FACILITIES", facilityId: project.id },
  } satisfies (typeof game.eventLog)[number];
  game.eventLog = [opening];
  const state = { game, ui: initialUI } as AppStateType;
  const select = makeMapStateToProps();
  expect(select(state).tutorialOpening).toBeUndefined();
  const reviewing = produce(state, (draft) => {
    draft.ui.tutorialReview = {
      step: openingStep,
      returnCard: "FACILITIES",
      returnSpeed: "PAUSED",
    };
  });
  expect(select(reviewing).tutorialOpening).toBe(opening);
});

describe("ongoing story events", () => {
  it("keeps persisted presentation and formats the inclusive end month", () => {
    const game = createGame({ scenarioId: 111 });
    game.date = getDateFromMinute(12 * MINUTES_PER_MONTH, game.startingYear);
    game.worldEvents.active = [
      {
        key: "story:111:wildfire-intertie:outage",
        definitionId: "wildfire-intertie:outage",
        startsMinute: 12 * MINUTES_PER_MONTH,
        endsMinute: 14 * MINUTES_PER_MONTH,
        attributes: {},
        effects: { demandMultiplier: 0.94 },
        title: "Wildfire emergency",
        message: "Safety shutoffs are active.",
        concept: "danger",
        importance: "CRITICAL",
        actionTarget: { card: "FACILITIES", view: "FLEET" },
      },
    ];

    expect(selectOngoing({ game } as AppStateType)).toEqual([
      expect.objectContaining({
        key: "story:111:wildfire-intertie:outage",
        title: "Wildfire emergency",
        label: "Through Feb 2023",
      }),
    ]);
  });
});

describe("upcoming story events", () => {
  it("preserves graph timing while excluding unpreviewed announcements", () => {
    const game = createGame({ scenarioId: 100 });
    const upcoming = selectUpcomingStoryEvents({ game } as AppStateType);

    expect(upcoming).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: "story:100:carbon-fee-ratchet:ratchet-onset",
          startsMinute: 48 * MINUTES_PER_MONTH,
          label: `Expected Jan ${game.startingYear + 4}`,
        }),
      ]),
    );
    expect(
      upcoming.some((event) => event.key.endsWith(":published-ratchet")),
    ).toBe(false);
    expect(upcoming.map((event) => event.startsMinute)).toEqual(
      [...upcoming]
        .map((event) => event.startsMinute)
        .sort((a, b) => (a || 0) - (b || 0)),
    );
  });
});

test("scheduled data-center connections appear and update when the schedule changes", () => {
  const game = createGame({ scenarioId: 106 });
  const initial = selectUpcomingStoryEvents({ game } as AppStateType);
  expect(initial).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        key: "load:manassas-data-centers",
        startsMinute: 72 * MINUTES_PER_MONTH,
        title: "Data Centers coming online",
        message: "Demand rising as new load connects.",
      }),
    ]),
  );
  // Store state is immutable, so each change arrives as a new game object
  const scheduled = {
    ...game,
    loadAdditions: [
      { ...game.loadAdditions[0], id: "phase-one", peakW: 50000000 },
      {
        ...game.loadAdditions[0],
        id: "phase-two",
        peakW: 50000000,
        startsYear: 2028,
      },
    ],
  };
  const phased = selectUpcomingStoryEvents({
    game: scheduled,
  } as AppStateType).filter((event) => event.key.startsWith("load:"));
  expect(phased.map((event) => event.startsMinute)).toEqual(
    [72, 96].map((month) => month * MINUTES_PER_MONTH),
  );
  expect(
    phased.every(
      (event) => event.message === "Demand rising as new load connects.",
    ),
  ).toBe(true);
  const later = {
    ...scheduled,
    date: getDateFromMinute(72 * MINUTES_PER_MONTH, game.startingYear),
  };
  expect(
    selectUpcomingStoryEvents({ game: later } as AppStateType)
      .filter((event) => event.key.startsWith("load:"))
      .map((event) => event.key),
  ).toEqual(["load:phase-two"]);
});

test("keeps the narrow history fallback focusable after acknowledging a missing event", () => {
  const layout = jest.spyOn(Globals, "isPaneLayout").mockReturnValue(false);
  store.dispatch(resume(createGame({ scenarioId: 100, seed: 123 })));
  store.dispatch(loaded());
  const view = render(
    <Provider store={store}>
      <EventLogContainer />
    </Provider>,
  );
  try {
    const fallback = screen.getByRole("region", { name: "Event history" });
    expect(fallback).not.toHaveFocus();
    expect(fallback).toHaveAttribute("tabindex", "-1");
    act(() => {
      store.dispatch(requestEvidence({ card: "EVENTS", eventId: 987654321 }));
    });
    expect(store.getState().ui.evidenceRequest).toBeUndefined();
    const history = screen.getByRole("region", { name: "Event history" });
    expect(history).toHaveAttribute("tabindex", "-1");
    expect(history).toHaveFocus();
  } finally {
    view.unmount();
    store.dispatch(quit());
    layout.mockRestore();
  }
});

test("shows scenario causes beside unchanged messages in Events, not in routine history", () => {
  const cause = "Arctic air settled over Texas.";
  const outcome = "The board sent crews to retrofit its plants.";
  const key = "story:107:texas-deep-freeze:uri";
  const choice = "story:107:texas-deep-freeze:winterization";
  const game = createGame({ scenarioId: 107, seed: 321 });
  const state = { game, ui: initialUI } as AppStateType;
  const upcoming = selectUpcomingStoryEvents(state).find(
    (event) => event.key === key,
  )!;
  expect(upcoming.message).not.toContain(cause);
  expect(upcoming.detail).toBe("An Arctic front is expected to reach Texas.");
  expect(
    selectUpcomingStoryEvents(state).find((event) => event.key === choice)
      ?.detail,
  ).toBeUndefined();
  const occurrence = {
    key,
    definitionId: "texas-deep-freeze:uri",
    startsMinute: upcoming.startsMinute!,
    endsMinute: upcoming.startsMinute! + MINUTES_PER_MONTH,
    attributes: {},
    effects: {},
    title: upcoming.title,
    message: "The plants have lost output.",
  };
  const choiceOccurrence = {
    ...occurrence,
    key: choice,
    startsMinute: 37 * MINUTES_PER_MONTH,
    endsMinute: 37 * MINUTES_PER_MONTH,
    attributes: { scenarioChoice: true, choice: "winterize" },
  };
  game.date = getDateFromMinute(occurrence.startsMinute, game.startingYear);
  game.worldEvents.active = [occurrence];
  game.worldEvents.occurrences = [occurrence, choiceOccurrence];
  game.eventLog = [
    {
      id: 2,
      kind: "WORLD_EVENT",
      label: "Jan 2024",
      title: "Prepare for the deep freeze",
      message: "Winterization started.",
      storyPhaseKey: choice,
    },
    {
      id: 1,
      kind: "FUEL_PRICE",
      label: "Jan 2024",
      title: "Fuel prices",
      message: "Gas prices fell.",
    },
  ];
  store.dispatch(resume(game));
  store.dispatch(loaded());
  const view = render(
    <Provider store={store}>
      <EventLogContainer />
    </Provider>,
  );
  try {
    const ongoing = screen.getByRole("region", { name: "Ongoing events" });
    expect(ongoing).toHaveTextContent(cause + " The plants have lost output.");
    const history = screen.getByRole("region", { name: "Event history" });
    expect(history).toHaveTextContent(outcome + " Winterization started.");
    expect(within(history).getByText("Gas prices fell.")).toBeVisible();
    expect(store.getState().game.eventLog[0].message).toBe(
      "Winterization started.",
    );
  } finally {
    view.unmount();
    store.dispatch(quit());
  }
});
