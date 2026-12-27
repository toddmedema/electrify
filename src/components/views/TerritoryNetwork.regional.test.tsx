import * as connections from "../../helpers/TerritoryConnections";
import { configureStore, createNextState } from "@reduxjs/toolkit";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { Provider } from "react-redux";
import { useAppSelector } from "../../Store";
import cardReducer from "../../reducers/Card";
import gameReducer, { buildFacility, tickState } from "../../reducers/Game";
import { YEARS_PER_TICK } from "../../Constants";
import { regionalMapViews } from "../../helpers/RegionalMap";
import uiReducer from "../../reducers/UI";
import { currentTick } from "../../helpers/GameSelectors";
import { createGame } from "../../testing/Simulator";
import TerritoryNetwork from "./TerritoryNetwork";
import type TerritoryHexMap from "./TerritoryHexMap";

jest.mock("../../data/DataCenterCustomers", () => ({
  ...jest.requireActual("../../data/DataCenterCustomers"),
  initDataCenterCustomers: () => Promise.reject(new Error("Offline")),
}));

// Drive the inspector through the map's selection callback without mounting the 3D renderer.
jest.mock("./TerritoryHexMap", () => ({
  __esModule: true,
  default: function MockMap({
    views,
    onSelect,
  }: React.ComponentProps<typeof TerritoryHexMap>) {
    return views.map(({ tile, operatingFacility, buildSite, connectable }) =>
      operatingFacility || buildSite || connectable || tile.city ? (
        <button
          key={tile.id}
          data-map-target={tile.id}
          onClick={() => onSelect(tile.id, true)}
        >
          Inspect{" "}
          {operatingFacility?.name ??
            tile.city?.name ??
            (buildSite ? "connected site" : "unconnected land")}
        </button>
      ) : null,
    );
  },
}));

it("restores the vacant connected site inspector after closing Build", async () => {
  const game = {
    ...createGame({ scenarioId: 106, seed: 931 }),
    facilities: [],
  };
  const store = configureStore({
    reducer: { card: cardReducer, ui: uiReducer, game: () => game },
  });
  render(
    <Provider store={store}>
      <TerritoryNetwork
        game={game}
        facilityActions={{
          onTogglePause: jest.fn(),
          onSell: jest.fn(),
        }}
      />
    </Provider>,
  );
  const tiles = screen.getAllByRole("button", {
    name: "Inspect connected site",
  });
  expect(tiles.length).toBeGreaterThanOrEqual(2);
  fireEvent.click(tiles[0]);
  const site = screen.getByRole("dialog");
  expect(
    within(site).getByRole("button", { name: "Build here" }),
  ).toBeVisible();
  expect(site).not.toHaveTextContent("Site limit");
  fireEvent.click(within(site).getByRole("button", { name: "Build here" }));
  const build = await screen.findByRole("region", { name: "Build" });
  expect(build).toBeVisible();
  expect(site).toBeInTheDocument();
  expect(site).not.toBeVisible();
  fireEvent.keyDown(build, { key: "Escape" });
  expect(screen.getByRole("dialog")).toBe(site);
  expect(site).toBeVisible();
});

it("shows the home city's demand by use in its inspector", () => {
  const game = createGame({ scenarioId: 106, seed: 931 });
  const store = configureStore({
    reducer: { card: cardReducer, ui: uiReducer, game: () => game },
  });
  render(
    <Provider store={store}>
      <TerritoryNetwork
        game={game}
        facilityActions={{
          onTogglePause: jest.fn(),
          onSell: jest.fn(),
        }}
      />
    </Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /Inspect Manassas/ }));
  const city = screen.getByRole("dialog", { name: "Manassas" });
  expect(
    within(city).getByRole("heading", { name: "Demand by use" }),
  ).toBeVisible();
});

afterEach(() => {
  jest.restoreAllMocks();
});
it("keeps a facility inspector through updates and closes it when a dam takes its plot", () => {
  const scenario = { scenarioId: 111, seed: 1 };
  jest.spyOn(connections, "tileConnectionDuration").mockReturnValue(0);
  const opening = createGame(scenario);
  currentTick(opening)!.cash = 1e12;
  const hydroSiteId = "venice-hydro-us";
  const sharedPlot = regionalMapViews(opening).find(
    ({ tile }) => tile.hydroSiteId === hydroSiteId,
  )!.tile.id;
  const game = {
    ...opening,
    facilities: opening.facilities.map((facility) =>
      facility.name === "Solar"
        ? { ...facility, tileId: sharedPlot }
        : facility,
    ),
  };
  const built = gameReducer(
    opening,
    buildFacility({
      facility: { name: "Hydro", fuel: "Hydro", peakW: 10e6, hydroSiteId },
      financed: true,
      tileId: sharedPlot,
    }),
  );
  const damBuilt = createNextState(built, (draft) => {
    draft.facilities.find(
      (f) => f.hydroSiteId === hydroSiteId,
    )!.yearsToBuildLeft = YEARS_PER_TICK / 2;
    tickState(draft);
  });
  expect(damBuilt.commissionedHydroSiteIds).toContain(hydroSiteId);
  const solar = game.facilities.find(({ name }) => name === "Solar")!;
  const actions = {
    onTogglePause: jest.fn(),
    onSell: jest.fn(),
  };
  const store = configureStore({ reducer: { ui: uiReducer } });
  const show = (state: typeof game) => (
    <Provider store={store}>
      <TerritoryNetwork game={state} facilityActions={actions} />
    </Provider>
  );
  const { rerender } = render(show(game));
  const solarTile = screen.getByRole("button", { name: "Inspect Solar" });
  expect(solarTile).toHaveAttribute("data-map-target", sharedPlot);
  fireEvent.click(solarTile);

  const paused = {
    ...game,
    facilities: game.facilities.map((facility) =>
      facility.id === solar.id ? { ...facility, paused: true } : facility,
    ),
  };
  rerender(show(paused));
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Solar" })).getByRole("button", {
      name: "Resume Solar",
    }),
  );
  expect(actions.onTogglePause).toHaveBeenCalledWith(solar.id);

  rerender(show(damBuilt));
  const hydroTile = screen.getByRole("button", { name: "Inspect Hydro" });
  expect(hydroTile).toHaveAttribute("data-map-target", sharedPlot);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  // A later layout update cannot reopen a dismissed inspection.
  rerender(show(game));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  rerender(show(damBuilt));
  fireEvent.click(screen.getByRole("button", { name: "Inspect Hydro" }));
  expect(screen.getByRole("dialog", { name: "Hydro" })).toBeVisible();
});

const noop = {
  onTogglePause: jest.fn(),
  onSell: jest.fn(),
};

function liveMap(cash: number) {
  const game = createNextState(
    createGame({ scenarioId: 111, seed: 4 }),
    (draft) => {
      currentTick(draft)!.cash = cash;
    },
  );
  const store = configureStore({
    reducer: { card: cardReducer, ui: uiReducer, game: gameReducer },
    preloadedState: { game },
    middleware: (getDefault) =>
      getDefault({ serializableCheck: false, immutableCheck: false }),
  });
  function Workspace() {
    const live = useAppSelector((state) => state.game);
    return <TerritoryNetwork game={live} facilityActions={noop} />;
  }
  render(
    <Provider store={store}>
      <Workspace />
    </Provider>,
  );
  return store;
}

it("shows Connect in an unconnected tile's inspector and starts its construction", async () => {
  const store = liveMap(1e12);
  const cash = currentTick(store.getState().game)!.cash;
  fireEvent.click(
    screen.getAllByRole("button", { name: "Inspect unconnected land" })[0],
  );
  const dialog = screen.getByRole("dialog");
  const connect = within(dialog).getByRole("button", { name: /^Connect \(/ });
  expect(connect).toBeEnabled();
  expect(
    within(dialog).getByText(/3 tiles · 2 months to connect$/),
  ).toBeVisible();
  fireEvent.click(connect);
  expect(
    await within(screen.getByRole("dialog")).findByText(
      /Connection under construction · Connects /,
    ),
  ).toBeVisible();
  const state = store.getState().game;
  expect(state.regionalConnections).toHaveLength(3);
  expect(currentTick(state)!.cash).toBeLessThan(cash);
  expect(
    within(screen.getByRole("dialog")).queryByRole("button", {
      name: /^Connect \(/,
    }),
  ).not.toBeInTheDocument();
});

it("explains the missing cash instead of letting an unaffordable connection start", () => {
  const store = liveMap(1);
  fireEvent.click(
    screen.getAllByRole("button", { name: "Inspect unconnected land" })[0],
  );
  const dialog = screen.getByRole("dialog");
  expect(
    within(dialog).getByRole("button", { name: /^Connect \(/ }),
  ).toBeDisabled();
  expect(within(dialog).getByText(/more cash needed\./)).toBeVisible();
  expect(store.getState().game.regionalConnections).toBeUndefined();
});

it("shows a nearby utility's own load and reviews its acquisition before a grid connection", () => {
  const game = createGame({ scenarioId: 115, seed: 931 });
  const store = configureStore({
    reducer: { card: cardReducer, ui: uiReducer, game: () => game },
  });
  render(
    <Provider store={store}>
      <TerritoryNetwork
        game={game}
        onAcquire={jest.fn()}
        facilityActions={{ onTogglePause: jest.fn(), onSell: jest.fn() }}
      />
    </Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Inspect Meerut" }));
  const city = screen.getByRole("dialog", { name: "Meerut" });
  expect(within(city).getByText("Customers")).toBeVisible();
  expect(city).toHaveTextContent(/Peak demand\s*[1-9][\d.,]*\s*[MG]W/);
  fireEvent.click(within(city).getByRole("button", { name: /^Acquire \(/ }));
  const review = screen.getByRole("dialog", { name: /Acquire Meerut/ });
  expect(review).toHaveTextContent(/Connect land/);
  expect(review).toHaveTextContent(/Operating plants/);
});

it("shows terrain changes before connecting a hill", () => {
  const store = liveMap(1e12);
  const { tile } = regionalMapViews(store.getState().game).find(
    (v) => v.connectable && v.tile.terrain === "hills",
  )!;
  fireEvent.click(
    screen
      .getAllByRole("button", { name: "Inspect unconnected land" })
      .find((button) => button.dataset.mapTarget === tile.id)!,
  );
  const modifiers = within(screen.getByRole("dialog")).getByRole("region", {
    name: "Terrain modifiers",
  });
  expect(modifiers).toHaveTextContent("+10% wind speed");
  expect(modifiers).toHaveTextContent("+10% build cost");
  expect(modifiers).not.toHaveTextContent("build time");
});
