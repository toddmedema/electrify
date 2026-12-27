import { configureStore } from "@reduxjs/toolkit";
import { purchaseFacility } from "./PurchaseFacility";
import gameReducer, { buildFacility } from "../reducers/Game";
import cardReducer from "../reducers/Card";
import uiReducer, { delta } from "../reducers/UI";
import userReducer from "../reducers/User";
import settingsReducer from "../reducers/Settings";
import savesReducer from "../SaveLibrary";
import { facilityConstructionReview } from "./FacilityConstructionReview";
import { getBuildFacilityQuote, GENERATORS } from "../data/Facilities";
import { createGame } from "../testing/Simulator";
import { GeneratorShoppingType } from "../Types";
import { registerMultiplayerRuntime } from "../multiplayer/Registry";
import { regionalMapViews, regionalProjectSites } from "./RegionalMap";
import { currentTick } from "./GameSelectors";
import { getDateFromMinute, MINUTES_PER_MONTH } from "./DateTime";
import {
  withResilienceOptions,
  trackerHailDamageFactorForYear,
} from "./Hazards";
import { TRACKER_HAIL_PRO_YEAR } from "../data/Hazards";
import { createWorld } from "../multiplayer/World";
import { COOP_TEST_SPEC, coopSeats } from "../testing/MultiplayerFixtures";
import { acquireTile } from "../reducers/GameActions";
import { multiplayerClaimQuotes } from "./MultiplayerTerritory";
import { loadSimData } from "../testing/SimData";
import { projectSiteQuote } from "./ProjectBuild";
import { formatBuildMonths } from "./Format";

it("acknowledges a purchase in the dispatching store, but not a rejected build", () => {
  const game = createGame({ scenarioId: 103 });
  const store = configureStore({
    reducer: {
      game: gameReducer,
      card: cardReducer,
      ui: uiReducer,
      user: userReducer,
      settings: settingsReducer,
      saves: savesReducer,
    },
    preloadedState: { game },
    middleware: (getDefault) =>
      getDefault({ serializableCheck: false, immutableCheck: false }),
  });
  store.dispatch(purchaseFacility({} as GeneratorShoppingType, false));
  expect(store.getState().ui.arrivingFacilityId).toBeUndefined();
  const facility = GENERATORS(game, 500000000, [20], [500]).find(
    (candidate) => candidate.available && candidate.fuel === "Natural Gas",
  )!;
  store.dispatch(purchaseFacility(facility, true));
  const state = store.getState();
  expect(state.game.facilities).toHaveLength(game.facilities.length + 1);
  expect(state.ui.arrivingFacilityId).toBe(
    state.game.facilities.find(
      (candidate) =>
        !game.facilities.some((before) => before.id === candidate.id),
    )!.id,
  );
  expect(state.ui.snackbar.open).toBe(true);
  expect(state.ui.snackbar.message).toContain(facility.name.toLowerCase());
});

it("opens Events from the Legacy Hydro construction receipt using a view action", async () => {
  const game = createGame({ scenarioId: 118, seed: 931 });
  const store = configureStore({
    reducer: {
      game: gameReducer,
      card: cardReducer,
      ui: uiReducer,
      user: userReducer,
      settings: settingsReducer,
      saves: savesReducer,
    },
    preloadedState: { game },
    middleware: (getDefault) =>
      getDefault({ serializableCheck: false, immutableCheck: false }),
  });
  const project = {
    name: "Hydro",
    fuel: "Hydro",
    peakW: 750_000,
    hydroSiteId: "legacy-sierra-first-falls",
  } as const;
  const tileId = regionalProjectSites(regionalMapViews(game), project).find(
    (site) => site.hydroSiteId === project.hydroSiteId,
  )!.id;
  const quote = getBuildFacilityQuote(game, project, undefined, tileId)!;
  expect(quote).toMatchObject(project);
  expect(
    await store.dispatch(purchaseFacility(quote, true, undefined, tileId)),
  ).toMatchObject({ status: "accepted" });
  expect(store.getState().game.facilities).toContainEqual(
    expect.objectContaining({ ...project, tileId, buildCost: quote.buildCost }),
  );
  const { snackbar } = store.getState().ui;
  expect(snackbar.message).toMatch(/^Construction started: hydro plant/);
  expect(snackbar).toMatchObject({
    actionLabel: "View events",
    actionPlacement: "view",
  });
  snackbar.action?.({} as React.MouseEvent<HTMLElement>);
  expect(store.getState().card.name).toBe("EVENTS");
});

it("requires fresh consent after a tile-less price change and books the approved loan exactly", async () => {
  const game = createGame({ scenarioId: 103 });
  const oldQuote = getBuildFacilityQuote(game, { name: "Wind", peakW: 20e6 })!;
  const oldReview = facilityConstructionReview(game, oldQuote, true);
  const elapsed = 12 * MINUTES_PER_MONTH;
  const updated = {
    ...game,
    date: getDateFromMinute(elapsed, game.startingYear),
    timeline: game.timeline.map((tick) => ({
      ...tick,
      minute: tick.minute + elapsed,
    })),
  };
  const quote = getBuildFacilityQuote(updated, oldQuote)!;
  expect(quote.buildCost).not.toBe(oldQuote.buildCost);
  const review = facilityConstructionReview(updated, quote, true);
  const store = configureStore({
    reducer: {
      game: gameReducer,
      card: cardReducer,
      ui: uiReducer,
      user: userReducer,
      settings: settingsReducer,
      saves: savesReducer,
    },
    preloadedState: { game: updated },
    middleware: (defaults) =>
      defaults({ serializableCheck: false, immutableCheck: false }),
  });
  const buy = (facility: typeof quote, key: string) =>
    store.dispatch(purchaseFacility(facility, true, undefined, undefined, key));
  expect((await buy(oldQuote, oldReview.key)).status).toBe("rejected");
  expect(store.getState().game).toBe(updated);
  expect(store.getState().ui.buildPayment).toBeUndefined();
  const before = currentTick(updated)!.cash;
  const purchase = await buy(quote, review.key);
  expect(purchase.status).toBe("accepted");
  const after = store.getState().game;
  expect(store.getState().ui.buildPayment?.amount).toBeCloseTo(
    review.terms.amountDue,
  );
  expect(currentTick(after)!.cash).toBe(before - review.terms.amountDue);
  expect(
    after.facilities.find(
      (f) => f.id === store.getState().ui.arrivingFacilityId,
    ),
  ).toMatchObject({
    buildCost: quote.buildCost,
    interestRate: review.interestRate,
    loanAmountTotal: review.terms.loanAmount,
    loanMonthlyPayment: review.terms.monthlyPayment,
  });
});

it("waits for the requested tile and project rather than acknowledging an unrelated host addition", async () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  currentTick(game)!.cash = 1e9;
  game.multiplayer = { seat: "0" };
  const store = configureStore({
    reducer: {
      game: gameReducer,
      card: cardReducer,
      ui: uiReducer,
      user: userReducer,
      settings: settingsReducer,
      saves: savesReducer,
    },
    preloadedState: { game },
    middleware: (defaults) =>
      defaults({ serializableCheck: false, immutableCheck: false }),
  });
  const facility = GENERATORS(game, 20e6, [], []).find(
    (option) => option.name === "Wind",
  )!;
  const [target, other] = regionalProjectSites(
    regionalMapViews(game),
    facility,
  );
  expect(other).toBeDefined();
  const quote = getBuildFacilityQuote(game, facility, undefined, target.id)!;
  expect(quote.buildCost).toBeGreaterThan(facility.buildCost);
  registerMultiplayerRuntime({
    submit: async () => undefined,
    command: jest.fn(),
    activity: jest.fn(),
    leave: async () => undefined,
  });
  try {
    const result = store.dispatch(
      purchaseFacility(facility, false, undefined, target.id),
    );
    store.dispatch(
      buildFacility({
        facility,
        financed: false,
        tileId: other.id,
      }),
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 80));
    expect(store.getState().ui.arrivingFacilityId).toBeUndefined();
    store.dispatch(
      buildFacility({
        facility,
        financed: false,
        tileId: target.id,
      }),
    );
    const accepted = await result;
    expect(accepted.status).toBe("accepted");
    expect(store.getState().ui.buildPayment?.amount).toBeCloseTo(
      quote.buildCost,
    );
    expect(store.getState().ui.arrivingFacilityId).toBe(
      store
        .getState()
        .game.facilities.find((candidate) => candidate.tileId === target.id)!
        .id,
    );
  } finally {
    registerMultiplayerRuntime(undefined);
  }
});

it("counts the rest of the connection in the confirmation for a pending tile", async () => {
  loadSimData("SF");
  const opening = createWorld(
    { ...COOP_TEST_SPEC, territorialVersion: 1 },
    coopSeats(2),
    "snackbar",
    "opening",
  ).grids[0];
  const project = { name: "Solar", fuel: "Sun", peakW: 1e6 } as const;
  const claim = multiplayerClaimQuotes(opening).find(
    ({ tileId }) => "facility" in projectSiteQuote(opening, project, tileId),
  )!;
  const game = gameReducer(opening, acquireTile(claim));
  const quote = projectSiteQuote(game, project, claim.tileId);
  if (!quote.facility) throw new Error("Expected the pending tile to quote");
  const store = configureStore({
    reducer: {
      game: gameReducer,
      card: cardReducer,
      ui: uiReducer,
      user: userReducer,
      settings: settingsReducer,
      saves: savesReducer,
    },
    preloadedState: { game },
    middleware: (defaults) =>
      defaults({ serializableCheck: false, immutableCheck: false }),
  });
  registerMultiplayerRuntime({
    submit: async (command) => {
      if (command.kind === "action" && command.name === "buildFacility")
        store.dispatch(
          buildFacility(command.payload as Parameters<typeof buildFacility>[0]),
        );
    },
    command: jest.fn(),
    activity: jest.fn(),
    leave: async () => undefined,
  });
  try {
    await store.dispatch(
      purchaseFacility(quote.facility, false, undefined, claim.tileId),
    );
    const built = store
      .getState()
      .game.facilities.find(({ tileId }) => tileId === claim.tileId)!;
    expect(built.yearsToBuild).toBeGreaterThan(quote.facility.yearsToBuild);
    expect(store.getState().ui.snackbar.message).toContain(
      `online in ${formatBuildMonths(built.yearsToBuild, "long")}`,
    );
  } finally {
    registerMultiplayerRuntime(undefined);
  }
});

it.each([
  "same run",
  "same options with updated equipment",
  "another tile",
  "another project",
  "another run",
  "existing facility",
])("handles receipt failure after projecting %s", async (projection) => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  currentTick(game)!.cash = 1e9;
  game.multiplayer = { seat: "0" };
  const updatedEquipment = projection === "same options with updated equipment";
  if (updatedEquipment)
    game.date = getDateFromMinute(
      (TRACKER_HAIL_PRO_YEAR - game.startingYear) * 12 * MINUTES_PER_MONTH,
      game.startingYear,
    );
  const store = configureStore({
    reducer: {
      game: gameReducer,
      card: cardReducer,
      ui: uiReducer,
      user: userReducer,
      settings: settingsReducer,
      saves: savesReducer,
    },
    preloadedState: { game },
    middleware: (defaults) =>
      defaults({ serializableCheck: false, immutableCheck: false }),
  });
  const available = GENERATORS(game, 20e6, [], []).find(
    (option) => option.name === (updatedEquipment ? "Solar" : "Wind"),
  )!;
  const facility = updatedEquipment
    ? withResilienceOptions(available, game, { solarTrackers: true })
    : available;
  const reviewed = updatedEquipment
    ? {
        ...facility,
        resilience: {
          ...facility.resilience,
          trackerHailDamageFactor: trackerHailDamageFactorForYear(
            TRACKER_HAIL_PRO_YEAR - 1,
          ),
        },
      }
    : facility;
  const [target, other] = regionalProjectSites(
    regionalMapViews(game),
    facility,
  );
  expect(other).toBeDefined();
  const build = () =>
    store.dispatch(
      buildFacility({
        facility:
          projection === "another project"
            ? { ...facility, peakW: facility.peakW * 2 }
            : facility,
        financed: false,
        tileId: projection === "another tile" ? other.id : target.id,
      }),
    );
  if (projection === "existing facility") build();
  registerMultiplayerRuntime({
    submit: async () => {
      if (projection !== "existing facility") build();
      if (projection === "another run")
        store.dispatch(delta({ evidenceRunId: 1 }));
      throw new Error("Receipt connection lost");
    },
    command: jest.fn(),
    activity: jest.fn(),
    leave: async () => undefined,
  });
  try {
    const result = await store.dispatch(
      purchaseFacility(reviewed, false, undefined, target.id),
    );
    const accepted = projection === "same run" || updatedEquipment;
    const built = store
      .getState()
      .game.facilities.find((candidate) => candidate.tileId === target.id);
    expect(result).toEqual(
      accepted
        ? { status: "accepted", facilityId: built?.id }
        : { status: "rejected", message: "Receipt connection lost" },
    );
    expect(store.getState().ui.arrivingFacilityId).toBe(
      accepted ? built?.id : undefined,
    );
    expect(store.getState().ui.snackbar.open).toBe(accepted);
  } finally {
    registerMultiplayerRuntime(undefined);
  }
});
