import { getBuildFacilityQuote } from "../data/Facilities";
import { ACROSS_THE_VALLEY_MARKET } from "../data/UtilityExpansion";
import reducer, { buildFacility } from "../reducers/Game";
import { acquireTile } from "../reducers/GameActions";
import { borderingGame } from "../testing/AcquisitionFixtures";
import { copyOfficialGame } from "../testing/OfficialScenarioExecutionFixtures";
import { runMonths } from "../testing/SimulationTestHelpers";
import { loadSimData } from "../testing/SimData";
import { acquisitionQuote, transferUtility } from "./Expansion";
import { HEX_NEIGHBORS } from "./HexNeighbors";
import { regionalConnectionQuotes } from "./RegionalConnections";
import { regionalCompetitorSites, regionalMapViews } from "./RegionalMap";
import { scenarioUtilityMarket } from "./UtilityMarket";
import { getScenario } from "../data/Scenarios";

beforeAll(() => loadSimData(getScenario(116)!.locationId));

it("acquires and builds in a neighboring utility without a line", () => {
  expect(scenarioUtilityMarket(getScenario(116))).toBe(
    ACROSS_THE_VALLEY_MARKET,
  );
  let game = borderingGame(["ridge-electric"], { seed: 61, cash: 2e9 });
  game.transmission!.lines = [];
  const quote = acquisitionQuote(game, "ridge-electric");
  expect(quote).toBeDefined();
  expect(
    transferUtility(game, {
      targetId: "ridge-electric",
      financed: false,
      quoteKey: quote!.quoteKey,
    }),
  ).toBe(true);
  // Land beside the bought town and plants can now be connected like any other company land.
  const acquired = new Set(
    [...regionalCompetitorSites(game)]
      .filter(([, site]) => site.competitorId === "ridge-electric")
      .map(([id]) => id as string),
  );
  const besideRidge = new Set(
    regionalMapViews(game)
      .filter(({ tile }) => acquired.has(tile.id))
      .flatMap(({ tile }) =>
        HEX_NEIGHBORS.map(
          ([dq, dr]) => `frontier:${tile.q + dq}:${tile.r + dr}`,
        ),
      ),
  );
  // Rivers carry connections but aren't building sites, so connect dry land.
  const terrain = new Map(
    regionalMapViews(game).map(({ tile }) => [tile.id, tile.terrain]),
  );
  const connection = [...regionalConnectionQuotes(game).values()].find(
    ({ tileId }) =>
      besideRidge.has(tileId) &&
      !["river", "lake", "ocean"].includes(terrain.get(tileId)!),
  )!;
  expect(connection).toBeDefined();
  game = copyOfficialGame(
    reducer(
      game,
      acquireTile({
        tileId: connection.tileId,
        quoteKey: connection.quoteKey,
      }),
    ),
  );
  runMonths(game, connection.buildMonths);
  const wind = getBuildFacilityQuote(game, { name: "Wind", peakW: 50e6 })!;
  const built = reducer(
    game,
    buildFacility({
      facility: wind,
      financed: false,
      tileId: connection.tileId,
    }),
  );
  expect(
    built.facilities.some(({ tileId }) => tileId === connection.tileId),
  ).toBe(true);
  expect(built.transmission!.lines).toEqual([]);
});
