import {
  DIFFICULTIES,
  GAME_TO_REAL_YEARS,
  TICKS_PER_HOUR,
  TICKS_PER_YEAR,
  YEARS_PER_TICK,
} from "../Constants";
import { getInflationIndex } from "../data/Economy";
import { DEMAND_TYPES } from "../data/DemandProfiles";
import cloneDeep from "lodash.clonedeep";
import { createGame } from "../testing/Simulator";
import { copyOfficialGame } from "../testing/OfficialScenarioExecutionFixtures";
import { GENERATORS } from "../data/Facilities";
import { ACROSS_THE_VALLEY_MARKET } from "../data/UtilityExpansion";
import { borderingGame } from "../testing/AcquisitionFixtures";
import { MINUTES_PER_MONTH, getDateFromMinute } from "../helpers/DateTime";
import { facilityCashBack } from "../helpers/Financials";
import { currentTick } from "../helpers/GameSelectors";
import { parseSave, serializeSave } from "../SaveGame";
import {
  acquisitionAssets,
  acquisitionQuote,
  expansionRetentionBaseline,
  entitlementSources,
  networkCarryingValue,
  ownedUtility,
  utilityOffer,
} from "../helpers/Expansion";
import {} from "../helpers/Transmission";
import type { GameType, UtilityTargetId } from "../Types";
import reducer, {
  buildTransmissionLine,
  buildFacility,
  generateForecastTimeline,
  generateNewTimeline,
  sellFacility,
  togglePauseTransmissionLine,
  recordExpansionMilestones,
  tickState,
} from "./Game";
import { acquireUtility } from "./GameActions";

/** The opening game: listings are visible, but no seller borders company land yet. */
function opening() {
  const game = createGame({
    scenarioId: 116,
    seed: 12345,
    difficulty: "Employee",
  });
  currentTick(game)!.cash = 2e9;
  return game;
}
/** Company land borders both regional utilities, so either can be bought. */
function ready(_targetId: UtilityTargetId = "valley-electric") {
  return borderingGame(["valley-electric", "ridge-electric"]);
}
function buy(
  game: GameType,
  targetId: UtilityTargetId = "valley-electric",
  financed = true,
) {
  const quote = acquisitionQuote(game, targetId)!;
  expect(quote).toBeDefined();
  return copyOfficialGame(
    reducer(
      game,
      acquireUtility({ targetId, financed, quoteKey: quote.quoteKey }),
    ),
  );
}

it("gives regional and municipal sellers stable, seed-specific opening ages", () => {
  const game = opening();
  const sellers = ACROSS_THE_VALLEY_MARKET.competitors.map(({ id }) => id);
  const sellerAges = (state: GameType) =>
    sellers.flatMap((id) =>
      utilityOffer(state, id)!.facilities.map(({ ageYears }) => ageYears),
    );
  const ages = sellerAges(game);
  expect(ages).toHaveLength(10);
  for (const age of ages) {
    expect(Number.isInteger(age)).toBe(true);
    expect(age).toBeGreaterThanOrEqual(4);
    expect(age).toBeLessThanOrEqual(30);
  }
  expect(new Set(ages).size).toBeGreaterThan(1);
  expect(sellerAges(opening())).toEqual(ages);
  expect(sellerAges({ ...game, seed: 61 })).not.toEqual(ages);
  const restored = parseSave(serializeSave(game))!.game;
  expect(sellerAges(restored)).toEqual(ages);
  restored.date = getDateFromMinute(12 * MINUTES_PER_MONTH, game.startingYear);
  expect(sellerAges(restored)).toEqual(ages.map((age) => age + 1));
});

it("updates the listing and financed purchase when a seller's generators are older", () => {
  const game = opening();
  const purchase = utilityOffer(game, "valley-electric")!;
  const totalPlantValue = (openingBookValue: boolean) =>
    acquisitionAssets(game, "valley-electric", openingBookValue)!.reduce(
      (sum, plant) => sum + facilityCashBack(plant, game.date.minute),
      0,
    );
  expect(totalPlantValue(false)).not.toBe(totalPlantValue(true));
  expect(purchase.equityPrice - 410e6).toBeCloseTo(
    totalPlantValue(false) - totalPlantValue(true),
    4,
  );
  const bought = buy(ready());
  expect(
    parseSave(serializeSave(bought))?.game.utilityExpansion?.loans,
  ).toEqual(bought.utilityExpansion!.loans);
});

it("refuses a seller until wired company land borders one of its tiles", () => {
  const game = opening();
  expect(utilityOffer(game, "valley-electric")).toBeDefined();
  expect(acquisitionQuote(game, "valley-electric")).toBeUndefined();
  const listed = acquisitionQuote(ready(), "valley-electric")!;
  expect(
    reducer(
      game,
      acquireUtility({
        targetId: "valley-electric",
        financed: true,
        quoteKey: listed.quoteKey,
      }),
    ),
  ).toBe(game);
});

it("requires a current quote and enough cash without a connection before changing any state", () => {
  const game = ready();
  expect(acquisitionQuote(game, "ridge-electric")).toBeDefined();
  const quote = acquisitionQuote(game, "valley-electric")!;
  expect(
    reducer(
      game,
      acquireUtility({
        targetId: quote.targetId,
        financed: true,
        quoteKey: "stale",
      }),
    ),
  ).toEqual(game);
  const poor = copyOfficialGame(game);
  currentTick(poor)!.cash = 0;
  expect(
    reducer(
      poor,
      acquireUtility({
        targetId: quote.targetId,
        financed: true,
        quoteKey: quote.quoteKey,
      }),
    ),
  ).toEqual(poor);
});

it.each(["valley-electric", "ridge-electric"] as const)(
  "folds %s into one customer count, pool, shared fleet and policy ledger",
  (targetId) => {
    const game = ready(targetId);
    const quote = acquisitionQuote(game, targetId)!;
    const before = cloneDeep(currentTick(game)!);
    const bought = buy(game, targetId);
    const now = currentTick(bought)!;
    expect(now.customers).toBeCloseTo(before.customers + quote.customers, 6);
    expect(now.cash).toBeCloseTo(before.cash - quote.financedCashDue, 4);
    expect(now.netWorth).toBeCloseTo(before.netWorth - quote.fee, 3);
    expect(expansionRetentionBaseline(bought)).toBe(90000 + quote.customers);
    expect(bought.objectiveProgress!.retentionBaseline).toBe(
      expansionRetentionBaseline(bought),
    );
    expect(bought.customerMarketSize).toBe(
      targetId === "valley-electric" ? 498000 : 280000,
    );
    expect(bought.utilityExpansion!.networkAssets).toHaveLength(1);
    expect(bought.utilityExpansion!.loans).toHaveLength(2);
    expect(bought.facilities).toHaveLength(
      game.facilities.length + quote.facilities.length,
    );
    expect(
      bought.facilities.every(
        (f) => !Object.prototype.hasOwnProperty.call(f, "operatingAreaId"),
      ),
    ).toBe(true);
    expect(
      bought.timeline.every(
        (t) => !Object.prototype.hasOwnProperty.call(t, "areaTicks"),
      ),
    ).toBe(true);
    expect(bought.transmission!.lines.map((line) => line.corridorId)).toEqual([
      "vt-champlain-regional",
    ]);
    expect(ownedUtility(bought, targetId)).toBe(true);
    expect(acquisitionQuote(bought, targetId)).toBeUndefined();
  },
);

it("retains original seller age and identities without booking new construction emissions", () => {
  const game = ready();
  const assets = acquisitionAssets(game, "valley-electric")!;
  expect(assets.every((asset) => asset.constructionKgco2eTotal === 0)).toBe(
    true,
  );
  expect(
    assets.find((asset) => asset.fuel === "Hydro")!.minuteOperational,
  ).toBeLessThan(0);
  const before = currentTick(game)!.constructionKgco2e;
  const bought = buy(game);
  expect(currentTick(bought)!.constructionKgco2e).toBe(before);
  expect(bought.facilities.map((f) => f.startingAssetId)).toContain(
    "scenario-116-valley-oil",
  );
});

it("serves acquired customers and obligations from the common pool without wires", () => {
  const game = buy(ready("ridge-electric"), "ridge-electric");
  const now = currentTick(game)!;
  const before = generateForecastTimeline(game, now.cash, now.customers);
  const noWire = copyOfficialGame(game);
  noWire.transmission!.lines = [];
  const after = generateForecastTimeline(noWire, now.cash, now.customers);
  expect(
    after.map((t) => [t.supplyW, t.demandW, t.entitlementImportCapacityW]),
  ).toEqual(
    before.map((t) => [t.supplyW, t.demandW, t.entitlementImportCapacityW]),
  );
  expect(after.some((tick) => tick.entitlementImportedW! > 0)).toBe(true);
  expect(ownedUtility(noWire, "ridge-electric")).toBe(true);
});

it("retains the regional intertie but cannot resell unused source rights", () => {
  const game = buy(ready());
  game.facilities = [];
  currentTick(game)!.customers = 1;
  const forecast = generateForecastTimeline(game, currentTick(game)!.cash, 1);
  expect(
    forecast.every((t) => t.transmissionCapacityW! > 0 && t.exportedW === 0),
  ).toBe(true);
  expect(
    forecast.every(
      (t) =>
        t.importedW === t.entitlementImportedW &&
        t.entitlementImportedW! <= t.entitlementImportCapacityW!,
    ),
  ).toBe(true);
});

it("keeps corporate debt after plant sales and never writes impaired network value back up", () => {
  const game = buy(ready());
  const debt = cloneDeep(game.utilityExpansion!.loans);
  const plant = game.facilities.find(
    (f) => f.startingAssetId === "scenario-116-valley-oil",
  )!;
  const sold = copyOfficialGame(reducer(game, sellFacility(plant.id)));
  expect(sold.utilityExpansion!.loans).toEqual(debt);
  const network = sold.utilityExpansion!.networkAssets[0];
  network.retentionLowWatermark = 0.8;
  expect(
    networkCarryingValue(
      network,
      network.activatedMinute + 120 * MINUTES_PER_MONTH,
    ),
  ).toBeCloseTo(network.initialValue * 0.75 * 0.8, 4);
});

it("keeps intertie construction and pause available after utility acquisition", () => {
  const game = buy(ready());
  const openingLine = game.transmission!.lines.find(
    (line) => line.corridorId === "vt-champlain-regional",
  )!;
  expect(reducer(game, togglePauseTransmissionLine(openingLine.id))).toBe(game);
  const corridorId = "vt-champlain-valley";
  const built = copyOfficialGame(
    reducer(game, buildTransmissionLine({ corridorId, financed: true })),
  );
  const line = built.transmission!.lines.find(
    (item) => item.corridorId === corridorId,
  )!;
  expect(line.yearsToBuildLeft).toBeGreaterThan(0);
  // Exercise commissioning on the last construction tick.
  line.yearsToBuildLeft = YEARS_PER_TICK;
  tickState(built);
  expect(line.yearsToBuildLeft).toBe(0);
  const paused = reducer(built, togglePauseTransmissionLine(line.id));
  expect(
    paused.transmission!.lines.find((item) => item.id === line.id)?.paused,
  ).toBe(true);
  expect(
    paused.transmission!.lines.find((item) => item.id === openingLine.id)
      ?.paused,
  ).toBeFalsy();
});

it("ordinary builds join the common fleet and forecasts leave the live company untouched", () => {
  let game = buy(ready());
  const quote = GENERATORS(game, 100e6, [10], [100]).find(
    (f) => f.available && f.name === "Natural Gas CC",
  )!;
  game = copyOfficialGame(
    reducer(game, buildFacility({ facility: quote, financed: true })),
  );
  expect(game.facilities.at(-1)).not.toHaveProperty("operatingAreaId");
  const before = JSON.stringify(game);
  const now = currentTick(game)!;
  generateForecastTimeline(game, now.cash, now.customers);
  expect(JSON.stringify(game)).toBe(before);
});

it("keeps Valley's 2017 reduction dated and notices once, without resetting it on a late purchase", () => {
  const game = buy(ready());
  const frame = currentTick(game)!;
  const capacity = (month: number) =>
    entitlementSources(game, {
      ...frame,
      minute: month * MINUTES_PER_MONTH,
    }).reduce((sum, source) => sum + source.capacityW, 0);
  // The balancing offer may vary by date; compare the fixed nuclear entitlement itself.
  const nuclear = (month: number) =>
    entitlementSources(game, {
      ...frame,
      minute: month * MINUTES_PER_MONTH,
    }).find((source) => source.id === "valley-nuclear")!.capacityW;
  expect(nuclear(143) - nuclear(144)).toBe(76e6);
  expect(capacity(240)).toBe(0);
  for (const month of [96, 96, 144, 144]) {
    game.date = getDateFromMinute(month * MINUTES_PER_MONTH, 2005);
    recordExpansionMilestones(game);
  }
  expect(
    game.reportedEventKeys.filter((key) =>
      key.startsWith("scenario-116-valley-supply-"),
    ),
  ).toHaveLength(2);
});

it("uses cheaper acquired nuclear rights first and bills deliveries for a partial company load", () => {
  const readyGame = ready();

  const game = buy(readyGame);
  for (const facility of game.facilities) facility.paused = true;
  const next = game.timeline[1];
  next.demandW = 200e6;
  for (const type of DEMAND_TYPES)
    next.demandByType[type] = type === "Residential" ? next.demandW : 0;
  const offers = entitlementSources(game, next);
  expect(
    offers
      .filter((source) => source.utilityId === "champlain")
      .reduce((sum, source) => sum + source.capacityW, 0),
  ).toBeLessThanOrEqual(300e6);
  expect(
    offers
      .filter((source) => source.utilityId === "valley-electric")
      .reduce((sum, source) => sum + source.capacityW, 0),
  ).toBeLessThanOrEqual(350e6);
  tickState(game);
  const now = currentTick(game)!;
  expect(now.entitlementImportedW).toBe(200e6);
  let remaining = 200e6;
  const purchaseCostPerHour = offers.reduce((sum, source) => {
    const delivered = Math.min(remaining, source.capacityW);
    remaining -= delivered;
    return sum + delivered * source.pricePerMWh;
  }, 0);
  expect(now.expensesImports).toBeCloseTo(
    ((purchaseCostPerHour / TICKS_PER_HOUR) * GAME_TO_REAL_YEARS) / 1e6,
    4,
  );
  expect(now.importedKgco2e).toBe(0);
  expect(offers.slice(0, 2).map((source) => source.id)).toEqual([
    "champlain-nuclear",
    "valley-nuclear",
  ]);
  expect(offers[0].capacityW + offers[1].capacityW).toBe(247e6);
});

it.each([
  { targetId: undefined, annualOM: 40e6 },
  { targetId: "valley-electric" as const, annualOM: 85e6 },
  { targetId: "ridge-electric" as const, annualOM: 55e6 },
])(
  "indexes $targetId network upkeep to inflation without dated jumps",
  ({ targetId, annualOM }) => {
    const game = targetId
      ? buy(ready(targetId), targetId)
      : createGame({ scenarioId: 116, difficulty: "Employee", seed: 12345 });
    // Stay below the inherited cost floor so customer switching cannot change the bill.
    const customers = currentTick(game)!.customers / 2;
    // Isolate service-network upkeep from generator and connection operating costs.
    game.facilities = [];
    game.transmission!.lines = [];
    for (const month of [119, 120, 179, 180]) {
      game.transmission!.agreementAccounts = [];
      game.date = getDateFromMinute(month * MINUTES_PER_MONTH, 2005);
      const index = getInflationIndex(game.date, game.startingYear, game.seed);
      expect(index).toBeGreaterThan(1);
      const expected =
        (annualOM * index * DIFFICULTIES[game.difficulty].expensesOM) /
        TICKS_PER_YEAR;
      const forecast = generateForecastTimeline(game, 1e10, customers, 2);
      expect(forecast[1].expensesOM).toBeCloseTo(expected, 6);
      game.timeline = generateNewTimeline(game, 1e10, customers, 2);
      tickState(game);
      expect(currentTick(game)!.expensesOM).toBeCloseTo(expected, 6);
    }
  },
);

it("announces inherited supply expiry exactly once at the end of the term", () => {
  const game = opening();
  game.date = getDateFromMinute(239 * MINUTES_PER_MONTH, 2005);
  recordExpansionMilestones(game);
  expect(game.reportedEventKeys).not.toContain("scenario-116-contract-expiry");
  game.date = getDateFromMinute(240 * MINUTES_PER_MONTH, 2005);
  recordExpansionMilestones(game);
  recordExpansionMilestones(game);
  expect(
    game.eventLog.filter(
      ({ title }) => title === "Inherited power purchases ended",
    ),
  ).toHaveLength(1);
});

it("does not announce ordinary network upkeep as a dated event", () => {
  const game = createGame({ scenarioId: 116, seed: 12345 });
  for (const month of [119, 120, 120, 121, 179, 180, 180]) {
    game.date = getDateFromMinute(month * MINUTES_PER_MONTH, 2005);
    recordExpansionMilestones(game);
  }
  expect(
    game.eventLog.some((event) => event.title === "Network upkeep increased"),
  ).toBe(false);
});
