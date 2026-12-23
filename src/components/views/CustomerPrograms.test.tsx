import { DEFAULT_CUSTOM_SCENARIO } from "../../data/Scenarios";
import * as React from "react";
import {
  act,
  fireEvent,
  isInaccessible,
  render,
  screen,
  within,
} from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import gameReducer from "../../reducers/Game";
import uiReducer from "../../reducers/UI";
import { createGame } from "../../testing/Simulator";
import * as client from "../../helpers/PolicyPreviewClient";
import * as preview from "../../helpers/PolicyPreview";
import { previewPolicy } from "../../helpers/PolicyPreview";
import { ProgramsScreen } from "./CustomerPrograms";
import { PolicyId } from "../../Types";
import { GENERATORS } from "../../data/Facilities";
import { POLICIES, POLICY_IDS } from "../../data/Policies";
import { formatMoneyConcise } from "../../helpers/Format";
import { emptyPolicies, programCustomers } from "../../helpers/Policies";
import { suggestedPolicyStartHour } from "../../helpers/PolicyWindow";

/** The value beside a build-out fact's label, if the fact is shown. */
const fact = (label: string) => {
  const term = screen.queryByText(label, { selector: "dt" });
  if (!term) return undefined;
  expect(term).toHaveRole("term");
  expect(term).toBeVisible();
  expect(isInaccessible(term)).toBe(false);
  // Each div in the description list groups one term with its own definition.
  // eslint-disable-next-line testing-library/no-node-access
  const definition = within(term.parentElement!).getByRole("definition");
  return definition.textContent;
};

jest.mock("../../helpers/PolicyPreviewClient", () => ({
  createPolicyPreviewWorker: jest.fn(),
}));

test("catalog shows only title and status, and starting a program is one explicit decision", () => {
  const game = createGame({ scenarioId: 106 });
  const store = configureStore({
    reducer: { game: gameReducer, ui: uiReducer },
    preloadedState: { game },
  });
  const view = render(
    <Provider store={store}>
      <ProgramsScreen onClose={jest.fn()} />
    </Provider>,
  );
  for (const policy of Object.values(POLICIES))
    expect(screen.queryByText(policy.description)).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Time-of-use tariff · Off" }),
  );
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Daily window")).toHaveValue(
    String(suggestedPolicyStartHour(game)),
  );
  expect(
    screen.getByRole("button", { name: "Turn on next month" }),
  ).toBeDisabled();
  expect(
    store.getState().game.policies?.programs.timeOfUse.pending,
  ).toBeUndefined();
  view.unmount();
});

test("window defaults to the forecast peak and only a fresh preview can schedule a changed window", () => {
  jest.useFakeTimers();
  const workers: Array<{
    onmessage: ((event: { data: unknown }) => void) | null;
    postMessage: jest.Mock;
    terminate: jest.Mock;
  }> = [];
  const stub = jest
    .spyOn(client, "createPolicyPreviewWorker")
    .mockImplementation(() => {
      const worker = {
        onmessage: null,
        postMessage: jest.fn(),
        terminate: jest.fn(),
      };
      workers.push(worker);
      return worker as unknown as Worker;
    });
  const game = createGame({ scenarioId: 106 });
  const store = configureStore({
    reducer: { game: gameReducer, ui: uiReducer },
    preloadedState: { game },
  });
  const view = render(
    <Provider store={store}>
      <ProgramsScreen onClose={jest.fn()} />
    </Provider>,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Time-of-use tariff · Off" }),
  );
  expect(screen.getByLabelText("Daily window")).toHaveValue(
    String(suggestedPolicyStartHour(game)),
  );
  act(() => jest.advanceTimersByTime(250));
  const old = workers[workers.length - 1];
  fireEvent.change(screen.getByLabelText("Daily window"), {
    target: { value: "22" },
  });
  const result = previewPolicy(
    game,
    { id: "timeOfUse", tier: "On", month: 1, startHour: 22 },
    1,
  );
  act(() => old.onmessage!({ data: { result } }));
  const apply = screen.getByRole("button", { name: "Turn on next month" });
  expect(apply).toBeDisabled();
  act(() => jest.advanceTimersByTime(250));
  const worker = workers[workers.length - 1];
  expect(worker.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      change: {
        id: "timeOfUse",
        tier: "On",
        month: 1,
        startHour: 22,
        touIncreasePercent: 30,
      },
    }),
  );
  const slider = screen.getByRole("slider", { name: "TOU rate increase" });
  fireEvent.change(slider, { target: { value: "60" } });
  act(() => worker.onmessage!({ data: { result } }));
  expect(apply).toBeDisabled();
  act(() => jest.advanceTimersByTime(250));
  const latest = workers[workers.length - 1];
  const change = {
    id: "timeOfUse",
    tier: "On",
    month: 1,
    startHour: 22,
    touIncreasePercent: 60,
  } as const;
  expect(latest.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ change }),
  );
  const estimate = previewPolicy(game, change, 1);
  estimate.before.customers = 6600;
  estimate.after.customers = 6521;
  act(() => latest.onmessage!({ data: { result: estimate } }));
  expect(
    screen.getByRole("row", { name: /Customers\/month/ }),
  ).toHaveTextContent("-79 (-1.2%)");
  fireEvent.click(apply);
  expect(
    store.getState().game.policies!.programs.timeOfUse.pending!.startHour,
  ).toBe(22);
  fireEvent.click(
    screen.getByRole("button", {
      name: /^Time-of-use tariff · Off · turns on /,
    }),
  );
  expect(screen.getByLabelText("Daily window")).toHaveValue("22");
  expect(screen.getByRole("slider", { name: "TOU rate increase" })).toHaveValue(
    "60",
  );
  expect(
    screen.queryByRole("button", { name: "Update next month" }),
  ).not.toBeInTheDocument();
  view.unmount();
  stub.mockRestore();
  jest.useRealTimers();
});

test("stale and failed worker results cannot enable Apply, and closing terminates preview", () => {
  jest.useFakeTimers();
  const workers: Array<{
    onmessage: ((event: { data: unknown }) => void) | null;
    onerror: ((event: ErrorEvent) => void) | null;
    postMessage: jest.Mock;
    terminate: jest.Mock;
  }> = [];
  const stub = jest
    .spyOn(client, "createPolicyPreviewWorker")
    .mockImplementation(() => {
      const worker = {
        onmessage: null,
        onerror: null,
        postMessage: jest.fn(),
        terminate: jest.fn(),
      };
      workers.push(worker);
      return worker as unknown as Worker;
    });
  const game = createGame({ scenarioId: 106 });
  const result = previewPolicy(
    game,
    { id: "timeOfUse", tier: "On", month: 1, startHour: 22 },
    1,
  );
  const store = configureStore({
    reducer: { game: gameReducer, ui: uiReducer },
    preloadedState: { game },
  });
  const onClose = jest.fn();
  const view = render(
    <Provider store={store}>
      <ProgramsScreen onClose={onClose} />
    </Provider>,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Time-of-use tariff · Off" }),
  );
  const dailyWindow = screen.getByLabelText(
    "Daily window",
  ) as HTMLSelectElement;
  act(() => {
    jest.advanceTimersByTime(250);
  });
  // Moving the window starts a fresh preview that supersedes the previous worker.
  const moveWindow = () => {
    fireEvent.change(dailyWindow, {
      target: { value: String((Number(dailyWindow.value) + 1) % 24) },
    });
    act(() => {
      jest.advanceTimersByTime(250);
    });
  };
  const old = workers[workers.length - 1];
  moveWindow();
  expect(old.terminate).toHaveBeenCalled();
  act(() => {
    old.onmessage!({ data: { result } });
  });
  const apply = screen.getByRole("button", { name: "Turn on next month" });
  expect(apply).toBeDisabled();
  act(() => {
    jest.advanceTimersByTime(250);
  });
  const failure = { preventDefault: jest.fn() } as unknown as ErrorEvent;
  const fallback = jest
    .spyOn(preview, "previewPolicy")
    .mockImplementation(() => {
      throw new Error("no data");
    });
  act(() => {
    workers[workers.length - 1].onerror!(failure);
  });
  expect(failure.preventDefault).toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent("Couldn't estimate");
  expect(apply).toBeDisabled();
  fallback.mockRestore();
  moveWindow();
  act(() => {
    workers[workers.length - 1].onmessage!({ data: { result } });
  });
  expect(apply).toBeEnabled();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(onClose).toHaveBeenCalled();
  view.unmount();
  expect(workers[workers.length - 1].terminate).toHaveBeenCalled();
  expect(store.getState().game.policyPause).toBeUndefined();
  stub.mockRestore();
  jest.useRealTimers();
});

test.each<PolicyId>(POLICY_IDS)(
  "%s details end with the demand comparison",
  (id) => {
    jest.useFakeTimers();
    const worker = {
      onmessage: null as ((event: { data: unknown }) => void) | null,
      postMessage: jest.fn(),
      terminate: jest.fn(),
    };
    const stub = jest
      .spyOn(client, "createPolicyPreviewWorker")
      .mockReturnValue(worker as unknown as Worker);
    const game =
      id === "evCharging" || id === "battery"
        ? createGame({
            scenarioId: 999,
            scenario: { ...DEFAULT_CUSTOM_SCENARIO, startingYear: 2040 },
          })
        : createGame({ scenarioId: 106 });
    if (id === "evCharging") {
      for (const tick of game.timeline) {
        const transportationW = tick.demandW * 0.12;
        tick.demandByType.Residential -=
          transportationW - tick.demandByType.Transportation;
        tick.demandByType.Transportation = transportationW;
      }
    }
    const result = {
      ...previewPolicy(game, { id, tier: "On", month: 1 }, 48),
      current: [47000000, 40000000],
      changed: [47000000, 30000000],
    };
    result.after.cash = -1;
    const store = configureStore({
      reducer: { game: gameReducer, ui: uiReducer },
      preloadedState: { game },
    });
    const view = render(
      <Provider store={store}>
        <ProgramsScreen onClose={jest.fn()} />
      </Provider>,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: new RegExp(`^${POLICIES[id].name} ·`),
      }),
    );
    act(() => jest.advanceTimersByTime(250));
    act(() => worker.onmessage!({ data: { result } }));

    expect(
      screen.queryByRole("button", { name: "View demand" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("How it works")).not.toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: /^Estimated demand:/ }),
    ).toBeVisible();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(fact("Monthly cost")).toEqual(
      id === "solar" || id === "efficiency"
        ? expect.stringMatching(/^\$[\d.]+[kKMB]?\/moNext month/)
        : undefined,
    );

    view.unmount();
    stub.mockRestore();
    jest.useRealTimers();
  },
);

test("a paused build-out keeps its progress and offers to resume", () => {
  const game = createGame({ scenarioId: 106 });
  game.policies = emptyPolicies();
  game.policies.programs.efficiency.adoption = 8 / 48;
  const store = configureStore({
    reducer: { game: gameReducer, ui: uiReducer },
    preloadedState: { game },
  });
  const view = render(
    <Provider store={store}>
      <ProgramsScreen onClose={jest.fn()} />
    </Provider>,
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: "Efficiency rebates · Paused · month 8 of 48",
    }),
  );
  expect(
    screen.getByRole("progressbar", {
      name: "Efficiency rebates build-out progress",
    }),
  ).toHaveAttribute("aria-valuenow", "17");
  expect(
    screen.getByText(/^Paused after month 8 of 48 · \$[\d.]+[kKMB]? spent$/),
  ).toBeVisible();
  expect(fact("If resumed now")).toBe("May 2023");
  expect(fact("Finishes")).toBeUndefined();
  expect(
    screen.getByRole("button", { name: "Resume build-out next month" }),
  ).toBeDisabled();
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  expect(
    screen.queryByText(/Larger funding|Monthly funding/),
  ).not.toBeInTheDocument();
  view.unmount();
});

test("turning off an active program schedules the change and can be cancelled", () => {
  const game = createGame({ scenarioId: 106 });
  game.policies = emptyPolicies();
  Object.assign(game.policies.programs.timeOfUse, {
    tier: "On",
    startHour: 17,
  });
  const store = configureStore({
    reducer: { game: gameReducer, ui: uiReducer },
    preloadedState: { game },
  });
  const view = render(
    <Provider store={store}>
      <ProgramsScreen onClose={jest.fn()} />
    </Provider>,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Time-of-use tariff · On" }),
  );
  fireEvent.change(screen.getByLabelText("Daily window"), {
    target: { value: "22" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Turn off next month" }));
  expect(store.getState().game.policies!.programs.timeOfUse.tier).toBe("On");
  expect(
    store.getState().game.policies!.programs.timeOfUse.pending,
  ).toMatchObject({ tier: "Off", month: 1 });
  fireEvent.click(
    screen.getByRole("button", {
      name: /^Time-of-use tariff · On · turns off/,
    }),
  );
  expect(screen.getByText("Turns off Feb 2020")).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "Cancel scheduled change" }),
  );
  expect(
    store.getState().game.policies!.programs.timeOfUse.pending,
  ).toBeUndefined();
  expect(store.getState().game.policies!.programs.timeOfUse.tier).toBe("On");
  view.unmount();
});

test("a scheduled operating change is named in the card and cancelled from the footer", () => {
  const game = createGame({ scenarioId: 106 });
  game.policies = emptyPolicies(game.date.monthsElapsed);
  Object.assign(game.policies.programs.timeOfUse, {
    pending: { tier: "On", month: game.date.monthsElapsed + 1, startHour: 17 },
  });
  const store = configureStore({
    reducer: { game: gameReducer, ui: uiReducer },
    preloadedState: { game },
  });
  const view = render(
    <Provider store={store}>
      <ProgramsScreen onClose={jest.fn()} />
    </Provider>,
  );
  // The list names the scheduled change in the program's status line.
  fireEvent.click(
    screen.getByRole("button", {
      name: /Time-of-use tariff · Off · turns on Feb 2020/,
    }),
  );
  // The card names the scheduled change instead of leaving it to inference.
  expect(
    screen.getByText("Turns on Feb 2020 · 17:00–21:00 · +30%"),
  ).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "Cancel scheduled change" }),
  );
  expect(
    store.getState().game.policies!.programs.timeOfUse.pending,
  ).toBeUndefined();
  view.unmount();
});

test("in-progress and completed build-outs read as projects in the list", () => {
  const game = createGame({ scenarioId: 106 });
  game.policies = emptyPolicies(game.date.monthsElapsed);
  Object.assign(game.policies.programs.solar, {
    tier: "On",
    adoption: 8 / 48,
    spent: 1000000,
  });
  Object.assign(game.policies.programs.efficiency, {
    tier: "On",
    adoption: 1,
    spent: 2000000,
    completedMonth: 24,
  });
  const store = configureStore({
    reducer: { game: gameReducer, ui: uiReducer },
    preloadedState: { game },
  });
  const view = render(
    <Provider store={store}>
      <ProgramsScreen onClose={jest.fn()} />
    </Provider>,
  );
  const completed = screen.getByRole("region", { name: "Completed" });
  expect(
    within(completed).getByRole("button", {
      name: "Efficiency rebates · Completed Jan 2022",
    }),
  ).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", {
      name: "Rooftop solar rebates · In progress · month 8 of 48",
    }),
  );
  expect(
    screen.queryByText("In progress · month 8 of 48"),
  ).not.toBeInTheDocument();
  const progress = screen.getByRole("progressbar", {
    name: "Rooftop solar rebates build-out progress",
  });
  const label = screen.getByText("In progress · Month 8 of 48 · $1M spent");
  expect(label).toBeVisible();
  expect(progress).toHaveAttribute("aria-valuetext", label.textContent!);
  expect(progress.compareDocumentPosition(label)).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
  expect(
    label.compareDocumentPosition(screen.getByText(/Reduce daytime demand/)),
  ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(fact("Finishes")).toBe("May 2023");
  expect(
    screen.getByRole("button", { name: "Pause new installations next month" }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  fireEvent.click(
    screen.getByRole("button", {
      name: "Efficiency rebates · Completed Jan 2022",
    }),
  );
  expect(screen.getByText("Completed Jan 2022")).toBeVisible();
  expect(screen.getByText("Result")).toBeVisible();
  const description = screen.getByText(/keep saving energy.*no further cost/);
  expect(description).toBeVisible();
  expect(
    screen.getByRole("progressbar").compareDocumentPosition(description),
  ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(screen.queryByText("How it works")).not.toBeInTheDocument();
  expect(screen.queryByText(/next month$/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Estimated demand/)).not.toBeInTheDocument();
  view.unmount();
});

test("estimates on the page when the preview worker cannot load its data", () => {
  jest.useFakeTimers();
  const worker = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    onerror: null as ((event: ErrorEvent) => void) | null,
    postMessage: jest.fn(),
    terminate: jest.fn(),
  };
  const stub = jest
    .spyOn(client, "createPolicyPreviewWorker")
    .mockImplementation(() => worker as unknown as Worker);
  const game = createGame({ scenarioId: 106 });
  const store = configureStore({
    reducer: { game: gameReducer, ui: uiReducer },
    preloadedState: { game },
  });
  render(
    <Provider store={store}>
      <ProgramsScreen onClose={jest.fn()} />
    </Provider>,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Rooftop solar rebates · Not started" }),
  );
  act(() => {
    jest.advanceTimersByTime(250);
  });
  act(() => {
    worker.onmessage!({ data: { error: "offline" } });
  });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(
    screen.getByRole("button", { name: "Start next month" }),
  ).toBeEnabled();
  stub.mockRestore();
  jest.useRealTimers();
});

test.each([
  ["Off", "Pauses Feb 2020", "Cancel scheduled pause", undefined],
  ["On", "Resumes Feb 2020", "Cancel scheduled resume", "May 2023"],
] as const)(
  "a scheduled %s shows its status and can be cancelled without an estimate",
  (pending, status, action, finish) => {
    jest.useFakeTimers();
    const stub = jest.spyOn(client, "createPolicyPreviewWorker");
    const game = createGame({ scenarioId: 106 });
    game.policies = emptyPolicies(game.date.monthsElapsed);
    Object.assign(game.policies.programs.solar, {
      tier: pending === "Off" ? "On" : "Off",
      adoption: 8 / 48,
      spent: 1000000,
      pending: { tier: pending, month: game.date.monthsElapsed + 1 },
    });
    const store = configureStore({
      reducer: { game: gameReducer, ui: uiReducer },
      preloadedState: { game },
    });
    const view = render(
      <Provider store={store}>
        <ProgramsScreen onClose={jest.fn()} />
      </Provider>,
    );
    // The list names the scheduled change in the program's status line.
    const entry = screen.getByRole("button", {
      name: `Rooftop solar rebates · ${pending === "Off" ? "In progress" : "Paused"} · month 8 of 48 · ${status[0].toLowerCase()}${status.slice(1)}`,
    });
    fireEvent.click(entry);
    expect(screen.getByText(status)).toBeVisible();
    expect(screen.queryByText(/Estimated demand/)).not.toBeInTheDocument();
    // A scheduled pause has no finish to promise; a scheduled resume does.
    expect(fact("Finishes")).toBe(finish);
    expect(fact("Monthly cost")).toMatch(
      pending === "Off" ? /if resumed/ : /rises with participation/,
    );
    act(() => jest.advanceTimersByTime(250));
    expect(stub).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: action }));
    expect(
      store.getState().game.policies!.programs.solar.pending,
    ).toBeUndefined();
    view.unmount();
    stub.mockRestore();
    jest.useRealTimers();
  },
);

test("the completion preview is capped at the run's last month", () => {
  const game = createGame({ scenarioId: 106 });
  game.date = { ...game.date, monthsElapsed: 180 };
  const store = configureStore({
    reducer: { game: gameReducer, ui: uiReducer },
    preloadedState: { game },
  });
  const view = render(
    <Provider store={store}>
      <ProgramsScreen onClose={jest.fn()} />
    </Provider>,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Rooftop solar rebates · Not started" }),
  );
  expect(fact("Duration")).toBe("48 monthsEnds after this run");
  expect(screen.getByText("Estimated demand · Dec 2035")).toBeInTheDocument();
  view.unmount();
});

test("solar facts compare a same-size facility and distinguish annual energy from capacity", () => {
  const game = createGame({ scenarioId: 106 });
  const store = configureStore({
    reducer: { game: gameReducer, ui: uiReducer },
    preloadedState: { game },
  });
  const view = render(
    <Provider store={store}>
      <ProgramsScreen onClose={jest.fn()} />
    </Provider>,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Rooftop solar rebates · Not started" }),
  );
  expect(fact("Duration")).toBe("48 monthsFinishes Jan 2024");
  expect(fact("If started now")).toBeUndefined();
  expect(fact("While active")).toBeUndefined();
  expect(fact("Monthly cost")).toMatch(/^\$[\d.]+[kKMB]?\/moNext month/);
  fireEvent.click(screen.getByText("Compare utility solar"));
  const impact = fact("At completion")!;
  const comparableTerm = screen.getByText(/^Facility comparable/, {
    selector: "dt",
  });
  expect(comparableTerm).toHaveRole("term");
  expect(comparableTerm).toBeVisible();
  expect(isInaccessible(comparableTerm)).toBe(false);
  const comparable = comparableTerm.textContent!;
  const capacity = impact.split(" ")[0];
  expect(comparable).toContain("(" + capacity + "/");
  const annualGWh = (text: string) => Number(text.match(/([\d.]+)GWh\/yr/)![1]);
  expect(
    Math.abs(annualGWh(impact) - annualGWh(comparable) * POLICIES.solar.derate),
  ).toBeLessThan(1);
  const quote = GENERATORS(
    game,
    POLICIES.solar.cap * programCustomers(game),
    [],
    [],
  ).find((g) => g.name === "Solar")!;
  expect(fact(comparable)).toBe(
    formatMoneyConcise(quote.buildCost) +
      " upfront + " +
      formatMoneyConcise(quote.annualOperatingCost / 12) +
      "/mo",
  );
  expect(screen.getByLabelText(/^Available cash/)).not.toHaveTextContent(
    "cash",
  );
  view.unmount();
});

test("programs wait for the clock while a starting grid is built", () => {
  const game = createGame({ scenarioId: 106 });
  const store = configureStore({
    reducer: { game: gameReducer, ui: uiReducer },
    preloadedState: {
      game: {
        ...game,
        multiplayer: {
          buildingStartingGrid: true,
        } as (typeof game)["multiplayer"],
      },
    },
  });
  const view = render(
    <Provider store={store}>
      <ProgramsScreen onClose={jest.fn()} />
    </Provider>,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Time-of-use tariff · Off" }),
  );
  expect(
    screen.queryByRole("button", { name: "Turn on next month" }),
  ).not.toBeInTheDocument();
  expect(screen.getByText("Available once the clock starts.")).toBeVisible();
  view.unmount();
});

test("changing the selected enrollment updates the quote and gates scheduling on the new preview", () => {
  jest.useFakeTimers();
  const workers: Array<{
    onmessage: ((event: { data: unknown }) => void) | null;
    postMessage: jest.Mock;
    terminate: jest.Mock;
  }> = [];
  const stub = jest
    .spyOn(client, "createPolicyPreviewWorker")
    .mockImplementation(() => {
      const worker = {
        onmessage: null,
        postMessage: jest.fn(),
        terminate: jest.fn(),
      };
      workers.push(worker);
      return worker as unknown as Worker;
    });
  const game = createGame({ scenarioId: 106, seed: 4 });
  const store = configureStore({
    reducer: { game: gameReducer, ui: uiReducer },
    preloadedState: { game },
  });
  const view = render(
    <Provider store={store}>
      <ProgramsScreen onClose={jest.fn()} />
    </Provider>,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Efficiency rebates · Not started" }),
  );
  const input = screen.getByLabelText("Target participation");
  const originalCost = fact("Total cost");
  expect(fact("Duration")).toBe("48 monthsFinishes Jan 2024");
  act(() => jest.advanceTimersByTime(250));
  const previous = workers[workers.length - 1];
  fireEvent.change(input, { target: { value: "25" } });
  expect(fact("Duration")).toBe("12 monthsFinishes Jan 2021");
  expect(fact("Total cost")).not.toBe(originalCost);
  const change = {
    id: "efficiency",
    tier: "On",
    month: 1,
    participationTarget: 25,
  } as const;
  const result = previewPolicy(game, change, 12);
  act(() => previous.onmessage!({ data: { result } }));
  const apply = screen.getByRole("button", { name: "Start next month" });
  expect(apply).toBeDisabled();
  act(() => jest.advanceTimersByTime(250));
  const latest = workers[workers.length - 1];
  expect(latest.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ change, month: 12 }),
  );
  act(() => latest.onmessage!({ data: { result } }));
  expect(apply).toBeEnabled();
  fireEvent.click(apply);
  expect(
    store.getState().game.policies!.programs.efficiency.pending,
  ).toMatchObject({ participationTarget: 25 });
  view.unmount();
  stub.mockRestore();
  jest.useRealTimers();
});

test("a partial target reached is still expandable and shows actual rather than proposed progress", () => {
  const game = createGame({ scenarioId: 106 });
  game.date = { ...game.date, monthsElapsed: 181 };
  game.policies = emptyPolicies(181);
  Object.assign(game.policies.programs.efficiency, {
    tier: "On",
    participationTarget: 25,
    adoption: 0.25,
    installs: Array.from({ length: 12 }, (_, i) => [i + 1, 1 / 48]),
    spent: 500000,
  });
  const store = configureStore({
    reducer: { game: gameReducer, ui: uiReducer },
    preloadedState: { game },
  });
  const view = render(
    <Provider store={store}>
      <ProgramsScreen onClose={jest.fn()} />
    </Provider>,
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: "Efficiency rebates · Target reached · 25% installed",
    }),
  );
  const progress = screen.getByRole("progressbar", {
    name: "Efficiency rebates build-out progress",
  });
  expect(progress).toHaveAttribute("aria-valuenow", "100");
  expect(fact("Total spent")).toBe("$500k");
  expect(fact("Result")).toContain("1.4% lower");
  expect(fact("Monthly cost")).toBeUndefined();
  expect(fact("Months remaining")).toBeUndefined();
  fireEvent.change(screen.getByLabelText("Target participation"), {
    target: { value: "50" },
  });
  expect(progress).toHaveAttribute("aria-valuenow", "100");
  expect(fact("Total spent")).toBeUndefined();
  expect(fact("Remaining cost")).toMatch(/^\$[\d.]+/);
  expect(fact("Months remaining")).toBe("12 months");
  expect(
    screen.getByRole("button", { name: "Update target next month" }),
  ).toBeDisabled();
  view.unmount();
});

test("flexibility payments now display the settled amount, not a new hypothetical quote", () => {
  const game = createGame({
    scenarioId: 999,
    scenario: { ...DEFAULT_CUSTOM_SCENARIO, startingYear: 2040 },
  });
  game.policies = emptyPolicies();
  Object.assign(game.policies.programs.battery, {
    tier: "On",
    participationTarget: 25,
    adoption: 0.25,
    spending: 1234,
    spent: 1234,
    installs: [
      [1, 1 / 12],
      [2, 1 / 12],
      [3, 1 / 12],
    ],
  });
  const store = configureStore({
    reducer: { game: gameReducer, ui: uiReducer },
    preloadedState: { game },
  });
  const view = render(
    <Provider store={store}>
      <ProgramsScreen onClose={jest.fn()} />
    </Provider>,
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: /^Home battery virtual power plant · On/,
    }),
  );
  expect(fact("Payments now")).toBe(`${formatMoneyConcise(1234)}/mo`);
  expect(fact("At 25% target")).toMatch(/While on/);
  view.unmount();
});
