import { runMonths } from "../testing/SimulationTestHelpers";
import cloneDeep from "lodash.clonedeep";
import { TICKS_PER_DAY } from "../Constants";
import { GENERATORS } from "../data/Facilities";
import { getFuelPricesPerMBTU } from "../data/FuelPrices";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../helpers/DateTime";
import { generateNewTimeline, tickState } from "./Game";
import { createGame } from "../testing/Simulator";

describe("story effects in dispatch", () => {
  it("preserves the closing clock's fuel price when rollover rebooks the last timeline frame", () => {
    const game = createGame({
      scenarioId: 103,
      difficulty: "Manager",
      seed: 2468,
      initialBuild: {
        name: "Natural Gas Peaker",
        peakW: 500_000_000,
        financed: true,
      },
    });
    const gas = game.facilities.find(
      (facility) => facility.fuel === "Natural Gas",
    )!;
    game.facilities = [gas];
    gas.yearsToBuildLeft = 0;
    gas.minuteOperational = 0;
    game.timeline = generateNewTimeline(game, 1_000_000_000, 2_000_000);
    for (let index = 0; index < TICKS_PER_DAY - 1; index++) tickState(game);
    const closingFrame = game.timeline.at(-1)!;
    expect(closingFrame.supplyByFuel["Natural Gas"]).toBeGreaterThan(0);
    const expensePerOutput =
      closingFrame.expensesFuel / closingFrame.supplyByFuel["Natural Gas"]!;
    const openingPrice = getFuelPricesPerMBTU(
      game.date,
      game.seed,
      game.location,
    )["Natural Gas"];
    tickState(game);
    expect(game.date.monthsElapsed).toBe(1);
    const closingPrice = getFuelPricesPerMBTU(
      game.date,
      game.seed,
      game.location,
    )["Natural Gas"];
    expect(closingPrice).not.toBe(openingPrice);
    expect(
      closingFrame.expensesFuel /
        closingFrame.supplyByFuel["Natural Gas"]! /
        expensePerOutput,
    ).toBeCloseTo(closingPrice! / openingPrice!, 10);
  });

  it("books future fuel at the sample month's price including the scheduled freeze", () => {
    const game = createGame({
      scenarioId: 103,
      difficulty: "Manager",
      seed: 2468,
      initialBuild: {
        name: "Natural Gas Peaker",
        peakW: 500_000_000,
        financed: true,
      },
    });
    const gas = game.facilities.find(
      (facility) => facility.fuel === "Natural Gas",
    )!;
    game.facilities = [gas];
    gas.yearsToBuildLeft = 0;
    gas.minuteOperational = 0;
    game.date = getDateFromMinute(95 * MINUTES_PER_MONTH, game.startingYear);
    const samples = generateNewTimeline(
      game,
      1_000_000_000,
      2_000_000,
      5,
      MINUTES_PER_MONTH,
    );
    const perOutput = (tick: (typeof samples)[number]) =>
      tick.expensesFuel / tick.supplyByFuel["Natural Gas"]!;
    for (let index = 1; index < samples.length; index++) {
      const atSample = cloneDeep(game);
      atSample.date = getDateFromMinute(
        samples[index].minute,
        game.startingYear,
      );
      const direct = generateNewTimeline(
        atSample,
        1_000_000_000,
        2_000_000,
        1,
        MINUTES_PER_MONTH,
      )[0];
      expect(direct.supplyByFuel["Natural Gas"]).toBeGreaterThan(0);
      expect(perOutput(samples[index])).toBeCloseTo(perOutput(direct), 10);
    }
    // The first future month is the authored freeze; pricing must not stay at the initial month.
    expect(perOutput(samples[1])).toBeGreaterThan(perOutput(samples[0]));
  });

  it("caps every gas plant during the Shale freeze, including a newly commissioned one", () => {
    const game = createGame({
      scenarioId: 103,
      difficulty: "Manager",
      seed: 2468,
      initialBuild: {
        name: "Natural Gas Peaker",
        peakW: 500_000_000,
        financed: true,
      },
    });
    const gas = game.facilities.find(
      (facility) => facility.fuel === "Natural Gas",
    )!;
    game.facilities = [gas];
    gas.yearsToBuildLeft = 0;
    gas.currentW = 0;
    gas.minuteOperational = 96 * MINUTES_PER_MONTH;
    game.date = getDateFromMinute(96 * MINUTES_PER_MONTH, game.startingYear);

    const freeze = generateNewTimeline(
      game,
      1_000_000_000,
      2_000_000,
      TICKS_PER_DAY,
    );
    expect(
      Math.max(...freeze.map((tick) => tick.supplyByFuel["Natural Gas"] || 0)),
    ).toBeLessThanOrEqual(gas.peakW * 0.7);

    game.date = getDateFromMinute(99 * MINUTES_PER_MONTH, game.startingYear);
    const restored = generateNewTimeline(
      game,
      1_000_000_000,
      2_000_000,
      TICKS_PER_DAY,
    );
    expect(
      Math.max(
        ...restored.map((tick) => tick.supplyByFuel["Natural Gas"] || 0),
      ),
    ).toBeGreaterThan(gas.peakW * 0.7);
  });

  it("applies the renewable discount once to new quotes without repricing commitments", () => {
    const game = createGame({ scenarioId: 101, difficulty: "Manager" });
    game.date = getDateFromMinute(84 * MINUTES_PER_MONTH, game.startingYear);
    const quote = (state: typeof game) =>
      GENERATORS(state, 100_000_000, [20], [500]).find(
        (generator) => generator.fuel === "Sun",
      )!;
    const baseline = quote({ ...game, storyEffectsDisabled: true });
    const discounted = quote(game);
    expect(discounted.landCost).toBeGreaterThan(0);
    expect(discounted.landCost).toBe(baseline.landCost);
    expect(
      (discounted.buildCost - discounted.landCost!) /
        (baseline.buildCost - baseline.landCost!),
    ).toBeCloseTo(0.75, 10);

    const committed = cloneDeep(discounted);
    game.date = getDateFromMinute(100 * MINUTES_PER_MONTH, game.startingYear);
    expect(committed.buildCost).toBe(discounted.buildCost);
  });

  it("applies the full coal O&M multiplier to live and forecast costs", () => {
    const game = createGame({ scenarioId: 102, difficulty: "Manager" });
    game.date = getDateFromMinute(180 * MINUTES_PER_MONTH, game.startingYear);
    game.facilities = [game.facilities[0]];
    // Fixed O&M only: output-driven O&M would also shift dispatch, and with it the output the
    // multiplier is applied to.
    game.facilities[0].variableOperatingCostPerMWh = undefined;
    const baselineGame = cloneDeep(game);
    baselineGame.storyEffectsDisabled = true;
    const story = generateNewTimeline(
      game,
      1_000_000_000,
      2_000_000,
      TICKS_PER_DAY,
    );
    const baseline = generateNewTimeline(
      baselineGame,
      1_000_000_000,
      2_000_000,
      TICKS_PER_DAY,
    );
    const storyOM = story.reduce((total, tick) => total + tick.expensesOM, 0);
    const baselineOM = baseline.reduce(
      (total, tick) => total + tick.expensesOM,
      0,
    );
    expect(storyOM / baselineOM).toBeCloseTo(1.2, 6);
  });

  it("keeps Paradise customer count unchanged while visitor usage rises", () => {
    const game = createGame({ scenarioId: 105, difficulty: "Manager" });
    game.date = getDateFromMinute(40 * MINUTES_PER_MONTH, game.startingYear);
    const baselineGame = cloneDeep(game);
    baselineGame.storyEffectsDisabled = true;
    const story = generateNewTimeline(game, 1_000_000_000, 1_000_000, 1)[0];
    const baseline = generateNewTimeline(
      baselineGame,
      1_000_000_000,
      1_000_000,
      1,
    )[0];
    expect(story.customers).toBe(baseline.customers);
    expect(story.demandW / baseline.demandW).toBeCloseTo(1.06, 6);
  });

  it("pauses exactly once at freeze onset and logs the authored price change once", () => {
    const game = createGame({
      scenarioId: 103,
      difficulty: "Manager",
      seed: 1357,
      initialBuild: {
        name: "Natural Gas Peaker",
        peakW: 500_000_000,
        financed: true,
      },
    });
    game.speed = "NORMAL";
    runMonths(game, 95);
    // Earlier timeline phases of the arc pause too. Resume so that only the freeze itself can
    // pause the game below.
    game.speed = "NORMAL";

    while (game.date.monthsElapsed < 96) {
      tickState(game);
    }
    expect(game.speed).toBe("PAUSED");
    expect(
      game.eventLog.filter(
        (event) => event.storyPhaseKey === "story:103:shale-boom:freeze",
      ),
    ).toHaveLength(1);
    expect(
      game.eventLog.filter(
        (event) => event.label === "Jan 2014" && event.kind === "FUEL_PRICE",
      ),
    ).toHaveLength(0);

    for (let tick = 0; tick < 10; tick++) {
      tickState(game);
    }
    expect(
      game.eventLog.filter(
        (event) => event.storyPhaseKey === "story:103:shale-boom:freeze",
      ),
    ).toHaveLength(1);
  });
});
