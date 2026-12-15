import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { createGame } from "../../testing/Simulator";
import { GameType, isStorage } from "../../Types";
import BuildStorage from "./BuildStorage";
import { GENERATORS, STORAGE } from "../../data/Facilities";
import { purchaseTerms } from "../../helpers/Financials";
import {
  estimatedFacilityOnlineDate,
  facilityConstructionReview,
} from "../../helpers/FacilityConstructionReview";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { TICK_MINUTES } from "../../Constants";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { availableTerritoryTiles } from "../../helpers/TerritoryTiles";
import {
  getAuthoredTerritoryTile,
  TERRITORY_TILES,
} from "../../data/TerritoryTiles";
import { sliderTickToW, wToSliderTick } from "../../helpers/BuildSizing";
import { GameToolMemoryContext } from "../base/GameToolMemory";
import {
  TERRITORY_BUILD_MEMORY_KEY,
  TERRITORY_TILE_BUILD_MEMORY_KEY,
  territoryBuildTileName,
} from "../base/TerritoryBuildDestination";

jest.mock(
  "../base/ManualLink",
  () => (props: { children?: React.ReactNode }) => <>{props.children}</>,
);

it("exposes the selected energy capacity on the project picker slider", () => {
  render(
    <BuildStorage
      game={createGame({ scenarioId: 116, seed: 611 })}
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

it("explains how to resize a battery whose technology limits its capacity", () => {
  const game = createGame({ scenarioId: 116, seed: 611 });
  game.date.year = 2010;
  render(
    <BuildStorage
      game={game}
      onBack={jest.fn()}
      onBuildStorage={jest.fn()}
      onPickSite={jest.fn()}
    />,
  );
  // The picker opens at 100 MWh, but the catalog's range stops at the battery's 50 MWh cap,
  // so the card never needs to ask for a lower capacity.
  const slider = screen.getByRole("slider", { name: "Storage capacity" });
  expect(slider).toHaveAttribute("aria-valuetext", "50MWh");
  const card = screen.getByRole("listitem");
  expect(card).toHaveTextContent("50MWh technology limit");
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

it.each([false, true])(
  "prices and builds the same physical tile when selected automatically: %p",
  (automatic) => {
    const game = createGame({ scenarioId: 116, seed: 611 });
    game.date.year = 2020;
    game.timeline[0].cash = 1e12;
    const battery = STORAGE(game, 100e6).find(
      (candidate) => candidate.name === "Battery",
    )!;
    const territory = "green-uplands";
    const tile = TERRITORY_TILES.find(
      ({ territoryId, terrain }) =>
        territoryId === territory && terrain === "forest",
    )!;
    game.territoryNetwork!.tilePurchases = [
      { tileId: tile.id, minute: 0, price: 3e6 },
    ];
    expect(availableTerritoryTiles(game, battery, territory)).toEqual([tile]);
    const siteBattery = STORAGE(game, 100e6, tile.id, territory).find(
      (candidate) => candidate.name === "Battery",
    )!;
    expect(siteBattery.landCost).toBeGreaterThan(0);
    expect(siteBattery.landCost).toBe(battery.landCost);
    expect(siteBattery.buildCost - siteBattery.landCost!).toBe(
      (battery.buildCost - battery.landCost!) * 1.05,
    );
    const memory = new Map<string, unknown>([
      [TERRITORY_BUILD_MEMORY_KEY, territory],
      ["storage.size", wToSliderTick(100e6)],
    ]);
    if (!automatic) memory.set(TERRITORY_TILE_BUILD_MEMORY_KEY, tile.id);
    const onBuild = jest.fn();
    render(
      <GameToolMemoryContext.Provider value={memory}>
        <BuildStorage game={game} onBack={jest.fn()} onBuildStorage={onBuild} />
      </GameToolMemoryContext.Provider>,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Review purchase of Lithium Battery",
      }),
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(
      territoryBuildTileName(tile.id, game, battery),
    );
    expect(dialog).toHaveTextContent("Land included");
    fireEvent.click(screen.getByRole("button", { name: "Pay cash" }));
    expect(onBuild).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Battery",
        peakWh: 100e6,
        landCost: siteBattery.landCost,
        buildCost: siteBattery.buildCost,
      }),
      false,
      territory,
      tile.id,
      facilityConstructionReview(game, siteBattery, false, tile.id).key,
    );
  },
);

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
  // Batteries exist by 2020 but cap out far below the old slider's 20 GW top.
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
  expect(slider).toHaveAttribute("aria-valuetext", "200MWh");
  expect(
    screen.getByRole("button", { name: "Review purchase of Lithium Battery" }),
  ).toBeEnabled();
  const battery = screen.getByText(
    (_text, element) =>
      element?.getAttribute("data-build-option") === "Lithium Battery",
  );
  expect(
    within(battery).queryByRole("button", { name: "Use max size" }),
  ).not.toBeInTheDocument();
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
  const state = createGame({ scenarioId: 100 });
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

it("locks storage to its activated tile without destination pickers", () => {
  const game = createGame({ scenarioId: 116, seed: 611 });
  game.date.year = 2020;
  game.timeline[0].cash = 1e12;
  const battery = STORAGE(game, 100e6).find(
    (candidate) => candidate.name === "Battery",
  )!;
  const tile = availableTerritoryTiles(game, battery, "champlain")[0];
  const memory = new Map<string, unknown>([
    [TERRITORY_BUILD_MEMORY_KEY, "green-uplands"],
    [TERRITORY_TILE_BUILD_MEMORY_KEY, "green-uplands:site-0"],
    ["storage.size", wToSliderTick(100e6)],
  ]);
  const onBuild = jest.fn();
  render(
    <GameToolMemoryContext.Provider value={memory}>
      <BuildStorage
        game={game}
        lockedTileId={tile.id}
        onBack={jest.fn()}
        onBuildStorage={onBuild}
      />
    </GameToolMemoryContext.Provider>,
  );
  expect(
    screen.queryByRole("combobox", { name: "Build destination" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("combobox", { name: "Build tile" }),
  ).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Review purchase of Lithium Battery" }),
  );
  const dialog = screen.getByRole("dialog");
  expect(dialog).not.toHaveTextContent(
    territoryBuildTileName(tile.id, game, battery),
  );
  expect(
    within(dialog).queryByText("Project site", { exact: true }),
  ).not.toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "Pay cash" }));
  expect(onBuild).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Battery", peakWh: 100e6 }),
    false,
    "champlain",
    tile.id,
    expect.any(String),
  );
});

it("puts buildable storage first for every sort while retaining oversized compatible cards", () => {
  const game = createGame({ scenarioId: 116, seed: 611 });
  game.date.year = 2030;
  game.timeline[0].cash = 1e12;
  game.territoryNetwork!.tilePurchases.push(
    ...Array.from({ length: 7 }, (_, i) => ({
      tileId: `green-uplands:site-${i}` as const,
      minute: 0,
      price: 3e6,
    })),
  );
  render(
    <GameToolMemoryContext.Provider
      value={
        new Map<string, unknown>([
          ["storage.size", wToSliderTick(1e9)],
          ["storage.exactSizes", { Battery: 6e9 }],
        ])
      }
    >
      <BuildStorage
        game={game}
        lockedTileId="green-uplands:site-0"
        onBack={jest.fn()}
        onBuildStorage={jest.fn()}
      />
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

it("offers full storage reviews on ordinary wind land", () => {
  const game = createGame({ scenarioId: 116, seed: 611 });
  game.date.year = 2030;
  game.timeline[0].cash = 1e12;
  const wind = GENERATORS(game, 1e6, [], []).find(
    (facility) => facility.fuel === "Wind",
  )!;
  const tile = availableTerritoryTiles(game, wind, "champlain").find(
    (tile) => tile.siteKind === "wind",
  )!;
  render(
    <BuildStorage
      game={game}
      lockedTileId={tile.id}
      onBack={jest.fn()}
      onBuildStorage={jest.fn()}
    />,
  );
  const cards = screen
    .getAllByRole("listitem")
    .filter((card) => card.hasAttribute("data-build-option"));
  expect(cards.length).toBeGreaterThan(0);
  for (const card of cards) {
    expect(
      within(card).getByRole("button", { name: /^Review purchase of/ }),
    ).toBeEnabled();
    expect(within(card).getByText("Build cost")).toBeVisible();
  }
});

it("reduces lake-forbidden storage technologies to an icon, name and explanation", () => {
  const game = createGame({ scenarioId: 116, seed: 611 });
  game.date.year = 2030;
  game.timeline[0].cash = 1e12;
  const tile = getAuthoredTerritoryTile("champlain:site-14")!;
  expect(tile.terrain).toBe("lake");
  render(
    <BuildStorage
      game={game}
      lockedTileId={tile.id}
      onBack={jest.fn()}
      onBuildStorage={jest.fn()}
    />,
  );
  const cards = screen
    .getAllByRole("listitem")
    .filter((card) => card.hasAttribute("data-build-option"));
  expect(cards.length).toBeGreaterThan(0);
  for (const card of cards) {
    expect(card).toHaveTextContent("Not buildable on this tile");
    expect(within(card).queryByRole("button")).not.toBeInTheDocument();
    expect(within(card).queryByText("Build cost")).not.toBeInTheDocument();
  }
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
  state.timeline[0].demandW = 1e12;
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
  const shared = sliderTickToW(Number(slider.value));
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
  fireEvent.click(
    item().getByRole("button", { name: "Review purchase of Iron-Air Battery" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Take loan" }));
  expect(build.mock.calls[0][0].peakWh).toBe(shared);
});
