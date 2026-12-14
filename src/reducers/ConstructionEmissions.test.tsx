import { buildFacilityWithDuration } from "../testing/BuildFacilityWithDuration";
import cloneDeep from "lodash.clonedeep";
import {
  TICK_MINUTES,
  TICK_MS,
  TICKS_PER_MONTH,
  TICKS_PER_YEAR,
} from "../Constants";
import {
  deriveExpandedSummary,
  getTimeFromTimeline,
} from "../helpers/DateTime";
import { openEvidence } from "../helpers/Evidence";
import { createGame } from "../testing/Simulator";
import gameReducer, {
  buildFacility,
  generateNewTimeline,
  tickState,
  setBuyingRule,
  sellFacility,
  togglePauseFacility,
  loaded,
  quit,
  resume,
  setSpeed,
  tick,
} from "./Game";
import { GameType, GeneratorShoppingType } from "../Types";
import { GENERATORS, constructionKgco2eCurve } from "../data/Facilities";
import { corridorConstructionKgco2e } from "../data/IntertieAccess";
import { inheritedUtilityForCorridor } from "../helpers/UtilityMarket";
import { ACROSS_THE_VALLEY_MARKET } from "../data/UtilityExpansion";
import { TRANSMISSION_CORRIDORS } from "../data/AdjacentMarkets";
import { validBuildFacility } from "../helpers/BuildValidation";
import { store } from "../Store";
import {
  dismissFacilityCompletionPause,
  showFacilityCompletionPause,
  snackbarClose,
  snackbarOpen,
} from "./UI";
import { multiplayerSnapshot } from "./GameActions";
import { CUSTOM_SCENARIO_ID, SCENARIOS } from "../data/Scenarios";
import { change as changeSettings } from "./Settings";
import { mapDispatchToProps } from "../components/CompositorContainer";
import { navigate } from "./Card";

function richGame(scenarioId = 100): GameType {
  const game = createGame({ scenarioId, seed: 61 });
  getTimeFromTimeline(game.date.minute, game.timeline)!.cash = 100000000000;
  return game;
}

/** A quote from the live catalogue, so the test buys exactly what a player would. */
function quoteFor(game: GameType, name: string, peakW: number) {
  const flat = new Array(TICKS_PER_YEAR).fill(0);
  const generator = GENERATORS(game, peakW, flat, flat, flat, flat).find(
    (g: GeneratorShoppingType) => g.name === name,
  );
  if (!generator) throw new Error(`${name} is not buildable here`);
  return generator;
}

/**
 * What the run has recorded as construction emissions so far. Read from the monthly history
 * rather than the live timeline: the history is what the score, the charts and the debrief all
 * consume, and the timeline only holds the current day.
 */
function recordedConstructionKgco2e(state: GameType): number {
  return state.monthlyHistory.reduce(
    (total, month) => total + (month.constructionKgco2e || 0),
    0,
  );
}

function runMonths(state: GameType, months: number) {
  for (let i = 0; i < months * TICKS_PER_MONTH; i++) tickState(state);
}

describe("construction emissions", () => {
  it("gives every build option a construction figure", () => {
    const game = richGame();
    const flat = new Array(TICKS_PER_YEAR).fill(0);
    const generators = GENERATORS(game, 100000000, flat, flat, flat, flat);
    expect(generators.length).toBeGreaterThan(3);
    generators.forEach((g: GeneratorShoppingType) => {
      expect(g.constructionKgco2ePerW).toBeGreaterThan(0);
    });
  });

  it("emits the whole total across construction, and not one gram after", () => {
    let state = richGame();
    const quote = quoteFor(state, "Wind", 100000000);
    state = cloneDeep(
      gameReducer(state, buildFacility({ facility: quote, financed: false })),
    );
    const built = state.facilities.find((f) => f.name === "Wind")!;
    const expected = built.constructionKgco2eTotal!;
    expect(expected).toBeCloseTo(0.42 * 100000000, 0);

    // Run well past completion, so anything still accruing afterwards would show up.
    runMonths(state, Math.ceil(built.yearsToBuild * 12) + 6);
    expect(
      state.facilities.find((f) => f.name === "Wind")!.yearsToBuildLeft,
    ).toBe(0);
    // What the plant was charged is exact: a build emits its total, no more and no less. This is
    // the property that makes the accrual trustworthy, and it holds because each tick charges
    // for progress made rather than for time elapsed.
    const built2 = state.facilities.find((f) => f.name === "Wind")!;
    expect(built2.constructionKgco2eEmitted).toBeCloseTo(expected, 6);

    expect(recordedConstructionKgco2e(state)).toBeCloseTo(expected, 5);
  });

  it("records one map-linked opening and finishes accrual when a facility completes during month-boundary pre-roll", () => {
    let state = richGame();
    const quote = quoteFor(state, "Wind", 100000000);
    state = cloneDeep(
      buildFacilityWithDuration(
        state,
        quote,
        (TICKS_PER_MONTH + 2) / TICKS_PER_YEAR,
      ),
    );
    const built = state.facilities.find((f) => f.name === "Wind")!;
    const expected = built.constructionKgco2eTotal!;
    const constructionEvents = () =>
      state.eventLog.filter(({ kind }) => kind === "CONSTRUCTION");

    for (let i = 1; i < TICKS_PER_MONTH; i++) tickState(state);
    expect(built.yearsToBuildLeft).toBeGreaterThan(2 / TICKS_PER_YEAR);
    expect(constructionEvents()).toEqual([]);
    tickState(state);
    expect(built.yearsToBuildLeft).toBe(0);
    expect(constructionEvents()).toMatchObject([
      {
        actionTarget: { card: "FACILITIES", facilityId: built.id },
        message: "Construction complete: Wind, 100MW",
      },
    ]);

    runMonths(state, 2);
    expect(constructionEvents()).toHaveLength(1);
    expect(built.constructionKgco2eEmitted).toBeCloseTo(expected, 5);
    expect(recordedConstructionKgco2e(state)).toBeCloseTo(expected, 5);
  });

  it.each(["single-player", "co-op"])(
    "keeps construction announcements on live single-player ticks (%s run)",
    (mode) => {
      jest.useFakeTimers();

      store.dispatch(snackbarClose());
      try {
        const game = richGame();
        if (mode === "co-op") game.multiplayer = { seat: "host" };
        const quote = quoteFor(game, "Wind", 100000000);
        const yearsToBuild = 1 / TICKS_PER_YEAR;
        const state = buildFacilityWithDuration(game, quote, yearsToBuild);
        const built = state.facilities.find(
          (facility) => facility.name === "Wind",
        )!;
        const nextMinute = state.date.minute + TICK_MINUTES;
        const message = "Construction complete: Wind, 100MW";
        const constructionEvents = (snapshot: GameType) =>
          snapshot.eventLog.filter(({ kind }) => kind === "CONSTRUCTION");
        const announced = () => {
          const snackbar = store.getState().ui.snackbar;
          return snackbar.open && snackbar.message === "Wind complete";
        };

        // Toggling a facility uses the normal reforecast without a simulated argument.
        const forecast = gameReducer(state, togglePauseFacility(built.id));
        jest.runOnlyPendingTimers();
        expect(
          getTimeFromTimeline(nextMinute, forecast.timeline)
            ?.constructionKgco2e,
        ).toBeGreaterThan(0);
        expect(
          forecast.facilities.find(({ id }) => id === built.id),
        ).toMatchObject({
          paused: true,
          yearsToBuildLeft: yearsToBuild,
        });
        expect({
          events: constructionEvents(forecast),
          announced: announced(),
        }).toEqual({ events: [], announced: false });
        expect(constructionEvents(state)).toEqual([]);

        // A co-op peer settles its grid directly. Only a running window publishes a notice.
        const peer = cloneDeep(forecast);
        if (mode === "co-op") tickState(peer);
        else {
          store.dispatch(
            changeSettings({ autoPauseOnFacilityCompletion: false }),
          );
          store.dispatch(resume(forecast));
          store.dispatch(loaded());
          store.dispatch(setSpeed("NORMAL"));
          jest.advanceTimersByTime(TICK_MS.NORMAL + 16);
        }
        const live = mode === "co-op" ? peer : store.getState().game;
        jest.advanceTimersByTime(0);
        expect(live.facilities.find(({ id }) => id === built.id)).toMatchObject(
          {
            yearsToBuildLeft: 0,
            minuteOperational: nextMinute,
          },
        );
        const publishes = mode === "single-player";
        expect(constructionEvents(live)).toMatchObject(
          publishes
            ? [
                {
                  actionTarget: { card: "FACILITIES", facilityId: built.id },
                  message,
                },
              ]
            : [],
        );
        expect(announced()).toBe(publishes);
      } finally {
        store.dispatch(quit());
        store.dispatch(changeSettings({ autoPauseOnFacilityCompletion: true }));
        store.dispatch(snackbarClose());
        jest.clearAllTimers();
        jest.useRealTimers();
      }
    },
  );

  it("keeps a subscriber's detached commissioning off the live clock", () => {
    jest.useFakeTimers();
    const game = richGame();
    const detached = cloneDeep(
      buildFacilityWithDuration(
        game,
        quoteFor(game, "Wind", 100000000),
        1 / TICKS_PER_YEAR,
      ),
    );
    let unsubscribe = () => {};
    try {
      store.dispatch(quit());
      store.dispatch(snackbarClose());
      store.dispatch(resume(game));
      store.dispatch(loaded());
      store.dispatch(setSpeed("NORMAL"));
      unsubscribe = store.subscribe(() => {
        unsubscribe();
        tickState(detached);
      });
      store.dispatch(tick());
      jest.runOnlyPendingTimers();
      expect(
        detached.eventLog.some(
          (event) => event.message === "Construction complete: Wind, 100MW",
        ),
      ).toBe(true);
      expect(store.getState().ui.snackbar.message).not.toBe(
        "Construction complete: Wind, 100MW",
      );
    } finally {
      unsubscribe();
      store.dispatch(quit());
      jest.clearAllTimers();
      jest.useRealTimers();
    }
  });

  it("does not rewrite already-booked construction emissions when reforecasting", () => {
    let state = richGame();
    state = cloneDeep(
      gameReducer(
        state,
        buildFacility({
          facility: quoteFor(state, "Wind", 100000000),
          financed: false,
        }),
      ),
    );
    for (let i = 0; i < 5; i++) tickState(state);
    const booked = getTimeFromTimeline(
      state.date.minute,
      state.timeline,
    )!.constructionKgco2e;
    state = cloneDeep(
      gameReducer(
        state,
        buildFacility({
          facility: quoteFor(state, "Solar", 500000000),
          financed: false,
        }),
      ),
    );
    state = cloneDeep(gameReducer(state, setBuyingRule("NONE")));
    expect(
      getTimeFromTimeline(state.date.minute, state.timeline)!
        .constructionKgco2e,
    ).toBe(booked);
    const expected = state.facilities.reduce(
      (sum, f) => sum + (f.constructionKgco2eTotal || 0),
      0,
    );
    runMonths(state, 36);
    expect(recordedConstructionKgco2e(state)).toBeCloseTo(expected, 5);
  });

  it("forecasts the full remaining embodied total without booking it in the live game", () => {
    let state = richGame();
    state = cloneDeep(
      gameReducer(
        state,
        buildFacility({
          facility: quoteFor(state, "Wind", 100000000),
          financed: false,
        }),
      ),
    );
    for (let i = 0; i < 20; i++) tickState(state);
    const asset = state.facilities.find((f) => f.name === "Wind")!;
    const before = cloneDeep(asset);
    const now = getTimeFromTimeline(state.date.minute, state.timeline)!;
    const forecast = generateNewTimeline(
      state,
      now.cash,
      now.customers,
      TICKS_PER_YEAR * 2,
    );
    const remaining = forecast
      .filter((t) => t.minute > state.date.minute)
      .reduce((sum, t) => sum + (t.constructionKgco2e || 0), 0);
    expect(remaining).toBeCloseTo(
      asset.constructionKgco2eTotal! - asset.constructionKgco2eEmitted!,
      5,
    );
    expect(asset).toEqual(before);
  });

  it("keeps construction emissions out of the carbon fee", () => {
    let state = richGame();
    state.feePerKgCO2e = 0.05;
    const quote = quoteFor(state, "Solar", 500000000);
    state = cloneDeep(
      gameReducer(state, buildFacility({ facility: quote, financed: false })),
    );

    let sawConstruction = false;
    for (let i = 0; i < TICKS_PER_MONTH * 6; i++) {
      tickState(state);
      const now = getTimeFromTimeline(state.date.minute, state.timeline)!;
      if ((now.constructionKgco2e || 0) > 0) sawConstruction = true;
      // The fee is charged on what the grid burned, which is the local term alone -- not the
      // headline total, and not the imported term either. A solar farm going up adds to the
      // headline and must leave the bill untouched.
      expect(now.expensesCarbonFee).toBeCloseTo(
        state.feePerKgCO2e * (now.localKgco2e || 0),
        6,
      );
      expect(now.kgco2e).toBeCloseTo(
        (now.localKgco2e || 0) +
          (now.importedKgco2e || 0) +
          (now.constructionKgco2e || 0),
        6,
      );
    }
    expect(sawConstruction).toBe(true);
  });

  it("leaves emissions per MWh an intensity of what was delivered", () => {
    let state = richGame();
    runMonths(state, 2);
    const before = deriveExpandedSummary(state.monthlyHistory[0]);

    const quote = quoteFor(state, "Nuclear", 1000000000);
    state = cloneDeep(
      gameReducer(state, buildFacility({ facility: quote, financed: true })),
    );
    runMonths(state, 2);
    const during = deriveExpandedSummary(state.monthlyHistory[0]);

    // A reactor going up is a large embodied total against a month of unchanged generation.
    expect(during.constructionKgco2e || 0).toBeGreaterThan(0);
    // Emissions per MWh answers "how dirty was the electricity" -- construction emissions
    // belong to a schedule, not to the megawatt-hours one month happened to deliver, so they
    // must not appear in the numerator and spike every month somebody broke ground in.
    const operational =
      (during.localKgco2e || 0) + (during.importedKgco2e || 0);
    expect(during.kgco2ePerMWh).toBeCloseTo(
      operational / (during.supplyWh / 1000000),
      6,
    );
    // The reactor's embodied total is large against one month of unchanged generation, so
    // including it would have moved the intensity by far more than generation drifts.
    expect(during.kgco2e).toBeGreaterThan(operational);
    expect(during.kgco2ePerMWh).toBeLessThan(before.kgco2ePerMWh * 1.05);
  });

  it("keeps what a cancelled build already emitted", () => {
    let state = richGame();
    const quote = quoteFor(state, "Coal", 200000000);
    state = cloneDeep(
      gameReducer(state, buildFacility({ facility: quote, financed: false })),
    );
    runMonths(state, 3);
    const emitted = recordedConstructionKgco2e(state);
    expect(emitted).toBeGreaterThan(0);

    // Cancelling refunds money, never emissions: the steel was already made.
    const sold = state.facilities.find((f) => f.name === "Coal")!;
    expect(sold.yearsToBuildLeft).toBeGreaterThan(0);
    state.facilities = state.facilities.filter((f) => f.id !== sold.id);
    const completedMonths = state.monthlyHistory.length;
    runMonths(state, 3);

    // Nothing is refunded: what the run already booked stays booked.
    expect(recordedConstructionKgco2e(state)).toBeGreaterThanOrEqual(emitted);
    // And nothing further accrues. Every month that completed after the cancellation is clean;
    // the month the cancellation fell inside keeps the share it had already emitted.
    const since = state.monthlyHistory.slice(
      0,
      state.monthlyHistory.length - completedMonths - 1,
    );
    expect(since.length).toBeGreaterThan(0);
    since.forEach((month) => expect(month.constructionKgco2e || 0).toBe(0));
  });

  it("charges the starting fleet nothing, having been built before the run", () => {
    const state = richGame();
    expect(state.facilities.length).toBeGreaterThan(0);
    state.facilities.forEach((f) => {
      expect(f.yearsToBuildLeft).toBe(0);
      expect(f.constructionKgco2eTotal).toBe(0);
    });
    runMonths(state, 3);
    expect(recordedConstructionKgco2e(state)).toBe(0);
  });

  it("locks a quote's vintage rather than tracking later improvements", () => {
    const early = quoteFor(richGame(), "Solar", 100000000);
    const lateGame = richGame();
    lateGame.date.year += 20;
    const late = quoteFor(lateGame, "Solar", 100000000);
    expect(late.constructionKgco2ePerW).toBeLessThan(
      early.constructionKgco2ePerW!,
    );
  });

  it("decays declining technologies toward a floor rather than through it", () => {
    // A flat annual percentage is what this shape exists to avoid: compounded over a long run
    // it passes below what the required mass of silicon and steel can physically emit.
    const floor = 0.12;
    const far = constructionKgco2eCurve(2200, 0.6, 2025, 0.055, floor);
    expect(far).toBeGreaterThan(floor);
    expect(far).toBeCloseTo(floor, 3);
    expect(constructionKgco2eCurve(2020, 0.6, 2025, 0.055, floor)).toBe(0.6);
    expect(constructionKgco2eCurve(2100, 0.32, 2025, 0, 0)).toBe(0.32);
  });

  it("prices an existing corridor below a new one per watt", () => {
    const existing = TRANSMISSION_CORRIDORS.find(
      (c) => c.id === "california-north",
    )!;
    const fresh = TRANSMISSION_CORRIDORS.find(
      (c) => c.id === "california-south",
    )!;
    const perW = (c: typeof existing) =>
      corridorConstructionKgco2e(c) / c.capacityW;
    expect(existing.routeType).toBe("EXISTING");
    expect(fresh.routeType).toBe("NEW");
    expect(perW(existing)).toBeLessThan(perW(fresh));

    // Absolute magnitude, not just the ordering. A line is metal-heavy per kilometre but
    // metal-light per watt, because one circuit moves gigawatts. New construction stays
    // well under onshore wind's 0.42; inherited interfaces require no construction work.
    const inherited = TRANSMISSION_CORRIDORS.filter((c) =>
      inheritedUtilityForCorridor(ACROSS_THE_VALLEY_MARKET, c.id),
    );
    expect(inherited).toHaveLength(3);
    inherited.forEach((c) => {
      expect(c.buildCost).toBe(0);
      expect(corridorConstructionKgco2e(c)).toBe(0);
    });
    TRANSMISSION_CORRIDORS.filter(
      (c) => !inheritedUtilityForCorridor(ACROSS_THE_VALLEY_MARKET, c.id),
    ).forEach((c) => {
      expect(corridorConstructionKgco2e(c) / c.capacityW).toBeGreaterThan(0.02);
      expect(corridorConstructionKgco2e(c) / c.capacityW).toBeLessThan(0.3);
    });
    // Damped, not linear: cost carries route length, but the land, permits and lawyers that
    // make an expensive corridor expensive emit almost nothing.
    const costRatio =
      fresh.buildCost /
      fresh.capacityW /
      (existing.buildCost / existing.capacityW);
    expect(perW(fresh) / perW(existing)).toBeLessThan(costRatio / 0.7);
  });

  it("refuses a quote claiming absurd embodied emissions", () => {
    const game = richGame();
    const facility = quoteFor(game, "Wind", 100000000);
    expect(validBuildFacility({ facility, financed: false })).toBe(true);
    // Imported quotes are untrusted, and this number lands straight in the run's score.
    expect(
      validBuildFacility({
        facility: { ...facility, constructionKgco2ePerW: 1e9 },
        financed: false,
      }),
    ).toBe(false);
    expect(
      validBuildFacility({
        facility: { ...facility, constructionKgco2ePerW: -1 },
        financed: false,
      }),
    ).toBe(false);
  });
});

describe("facility commissioning pauses", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    store.dispatch(quit());
    store.dispatch(changeSettings({ autoPauseOnFacilityCompletion: true }));
    jest.clearAllTimers();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it("clears the paused completion notice only after its last facility is sold", () => {
    const game = richGame();
    const facilityIds = game.facilities
      .filter((facility) => !facility.saleRestricted)
      .slice(0, 2)
      .map(({ id }) => id);
    expect(facilityIds).toHaveLength(2);
    store.dispatch(resume(game));
    store.dispatch(loaded());
    store.dispatch(setSpeed("PAUSED"));
    const completion = {
      facilityIds,
      minute: game.date.minute,
      resumeSpeed: "NORMAL",
    } as const;
    store.dispatch(showFacilityCompletionPause(completion));

    store.dispatch(sellFacility(facilityIds[0]));
    expect(
      store.getState().game.facilities.some(({ id }) => id === facilityIds[0]),
    ).toBe(false);
    expect(store.getState().ui.facilityCompletionPause).toEqual(completion);
    store.dispatch(sellFacility(facilityIds[1]));
    expect(
      store.getState().game.facilities.some(({ id }) => id === facilityIds[1]),
    ).toBe(false);
    expect(store.getState().ui.facilityCompletionPause).toBeUndefined();
    expect(store.getState().game.speed).toBe("PAUSED");
  });

  it.each([
    { sale: false, offMap: false },
    { sale: true, offMap: false },
    { sale: false, offMap: true },
  ])(
    "activates a queued commissioning action with sale $sale and offMap $offMap",
    ({ sale, offMap }) => {
      const game = richGame(offMap ? 114 : 100);
      const built = buildFacilityWithDuration(
        game,
        quoteFor(game, "Wind", 20e6),
        1 / TICKS_PER_YEAR,
      );
      const plant = built.facilities.find(
        ({ yearsToBuildLeft }) => yearsToBuildLeft > 0,
      )!;
      const id = plant.id;
      if (offMap)
        Object.assign(plant, {
          name: "Hydro",
          fuel: "Hydro",
          hydroSiteId: "kafue-gorge-zmb",
          tileId: undefined,
        });
      let now = 0;
      jest.spyOn(performance, "now").mockImplementation(() => now);
      store.dispatch(changeSettings({ autoPauseOnFacilityCompletion: false }));
      store.dispatch(resume(built));
      store.dispatch(loaded());
      store.dispatch(setSpeed("NORMAL"));
      store.dispatch(
        snackbarOpen({ open: true, message: "Earlier event", timeout: null }),
      );
      now += TICK_MS.NORMAL;
      store.dispatch(tick());
      jest.runOnlyPendingTimers();
      expect(
        store
          .getState()
          .ui.snackbarQueue?.some(
            (notice) => notice.group === `commissioning:${id}`,
          ),
      ).toBe(true);
      if (sale) store.dispatch(sellFacility(id));
      store.dispatch(snackbarClose(store.getState().ui.snackbar.id));
      const notice = store.getState().ui.snackbar;
      expect(notice.group).toBe(`commissioning:${id}`);
      store.dispatch(navigate("EVENTS"));
      const before = store.getState();
      mapDispatchToProps(store.dispatch).closeSnackbar(
        notice.id,
        {} as React.MouseEvent<HTMLElement>,
      );
      const after = store.getState();
      expect(after.ui.snackbar.id).not.toBe(notice.id);
      if (offMap) {
        expect(notice.actionLabel).toBe("Show in Fleet");
        expect(after.card.name).toBe("FLEET");
        expect(after.ui.selectedFacilityId).toBe(id);
        expect(after.ui.mapFocus).toBeUndefined();
        store.dispatch(navigate("EVENTS"));
        store.dispatch(openEvidence({ card: "FACILITIES", facilityId: id }));
        expect(store.getState().card.name).toBe("FLEET");
        expect(store.getState().ui.selectedFacilityId).toBe(id);
        return;
      }
      expect(after.card.name).toBe(sale ? "EVENTS" : "FACILITIES");
      expect(after.ui.mapFocus).toEqual(
        sale ? before.ui.mapFocus : { flashFacilityId: id },
      );
    },
  );

  it("does not deliver queued solo construction news after the same grid moves to co-op", () => {
    const game = richGame();
    const built = buildFacilityWithDuration(
      game,
      quoteFor(game, "Wind", 20e6),
      1 / TICKS_PER_YEAR,
    );
    let now = 0;
    jest.spyOn(performance, "now").mockImplementation(() => now);
    store.dispatch(changeSettings({ autoPauseOnFacilityCompletion: false }));
    store.dispatch(resume(built));
    store.dispatch(loaded());
    store.dispatch(setSpeed("NORMAL"));
    now += TICK_MS.NORMAL;
    store.dispatch(tick());
    const settled = store.getState().game;
    expect(settled.eventLog[0].kind).toBe("CONSTRUCTION");
    store.dispatch(
      multiplayerSnapshot({ ...settled, multiplayer: { seat: "host" } }),
    );
    jest.runOnlyPendingTimers();
    expect(store.getState().ui.snackbar.message).not.toContain(
      "Construction complete",
    );
  });

  it("does not show a closing verdict over the run opened from a commissioning notice", () => {
    const game = createGame({
      scenarioId: CUSTOM_SCENARIO_ID,
      scenario: {
        ...SCENARIOS[0],
        id: CUSTOM_SCENARIO_ID,
        tutorialSteps: undefined,
        durationMonths: 1,
      },
    });
    for (let step = 1; step < TICKS_PER_MONTH; step++) tickState(game);
    const built = buildFacilityWithDuration(
      game,
      quoteFor(game, "Wind", 20e6),
      1 / TICKS_PER_YEAR,
    );
    const replacement = richGame();
    let now = 0;
    jest.spyOn(performance, "now").mockImplementation(() => now);
    store.dispatch(quit());
    store.dispatch(resume(built));
    store.dispatch(loaded());
    store.dispatch(setSpeed("NORMAL"));
    const stop = store.subscribe(() => {
      if (!store.getState().ui.facilityCompletionPause) return;
      stop();
      store.dispatch(resume(replacement));
      store.dispatch(loaded());
    });
    try {
      now += TICK_MS.NORMAL;
      store.dispatch(tick());
      expect(store.getState().game.scenarioId).toBe(replacement.scenarioId);
      expect(store.getState().ui.victory).toBeNull();
    } finally {
      stop();
    }
  });

  it("retains undismissed project groups across live ticks without pausing", () => {
    const game = richGame(111);
    const ids = game.facilities.slice(0, 4).map((facility, index) => {
      facility.yearsToBuildLeft = (index < 2 ? 0.5 : 1.5) / TICKS_PER_YEAR;
      return facility.id;
    });
    expect(ids).toHaveLength(4);
    let now = 0;
    jest.spyOn(performance, "now").mockImplementation(() => now);
    store.dispatch(changeSettings({ autoPauseOnFacilityCompletion: false }));
    store.dispatch(resume(game));
    store.dispatch(loaded());
    store.dispatch(setSpeed("NORMAL"));

    now += TICK_MS.NORMAL;
    store.dispatch(tick());
    jest.runOnlyPendingTimers();
    expect(store.getState().ui.facilityCompletionPause?.facilityIds).toEqual(
      ids.slice(0, 2),
    );

    now += TICK_MS.NORMAL;
    store.dispatch(tick());
    jest.runOnlyPendingTimers();
    const { game: current, ui } = store.getState();
    expect(current.speed).toBe("NORMAL");
    expect(ui.facilityCompletionPause).toMatchObject({
      facilityIds: ids,
      holdsClock: false,
    });
    expect(
      [ui.snackbar, ...(ui.snackbarQueue ?? [])].filter(({ group }) =>
        group?.startsWith("commissioning:"),
      ),
    ).toHaveLength(0);
    store.dispatch(dismissFacilityCompletionPause());
    expect(store.getState().ui.facilityCompletionPause).toBeUndefined();
    expect(store.getState().game.speed).toBe("NORMAL");
  });

  it.each([
    { autoPauseOnFacilityCompletion: true, fromBuild: false },
    { autoPauseOnFacilityCompletion: false, fromBuild: false },
    { autoPauseOnFacilityCompletion: true, fromBuild: true },
  ])(
    "applies commissioning pause $autoPauseOnFacilityCompletion (from Build $fromBuild)",
    ({ autoPauseOnFacilityCompletion, fromBuild }) => {
      let wallClockMs = 0;
      jest.spyOn(performance, "now").mockImplementation(() => wallClockMs);
      let game = richGame();
      const ids = ["Wind", "Solar", "Oil"].map((name, index) => {
        const facility = quoteFor(game, name, 20e6);
        game = buildFacilityWithDuration(
          game,
          facility,
          (index < 2 ? 1 : 5) / TICKS_PER_YEAR,
        );
        return game.facilities.find(
          ({ name: built, yearsToBuildLeft }) =>
            built === name && yearsToBuildLeft > 0,
        )!.id;
      });

      store.dispatch(quit());
      store.dispatch(tick());
      store.dispatch(changeSettings({ autoPauseOnFacilityCompletion }));
      store.dispatch(resume(game));
      store.dispatch(loaded());
      const openingMinute = store.getState().game.date.minute;
      expect(store.getState().ui.facilityCompletionPause).toBeUndefined();
      store.dispatch(tick());
      expect(store.getState().game.date.minute).toBe(openingMinute);
      const openingCard = store.getState().card.name;
      if (fromBuild) {
        store.dispatch(setSpeed("FAST"));
        store.dispatch(navigate("BUILD_GENERATORS"));
      }
      expect(store.getState().card.name).toBe(
        fromBuild ? "BUILD_GENERATORS" : openingCard,
      );
      expect(store.getState().game.speed).toBe("PAUSED");
      store.dispatch(setSpeed("ULTRA"));

      // One display frame owes twelve steps, but commissioning must stop at the first step.
      wallClockMs = 12 * TICK_MS.ULTRA;
      store.dispatch(tick());
      const after = store.getState();
      expect(after.game.date.minute).toBe(
        openingMinute + (autoPauseOnFacilityCompletion ? 1 : 12) * TICK_MINUTES,
      );
      expect(after.game.speed).toBe(
        autoPauseOnFacilityCompletion ? "PAUSED" : "ULTRA",
      );
      expect(
        after.game.eventLog.filter(({ kind }) => kind === "CONSTRUCTION"),
      ).toHaveLength(autoPauseOnFacilityCompletion ? 2 : 3);
      const notice = after.ui.facilityCompletionPause;
      expect(
        notice && { ...notice, facilityIds: [...notice.facilityIds].sort() },
      ).toEqual(
        autoPauseOnFacilityCompletion
          ? {
              facilityIds: ids.slice(0, 2).sort(),
              minute: openingMinute + TICK_MINUTES,
              resumeSpeed: "ULTRA",
            }
          : {
              facilityIds: ids.slice(0, 2).sort(),
              minute: openingMinute + TICK_MINUTES,
              resumeSpeed: "ULTRA",
              holdsClock: false,
            },
      );
      expect(
        after.game.facilities.find(({ id }) => id === ids[2])
          ?.yearsToBuildLeft === 0,
      ).toBe(!autoPauseOnFacilityCompletion);
      jest.runOnlyPendingTimers();
      const { snackbar, snackbarQueue } = store.getState().ui;
      expect(
        [snackbar, ...(snackbarQueue ?? [])]
          .map(({ group }) => group)
          .filter((group) => group?.startsWith("commissioning:")),
      ).toEqual(
        autoPauseOnFacilityCompletion ? [] : [`commissioning:${ids[2]}`],
      );
      if (fromBuild) store.dispatch(navigate("FACILITIES"));
      expect(store.getState().game.speed).toBe(after.game.speed);
      expect(store.getState().ui.facilityCompletionPause).toEqual(notice);
    },
  );
});
