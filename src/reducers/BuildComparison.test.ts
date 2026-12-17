import { TICK_MINUTES } from "../Constants";
import { GENERATORS } from "../data/Facilities";
import { MINUTES_PER_MONTH, summarizeTimeline } from "../helpers/DateTime";
import { currentTick } from "../helpers/GameSelectors";
import {
  projectReview,
  projectSiteQuote,
  selectProject,
} from "../helpers/ProjectBuild";
import { createGame } from "../testing/Simulator";
import { isStorage, type GameType } from "../Types";
import reducer, {
  buildFacility,
  generateForecastTimeline,
  previewBuildComparison,
} from "./Game";

function fixture() {
  const game = createGame({ scenarioId: 116, seed: 188, difficulty: "Intern" });
  currentTick(game)!.cash = 1e9;
  const wind = GENERATORS(game, 20e6, [], []).find(
    ({ name }) => name === "Wind",
  )!;
  const tileId = "frontier:0:-2";
  const quote = projectSiteQuote(game, selectProject(wind), tileId);
  if (!quote.facility || !quote.connection)
    throw new Error("Expected unconnected site");
  return { game, quote, tileId, facility: quote.facility } as const;
}

function forecastMonth(game: GameType, month: number) {
  const now = currentTick(game)!;
  const close = (month + 1) * MINUTES_PER_MONTH;
  const ticks = generateForecastTimeline(
    game,
    now.cash,
    now.customers,
    close / TICK_MINUTES + 1,
    TICK_MINUTES,
  );
  const summary = summarizeTimeline(
    ticks,
    game.startingYear,
    (t) => t.minute >= month * MINUTES_PER_MONTH && t.minute < close,
  );
  const day = ticks.filter(
    (tick) => tick.minute >= month * MINUTES_PER_MONTH && tick.minute < close,
  );
  return {
    demandW: day.map((tick) => tick.demandW),
    reachableSupplyW: day.map((tick) => tick.demandW + tick.reserveW!),
    closingCash: ticks.at(-1)!.cash,
    minimumMarginW: summary.minimumSupplyMarginW,
    unservedWh: summary.demandWh - summary.supplyWh,
  };
}

it.each([false, true])(
  "compares the same month to the real site and loan order (financed %s)",
  (financed) => {
    const { game, quote, tileId, facility } = fixture();
    const month = 18;
    const review = projectReview(game, quote, financed);
    const purchased = reducer(
      game,
      buildFacility({
        facility,
        financed,
        tileId,
        reviewKey: review.buildKey,
        connectionQuoteKey: quote.connection!.quoteKey,
      }),
    );
    expect(purchased.facilities).toHaveLength(game.facilities.length + 1);
    const result = previewBuildComparison(
      game,
      facility,
      financed,
      month,
      undefined,
      tileId,
    );
    expect(result.month).toBe(month);
    expect(result.financed).toBe(financed);
    expect(result.baseline).toEqual(forecastMonth(game, month));
    expect(result.proposed).toEqual(forecastMonth(purchased, month));
    expect(result.proposed.closingCash).not.toBe(result.baseline.closingCash);
    expect(currentTick(game)!.cash).toBe(1e9);
    expect(game.regionalConnections).toBeUndefined();
  },
);

it("retains a missed January target and defaults to the first complete operating month", () => {
  const { game, tileId, facility } = fixture();
  const january = previewBuildComparison(
    game,
    facility,
    false,
    0,
    undefined,
    tileId,
  );
  expect(january.month).toBe(0);
  expect(january.commissionedMinute).toBeGreaterThan(MINUTES_PER_MONTH);
  expect(january.proposed.minimumMarginW).toBe(january.baseline.minimumMarginW);
  const first = previewBuildComparison(
    game,
    facility,
    false,
    undefined,
    undefined,
    tileId,
  );
  expect(first.month).toBe(
    Math.ceil(january.commissionedMinute / MINUTES_PER_MONTH),
  );
  currentTick(game)!.cash = 0;
  expect(() =>
    previewBuildComparison(game, facility, true, 0, undefined, tileId),
  ).toThrow(/payment terms/);
});

it("compares reserve with the same post-month coal restart before wind opens", () => {
  const game = createGame({ scenarioId: 103, seed: 188, difficulty: "CEO" });
  currentTick(game)!.cash = 1e10;
  const wind = GENERATORS(game, 20e6, [], []).find((f) => f.name === "Wind")!;
  const coal = game.facilities[0];
  if (isStorage(coal) || coal.name !== "Coal")
    throw new Error("Expected initial coal plant");
  coal.costPerStart = 1e9;
  // A second unit covers the idle period through January close.
  game.facilities.unshift({
    ...coal,
    id: 9999,
    peakW: 365e6,
    minimumStableOutput: 0,
    costPerStart: 0,
    variableOperatingCostPerMWh: 0,
  });
  const result = previewBuildComparison(game, wind, false, 0);
  expect(result.commissionedMinute).toBeGreaterThan(MINUTES_PER_MONTH);
  expect(result.baseline.minimumMarginW).toBe(result.proposed.minimumMarginW);
  expect(result.baseline.reachableSupplyW).toEqual(
    result.proposed.reachableSupplyW,
  );
});
