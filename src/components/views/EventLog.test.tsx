import * as React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { store } from "../../Store";
import { focusEvidence } from "../../helpers/Evidence";
import { requestEvidence } from "../../reducers/UI";
import EventLog from "./EventLog";
import * as Globals from "../../Globals";
import { createGame } from "../../testing/Simulator";

jest.mock("../base/GameCard", () => (props: { children: React.ReactNode }) => (
  <div>{props.children}</div>
));

// Actionable cards put their styles on the button inside the list item.
function flashedCards() {
  return [
    ...screen.getAllByRole("listitem"),
    ...screen.queryAllByRole("button"),
  ].filter((card) => card.classList.contains("eventLogFlash"));
}

describe("EventLog", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => jest.restoreAllMocks());
  it("reaches the new upcoming event while the previous announcement still has focus", () => {
    jest.spyOn(Globals, "isPaneLayout").mockReturnValue(true);
    const first = {
      key: "first",
      title: "Fuel supply change",
      message: "Fuel prices will rise.",
      label: "Feb 2025",
    };
    const second = {
      key: "second",
      title: "A new load",
      message: "Demand will rise.",
      label: "Mar 2025",
    };
    const props = {
      game: createGame({ scenarioId: 111 }),
      events: [],
      onOpen: jest.fn(),
      onSelect: jest.fn(),
      onEvidence: jest.fn(),
      onEvidenceReady: jest.fn(),
    };
    const view = render(
      <EventLog
        {...props}
        upcoming={[first, second]}
        evidenceRequest={{
          id: 0,
          runId: 0,
          target: { card: "EVENTS", eventKey: first.key },
        }}
      />,
    );
    const focused = screen.getByRole("button", { name: /Fuel supply change/ });
    act(() => focused.focus());
    expect(focused).toHaveClass("eventLogFlash");
    view.rerender(
      <EventLog {...props} ongoing={[first]} upcoming={[second]} />,
    );
    expect(focused).toHaveFocus();
    expect(focused).toHaveClass("eventLogFlash");
    expect(flashedCards()).toEqual([focused]);
    const request = {
      id: 1,
      runId: 0,
      target: { card: "EVENTS", eventKey: second.key } as const,
    };
    view.rerender(
      <EventLog {...props} upcoming={[second]} evidenceRequest={request} />,
    );
    expect(focused).toHaveFocus();
    fireEvent.click(focused);
    expect(props.onEvidence).toHaveBeenCalledWith({
      card: "INSIGHTS",
      eventKey: first.key,
    });
    const next = screen.getByRole("button", { name: /A new load/ });
    expect(props.onEvidenceReady).toHaveBeenCalledWith(request, next);
    fireEvent.pointerOver(next);
    expect(focused).toHaveFocus();
    act(() => next.focus());
    expect(focused).not.toBeInTheDocument();
    expect(next).toHaveFocus();
    fireEvent.click(next);
    expect(props.onEvidence).toHaveBeenLastCalledWith({
      card: "INSIGHTS",
      eventKey: second.key,
    });
  });

  it("keeps all announcements above history without duplicates and targets it for evidence", () => {
    jest.spyOn(Globals, "isPaneLayout").mockReturnValue(true);
    const onEvidenceReady = jest.fn();
    const passed = {
      game: createGame({ scenarioId: 111 }),
      upcoming: Array.from({ length: 4 }, (_, index) => ({
        key: `future:${index}`,
        label: "Expected next year",
        title: `Future announcement ${index + 1}`,
        message: "A scheduled change will affect operations.",
      })),
      ongoing: [
        {
          key: "story:111:wildfire-intertie:outage",
          label: "Through Feb 2025",
          title: "Wildfire emergency",
          message: "Safety shutoffs remain active.",
        },
      ],
      events: [
        {
          id: 1,
          kind: "BUILD" as const,
          label: "Jan 2024",
          message: "A recorded build.",
        },
      ],
      onOpen: jest.fn(),
      onSelect: jest.fn(),
      onEvidenceReady,
    };
    const view = render(<EventLog {...passed} />);
    expect(screen.getByText("A recorded build.")).toBeVisible();
    const history = screen.getByRole("region", { name: "Event history" });
    expect(within(history).queryByText(/Future announcement/)).toBeNull();
    expect(screen.getAllByText(/Future announcement/)).toHaveLength(4);
    // Every announcement shares the one Upcoming section.
    const upcoming = screen.getByRole("region", {
      name: /^Upcoming events$/,
    });
    expect(upcoming).toBeVisible();
    expect(within(upcoming).getAllByText(/Future announcement/)).toHaveLength(
      4,
    );
    expect(
      screen.queryByRole("region", {
        name: /^More upcoming events$/,
      }),
    ).toBeNull();
    // The top bar owns the live grid state; the rail keeps only what it adds.
    expect(screen.queryByRole("heading", { name: "Right now" })).toBeNull();
    expect(screen.queryByText(/Projects & outcomes/)).toBeNull();
    expect(screen.getAllByText("Wildfire emergency")).toHaveLength(1);
    expect(
      screen
        .getByText("Ongoing events")
        .compareDocumentPosition(
          screen.getByRole("heading", { name: "Upcoming events" }),
        ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const request = { id: 1, runId: 0, target: { card: "EVENTS" as const } };
    view.rerender(<EventLog {...passed} evidenceRequest={request} />);
    expect(screen.getByText("A recorded build.")).toBeVisible();
    expect(onEvidenceReady).toHaveBeenCalledWith(
      request,
      expect.any(HTMLElement),
    );
    expect(onEvidenceReady.mock.calls[0][1]).toBe(history);
    expect(passed.onOpen).toHaveBeenCalledTimes(1);
  });
  it("retains an empty selection across remounts and restores all on request", async () => {
    const user = userEvent.setup();
    const props = {
      events: [
        {
          id: 1,
          kind: "BUILD" as const,
          label: "Jan 2024",
          message: "Built a plant.",
        },
      ],
      onOpen: jest.fn(),
      onSelect: jest.fn(),
    };
    const view = render(<EventLog {...props} />);
    await user.click(
      screen.getByRole("button", { name: "Filter event history, All events" }),
    );
    for (const name of [
      "World events",
      "Blackouts",
      "Projects",
      "Market & finance",
    ]) {
      // Only compute the clicked item's accessible name, not every icon in the menu.
      const matches = screen
        .getAllByRole("menuitemcheckbox")
        .filter((item) => item.textContent === name);
      expect(matches).toHaveLength(1);
      const [filter] = matches;
      expect(filter).toHaveAccessibleName(name);
      expect(filter).toBeChecked();
      await user.click(filter);
      expect(filter).not.toBeChecked();
    }
    await user.click(screen.getByRole("menuitem", { name: "Done" }));
    expect(
      screen.getByText("Select an event type to show its history."),
    ).toBeVisible();
    view.unmount();
    render(<EventLog {...props} />);
    await user.click(
      screen.getByRole("button", {
        name: "Filter event history, No event types selected",
      }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Show all events" }));
    expect(screen.getByText("Built a plant.")).toBeVisible();
  });

  it("reveals blackout history after following its evidence link and keeps saved filters", async () => {
    const user = userEvent.setup();
    jest.spyOn(Globals, "isPaneLayout").mockReturnValue(false);
    const savedFilters = JSON.stringify(["PROJECTS"]);
    localStorage.setItem("eventHistoryFilters", savedFilters);
    const onEvidenceReady = jest.fn();
    const props = {
      events: [
        {
          id: 3,
          kind: "BLACKOUT_OVER" as const,
          label: "Jan",
          message: "Outage cleared.",
        },
        {
          id: 2,
          kind: "BLACKOUT" as const,
          label: "Jan",
          message: "Outage began.",
        },
        {
          id: 1,
          kind: "BUILD" as const,
          label: "Jan",
          message: "Solar built.",
        },
      ],
      onOpen: jest.fn(),
      onSelect: jest.fn(),
      onEvidenceReady,
    };
    const request = {
      id: 1,
      runId: 0,
      target: { card: "EVENTS", history: "BLACKOUTS" } as const,
    };
    const view = render(<EventLog {...props} evidenceRequest={request} />);
    const history = screen.getByRole("region", { name: "Event history" });
    expect(within(history).getByText("Outage began.")).toBeVisible();
    expect(within(history).getByText("Outage cleared.")).toBeVisible();
    expect(within(history).getByText("Solar built.")).toBeVisible();
    expect(onEvidenceReady).toHaveBeenCalledWith(request, history);
    view.rerender(<EventLog {...props} />);
    expect(within(history).getByText("Outage began.")).toBeVisible();
    expect(localStorage.getItem("eventHistoryFilters")).toBe(savedFilters);

    await user.click(
      screen.getByRole("button", {
        name: "Filter event history, Blackouts, Projects",
      }),
    );
    await user.click(
      screen.getByRole("menuitemcheckbox", { name: "Blackouts" }),
    );
    expect(
      within(history).queryByText("Outage began."),
    ).not.toBeInTheDocument();
    expect(localStorage.getItem("eventHistoryFilters")).toBe(savedFilters);

    view.unmount();
    render(<EventLog {...props} />);
    expect(screen.queryByText("Outage began.")).not.toBeInTheDocument();
    expect(screen.getByText("Solar built.")).toBeVisible();
  });

  it("ignores a malformed saved filter preference", () => {
    localStorage.setItem(
      "eventHistoryFilters",
      JSON.stringify({ broken: true }),
    );
    render(<EventLog events={[]} onOpen={jest.fn()} onSelect={jest.fn()} />);
    expect(
      screen.getByRole("button", { name: "Filter event history, All events" }),
    ).toBeVisible();
  });
  it("marks events read without returning the dispatched action as an effect cleanup", () => {
    const dispatchedAction = { type: "game/markEventsRead" };
    const onOpen = jest.fn(() => dispatchedAction) as unknown as () => void;
    const view = render(
      <React.StrictMode>
        <EventLog events={[]} onOpen={onOpen} onSelect={jest.fn()} />
      </React.StrictMode>,
    );

    expect(onOpen).toHaveBeenCalled();
    expect(screen.getByText(/Blackouts, completed builds/)).toBeVisible();
    expect(() => view.unmount()).not.toThrow();
  });

  it("renders authored upcoming phases with timing and a keyboard action", async () => {
    const user = userEvent.setup();
    const onSelect = jest.fn();
    render(
      <EventLog
        events={[]}
        upcoming={[
          {
            key: "story:103:shale-boom:freeze",
            label: "Jan 2014",
            title: "Winter gas squeeze",
            message: "Gas prices and available output will change.",
            concept: "danger",
            importance: "CRITICAL",
            actionTarget: { card: "INSIGHTS", layer: "FUEL_PRICES" },
          },
        ]}
        onOpen={jest.fn()}
        onSelect={onSelect}
      />,
    );

    const row = screen.getByRole("button", { name: /winter gas squeeze/i });
    expect(screen.getByText("Upcoming events")).toBeVisible();
    expect(
      screen.queryByText(/have not happened yet/i),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Event history")).toBeVisible();
    expect(screen.getByText("Jan 2014")).toBeVisible();
    // A real button inside the list item, not a list item playing one
    expect(row.tagName).toBe("BUTTON");
    expect(screen.getAllByRole("listitem").length).toBeGreaterThan(0);
    row.focus();
    await user.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledWith({
      card: "INSIGHTS",
      eventKey: "story:103:shale-boom:freeze",
    });
    expect(screen.queryByText("Critical")).not.toBeInTheDocument();
  });

  it("pins an ongoing emergency above upcoming events and history", () => {
    render(
      <EventLog
        events={[
          {
            id: 1,
            kind: "BUILD",
            label: "Dec 2024",
            message: "Battery project completed.",
          },
        ]}
        ongoing={[
          {
            key: "story:111:wildfire-intertie:outage",
            label: "Through Feb 2025",
            title: "Wildfire emergency",
            message: "Safety shutoffs and restoration work remain active.",
            concept: "danger",
            importance: "CRITICAL",
            actionTarget: { card: "FACILITIES", view: "FLEET" },
          },
        ]}
        upcoming={[
          {
            key: "next",
            label: "Expected Mar 2025",
            message: "Restoration review.",
          },
        ]}
        onOpen={jest.fn()}
        onSelect={jest.fn()}
      />,
    );

    expect(screen.getByText("Ongoing events")).toBeVisible();
    expect(screen.getByText("Wildfire emergency")).toBeVisible();
    expect(screen.getByText("Through Feb 2025")).toBeVisible();
    expect(screen.getByText("Upcoming events")).toBeVisible();
    expect(screen.getByText("Event history")).toBeVisible();
  });

  it("filters event history into useful event groups", async () => {
    const user = userEvent.setup();
    render(
      <EventLog
        events={[
          {
            id: 1,
            kind: "WORLD_EVENT",
            label: "Jan 2024",
            message: "A scenario event happened.",
          },
          {
            id: 2,
            kind: "BLACKOUT",
            label: "Feb 2024",
            message: "A blackout started.",
          },
          {
            id: 3,
            kind: "BUILD",
            label: "Mar 2024",
            message: "A solar project started.",
          },
          {
            id: 4,
            kind: "LOAN",
            label: "Apr 2024",
            message: "A loan was issued.",
          },
          {
            id: 5,
            kind: "FUEL_PRICE",
            label: "May 2024",
            message: "Gas became more expensive.",
          },
        ]}
        upcoming={[
          {
            key: "next",
            label: "Jun 2024",
            message: "An upcoming event remains visible.",
          },
        ]}
        onOpen={jest.fn()}
        onSelect={jest.fn()}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Filter event history, All events" }),
    );
    await user.click(
      screen.getByRole("menuitemcheckbox", { name: "Blackouts" }),
    );
    await user.click(
      screen.getByRole("menuitemcheckbox", { name: "Market & finance" }),
    );
    expect(
      screen.getByRole("menuitemcheckbox", { name: "World events" }),
    ).toBeChecked();
    expect(
      screen.getByRole("menuitemcheckbox", { name: "Projects" }),
    ).toBeChecked();
    expect(
      screen.getByRole("menuitemcheckbox", { name: "Blackouts" }),
    ).not.toBeChecked();
    expect(screen.getByText("A scenario event happened.")).toBeVisible();
    expect(screen.getByText("A solar project started.")).toBeVisible();
    expect(screen.queryByText("A blackout started.")).toBeNull();
    expect(screen.queryByText("A loan was issued.")).toBeNull();
    expect(
      screen.getByText("An upcoming event remains visible."),
    ).toBeVisible();
    await user.click(screen.getByRole("menuitem", { name: "Done" }));
    await user.click(
      screen.getByRole("button", {
        name: "Filter event history, World events, Projects",
      }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Show all events" }));
    expect(screen.getByText("A blackout started.")).toBeVisible();
    expect(screen.getByText("A loan was issued.")).toBeVisible();
  });

  it("explains when the selected event group is empty", async () => {
    const user = userEvent.setup();
    render(
      <EventLog
        events={[
          {
            id: 1,
            kind: "WORLD_EVENT",
            label: "Jan 2024",
            message: "A scenario event happened.",
          },
        ]}
        onOpen={jest.fn()}
        onSelect={jest.fn()}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Filter event history, All events" }),
    );
    for (const name of ["World events", "Blackouts", "Market & finance"]) {
      await user.click(screen.getByRole("menuitemcheckbox", { name }));
    }

    await user.click(screen.getByRole("menuitem", { name: "Done" }));
    expect(screen.getByText("No project events yet.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Show all events" }));
    expect(screen.getByText("A scenario event happened.")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Filter event history, All events" }),
    ).toHaveFocus();
  });

  it.each([undefined, "expired"])(
    "focuses and flashes filtered history with event key %s",
    (eventKey) => {
      localStorage.setItem("eventHistoryFilters", '["PROJECTS"]');
      const onEvidenceReady = jest.fn();
      const props = {
        events: [
          {
            id: 9,
            kind: "WORLD_EVENT" as const,
            label: "Jun 2026",
            message: "Demand is higher during the heatwave.",
          },
          {
            id: 8,
            kind: "WORLD_EVENT" as const,
            label: "May 2026",
            message: "Forecast updated.",
          },
        ],
        onOpen: jest.fn(),
        onSelect: jest.fn(),
        onEvidenceReady,
      };
      const request = {
        id: 1,
        runId: 0,
        target: { card: "EVENTS", eventId: 9, eventKey } as const,
      };
      const view = render(<EventLog {...props} evidenceRequest={request} />);
      const row = within(
        screen.getByRole("region", { name: "Event history" }),
      ).getByRole("listitem");
      expect(row).toHaveTextContent("Demand is higher during the heatwave.");
      expect(row).toBeVisible();
      expect(onEvidenceReady).toHaveBeenCalledWith(request, row);
      expect(row).toHaveClass("eventLogFlash");
      view.rerender(<EventLog {...props} />);
      expect(row).toBeVisible();
      expect(screen.queryByText("Forecast updated.")).not.toBeInTheDocument();
      expect(localStorage.getItem("eventHistoryFilters")).toBe('["PROJECTS"]');
    },
  );

  it("focuses the history region when the requested entry is gone", () => {
    localStorage.setItem("eventHistoryFilters", '["PROJECTS"]');
    const event = {
      id: 8,
      kind: "WORLD_EVENT" as const,
      label: "May 2026",
      message: "Forecast updated.",
    };
    const props = {
      events: [event],
      onOpen: jest.fn(),
      onSelect: jest.fn(),
      onEvidenceReady: (...args: Parameters<typeof focusEvidence>) =>
        store.dispatch(focusEvidence(...args)),
    };
    const request = (eventId: number) => {
      store.dispatch(requestEvidence({ card: "EVENTS", eventId }));
      return store.getState().ui.evidenceRequest;
    };
    const view = render(<EventLog {...props} evidenceRequest={request(8)} />);
    expect(screen.getByRole("listitem")).toHaveFocus();
    view.rerender(<EventLog {...props} evidenceRequest={request(9)} />);
    expect(store.getState().ui.evidenceRequest).toBeUndefined();
    expect(screen.getByRole("region", { name: "Event history" })).toHaveFocus();
  });

  it("groups weather hazards with world events", async () => {
    const user = userEvent.setup();
    render(
      <EventLog
        events={[
          {
            id: 1,
            kind: "BUILD",
            label: "Jan 2024",
            message: "Built a solar farm.",
          },
        ]}
        onOpen={jest.fn()}
        onSelect={jest.fn()}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Filter event history, All events" }),
    );
    for (const name of ["Projects", "Blackouts", "Market & finance"]) {
      await user.click(screen.getByRole("menuitemcheckbox", { name }));
    }

    expect(screen.getByText("No world or weather events yet.")).toBeVisible();
    expect(screen.queryByText("Built a solar farm.")).toBeNull();
  });

  it.each(["ongoing", "upcoming", "history"] as const)(
    "renews the %s flash without replacing focus",
    (section) => {
      jest.useFakeTimers();
      try {
        const event = {
          key: "storm",
          title: "Storm",
          label: "Feb 2025",
          message: "Storm damage.",
        };
        const props = {
          ongoing: section === "ongoing" ? [event] : [],
          upcoming: section === "upcoming" ? [event] : [],
          events: [
            {
              id: 0,
              kind: "WORLD_EVENT" as const,
              label: event.label,
              message: event.message,
            },
          ],
          onOpen: jest.fn(),
          onSelect: jest.fn(),
          onEvidenceReady: jest.fn(),
        };
        const request = {
          id: 1,
          runId: 0,
          target: { card: "EVENTS" as const, eventKey: event.key, eventId: 0 },
        };
        const view = render(<EventLog {...props} evidenceRequest={request} />);
        const history = within(
          screen.getByRole("region", { name: "Event history" }),
        ).getByRole("listitem");
        expect(history).toHaveAttribute("data-event-id", "0");
        const row =
          section === "history"
            ? history
            : section === "upcoming"
              ? screen.getByRole("button", { name: /Storm/ })
              : within(
                  screen.getByRole("region", { name: "Ongoing events" }),
                ).getByRole("listitem");
        expect(props.onEvidenceReady).toHaveBeenCalledWith(request, row);
        expect(flashedCards()).toEqual([row]);
        act(() => row.focus());
        act(() => {
          jest.advanceTimersByTime(1400);
        });
        view.rerender(
          <EventLog {...props} evidenceRequest={{ ...request, id: 2 }} />,
        );
        expect(row).toHaveFocus();
        act(() => {
          jest.advanceTimersByTime(200);
        });
        expect(row).toHaveClass("eventLogFlash");
        act(() => {
          jest.advanceTimersByTime(1400);
        });
        expect(row).not.toHaveClass("eventLogFlash");
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it("flashes the announced event it jumps to and settles after the pulse", () => {
    jest.useFakeTimers();
    jest.spyOn(Globals, "isPaneLayout").mockReturnValue(false);
    const request = {
      id: 1,
      runId: 0,
      target: { card: "EVENTS", eventKey: "story:111:wildfire" } as const,
    };
    const view = render(
      <EventLog
        game={createGame({ scenarioId: 111 })}
        events={[]}
        onOpen={jest.fn()}
        onSelect={jest.fn()}
        onEvidence={jest.fn()}
        onEvidenceReady={jest.fn()}
        upcoming={[
          {
            key: "story:111:wildfire",
            label: "Feb 2025",
            title: "Wildfire emergency",
            message: "Safety shutoffs remain active.",
          },
        ]}
        evidenceRequest={request}
      />,
    );
    expect(
      screen.getByRole("button", { name: /Wildfire emergency/ }),
    ).toHaveClass("eventLogFlash");
    act(() => {
      jest.advanceTimersByTime(1600);
    });
    expect(
      screen.getByRole("button", { name: /Wildfire emergency/ }),
    ).not.toHaveClass("eventLogFlash");
    view.unmount();
    jest.useRealTimers();
  });

  it("flashes the history entry it jumps to", () => {
    jest.useFakeTimers();
    const request = {
      id: 1,
      runId: 0,
      target: { card: "EVENTS", eventId: 9 } as const,
    };
    render(
      <EventLog
        game={createGame({ scenarioId: 111 })}
        events={[
          {
            id: 9,
            kind: "WORLD_EVENT" as const,
            label: "Jun 2026",
            message: "Demand is higher during the heatwave.",
          },
        ]}
        onOpen={jest.fn()}
        onSelect={jest.fn()}
        onEvidence={jest.fn()}
        onEvidenceReady={jest.fn()}
        evidenceRequest={request}
      />,
    );
    const history = screen.getByRole("region", { name: "Event history" });
    expect(within(history).getByRole("listitem")).toHaveClass("eventLogFlash");
    act(() => {
      jest.advanceTimersByTime(1600);
    });
    expect(within(history).getByRole("listitem")).not.toHaveClass(
      "eventLogFlash",
    );
  });
});
