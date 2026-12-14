import * as React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { configureStore, createAction } from "@reduxjs/toolkit";
import { Provider, useSelector } from "react-redux";
import ProjectBuild from "./ProjectBuild";
import { TerritoryTilePurchasesProvider } from "./TerritoryTilePurchases";
import { createGame } from "../../testing/Simulator";
import { loadSimData } from "../../testing/SimData";
import { currentTick } from "../../helpers/GameSelectors";
import {
  formatMoneyConcise,
  formatPurchasePrice,
  formatWatts,
} from "../../helpers/Format";
import { regionalMapViews } from "../../helpers/RegionalMap";
import {
  projectCatalogue,
  projectReview,
  projectSiteQuote,
  type ProjectSelection,
} from "../../helpers/ProjectBuild";
import {
  getTerritoryTile,
  ownsTerritoryTile,
} from "../../helpers/TerritoryTiles";
import { tilePurchaseQuotes } from "../../helpers/Territories";
import { registerMultiplayerRuntime } from "../../multiplayer/Registry";
import gameReducer, { buildFacility } from "../../reducers/Game";
import cardReducer from "../../reducers/Card";
import uiReducer from "../../reducers/UI";
import type { GameType, TerritoryTileId } from "../../Types";
import type { Command } from "../../multiplayer/Types";

import {
  LEGACY_DAM_TEST_SPEC,
  coopSeats,
} from "../../testing/MultiplayerFixtures";
import { applyCommand, createWorld } from "../../multiplayer/World";
import { getBuildFacilityQuote } from "../../data/Facilities";
import { facilityConstructionReview } from "../../helpers/FacilityConstructionReview";

const replace = createAction<GameType>("test/replace");
afterEach(() => {
  registerMultiplayerRuntime(undefined);
});
function show(multiplayer = false, year?: number, compatibleSites = 2) {
  const game = createGame({ scenarioId: 116, seed: 188 });
  currentTick(game)!.cash = 1e9;
  if (year) {
    game.startingYear = year;
    game.date.year = year;
  }
  if (multiplayer) game.multiplayer = { seat: "0" };
  const store = configureStore({
    reducer: {
      game: (
        state: GameType = game,
        action: Parameters<typeof gameReducer>[1],
      ) =>
        replace.match(action) ? action.payload : gameReducer(state, action),
      card: cardReducer,
      ui: uiReducer,
    },
    preloadedState: { game },
    middleware: (defaults) =>
      defaults({ serializableCheck: false, immutableCheck: false }),
  });
  const close = jest.fn();
  const onBuilt = jest.fn();
  const onSelection = jest.fn();
  function Workspace() {
    const current = useSelector((state: { game: GameType }) => state.game);
    const [project, setProject] = React.useState<ProjectSelection>();
    const [candidate, setCandidate] = React.useState<TerritoryTileId>();
    const [catalogue, setCatalogue] = React.useState(true);
    return (
      <TerritoryTilePurchasesProvider game={current}>
        <button onClick={() => setCandidate("champlain:site-13")}>
          Owned site
        </button>
        <button onClick={() => setCandidate("green-uplands:site-1")}>
          Adjacent site
        </button>
        <button
          onClick={() =>
            setCandidate(
              [...tilePurchaseQuotes(current).keys()].find((id) => {
                const tile = getTerritoryTile(id)!;
                return (
                  tile.terrain === "mountain" && tile.siteKind === "general"
                );
              }),
            )
          }
        >
          Ridge site
        </button>
        <ProjectBuild
          game={current}
          project={project}
          candidate={candidate}
          compatibleSites={compatibleSites}
          catalogue={catalogue}
          onProject={(selection) => {
            onSelection(selection);
            setProject(selection);
            setCatalogue(false);
          }}
          onClose={close}
          onBuilt={onBuilt}
          onBusy={() => undefined}
        />
      </TerritoryTilePurchasesProvider>
    );
  }
  render(
    <Provider store={store}>
      <Workspace />
    </Provider>,
  );
  const choose = () => {
    fireEvent.change(
      screen.getByRole("slider", { name: "Generator capacity" }),
      { target: { value: "10" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Select site for Wind" }),
    );
  };
  const adjacent = () => {
    choose();
    fireEvent.click(screen.getByRole("button", { name: "Adjacent site" }));
  };
  return {
    game,
    store,
    close,
    choose,
    adjacent,
    onSelection,
    onBuilt,
  };
}
function runtime(submit: (command: Command) => Promise<void>) {
  registerMultiplayerRuntime({
    submit,
    command: jest.fn(),
    activity: jest.fn(),
    leave: async () => undefined,
  });
}

it.each(["Cash", "Loan"])(
  "focuses %s when it is the first available payment after choosing an owned site",
  (method) => {
    document.documentElement.dataset.controllerInput = "true";
    try {
      const { choose, game, store, onSelection } = show();
      choose();
      if (method === "Loan") {
        const [selection] = onSelection.mock.lastCall!;
        const quote = projectSiteQuote(game, selection, "champlain:site-13");
        if (!quote.facility)
          throw new Error("Expected an available project site");
        const loan = projectReview(game, quote, true);
        const limited = {
          ...game,
          timeline: game.timeline.map((tick) => ({ ...tick })),
        };
        currentTick(limited)!.cash = loan.required;
        act(() => {
          store.dispatch(replace(limited));
        });
      }
      fireEvent.click(screen.getByRole("button", { name: "Owned site" }));
      expect(screen.getByRole("button", { name: "Cash" })).toHaveProperty(
        "disabled",
        method === "Loan",
      );
      expect(screen.getByRole("button", { name: method })).toHaveFocus();
    } finally {
      delete document.documentElement.dataset.controllerInput;
    }
  },
);

it("quotes payment without the site, build cost, output, or emissions note", () => {
  show();
  fireEvent.click(screen.getByRole("button", { name: "Select site for Oil" }));
  fireEvent.click(screen.getByRole("button", { name: "Owned site" }));
  expect(screen.getByRole("heading", { name: /^Oil · / })).toBeVisible();
  expect(screen.queryByText("Build cost")).not.toBeInTheDocument();
  expect(screen.queryByText("Expected output")).not.toBeInTheDocument();
  expect(screen.queryByText(/Greenhouse gases/)).not.toBeInTheDocument();
  expect(screen.queryByText(/· Site /)).not.toBeInTheDocument();
  expect(screen.getByText("Estimated online")).toBeVisible();
});
it("explores two sites with the selected size and spends with one cash action after selecting a site", async () => {
  const { store, choose, game, onBuilt, onSelection } = show();
  const cash = currentTick(game)!.cash;
  expect(screen.getByRole("heading", { name: "Build" })).toBeVisible();
  choose();
  fireEvent.click(screen.getByRole("button", { name: "Adjacent site" }));
  expect(screen.getByText("Total project cost")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Wind · 20MW" })).toBeVisible();

  const compareSite = (site: TerritoryTileId) => {
    const [selection] = onSelection.mock.lastCall!;
    const quote = projectSiteQuote(game, selection, site);
    if (!quote.facility) throw new Error("Expected an available project site");
    const cashReview = projectReview(game, quote, false);
    const loanReview = projectReview(game, quote, true);
    const table = screen.getByRole("table", {
      name: "Cash and loan comparison",
    });
    const rows = within(table).getAllByRole("row", {
      name: /^(Due now|Cash left|Monthly payment|Total)\b/,
    });
    expect(rows).toHaveLength(4);
    const [dueNow, cashLeft, monthlyPayment, total] = rows;
    const cells = (row: HTMLElement, name: RegExp) => {
      expect(row).toHaveAccessibleName(name);
      return within(row).getAllByRole("cell");
    };
    const [cashDue, loanDue] = cells(dueNow, /^Due now\b/);
    expect(cashDue).toHaveTextContent(formatPurchasePrice(cashReview.required));
    expect(loanDue).toHaveTextContent(formatPurchasePrice(loanReview.required));
    expect(cells(cashLeft, /^Cash left\b/)[1]).toHaveTextContent(
      formatMoneyConcise(loanReview.remaining),
    );
    expect(cells(monthlyPayment, /^Monthly payment\b/)[1]).toHaveTextContent(
      formatMoneyConcise(loanReview.terms.monthlyPayment),
    );
    expect(cells(total, /^Total\b/)[1]).toHaveTextContent(
      formatPurchasePrice(
        loanReview.required +
          loanReview.loanMonths * loanReview.terms.monthlyPayment,
      ),
    );
    return cashReview.required;
  };
  compareSite("green-uplands:site-1");
  fireEvent.click(screen.getByRole("button", { name: "Owned site" }));
  const ownedSiteCost = compareSite("champlain:site-13");
  expect(screen.getByRole("heading", { name: "Wind · 20MW" })).toBeVisible();
  expect(currentTick(store.getState().game)!.cash).toBe(cash);
  expect(store.getState().game.facilities).toHaveLength(game.facilities.length);
  const cashButton = screen.getByRole("button", { name: "Cash" });
  await act(async () => {
    cashButton.click();
  });
  const purchasedGame = store.getState().game;
  expect(currentTick(purchasedGame)!.cash).toBeCloseTo(cash - ownedSiteCost, 2);
  expect(purchasedGame.facilities).toHaveLength(game.facilities.length + 1);
  const built = purchasedGame.facilities.find(
    (facility) => facility.tileId === "champlain:site-13",
  );
  expect(built).toMatchObject({ name: "Wind", peakW: 20e6 });
  expect(onBuilt).toHaveBeenCalledTimes(1);
  expect(onBuilt).toHaveBeenCalledWith(
    expect.objectContaining({
      tile: expect.objectContaining({ id: built!.tileId }),
    }),
    built!.id,
  );
});
it("rejects a payment when cash changed after the displayed quote", () => {
  const { store, choose } = show();
  choose();
  fireEvent.click(screen.getByRole("button", { name: "Owned site" }));
  const newer = JSON.parse(JSON.stringify(store.getState().game)) as GameType;
  currentTick(newer)!.cash -= 1;
  const pay = screen.getByRole("button", { name: "Cash" });
  // Click while React is still showing the preceding store snapshot.
  act(() => {
    store.dispatch(replace(newer));
    pay.click();
  });
  expect(
    screen.getByText("Project changed. Check the updated costs before paying."),
  ).toBeVisible();
  expect(ownsTerritoryTile(store.getState().game, "green-uplands:site-1")).toBe(
    false,
  );
  expect(screen.getByRole("button", { name: "Cash" })).toBeEnabled();
});
it("locks repeated confirmation and starts both jobs with one host command", async () => {
  const { store, adjacent, onBuilt, game } = show(true);
  const commands: Command[] = [];
  runtime(async (command) => {
    commands.push(command);
    if (command.kind === "action" && command.name === "buildFacility")
      store.dispatch(
        buildFacility(command.payload as Parameters<typeof buildFacility>[0]),
      );
  });
  adjacent();
  const confirm = screen.getByRole("button", { name: /^Connect & build ·/ });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await waitFor(() => expect(onBuilt).toHaveBeenCalledTimes(1));
  expect(commands).toHaveLength(1);
  const current = store.getState().game;
  expect(current.facilities).toHaveLength(game.facilities.length + 1);
  expect(
    current.facilities.find(({ tileId }) => tileId === "green-uplands:site-1"),
  ).toMatchObject({
    name: "Wind",
    peakW: 20e6,
    minuteCreated: game.date.minute,
  });
  expect(current.territoryNetwork?.tilePurchases).toEqual([
    expect.objectContaining({
      tileId: "green-uplands:site-1",
      minute: game.date.minute,
    }),
  ]);
});
it("keeps a rejected connection unowned with the project available for review", async () => {
  const { store, adjacent } = show(true);
  runtime(async () => {
    throw new Error("Another utility claimed this site.");
  });
  adjacent();
  fireEvent.click(screen.getByRole("button", { name: /^Connect & build ·/ }));
  await waitFor(() =>
    expect(
      screen.getByText("Another utility claimed this site."),
    ).toBeVisible(),
  );
  expect(ownsTerritoryTile(store.getState().game, "green-uplands:site-1")).toBe(
    false,
  );
  expect(screen.getByRole("heading", { name: "Wind · 20MW" })).toBeVisible();
});
it("shows a construction cash shortfall for storage", () => {
  const { store } = show(false, 2031);
  fireEvent.click(screen.getByRole("tab", { name: "Storage" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Select site for Lithium Battery" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Owned site" }));
  expect(screen.getByRole("heading", { name: /^Battery · / })).toBeVisible();
  expect(screen.queryByText(/h at full power/)).not.toBeInTheDocument();
  const newer = JSON.parse(JSON.stringify(store.getState().game)) as GameType;
  currentTick(newer)!.cash = 0;
  act(() => {
    store.dispatch(replace(newer));
  });
  expect(screen.getAllByText(/more cash needed/)).toHaveLength(2);
  expect(projectCatalogue(newer, 20e6, false)).not.toHaveLength(0);
});

it("cancels the pending project continuation when the run changes", async () => {
  const { store, adjacent, game } = show(true);
  const commands: Command[] = [];
  let complete!: () => void;
  runtime(async (command) => {
    commands.push(command);
    await new Promise<void>((resolve) => {
      complete = resolve;
    });
  });
  adjacent();
  fireEvent.click(screen.getByRole("button", { name: /^Connect & build ·/ }));
  await act(async () => {
    await Promise.resolve();
  });
  act(() => {
    store.dispatch(replace({ ...store.getState().game, seed: game.seed + 1 }));
    complete();
  });
  await waitFor(() =>
    expect(
      screen.queryByText("Starting construction…"),
    ).not.toBeInTheDocument(),
  );
  expect(commands).toHaveLength(1);
  expect(store.getState().game.facilities).toHaveLength(game.facilities.length);
});

it("keeps the shared slider within the menu's buildable range and rejects a site too small for the size", () => {
  const { store, game } = show();
  const slider = screen.getByRole("slider", { name: "Generator capacity" });
  // The shared slider is bounded by the menu: the smallest technology maximum (biomass)
  // caps it, so an 8 GW request lands on the 50 MW step rather than sizing plants the map
  // cannot host.
  fireEvent.change(slider, { target: { value: "34" } });
  expect(slider).toHaveAttribute("aria-valuemax", "13");
  expect(slider).toHaveAttribute("aria-valuenow", "13");
  const choose = screen.getByRole("button", { name: "Select site for Solar" });
  expect(choose).toBeEnabled();
  fireEvent.click(choose);
  // The first ridge plot is a mountain, whose 25 MW solar ceiling is below the 50 MW size.
  fireEvent.click(screen.getByRole("button", { name: "Ridge site" }));
  expect(screen.getByRole("heading", { name: "Solar · 50MW" })).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Cash" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("No sites available");
  // The owned plains plot allows 150 MW of solar, so the same size builds there.
  fireEvent.click(screen.getByRole("button", { name: "Owned site" }));
  expect(screen.getByRole("button", { name: "Cash" })).toBeEnabled();
  expect(currentTick(store.getState().game)!.cash).toBe(
    currentTick(game)!.cash,
  );
  expect(store.getState().game.territoryNetwork!.tilePurchases).toHaveLength(0);
});

it("explains a project with no compatible sites", () => {
  const { choose, store, game } = show(false, undefined, 0);
  choose();
  expect(
    screen.getByText(/No compatible connected or adjacent sites/),
  ).toBeVisible();
  expect(
    screen.queryByText("Choose a highlighted site."),
  ).not.toBeInTheDocument();
  expect(currentTick(store.getState().game)!.cash).toBe(
    currentTick(game)!.cash,
  );
});

it("chooses the exact storage technology limit without requiring affordable cash", () => {
  const { game, store, onSelection } = show(false, 2031);
  fireEvent.click(screen.getByRole("tab", { name: "Storage" }));
  fireEvent.change(screen.getByRole("slider", { name: "Storage capacity" }), {
    target: { value: "37" },
  });
  const battery = projectCatalogue(game, 20e9, true).find(
    ({ name }) => name === "Battery",
  )!;
  const limit = battery.maxPeakWh!;
  const newer = JSON.parse(JSON.stringify(store.getState().game)) as GameType;
  currentTick(newer)!.cash = 0;
  act(() => {
    store.dispatch(replace(newer));
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Use max size for Lithium Battery" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Select site for Lithium Battery" }),
  );
  expect(onSelection).toHaveBeenLastCalledWith(
    expect.objectContaining({ peakWh: limit }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Owned site" }));
  expect(
    screen.getByRole("heading", {
      name: `Battery · ${formatWatts(limit / 4)}`,
    }),
  ).toBeVisible();
  expect(screen.getAllByText(/more cash needed/)).toHaveLength(2);
  expect(screen.getByRole("button", { name: "Cash" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Loan" })).toBeDisabled();
  expect(currentTick(store.getState().game)!.cash).toBe(0);
});

function reviewNamedHydro(
  game: GameType,
  tileId?: TerritoryTileId,
  peakW = 20e6,
) {
  currentTick(game)!.cash = 1e9;
  const store = configureStore({
    reducer: {
      game: (
        state: GameType = game,
        action: Parameters<typeof gameReducer>[1],
      ) =>
        replace.match(action) ? action.payload : gameReducer(state, action),
      card: cardReducer,
      ui: uiReducer,
    },
    preloadedState: { game },
    middleware: (defaults) =>
      defaults({ serializableCheck: false, immutableCheck: false }),
  });
  const project: ProjectSelection = {
    name: "Hydro",
    fuel: "Hydro",
    peakW,
  };
  function Workspace() {
    const current = useSelector((state: { game: GameType }) => state.game);
    const [regionalHydroSiteId, selectRegionalHydro] = React.useState<string>();
    return (
      <TerritoryTilePurchasesProvider game={current}>
        <ProjectBuild
          game={current}
          project={project}
          candidate={tileId}
          regionalHydroSiteId={regionalHydroSiteId}
          compatibleSites={tileId ? 1 : 0}
          catalogue={false}
          onProject={() => undefined}
          onRegionalHydroSite={selectRegionalHydro}
          onClose={() => undefined}
          onBuilt={() => undefined}
          onBusy={() => undefined}
        />
      </TerritoryTilePurchasesProvider>
    );
  }
  render(
    <Provider store={store}>
      <Workspace />
    </Provider>,
  );
}

it("withholds cash when the hydro plant is too large for the named site", () => {
  const game = createGame({ scenarioId: 103, seed: 123 });
  const conemaugh = regionalMapViews(game).find(
    (view) => view.tile.hydroSiteId === "conemaugh-hydro-plant-us",
  )!.tile.id;
  reviewNamedHydro(game, conemaugh, 30e6);
  expect(
    screen.getByText("Hydro is too large for this site. Up to 20MW here."),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Cash" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Loan" }),
  ).not.toBeInTheDocument();
});

it("shows the off-map dam limit in the quote summary", () => {
  const game = createGame({ scenarioId: 100, seed: 931 });
  reviewNamedHydro(game);
  const disclosure = screen.getByRole("button", {
    name: "Off-map hydro sites",
  });
  expect(disclosure).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(disclosure);
  expect(disclosure).toHaveAttribute("aria-expanded", "true");
  fireEvent.click(
    screen.getByRole("button", { name: "Union Valley 40MW max" }),
  );
  expect(
    screen.getByText("Site max", { selector: ".projectQuoteTiming dt" }),
  ).toBeVisible();
  expect(
    screen.getByText(/^40MW$/, { selector: ".projectQuoteTiming dd" }),
  ).toBeVisible();
  expect(screen.queryByText(/uses the whole site/)).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Choose another site" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Cash" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Loan" })).toBeEnabled();
});

it("shows the available inherited dam capacity after another site is used", () => {
  loadSimData("SF");
  const world = createWorld(
    LEGACY_DAM_TEST_SPEC,
    coopSeats(4),
    "hydro-placement",
    "opening",
  );
  const game = world.grids[0];
  const tileId = "frontier:-2:-3";
  const project = { name: "Hydro", fuel: "Hydro" as const, peakW: 1e6 };
  const quote = getBuildFacilityQuote(game, project, undefined, tileId)!;
  expect(
    applyCommand(world, "0", {
      matchId: world.matchId,
      epoch: world.epoch,
      sequence: 1,
      command: {
        kind: "action",
        name: "buildFacility",
        payload: {
          facility: project,
          tileId,
          financed: false,
          reviewKey: facilityConstructionReview(game, quote, false, tileId).key,
        },
      },
    }),
  ).toBeUndefined();
  expect(world.grids[0].facilities).toEqual([
    expect.objectContaining({ tileId, hydroSiteId: "dutch-flat-us" }),
  ]);
  reviewNamedHydro(world.grids[0], "frontier:-3:-3", 1e6);
  expect(
    screen.getByText(/^1MW$/, { selector: ".projectQuoteTiming dd" }),
  ).toBeVisible();
});

it("shows the site capacity before connecting and building a Valley dam", () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  (game.territoryNetwork!.tilePurchases ??= []).push({
    tileId: "parcel-6:site-0",
    minute: game.date.minute,
    price: 0,
  });
  reviewNamedHydro(game, "parcel-7:site-0", 10e6);
  expect(
    screen.getByRole("button", { name: /^Connect & build ·/ }),
  ).toBeEnabled();
  expect(
    screen.getByText(/^20MW$/, { selector: ".projectQuoteTiming dd" }),
  ).toBeVisible();
});
