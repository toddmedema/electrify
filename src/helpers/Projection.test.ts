import { createNextState } from "@reduxjs/toolkit";
import cloneDeep from "lodash.clonedeep";
import { createGame } from "../testing/Simulator";
import reducer, {
  buildTransmissionLine,
  generateNewTimeline,
} from "../reducers/Game";
import * as GameModule from "../reducers/Game";
import {
  chooseScenarioResponse,
  acquireUtility,
} from "../reducers/GameActions";
import { acquisitionQuote } from "./Expansion";
import { CUSTOM_SCENARIO_ID, SCENARIOS } from "../data/Scenarios";
import { DATA_CENTER_DECISION_KEY } from "../data/ScenarioChoices";
import { getDateFromMinute, MINUTES_PER_MONTH } from "./DateTime";
import {
  cacheProjection,
  projectionCacheKey,
  ProjectionView,
  projectionSignature,
  selectProjection,
  topBarForecastEndMinute,
} from "./Projection";
import { currentTick } from "./GameSelectors";
import { LOW_CASH_THRESHOLD } from "./LowCashRate";
import { cashRunwayMonths } from "./MissionStatus";

let generate: jest.SpyInstance;
let generatedForecast: ProjectionView["forecast"];
beforeEach(() => {
  const realGenerate = GameModule.generateForecastTimeline;
  generate = jest
    .spyOn(GameModule, "generateForecastTimeline")
    .mockImplementation((...args) => {
      const timeline = realGenerate(...args);
      // Detach before buildProjection can transform anything: an in-place mutation
      // must differ from the generator's original result too.
      // Copy the enumerable game data only, as Jest's original equality did;
      // cloneDeep otherwise exposes the non-enumerable commitment metadata.
      generatedForecast = timeline.map((tick) => cloneDeep({ ...tick }));
      return timeline;
    });
});
afterEach(() => generate.mockRestore());

function expectGeneratedForecast(
  game: Parameters<typeof selectProjection>[0],
  projection: ProjectionView,
  observer?: ReturnType<typeof expect.any>,
) {
  // Inspect the real generation's inputs and output instead of running the same
  // twenty-year forecast a second time just to construct an expected value.
  expect(generate).toHaveBeenLastCalledWith(
    game,
    game.timeline[0].cash,
    game.timeline[0].customers,
    projection.forecast.length,
    projection.projectionStepMinutes,
    observer,
  );
  expect(projection.forecast).toEqual(generatedForecast);
}

it("adopts worker results with the original history identity without recalculating", () => {
  const game = createGame({ scenarioId: 111, seed: 7 });
  const workerGame = cloneDeep(game);
  const workerProjection = selectProjection(workerGame, workerGame.timeline[0]);
  cacheProjection(game, workerProjection);
  expect(selectProjection(game, game.timeline[0])).toBe(workerProjection);
  const changed = { ...game, dollarsPerkWh: game.dollarsPerkWh + 0.01 };
  expect(selectProjection(changed, changed.timeline[0])).not.toBe(
    workerProjection,
  );
});

it("simulates five rolling years for the top bar beside the full planning forecast", () => {
  const game = createGame({ scenarioId: 116, seed: 7 });
  const now = game.timeline[0];
  const status = selectProjection(game, now, undefined, "top-bar");
  expect(status.forecast).toHaveLength(1_440);
  expect(status.financeProjected).toHaveLength(60);
  expectGeneratedForecast(game, status, expect.any(Function));

  const planning = selectProjection(game, now);
  expect(planning.forecast).toHaveLength(5_760);
  expect(selectProjection(game, now, undefined, "top-bar")).toBe(status);
  expect(selectProjection(game, now)).toBe(planning);
});

it("stops the top bar simulation at the custom scenario end, including a partial month", () => {
  const game = createGame({ scenarioId: 101, seed: 7 });
  game.customScenario = {
    ...SCENARIOS.find(({ id }) => id === 101)!,
    id: CUSTOM_SCENARIO_ID,
    durationMonths: 2,
  };
  game.scenarioId = CUSTOM_SCENARIO_ID;
  const end = 2 * MINUTES_PER_MONTH;
  game.date = getDateFromMinute(end - 75, game.startingYear);
  const now = { ...game.timeline[0], minute: game.date.minute };
  game.timeline = [now];

  const status = selectProjection(game, now, undefined, "top-bar");
  expect(status.forecast.map(({ minute }) => minute)).toEqual([
    end - 75,
    end - 15,
  ]);
  expectGeneratedForecast(game, status);
  expect(status.financeProjected).toHaveLength(1);

  game.date = getDateFromMinute(end, game.startingYear);
  generate.mockClear();
  expect(selectProjection(game, now, undefined, "top-bar")).toMatchObject({
    forecast: [],
    financeProjected: [],
    cashProjected: [],
  });
  expect(generate).not.toHaveBeenCalled();
});

it("uses the scenario opening month when capping a timed forecast", () => {
  const game = createGame({ scenarioId: 126, seed: 7 });
  game.date = getDateFromMinute(55 * MINUTES_PER_MONTH, game.startingYear);
  expect(topBarForecastEndMinute(game)).toBe(
    (60 + game.startingMonth! - 1) * MINUTES_PER_MONTH,
  );
});

it("keeps a five-year horizon in the untimed tutorial capstone", () => {
  const game = createGame({ scenarioId: 2, seed: 7 });
  const tutorial = SCENARIOS.find(({ id }) => id === 2)!;
  game.tutorialStep = tutorial.tutorialSteps!.findIndex(
    ({ capstone }) => capstone,
  );
  expect(topBarForecastEndMinute(game) - game.date.minute).toBe(
    60 * MINUTES_PER_MONTH,
  );
});

it("does not count ordinary within-month cash burn twice", () => {
  const game = createGame({ scenarioId: 111, seed: 7 });
  game.dollarsPerkWh = 0;
  game.rateFollowsInflation = false;
  game.timeline = generateNewTimeline(
    game,
    5_000_000,
    game.timeline[0].customers,
  );
  const projection = selectProjection(game, game.timeline[0]);
  const runway = cashRunwayMonths(game);
  expect(runway).toBeGreaterThan(1);
  expect(runway).toBeLessThan(12);
  for (const tick of game.timeline.filter((t) => t.cash >= 0)) {
    const advanced = {
      ...game,
      date: getDateFromMinute(tick.minute, game.startingYear),
    };
    expect(selectProjection(advanced, tick)).toBe(projection);
    expect(cashRunwayMonths(advanced)).toBe(runway);
  }
  const expense = createNextState(game, (draft) => {
    for (const tick of draft.timeline) tick.cash -= 2_000_000;
  });
  expect(cashRunwayMonths(expense)).toBeLessThan(runway!);
});

it("rebuilds for another save with identical monthly keys but different balances", () => {
  const game = createGame({ scenarioId: 111, seed: 7 });
  const before = selectProjection(game, game.timeline[0]);
  const loaded = cloneDeep(game);
  for (const tick of loaded.timeline) tick.cash += 1_000_000;
  const after = selectProjection(loaded, loaded.timeline[0]);
  expect(after).not.toBe(before);
  expect(after.financePast).toBe(loaded.monthlyHistory);
  expect(after.startingCash).toBe(before.startingCash + 1_000_000);
  expect(after.financeProjected[1].cash).toBe(
    before.financeProjected[1].cash + 1_000_000,
  );
});

it.each([[106, 48, DATA_CENTER_DECISION_KEY, "phased"]] as const)(
  "refreshes the forecast after scenario %i's choice",
  (scenarioId, month, decisionId, optionId) => {
    const game = createGame({ scenarioId, difficulty: "Intern", seed: 2468 });
    game.date = getDateFromMinute(month * MINUTES_PER_MONTH, game.startingYear);
    game.timeline = generateNewTimeline(
      game,
      1_000_000_000,
      game.timeline[0].customers,
    );
    const before = selectProjection(game, game.timeline[0]);
    const chosen = reducer(
      game,
      chooseScenarioResponse({ decisionId, optionId }),
    );
    expect(chosen.worldEvents.occurrences.length).toBeGreaterThan(
      game.worldEvents.occurrences.length,
    );
    const after = selectProjection(chosen, chosen.timeline[0]);
    expect(after).not.toBe(before);
    expect(after.financeProjected).not.toEqual(before.financeProjected);
    expectGeneratedForecast(chosen, after);
  },
);

it("caps a 100-year custom game at 20 years of cash and chart simulation", () => {
  const game = createGame({ scenarioId: 111, seed: 7 });
  game.scenarioId = CUSTOM_SCENARIO_ID;
  game.customScenario = {
    ...SCENARIOS.find((scenario) => scenario.id === 111)!,
    durationMonths: 1200,
  };
  const projection = selectProjection(game, game.timeline[0]);
  expect(generate).toHaveBeenCalledWith(
    game,
    game.timeline[0].cash,
    game.timeline[0].customers,
    20 * 12 * 24,
    60,
    undefined,
  );
  expect(projection.cashProjected).toHaveLength(240);
  expect(projection.financeProjected).toHaveLength(240);
  expect(projection.forecast).toHaveLength(20 * 12 * 24);
  expect(projection.domain.x[1]).toBe(20 * 12 * MINUTES_PER_MONTH);
});

it("refreshes projections when an intertie starts construction and opens", () => {
  const game = createGame({ scenarioId: 100, seed: 61 });
  game.timeline[0].cash = 100_000_000_000;
  const before = selectProjection(game, game.timeline[0]);
  const building = reducer(
    game,
    buildTransmissionLine({ corridorId: "california-north", financed: true }),
  );
  const during = selectProjection(building, building.timeline[0]);
  expect(during).not.toBe(before);
  expect(during.financeProjected).not.toEqual(before.financeProjected);
  expectGeneratedForecast(building, during);

  const progressed = createNextState(building, (draft) => {
    draft.transmission!.lines[0].yearsToBuildLeft -= 0.001;
  });
  expect(selectProjection(progressed, progressed.timeline[0])).toBe(during);

  const completed = createNextState(building, (draft) => {
    draft.transmission!.lines[0].yearsToBuildLeft = 0;
  });
  const after = selectProjection(completed, completed.timeline[0]);
  expect(after).not.toBe(during);
  expectGeneratedForecast(completed, after);
});

it("forecasts weather and its demand effects instead of revealing the future record", () => {
  const game = createGame({ scenarioId: 103, seed: 7 });
  const before = JSON.stringify(game);
  const projection = selectProjection(game, game.timeline[0]);
  const predicted = projection.forecast.find(
    (tick) => tick.minute === 12 * 60,
  )!;
  const actual = game.timeline.find(
    (tick) => tick.minute === predicted.minute,
  )!;
  expect(predicted.temperatureC).not.toBe(actual.temperatureC);
  expect(predicted.windKph).not.toBe(actual.windKph);
  expect(predicted.solarIrradianceWM2).not.toBe(actual.solarIrradianceWM2);
  expect(predicted.demandByType.Residential).not.toBe(
    actual.demandByType.Residential,
  );
  expect(JSON.stringify(game)).toBe(before);
});

function acquiredGame(seed = 12345) {
  let game = cloneDeep(createGame({ scenarioId: 116, seed }));
  game.timeline[0].cash = 1e9;
  const quote = acquisitionQuote(game, "ridge-electric")!;
  game = cloneDeep(
    reducer(
      game,
      acquireUtility({
        targetId: "ridge-electric",
        financed: true,
        quoteKey: quote.quoteKey,
      }),
    ),
  );
  return game;
}

it("projects acquisition obligations and corporate debt from the combined company", () => {
  const game = acquiredGame();
  const before = JSON.stringify(game);
  const projection = selectProjection(game, game.timeline[0]);
  expect(projection.forecast[0].customers).toBe(game.timeline[0].customers);
  expect(projection.objectiveAssets!.length).toBeGreaterThan(0);
  const opening = projection.objectiveAssets![0];
  expect(opening.ownedUtilities).toEqual(["ridge-electric"]);
  expect(opening.ownedAssetIds).toContain("scenario-116-champlain-oil-a");
  expect(opening.debtPrincipal).toBeGreaterThan(250e6);
  expect(JSON.stringify(game)).toBe(before);
});

it("reuses a running company forecast between decisions and month rollovers", () => {
  const game = acquiredGame(7);
  const initial = selectProjection(game, game.timeline[0]);
  expect(generate).toHaveBeenCalledTimes(1);
  game.date = getDateFromMinute(15, game.startingYear);
  game.timeline[0].customers -= 1;
  game.utilityExpansion!.networkAssets[0].retentionLowWatermark = 0.999;
  expect(selectProjection(game, game.timeline[0])).toBe(initial);
  expect(generate).toHaveBeenCalledTimes(1);
  game.date = getDateFromMinute(MINUTES_PER_MONTH, game.startingYear);
  expect(selectProjection(game, game.timeline[0])).not.toBe(initial);
  expect(generate).toHaveBeenCalledTimes(2);
});

test("an explicit key gives the same cached projection as the computed one", () => {
  const game = createGame({ scenarioId: 101 });
  const now = game.timeline[0];
  const projection = selectProjection(game, now);
  expect(selectProjection(game, now, projectionSignature(game))).toBe(
    projection,
  );
});

it("only replays a non-expansion month close for an eligible planning advisory", () => {
  const settlement = jest.spyOn(
    GameModule,
    "forecastMonthClosingTimelineAtCustomerRate",
  );
  try {
    const game = createGame({ scenarioId: 100, seed: 61 });
    const sell = GameModule.sellFacility(
      game.facilities.find(
        (facility) =>
          !facility.saleRestricted &&
          facility.yearsToBuildLeft === 0 &&
          facility.loanAmountLeft === 0,
      )!.id,
    );
    const now = currentTick(game)!;
    now.cash = LOW_CASH_THRESHOLD;
    expect(selectProjection(game, now).settledClosingCash).toBeUndefined();
    const lower = {
      ...game,
      timeline: game.timeline.map((tick) => ({ ...tick, cash: tick.cash - 1 })),
    };
    const lowNow = currentTick(lower)!;
    expect(projectionCacheKey(lower, "top-bar")).toBe(
      projectionCacheKey(game, "top-bar"),
    );
    expect(projectionCacheKey(lower, "planning")).not.toBe(
      projectionCacheKey(game, "planning"),
    );
    expect(
      selectProjection(lower, lowNow, undefined, "top-bar").settledClosingCash,
    ).toBeUndefined();
    expect(settlement).not.toHaveBeenCalled();
    expect(selectProjection(lower, lowNow).settledClosingCash).toEqual(
      expect.any(Number),
    );
    expect(settlement).toHaveBeenCalledTimes(1);
    const sold = reducer(lower, sell);
    expect(currentTick(sold)!.cash).toBeGreaterThanOrEqual(LOW_CASH_THRESHOLD);
    expect(
      selectProjection(sold, currentTick(sold)!).settledClosingCash,
    ).toBeUndefined();
    expect(settlement).toHaveBeenCalledTimes(1);
  } finally {
    settlement.mockRestore();
  }
});
