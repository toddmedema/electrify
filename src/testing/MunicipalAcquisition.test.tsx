import { acquisitionQuote, ownedUtility } from "../helpers/Expansion";
import { validUtilityExpansion } from "../helpers/ExpansionValidation";
import { currentTick } from "../helpers/GameSelectors";
import { regionalMapViews } from "../helpers/RegionalMap";
import { utilityMarketFor } from "../helpers/UtilityMarket";
import reducer from "../reducers/Game";
import { acquireUtility } from "../reducers/GameActions";
import { parseSave, serializeSave } from "../SaveGame";
import { borderingGame } from "./AcquisitionFixtures";
import { copyOfficialGame } from "./OfficialScenarioExecutionFixtures";
import { competitorRoute, createGame } from "./Simulator";

it("adds a Pittsburgh neighbor's customers and debt only when the utility is purchased", () => {
  const options = { scenarioId: 103, seed: 12345 };
  const opening = createGame(options);
  expect(opening.utilityExpansion).toBeUndefined();
  expect(utilityMarketFor(opening)).toBeUndefined();
  const town = regionalMapViews(opening).find(
    ({ acquisitionId, owned }) =>
      !owned && acquisitionId && competitorRoute(opening, acquisitionId),
  );
  expect(town).toBeDefined();
  const targetId = town!.acquisitionId!;
  const game = borderingGame([targetId], { ...options, cash: 1e12 });
  const quote = acquisitionQuote(game, targetId)!;
  expect(quote.customers).toBeGreaterThan(0);
  const action = acquireUtility({
    targetId,
    financed: true,
    quoteKey: quote.quoteKey,
  });
  const bought = copyOfficialGame(reducer(game, action));
  expect(ownedUtility(bought, targetId)).toBe(true);
  expect(currentTick(bought)!.customers).toBeCloseTo(
    currentTick(game)!.customers + quote.customers,
    6,
  );
  expect(bought.utilityExpansion!.loans).toHaveLength(2);
  expect(bought.timeline.at(-1)!.demandW).toBeGreaterThan(
    game.timeline.at(-1)!.demandW,
  );
  expect(reducer(bought, action)).toBe(bought);
  expect(validUtilityExpansion(bought)).toBe(true);
  const restored = parseSave(JSON.parse(JSON.stringify(serializeSave(bought))));
  expect(restored?.game.utilityExpansion).toEqual(bought.utilityExpansion);
  bought.utilityExpansion!.acquisitions[0].transferredCustomers++;
  expect(validUtilityExpansion(bought)).toBe(false);
});
