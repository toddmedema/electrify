import { createGame } from "../../testing/Simulator";
import { publicRateCap } from "../../helpers/Customers";
import { activeScenario, currentTick } from "../../helpers/GameSelectors";
import { selectProjection } from "../../helpers/Projection";
import { projectScore } from "../../helpers/ScoreProjection";
import gameReducer, { delta, tickState } from "../../reducers/Game";
import { summarizeTimeline } from "../../helpers/DateTime";
import { scenarioOpenMonth, scenarioScoreProjection } from "./ScenarioOutlook";

it("keeps the initial score at zero and places every estimated month in the projected series", () => {
  const game = createGame({ scenarioId: 111 });
  const forecast = selectProjection(game, game.timeline[0]);
  const order = forecast.financeProjected.map((row) => [row.year, row.month]);
  const score = scenarioScoreProjection(game, activeScenario(game)!, forecast)!;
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

it.each([false, true])(
  "counts projected evening outages in the open month (missing efficiency %s)",
  (missing) => {
    const game = createGame({ scenarioId: 111, seed: 123 });
    const projection = selectProjection(game, game.timeline[0]);
    const ticks = [15, 16, 17, 18].map((hour) => ({
      ...game.timeline[0],
      minute: hour * 60,
      demandW: 100,
      supplyW: hour < 17 ? 100 : 0,
      rebateEligibleW: 100,
      efficiencySavedW: missing && hour === 17 ? undefined : 10,
    }));
    const open = scenarioOpenMonth(
      {
        ...projection,
        cashBaseline: ticks.slice(0, 1),
        forecast: ticks.slice(1),
      },
      game.startingYear,
      true,
    )!;
    const full = summarizeTimeline(ticks, game.startingYear, undefined, true);
    expect(full.eveningUnservedWh).toBeGreaterThan(0);
    expect(open.eveningUnservedWh).toBe(full.eveningUnservedWh);
    expect(open.eveningDemandWh).toBe(full.eveningDemandWh);
    expect(open.efficiencySavedWh).toBe(full.efficiencySavedWh);
    expect(open.efficiencyEligibleWh).toBe(full.efficiencyEligibleWh);
  },
);
