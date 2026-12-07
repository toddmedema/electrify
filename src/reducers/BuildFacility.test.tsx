import { getHydroAvailability } from "../data/HydroSites";
import { parseSave, serializeSave } from "../SaveGame";
import cloneDeep from "lodash.clonedeep";
import gameReducer, {
  buildFacility,
  generateNewTimeline,
  tickState,
} from "./Game";
import { GENERATORS, STORAGE } from "../data/Facilities";
import { validBuildFacility } from "../helpers/BuildValidation";
import { facilityCashBack } from "../helpers/Financials";
import { getTimeFromTimeline } from "../helpers/DateTime";
import { GameType, GeneratorShoppingType } from "../Types";
import { createGame } from "../testing/Simulator";
import { LOCATIONS, TICKS_PER_MONTH } from "../Constants";

function aGeneratorToBuild(state: GameType): GeneratorShoppingType {
  const generator = GENERATORS(state, 500000000, [20], [500]).find(
    (g: GeneratorShoppingType) => g.available && g.fuel === "Natural Gas",
  );
  if (!generator) {
    throw new Error("No natural gas generator available to build");
  }
  return generator;
}

// The part of the timeline that is still a forecast rather than recorded history
function futureTicks(state: GameType) {
  return state.timeline.filter((t) => t.minute > state.date.minute);
}

describe("buildFacility", () => {
  it("accepts all authored generator and storage shopping models", () => {
    const state = createGame({ scenarioId: 103 });
    state.date.year = 2035;
    state.location = { ...LOCATIONS.SF, offshore: true };
    const quotes = [
      ...GENERATORS(state, 10000000, [20], [500]),
      ...STORAGE(state, 50000000),
    ];
    expect(quotes.length).toBeGreaterThan(10);
    for (const facility of quotes) {
      expect({
        name: facility.name,
        valid: validBuildFacility({ facility, financed: true }),
      }).toEqual({ name: facility.name, valid: true });
    }
  });

  it("reserves the ID in a completed project's history link after that facility is sold", () => {
    const game = createGame({ scenarioId: 103 });
    const soldId = Math.max(...game.facilities.map(({ id }) => id)) + 1;
    game.eventLog = [
      {
        id: 1,
        kind: "CONSTRUCTION",
        label: "Jan 2020",
        message: "Old generator online",
        actionTarget: { card: "FACILITIES", facilityId: soldId },
      },
    ];
    const restored = parseSave(
      JSON.parse(JSON.stringify(serializeSave(game))),
    )!.game;
    const result = gameReducer(
      { ...restored, timeline: game.timeline },
      buildFacility({ facility: aGeneratorToBuild(restored), financed: true }),
    );
    expect(result.facilities).toHaveLength(restored.facilities.length + 1);
    expect(result.facilities.map(({ id }) => id)).toContain(soldId + 1);
    expect(
      result.eventLog.some(
        ({ actionTarget }) =>
          actionTarget?.card === "FACILITIES" &&
          actionTarget.facilityId === soldId,
      ),
    ).toBe(true);
  });

  it("orders gas steam for baseload in 1980 and preserves the project when saved", () => {
    const game = createGame({ scenarioId: 102 });
    const quote = GENERATORS(game, 100e6, [], []).find(
      ({ name }) => name === "Natural Gas Steam",
    )!;
    const order = buildFacility({ facility: quote, financed: true });
    const withProject = gameReducer(game, order);
    expect(withProject.facilities[0]).toMatchObject({
      name: "Natural Gas Steam",
      gasCycle: "steam",
      btuPerWh: 10.5,
      spinMinutes: 240,
      yearsToBuildLeft: quote.yearsToBuild,
    });
    const saved = parseSave(
      JSON.parse(JSON.stringify(serializeSave(withProject))),
    );
    expect(saved?.game.facilities[0]).toEqual(withProject.facilities[0]);

    const later = { ...game, date: { ...game.date, year: 1991 } };
    expect(gameReducer(later, order).facilities).toEqual(later.facilities);

    const oversized = buildFacility({
      facility: { ...quote, peakW: 1.1e9, maxPeakW: 1.1e9 },
      financed: true,
    });
    expect(gameReducer(game, oversized).facilities).toEqual(game.facilities);
  });

  it("uses an inherited peaker's vintage along with the current catalog", () => {
    const game = createGame({ scenarioId: 122 });
    const inherited = game.facilities.find(
      ({ gasCycle }) => gasCycle === "simple",
    )!;
    const quote = GENERATORS(game, inherited.peakW, [], []).find(
      ({ gasCycle }) => gasCycle === "simple",
    )!;
    // The 1982 starting fleet includes a peaker commissioned in 1977.
    expect(inherited.btuPerWh).toBeCloseTo(13.72, 5);
    expect(quote.btuPerWh).toBeCloseTo(12.84, 5);
  });

  it("dispatches a new combined cycle first and a new peaker after the other generators", () => {
    // Carbon Fee opens with a combined cycle (id 1) above a coal plant (id 2)
    let state = createGame({ scenarioId: 100 });
    const quote = (name: string) =>
      GENERATORS(state, 300000000, [20], [500]).find((g) => g.name === name)!;
    state = gameReducer(
      state,
      buildFacility({ facility: quote("Natural Gas Peaker"), financed: true }),
    );
    state = gameReducer(
      state,
      buildFacility({ facility: quote("Natural Gas CC"), financed: true }),
    );
    state = gameReducer(
      state,
      buildFacility({ facility: quote("Natural Gas Peaker"), financed: true }),
    );
    state = gameReducer(
      state,
      buildFacility({ facility: STORAGE(state, 200000000)[0], financed: true }),
    );
    expect(state.facilities.map(({ id, name }) => `${id} ${name}`)).toEqual([
      "4 Natural Gas CC",
      "1 Natural Gas CC",
      "2 Coal",
      "5 Natural Gas Peaker",
      "3 Natural Gas Peaker",
      "6 Battery",
    ]);
    expect(
      state.facilities
        .filter((facility) => facility.id > 2)
        .every((facility) => facility.lifetimeStarts === 0),
    ).toBe(true);
  });

  it("amortizes a build loan during construction, as quoted", () => {
    const before = createGame({ scenarioId: 103 });
    const generator = aGeneratorToBuild(before);
    const state = cloneDeep(
      gameReducer(
        before,
        buildFacility({ facility: generator, financed: true }),
      ),
    );
    const built = state.facilities.find((f) => f.yearsToBuildLeft > 0)!;
    const borrowed = built.loanAmountLeft;
    for (let i = 0; i < TICKS_PER_MONTH; i++) {
      tickState(state);
    }
    expect(built.yearsToBuildLeft).toBeGreaterThan(0);
    // About one month's full payment minus its interest comes off the principal (the month
    // boundary's pre-roll frames make it slightly more than exactly one)
    const interest = borrowed * (built.interestRate / 12);
    const repaid = borrowed - built.loanAmountLeft;
    expect(repaid / (built.loanMonthlyPayment - interest)).toBeGreaterThan(0.9);
    expect(repaid / (built.loanMonthlyPayment - interest)).toBeLessThan(1.1);
  });

  it.each([false, true])(
    "preserves project equity during construction (financed: %s)",
    (financed) => {
      const before = createGame({ scenarioId: 103 });
      const generator = aGeneratorToBuild(before);
      const initial = getTimeFromTimeline(before.date.minute, before.timeline)!;
      const after = cloneDeep(
        gameReducer(before, buildFacility({ facility: generator, financed })),
      );
      const purchased = getTimeFromTimeline(after.date.minute, after.timeline)!;
      expect(purchased.netWorth).toBeCloseTo(initial.netWorth, 4);
      const built = after.facilities.find((f) => f.name === generator.name)!;
      // A persisted project may already have repaid principal; equity follows its actual debt.
      if (financed) {
        built.loanAmountLeft -= 100000;
        purchased.cash -= 100000;
      }
      for (let i = 0; i < 4; i++) tickState(after);
      const now = getTimeFromTimeline(after.date.minute, after.timeline)!;
      expect(built.yearsToBuildLeft).toBeGreaterThan(0);
      expect(now.netWorth).toBeCloseTo(
        now.cash +
          after.facilities.reduce(
            (value, facility) => value + facilityCashBack(facility, now.minute),
            0,
          ),
        4,
      );
    },
  );

  it("ignores malformed build payloads before charging cash or recording an action", () => {
    const before = createGame({ scenarioId: 103 });
    const after = gameReducer(
      before,
      buildFacility({ facility: {} as GeneratorShoppingType, financed: false }),
    );
    expect(after).toEqual(before);
    expect(
      gameReducer(
        before,
        buildFacility({
          facility: { name: "Solar", fuel: "Sun", peakW: Number.MAX_VALUE },
          financed: false,
        }),
      ),
    ).toBe(before);
  });
  it("rejects negative construction time before settling a catalog build", () => {
    const game = createGame({ scenarioId: 103 });
    const build = (peakW: number) =>
      gameReducer(
        game,
        buildFacility({
          facility: { name: "Wind", fuel: "Wind", peakW },
          financed: false,
        }),
      );
    expect(build(1)).toBe(game);
    expect(build(1e3).facilities).toHaveLength(game.facilities.length + 1);
  });

  it("prices a tile-less order from the current catalog even when given a forged shopping price", () => {
    const game = createGame({ scenarioId: 103 });
    const quote = GENERATORS(game, 20e6, [], []).find(
      (g) => g.name === "Solar",
    )!;
    const before = getTimeFromTimeline(game.date.minute, game.timeline)!;
    before.cash = 1e12;
    const bought = gameReducer(
      game,
      buildFacility({
        facility: { ...quote, buildCost: 1 },
        financed: false,
      }),
    );
    expect(bought.facilities[0].buildCost).toBe(quote.buildCost);
    expect(getTimeFromTimeline(bought.date.minute, bought.timeline)!.cash).toBe(
      before.cash - quote.buildCost,
    );
  });

  it("adds the facility and charges the down payment", () => {
    const before = createGame({ scenarioId: 103 });
    const generator = aGeneratorToBuild(before);
    const cashBefore = getTimeFromTimeline(
      before.date.minute,
      before.timeline,
    )!.cash;

    const after = gameReducer(
      before,
      buildFacility({ facility: generator, financed: true }),
    );

    expect(after.facilities.length).toBe(before.facilities.length + 1);
    const built = after.facilities.find((f) => f.name === generator.name);
    expect(built).toBeDefined();
    expect(built!.yearsToBuildLeft).toBeGreaterThan(0);
    expect(built!.loanAmountLeft).toBeGreaterThan(0);
    expect(
      getTimeFromTimeline(after.date.minute, after.timeline)!.cash,
    ).toBeLessThan(cashBefore);
  });

  /**
   * Regression test. This reducer used to spread the reforecast into a new object and assign it to
   * its own parameter, which immer discards, so the forecast silently kept describing the old
   * fleet until the next month rollover regenerated the timeline.
   */
  it("reforecasts the timeline so the projection includes the new facility", () => {
    const before = createGame({ scenarioId: 103 });
    // Nothing is financed at the start of a scenario, so any interest in the forecast is new
    expect(futureTicks(before).every((t) => t.expensesInterest === 0)).toBe(
      true,
    );

    const after = gameReducer(
      before,
      buildFacility({ facility: aGeneratorToBuild(before), financed: true }),
    );

    expect(futureTicks(after).length).toBeGreaterThan(0);
    expect(futureTicks(after).every((t) => t.expensesInterest > 0)).toBe(true);
  });

  it("rejects a stale purchase after the last viable site has been claimed", () => {
    let state = createGame({ scenarioId: 103 });
    const hydro = GENERATORS(state, 50000000, [20], [500]).find(
      (g: GeneratorShoppingType) => g.name === "Hydro",
    );
    const fits = getHydroAvailability(state, 50000000).eligible.length;
    expect(fits).toBeGreaterThan(0);
    getTimeFromTimeline(state.date.minute, state.timeline)!.cash = 1e12;

    for (let attempt = 0; attempt < fits + 1; attempt++) {
      state = gameReducer(
        state,
        buildFacility({ facility: hydro!, financed: true }),
      );
    }

    expect(
      state.facilities.filter((facility) => facility.name === "Hydro"),
    ).toHaveLength(fits);
    state.facilities.forEach((facility) => {
      expect(facility).not.toHaveProperty("viableLocationsRemaining");
    });
  });

  it("rejects a stale purchase when current cash no longer covers it", () => {
    const before = createGame({ scenarioId: 103 });
    const generator = aGeneratorToBuild(before);
    getTimeFromTimeline(before.date.minute, before.timeline)!.cash = 0;

    const after = gameReducer(
      before,
      buildFacility({ facility: generator, financed: true }),
    );

    expect(after.facilities).toHaveLength(before.facilities.length);
  });

  it("keeps a long cash forecast finite when hydro finishes construction", () => {
    const before = createGame({ scenarioId: 103 });
    const hydro = GENERATORS(before, 50000000, [20], [500]).find(
      (g: GeneratorShoppingType) => g.name === "Hydro",
    );
    expect(hydro).toBeDefined();

    const after = gameReducer(
      before,
      buildFacility({ facility: hydro!, financed: true }),
    );
    const now = getTimeFromTimeline(after.date.minute, after.timeline)!;
    const forecast = generateNewTimeline(
      after,
      now.cash,
      now.customers,
      TICKS_PER_MONTH * 24,
    );

    // Hydro finishes inside this horizon. It has an emissions entry but no purchased-fuel price;
    // that combination used to turn its first fuel expense, and then the Cash chart, into NaN.
    expect(
      after.facilities.find((f) => f.name === "Hydro")!.yearsToBuildLeft,
    ).toBeGreaterThan(0);
    expect(forecast.every((tick) => Number.isFinite(tick.cash))).toBe(true);
    expect(forecast.every((tick) => Number.isFinite(tick.expensesFuel))).toBe(
      true,
    );
  });
});
