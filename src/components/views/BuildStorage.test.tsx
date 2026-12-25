import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { createGame } from "../../testing/Simulator";
import { GameType, isStorage } from "../../Types";
import BuildStorage from "./BuildStorage";
import { getBuildFacilityQuote, STORAGE } from "../../data/Facilities";
import { purchaseTerms } from "../../helpers/Financials";
import {
  estimatedFacilityOnlineDate,
  facilityConstructionReview,
} from "../../helpers/FacilityConstructionReview";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { TICK_MINUTES } from "../../Constants";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { multiplayerBuildAvailability } from "../../helpers/MultiplayerTerritory";
import { coopBoardGame } from "../../testing/CoopBoardFixtures";
import { wToSliderTick } from "../../helpers/BuildSizing";
import { GameToolMemoryContext } from "../base/GameToolMemory";

jest.mock(
  "../base/ManualLink",
  () => (props: { children?: React.ReactNode }) => <>{props.children}</>,
);

it("omits sizing and sorting when there are no storage projects", () => {
  render(
    <BuildStorage
      game={createGame({ scenarioId: 116, seed: 611 })}
      onBack={jest.fn()}
      onBuildStorage={jest.fn()}
      onPickSite={jest.fn()}
    />,
  );
  expect(screen.getByRole("status")).toBeVisible();
  expect(screen.queryByRole("slider")).not.toBeInTheDocument();
  expect(screen.queryByLabelText(/Sort facilities/)).not.toBeInTheDocument();
});

it("exposes the selected energy capacity on the project picker slider", () => {
  render(
    <BuildStorage
      game={createGame({ scenarioId: 100, seed: 611 })}
      onBack={jest.fn()}
      onBuildStorage={jest.fn()}
      onPickSite={jest.fn()}
    />,
  );
  const slider = screen.getByRole("slider", { name: "Storage capacity" });
  expect(slider).toHaveAttribute("aria-valuetext", "100MWh");
  fireEvent.change(slider, { target: { value: "19" } });
  expect(slider).toHaveAttribute("aria-valuetext", "200MWh");
});

it("selects Delhi's exact battery ceiling between storage steps", () => {
  const game = createGame({ scenarioId: 115, seed: 611 });
  game.date.year = 2020;
  const options = STORAGE(game, 100e6);
  expect(options.map((item) => item.name)).toEqual(["Battery"]);
  const pick = jest.fn();
  render(
    <BuildStorage
      game={game}
      onBack={jest.fn()}
      onBuildStorage={jest.fn()}
      onPickSite={pick}
    />,
  );
  fireEvent.keyDown(screen.getByRole("slider"), { key: "End" });
  fireEvent.click(
    screen.getByRole("button", { name: "Select site for Lithium Battery" }),
  );
  expect(pick).toHaveBeenCalledWith(
    expect.objectContaining({ peakWh: options[0].maxPeakWh }),
  );
});

it.each(["solo", "co-op"])("caps the 2010 battery at 50 MWh in %s", (mode) => {
  const game =
    mode === "solo"
      ? createGame({ scenarioId: 116, seed: 611 })
      : coopBoardGame(["plains"]).game;
  game.date.year = 2010;
  render(
    <BuildStorage
      game={game}
      onBack={jest.fn()}
      onBuildStorage={jest.fn()}
      onPickSite={jest.fn()}
    />,
  );
  const slider = screen.getByRole("slider", { name: "Storage capacity" });
  fireEvent.change(slider, { target: { value: String(wToSliderTick(50e6)) } });
  expect(slider).toHaveAttribute("aria-valuetext", "50MWh");
  const card =
    mode === "solo"
      ? screen.getByRole("listitem")
      : screen
          .getAllByRole("listitem")
          .find(
            (item) =>
              item.getAttribute("data-build-option") === "Lithium Battery",
          )!;
  expect(card).not.toHaveTextContent("50MWh technology limit");
  expect(card).toHaveTextContent("Fast response, four hours of power");
  expect(card).toHaveTextContent("Select site");
  expect(card).not.toHaveTextContent(
    "Lower storage capacity to select a site.",
  );
  expect(card).not.toHaveTextContent("Maximum size per site");
  expect(
    within(card).queryByRole("button", {
      name: "Use max size for Lithium Battery",
    }),
  ).not.toBeInTheDocument();
});

it("hides the co-op battery technology limit after resizing to the maximum", () => {
  const game = coopBoardGame(["plains"]).game;
  game.date.year = 2010;
  const onPickSite = jest.fn();
  render(
    <GameToolMemoryContext.Provider
      value={new Map([["project.storage.exactSizes", { Battery: 100e6 }]])}
    >
      <BuildStorage
        game={game}
        onBack={jest.fn()}
        onBuildStorage={jest.fn()}
        onPickSite={onPickSite}
      />
    </GameToolMemoryContext.Provider>,
  );
  const capacity = screen.getByRole("slider", { name: "Storage capacity" });
  const battery = screen
    .getAllByRole("listitem")
    .find(
      (card) => card.getAttribute("data-build-option") === "Lithium Battery",
    )!;
  expect(capacity).toHaveAttribute("aria-valuetext", "100MWh");
  expect(battery).toHaveTextContent("25MW");
  expect(battery).toHaveTextContent("Maximum available size: 50MWh");
  expect(battery).toHaveTextContent("50MWh technology limit");
  fireEvent.click(
    within(battery).getByRole("button", {
      name: "Use max size for Lithium Battery",
    }),
  );
  expect(capacity).toHaveAttribute("aria-valuetext", "100MWh");
  expect(battery).toBeInTheDocument();
  expect(battery).not.toHaveTextContent("50MWh technology limit");
  fireEvent.click(
    within(battery).getByRole("button", {
      name: "Select site for Lithium Battery",
    }),
  );
  expect(onPickSite).toHaveBeenCalledWith(
    expect.objectContaining({ peakWh: 50e6 }),
  );
});

it("prices and builds on the co-op tile it picks automatically", () => {
  const game = coopBoardGame(["plains"]).game;
  game.date.year = 2020;
  const battery = STORAGE(game, 100e6).find(
    (candidate) => candidate.name === "Battery",
  )!;
  const site = multiplayerBuildAvailability(game, battery).tileId!;
  expect(site).toBeDefined();
  const quote = getBuildFacilityQuote(game, battery, undefined, site)!;
  expect(quote.landCost).toBeGreaterThan(0);
  const onBuild = jest.fn();
  render(
    <GameToolMemoryContext.Provider
      value={new Map([["storage.size", wToSliderTick(100e6)]])}
    >
      <BuildStorage game={game} onBack={jest.fn()} onBuildStorage={onBuild} />
    </GameToolMemoryContext.Provider>,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Review purchase of Lithium Battery" }),
  );
  expect(screen.getByRole("dialog")).not.toHaveTextContent("Land included");
  fireEvent.click(screen.getByRole("button", { name: "Pay cash" }));
  expect(onBuild).toHaveBeenCalledWith(
    expect.objectContaining({
      name: "Battery",
      peakWh: 100e6,
      landCost: quote.landCost,
      buildCost: quote.buildCost,
    }),
    false,
    undefined,
    site,
    facilityConstructionReview(game, quote, false, site).key,
  );
});

it.each([false, true])(
  "resizes an unaffordable battery to the largest affordable slider size (live cash: %s)",
  (live) => {
    const state = game();
    state.date.year = 2020;
    const quote = (size: number) =>
      STORAGE(state, size).find((item) => item.name === "Battery")!;
    const cash = purchaseTerms(
      quote(70e6).buildCost,
      true,
      state.interestRate,
    ).downpayment;
    const cashAt = (amount: number) => ({
      ...state,
      timeline: state.timeline.map((tick) => ({ ...tick, cash: amount })),
    });
    const store = configureStore({
      reducer: {
        game: (
          state = cashAt(live ? 0 : cash),
          action: { type: string; payload?: typeof state },
        ) => (action.type === "replace" ? action.payload! : state),
      },
    });
    const onBuildStorage = jest.fn();
    const catalog = (
      <BuildStorage
        game={store.getState().game}
        onBuildStorage={onBuildStorage}
        onBack={jest.fn()}
      />
    );
    render(live ? <Provider store={store}>{catalog}</Provider> : catalog);
    fireEvent.change(screen.getByRole("slider"), { target: { value: "18" } });
    const review = screen.getByRole("button", {
      name: "Review purchase of Lithium Battery",
    });
    expect(review).toBeDisabled();
    const card = screen.getByText(
      (_text, element) =>
        element?.getAttribute("data-build-option") === "Lithium Battery",
    );
    const useMax = () =>
      within(card).queryByRole("button", { name: "Use max size" });
    expect(Boolean(useMax())).toBe(!live);
    const updateCash = (amount: number) =>
      act(() => {
        store.dispatch({ type: "replace", payload: cashAt(amount) });
      });
    const smallerCash = purchaseTerms(
      quote(60e6).buildCost,
      true,
      state.interestRate,
    ).downpayment;
    updateCash(smallerCash);
    expect(useMax()).toBeInTheDocument();
    updateCash(0);
    expect(Boolean(useMax())).toBe(!live);
    updateCash(smallerCash);
    // Both sizes remain below the Review threshold, so the click must read current cash.
    updateCash(cash);
    fireEvent.click(within(card).getByRole("button", { name: "Use max size" }));
    expect(review).toBeEnabled();
    fireEvent.click(review);
    fireEvent.click(screen.getByRole("button", { name: "Take loan" }));
    expect(onBuildStorage.mock.calls[0][0].peakWh).toBe(70e6);
  },
);

it("keeps storage affordability and its open review current independently of the quote", () => {
  const initial = {
    ...createGame({ scenarioId: 100, seed: 12345 }),
    speed: "FAST" as const,
  };
  const cashAt = (cash: number) => ({
    ...initial,
    timeline: initial.timeline.map((tick) => ({ ...tick, cash })),
  });
  const store = configureStore({
    reducer: {
      game: (
        state = cashAt(0),
        action: { type: string; payload?: typeof initial },
      ) => (action.type === "replace" ? action.payload! : state),
    },
  });
  render(
    <Provider store={store}>
      <BuildStorage
        game={store.getState().game}
        onBack={jest.fn()}
        onBuildStorage={jest.fn()}
      />
    </Provider>,
  );
  const review = screen.getByRole("button", {
    name: "Review purchase of Pumped Hydro",
  });
  expect(review).toBeDisabled();
  act(() => {
    store.dispatch({ type: "replace", payload: cashAt(1e12) });
  });
  expect(review).toBeEnabled();
  fireEvent.click(review);
  expect(screen.getByRole("button", { name: "Pay cash" })).toBeEnabled();
  act(() => {
    store.dispatch({ type: "replace", payload: cashAt(0) });
  });
  expect(screen.getByRole("button", { name: "Pay cash" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Take loan" })).toBeDisabled();
});

function game(): GameType {
  const state = createGame({ scenarioId: 103 });
  return {
    ...state,
    location: {
      id: "Reykjavik",
      name: "Reykjavik, Iceland",
      lat: 64.1466,
      long: -21.9426,
      country: "Iceland",
      region: "Europe",
    },
  };
}

it("uses the new commissioning month when an open review outlives a game tick", () => {
  const game = createGame({ scenarioId: 100 });
  const quote = STORAGE(game, 100e6).find(({ name }) => name === "Battery")!;
  const duration =
    estimatedFacilityOnlineDate(game, quote.yearsToBuild).minute -
    game.date.minute;
  const boundary =
    Math.ceil(duration / MINUTES_PER_MONTH) * MINUTES_PER_MONTH - duration;
  const gameAt = (minute: number) => ({
    ...game,
    date: getDateFromMinute(minute, game.startingYear),
    timeline: [{ ...game.timeline[0], minute, cash: 1e12 }],
  });
  const before = gameAt(boundary - TICK_MINUTES);
  const after = gameAt(boundary);
  const store = configureStore({
    reducer: {
      game: (state = before, action: { type: string }) =>
        action.type === "tick" ? after : state,
    },
  });
  const onBuildStorage = jest.fn();
  render(
    <Provider store={store}>
      <GameToolMemoryContext.Provider
        value={new Map([["storage.size", wToSliderTick(100e6)]])}
      >
        <BuildStorage
          game={before}
          onBack={jest.fn()}
          onBuildStorage={onBuildStorage}
        />
      </GameToolMemoryContext.Provider>
    </Provider>,
  );

  fireEvent.click(
    screen.getByRole("button", { name: "Review purchase of Lithium Battery" }),
  );
  act(() => {
    store.dispatch({ type: "tick" });
  });
  fireEvent.click(screen.getByRole("button", { name: "Pay cash" }));

  const built = onBuildStorage.mock.calls[0]?.[0];
  expect(built?.name).toBe("Battery");
  const previousReview = facilityConstructionReview(before, built, false);
  const currentReview = facilityConstructionReview(after, built, false);
  expect(currentReview.online.monthsElapsed).toBe(
    previousReview.online.monthsElapsed + 1,
  );
  expect(onBuildStorage).toHaveBeenCalledWith(
    built,
    false,
    undefined,
    undefined,
    currentReview.key,
  );
});

it("submits a storage purchase only once on a double-click", () => {
  const onBuildStorage = jest.fn();
  render(
    <BuildStorage
      game={game()}
      onBuildStorage={onBuildStorage}
      onBack={jest.fn()}
    />,
  );

  // Pumped Hydro is the first shopping card, so its price is the first purchase button.
  fireEvent.click(
    screen.getAllByRole("button", { name: /^Review purchase of/ })[0],
  );
  const takeLoan = screen.getByRole("button", { name: "Take loan" });
  fireEvent.click(takeLoan);
  fireEvent.click(takeLoan);

  expect(onBuildStorage).toHaveBeenCalledTimes(1);
});

it("shows a single cash and loan comparison for storage purchases", async () => {
  const state = game();
  jest.useFakeTimers();
  try {
    render(
      <BuildStorage
        game={state}
        onBuildStorage={jest.fn()}
        onBack={jest.fn()}
      />,
    );

    fireEvent.click(
      screen.getAllByRole("button", { name: /^Review purchase of/ })[0],
    );

    const impact = screen.getByRole("region", { name: "Expected impact" });
    const comparison = within(
      screen.getByRole("table", { name: "Cash and loan comparison" }),
    );
    expect(comparison.getByRole("row", { name: /^Due now/ })).toBeVisible();
    expect(
      comparison.getByRole("row", { name: /^Monthly payment/ }),
    ).toBeVisible();
    expect(impact).toHaveTextContent("Estimated upkeep");
    expect(impact).toHaveTextContent("Online in");
    expect(
      comparison.getByRole("row", { name: /^Loan terms/ }),
    ).toHaveTextContent(/\d+\.\d+%\/yr · 30 yr/);
    expect(impact).not.toHaveTextContent("Loan:");
    expect(screen.queryByText("Cash cost")).not.toBeInTheDocument();
    expect(screen.queryByText("Time to build")).not.toBeInTheDocument();

    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "close" }));
    // Finish the dialog's exit without waiting on the runner's wall clock.
    await act(async () => {
      jest.runOnlyPendingTimers();
    });
    expect(dialog).not.toBeInTheDocument();
  } finally {
    jest.useRealTimers();
  }
});

it("stops the storage slider at the largest size its menu can build", () => {
  const state = game();
  render(
    <BuildStorage
      game={{
        ...state,
        date: { ...state.date, year: 2020 },
        timeline: state.timeline.map((tick) => ({ ...tick, cash: 1e12 })),
      }}
      onBuildStorage={jest.fn()}
      onBack={jest.fn()}
    />,
  );
  const slider = screen.getByRole("slider");
  fireEvent.keyDown(slider, { key: "End" });
  expect(slider).toHaveAttribute("aria-valuetext", "20GWh");
  expect(
    screen.getByRole("button", { name: "Review purchase of Pumped Hydro" }),
  ).toBeEnabled();
  const battery = screen.getByText(
    (_text, element) =>
      element?.getAttribute("data-build-option") === "Lithium Battery",
  );
  expect(
    within(battery).getByRole("button", { name: "Use max size" }),
  ).toBeEnabled();
});

it("opens at average storage energy capacity", () => {
  const state = game();
  const storage = createGame({ scenarioId: 2 }).facilities.find(isStorage)!;
  state.facilities = [400e6, 800e6].map((peakWh, index) => ({
    ...storage,
    id: index + 1,
    peakWh,
  }));
  render(
    <BuildStorage game={state} onBack={jest.fn()} onBuildStorage={jest.fn()} />,
  );
  expect(screen.getByRole("slider")).toHaveAccessibleName(/600MWh/);
});

it("shows lithium and iron-air efficiency before opening details", () => {
  const state = createGame({ scenarioId: 100, seed: 611 });
  state.date.year = 2030;
  render(
    <BuildStorage game={state} onBack={jest.fn()} onBuildStorage={jest.fn()} />,
  );
  expect(screen.getByText("Fast response, four hours of power")).toBeVisible();
  expect(screen.queryByText("Energy capacity")).not.toBeInTheDocument();
  expect(screen.getByText("85%")).toBeVisible();
  expect(screen.getByText("43%")).toBeVisible();
  for (const name of ["Lithium Battery", "Iron-Air Battery"]) {
    expect(
      screen.getByRole("button", { name: `Show ${name} details` }),
    ).toHaveAttribute("aria-expanded", "false");
  }
  fireEvent.click(
    screen.getByRole("button", { name: "Show Lithium Battery details" }),
  );
  const battery = STORAGE(state, 100e6).find(({ name }) => name === "Battery")!;
  expect(screen.getByText(battery.description)).toBeVisible();
  const table = screen.getByRole("table", { name: "storage properties" });
  expect(
    within(table).queryByRole("row", { name: /Efficiency/ }),
  ).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Review purchase of Lithium Battery" }),
  );
  expect(screen.getByRole("dialog")).toHaveAccessibleName(/Lithium Battery/);
});

it.each([false, true])(
  "only shows storage construction emissions for regular builds (starting grid: %s)",
  (startingGrid) => {
    const state = game();
    state.date.year = 2020;
    if (startingGrid)
      state.multiplayer = { seat: "host", buildingStartingGrid: true };
    render(
      <BuildStorage
        game={state}
        onBack={jest.fn()}
        onBuildStorage={jest.fn()}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Show Lithium Battery details" }),
    );
    const details = within(
      screen.getByRole("table", { name: "storage properties" }),
    );
    expect(
      details.queryAllByRole("row", { name: /Construction emissions/ }),
    ).toHaveLength(startingGrid ? 0 : 1);
  },
);

it("puts buildable storage first for every sort while retaining oversized compatible cards", () => {
  const game = createGame({ scenarioId: 116, seed: 611 });
  game.date.year = 2030;
  game.timeline[0].cash = 1e12;
  render(
    <GameToolMemoryContext.Provider
      value={
        new Map<string, unknown>([
          ["storage.size", wToSliderTick(1e9)],
          ["storage.exactSizes", { Battery: 6e9 }],
        ])
      }
    >
      <BuildStorage game={game} onBack={jest.fn()} onBuildStorage={jest.fn()} />
    </GameToolMemoryContext.Provider>,
  );
  for (const order of ["Build cost", "Build time"]) {
    fireEvent.click(screen.getByRole("button", { name: /^Sort facilities:/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: order }));
    const reviews = screen.getAllByRole<HTMLButtonElement>("button", {
      name: /^Review purchase of/,
    });
    const enabled = reviews.filter((review) => !review.disabled);
    expect(enabled.length).toBeGreaterThan(0);
    expect(enabled.length).toBeLessThan(reviews.length);
    expect(reviews.slice(0, enabled.length)).toEqual(enabled);
  }
  const battery = screen
    .getAllByRole("listitem")
    .find(
      (card) => card.getAttribute("data-build-option") === "Lithium Battery",
    )!;
  expect(
    within(battery).getByRole("button", { name: "Use max size" }),
  ).toBeEnabled();
  expect(
    within(battery).getByRole("button", {
      name: "Show Lithium Battery details",
    }),
  ).toBeEnabled();
  expect(battery).not.toHaveTextContent("Not buildable on this tile");
  expect(screen.queryByText(/Infinity|∞/)).not.toBeInTheDocument();
});

it("updates storage order when live cash crosses a purchase threshold", () => {
  const state = {
    ...createGame({ scenarioId: 100, seed: 611 }),
    speed: "FAST" as const,
  };
  state.date.year = 2030;
  const size = 100e6;
  const quote = STORAGE(state, size).find(
    (storage) => storage.name === "Iron-Air Battery",
  )!;
  const cash = purchaseTerms(
    quote.buildCost,
    true,
    state.interestRate,
  ).downpayment;
  const cashAt = (amount: number) => ({
    ...state,
    timeline: state.timeline.map((tick) => ({ ...tick, cash: amount })),
  });
  const store = configureStore({
    reducer: {
      game: (
        game = cashAt(0),
        action: { type: string; payload?: typeof state },
      ) => (action.type === "replace" ? action.payload! : game),
    },
  });
  render(
    <Provider store={store}>
      <GameToolMemoryContext.Provider
        value={
          new Map<string, unknown>([
            ["storage.size", wToSliderTick(size)],
            ["storage.sort", "yearsToBuild"],
          ])
        }
      >
        <BuildStorage
          game={store.getState().game}
          onBack={jest.fn()}
          onBuildStorage={jest.fn()}
        />
      </GameToolMemoryContext.Provider>
    </Provider>,
  );
  const before = screen.getAllByRole("button", {
    name: /^Review purchase of/,
  })[0];
  expect(before).toBeDisabled();
  act(() => {
    store.dispatch({ type: "replace", payload: cashAt(cash) });
  });
  const reviews = screen.getAllByRole<HTMLButtonElement>("button", {
    name: /^Review purchase of/,
  });
  const enabled = reviews.filter((review) => !review.disabled);
  expect(enabled.length).toBeGreaterThan(0);
  expect(reviews.slice(0, enabled.length)).toEqual(enabled);
  expect(reviews[0]).not.toBe(before);
});

it("resizes only Iron-Air Battery above the shared cap", () => {
  const state = createGame({ scenarioId: 100, seed: 12345 });
  state.date.year = 2030;
  state.timeline[0].cash = 1e12;
  const build = jest.fn();
  render(
    <BuildStorage game={state} onBuildStorage={build} onBack={jest.fn()} />,
  );
  const slider = screen.getByRole<HTMLInputElement>("slider");
  const before = slider.value;
  const card = (name: string) =>
    screen
      .getAllByRole("listitem")
      .find((el) => el.getAttribute("data-build-option") === name)!;
  const other = card("Lithium Battery").textContent;
  const max = () =>
    within(card("Iron-Air Battery")).queryByRole("button", {
      name: "Use max size",
    });
  expect(max()).toBeEnabled();
  fireEvent.click(max()!);
  expect(max()).toBeNull();
  expect(slider.value).toBe(before);
  expect(card("Lithium Battery").textContent).toBe(other);
  fireEvent.click(
    screen.getByRole("button", { name: "Review purchase of Iron-Air Battery" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Take loan" }));
  expect(build.mock.calls[0][0].peakWh).toBe(10e9);
});

it("restores Iron-Air Battery to the fixed catalog size across reopen", () => {
  const state = createGame({ scenarioId: 100, seed: 12345 });
  state.date.year = 2030;
  state.timeline[0].cash = 1e12;
  state.timeline[0].demandW = 2e12;
  const memory = new Map<string, unknown>();
  const build = jest.fn();
  const open = () =>
    render(
      <GameToolMemoryContext.Provider value={memory}>
        <BuildStorage game={state} onBuildStorage={build} onBack={jest.fn()} />
      </GameToolMemoryContext.Provider>,
    );
  const card = (name: string) =>
    screen
      .getAllByRole("listitem")
      .find((el) => el.getAttribute("data-build-option") === name)!;
  const item = () => within(card("Iron-Air Battery"));
  const { unmount: closeFirst } = open();
  const slider = screen.getByRole<HTMLInputElement>("slider");
  expect(slider).toBeDisabled();
  expect(slider).toHaveAttribute("aria-valuetext", "20GWh");
  const other = card("Lithium Battery").textContent;
  fireEvent.click(item().getByRole("button", { name: "Use max size" }));
  expect(card("Lithium Battery").textContent).toBe(other);
  expect(item().queryByRole("button", { name: "Use max size" })).toBeNull();
  closeFirst();
  const { unmount: closeSecond } = open();
  fireEvent.click(
    item().getByRole("button", { name: "Reset size for Iron-Air Battery" }),
  );
  expect(item().getByRole("button", { name: "Use max size" })).toBeEnabled();
  expect(card("Lithium Battery").textContent).toBe(other);
  closeSecond();
  open();
  expect(item().getByRole("button", { name: "Use max size" })).toBeEnabled();
  expect(
    item().getByRole("button", { name: "Review purchase of Iron-Air Battery" }),
  ).toBeDisabled();
  fireEvent.click(item().getByRole("button", { name: "Use max size" }));
  fireEvent.click(
    item().getByRole("button", { name: "Review purchase of Iron-Air Battery" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Take loan" }));
  expect(build.mock.calls[0][0].peakWh).toBe(10e9);
});
