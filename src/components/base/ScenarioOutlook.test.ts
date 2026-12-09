import { createGame } from "../../testing/Simulator";
import { publicRateCap } from "../../helpers/Customers";
import { activeScenario, currentTick } from "../../helpers/GameSelectors";
import { selectProjection } from "../../helpers/Projection";
import gameReducer, { delta, tickState } from "../../reducers/Game";
import { scenarioScoreProjection } from "./ScenarioOutlook";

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
