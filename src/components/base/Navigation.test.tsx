import * as React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { Provider } from "react-redux";
import { store } from "../../Store";
import { delta, markEventsRead } from "../../reducers/Game";
import { openEvidence } from "../../helpers/Evidence";
import { acknowledgeEvidence } from "../../reducers/UI";
import { ActiveWorldEventType, EvidenceTargetType } from "../../Types";
import MissionSummary from "./MissionSummary";
import { createGame } from "../../testing/Simulator";
import Navigation, { HeaderTools } from "./Navigation";
import {
  resetInputPresentation,
  updateInputPresentation,
} from "../../desktop/InputPresentation";

function renderNavigation(onToggle = jest.fn(), showMapBuild = true) {
  return render(
    <Provider store={store}>
      <Navigation
        openTools={[]}
        showMapBuild={showMapBuild}
        onToggle={onToggle}
      />
      <HeaderTools openTools={[]} onToggle={onToggle} />
    </Provider>,
  );
}

// jsdom has no PointerEvent; keep the pointer identity and type used by the gesture.
class TestPointerEvent extends MouseEvent {
  pointerType: string;
  pointerId: number;
  isPrimary: boolean;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerType = init.pointerType ?? "touch";
    this.pointerId = init.pointerId ?? 1;
    this.isPrimary = init.isPrimary ?? true;
  }
}

const originalPointerEvent = window.PointerEvent;
const originalElementFromPoint = document.elementFromPoint;
beforeAll(() => {
  window.PointerEvent = TestPointerEvent as typeof PointerEvent;
});
afterAll(() => {
  window.PointerEvent = originalPointerEvent;
});
afterEach(() => {
  delete window.electrifyCouch;
  delete document.documentElement.dataset.keyboardNavigation;
  delete document.documentElement.dataset.controllerInput;
  resetInputPresentation();
  document.elementFromPoint = originalElementFromPoint;
  jest.useRealTimers();
});

describe("Navigation", () => {
  it("publishes the workspace's remembered build category for semantic pane cycling", () => {
    render(
      <Provider store={store}>
        <Navigation
          openTools={["BUILD_GENERATORS"]}
          buildDestination="BUILD_STORAGE"
          showMapBuild
          onToggle={jest.fn()}
        />
      </Provider>,
    );
    expect(screen.getByRole("button", { name: "Build" })).toHaveAttribute(
      "data-game-destination",
      "BUILD_STORAGE",
    );
  });
  it.each([false, true])(
    "names all dock actions and shows persistent text outside split seats (seat: %s)",
    (seat) => {
      if (seat)
        window.electrifyCouch = {
          role: "seat",
          seatId: "local-p1",
          getGeneration: () => 1,
          ready: async () => {},
          onMessage: () => () => {},
          post: () => {},
        };
      renderNavigation();
      for (const name of [
        "Build",
        "Fleet",
        "Agreements",
        "Programs",
        "Insights",
      ]) {
        const button = screen.getByRole("button", { name });
        expect(button).toHaveAccessibleName(name);
        expect(button).toHaveTextContent(seat ? /^$/ : name);
      }
    },
  );
  beforeEach(() => {
    store.dispatch(
      delta({
        scenarioId: 103,
        tutorialStep: 0,
        worldEvents: { active: [], occurrences: [], checkedKeys: [] },
        eventLog: [],
        eventLogReadThroughId: 0,
        multiplayer: undefined,
      }),
    );
  });

  it("keeps Build out of the dock when the map provides it separately", () => {
    renderNavigation(jest.fn(), false);
    expect(
      screen.queryByRole("button", { name: "Build" }),
    ).not.toBeInTheDocument();
    for (const name of ["Fleet", "Agreements", "Programs"])
      expect(screen.getByRole("button", { name })).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Map" }),
    ).not.toBeInTheDocument();
  });

  it("keeps an emergency alert after reading events and resuming until the last emergency ends", () => {
    const minute = store.getState().game.date.minute;
    const emergency: ActiveWorldEventType = {
      key: "wildfire",
      definitionId: "wildfire",
      startsMinute: minute,
      endsMinute: minute + 10,
      importance: "CRITICAL",
      attributes: {},
      effects: {},
    };
    store.dispatch(
      delta({
        speed: "PAUSED",
        worldEvents: {
          active: [
            emergency,
            { ...emergency, key: "other", endsMinute: minute + 20 },
          ],
          occurrences: [],
          checkedKeys: [],
        },
        eventLog: [
          { id: 1, kind: "WORLD_EVENT", label: "Now", message: "Wildfire" },
        ],
      }),
    );
    renderNavigation();
    const events = screen.getByRole("button", { name: "Events" });
    expect(events).toHaveAccessibleDescription(/Ongoing emergency/);
    expect(events).toHaveAttribute("data-emergency", "true");
    expect(within(events).getByLabelText("Forecast")).toBeVisible();
    act(() => {
      store.dispatch(markEventsRead());
      store.dispatch(delta({ speed: "NORMAL" }));
    });
    expect(events).toHaveAccessibleDescription("Ongoing emergency");
    for (const elapsed of [10, 19]) {
      act(() =>
        store.dispatch(
          delta({
            date: { ...store.getState().game.date, minute: minute + elapsed },
          }),
        ),
      );
      expect(events).toHaveAttribute("data-emergency", "true");
      expect(within(events).getByLabelText("Forecast")).toBeVisible();
    }
    act(() =>
      store.dispatch(
        delta({ date: { ...store.getState().game.date, minute: minute + 20 } }),
      ),
    );
    expect(screen.getByRole("button", { name: "Events" })).toHaveAttribute(
      "data-emergency",
      "false",
    );
    expect(events).not.toHaveAccessibleDescription();
  });

  it("keeps header history reachable after emergency and unread status clear", () => {
    const minute = store.getState().game.date.minute;
    store.dispatch(
      delta({
        eventLog: [
          { id: 1, kind: "WORLD_EVENT", label: "Now", message: "Wildfire" },
        ],
        worldEvents: {
          active: [
            {
              key: "wildfire",
              definitionId: "wildfire",
              startsMinute: minute,
              endsMinute: minute + 10,
              importance: "CRITICAL",
              attributes: {},
              effects: {},
            },
          ],
          occurrences: [],
          checkedKeys: [],
        },
      }),
    );
    const onToggle = jest.fn();
    renderNavigation(onToggle);
    const status = screen.getByRole("button", { name: "Events" });
    expect(status).toHaveAccessibleDescription(
      "Ongoing emergency Unread events",
    );
    expect(status).toHaveAttribute("aria-keyshortcuts", "E");
    fireEvent.click(status);
    expect(onToggle).toHaveBeenCalledWith("EVENTS");
    act(() => store.dispatch(markEventsRead()));
    expect(status).toHaveAccessibleDescription("Ongoing emergency");
    act(() => status.focus());
    act(() =>
      store.dispatch(
        delta({ date: { ...store.getState().game.date, minute: minute + 10 } }),
      ),
    );
    expect(status).toHaveFocus();
    expect(status).not.toHaveAccessibleDescription();
    expect(status).toBeVisible();
  });

  it.each(["NOTABLE", "future", "expired"])(
    "does not mark %s events as ongoing emergencies",
    (kind) => {
      const minute = store.getState().game.date.minute;
      store.dispatch(
        delta({
          worldEvents: {
            active: [
              {
                key: kind,
                definitionId: kind,
                startsMinute: minute + (kind === "future" ? 1 : 0),
                endsMinute: minute + (kind === "expired" ? 0 : 10),
                importance: kind === "NOTABLE" ? "NOTABLE" : "CRITICAL",
                attributes: {},
                effects: {},
              },
            ],
            occurrences: [],
            checkedKeys: [],
          },
          eventLog: [
            { id: 1, kind: "WORLD_EVENT", label: "Now", message: "Update" },
          ],
        }),
      );
      renderNavigation();
      expect(screen.getByRole("button", { name: "Events" })).toHaveAttribute(
        "data-emergency",
        "false",
      );
      expect(
        screen.getByRole("button", { name: "Events" }),
      ).toHaveAccessibleDescription("Unread events");
    },
  );
  it("keeps five labeled actions in the dock and history and scenario in the header", () => {
    renderNavigation();

    const dock = screen.getByRole("navigation", { name: "Game actions" });
    expect(dock).toBeVisible();
    expect(
      within(dock)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Fleet", "Build", "Agreements", "Programs", "Insights"]);
    const header = screen.getByRole("group", { name: "Game status tools" });
    for (const name of ["Events", "Scenario"])
      expect(within(header).getByRole("button", { name })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Facilities" })).toBeNull();
  });

  it("toggles the same event notice but visits a new one in the open panel", () => {
    const game = createGame({ scenarioId: 101, seed: 263 });
    const onToggle = jest.fn();
    const showEvidence = (target: EvidenceTargetType) => {
      store.dispatch(openEvidence(target));
      // EventLog consumes the request when it focuses the card.
      store.dispatch(acknowledgeEvidence(store.getState().ui.evidenceRequest!));
    };
    const onEvidence = jest.fn(showEvidence);
    const summary = (key: string, open: boolean) => (
      <Provider store={store}>
        <MissionSummary
          game={game}
          headerTools={{ openTools: open ? ["EVENTS"] : [], onToggle }}
          activeEvents={[
            {
              key,
              title: "Wildfire",
              throughLabel: "through March",
              importance: "CRITICAL",
              count: 1,
            },
          ]}
          onEvidence={onEvidence}
        />
      </Provider>
    );
    const view = render(summary("first", false));
    const events = screen.getByRole("button", { name: "Events" });
    fireEvent.click(events);
    expect(onEvidence).toHaveBeenCalledWith({
      card: "EVENTS",
      eventKey: "first",
    });
    view.rerender(summary("first", true));
    fireEvent.click(events);
    expect(onToggle).toHaveBeenCalledWith("EVENTS");
    expect(onEvidence).toHaveBeenCalledTimes(1);

    view.rerender(summary("first", false));
    fireEvent.click(events);
    view.rerender(summary("first", true));
    act(() => showEvidence({ card: "EVENTS", eventKey: "toast", eventId: 9 }));
    fireEvent.click(events);
    expect(store.getState().card.storyTarget).toEqual({
      card: "EVENTS",
      eventKey: "first",
    });
    expect(onToggle).toHaveBeenCalledTimes(1);
    fireEvent.click(events);
    expect(onToggle).toHaveBeenCalledTimes(2);

    view.rerender(summary("first", false));
    fireEvent.click(events);
    view.rerender(summary("second", true));
    fireEvent.click(events);
    expect(onEvidence).toHaveBeenLastCalledWith({
      card: "EVENTS",
      eventKey: "second",
    });
    expect(onToggle).toHaveBeenCalledTimes(2);
  });

  it("keeps one calendar as the notice clears and puts the countdown inside Scenario", () => {
    const game = createGame({ scenarioId: 101, seed: 263 });
    const onToggle = jest.fn();
    const onEvidence = jest.fn();
    const summary = (active: boolean) => (
      <Provider store={store}>
        <MissionSummary
          game={game}
          headerTools={{ openTools: [], onToggle }}
          activeEvents={
            active
              ? [
                  {
                    key: "fire",
                    title: "Wildfire",
                    throughLabel: "through March",
                    importance: "CRITICAL",
                    count: 1,
                  },
                ]
              : []
          }
          onEvidence={onEvidence}
        />
      </Provider>
    );
    const view = render(summary(true));
    const events = screen.getByRole("button", { name: "Events" });
    const scenario = screen.getByRole("button", { name: "Scenario" });
    expect(screen.getAllByRole("button")).toEqual([events, scenario]);
    expect(within(events).getByLabelText("Forecast")).toBeVisible();
    fireEvent.click(within(events).getByText("Active: Wildfire"));
    expect(onEvidence).toHaveBeenCalledWith({
      card: "EVENTS",
      eventKey: "fire",
    });
    expect(within(scenario).getByLabelText("Goal")).toBeVisible();
    expect(scenario).toHaveAccessibleDescription(/months left/);
    fireEvent.click(within(scenario).getByText(/left$/));
    expect(onToggle).toHaveBeenCalledWith("SCENARIO");
    act(() => events.focus());
    view.rerender(summary(false));
    expect(events).toHaveFocus();
    expect(events).toHaveTextContent(/^$/);
    fireEvent.click(events);
    expect(onToggle).toHaveBeenLastCalledWith("EVENTS");
  });

  it("opens the scenario as a tool like the others", () => {
    const onToggle = jest.fn();
    store.dispatch(delta({ scenarioId: 103 }));
    renderNavigation(onToggle);
    const scenario = screen.getByRole("button", { name: "Scenario" });
    expect(scenario).toHaveAttribute("aria-keyshortcuts", "S");
    fireEvent.click(scenario);
    expect(onToggle).toHaveBeenCalledWith("SCENARIO");
  });

  it.each<[number, number, string[]]>([
    [1, 0, ["Fleet"]],
    [2, 0, ["Fleet"]],
    [4, 0, ["Fleet", "Insights"]],
    [4, 3, ["Fleet", "Insights"]],
    [4, 4, ["Fleet", "Programs", "Insights"]],
    [3, 0, ["Fleet", "Programs", "Insights"]],
    [5, 0, ["Fleet", "Programs", "Insights"]],
    [112, 0, ["Fleet", "Agreements", "Programs", "Insights", "Events"]],
    [112, 4, ["Fleet", "Agreements", "Programs", "Insights", "Events"]],
  ])(
    "shows only taught actions in tutorial %s step %s",
    (scenarioId, tutorialStep, actions) => {
      store.dispatch(
        delta({
          scenarioId,
          tutorialStep,
        }),
      );
      renderNavigation(jest.fn(), false);
      expect(
        screen
          .getAllByRole("button")
          .map((button) => button.getAttribute("aria-label")),
      ).toEqual(actions);
      expect(screen.queryByRole("button", { name: "Scenario" })).toBeNull();
    },
  );

  it("labels hovered and keyboard-focused icons with their shortcut without opening a tool", async () => {
    const onToggle = jest.fn();
    renderNavigation(onToggle);
    const build = screen.getByRole("button", { name: "Build" });
    expect(build).toHaveAttribute("aria-keyshortcuts", "B");
    fireEvent.pointerEnter(build, { pointerType: "mouse" });
    expect(screen.getByRole("tooltip")).toHaveTextContent(/^Build \(B\)$/);
    fireEvent.pointerLeave(build, { pointerType: "mouse" });
    const programs = screen.getByRole("button", { name: "Programs" });
    await act(async () => programs.focus());
    expect(
      screen.queryByRole("tooltip", { name: "Programs (P)" }),
    ).not.toBeInTheDocument();
    await act(async () => programs.blur());
    document.documentElement.dataset.keyboardNavigation = "true";
    await act(async () => programs.focus());
    expect(screen.getByRole("tooltip", { name: "Programs (P)" })).toBeVisible();
    expect(onToggle).not.toHaveBeenCalled();
  });

  it("keeps keyboard shortcuts on the dock while a controller is active outside local co-op", async () => {
    renderNavigation();
    const build = screen.getByRole("button", { name: "Build" });
    document.documentElement.dataset.controllerInput = "true";
    act(() => updateInputPresentation({ active: true, connected: true }));
    await act(async () => build.focus());
    expect(screen.getByRole("tooltip")).toHaveTextContent(/^Build \(B\)$/);
    delete document.documentElement.dataset.controllerInput;
    act(() => updateInputPresentation({ active: false }));
  });

  it("keeps dock help free of keyboard prompts for a local co-op controller", async () => {
    window.electrifyCouch = {
      role: "seat",
      seatId: "local-p1",
      getGeneration: () => 1,
      ready: async () => {},
      onMessage: () => () => {},
      post: () => {},
    };
    renderNavigation();
    const build = screen.getByRole("button", { name: "Build" });
    document.documentElement.dataset.controllerInput = "true";
    act(() => updateInputPresentation({ active: true, connected: true }));
    await act(async () => build.focus());
    expect(screen.getByRole("tooltip")).toHaveTextContent(/^Build$/);
    delete document.documentElement.dataset.controllerInput;
    delete window.electrifyCouch;
    act(() => updateInputPresentation({ active: false }));
  });

  it("guards touch moves only on the current header during a held Events preview", () => {
    jest.useFakeTimers();
    store.dispatch(delta({ scenarioId: 1 }));
    const { unmount } = renderNavigation();
    expect(screen.queryByRole("button", { name: "Events" })).toBeNull();

    const showEvents = () => {
      act(() => {
        store.dispatch(delta({ scenarioId: 112 }));
      });
      const events = screen.getByRole("button", { name: "Events" });
      document.elementFromPoint = () => events;
      return screen.getByRole("group", { name: "Game status tools" });
    };
    const movePrevented = (header: HTMLElement) => {
      const move = new Event("touchmove", { cancelable: true });
      fireEvent(header, move);
      return move.defaultPrevented;
    };
    const header = showEvents();
    fireEvent.pointerDown(header);
    expect(movePrevented(header)).toBe(false);
    act(() => jest.advanceTimersByTime(500));
    expect(movePrevented(header)).toBe(true);

    act(() => {
      store.dispatch(delta({ scenarioId: 1 }));
    });
    const replacement = showEvents();
    expect(movePrevented(replacement)).toBe(false);
    fireEvent.pointerDown(replacement);
    act(() => jest.advanceTimersByTime(500));
    expect(movePrevented(header)).toBe(false);
    expect(movePrevented(replacement)).toBe(true);
    unmount();
    expect(movePrevented(replacement)).toBe(false);
  });

  it("previews labels after holding the dock padding and scrubbing, without activating on release", () => {
    jest.useFakeTimers();
    const onToggle = jest.fn();
    renderNavigation(onToggle);
    const dock = screen.getByRole("navigation");
    const build = screen.getByRole("button", { name: "Build" });
    const insights = screen.getByRole("button", { name: "Insights" });
    const hitTest = jest.fn().mockReturnValue(dock);
    document.elementFromPoint = hitTest;
    fireEvent.pointerDown(dock, { clientX: 10, clientY: 10 });
    act(() => jest.advanceTimersByTime(600));
    expect(screen.queryByRole("tooltip")).toBeNull();
    // eslint-disable-next-line testing-library/no-node-access -- Hit the nested icon to exercise event delegation.
    const buildIcon = build.querySelector("svg");
    expect(buildIcon).toBeVisible();
    hitTest.mockReturnValue(buildIcon);
    fireEvent.pointerMove(dock, { clientX: 30, clientY: 30 });
    // A touch preview names the tool alone: there may be no keyboard to press it on.
    expect(screen.getByRole("tooltip")).toHaveTextContent(/^Build$/);
    // Native touch capture transfers from the original button to the dock.
    fireEvent.lostPointerCapture(build);
    hitTest.mockReturnValue(insights);
    fireEvent.pointerMove(dock, { clientX: 180, clientY: 30 });
    act(() => jest.advanceTimersByTime(300));
    expect(screen.getByRole("tooltip")).toHaveTextContent("Insights");
    fireEvent.pointerUp(insights);
    fireEvent.click(insights, { detail: 1 });
    act(() => jest.advanceTimersByTime(300));
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(onToggle).not.toHaveBeenCalled();
    // The next ordinary tap still activates immediately.
    fireEvent.pointerDown(build);
    fireEvent.pointerUp(build);
    fireEvent.click(build, { detail: 1 });
    expect(onToggle).toHaveBeenCalledWith("BUILD_GENERATORS");
  });

  it.each(["pointerUp", "pointerCancel", "pointerMove"] as const)(
    "cancels a pending hold on %s",
    (event) => {
      jest.useFakeTimers();
      renderNavigation();
      const dock = screen.getByRole("navigation");
      document.elementFromPoint = jest
        .fn()
        .mockReturnValue(screen.getByRole("button", { name: "Build" }));
      fireEvent.pointerDown(dock, { clientX: 10, clientY: 10 });
      fireEvent[event](dock, { clientX: 40, clientY: 10 });
      act(() => jest.advanceTimersByTime(1000));
      expect(screen.queryByRole("tooltip")).toBeNull();
    },
  );

  it("exposes the open panels and toggles a dock tool", () => {
    const onToggle = jest.fn();
    render(
      <Provider store={store}>
        <Navigation openTools={["INSIGHTS"]} showMapBuild onToggle={onToggle} />
      </Provider>,
    );
    const insights = screen.getByRole("button", { name: "Insights" });
    expect(insights).toHaveAttribute("aria-expanded", "true");
    expect(insights).toHaveAttribute("aria-controls", "tool-INSIGHTS");
    insights.click();
    expect(onToggle).toHaveBeenCalledWith("INSIGHTS");
  });
});
