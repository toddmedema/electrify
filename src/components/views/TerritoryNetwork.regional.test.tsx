import { configureStore } from "@reduxjs/toolkit";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { Provider } from "react-redux";
import cardReducer from "../../reducers/Card";
import uiReducer from "../../reducers/UI";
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
    return views.map(({ tile, operatingFacility, buildSite }) =>
      operatingFacility || buildSite || tile.city ? (
        <button
          key={tile.id}
          data-map-target={tile.id}
          onClick={() => onSelect(tile.id, true)}
        >
          Inspect{" "}
          {operatingFacility?.name ?? tile.city?.name ?? "connected site"}
        </button>
      ) : null,
    );
  },
}));

it("opens the map project catalogue from a vacant connected site", async () => {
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
          onPause: jest.fn(),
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
  fireEvent.click(within(site).getByRole("button", { name: "Build here" }));
  expect(await screen.findByRole("region", { name: "Build" })).toBeVisible();
  expect(site).not.toBeInTheDocument();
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
          onPause: jest.fn(),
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

it("keeps a facility inspector through updates and closes it when a dam takes its plot", () => {
  const scenario = { scenarioId: 111, seed: 1 };
  const game = createGame(scenario);
  const built = createGame({
    ...scenario,
    initialBuild: { name: "Hydro", peakW: 10_000_000, financed: true },
  });
  const hydroSiteId = "venice-hydro-us";
  const damBuilt = {
    ...built,
    facilities: built.facilities.map((facility) =>
      facility.name === "Hydro" ? { ...facility, hydroSiteId } : facility,
    ),
    commissionedHydroSiteIds: [...game.commissionedHydroSiteIds, hydroSiteId],
  };
  const solar = game.facilities.find(({ name }) => name === "Solar")!;
  const actions = {
    onPause: jest.fn(),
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
  expect(solarTile).toHaveAttribute("data-map-target", "frontier:-2:1");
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
  expect(hydroTile).toHaveAttribute("data-map-target", "frontier:-2:1");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  // A later layout update cannot reopen a dismissed inspection.
  rerender(show(game));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  rerender(show(damBuilt));
  fireEvent.click(screen.getByRole("button", { name: "Inspect Hydro" }));
  expect(screen.getByRole("dialog", { name: "Hydro" })).toBeVisible();
});
