import ConstructionBuildHeader from "../base/ConstructionBuildHeader";
import { CurrencyContext } from "../base/CurrencyContext";
import { currencyByCode } from "../../helpers/Currency";
import { GameToolMemoryContext } from "../base/GameToolMemory";
import { GameWorkspaceLayoutContext } from "../base/GameWorkspaceContext";
import { workspaceLayout } from "../../WorkspaceLayout";
import { getHydroAvailability, HYDRO_SITES } from "../../data/HydroSites";
import { regionalMapViews } from "../../helpers/RegionalMap";
import { LOCATIONS } from "../../Constants";
import * as React from "react";
import { configureStore, createNextState } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import {
  act,
  fireEvent,
  render,
  screen,
  waitForElementToBeRemoved,
  waitFor,
  within,
} from "@testing-library/react";
import { GENERATORS, getBuildFacilityQuote } from "../../data/Facilities";
import { createGame } from "../../testing/Simulator";
import { occupyHydroSites } from "../../testing/BuildFacilityWithDuration";
import * as ExpectedOutput from "../../helpers/ExpectedOutput";
import * as GameReducer from "../../reducers/Game";
import * as Facilities from "../../data/Facilities";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { DEFAULT_CUSTOM_SCENARIO, SCENARIOS } from "../../data/Scenarios";
import { formatPurchasePrice } from "../../helpers/Format";
import {
  resilienceBuildOptions,
  withResilienceOptions,
} from "../../helpers/Hazards";
import { DOWNPAYMENT_PERCENT, TICKS_PER_YEAR } from "../../Constants";
import BuildGenerators, { GeneratorBuildItem } from "./BuildGenerators";
import { purchaseTerms } from "../../helpers/Financials";
import { computeOutlook } from "../base/OutlookForecast";
import {
  isStorage,
  type EvidenceRequestType,
  type FuelNameType,
} from "../../Types";
import { LEGACY_SCENARIOS } from "../../data/LegacyCampaign";
import {
  availableTerritoryTiles,
  ownedTerritoryTiles,
} from "../../helpers/TerritoryTiles";
import * as TerritoryTileData from "../../data/TerritoryTiles";
import { sliderTickToW, wToSliderTick } from "../../helpers/BuildSizing";
import {
  TERRITORY_BUILD_MEMORY_KEY,
  TERRITORY_TILE_BUILD_MEMORY_KEY,
  territoryBuildTileName,
} from "../base/TerritoryBuildDestination";

jest.mock(
  "../base/ManualLink",
  () => (props: { children?: React.ReactNode }) => <>{props.children}</>,
);

it("describes the map limit when the starting territory has no open plains", () => {
  const game = createGame({ scenarioId: 116, seed: 611 });
  game.timeline[0].cash = 1e12;
  game.facilities.push(
    ...ownedTerritoryTiles(game)
      .filter((site) => site.terrain === "plains" && !site.city)
      .map(({ id }, index) => ({
        ...game.facilities[0],
        id: 1000 + index,
        tileId: id,
      })),
  );
  render(
    <BuildGenerators
      game={game}
      onBack={jest.fn()}
      onBuildGenerator={jest.fn()}
      onPickSite={jest.fn()}
    />,
  );
  const card = (name: string) =>
    screen
      .getAllByRole("listitem")
      .find((item) => item.getAttribute("data-build-option") === name)!;
  expect(card("Biomass")).toHaveTextContent("50MW technology limit");
  expect(card("Solar")).toHaveTextContent("Up to 150MW · depends on site");
  fireEvent.change(screen.getByRole("slider", { name: "Generator capacity" }), {
    target: { value: String(wToSliderTick(60e6)) },
  });
  // The 60 MW request stops at the catalog's 50 MW maximum, so the biomass card sits at its
  // technology limit rather than past it.
  expect(
    screen.getByRole("slider", { name: "Generator capacity" }),
  ).toHaveAttribute("aria-valuetext", "50MW");
  expect(card("Biomass")).toHaveTextContent("50MW technology limit");
  expect(card("Biomass")).not.toHaveTextContent(
    "Lower Power to select a site.",
  );
});

it("explains whether technology or the site sets the build limit", () => {
  const game = createGame({ scenarioId: 116, seed: 611 });
  game.timeline[0].cash = 1e12;
  render(
    <BuildGenerators
      game={game}
      onBack={jest.fn()}
      onBuildGenerator={jest.fn()}
    />,
  );
  const card = (name: string) =>
    screen
      .getAllByRole("listitem")
      .find((item) => item.getAttribute("data-build-option") === name)!;
  expect(card("Biomass")).toHaveTextContent("50MW technology limit");
  expect(card("Solar").textContent).toMatch(
    /Up to 150MW · depends on site|150MW site limit/,
  );
  expect(card("Solar")).not.toHaveTextContent("One building slot");
  expect(card("Hydro")).not.toHaveTextContent("technology limit");
  expect(screen.getByText(/A technology can be smaller/)).toBeInTheDocument();
});

it("uses the map-selected physical tile for the generator review and purchase", () => {
  const game = createGame({ scenarioId: 116, seed: 611 });
  game.timeline[0].cash = 1e12;
  const wind = GENERATORS(game, 50e6, [], []).find(
    (candidate) => candidate.name === "Wind",
  )!;
  const tile = availableTerritoryTiles(game, wind, "champlain").find(
    (tile) => tile.siteKind === "wind",
  )!;
  const memory = new Map<string, unknown>([
    [TERRITORY_BUILD_MEMORY_KEY, "champlain"],
    [TERRITORY_TILE_BUILD_MEMORY_KEY, tile.id],
    ["generators.size", wToSliderTick(2e9)],
  ]);
  const onBuild = jest.fn();
  render(
    <GameToolMemoryContext.Provider value={memory}>
      <BuildGenerators
        game={game}
        onBack={jest.fn()}
        onBuildGenerator={onBuild}
      />
    </GameToolMemoryContext.Provider>,
  );
  expect(
    screen.getByRole("combobox", { name: "Build tile" }),
  ).toHaveTextContent(territoryBuildTileName(tile.id, game, wind));
  const solarCard = screen
    .getAllByRole("listitem")
    .find((item) => item.getAttribute("data-build-option") === "Solar")!;
  // The remembered 2 GW clamps to the catalog's 50 MW maximum, above the tile's own solar
  // cap, so the tile offers its maximum instead of the shared size.
  expect(
    within(solarCard).getByRole("button", { name: "Review purchase of Solar" }),
  ).toBeDisabled();
  expect(
    within(solarCard).getByRole("button", { name: "Use max size" }),
  ).toBeEnabled();
  expect(within(solarCard).getByText("Build cost")).toBeVisible();
  const windCard = screen.getByText(
    (_text, element) => element?.getAttribute("data-build-option") === "Wind",
  );
  expect(
    within(windCard).getByRole("button", { name: "Review purchase of Wind" }),
  ).toBeEnabled();
  fireEvent.click(
    within(windCard).getByRole("button", { name: "Review purchase of Wind" }),
  );
  expect(screen.getByRole("dialog")).toHaveTextContent(
    territoryBuildTileName(tile.id, game, wind),
  );
  fireEvent.click(screen.getByRole("button", { name: "Pay cash" }));
  expect(onBuild).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Wind", peakW: 50e6 }),
    false,
    "champlain",
    tile.id,
    expect.any(String),
  );
});

it("buys a sub-megawatt generator through the campaign's ordinary size and loan controls", () => {
  const game = createGame({
    scenarioId: 117,
    scenario: LEGACY_SCENARIOS[0],
    seed: 611,
  });
  game.timeline = game.timeline.map((tick) => ({ ...tick, cash: 1000000 }));
  const onBuildGenerator = jest.fn();
  render(
    <BuildGenerators
      game={game}
      onBack={jest.fn()}
      onBuildGenerator={onBuildGenerator}
    />,
  );
  const slider = screen.getByRole("slider");
  expect(slider).toHaveAttribute("min", "-14");
  expect(slider).toHaveAttribute("max", "-5");
  fireEvent.change(slider, { target: { value: "-14" } });
  expect(slider).toHaveAttribute("aria-valuetext", "50kW");
  fireEvent.click(
    screen.getByRole("button", { name: "Review purchase of Coal" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Take loan" }));
  expect(onBuildGenerator.mock.calls[0][0].peakW).toBe(50000);
  expect(onBuildGenerator.mock.calls[0][1]).toBe(true);
});

it("buys the early 750 kW hydro site without expanding the steam size range", () => {
  const game = createGame({ scenarioId: 117, seed: 611 });
  const offset = 13 * 12 * MINUTES_PER_MONTH;
  game.date = getDateFromMinute(offset, game.startingYear);
  game.timeline = game.timeline.map((tick) => ({
    ...tick,
    minute: tick.minute + offset,
    cash: 1e9,
  }));
  expect(getHydroAvailability(game, 100000).selected?.maxPeakW).toBe(750000);
  const onBuild = jest.fn();
  render(
    <BuildGenerators
      game={game}
      onBack={jest.fn()}
      onBuildGenerator={onBuild}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Use max size for Hydro" }),
  );
  const slider = screen.getByRole("slider");
  expect(slider).toHaveAttribute("max", "-5");
  expect(slider).toHaveAttribute("aria-valuetext", "100kW");
  fireEvent.click(
    screen.getByRole("button", { name: "Review purchase of Hydro" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Pay cash" }));
  expect(onBuild).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Hydro", peakW: 750000 }),
    false,
    undefined,
    undefined,
    expect.any(String),
  );
});

it("discards an early site shortcut at the later minimum and hides sites below it", () => {
  const game = createGame({ scenarioId: 117, seed: 611 });
  const memory = new Map<string, unknown>();
  const onBuild = jest.fn();
  const catalog = () => (
    <GameToolMemoryContext.Provider value={memory}>
      <BuildGenerators
        game={game}
        onBack={jest.fn()}
        onBuildGenerator={onBuild}
      />
    </GameToolMemoryContext.Provider>
  );
  const moveTo = (year: number) => {
    const minute = (year - game.startingYear) * 12 * MINUTES_PER_MONTH;
    game.timeline = game.timeline.map((tick) => ({
      ...tick,
      minute: tick.minute - game.date.minute + minute,
      cash: 1e9,
    }));
    game.date = getDateFromMinute(minute, game.startingYear);
  };
  moveTo(1895);
  const { unmount: unmountEarly } = render(catalog());
  fireEvent.click(
    screen.getByRole("button", { name: "Use max size for Hydro" }),
  );
  unmountEarly();
  moveTo(1942);
  game.scenarioId = 120;
  const { unmount: unmountLater } = render(catalog());
  fireEvent.click(
    screen.getByRole("button", { name: "Review purchase of Hydro" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Pay cash" }));
  expect(onBuild).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Hydro", peakW: 1000000 }),
    false,
    undefined,
    undefined,
    expect.any(String),
  );
  unmountLater();
  occupyHydroSites(game, [
    "legacy-sierra-upper-river",
    "legacy-sierra-valley-reservoir",
    "legacy-sierra-regional-reservoir",
  ]);
  expect(getHydroAvailability(game, 1000000).largest?.maxPeakW).toBe(750000);
  render(catalog());
  const hydro = screen.getByText(
    (_text, element) => element?.getAttribute("data-build-option") === "Hydro",
  );
  expect(
    within(hydro).queryByRole("button", { name: "Use max size for Hydro" }),
  ).toBeNull();
  expect(
    within(hydro).queryByRole("button", { name: "Use max size for Hydro" }),
  ).toBeNull();
  expect(
    within(hydro).getByRole("button", { name: "Review purchase of Hydro" }),
  ).toBeDisabled();
});

it.each([false, true])(
  "resizes an unaffordable generator to the largest affordable slider size (live cash: %s)",
  (live) => {
    const game = createGame({ scenarioId: 100 });
    const quote = (size: number) =>
      GENERATORS(game, size, [], []).find((item) => item.name === "Solar")!;
    const downpayment = (size: number) =>
      purchaseTerms(quote(size).buildCost, true, game.interestRate).downpayment;
    const cash = downpayment(40e6);
    const cashAt = (amount: number) => ({
      ...game,
      timeline: game.timeline.map((tick) => ({ ...tick, cash: amount })),
    });
    const store = configureStore({
      reducer: {
        game: (
          state = cashAt(live ? 0 : cash),
          action: { type: string; payload?: typeof game },
        ) => (action.type === "replace" ? action.payload! : state),
      },
    });
    const onBuildGenerator = jest.fn();
    const catalog = (
      <BuildGenerators
        game={store.getState().game}
        onBuildGenerator={onBuildGenerator}
        onBack={jest.fn()}
      />
    );
    render(live ? <Provider store={store}>{catalog}</Provider> : catalog);
    fireEvent.change(screen.getByRole("slider"), { target: { value: "18" } });
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "13");
    const review = screen.getByRole("button", {
      name: "Review purchase of Solar",
    });
    expect(review).toBeDisabled();
    const card = screen.getByText(
      (_text, element) =>
        element?.getAttribute("data-build-option") === "Solar",
    );
    const useMax = () =>
      within(card).queryByRole("button", { name: "Use max size" });
    expect(Boolean(useMax())).toBe(!live);
    const updateCash = (amount: number) =>
      act(() => {
        store.dispatch({ type: "replace", payload: cashAt(amount) });
      });
    const smallerCash = downpayment(30e6);
    updateCash(smallerCash);
    expect(useMax()).toBeInTheDocument();
    updateCash(0);
    expect(Boolean(useMax())).toBe(!live);
    updateCash(smallerCash);
    // Both sizes remain below the Review threshold, so the click must read current cash.
    updateCash(cash);
    expect(review).toBeDisabled();
    fireEvent.click(
      within(card).getByRole("button", {
        name: "Use max size",
      }),
    );
    expect(review).toBeEnabled();
    fireEvent.click(review);
    fireEvent.click(screen.getByRole("button", { name: "Take loan" }));
    expect(onBuildGenerator.mock.calls[0][0].peakW).toBe(40e6);
  },
);

it("waits for a timeline before reporting evidence ready", () => {
  const game = {
    ...createGame({ scenarioId: 103, seed: 12345 }),
    timeline: [],
  };
  const ready = jest.fn();
  render(
    <BuildGenerators
      game={game}
      onBack={jest.fn()}
      onBuildGenerator={jest.fn()}
      evidenceRequest={{
        id: 1,
        runId: 0,
        target: { card: "FACILITIES", view: "BUILD_GENERATORS" },
      }}
      onEvidenceReady={ready}
    />,
  );
  expect(ready).not.toHaveBeenCalled();
});

it("shows build options and focuses evidence before background quotes arrive", () => {
  const game = createGame({ scenarioId: 103, seed: 12345 });
  const result = computeOutlook("build", game);
  const originalWorker = global.Worker;
  const worker = {
    postMessage: jest.fn(),
    terminate: jest.fn(),
    onmessage: null as Worker["onmessage"],
  };
  const factory = jest
    .spyOn(
      jest.requireMock("../base/OutlookWorkerClient"),
      "createOutlookWorker",
    )
    .mockReturnValue(worker as unknown as Worker);
  const request: EvidenceRequestType = {
    id: 1,
    runId: 0,
    target: { card: "FACILITIES", view: "BUILD_GENERATORS" },
  };
  const ready = jest.fn();
  jest.useFakeTimers();
  global.Worker = jest.fn() as unknown as typeof Worker;
  try {
    const view = render(
      <BuildGenerators
        game={game}
        onBack={jest.fn()}
        onBuildGenerator={jest.fn()}
        evidenceRequest={request}
        onEvidenceReady={ready}
      />,
    );
    const generatorOrder = () =>
      within(screen.getByRole("list", { name: "Generator options" }))
        .getAllByRole("listitem")
        .flatMap((row) => row.getAttribute("data-build-option") ?? []);
    const pendingOrder = generatorOrder();
    const loading = screen.getByRole("status");
    expect(loading).toHaveTextContent("Calculating output and energy costs");
    expect(screen.getByRole("slider")).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Review purchase of Natural Gas Peaker",
      }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Review purchase of Solar" }),
    ).toBeDisabled();
    expect(ready).toHaveBeenCalledWith(
      request,
      screen.getByLabelText("Generator build options"),
    );
    act(() => jest.runAllTimers());
    const { requestId } = worker.postMessage.mock.calls[0][0];
    act(() =>
      worker.onmessage?.call(
        worker as unknown as Worker,
        { data: { requestId, result } } as MessageEvent,
      ),
    );
    expect(ready).toHaveBeenCalledWith(
      request,
      screen.getByLabelText("Generator build options"),
    );
    expect(generatorOrder()).toEqual(pendingOrder);
    expect(loading).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Review purchase of Solar" }),
    ).toBeEnabled();
    view.unmount();
  } finally {
    factory.mockRestore();
    global.Worker = originalWorker;
    jest.useRealTimers();
  }
});

describe("the three-year build forecast", () => {
  const callbacks = { onBack: jest.fn(), onBuildGenerator: jest.fn() };
  let timeline: jest.SpyInstance;
  beforeEach(() => {
    timeline = jest.spyOn(GameReducer, "generateResourceForecast");
  });
  afterEach(() => {
    // Restore quote spies even when an earlier assertion fails, so they cannot leak into
    // the next test with their implementation reset by Jest.
    jest.restoreAllMocks();
  });

  // What a player reads off the screen: all of its text and every typical-year sparkline
  function quotes(container: HTMLElement) {
    return {
      text: container.textContent,
      charts: within(container)
        .getAllByRole("img", { name: /^(Typical year|Available on demand)/ })
        .map((chart) => chart.getAttribute("aria-label")),
    };
  }

  it("keeps typical-year quotes stable while the live clock advances", async () => {
    let game = {
      ...createGame({ scenarioId: 103, seed: 12345 }),
      speed: "NORMAL" as const,
    };
    const view = render(<BuildGenerators game={game} {...callbacks} />);
    const original = quotes(view.container).charts;
    const catalog = jest.spyOn(Facilities, "GENERATORS");
    for (let i = 0; i < 3; i++) {
      game = createNextState(game, (draft) => {
        GameReducer.tickState(draft);
      });
      view.rerender(<BuildGenerators game={game} {...callbacks} />);
    }
    await waitFor(() => expect(timeline).toHaveBeenCalledTimes(1));
    expect(catalog).not.toHaveBeenCalled();
    catalog.mockRestore();
    expect(quotes(view.container).charts).toEqual(original);
  });

  it("updates affordability and an open review from live cash without rebuilding quotes", () => {
    const initial = {
      ...createGame({ scenarioId: 103, seed: 12345 }),
      speed: "NORMAL" as const,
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
        <BuildGenerators game={store.getState().game} {...callbacks} />
      </Provider>,
    );
    const review = screen.getByRole("button", {
      name: "Review purchase of Solar",
    });
    expect(review).toBeDisabled();
    act(() => {
      store.dispatch({ type: "replace", payload: cashAt(1e12) });
    });
    expect(review).toBeEnabled();
    fireEvent.click(review);
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("button", { name: "Pay cash" }),
    ).toBeEnabled();
    act(() => {
      store.dispatch({ type: "replace", payload: cashAt(0) });
    });
    expect(
      within(dialog).getByRole("button", { name: "Pay cash" }),
    ).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "Take loan" }),
    ).toBeDisabled();
    expect(timeline).toHaveBeenCalledTimes(1);
  });

  it("is computed once per game state across slider, compare, details and remounts", () => {
    const game = createGame({ scenarioId: 100, difficulty: "Employee" });
    const memory = new Map<string, unknown>([["generators.size", 10]]);
    const catalog = (focusFuel?: FuelNameType) => (
      <GameToolMemoryContext.Provider value={memory}>
        <React.StrictMode>
          <BuildGenerators game={game} {...callbacks} focusFuel={focusFuel} />
        </React.StrictMode>
      </GameToolMemoryContext.Provider>
    );
    const view = render(catalog());
    // StrictMode renders twice; the second render reuses the first one's forecast
    expect(timeline).toHaveBeenCalledTimes(1);
    expect(timeline).toHaveBeenCalledWith(game);
    expect(timeline.mock.results[0].value).toHaveLength(TICKS_PER_YEAR * 3);

    const generators = jest.spyOn(Facilities, "GENERATORS");
    const slider = screen.getByRole("slider");
    const before = slider.getAttribute("aria-valuenow");
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider).not.toHaveAttribute("aria-valuenow", before!);
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    fireEvent.click(screen.getAllByRole("button", { name: /^Compare / })[0]);
    fireEvent.click(screen.getAllByRole("button", { name: /details$/ })[0]);
    view.rerender(catalog("Wind"));
    view.unmount();
    render(
      <GameToolMemoryContext.Provider value={memory}>
        <BuildGenerators game={game} {...callbacks} />
      </GameToolMemoryContext.Provider>,
    );
    expect(timeline).toHaveBeenCalledTimes(1);
    // The cheap per-size quote still reruns, against the very same forecast arrays
    expect(generators.mock.calls.length).toBeGreaterThan(1);
    const [first, ...rest] = generators.mock.calls;
    rest.forEach((call) => {
      expect(call[2]).toBe(first[2]);
      expect(call[3]).toBe(first[3]);
      expect(call[4]).toBe(first[4]);
      expect(call[5]).toBe(first[5]);
    });
    generators.mockRestore();
  });

  it("refreshes changed paused inputs without rebuilding for an equal state", async () => {
    const game = createGame({ scenarioId: 100, difficulty: "Employee" });
    const view = render(<BuildGenerators game={game} {...callbacks} />);
    expect(timeline).toHaveBeenCalledTimes(1);
    // Equal inputs do not need another simulation.
    view.rerender(<BuildGenerators game={{ ...game }} {...callbacks} />);
    expect(timeline).toHaveBeenCalledTimes(1);
    // A changed paused snapshot still reaches the resource forecast through its existing key.
    const richer = {
      ...game,
      timeline: game.timeline.map((tick) =>
        tick.minute === game.date.minute
          ? Object.assign({}, tick, { cash: 1e12 })
          : tick,
      ),
    };
    view.rerender(<BuildGenerators game={richer} {...callbacks} />);
    await waitFor(() => expect(timeline).toHaveBeenCalledTimes(2));
    expect(timeline.mock.calls[1][0]).toBe(richer);
  });

  it("refreshes running quotes at month boundaries and after fleet decisions", async () => {
    let game = {
      ...createGame({ scenarioId: 103, seed: 12345 }),
      speed: "FAST" as const,
    };
    const view = render(<BuildGenerators game={game} {...callbacks} />);
    expect(timeline).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 96; i++)
      game = createNextState(game, (draft) => {
        GameReducer.tickState(draft);
      });
    // Measure the monthly refresh independently of the opening catalog calculation.
    timeline.mockClear();
    view.rerender(<BuildGenerators game={game} {...callbacks} />);
    await waitFor(() => expect(timeline).toHaveBeenCalledTimes(1));
    const changed = GameReducer.default(
      game,
      GameReducer.togglePauseFacility(game.facilities[0].id),
    );
    timeline.mockClear();
    view.rerender(<BuildGenerators game={changed} {...callbacks} />);
    await waitFor(() => expect(timeline).toHaveBeenCalledTimes(1));
  });

  it("quotes exactly what a freshly computed forecast quotes", () => {
    const game = createGame({ scenarioId: 104, difficulty: "CEO" });
    // Reused: the forecast from the first render serves each slider position
    const { container: reused } = render(
      <BuildGenerators game={game} {...callbacks} />,
    );
    const reusedSlider = within(reused).getByRole("slider");
    fireEvent.keyDown(reusedSlider, { key: "ArrowRight" });
    fireEvent.keyDown(reusedSlider, { key: "ArrowRight" });
    expect(timeline).toHaveBeenCalledTimes(1);
    const reusedQuotes = quotes(reused);
    const reusedForecast = timeline.mock.results[0].value;
    // Fresh: an equal but distinct game state forces the forecast to be computed again
    const { container: fresh } = render(
      <BuildGenerators game={{ ...game }} {...callbacks} />,
    );
    const freshSlider = within(fresh).getByRole("slider");
    fireEvent.keyDown(freshSlider, { key: "ArrowRight" });
    fireEvent.keyDown(freshSlider, { key: "ArrowRight" });
    expect(timeline).toHaveBeenCalledTimes(2);

    expect(timeline.mock.results[1].value).toEqual(reusedForecast);
    expect(reusedSlider.getAttribute("aria-valuenow")).toBe(
      freshSlider.getAttribute("aria-valuenow"),
    );
    expect(reusedQuotes.charts.length).toBeGreaterThan(0);
    expect(quotes(fresh)).toEqual(reusedQuotes);
  });
});

// The O&M tests below use a 2024 start, which prices at the tables' published 2023 dollars.
it("shows natural-gas base, per-start, and daily-start estimated O&M", async () => {
  const game = createGame({ scenarioId: 111, difficulty: "CEO" });
  // Pin the quote era independently of the scenario preparation start.
  game.startingYear = 2024;
  game.date = { ...game.date, year: 2024 };
  const generator = GENERATORS(game, 419000000, [], []).find(
    (candidate) => candidate.name === "Natural Gas Peaker",
  );
  expect(generator).toBeDefined();

  render(
    <GeneratorBuildItem
      cash={1000000000}
      date={game.date}
      interestRate={game.interestRate}
      generator={generator!}
      location={game.location}
      seed={game.seed}
      onBuild={jest.fn()}
    />,
  );

  expect(
    screen.queryByText("Est. operations & maintenance"),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("$12M/yr")).not.toBeInTheDocument();
  expect(screen.queryByText("Flexible power")).toBeNull();
  expect(
    screen.queryByText(/Average output over a year/),
  ).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Show Natural Gas Peaker details" }),
  );

  const rows = screen.getAllByRole("row");
  for (const name of [
    /Fixed.*\$2\.88M/,
    /Variable.*\$1\.24\/MWh/,
    /Startup cost.*\$23\.1k\/start/,
    /Estimated annual upkeep.*\$12M\/yr/,
  ]) {
    const matches = rows.filter((row) => name.test(row.textContent || ""));
    expect(matches).toHaveLength(1);
    expect(matches[0]).toHaveAccessibleName(name);
    expect(matches[0]).toBeInTheDocument();
  }

  fireEvent.click(
    screen.getByRole("button", {
      name: "Review purchase of Natural Gas Peaker",
    }),
  );
  const impact = screen.getByRole("region", { name: "Expected impact" });
  expect(impact).not.toHaveTextContent("What changes");
  const comparison = within(
    screen.getByRole("table", { name: "Cash and loan comparison" }),
  );
  expect(comparison.getByRole("columnheader", { name: "Cash" })).toBeVisible();
  expect(comparison.getByRole("columnheader", { name: "Loan" })).toBeVisible();
  expect(
    comparison.getByRole("row", { name: /^Monthly payment/ }),
  ).toBeVisible();
  expect(impact).toHaveTextContent("Maintenance");
  expect(impact).not.toHaveTextContent("Estimated upkeep");
  expect(impact).not.toHaveTextContent("loan payments");
  expect(impact).toHaveTextContent("Online in");
  expect(impact).toHaveTextContent("Average output over a year");
  expect(impact).not.toHaveTextContent("Typical output");
  expect(impact).not.toHaveTextContent("weather may limit it");
  expect(impact).not.toHaveTextContent("largest forecast shortage");
  expect(
    comparison.getByRole("row", { name: /^Loan terms/ }),
  ).toHaveTextContent(/\d+\.\d+%\/yr · 30 yr/);
  expect(impact).not.toHaveTextContent("Loan:");
  expect(
    screen.queryByRole("table", { name: "Financing terms" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("Cash cost")).not.toBeInTheDocument();
  expect(screen.queryByText("Time to build")).not.toBeInTheDocument();

  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "close" }));
  // Watch this element leave after MUI's exit transition; repeated role searches can
  // starve its timer on a busy CI worker.
  await waitForElementToBeRemoved(dialog);
}, 15000);

it.each([
  ["Solar", /Direct emissions\s*None/],
  ["Wind", /Direct emissions\s*None/],
  ["Natural Gas Peaker", /Direct emissions\s*[\d.,]+\s*\w+\/MWh/],
  ["Biomass", /Direct emissions\s*1,180kg\/MWh/],
])(
  "reports %s direct emissions as a rate, or None when it burns nothing",
  (name, emissions) => {
    const game = createGame({ scenarioId: 111, difficulty: "CEO" });
    const generator = GENERATORS(game, 50e6, [], []).find(
      (candidate) => candidate.name === name,
    )!;
    render(
      <GeneratorBuildItem
        cash={1000000000}
        date={game.date}
        interestRate={game.interestRate}
        generator={generator}
        location={game.location}
        seed={game.seed}
        onBuild={jest.fn()}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: `Review purchase of ${name}` }),
    );
    const impact = screen.getByRole("region", { name: "Expected impact" });
    expect(impact).toHaveTextContent(emissions);
    expect(impact).not.toHaveTextContent("No direct emissions modeled");
    // A weather-driven plant's maximum is already in the title, so no subtext repeats it
    expect(impact).not.toHaveTextContent("weather may limit it");
    expect(impact).not.toHaveTextContent("loan payments");
  },
);

it("shows Coal's start charge without the representative-day breakdown", () => {
  const game = createGame({ scenarioId: 111, difficulty: "CEO" });
  // Pin the quote era independently of the scenario preparation start.
  game.startingYear = 2024;
  game.date = { ...game.date, year: 2024 };
  const generator = GENERATORS(game, 650000000, [], []).find(
    (candidate) => candidate.name === "Coal",
  );
  expect(generator).toBeDefined();

  render(
    <GeneratorBuildItem
      cash={1000000000}
      date={game.date}
      interestRate={game.interestRate}
      generator={generator!}
      location={game.location}
      seed={game.seed}
      onBuild={jest.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Show Coal details" }));

  expect(
    screen.getByRole("row", {
      name: /Startup cost.*\$52\.7k\/start/,
    }),
  ).toBeInTheDocument();
  expect(screen.queryByText(/Representative-day charge/)).toBeNull();
});

it("shows Oil's fixed, variable, and expected-output O&M", () => {
  const game = createGame({ scenarioId: 111, difficulty: "CEO" });
  // Pin the quote era independently of the scenario preparation start.
  game.startingYear = 2024;
  game.date = { ...game.date, year: 2024 };
  const generator = GENERATORS(game, 100000000, [], []).find(
    (candidate) => candidate.name === "Oil",
  );
  expect(generator).toBeDefined();

  render(
    <GeneratorBuildItem
      cash={1000000000}
      date={game.date}
      interestRate={game.interestRate}
      generator={generator!}
      location={game.location}
      seed={game.seed}
      onBuild={jest.fn()}
    />,
  );

  expect(
    screen.queryByText("Est. operations & maintenance"),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("$7.59M/yr")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Show Oil details" }));

  expect(
    screen.getByRole("row", {
      name: /Fixed.*\$3\.09M\/yr/,
    }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("row", {
      name: /Variable.*\$25\.7\/MWh/,
    }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("row", {
      name: /Estimated annual upkeep.*\$7\.6M\/yr/,
    }),
  ).toBeInTheDocument();
  expect(screen.queryByText("Startup cost")).toBeNull();
});

it("keeps primary generator metrics visible and discloses secondary details", () => {
  const game = createGame({ scenarioId: 104, difficulty: "CEO" });
  const generator = GENERATORS(game, 419000000, [], []).find(
    (candidate) => candidate.name === "Natural Gas Peaker",
  )!;

  render(
    <GeneratorBuildItem
      cash={1000000000}
      date={game.date}
      interestRate={game.interestRate}
      generator={generator}
      location={game.location}
      seed={game.seed}
      advantages={["Fastest online", "Lowest lifetime cost"]}
      onBuild={jest.fn()}
    />,
  );

  expect(screen.getByText("Natural Gas Peaker")).toBeInTheDocument();
  expect(screen.getByText("On demand")).toBeInTheDocument();
  expect(
    screen.getByRole("img", { name: "Available on demand." }),
  ).toBeInTheDocument();
  expect(
    screen.queryByText(/largest forecast shortage/),
  ).not.toBeInTheDocument();
  expect(screen.getByText("Build cost")).toBeInTheDocument();
  expect(screen.getByText("Build time")).toBeInTheDocument();
  expect(screen.queryByText("Fastest online")).not.toBeInTheDocument();
  expect(screen.queryByText("Cost per MWh")).not.toBeInTheDocument();
  expect(screen.queryByText("Emissions")).not.toBeInTheDocument();

  fireEvent.click(
    screen.getByRole("button", { name: "Show Natural Gas Peaker details" }),
  );

  expect(
    screen.getByRole("group", { name: "Generator advantages" }),
  ).toHaveTextContent("Fastest online");
  expect(screen.getByText("Lifetime cost")).toBeVisible();
  expect(screen.getByText("Direct emissions")).toBeVisible();
});

it("keeps the active lifetime-cost sort metric visible on collapsed cards", () => {
  const game = createGame({ scenarioId: 104, difficulty: "CEO" });
  const generator = GENERATORS(game, 419000000, [], []).find(
    (candidate) => candidate.name === "Natural Gas Peaker",
  )!;

  render(
    <GeneratorBuildItem
      cash={1000000000}
      date={game.date}
      interestRate={game.interestRate}
      generator={generator}
      location={game.location}
      seed={game.seed}
      secondaryMetric="lcWh"
      onBuild={jest.fn()}
    />,
  );

  expect(screen.getByText("Cost per MWh")).toBeVisible();
});

it("submits a generator purchase only once on a double-click", () => {
  const game = createGame({ scenarioId: 104, difficulty: "CEO" });
  const generator = GENERATORS(game, 419000000, [], []).find(
    (candidate) => candidate.name === "Natural Gas Peaker",
  )!;
  const onBuild = jest.fn();

  render(
    <GeneratorBuildItem
      cash={1000000000}
      date={game.date}
      interestRate={game.interestRate}
      generator={generator}
      location={game.location}
      seed={game.seed}
      onBuild={onBuild}
    />,
  );

  fireEvent.click(
    screen.getByRole("button", {
      name: "Review purchase of Natural Gas Peaker",
    }),
  );
  const takeLoan = screen.getByRole("button", { name: "Take loan" });
  fireEvent.click(takeLoan);
  fireEvent.click(takeLoan);

  expect(onBuild).toHaveBeenCalledTimes(1);
});

it("explains affordability and hides comparison when a build is disabled", () => {
  const game = createGame({ scenarioId: 104, difficulty: "CEO" });
  const generator = GENERATORS(game, 419000000, [], []).find(
    (candidate) => candidate.name === "Natural Gas Peaker",
  )!;

  render(
    <GeneratorBuildItem
      cash={0}
      date={game.date}
      interestRate={game.interestRate}
      generator={generator}
      location={game.location}
      seed={game.seed}
      onCompare={jest.fn()}
      onBuild={jest.fn()}
    />,
  );

  expect(
    screen.getByText(/^Need \$.+ down payment · you have \$0$/),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: /Compare Natural Gas Peaker/ }),
  ).toBeNull();
  expect(
    screen.getByRole("button", {
      name: "Review purchase of Natural Gas Peaker",
    }),
  ).toBeDisabled();
});

it("explains unavailable technologies and hides their comparison button", () => {
  const game = createGame({ scenarioId: 100, difficulty: "CEO" });
  const availableGenerator = GENERATORS(game, 1000000, [], [500]).find(
    (candidate) => candidate.name === "Solar",
  )!;
  const generator = {
    ...availableGenerator,
    name: "Unavailable Solar",
    available: false,
  };

  render(
    <GeneratorBuildItem
      cash={1000000000}
      date={game.date}
      interestRate={game.interestRate}
      generator={generator}
      location={game.location}
      seed={game.seed}
      onCompare={jest.fn()}
      onBuild={jest.fn()}
    />,
  );

  expect(screen.getByText("Not available here yet.")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: /Compare Unavailable Solar/ }),
  ).toBeNull();
  expect(
    screen.getByRole("button", {
      name: "Review purchase of Unavailable Solar",
    }),
  ).toBeDisabled();
});

it("draws each generator's typical year against one shared scale", () => {
  const game = createGame({ scenarioId: 100, difficulty: "Employee" });
  const monthly = jest.spyOn(ExpectedOutput, "expectedMonthlyOutputShape");
  render(
    <GameToolMemoryContext.Provider
      value={new Map<string, unknown>([["generators.size", 10]])}
    >
      <BuildGenerators
        game={game}
        onBack={jest.fn()}
        onBuildGenerator={jest.fn()}
      />
    </GameToolMemoryContext.Provider>,
  );

  const cards = screen.getAllByRole("button", {
    name: /^Review purchase of/,
  });
  // Once per generator in the list, not again inside each card
  expect(monthly).toHaveBeenCalledTimes(cards.length);
  monthly.mockRestore();

  expect(
    screen.getAllByRole("img", { name: /^Typical year|on demand/ }),
  ).toHaveLength(cards.length);
  expect(
    screen.getAllByRole("img", { name: /^Typical year: .*lowest in/ }).length,
  ).toBeGreaterThan(0);
  expect(
    screen.getAllByText(/^[A-Z][a-z]{2}: \d+% capacity$/).length,
  ).toBeGreaterThan(0);
  expect(screen.getAllByText("On demand").length).toBeGreaterThan(0);
  expect(
    screen.getByText(/^[A-Z][a-z]{2}: \d+% of typical water$/),
  ).toBeVisible();
  expect(
    screen.getByRole("img", { name: /^Typical year of water inflow: / }),
  ).toBeInTheDocument();
});

it.each(["weather", "water-inflow"] as const)(
  "rounds low and over-nameplate %s output once in captions and summaries",
  (kind) => {
    const game = createGame({ scenarioId: 100, difficulty: "Employee" });
    const generator = GENERATORS(game, 1000000, [], [500]).find(
      (candidate) => candidate.name === "Solar",
    )!;
    render(
      <GeneratorBuildItem
        cash={1e9}
        date={game.date}
        interestRate={game.interestRate}
        generator={generator}
        location={game.location}
        seed={game.seed}
        outputShape={{
          kind,
          monthly: [1.449, ...Array(11).fill(0.0449)],
          lowMonth: 1,
          mean: 0.16,
        }}
        onBuild={jest.fn()}
      />,
    );
    const metric = screen.getByRole("group", { name: /Typical monthly/ });
    const unit = kind === "weather" ? "capacity" : "of typical water";
    expect(metric).toHaveTextContent(`Feb: 4.5% ${unit}`);
    expect(
      screen.getByRole("img", { name: /^Typical year/ }),
    ).toHaveAccessibleName(
      /highest in January at 140%, lowest in February at 4.5%/,
    );
    fireEvent.keyDown(metric, { key: "Home" });
    expect(metric).toHaveTextContent(`Jan: 140% ${unit}`);
  },
);

it.each(["weather", "water-inflow"] as const)(
  "inspects each %s month and restores the low month after leaving",
  (kind) => {
    const game = createGame({ scenarioId: 100, difficulty: "Employee" });
    const generator = GENERATORS(game, 1000000, [], [500]).find(
      (candidate) => candidate.name === "Solar",
    )!;
    const monthly = [
      0.12, 0.23, 0.34, 0.45, 0.56, 0.67, 0.78, 0.07, 0.89, 1, 0.21, 0.32,
    ];
    render(
      <GeneratorBuildItem
        cash={1e9}
        date={game.date}
        interestRate={game.interestRate}
        generator={generator}
        location={game.location}
        seed={game.seed}
        outputShape={{ kind, monthly, lowMonth: 7, mean: 0.47 }}
        onBuild={jest.fn()}
      />,
    );
    const unit = kind === "weather" ? "capacity" : "of typical water";
    const chart = screen.getByRole("img", { name: /^Typical year/ });
    const bounds = jest
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({
        left: 10,
        width: 96,
      } as DOMRect);
    const metric = screen.getByRole("group", { name: /Typical monthly/ });
    expect(metric).toHaveTextContent(`Aug: 7% ${unit}`);
    const months = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];
    months.forEach((month, index) => {
      fireEvent(
        chart,
        new MouseEvent("pointermove", {
          bubbles: true,
          clientX: 10 + (index / 11) * 96,
        }),
      );
      expect(metric).toHaveTextContent(
        `${month}: ${Math.round(monthly[index] * 100)}% ${unit}`,
      );
    });
    fireEvent.pointerLeave(metric);
    expect(metric).toHaveTextContent(`Aug: 7% ${unit}`);
    fireEvent(
      chart,
      new MouseEvent("pointerdown", { bubbles: true, clientX: 10 }),
    );
    expect(metric).toHaveTextContent(`Jan: 12% ${unit}`);
    fireEvent.pointerCancel(metric);
    expect(metric).toHaveTextContent(`Aug: 7% ${unit}`);
    for (const key of ["ArrowUp", "ArrowDown"]) {
      const navigation = new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      });
      fireEvent(metric, navigation);
      expect(navigation.defaultPrevented).toBe(false);
      expect(metric).toHaveTextContent(`Aug: 7% ${unit}`);
    }
    fireEvent.focus(metric);
    fireEvent.keyDown(metric, { key: "ArrowRight" });
    expect(metric).toHaveTextContent(`Sep: 89% ${unit}`);
    fireEvent.keyDown(metric, { key: "Home" });
    fireEvent.keyDown(metric, { key: "ArrowLeft" });
    expect(metric).toHaveTextContent(`Jan: 12% ${unit}`);
    fireEvent.keyDown(metric, { key: "End" });
    fireEvent.keyDown(metric, { key: "ArrowRight" });
    expect(metric).toHaveTextContent(`Dec: 32% ${unit}`);
    fireEvent.blur(metric);
    expect(metric).toHaveTextContent(`Aug: 7% ${unit}`);
    bounds.mockRestore();
  },
);

it("pins up to three current-grid choices into a comparison tray", () => {
  const game = createGame({ scenarioId: 100, difficulty: "Employee" });
  render(
    <BuildGenerators
      game={game}
      onBack={jest.fn()}
      onBuildGenerator={jest.fn()}
    />,
  );

  const compare = screen.getAllByRole("button", { name: /^Compare / });
  fireEvent.click(compare[0]);
  fireEvent.click(compare[1]);
  expect(
    screen.getByRole("region", { name: "Generator comparison" }),
  ).toHaveTextContent("Comparing 2/3");
});

it("lets the current tile compare its eligible technology even when three hidden choices are remembered", () => {
  const game = createGame({ scenarioId: 116, seed: 611 });
  game.timeline[0].cash = 1e12;
  game.territoryNetwork!.tilePurchases.push({
    tileId: "parcel-7:site-0",
    minute: 0,
    price: 18e6,
  });
  const tile = TerritoryTileData.TERRITORY_TILES.find(
    (candidate) =>
      candidate.territoryId === "parcel-7" && candidate.hydroSiteId,
  )!;
  const memory = new Map<string, unknown>([
    ["generators.compared", ["Coal", "Solar", "Wind"]],
    ["generators.size", wToSliderTick(20e6)],
  ]);
  render(
    <GameToolMemoryContext.Provider value={memory}>
      <BuildGenerators
        game={game}
        lockedTileId={tile.id}
        onBack={jest.fn()}
        onBuildGenerator={jest.fn()}
      />
    </GameToolMemoryContext.Provider>,
  );
  const compare = screen.getByRole("button", { name: "Compare Hydro" });
  expect(compare).toBeEnabled();
  fireEvent.click(compare);
  expect(
    screen.getByRole("region", { name: "Generator comparison" }),
  ).toHaveTextContent("Comparing 1/3");
});

it("keeps comparison with the scrolling catalog when Fleet is hidden or space is constrained", () => {
  const game = createGame({ scenarioId: 100, difficulty: "Employee" });
  const workspace = (fleetVisible: boolean, constrained = false) => (
    <GameWorkspaceLayoutContext.Provider
      value={{
        ...workspaceLayout(1920, 1),
        fleetVisible,
        constrained,
      }}
    >
      <BuildGenerators
        game={game}
        onBack={jest.fn()}
        onBuildGenerator={jest.fn()}
      />
    </GameWorkspaceLayoutContext.Provider>
  );
  const view = render(workspace(false));
  fireEvent.click(screen.getAllByRole("button", { name: /^Compare / })[0]);
  const options = screen.getByRole("list", { name: "Generator options" });
  expect(
    within(options).getByRole("region", { name: "Generator comparison" }),
  ).toBeVisible();
  view.rerender(workspace(true));
  expect(
    within(options).queryByRole("region", { name: "Generator comparison" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("region", { name: "Generator comparison" }),
  ).toBeVisible();
  view.rerender(workspace(true, true));
  expect(
    within(options).getByRole("region", { name: "Generator comparison" }),
  ).toBeVisible();
});

it("remembers dismissal of Hydro help when reopening the build screen", () => {
  localStorage.removeItem("hydroPrimerSeen");
  const game = createGame({ scenarioId: 103 });
  const callbacks = { onBack: jest.fn(), onBuildGenerator: jest.fn() };
  const memory = new Map<string, unknown>([["generators.size", 5]]);
  const catalog = () => (
    <GameToolMemoryContext.Provider value={memory}>
      <BuildGenerators game={game} {...callbacks} />
    </GameToolMemoryContext.Provider>
  );
  const view = render(catalog());
  fireEvent.click(
    screen.getByRole("button", { name: "Use max size for Hydro" }),
  );
  const help = screen.getByRole("region", { name: "About Hydro" });
  expect(help).toHaveTextContent(
    "Each plant uses a whole hydro site, even a smaller one",
  );
  fireEvent.click(
    within(help).getByRole("button", { name: "Dismiss About Hydro" }),
  );
  expect(screen.queryByRole("region", { name: "About Hydro" })).toBeNull();
  expect(localStorage.getItem("hydroPrimerSeen")).toBe("true");
  expect(
    screen.getByRole("button", { name: "Review purchase of Hydro" }),
  ).toBeInTheDocument();
  view.unmount();
  render(catalog());
  expect(screen.queryByRole("region", { name: "About Hydro" })).toBeNull();
  localStorage.removeItem("hydroPrimerSeen");
});

it("keeps the map catalogue Hydro shortcut off the shared generator slider", () => {
  const game = createGame({ scenarioId: 103, seed: 123 });
  const onPickSite = jest.fn();
  const memory = new Map<string, unknown>();
  const view = () => (
    <GameToolMemoryContext.Provider value={memory}>
      <BuildGenerators
        game={game}
        onBack={jest.fn()}
        onBuildGenerator={jest.fn()}
        onPickSite={onPickSite}
      />
    </GameToolMemoryContext.Provider>
  );
  const { unmount } = render(view());
  const slider = screen.getByRole("slider", { name: "Generator capacity" });
  const tick = String(wToSliderTick(5e6));
  fireEvent.change(slider, { target: { value: tick } });
  const solar = screen
    .getAllByRole("listitem")
    .find((item) => item.getAttribute("data-build-option") === "Solar");
  const solarAtSharedSize = solar?.textContent;
  expect(solarAtSharedSize).toBeTruthy();
  const selectHydro = () =>
    screen.getByRole("button", { name: "Select site for Hydro" });
  expect(selectHydro()).toBeEnabled();
  fireEvent.click(
    screen.getByRole("button", { name: "Use max size for Hydro" }),
  );
  expect(slider).toHaveValue(tick);
  expect(solar?.textContent).toBe(solarAtSharedSize);
  expect(selectHydro()).toBeEnabled();
  fireEvent.click(selectHydro());
  expect(onPickSite).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Hydro", peakW: 10e6 }),
  );

  unmount();
  render(view());
  expect(
    screen.getByRole("slider", { name: "Generator capacity" }),
  ).toHaveValue(tick);
  // The shortcut is a per-opening choice: reopening offers it again at the shared size.
  expect(
    screen.getByRole("button", { name: "Use max size for Hydro" }),
  ).toBeInTheDocument();
  expect(selectHydro()).toBeEnabled();
});

it("quotes a chosen Hydro site without moving the shared slider", () => {
  const game = createGame({ scenarioId: 103, seed: 123, difficulty: "CEO" });
  const remaining = getHydroAvailability(game, 1e6).remaining;
  const site = HYDRO_SITES["conemaugh-hydro-plant-us"];
  occupyHydroSites(
    game,
    remaining
      .filter((candidate) => candidate.id !== site.id)
      .map(({ id }) => id),
  );
  const tile = regionalMapViews(game).find(
    (view) => view.tile.hydroSiteId === site.id,
  );
  expect(tile?.tile.hydroSiteId).toBe(site.id);
  game.timeline[0].cash = 1e12;
  const onBuild = jest.fn();
  render(
    <GameToolMemoryContext.Provider
      value={new Map<string, unknown>([["generators.size", 9]])}
    >
      <BuildGenerators
        game={game}
        lockedTileId={tile!.tile.id}
        onBack={jest.fn()}
        onBuildGenerator={onBuild}
      />
    </GameToolMemoryContext.Provider>,
  );
  const slider = screen.getByRole("slider");
  const before = slider.getAttribute("aria-valuenow");
  // Below the site's own maximum, the shared size still fits it, so the review is open.
  expect(
    screen.getByRole("button", { name: "Review purchase of Hydro" }),
  ).toBeEnabled();
  fireEvent.click(
    screen.getByRole("button", { name: "Use max size for Hydro" }),
  );
  expect(slider).toHaveAttribute("aria-valuenow", before!);
  expect(
    screen.queryByRole("button", { name: "Use max size for Hydro" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByText(new RegExp("Site: " + HYDRO_SITES[site.id].name)),
  ).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Review purchase of Hydro" }),
  );
  expect(screen.getByRole("dialog")).toHaveTextContent(
    "uses the whole site. Cancel construction or sell the dam to free the site.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Pay cash" }));
  expect(onBuild).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Hydro", peakW: site.maxPeakW }),
    false,
    undefined,
    tile!.tile.id,
    expect.any(String),
  );
});

it.each([103, 110, 115, 116, "custom", "exhausted sites"] as const)(
  "keeps geothermal behind buildable options with an explanation for %s",
  (inventory) => {
    const game =
      inventory === "custom"
        ? createGame({
            scenarioId: DEFAULT_CUSTOM_SCENARIO.id,
            scenario: {
              ...DEFAULT_CUSTOM_SCENARIO,
              location: {
                ...LOCATIONS.SF,
                resources: { geothermal: false },
              },
            },
          })
        : createGame({
            scenarioId: typeof inventory === "number" ? inventory : 103,
          });
    if (inventory === "exhausted sites") {
      game.location = {
        ...game.location,
        resources: { ...game.location.resources, geothermal: true },
      };
      const template = game.facilities.find(
        (facility) => !isStorage(facility),
      )!;
      game.facilities = Array.from({ length: 4 }, (_, id) => ({
        ...template,
        id,
        name: "Geothermal",
        fuel: "Geothermal",
      }));
    }
    render(
      <BuildGenerators
        game={game}
        focusFuel="Geothermal"
        onBack={jest.fn()}
        onBuildGenerator={jest.fn()}
      />,
    );
    const review = screen.getByRole("button", {
      name: "Review purchase of Geothermal",
    });
    expect(review).toBeDisabled();
    const card = screen.getAllByRole("listitem").find((item) =>
      within(item).queryByRole("button", {
        name: "Review purchase of Geothermal",
      }),
    )!;
    expect(card).toHaveTextContent(
      inventory === "exhausted sites"
        ? /used all 4 sites/
        : inventory === 116
          ? /No sites of this type remain in this territory/
          : /No geothermal sites near/,
    );
    expect(card).not.toHaveTextContent("in this game");
    expect(
      within(card).queryByRole("button", {
        name: "Compare Geothermal",
      }),
    ).not.toBeInTheDocument();
    expect(
      within(card).queryByRole("button", {
        name: "Show Geothermal details",
      }),
    ).not.toBeInTheDocument();
    const unavailable = [review];
    if (getHydroAvailability(game, 1000000).remaining.length === 0) {
      unavailable.push(
        screen.getByRole("button", { name: "Review purchase of Hydro" }),
      );
    }
    for (const order of [
      "Build cost",
      "Build time",
      "Cost per MWh",
      "Emissions",
    ]) {
      fireEvent.click(
        screen.getByRole("button", { name: /^Sort facilities:/ }),
      );
      fireEvent.click(screen.getByRole("menuitem", { name: order }));
      const reviews = screen.getAllByRole<HTMLButtonElement>("button", {
        name: /^Review purchase of/,
      });
      const enabled = reviews.filter((button) => !button.disabled);
      expect(reviews.slice(0, enabled.length)).toEqual(enabled);
      for (const button of unavailable)
        expect(
          reviews.findIndex((review) => review === button),
        ).toBeGreaterThanOrEqual(enabled.length);
    }
  },
);

it("keeps geothermal build controls available where the resource exists", () => {
  const game = createGame({ scenarioId: 100 });
  game.timeline = game.timeline.map((tick) => ({ ...tick, cash: 1e12 }));
  render(
    <BuildGenerators
      game={game}
      onBack={jest.fn()}
      onBuildGenerator={jest.fn()}
    />,
  );
  expect(
    screen.getByRole("button", { name: "Review purchase of Geothermal" }),
  ).toBeEnabled();
  expect(
    screen.getByRole("button", { name: "Show Geothermal details" }),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Compare Geothermal" }),
  ).toBeVisible();
});

it("updates fit counts and distinguishes exhausted and unavailable Hydro inventories", () => {
  const game = createGame({ scenarioId: 103 });
  game.facilities = [];
  game.commissionedHydroSiteIds = [];
  const onBuild = jest.fn();
  const { rerender } = render(
    <BuildGenerators
      game={game}
      onBack={jest.fn()}
      onBuildGenerator={onBuild}
    />,
  );
  const sites = getHydroAvailability(game, 1000000).remaining;
  expect(sites.length).toBeGreaterThan(0);
  occupyHydroSites(
    game,
    sites.map(({ id }) => id),
  );
  rerender(
    <BuildGenerators
      game={{ ...game }}
      onBack={jest.fn()}
      onBuildGenerator={onBuild}
    />,
  );
  expect(screen.queryByText(/sites left/)).not.toBeInTheDocument();
  expect(
    screen.getByText("No remaining buildable locations"),
  ).toBeInTheDocument();
  const reviews = screen.getAllByRole<HTMLButtonElement>("button", {
    name: /Review purchase of/,
  });
  const enabled = reviews.filter((button) => !button.disabled);
  expect(reviews.slice(0, enabled.length)).toEqual(enabled);
  expect(
    screen.getByRole("button", { name: "Review purchase of Hydro" }),
  ).toBeDisabled();
  game.location = { ...game.location, lat: game.location.lat + 1 };
  rerender(
    <BuildGenerators
      game={{ ...game }}
      onBack={jest.fn()}
      onBuildGenerator={onBuild}
    />,
  );
  expect(
    screen.getByText("No remaining buildable locations"),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Review purchase of Hydro" }),
  ).toBeDisabled();
});

describe("weather hardening in the purchase dialog", () => {
  // Carbon Fee moved to Pittsburgh: a cold climate that also sees some hail
  function coldGame() {
    const scenario = SCENARIOS.find((candidate) => candidate.id === 100)!;
    const game = createGame({
      scenario: { ...scenario, locationId: "PIT" },
      scenarioId: 100,
    });
    game.timeline[0].cash = 1e12;
    return game;
  }

  function showBuildList(onBuild = jest.fn()) {
    render(
      <BuildGenerators
        game={coldGame()}
        onBack={jest.fn()}
        onBuildGenerator={onBuild}
      />,
    );
    return onBuild;
  }

  it("prices the default cold-weather package and builds without it when cleared", () => {
    const onBuild = showBuildList();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Review purchase of Natural Gas Peaker",
      }),
    );
    const dialog = screen.getByRole("dialog");
    const option = within(dialog).getByRole("checkbox", {
      name: /^Cold-weather package \+\$/,
    });
    expect(option).toBeChecked();
    expect(option).toHaveAccessibleDescription(
      "Rated to \u221230°C instead of \u22128°C; halves losses from cold and freezes. Recommended here: winters often drop below \u22128°C.",
    );
    const comparison = within(dialog).getByRole("table", {
      name: "Cash and loan comparison",
    });
    const due = within(comparison).getByRole("row", { name: /^Due now/ });
    const withPackage = due.textContent;
    fireEvent.click(option);
    expect(due.textContent).not.toEqual(withPackage);
    fireEvent.click(within(dialog).getByRole("button", { name: "Pay cash" }));
    const [quote, financed] = onBuild.mock.calls[0];
    expect(financed).toBe(false);
    expect(quote.fuel).toBe("Natural Gas");
    expect(quote.resilience).toEqual({
      coldWeatherPackage: false,
      designMinTempC: -8,
    });
    expect(quote.resilienceExtraBuildCost).toBeUndefined();
  });

  it.each(["Natural Gas Peaker", "Coal", "Nuclear", "Wind"])(
    "offers permanent winterization when buying %s in Deep Freeze",
    (name) => {
      const game = createGame({ scenarioId: 107 });
      game.timeline[0].cash = 1e12;
      const onBuild = jest.fn();
      render(
        <BuildGenerators
          game={game}
          onBack={jest.fn()}
          onBuildGenerator={onBuild}
        />,
      );
      fireEvent.click(
        screen.getByRole("button", { name: `Review purchase of ${name}` }),
      );
      const dialog = screen.getByRole("dialog");
      const option = within(dialog).getByRole("checkbox", {
        name: /^Cold-weather package/,
      });
      expect(option).not.toBeChecked();
      fireEvent.click(option);
      fireEvent.click(within(dialog).getByRole("button", { name: "Pay cash" }));
      expect(onBuild.mock.calls[0][0].resilience.coldWeatherPackage).toBe(true);
    },
  );

  it("offers solar trackers at build, described by annual energy gain", () => {
    const onBuild = showBuildList();
    fireEvent.click(
      screen.getByRole("button", { name: "Review purchase of Solar" }),
    );
    const dialog = screen.getByRole("dialog");
    const option = within(dialog).getByRole("checkbox", {
      name: /^Solar trackers \+\$/,
    });
    expect(option).not.toBeChecked();
    expect(option).toHaveAccessibleDescription(
      /20% more energy a year.*morning and evening.*Stows in hail\. Can't be added later\./,
    );
    fireEvent.click(option);
    fireEvent.click(within(dialog).getByRole("button", { name: "Pay cash" }));
    const [quote] = onBuild.mock.calls[0];
    expect(quote.resilience).toMatchObject({
      solarTrackers: true,
    });
    expect(quote.resilience.trackerHailDamageFactor).toBeGreaterThan(0);
  });

  function gasItem(cash: number, onBuild = jest.fn(), startingGrid = false) {
    const game = coldGame();
    const quote = GENERATORS(game, 419000000, [], []).find(
      (candidate) => candidate.name === "Natural Gas Peaker",
    )!;
    render(
      <GeneratorBuildItem
        cash={cash}
        date={game.date}
        game={
          startingGrid
            ? {
                ...game,
                multiplayer: {
                  buildingStartingGrid: true,
                } as typeof game.multiplayer,
              }
            : undefined
        }
        interestRate={game.interestRate}
        generator={quote}
        location={game.location}
        seed={game.seed}
        resilienceOptions={resilienceBuildOptions(quote, game)}
        withResilience={(selection) =>
          withResilienceOptions(quote, game, selection)
        }
        onBuild={onBuild}
      />,
    );
    return {
      packaged: withResilienceOptions(quote, game, {
        coldWeatherPackage: true,
      }),
      plain: withResilienceOptions(quote, game, {}),
      onBuild,
    };
  }

  it("explains an unaffordable package without a loan in a starting grid", () => {
    const game = coldGame();
    const quote = GENERATORS(game, 419000000, [], []).find(
      (candidate) => candidate.name === "Natural Gas Peaker",
    )!;
    const plain = withResilienceOptions(quote, game, {}).buildCost;
    gasItem((plain + quote.buildCost) / 2, jest.fn(), true);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Review purchase of Natural Gas Peaker",
      }),
    );
    expect(
      within(screen.getByRole("dialog")).getByText(
        "Uncheck to afford the build cost.",
      ),
    ).toHaveClass("resilienceBuildOptionWarning");
  });

  it("keeps the card buyable when only the default package is unaffordable", () => {
    const game = coldGame();
    const quote = GENERATORS(game, 419000000, [], []).find(
      (candidate) => candidate.name === "Natural Gas Peaker",
    )!;
    const plainDownpayment =
      DOWNPAYMENT_PERCENT * withResilienceOptions(quote, game, {}).buildCost;
    const packagedDownpayment = DOWNPAYMENT_PERCENT * quote.buildCost;
    const cash = (plainDownpayment + packagedDownpayment) / 2;
    const { onBuild } = gasItem(cash);

    expect(screen.getByText("Incl. cold-weather package")).toBeVisible();
    const review = screen.getByRole("button", {
      name: "Review purchase of Natural Gas Peaker",
    });
    expect(review).toBeEnabled();
    fireEvent.click(review);
    const dialog = screen.getByRole("dialog");
    const option = within(dialog).getByRole("checkbox", {
      name: /^Cold-weather package/,
    });
    expect(option).toBeChecked();
    expect(option).toHaveAccessibleDescription(
      /Uncheck to afford the downpayment\.$/,
    );
    expect(
      within(dialog).getByText("Uncheck to afford the downpayment."),
    ).toHaveClass("resilienceBuildOptionWarning");
    expect(
      within(dialog).getByRole("button", { name: "Take loan" }),
    ).toBeDisabled();
    fireEvent.click(option);
    fireEvent.click(within(dialog).getByRole("button", { name: "Take loan" }));
    expect(onBuild).toHaveBeenCalledWith(
      true,
      { coldWeatherPackage: false },
      undefined,
    );
  });

  it("prices cash, downpayment and loan from the selected quote", () => {
    const cash = 1e12;
    const { packaged, plain, onBuild } = gasItem(cash);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Review purchase of Natural Gas Peaker",
      }),
    );
    const dialog = screen.getByRole("dialog");
    const comparison = within(dialog).getByRole("table", {
      name: "Cash and loan comparison",
    });
    const due = within(comparison).getByRole("row", { name: /^Due now/ });
    const [cashDue, loanDue] = within(due).getAllByRole("cell");
    expect(cashDue).toHaveTextContent(formatPurchasePrice(packaged.buildCost));
    expect(loanDue).toHaveTextContent(
      formatPurchasePrice(DOWNPAYMENT_PERCENT * packaged.buildCost),
    );
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: /^Cold-weather package/ }),
    );
    expect(cashDue).toHaveTextContent(formatPurchasePrice(plain.buildCost));
    expect(loanDue).toHaveTextContent(
      formatPurchasePrice(DOWNPAYMENT_PERCENT * plain.buildCost),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Take loan" }));
    expect(onBuild).toHaveBeenCalledWith(
      true,
      { coldWeatherPackage: false },
      undefined,
    );
  });
});

it("opens at the fleet average and remembers the player's chosen generator size", () => {
  const game = createGame({ scenarioId: 100 });
  game.facilities = [15e6, 20e6, 30e6].map((peakW, index) => ({
    ...game.facilities[0],
    id: index + 1,
    peakW,
  }));
  const memory = new Map<string, unknown>();
  const catalog = () => (
    <GameToolMemoryContext.Provider value={memory}>
      <BuildGenerators
        game={game}
        onBack={jest.fn()}
        onBuildGenerator={jest.fn()}
      />
    </GameToolMemoryContext.Provider>
  );
  const view = render(catalog());
  expect(screen.getByRole("slider")).toHaveAccessibleName(/20MW/);
  fireEvent.keyDown(screen.getByRole("slider"), { key: "ArrowRight" });
  view.unmount();
  render(catalog());
  expect(screen.getByRole("slider")).toHaveAccessibleName(/30MW/);
});

it("opens late campaign construction near inherited demand and remembers later size choices", () => {
  const game = createGame({ scenarioId: 117, seed: 611 });
  const offset = (1962 - 1882) * 12 * MINUTES_PER_MONTH;
  game.scenarioId = 121;
  game.date = getDateFromMinute(offset, game.startingYear);
  game.campaign!.peakMW = 1.2;
  game.timeline = game.timeline.map((tick) => ({
    ...tick,
    minute: tick.minute + offset,
    cash: 1e9,
  }));
  const memory = new Map<string, unknown>();
  const catalog = () => (
    <GameToolMemoryContext.Provider value={memory}>
      <BuildGenerators
        game={game}
        onBack={jest.fn()}
        onBuildGenerator={jest.fn()}
      />
    </GameToolMemoryContext.Provider>
  );
  const view = render(catalog());
  const slider = screen.getByRole("slider");
  expect(slider).toHaveAttribute("aria-valuetext", "2MW");
  expect(slider).toHaveAttribute("min", "0");
  expect(slider).toHaveAttribute("max", "11");
  fireEvent.keyDown(slider, { key: "ArrowRight" });
  view.unmount();
  render(catalog());
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "3MW");
});

it.each([undefined, "Natural Gas"] as const)(
  "sorts generators by lowest direct emissions with initial fuel focus %s",
  (focusFuel) => {
    const game = createGame({ scenarioId: 111, difficulty: "CEO" });
    game.timeline = game.timeline.map((tick) => ({ ...tick, cash: 1e12 }));
    render(
      <GameToolMemoryContext.Provider
        value={new Map([["generators.size", wToSliderTick(1e6)]])}
      >
        <BuildGenerators
          game={game}
          focusFuel={focusFuel}
          onBack={jest.fn()}
          onBuildGenerator={jest.fn()}
        />
      </GameToolMemoryContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Sort facilities:/ }));
    const choices = screen.getAllByRole("menuitem");
    expect(choices[choices.length - 1]).toHaveTextContent("Emissions");
    fireEvent.click(screen.getByRole("menuitem", { name: "Emissions" }));
    const choicesInOrder = screen.getAllByRole("button", {
      name: /^Review purchase of /,
    });
    const index = (name: string) => {
      const label = `Review purchase of ${name}`;
      const matches = choicesInOrder.filter(
        (button) => button.getAttribute("aria-label") === label,
      );
      expect(matches).toHaveLength(1);
      expect(matches[0]).toHaveAccessibleName(label);
      return choicesInOrder.indexOf(matches[0]);
    };
    expect(index("Solar")).toBeLessThan(index("Natural Gas CC"));
    expect(index("Natural Gas CC")).toBeLessThan(index("Natural Gas Peaker"));
    expect(index("Natural Gas Peaker")).toBeLessThan(index("Coal"));
    expect(index("Coal")).toBeLessThan(index("Oil"));
  },
);

it("updates quoted build costs when the local currency context changes", () => {
  const game = createGame({ scenarioId: 100 });
  const generator = GENERATORS(game, 100e6, [], []).find(
    (candidate) => candidate.name === "Natural Gas Peaker",
  )!;
  const quote = (code: string) => (
    <CurrencyContext.Provider value={currencyByCode(code)}>
      <GeneratorBuildItem
        cash={1e9}
        date={game.date}
        interestRate={game.interestRate}
        generator={generator}
        location={game.location}
        seed={game.seed}
        onBuild={jest.fn()}
      />
    </CurrencyContext.Provider>
  );
  const view = render(quote("JPY"));
  expect(
    screen.getByText(
      formatPurchasePrice(generator.buildCost, currencyByCode("JPY")),
    ),
  ).toBeInTheDocument();
  view.rerender(quote("ZMW"));
  expect(
    screen.getByText(
      formatPurchasePrice(generator.buildCost, currencyByCode("ZMW")),
    ),
  ).toBeInTheDocument();
});

it("keeps the tile purchase review open when the host rejects construction", async () => {
  const game = createGame({ scenarioId: 116, seed: 611 });
  game.timeline[0].cash = 1e12;
  const wind = GENERATORS(game, 30e6, [], []).find(
    ({ name }) => name === "Wind",
  )!;
  const tile = availableTerritoryTiles(game, wind, "champlain")[0];
  const onBack = jest.fn();
  const onBuildGenerator = jest
    .fn()
    .mockResolvedValueOnce({
      status: "rejected",
      message: "This site was just occupied.",
    })
    .mockResolvedValueOnce({ status: "accepted", facilityId: 123 });
  const memory = new Map<string, unknown>([
    ["generators.size", wToSliderTick(30e6)],
  ]);
  render(
    <GameToolMemoryContext.Provider value={memory}>
      <BuildGenerators
        game={game}
        lockedTileId={tile.id}
        onBack={onBack}
        onBuildGenerator={onBuildGenerator}
      />
    </GameToolMemoryContext.Provider>,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Review purchase of Wind" }),
  );
  const dialog = screen.getByRole("dialog");
  const pay = within(dialog).getByRole("button", { name: "Pay cash" });
  fireEvent.click(pay);
  expect(await within(dialog).findByRole("alert")).toHaveTextContent(
    "This site was just occupied.",
  );
  expect(onBack).not.toHaveBeenCalled();
  expect(pay).toBeEnabled();
  fireEvent.click(pay);
  await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
});

it("locks the tile catalogue to its activated tile without destination pickers", () => {
  const game = createGame({ scenarioId: 116, seed: 611 });
  game.timeline[0].cash = 1e12;
  const wind = GENERATORS(game, 30e6, [], []).find(
    (candidate) => candidate.name === "Wind",
  )!;
  const tile = availableTerritoryTiles(game, wind, "champlain")[0];
  const memory = new Map<string, unknown>([
    [TERRITORY_BUILD_MEMORY_KEY, "green-uplands"],
    [TERRITORY_TILE_BUILD_MEMORY_KEY, "green-uplands:site-0"],
    ["generators.size", wToSliderTick(30e6)],
  ]);
  const onBuild = jest.fn();
  render(
    <GameToolMemoryContext.Provider value={memory}>
      <BuildGenerators
        game={game}
        lockedTileId={tile.id}
        onBack={jest.fn()}
        onBuildGenerator={onBuild}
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
    screen.getByRole("button", { name: "Review purchase of Wind" }),
  );
  const dialog = screen.getByRole("dialog");
  expect(dialog).not.toHaveTextContent(
    territoryBuildTileName(tile.id, game, wind),
  );
  expect(
    within(dialog).queryByText("Project site", { exact: true }),
  ).not.toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "Pay cash" }));
  expect(onBuild).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Wind", peakW: 30e6 }),
    false,
    "champlain",
    tile.id,
    expect.any(String),
  );
});

it("puts offshore construction first for every sort on a legal ocean tile and keeps incompatible technologies minimal", () => {
  const game = createGame({ scenarioId: 116, seed: 611 });
  game.date.year = 2030;
  game.timeline[0].cash = 1e12;
  const originalTile = TerritoryTileData.getAuthoredTerritoryTile;
  const site = originalTile("champlain:site-14")!;
  if (site.city) throw new Error("Expected a construction site fixture");
  // A legal coastal fixture exercises the catalogue without adding ocean to the inland world.
  const coast = {
    ...site,
    terrain: "ocean" as const,
    siteKind: "wind" as const,
  };
  const lookup = jest
    .spyOn(TerritoryTileData, "getAuthoredTerritoryTile")
    .mockImplementation((id) => (id === coast.id ? coast : originalTile(id)));
  try {
    render(
      <GameToolMemoryContext.Provider
        value={new Map([["generators.size", wToSliderTick(20e6)]])}
      >
        <BuildGenerators
          game={game}
          lockedTileId={coast.id}
          onBack={jest.fn()}
          onBuildGenerator={jest.fn()}
        />
      </GameToolMemoryContext.Provider>,
    );
    for (const order of [
      "Build cost",
      "Build time",
      "Cost per MWh",
      "Emissions",
    ]) {
      fireEvent.click(
        screen.getByRole("button", { name: /^Sort facilities:/ }),
      );
      fireEvent.click(screen.getByRole("menuitem", { name: order }));
      const cards = screen
        .getAllByRole("listitem")
        .filter((card) => card.hasAttribute("data-build-option"));
      expect(cards[0]).toHaveAttribute("data-build-option", "Offshore Wind");
      expect(
        within(cards[0]).getByRole("button", {
          name: "Review purchase of Offshore Wind",
        }),
      ).toBeEnabled();
      for (const card of cards.slice(1)) {
        expect(card).toHaveTextContent("Not buildable on this tile");
        expect(within(card).queryByRole("button")).not.toBeInTheDocument();
        expect(within(card).queryByText("Build cost")).not.toBeInTheDocument();
      }
    }
  } finally {
    lookup.mockRestore();
  }
});

it("ranks affordable generator reviews first for every selected sort", () => {
  const game = createGame({ scenarioId: 100, seed: 611 });
  const size = 100e6;
  const downpayments = GENERATORS(game, size, [], [])
    .filter(
      (generator) =>
        generator.available && generator.peakW <= generator.maxPeakW,
    )
    .map(
      (generator) =>
        purchaseTerms(
          withResilienceOptions(generator, game, {}).buildCost,
          true,
          game.interestRate,
        ).downpayment,
    );
  game.timeline[0].cash = Math.min(...downpayments) + 1;
  render(
    <GameToolMemoryContext.Provider
      value={new Map([["generators.size", wToSliderTick(size)]])}
    >
      <BuildGenerators
        game={game}
        onBack={jest.fn()}
        onBuildGenerator={jest.fn()}
      />
    </GameToolMemoryContext.Provider>,
  );
  for (const order of [
    "Build cost",
    "Build time",
    "Cost per MWh",
    "Emissions",
  ]) {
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
});

it("updates the generator order when live cash crosses a purchase threshold", () => {
  const game = {
    ...createGame({ scenarioId: 100, seed: 611 }),
    speed: "FAST" as const,
  };
  const size = 50e6;
  const quote = GENERATORS(game, size, [], []).find(
    (generator) => generator.name === "Solar",
  )!;
  const cash = purchaseTerms(
    quote.buildCost,
    true,
    game.interestRate,
  ).downpayment;
  const cashAt = (amount: number) => ({
    ...game,
    timeline: game.timeline.map((tick) => ({ ...tick, cash: amount })),
  });
  const store = configureStore({
    reducer: {
      game: (
        state = cashAt(0),
        action: { type: string; payload?: typeof game },
      ) => (action.type === "replace" ? action.payload! : state),
    },
  });
  render(
    <Provider store={store}>
      <GameToolMemoryContext.Provider
        value={
          new Map<string, unknown>([
            ["generators.size", wToSliderTick(size)],
            ["generators.sort", "yearsToBuild"],
          ])
        }
      >
        <BuildGenerators
          game={store.getState().game}
          onBack={jest.fn()}
          onBuildGenerator={jest.fn()}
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

it("keeps unsupported Hydro and Offshore Wind minimal on general land", () => {
  const game = createGame({ scenarioId: 116, seed: 611 });
  game.timeline[0].cash = 1e12;
  game.territoryNetwork!.tilePurchases.push(
    ...Array.from({ length: 7 }, (_, i) => ({
      tileId: `green-uplands:site-${i}` as const,
      minute: 0,
      price: 3e6,
    })),
  );
  render(
    <BuildGenerators
      game={game}
      lockedTileId="green-uplands:site-0"
      onBack={jest.fn()}
      onBuildGenerator={jest.fn()}
    />,
  );
  for (const name of ["Hydro", "Offshore Wind"]) {
    const card = screen
      .getAllByRole("listitem")
      .find((item) => item.getAttribute("data-build-option") === name)!;
    expect(card).toHaveTextContent("Not buildable on this tile");
    expect(within(card).queryByRole("button")).not.toBeInTheDocument();
    expect(within(card).queryByText("Build cost")).not.toBeInTheDocument();
  }
  expect(
    getBuildFacilityQuote(
      game,
      { name: "Offshore Wind", peakW: 20e6 },
      "green-uplands",
      "green-uplands:site-0",
    ),
  ).toBeUndefined();
});

it("resizes only Solar above the shared cap", () => {
  const state = createGame({ scenarioId: 100, seed: 12345 });
  state.date.year = 2035;
  state.timeline[0].cash = 1e12;
  const build = jest.fn();
  render(
    <BuildGenerators
      game={state}
      onBuildGenerator={build}
      onBack={jest.fn()}
    />,
  );
  const slider = screen.getByRole<HTMLInputElement>("slider");
  const before = slider.value;
  const card = (name: string) =>
    screen
      .getAllByRole("listitem")
      .find((el) => el.getAttribute("data-build-option") === name)!;
  const other = card("Biomass").textContent;
  const max = () =>
    within(card("Solar")).queryByRole("button", { name: "Use max size" });
  expect(max()).toBeEnabled();
  fireEvent.click(max()!);
  expect(max()).toBeNull();
  expect(slider.value).toBe(before);
  expect(card("Biomass").textContent).toBe(other);
  fireEvent.click(
    screen.getByRole("button", { name: "Review purchase of Solar" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Take loan" }));
  expect(build.mock.calls[0][0].peakW).toBe(2e9);
});
it("shows a fixed capacity without an adjustable or invalid slider", () => {
  render(
    <ConstructionBuildHeader
      capacity="10MW"
      capacityLabel="Generator capacity"
      sliderValue={9}
      sliderMin={9}
      sliderMax={9}
      sort="cost"
      sortOptions={[["cost", "Cost"]]}
      onSliderChange={jest.fn()}
      onSortChange={jest.fn()}
    />,
  );
  expect(
    screen.getByRole("slider", { name: "Generator capacity" }),
  ).toBeDisabled();
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "10MW");
  expect(document.body.innerHTML).not.toContain("NaN");
});

it("restores Solar to the fixed catalog size across reopen", () => {
  const state = createGame({ scenarioId: 100, seed: 12345 });
  state.date.year = 2030;
  state.timeline[0].cash = 1e12;
  state.timeline[0].demandW = 1e12;
  const memory = new Map<string, unknown>();
  const build = jest.fn();
  const open = () =>
    render(
      <GameToolMemoryContext.Provider value={memory}>
        <BuildGenerators
          game={state}
          onBuildGenerator={build}
          onBack={jest.fn()}
        />
      </GameToolMemoryContext.Provider>,
    );
  const card = (name: string) =>
    screen
      .getAllByRole("listitem")
      .find((el) => el.getAttribute("data-build-option") === name)!;
  const item = () => within(card("Solar"));
  const { unmount: closeFirst } = open();
  const slider = screen.getByRole<HTMLInputElement>("slider");
  expect(slider).toBeDisabled();
  const shared = sliderTickToW(Number(slider.value));
  const other = card("Biomass").textContent;
  fireEvent.click(item().getByRole("button", { name: "Use max size" }));
  expect(card("Biomass").textContent).toBe(other);
  expect(item().queryByRole("button", { name: "Use max size" })).toBeNull();
  closeFirst();
  const { unmount: closeSecond } = open();
  fireEvent.click(item().getByRole("button", { name: "Reset size for Solar" }));
  expect(item().getByRole("button", { name: "Use max size" })).toBeEnabled();
  expect(card("Biomass").textContent).toBe(other);
  closeSecond();
  open();
  expect(item().getByRole("button", { name: "Use max size" })).toBeEnabled();
  fireEvent.click(
    item().getByRole("button", { name: "Review purchase of Solar" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Take loan" }));
  expect(build.mock.calls[0][0].peakW).toBe(shared);
});
