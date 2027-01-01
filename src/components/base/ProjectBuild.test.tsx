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
import { getDateFromMinute, MINUTES_PER_MONTH } from "../../helpers/DateTime";
import {
  floorToTwoSignificantDigits,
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
import { registerMultiplayerRuntime } from "../../multiplayer/Registry";
import gameReducer, {
  buildFacility,
  setSpeed,
  tick,
} from "../../reducers/Game";
import cardReducer from "../../reducers/Card";
import uiReducer from "../../reducers/UI";
import { isStorage, type GameType, type TerritoryTileId } from "../../Types";
import type { Command } from "../../multiplayer/Types";

import {
  COOP_TEST_SPEC,
  LEGACY_DAM_TEST_SPEC,
  coopSeats,
} from "../../testing/MultiplayerFixtures";
import {
  multiplayerClaimQuotes,
  withMultiplayerProjectClaims,
} from "../../helpers/MultiplayerTerritory";
import { pendingTileConnections } from "../../helpers/TerritoryConnections";
import { applyCommand, createWorld } from "../../multiplayer/World";
import { getBuildFacilityQuote } from "../../data/Facilities";
import { facilityConstructionReview } from "../../helpers/FacilityConstructionReview";

jest.mock(
  "./ProjectImpact",
  () =>
    ({
      tileId,
      financed,
      children,
    }: {
      tileId?: string;
      financed: boolean;
      children: React.ReactNode;
    }) => (
      <div data-testid="impact">
        {tileId} {financed ? "Loan" : "Cash"}
        {children}
      </div>
    ),
);

const replace = createAction<GameType>("test/replace");
// Vacant, connected land beside the home city on the seed-188 regional board.
const SITE = "frontier:2:-1";
const SECOND_SITE = "frontier:-2:1";
afterEach(() => {
  registerMultiplayerRuntime(undefined);
});
function show(
  multiplayer = false,
  year?: number,
  compatibleSites = 2,
  bound?: { game: GameType; tileId: TerritoryTileId },
) {
  const game = bound?.game ?? createGame({ scenarioId: 116, seed: 188 });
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
    const [candidate, setCandidate] = React.useState<
      TerritoryTileId | undefined
    >(bound?.tileId);
    const [catalogue, setCatalogue] = React.useState(true);
    return (
      <TerritoryTilePurchasesProvider game={current}>
        <button onClick={() => setCandidate(SITE)}>Owned site</button>
        <button onClick={() => setCandidate(SECOND_SITE)}>Second site</button>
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
          onUpdateProject={setProject}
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
  const second = () => {
    choose();
    fireEvent.click(screen.getByRole("button", { name: "Second site" }));
  };
  return {
    game,
    store,
    close,
    choose,
    second,
    onSelection,
    onBuilt,
  };
}
it("reprices the chosen site and buys the resized project", async () => {
  const { second, store, game } = show();
  second();
  const cash = screen.getByRole("button", { name: "Cash" });
  const smaller = { name: "Wind", fuel: "Wind", peakW: 10e6 } as const;
  const quote = projectSiteQuote(game, smaller, SECOND_SITE);
  if (!quote.facility) throw new Error("Expected wind site");
  const required = projectReview(game, quote, false, 1e9).required;
  const changed = {
    ...game,
    timeline: game.timeline.map((tick) => ({ ...tick })),
  };
  currentTick(changed)!.cash = required;
  act(() => {
    store.dispatch(replace(changed));
  });
  expect(cash).toBeDisabled();
  fireEvent.change(screen.getByRole("slider", { name: "Project capacity" }), {
    target: { value: "9" },
  });
  expect(cash).toBeEnabled();
  fireEvent.click(cash);
  await waitFor(() =>
    expect(store.getState().game.facilities).toContainEqual(
      expect.objectContaining({ ...smaller, tileId: SECOND_SITE }),
    ),
  );
});
function runtime(submit: (command: Command) => Promise<void>) {
  registerMultiplayerRuntime({
    submit,
    command: jest.fn(),
    activity: jest.fn(),
    leave: async () => undefined,
  });
}

it("keeps the comparison on the selected site and funding", () => {
  const { second } = show();
  second();
  expect(screen.getByTestId("impact")).toHaveTextContent(SECOND_SITE + " Cash");
  fireEvent.click(screen.getByRole("button", { name: "With loan" }));
  fireEvent.click(screen.getByRole("button", { name: "Owned site" }));
  expect(screen.getByTestId("impact")).toHaveTextContent(SITE + " Loan");
});

it.each(["Cash", "Loan"])(
  "focuses %s when it is the first available payment after choosing an owned site",
  (method) => {
    document.documentElement.dataset.controllerInput = "true";
    try {
      const { choose, game, store, onSelection } = show();
      choose();
      if (method === "Loan") {
        const [selection] = onSelection.mock.lastCall!;
        const quote = projectSiteQuote(game, selection, SITE);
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
  expect(screen.getByRole("heading", { name: /^\S+W Oil$/ })).toBeVisible();
  expect(screen.queryByText("Build cost")).not.toBeInTheDocument();
  expect(screen.queryByText("Expected output")).not.toBeInTheDocument();
  expect(screen.queryByText(/Greenhouse gases/)).not.toBeInTheDocument();
  expect(screen.queryByText(/· Site /)).not.toBeInTheDocument();
  expect(screen.getByText("Online date")).toBeVisible();
});
it("explores two sites with the selected size and spends with one cash action after selecting a site", async () => {
  const { store, choose, game, onBuilt, onSelection } = show();
  const cash = currentTick(game)!.cash;
  expect(screen.getByRole("heading", { name: "Build" })).toBeVisible();
  choose();
  fireEvent.click(screen.getByRole("button", { name: "Second site" }));
  expect(screen.getByRole("heading", { name: "20MW Wind" })).toBeVisible();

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
  compareSite(SECOND_SITE);
  fireEvent.click(screen.getByRole("button", { name: "Owned site" }));
  const ownedSiteCost = compareSite(SITE);
  expect(screen.getByRole("heading", { name: "20MW Wind" })).toBeVisible();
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
    (facility) => facility.tileId === SITE,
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
it("accepts one tap when a fast tick changes cash but the project is still affordable", async () => {
  const { store, choose, game, onBuilt } = show();
  act(() => {
    store.dispatch(replace({ ...game, inGame: true }));
    store.dispatch(setSpeed("FAST"));
  });
  choose();
  fireEvent.click(screen.getByRole("button", { name: "Owned site" }));
  const pay = screen.getByRole("button", { name: "Cash" });
  fireEvent.pointerDown(pay, { pointerType: "touch", pointerId: 1 });
  await act(async () => {
    store.dispatch(tick());
    const advanced = store.getState().game;
    expect(advanced.date.minute).toBeGreaterThan(game.date.minute);
    expect(currentTick(advanced)!.cash).not.toBe(currentTick(game)!.cash);
    pay.click();
  });
  expect(onBuilt).toHaveBeenCalledTimes(1);
  expect(store.getState().game.facilities).toHaveLength(
    game.facilities.length + 1,
  );
});
it("rejects a payment when cash changed after the displayed quote", () => {
  const { store, choose, game } = show();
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
  expect(store.getState().game.facilities).toHaveLength(game.facilities.length);
  expect(screen.getByRole("button", { name: "Cash" })).toBeEnabled();
});
it("locks repeated confirmation and sends one host command", async () => {
  const { store, choose, onBuilt, game } = show(true);
  const commands: Command[] = [];
  runtime(async (command) => {
    commands.push(command);
    if (command.kind === "action" && command.name === "buildFacility")
      store.dispatch(
        buildFacility(command.payload as Parameters<typeof buildFacility>[0]),
      );
  });
  choose();
  fireEvent.click(screen.getByRole("button", { name: "Second site" }));
  const confirm = screen.getByRole("button", { name: "Cash" });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await waitFor(() => expect(onBuilt).toHaveBeenCalledTimes(1));
  expect(commands).toHaveLength(1);
  const current = store.getState().game;
  expect(current.facilities).toHaveLength(game.facilities.length + 1);
  expect(
    current.facilities.find(({ tileId }) => tileId === SECOND_SITE),
  ).toMatchObject({
    name: "Wind",
    peakW: 20e6,
    minuteCreated: game.date.minute,
  });
});
it("keeps a rejected build unstarted with the project available for review", async () => {
  const { store, second, game } = show(true);
  runtime(async () => {
    throw new Error("Another utility claimed this site.");
  });
  second();
  fireEvent.click(screen.getByRole("button", { name: "Cash" }));
  await waitFor(() =>
    expect(
      screen.getByText("Another utility claimed this site."),
    ).toBeVisible(),
  );
  expect(store.getState().game.facilities).toHaveLength(game.facilities.length);
  expect(screen.getByRole("heading", { name: "20MW Wind" })).toBeVisible();
});
it("shows a construction cash shortfall for storage", () => {
  const { store } = show(false, 2031);
  fireEvent.click(screen.getByRole("tab", { name: "Storage" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Select site for Lithium Battery" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Owned site" }));
  expect(screen.getByRole("heading", { name: /^\S+W Battery$/ })).toBeVisible();
  fireEvent.change(
    screen.getByRole("slider", { name: "Project storage capacity" }),
    {
      target: { value: "10" },
    },
  );
  expect(screen.getByRole("heading", { name: "5MW Battery" })).toBeVisible();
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
  const { store, second, game } = show(true);
  const commands: Command[] = [];
  let complete!: () => void;
  runtime(async (command) => {
    commands.push(command);
    await new Promise<void>((resolve) => {
      complete = resolve;
    });
  });
  second();
  const loan = screen.getByRole("button", { name: "Loan" });
  fireEvent.keyDown(loan, { key: " " });
  expect(loan).toHaveAttribute("data-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "Cash" }));
  expect(screen.getByText("Starting construction…")).toBeVisible();
  expect(loan).toBeDisabled();
  expect(loan).not.toHaveAttribute("data-pressed");
  act(() => {
    store.dispatch(replace({ ...store.getState().game, seed: game.seed + 1 }));
    complete();
  });
  await waitFor(() =>
    expect(
      screen.queryByText("Starting construction…"),
    ).not.toBeInTheDocument(),
  );
  expect(loan).toBeEnabled();
  expect(loan).not.toHaveAttribute("data-pressed");
  fireEvent.keyUp(loan, { key: " " });
  expect(commands).toHaveLength(1);
  expect(store.getState().game.facilities).toHaveLength(game.facilities.length);
});

it("sizes up to Nuclear and still chooses the Wind maximum before choosing sites", () => {
  const { store, game, onSelection } = show();
  fireEvent.change(screen.getByRole("slider", { name: "Generator capacity" }), {
    target: { value: "34" },
  });
  const choose = screen.getByRole("button", { name: "Select site for Wind" });
  expect(choose).toBeDisabled();
  const slider = screen.getByRole("slider", { name: "Generator capacity" });
  expect(slider).toHaveAttribute("aria-valuemax", "34");
  expect(slider).toHaveAttribute("aria-valuenow", "34");
  fireEvent.click(
    screen.getByRole("button", { name: "Use max size for Wind" }),
  );
  expect(slider).toHaveAttribute("aria-valuenow", "34");
  fireEvent.click(screen.getByRole("button", { name: "Select site for Wind" }));
  const wind = projectCatalogue(game, 8e9, false).find(
    ({ name }) => name === "Wind",
  )!;
  if (isStorage(wind)) throw new Error("Expected a generator");
  const limit = floorToTwoSignificantDigits(wind.maxPeakW);
  expect(onSelection).toHaveBeenLastCalledWith(
    expect.objectContaining({ name: "Wind", peakW: limit }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Owned site" }));
  expect(
    screen.getByRole("heading", { name: `${formatWatts(limit)} Wind` }),
  ).toBeVisible();
  expect(currentTick(store.getState().game)!.cash).toBe(
    currentTick(game)!.cash,
  );
  expect(store.getState().game.facilities).toHaveLength(game.facilities.length);
});

it("explains a project with no compatible sites", () => {
  const { choose, store, game } = show(false, undefined, 0);
  choose();
  expect(screen.getByText(/try a different technology or size/i)).toBeVisible();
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
  // The shortcut goes to the maximum the card states, which is rounded down to two figures.
  const chosen = floorToTwoSignificantDigits(limit);
  expect(chosen).toBeLessThan(limit);
  expect(onSelection).toHaveBeenLastCalledWith(
    expect.objectContaining({ peakWh: chosen }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Owned site" }));
  expect(
    screen.getByRole("heading", {
      name: `${formatWatts(chosen / 4)} Battery`,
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
  return reviewProject(game, { name: "Hydro", fuel: "Hydro", peakW }, tileId);
}

function reviewProject(
  game: GameType,
  project: ProjectSelection,
  tileId?: TerritoryTileId,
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
  function Workspace() {
    const current = useSelector((state: { game: GameType }) => state.game);
    return (
      <TerritoryTilePurchasesProvider game={current}>
        <ProjectBuild
          game={current}
          project={project}
          candidate={tileId}
          compatibleSites={tileId ? 1 : 0}
          catalogue={false}
          onProject={() => undefined}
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
  return store;
}

it.each(["Solar", "Lithium Battery"])(
  "reviews a territorial Connect & build purchase of %s without taking the site",
  (name) => {
    loadSimData("SF");
    const game = createWorld(
      { ...COOP_TEST_SPEC, territorialVersion: 1 },
      coopSeats(2),
      "pending-project",
      "opening",
    ).grids[0];
    const claim = multiplayerClaimQuotes(game).find(
      ({ tileId }) =>
        "facility" in
        projectSiteQuote(
          game,
          { name: "Solar", fuel: "Sun", peakW: 20e6 },
          tileId,
        ),
    )!;
    const { tileId } = claim;
    const claims = [...game.multiplayer!.territorial!.claims];
    const { store, onSelection } = show(false, undefined, 1, { game, tileId });
    if (name === "Lithium Battery")
      fireEvent.click(screen.getByRole("tab", { name: "Storage" }));
    const review = screen.getByRole("button", {
      name: `Review purchase of ${name}`,
    });
    expect(review).toBeEnabled();
    fireEvent.click(review);
    expect(
      screen.getByRole("heading", { name: /\+ Connection$/ }),
    ).toBeVisible();
    const quote = projectSiteQuote(game, onSelection.mock.calls[0][0], tileId);
    if (!quote.facility) throw new Error(quote.reason);
    const due =
      facilityConstructionReview(game, quote.facility, false, tileId).terms
        .amountDue + claim.price;
    expect(claim.price).toBeGreaterThan(0);
    const dueNow = screen.getByRole("row", { name: /^Due now\b/ });
    expect(within(dueNow).getAllByRole("cell")[0]).toHaveTextContent(
      formatPurchasePrice(due),
    );
    expect(currentTick(store.getState().game)!.cash).toBe(1e9);
    expect(store.getState().game.multiplayer!.territorial!.claims).toEqual(
      claims,
    );
    const taken = {
      ...game,
      multiplayer: {
        ...game.multiplayer!,
        tileOwners: {
          ...game.multiplayer?.tileOwners,
          [tileId]: { seat: "1", name: "Other utility" },
        },
      },
    };
    act(() => {
      store.dispatch(replace(taken));
    });
    expect(
      screen.queryByRole("button", { name: "Cash" }),
    ).not.toBeInTheDocument();
  },
);

it("updates the remaining connection duration while a project review stays open", () => {
  loadSimData("SF");
  const opening = createWorld(
    { ...COOP_TEST_SPEC, territorialVersion: 1 },
    coopSeats(2),
    "pending-project",
    "opening",
  ).grids[0];
  const at = (game: GameType, month: number): GameType => {
    const minute = month * MINUTES_PER_MONTH;
    return {
      ...game,
      date: getDateFromMinute(minute, game.startingYear),
      timeline: [{ ...currentTick(opening)!, minute }],
    };
  };
  const buying = at(opening, 0.25);
  const route = multiplayerClaimQuotes(buying).find(
    ({ purchases }) => purchases.length === 2,
  )!;
  // A resumed older order may have an explicit upstream delay.
  const delayed = buying.date.minute + 4 * MINUTES_PER_MONTH;
  const claims = route.purchases.map((step, i) =>
    i === 0 ? step : { ...step, connectionMinute: delayed },
  );
  const game = at(withMultiplayerProjectClaims(buying, claims), 1);
  const project = { name: "Solar", fuel: "Sun", peakW: 1e6 } as const;
  const target = multiplayerClaimQuotes(game).find(
    ({ tileId, purchases, connectionMinute }) =>
      purchases.length === 1 &&
      connectionMinute === delayed &&
      !!projectSiteQuote(game, project, tileId).facility,
  )!;
  const store = reviewProject(game, project, target.tileId);
  const estimate = screen.getByText(/includes .* to connect 1 tile/i);
  expect(estimate).toHaveTextContent("4 months");
  act(() => {
    store.dispatch(replace(at(game, 1.5)));
  });
  expect(estimate).toHaveTextContent("3 months");
});

it("keeps construction available while the connection is pending on a newly claimed tile", () => {
  loadSimData("SF");
  const game = createWorld(
    { ...COOP_TEST_SPEC, territorialVersion: 1 },
    coopSeats(2),
    "pending-project",
    "opening",
  ).grids[0];
  const project = { name: "Solar", fuel: "Sun", peakW: 1e6 } as const;
  const claim = multiplayerClaimQuotes(game).find(
    ({ tileId }) => "facility" in projectSiteQuote(game, project, tileId),
  )!;
  const owned = withMultiplayerProjectClaims(game, [claim]);
  const { connectionMinute } = pendingTileConnections(owned).get(claim.tileId)!;
  const store = reviewProject(owned, project, claim.tileId);
  expect(screen.getByRole("button", { name: "Cash" })).toBeEnabled();
  expect(
    screen.getByText("Online date", { selector: ".projectQuoteTiming dt" }),
  ).toBeVisible();
  expect(screen.queryByText("Pending")).not.toBeInTheDocument();
  act(() => {
    store.dispatch(
      replace({ ...owned, date: { ...owned.date, minute: connectionMinute } }),
    );
  });
  expect(
    screen.queryByText("Connection", { selector: ".projectQuoteTiming dt" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Cash" })).toBeEnabled();
});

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

it("keeps the dam limit in site selection and only the online date in the summary", () => {
  const game = createGame({ scenarioId: 100, seed: 931 });
  reviewNamedHydro(
    game,
    regionalMapViews(game).find(
      (view) => view.tile.hydroSiteId === "union-valley-us",
    )!.tile.id,
  );
  expect(screen.queryByText("Site max")).not.toBeInTheDocument();
  expect(screen.getByText("Online date")).toBeVisible();
  expect(screen.queryByText(/uses the whole site/)).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Choose another site" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Cash" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Loan" })).toBeEnabled();
});

it("offers the inherited dam after another site is used", () => {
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
  expect(screen.getByRole("heading", { name: /^1MW Hydro/ })).toBeVisible();
});
