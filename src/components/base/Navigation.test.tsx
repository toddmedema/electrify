import * as React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { Provider } from "react-redux";
import { store } from "../../Store";
import { delta, markEventsRead } from "../../reducers/Game";
import {
  ActiveWorldEventType,
  GameType,
  TransmissionProjectType,
} from "../../Types";
import Navigation, { MapEventStatus } from "./Navigation";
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
    "keeps accessible icon-only actions (couch: %s)",
    (couch) => {
      if (couch)
        window.electrifyCouch = {
          role: "seat",
          seatId: "local-p1",
          getGeneration: () => 1,
          ready: async () => {},
          onMessage: () => () => {},
          post: () => {},
        };
      renderNavigation();
      for (const name of ["Build", "Programs", "Insights"]) {
        const button = screen.getByRole("button", { name });
        expect(button).toHaveAccessibleName(name);
        expect(button).not.toHaveTextContent(name);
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
    for (const name of ["Fleet", "Trade", "Programs"])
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
    expect(screen.getByTestId("events-emergency-icon")).toBeVisible();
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
      expect(screen.getByTestId("events-emergency-icon")).toBeVisible();
    }
    act(() =>
      store.dispatch(
        delta({ date: { ...store.getState().game.date, minute: minute + 20 } }),
      ),
    );
    expect(screen.queryByTestId("events-emergency-icon")).toBeNull();
    expect(events).not.toHaveAccessibleDescription();
  });

  it("shows desktop map event status in the header while keeping Events in the dock", () => {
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
    render(
      <Provider store={store}>
        <MapEventStatus open={false} onToggle={onToggle} />
        <Navigation
          openTools={[]}
          showMapBuild
          showEventStatus={false}
          onToggle={onToggle}
        />
      </Provider>,
    );
    const status = screen.getByRole("button", {
      name: "Ongoing emergency, unread events",
    });
    const events = screen.getByRole("button", { name: "Events" });
    expect(events).not.toHaveAccessibleDescription();
    fireEvent.click(status);
    expect(onToggle).toHaveBeenCalledWith("EVENTS");
    act(() => store.dispatch(markEventsRead()));
    expect(status).toHaveAccessibleName("Ongoing emergency");
    act(() => status.focus());
    act(() =>
      store.dispatch(
        delta({ date: { ...store.getState().game.date, minute: minute + 10 } }),
      ),
    );
    expect(status).toHaveFocus();
    expect(status).toHaveAccessibleName("Event history");
    act(() => events.focus());
    expect(status).not.toBeInTheDocument();
    expect(events).toBeVisible();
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
      expect(screen.queryByTestId("events-emergency-icon")).toBeNull();
      expect(
        screen.getByRole("button", { name: "Events" }),
      ).toHaveAccessibleDescription("Unread events");
    },
  );
  it("dots Trade while a neighbor's connection proposal awaits review", () => {
    type Peer = NonNullable<
      NonNullable<GameType["multiplayer"]>["peers"]
    >[number];
    const peer = (update: Partial<Peer> = {}): Peer => ({
      id: "1",
      name: "Player 1",
      locationId: "SF",
      corridor: {} as TransmissionProjectType,
      ...update,
    });
    store.dispatch(delta({ multiplayer: { seat: "0", peers: [peer()] } }));
    renderNavigation();
    const trade = screen.getByRole("button", { name: "Trade" });
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();
    expect(trade).not.toHaveAccessibleDescription();
    // eslint-disable-next-line testing-library/no-node-access -- the MUI dot badge has no role, text, or testid.
    const badge = () => trade.querySelector(".MuiBadge-badge");
    expect(badge()).toHaveClass("MuiBadge-invisible");

    act(() => {
      store.dispatch(
        delta({
          multiplayer: {
            seat: "0",
            peers: [peer({ connectionRequestedBy: "Player 1" })],
          },
        }),
      );
    });
    expect(status).toHaveTextContent("A connection to review");
    expect(trade).toHaveAccessibleDescription("A connection to review");
    expect(badge()).not.toHaveClass("MuiBadge-invisible");

    // Our own proposal waits on the neighbor, not us.
    act(() => {
      store.dispatch(
        delta({
          multiplayer: {
            seat: "0",
            peers: [
              peer({
                connectionRequestedBy: "Player 1",
                connectionRequestedBySelf: true,
              }),
            ],
          },
        }),
      );
    });
    expect(status).toBeEmptyDOMElement();
    expect(trade).not.toHaveAccessibleDescription();
    expect(badge()).toHaveClass("MuiBadge-invisible");
  });

  it("lists the map tools in dock order, with Build after Fleet and Events before Scenario", () => {
    renderNavigation();

    const dock = screen.getByRole("navigation", { name: "Game actions" });
    expect(dock).toBeVisible();
    expect(
      within(dock)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual([
      "Fleet",
      "Build",
      "Trade",
      "Programs",
      "Insights",
      "Events",
      "Scenario",
    ]);
    expect(screen.queryByRole("button", { name: "Facilities" })).toBeNull();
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
    [4, 3, ["Fleet", "Programs", "Insights"]],
    [3, 0, ["Fleet", "Programs", "Insights"]],
    [5, 0, ["Fleet", "Programs", "Insights"]],
    [112, 0, ["Fleet", "Trade", "Programs", "Insights", "Events"]],
    [112, 4, ["Fleet", "Trade", "Programs", "Insights", "Events"]],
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

  it("previews labels after holding the dock padding and scrubbing, without activating on release", () => {
    jest.useFakeTimers();
    const onToggle = jest.fn();
    renderNavigation(onToggle);
    const dock = screen.getByRole("navigation");
    const build = screen.getByRole("button", { name: "Build" });
    const events = screen.getByRole("button", { name: "Events" });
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
    hitTest.mockReturnValue(events);
    fireEvent.pointerMove(dock, { clientX: 180, clientY: 30 });
    act(() => jest.advanceTimersByTime(300));
    expect(screen.getByRole("tooltip")).toHaveTextContent("Events");
    fireEvent.pointerUp(events);
    fireEvent.click(events, { detail: 1 });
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
