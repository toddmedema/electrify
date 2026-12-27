import { acquisitionQuote, ownedUtility } from "../helpers/Expansion";
import { validUtilityExpansion } from "../helpers/ExpansionValidation";
import { modScenario } from "../mods/ModScenario";
import { modPackage } from "./ModFixtures";
import { gameObjectiveResults } from "../helpers/ObjectiveRules";
import { currentTick } from "../helpers/GameSelectors";
import { regionalMapViews } from "../helpers/RegionalMap";
import {
  acquisitionMarketFor,
  utilityMarketFor,
} from "../helpers/UtilityMarket";
import { retrofitCost } from "../helpers/Retrofit";
import cloneDeep from "lodash.clonedeep";
import {
  powerAgreementQuote,
  validPowerAgreements,
} from "../helpers/PowerAgreements";
import { regionalLineCommissionMinute } from "../helpers/RegionalPowerContracts";
import { MINUTES_PER_MONTH } from "../helpers/DateTime";
import reducer, {
  renewFacility,
  sellFacility,
  buildTransmissionLine,
  tickState,
} from "../reducers/Game";
import { facilityCashBack } from "../helpers/Financials";
import { marketPriceIndex } from "../helpers/Expansion";
import { acquireUtility, acceptPowerAgreement } from "../reducers/GameActions";
import { parseSave, serializeSave } from "../SaveGame";
import { borderingGame } from "./AcquisitionFixtures";
import { copyOfficialGame } from "./OfficialScenarioExecutionFixtures";
import { runMonths } from "./SimulationTestHelpers";
import { competitorRoute, createGame } from "./Simulator";

function pittsburghPurchase() {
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
  return { game, targetId, quote, action, bought };
}

it("municipal saves allow only absent or zero entitlement meters before and after purchase", () => {
  const { game, bought } = pittsburghPurchase();
  for (const state of [game, bought]) {
    const save = serializeSave(copyOfficialGame(state));
    const load = () => parseSave(JSON.parse(JSON.stringify(save)));
    expect(load()).not.toBeNull();
    const now = currentTick(save.game)!;
    const forecast = save.game.timeline.at(-1)!;
    expect(forecast.minute).toBeGreaterThan(now.minute);
    for (const tick of [now, forecast]) {
      for (const meter of [
        "entitlementImportedW",
        "entitlementImportCapacityW",
      ] as const) {
        expect(tick[meter]).toBeUndefined();
        for (const value of [-1, 1, "0", null]) {
          Object.assign(tick, { [meter]: value });
          expect(load() && { meter, value, minute: tick.minute }).toBeNull();
        }
        tick[meter] = 0;
        expect(load()).not.toBeNull();
      }
    }
  }
});

it("municipal saves reject contract readings before and after purchase", () => {
  const { game, bought } = pittsburghPurchase();
  const accepted: unknown[] = [];
  for (const [phase, state] of Object.entries({
    before: game,
    after: bought,
  })) {
    const save: ReturnType<typeof serializeSave> = JSON.parse(
      JSON.stringify(serializeSave(state)),
    );
    expect(parseSave(save)).not.toBeNull();
    const { timeline } = save.game;
    const now = currentTick(save.game)!;
    const forecast = timeline.at(-1)!;
    expect(forecast.minute).toBeGreaterThan(now.minute);
    for (const tick of new Set([timeline[0], now, forecast])) {
      // Keep a real spot-export control so the generic export bound permits 1 W.
      const exportedW = tick.exportedW;
      tick.exportedW = Math.max(1, exportedW ?? 0);
      expect(parseSave(save)).not.toBeNull();
      const probe = (field: keyof typeof tick, values: unknown[]) => {
        expect(tick[field]).toBeUndefined();
        // Inject after decoding so NaN and Infinity never become JSON null.
        for (const value of values) {
          Object.assign(tick, { [field]: value });
          if (parseSave(save))
            accepted.push({ phase, minute: tick.minute, field, value });
          delete tick[field];
        }
      };
      for (const field of [
        "entitlementImportedW",
        "entitlementImportCapacityW",
        "agreementUnusedExpenses",
        "agreementExportedW",
      ] as const) {
        probe(field, [-1, 1, "0", false, null, NaN, Infinity, [], {}]);
      }
      for (const field of [
        "agreementImportedW",
        "agreementAvailableMWh",
        "agreementUsefulMWh",
        "agreementPayments",
        "agreementUsefulValues",
        "agreementClosingExpenses",
      ] as const) {
        const key = field === "agreementClosingExpenses" ? "0" : "fake";
        probe(field, [
          { [key]: 1 },
          { [key]: 0 },
          null,
          [],
          false,
          0,
          "",
          new Date(0),
          new Map(),
          new Set(),
        ]);
      }
      tick.exportedW = exportedW;
    }
  }
  expect(accepted).toEqual([]);
});

it("resumes neutral municipal contract readings with unchanged finances", () => {
  const { game, bought } = pittsburghPurchase();
  for (const state of [game, bought]) {
    const save = serializeSave(copyOfficialGame(state));
    const load = () => parseSave(JSON.parse(JSON.stringify(save)))!.game;
    const clean = copyOfficialGame(load());
    for (const tick of save.game.timeline) {
      Object.assign(tick, {
        entitlementImportedW: 0,
        entitlementImportCapacityW: 0,
        agreementImportedW: {},
        agreementAvailableMWh: {},
        agreementUsefulMWh: {},
        agreementPayments: {},
        agreementUsefulValues: {},
        agreementUnusedExpenses: 0,
      });
    }
    expect(load().utilityExpansion).toEqual(clean.utilityExpansion);
    for (const tick of save.game.timeline) {
      tick.agreementClosingExpenses = Object.create(null);
      if (tick.exportedW !== undefined) tick.agreementExportedW = 0;
    }
    expect(parseSave(save)).not.toBeNull();
    const neutral = copyOfficialGame(load());
    for (const resumed of [clean, neutral]) {
      runMonths(resumed, 1);
      expect(
        parseSave(JSON.parse(JSON.stringify(serializeSave(resumed)))),
      ).not.toBeNull();
    }
    expect(currentTick(neutral)!.cash).toBe(currentTick(clean)!.cash);
    expect(currentTick(neutral)!.netWorth).toBe(currentTick(clean)!.netWorth);
    expect(neutral.utilityExpansion?.loans).toEqual(
      clean.utilityExpansion?.loans,
    );
  }
});

it("adds a Pittsburgh neighbor's plants, customers and debt only when the utility is purchased", () => {
  const { game, targetId, quote, action, bought } = pittsburghPurchase();
  expect(ownedUtility(bought, targetId)).toBe(true);
  expect(quote.facilities.length).toBeGreaterThan(0);
  const transferred = bought.facilities.filter((f) =>
    quote.facilities.some(
      (asset) => asset.startingAssetId === f.startingAssetId,
    ),
  );
  expect(transferred).toHaveLength(quote.facilities.length);
  expect(bought.facilities).toHaveLength(
    game.facilities.length + transferred.length,
  );
  const afterViews = regionalMapViews(bought);
  const market = acquisitionMarketFor(game)!;
  const seller = market.competitors.find(({ id }) => id === targetId)!;
  const index = marketPriceIndex(game, market);
  expect(quote.equityPrice).toBeCloseTo(
    seller.equityPrice * index +
      transferred.reduce(
        (sum, facility) => sum + facilityCashBack(facility, game.date.minute),
        0,
      ),
    5,
  );
  expect(quote.networkInitialValue).toBeCloseTo(
    (seller.equityPrice + seller.assumedDebt) * index,
    5,
  );
  const forgedBeforePurchase = copyOfficialGame(game);
  forgedBeforePurchase.facilities.push(transferred[0]);
  expect(validUtilityExpansion(forgedBeforePurchase)).toBe(false);
  for (const facility of transferred) {
    expect(facility.tileId).toBeDefined();
    expect(
      afterViews.find(({ tile }) => tile.id === facility.tileId),
    ).toMatchObject({
      owned: true,
      operatingFacility: { id: facility.id },
    });
  }
  expect(currentTick(bought)!.entitlementImportCapacityW).toBeUndefined();
  const forecast = bought.timeline.at(-1)!;
  expect(forecast.agreementImportedW).toBeUndefined();
  expect(forecast.agreementAvailableMWh).toBeUndefined();
  expect(forecast.agreementUsefulMWh).toBeUndefined();
  expect(forecast.agreementPayments).toBeUndefined();
  expect(forecast.agreementUsefulValues).toBeUndefined();
  expect(forecast.agreementUnusedExpenses).toBeUndefined();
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
  expect(restored?.game.facilities).toEqual(bought.facilities);
  const sold = copyOfficialGame(
    reducer(bought, sellFacility(transferred[0].id)),
  );
  expect(
    regionalMapViews(sold).find(
      ({ tile }) => tile.id === transferred[0].tileId,
    ),
  ).toMatchObject({
    owned: true,
    buildSite: true,
  });
  expect(
    parseSave(JSON.parse(JSON.stringify(serializeSave(sold)))),
  ).not.toBeNull();
  const forged = copyOfficialGame(bought);
  forged.utilityExpansion!.acquisitions[0].transferredCustomers++;
  expect(validUtilityExpansion(forged)).toBe(false);
  const resumed = copyOfficialGame(restored!.game);
  expect(quote.networkOMPerMonth).toBeGreaterThan(0);
  runMonths(resumed, 1);
  expect(resumed.utilityExpansion!.loans[0].loanAmountLeft).toBeLessThan(
    quote.assumedDebt,
  );
  expect(
    parseSave(JSON.parse(JSON.stringify(serializeSave(resumed)))),
  ).toBeTruthy();
});

it("scales accounts and network costs to Delhi's neighboring populations", () => {
  const opening = createGame({ scenarioId: 115, seed: 931 });
  const utilities = acquisitionMarketFor(opening)!.competitors;
  const large = utilities.find(({ town }) => town === "Meerut")!;
  const small = utilities.find(({ town }) => town === "Sonipat")!;
  expect(large.customers).toBeGreaterThan(250000);
  expect(large.customers).toBeLessThan(400000);
  expect(small.customers).toBeGreaterThan(40000);
  expect(small.customers).toBeLessThan(100000);
  expect(large.equityPrice).toBeGreaterThan(small.equityPrice);
  expect(large.annualNetworkOM).toBeGreaterThan(small.annualNetworkOM);
  expect(
    acquisitionMarketFor({ ...opening, municipalUtilities: undefined }),
  ).toBeUndefined();
});

it("retains a municipal purchase when resuming a Legacy company", () => {
  const options = { scenarioId: 117, seed: 611 };
  const opening = createGame(options);
  const targetId = regionalMapViews(opening).find(
    ({ acquisitionId }) =>
      acquisitionId && competitorRoute(opening, acquisitionId),
  )!.acquisitionId!;
  const game = borderingGame([targetId], { ...options, cash: 1e12 });
  const quote = acquisitionQuote(game, targetId)!;
  const bought = reducer(
    game,
    acquireUtility({ targetId, financed: false, quoteKey: quote.quoteKey }),
  );
  expect(ownedUtility(bought, targetId)).toBe(true);
  const restored = parseSave(JSON.parse(JSON.stringify(serializeSave(bought))));
  expect(restored?.game.utilityExpansion).toEqual(bought.utilityExpansion);
});

it("preserves a completed mod retention deadline through a later municipal purchase and resume", () => {
  const scenario = modScenario(
    modPackage({
      baseScenarioId: 103,
      seed: 12345,
      officialArcs: [],
      scenario: { durationMonths: 6 },
      objectives: [
        {
          id: "early",
          label: "Keep customers",
          metric: "customerRetention",
          deadlineMonth: 3,
          minRetainedShare: 1,
        },
      ],
    }),
  );
  const options = { scenarioId: scenario.id, scenario, seed: 12345 };
  const opening = createGame(options);
  const targetId = regionalMapViews(opening).find(
    ({ acquisitionId }) =>
      acquisitionId && competitorRoute(opening, acquisitionId),
  )!.acquisitionId!;
  const game = borderingGame([targetId], { ...options, cash: 1e12 });
  runMonths(game, 3 - game.date.monthsElapsed);
  const completed = gameObjectiveResults(game).find(
    ({ id }) => id === "early",
  )!;
  expect(completed.status).toBe("completed");
  const observations = game.objectiveProgress!.entries.find(
    ({ id }) => id === "early",
  )!.observations;
  const quote = acquisitionQuote(game, targetId)!;
  const bought = reducer(
    game,
    acquireUtility({ targetId, financed: true, quoteKey: quote.quoteKey }),
  );
  expect(ownedUtility(bought, targetId)).toBe(true);
  expect(gameObjectiveResults(bought).find(({ id }) => id === "early")).toEqual(
    completed,
  );
  expect(
    bought.objectiveProgress!.entries.find(({ id }) => id === "early")!
      .observations,
  ).toEqual(observations);
  const restored = parseSave(JSON.parse(JSON.stringify(serializeSave(bought))));
  expect(restored).not.toBeNull();
  expect(
    gameObjectiveResults(restored!.game).find(({ id }) => id === "early"),
  ).toEqual(completed);
});

it("keeps absorbed Delhi parcels on resume and rejects duplicate or foreign IDs", () => {
  const game = createGame({ scenarioId: 115, seed: 931 });
  const wire = JSON.parse(JSON.stringify(serializeSave(game)));
  const ids = wire.game.municipalUtilities;
  expect(ids.excludedTownIds).toContain("mun-1271951");
  expect(parseSave(wire)?.game.municipalUtilities).toEqual(ids);
  for (const invalid of [
    {
      ...ids,
      excludedTownIds: [ids.excludedTownIds[0], ids.excludedTownIds[0]],
    },
    { ...ids, excludedTownIds: ["mun-unknown"] },
    { ...ids, openingTiles: ["frontier:999:999"] },
  ]) {
    expect(
      validUtilityExpansion({ ...game, municipalUtilities: invalid }),
    ).toBe(false);
  }
});

it("keeps an acquired municipal fleet and its separately purchased regional power contract through save/resume", () => {
  const { bought, targetId } = pittsburghPurchase();
  const corridorId = "pjm-miso-upgrade";
  let game = cloneDeep(
    reducer(bought, buildTransmissionLine({ corridorId, financed: false })),
  );
  const line = game.transmission!.lines[0];
  expect(line?.corridorId).toBe(corridorId);
  // Settle the actual construction months so the acquired network's debt amortizes on the
  // same clock. A synthetic date jump would rightly be rejected by the save validator.
  runMonths(
    game,
    Math.ceil(
      (regionalLineCommissionMinute(game, line) - game.date.minute) /
        MINUTES_PER_MONTH,
    ),
  );
  expect(game.transmission!.lines[0].yearsToBuildLeft).toBe(0);
  expect(validUtilityExpansion(game)).toBe(true);
  const quote = powerAgreementQuote(game, `regional:${corridorId}:firm`)!;
  expect(quote).toBeDefined();
  game = cloneDeep(
    reducer(
      game,
      acceptPowerAgreement({
        blockId: quote.id,
        durationYears: quote.durationYears,
        quoteKey: quote.quoteKey,
      }),
    ),
  );
  runMonths(game, 2);
  expect(ownedUtility(game, targetId)).toBe(true);
  expect(game.transmission!.agreementAccounts?.length).toBeGreaterThan(0);
  expect(validUtilityExpansion(game)).toBe(true);
  expect(validPowerAgreements(game)).toBe(true);
  const resumed = parseSave(serializeSave(game))?.game;
  expect(resumed?.utilityExpansion).toEqual(game.utilityExpansion);
  expect(resumed?.transmission).toEqual(game.transmission);
}, 30000);

it("judges months before a municipal purchase against the customers the company had then", () => {
  const options = { scenarioId: 106, seed: 12345 };
  const opening = createGame(options);
  const targetId = regionalMapViews(opening).find(
    ({ acquisitionId }) =>
      acquisitionId && competitorRoute(opening, acquisitionId),
  )!.acquisitionId!;
  const game = borderingGame([targetId], { ...options, cash: 1e12 });
  runMonths(game, 3);
  const retention = (state: typeof game) =>
    gameObjectiveResults(state).find(
      ({ objective }) => objective.metric === "customerRetention",
    )!;
  const before = retention(game);
  const earlier = game.objectiveProgress!.entries.find(
    ({ id }) => id === before.id,
  )!.observations;
  expect(earlier.length).toBeGreaterThan(0);
  const quote = acquisitionQuote(game, targetId)!;
  // The town is large enough that a rewritten benchmark would read as a loss.
  expect(quote.customers / currentTick(game)!.customers).toBeGreaterThan(0.5);
  const bought = copyOfficialGame(
    reducer(
      game,
      acquireUtility({ targetId, financed: false, quoteKey: quote.quoteKey }),
    ),
  );
  expect(retention(bought)).toEqual(before);
  expect(
    bought.objectiveProgress!.entries.find(({ id }) => id === before.id)!
      .observations,
  ).toEqual(earlier);

  runMonths(bought, 1);
  const after = retention(bought);
  expect(after.status).toBe("inProgress");
  expect(after.observed).toBeGreaterThan(0.99);
  // The month that closed after the purchase counts the town on both sides.
  const [, customers, baseline] = bought
    .objectiveProgress!.entries.find(({ id }) => id === before.id)!
    .observations.at(-1)!;
  expect(customers).toBeGreaterThan(earlier.at(-1)![1]! + quote.customers - 1);
  expect(baseline).toBeCloseTo(earlier.at(-1)![2]! + quote.customers, 6);
  const restored = parseSave(JSON.parse(JSON.stringify(serializeSave(bought))));
  expect(restored).not.toBeNull();
  expect(retention(restored!.game)).toEqual(after);
});

it("keeps a town's running plants online when it is bought at midday", () => {
  const options = { scenarioId: 115, seed: 931 };
  const targetId = regionalMapViews(createGame(options)).find(
    ({ tile }) => tile.city?.name === "Meerut",
  )!.acquisitionId!;
  const game = copyOfficialGame(
    borderingGame([targetId], { ...options, cash: 1e13 }),
  );
  // Noon in the first month, when a coal plant restarting from zero cannot catch up.
  for (let i = 0; i < 48; i++) tickState(game);
  const shortTicks = (state: typeof game) => {
    let short = 0;
    for (let i = 0; i < 24; i++) {
      tickState(state);
      const now = currentTick(state)!;
      if (now.supplyW < now.demandW) short++;
    }
    return short;
  };
  expect(shortTicks(copyOfficialGame(game))).toBe(0);
  const quote = acquisitionQuote(game, targetId)!;
  expect(quote.facilities.map(({ name }) => name)).toContain("Coal");
  const bought = copyOfficialGame(
    reducer(
      game,
      acquireUtility({ targetId, financed: true, quoteKey: quote.quoteKey }),
    ),
  );
  expect(parseSave(serializeSave(bought))).not.toBeNull();
  // Verify the load still distinguishes an online transfer from a cold restart.
  const cold = copyOfficialGame(bought);
  for (const facility of cold.facilities)
    if (!game.facilities.some((f) => f.id === facility.id))
      facility.currentW = 0;
  expect(shortTicks(cold)).toBeGreaterThan(0);
  expect(shortTicks(bought)).toBe(0);
});

it.each([
  { name: "Coal", months: 96, seller: "mun-1263214" },
  { name: "Wind", months: 72, seller: "mun-1275120" },
])(
  "resumes a paid retrofit on municipal $name bought after inflation",
  ({ name, months, seller }) => {
    const options = { scenarioId: 115, seed: 931 };
    const targetId = regionalMapViews(createGame(options)).find(
      ({ acquisitionId }) => acquisitionId === seller,
    )!.acquisitionId!;
    const game = borderingGame([targetId], { ...options, cash: 1e13 });
    const quote = acquisitionQuote(game, targetId)!;
    const bought = copyOfficialGame(
      reducer(
        game,
        acquireUtility({ targetId, financed: true, quoteKey: quote.quoteKey }),
      ),
    );
    runMonths(bought, months);
    const plant = bought.facilities.find(
      (f) =>
        f.name === name &&
        f.minuteCreated === game.date.minute &&
        f.minuteCreated > 0,
    )!;
    const quotedCost = retrofitCost(plant, bought)!;
    expect(quotedCost).toBeGreaterThan(0);
    expect(
      parseSave(JSON.parse(JSON.stringify(serializeSave(bought)))),
    ).not.toBeNull();
    const started = reducer(
      bought,
      renewFacility({ facilityId: plant.id, quotedCost }),
    );
    const saved = JSON.parse(
      JSON.stringify(serializeSave(started)),
    ) as ReturnType<typeof serializeSave>;
    const pending = saved.game.facilities.find(
      (f) => f.id === plant.id,
    )!.upgradeInProgress!;
    expect(pending).toMatchObject({ upgrade: "renewal", cost: quotedCost });
    expect(
      parseSave(saved)?.game.facilities.find((f) => f.id === plant.id)
        ?.upgradeInProgress,
    ).toEqual(pending);
    pending.cost++;
    expect(parseSave(saved) === null).toBe(true);
  },
);
