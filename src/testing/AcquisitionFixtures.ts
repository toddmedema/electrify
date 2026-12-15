import { currentTick } from "../helpers/GameSelectors";
import { bordersCompetitor } from "../helpers/RegionalMap";
import { tileConnectionDuration } from "../helpers/TerritoryConnections";
import { MINUTES_PER_MONTH } from "../helpers/DateTime";
import { acquireTile } from "../reducers/GameActions";
import reducer from "../reducers/Game";
import { regionalConnectionQuote } from "../helpers/RegionalConnections";
import type {
  DifficultyType,
  GameType,
  ScenarioType,
  UtilityId,
} from "../Types";
import { copyOfficialGame } from "./OfficialScenarioExecutionFixtures";
import { runMonths } from "./SimulationTestHelpers";
import { competitorRoute, createGame } from "./Simulator";

export interface BorderingGameOptions {
  scenarioId?: number;
  scenario?: ScenarioType;
  seed?: number;
  difficulty?: DifficultyType;
  /** Cash on hand once the routes are wired. */
  cash?: number;
}

const cache = new Map<string, GameType>();

/**
 * Buys, through the real connection command, the fewest land connections that reach each named
 * competitor. They finish after the difficulty's construction lead time.
 */
export function buyCompetitorRoutes(
  game: GameType,
  targetIds: readonly UtilityId[],
): GameType {
  for (const targetId of targetIds) {
    const route = competitorRoute(game, targetId);
    if (!route) throw new Error(`No land route to ${targetId}`);
    for (const tileId of route) {
      const quote = regionalConnectionQuote(game, tileId);
      if (!quote) throw new Error(`No connection to ${tileId}`);
      const next = reducer(
        game,
        acquireTile({ tileId, quoteKey: quote.quoteKey }),
      );
      if (next === game) throw new Error(`Connection rejected: ${tileId}`);
      game = copyOfficialGame(next);
    }
  }
  return game;
}

/**
 * A market game whose company has bought and wired land beside each named competitor, through
 * the real connection command and clock. Purchases need that border, so tests that buy a
 * competitor start here. The routes are bought at the opening and finish after the
 * difficulty's construction lead time; the returned game stands at that month's start.
 */
export function borderingGame(
  targetIds: readonly UtilityId[],
  {
    scenarioId = 116,
    scenario,
    seed = 12345,
    difficulty = "Employee",
    cash = 2e9,
  }: BorderingGameOptions = {},
): GameType {
  const key = JSON.stringify([
    targetIds,
    scenarioId,
    scenario,
    seed,
    difficulty,
  ]);
  let wired = cache.get(key);
  if (!wired) {
    let game = createGame({ scenarioId, scenario, seed, difficulty });
    currentTick(game)!.cash = 1e12;
    game = buyCompetitorRoutes(game, targetIds);
    runMonths(game, tileConnectionDuration(difficulty) / MINUTES_PER_MONTH);
    for (const targetId of targetIds)
      if (!bordersCompetitor(game, targetId))
        throw new Error(`Company land does not border ${targetId}`);
    wired = game;
    cache.set(key, wired);
  }
  const game = copyOfficialGame(wired);
  currentTick(game)!.cash = cash;
  return game;
}
