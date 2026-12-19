import { createGame } from "../../testing/Simulator";
import { publicRateCap } from "../../helpers/Customers";
import { activeScenario, currentTick } from "../../helpers/GameSelectors";
import { selectProjection } from "../../helpers/Projection";
import { totalScore } from "../../helpers/Scoring";
import { projectScore } from "../../helpers/ScoreProjection";
import gameReducer, { delta, tickState } from "../../reducers/Game";
import { MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { forecastCompany } from "../../multiplayer/Outlook";
import { scenarioOpenMonth, scenarioScoreProjection } from "./ScenarioOutlook";

it("keeps the initial score at zero and places every estimated month in the projected series", () => {
  const game = createGame({ scenarioId: 111 });
  const forecast = selectProjection(game, game.timeline[0]);
  const order = forecast.financeProjected.map((row) => [row.year, row.month]);
  const score = scenarioScoreProjection(game, activeScenario(game)!, forecast)!;
  expect(score.breakdowns.map(totalScore)).toEqual([
    ...score.actual,
    ...score.projected,
  ]);
  expect(score.actual).toEqual([0]);
  expect(score.projected).toHaveLength(activeScenario(game)!.durationMonths);
  expect(score.projected.every(Number.isFinite)).toBe(true);
  expect(score.projected.some((value) => value !== 0)).toBe(true);
  expect(forecast.financeProjected.map((row) => [row.year, row.month])).toEqual(
    order,
  );
});

it("lowers a public utility's projected score when the rate rises after a month has closed", () => {
  const played = createGame({
    scenarioId: 111,
    storyEffectsEnabled: false,
    weatherHazardsEnabled: false,
  });
  let guard = 0;
  while (played.date.monthsElapsed < 1 && guard < 200) {
    tickState(played);
    guard++;
  }
  expect(played.monthlyHistory).not.toHaveLength(0);
  const scenario = activeScenario(played)!;
  const cap = publicRateCap(
    scenario.dollarsPerkWh,
    played.date,
    played.startingYear,
    played.seed,
  );
  const raised = gameReducer(played, delta({ dollarsPerkWh: cap }));
  expect(raised.dollarsPerkWh).toBeGreaterThan(played.dollarsPerkWh);
  const outlook = (game: typeof played) =>
    scenarioScoreProjection(
      game,
      scenario,
      selectProjection(game, currentTick(game)!),
    )!;
  const held = outlook(played);
  const higher = outlook(raised);
  // A one-month blip cannot move a five-year public rate score by this much.
  expect(held.final - higher.final).toBeGreaterThan(50);
});

/** Wildfire Emergency, one month closed and `ticksIntoMonth` quarter-hours into the next. */
function playIntoSecondMonth(ticksIntoMonth: number) {
  const game = createGame({
    scenarioId: 111,
    storyEffectsEnabled: false,
    weatherHazardsEnabled: false,
  });
  let guard = 0;
  while (game.monthlyHistory.length < 1 && guard < 200) {
    tickState(game);
    guard++;
  }
  for (let i = 0; i < ticksIntoMonth; i++) tickState(game);
  return game;
}

it("keeps closed months on the record and spreads the rest of the term over the forecast", () => {
  const game = playIntoSecondMonth(40);
  const scenario = activeScenario(game)!;
  const outlook = scenarioScoreProjection(
    game,
    scenario,
    selectProjection(game, currentTick(game)!),
  )!;
  expect(outlook.breakdowns.map(totalScore)).toEqual([
    ...outlook.actual,
    ...outlook.projected,
  ]);
  expect(outlook.actual).toEqual(
    projectScore(scenario, game.monthlyHistory, game.startingYear, game.seed)!
      .actual,
  );
  expect(outlook.actual.length + outlook.projected.length).toBe(
    scenario.durationMonths,
  );
  expect(outlook.projected.every(Number.isFinite)).toBe(true);
});

it("counts a rate raised partway through a month in the open month and every month after", () => {
  const game = playIntoSecondMonth(40);
  const scenario = activeScenario(game)!;
  const cap = publicRateCap(
    scenario.dollarsPerkWh,
    game.date,
    game.startingYear,
    game.seed,
  );
  const raised = gameReducer(game, delta({ dollarsPerkWh: cap }));
  expect(raised.dollarsPerkWh).toBeGreaterThan(game.dollarsPerkWh);
  const outlook = (state: typeof game) =>
    scenarioScoreProjection(
      state,
      scenario,
      selectProjection(state, currentTick(state)!),
    )!;
  const held = outlook(game);
  const higher = outlook(raised);
  expect(higher.actual).toEqual(held.actual);
  expect(higher.projected).toHaveLength(held.projected.length);
  expect(held.final - higher.final).toBeGreaterThan(50);
});

it("falls back to the recent pace while the forecast is still on its way", () => {
  const game = playIntoSecondMonth(0);
  const scenario = activeScenario(game)!;
  expect(scenarioScoreProjection(game, scenario)).toEqual(
    projectScore(scenario, game.monthlyHistory, game.startingYear, game.seed),
  );
});

it("includes forecast meters after a played afternoon and preserves missing history", () => {
  const game = createGame({ scenarioId: 111, seed: 188 });
  const forecast = selectProjection(game, game.timeline[0]);
  const tick = {
    ...forecast.forecast[0],
    demandW: 100,
    supplyW: 60,
    rebateEligibleW: 10,
    efficiencySavedW: 2,
  };
  const played = { ...tick, minute: 16 * 60 };
  const next = {
    ...forecast,
    cashBaseline: [played],
    forecast: [{ ...tick, minute: 17 * 60 }],
  };
  const month = scenarioOpenMonth(next, game.startingYear, true)!;
  expect(month.eveningDemandWh).toBeGreaterThan(0);
  expect(month.eveningUnservedWh).toBeCloseTo(month.eveningDemandWh! * 0.4);
  expect(month.efficiencyEligibleWh).toBeCloseTo(month.eveningDemandWh! * 0.2);
  expect(month.efficiencySavedWh).toBeCloseTo(month.eveningDemandWh! * 0.04);
  expect(
    scenarioOpenMonth(
      { ...next, cashBaseline: [{ ...played, rebateEligibleW: undefined }] },
      game.startingYear,
      true,
    )?.efficiencySavedWh,
  ).toBeUndefined();
});

it("extrapolates from whole months without counting an incomplete final month", () => {
  const game = playIntoSecondMonth(40);
  const end = (game.date.monthsElapsed + 3) * MINUTES_PER_MONTH;
  const full = selectProjection(
    game,
    currentTick(game)!,
    undefined,
    "planning",
    end,
  );
  const expected = scenarioScoreProjection(game, activeScenario(game)!, full)!;
  expect(forecastCompany(game, 3).projectedScore).toBe(expected.final);
});
