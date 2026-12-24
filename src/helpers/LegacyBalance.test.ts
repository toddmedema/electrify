import { getCostTableDeflator } from "../data/Economy";
import { acquisitionMarketFor } from "./UtilityMarket";
import { validTransmissionLine } from "../SaveGame";
import { accessContextForGame, corridorsForGame } from "../data/IntertieAccess";
import { ordinaryTileConnectionPrice } from "./Territories";
import { validTerritoryPurchasePrices } from "./TerritoryValidation";
import { createGame } from "../testing/Simulator";
import { regionalMapViews } from "./RegionalMap";
import { regionalConnectionQuotes } from "./RegionalConnections";
import { goldenGateCrossing } from "../components/base/MapLandmarks";
import { terrainLabel } from "../data/TerrainLabels";
import { LEGACY_SCENARIOS } from "../data/LegacyCampaign";
import { getLegacyBuildBounds } from "../data/LegacyEra";
import { getHydroInventoryKey } from "../data/HydroSites";
import { policyAllowedForGame } from "./Policies";
import { regionalContractEndMinute } from "./RegionalPowerContracts";
import { needsObjectiveEnergyMeters } from "./ScenarioRules";
import type { GameType, ScenarioType } from "../Types";
import {
  EMPTY_HISTORY,
  getDateFromMinute,
  MINUTES_PER_MONTH,
} from "./DateTime";
import { computeScoreBreakdown } from "./Scoring";
import { DEFAULT_CUSTOM_SCENARIO } from "../data/Scenarios";

const opening = () =>
  createGame({ scenarioId: 117, seed: 611, difficulty: "Manager" });
test("First Light can afford a line from its opening budget", () => {
  const game = opening();
  const prices = [...regionalConnectionQuotes(game).values()].map(
    (q) => q.price,
  );
  expect(Math.min(...prices)).toBeLessThan(game.campaign!.openingCash / 2);
});
test("a feeder costs more as the grid grows and retains its historical quote", () => {
  const game = opening();
  const later = {
    ...game,
    scenarioId: 121,
    date: getDateFromMinute(86 * 12 * MINUTES_PER_MONTH, 1882),
  };
  const price = (minute: number) =>
    ordinaryTileConnectionPrice(later, minute, "plains", 2);
  expect(price(0)).toBe(ordinaryTileConnectionPrice(game, 0, "plains", 2));
  expect(price(later.date.minute)).toBeGreaterThan(price(0));
  const line = corridorsForGame(later)[0];
  const modern = corridorsForGame({
    ...later,
    scenarioId: 124,
    date: { year: 2023 },
  }).find((c) => c.id === line.id)!;
  expect(line.buildCost).toBeGreaterThan(0);
  expect(line.buildCost).toBeLessThan(modern.buildCost);
  expect(line.capacityW).toBe(modern.capacityW);
  const receipt = {
    ...line,
    id: 1,
    corridorId: line.id,
    minuteCreated: later.date.minute,
    yearsToBuildLeft: 0,
    financed: false,
    loanAmountLeft: 0,
    loanMonthlyPayment: 0,
    interestRate: 0,
    currentFlowW: 0,
  };
  const context = accessContextForGame({ ...later, scenarioId: 124 });
  expect(validTransmissionLine(receipt, context, 1882)).toBe(true);
  expect(
    validTransmissionLine(
      { ...receipt, buildCost: line.buildCost + 1000 },
      context,
      1882,
    ),
  ).toBe(false);
});
test("San Francisco starts small and grows by one or two city tiles per CEO", () => {
  const game = opening();
  let count = 0;
  for (const scenario of LEGACY_SCENARIOS) {
    const current = regionalMapViews({
      ...game,
      scenarioId: scenario.id,
    }).filter(({ tile }) => tile.terrain === "city").length;
    expect(current - count).toBeGreaterThanOrEqual(1);
    expect(current - count).toBeLessThanOrEqual(2);
    count = current;
  }
});
test("a previously acquired town stays on the map before its scheduled appearance", () => {
  const game = opening();
  const town = acquisitionMarketFor({
    ...game,
    scenarioId: 118,
  })!.competitors.find(
    (c) => !acquisitionMarketFor(game)!.competitors.some((a) => a.id === c.id),
  )!;
  const inherited = {
    ...game,
    utilityExpansion: {
      networkAssets: [],
      loans: [],
      acquisitions: [
        {
          targetId: town.id,
          minute: 0,
          financed: false,
          transferredCustomers: town.customers,
        },
      ],
    },
  };
  expect(
    regionalMapViews(inherited).find(
      (view) => view.tile.city?.name === town.town,
    )?.owned,
  ).toBe(true);
  expect(
    regionalMapViews(game).some((view) => view.tile.city?.name === town.town),
  ).toBe(false);
});
test("the crossing stays reserved and unnamed until 1937", () => {
  const game = opening();
  for (const year of [1936, 1937]) {
    const views = regionalMapViews({
      ...game,
      scenarioId: 119,
      date: getDateFromMinute((year - 1882) * 12 * MINUTES_PER_MONTH, 1882),
    });
    const gate = views.find(({ tile }) => tile.q === 0 && tile.r === -1)!;
    expect(gate.reserved).toBe(true);
    expect(Boolean(goldenGateCrossing(views.map((v) => v.tile)))).toBe(
      year >= 1937,
    );
    expect(terrainLabel(gate.tile)).toBe(
      year >= 1937 ? "Golden Gate Bridge" : "Ocean",
    );
  }
});
test("supplying the first GWh counts toward service and missed demand hurts", () => {
  const score = (demandWh: number) =>
    computeScoreBreakdown(
      LEGACY_SCENARIOS[0],
      { ...EMPTY_HISTORY, supplyWh: 1e9, demandWh },
      0,
    ).service!;
  expect(score(1e9)).toBeGreaterThan(0);
  expect(score(1.5e9)).toBeLessThan(0);
});
test("the inherited steam unit covers opening load but needs help for the first growth wave", () => {
  const game = opening();
  const peakW = game.campaign!.peakMW * 1e6;
  expect(game.facilities[0].peakW).toBeGreaterThan(peakW);
  expect(game.facilities[0].peakW).toBeLessThan(peakW * 1.35);
});
test("towns go on sale with each CEO, starting with the peninsula", () => {
  const game = opening();
  const forSale = LEGACY_SCENARIOS.map(
    ({ id }) => acquisitionMarketFor({ ...game, scenarioId: id })!.competitors,
  );
  expect(forSale.map((towns) => towns.length)).toEqual([
    1, 2, 3, 4, 5, 6, 7, 9, 11,
  ]);
  expect(forSale[0][0].town).toBe("Sunnyvale");
});
test("each term keeps its own score scale", () => {
  const row = {
    ...EMPTY_HISTORY,
    supplyWh: 300e9,
    demandWh: 330e9,
    netWorth: 3e8,
    kgco2e: 2e8,
  };
  expect(
    LEGACY_SCENARIOS.map((scenario) => {
      const { service, financial, environmental } = computeScoreBreakdown(
        scenario,
        row,
        0,
      );
      return [service, financial, environmental];
    }),
  ).toEqual([
    [150, 2000, -20],
    [60, 600, -40],
    [40, 400, -40],
    [20, 300, -20],
    [12, 200, -20],
    [6, 100, -20],
    [3, 60, -20],
    [1, 15, -10],
    [0, 3, -4],
  ]);
});
test("receipts at the general price load only for runs started before season 4", () => {
  const game = opening();
  const [{ purchases }] = regionalConnectionQuotes(game).values();
  const terrain = new Map(
    regionalMapViews(game).map(({ tile }) => [tile.id, tile.terrain]),
  );
  const receipts = purchases.map((purchase) => ({
    ...purchase,
    minute: 0,
    // Original January quote, before the early feeder allowance.
    price: ordinaryTileConnectionPrice(
      { seed: game.seed, startingYear: 2005 },
      0,
      terrain.get(purchase.tileId)!,
      purchase.connectionDistance,
    ),
  }));
  const loads = (scoreVersionAtStart: number) =>
    validTerritoryPurchasePrices({
      ...game,
      scoreVersionAtStart,
      regionalConnections: receipts,
    });
  expect(loads(3)).toBe(true);
  expect(loads(4)).toBe(false);
});
test("a custom feeder uses the same dated grid as First Light", () => {
  const game = opening();
  const custom = {
    ...game,
    scenarioId: 999,
    customScenario: DEFAULT_CUSTOM_SCENARIO,
  };
  expect(ordinaryTileConnectionPrice(custom, 0, "plains", 2)).toBe(
    ordinaryTileConnectionPrice(game, 0, "plains", 2),
  );
  expect(
    ordinaryTileConnectionPrice(
      { ...game, startingYear: 2005 },
      0,
      "plains",
      2,
    ),
  ).toBe(3600000);
});
test("the same intertie is quoted and validated in order-year dollars across modes", () => {
  const game = {
    ...opening(),
    scenarioId: 121,
    date: getDateFromMinute(86 * 12 * MINUTES_PER_MONTH, 1882),
  };
  const custom = {
    ...game,
    scenarioId: 999,
    customScenario: DEFAULT_CUSTOM_SCENARIO,
  };
  const line = corridorsForGame(game)[0];
  const quote = (year: number) =>
    corridorsForGame({ ...custom, date: { year } }).find(
      (c) => c.id === line.id,
    )!;
  expect(quote(1968)).toEqual(line);
  expect(quote(2023)).toEqual(quote(2030));
  expect(quote(2022).buildCost).toBe(
    quote(2023).buildCost * getCostTableDeflator(2022),
  );
  const receipt = {
    ...line,
    id: 1,
    corridorId: line.id,
    minuteCreated: game.date.minute,
    yearsToBuildLeft: 0,
    financed: false,
    loanAmountLeft: 0,
    loanMonthlyPayment: 0,
    interestRate: 0,
    currentFlowW: 0,
  };
  const context = accessContextForGame(custom);
  expect(validTransmissionLine(receipt, context, 1882)).toBe(true);
  expect(
    validTransmissionLine({ ...receipt, minuteCreated: 0 }, context, 1882),
  ).toBe(false);
});
test("a small custom opening follows local network reach without borrowing a campaign identity", () => {
  const game = opening();
  const small = {
    ...game,
    campaign: undefined,
    scenarioId: 999,
    customScenario: {
      ...DEFAULT_CUSTOM_SCENARIO,
      startingYear: 1882,
      startingCustomers: 100,
    },
  };
  expect(acquisitionMarketFor(small)!.competitors.map((t) => t.town)).toEqual([
    "Sunnyvale",
  ]);
  const larger = {
    ...small,
    customScenario: { ...small.customScenario, startingCustomers: 100000 },
  };
  expect(acquisitionMarketFor(larger)!.competitors.length).toBeGreaterThan(1);
  const inland = createGame({ scenarioId: 102, seed: 611 });
  const town = acquisitionMarketFor({
    ...small,
    location: inland.location,
    municipalUtilities: inland.municipalUtilities,
  })!.competitors;
  expect(town).toHaveLength(1);
  expect(town[0].town).not.toBe("Sunnyvale");
});
test("a term's special treatment comes from its scenario data, not its id", () => {
  const first = LEGACY_SCENARIOS[0];
  const authored = { ...first };
  delete first.scoreScale;
  try {
    // An unused seed, so no board or market is cached from the authored data.
    const game = createGame({
      scenarioId: 117,
      seed: 4117,
      difficulty: "Manager",
    });
    expect(acquisitionMarketFor(game)!.competitors).toHaveLength(1);
    // The standard investor rules: one point per TWh.
    expect(
      computeScoreBreakdown(first, { ...EMPTY_HISTORY, supplyWh: 1e12 }, 0),
    ).toHaveProperty("service", 1);
  } finally {
    Object.assign(first, authored);
  }
});

// Each row takes one field off a term and reads what the simulation then does.
test.each<
  [keyof ScenarioType, number, (game: GameType) => unknown, unknown, unknown]
>([
  [
    "periodTechnology",
    117,
    (game) => getLegacyBuildBounds(game)?.minW,
    50000,
    undefined,
  ],
  [
    "modeledPastWeather",
    117,
    (game) => game.timeline.some((tick) => tick.temperatureC !== 0),
    true,
    false,
  ],
  [
    "reforecastKeepsState",
    124,
    (game) => game.timeline[0].cash === LEGACY_SCENARIOS[7].cash,
    true,
    false,
  ],
  [
    "programOpeningYears",
    117,
    (game) => policyAllowedForGame(game, "efficiency", 0),
    false,
    true,
  ],
  [
    "companyRun",
    117,
    (game) => regionalContractEndMinute(game) / MINUTES_PER_MONTH,
    2160,
    240,
  ],
  [
    "openingCash",
    117,
    (game) => game.campaign!.openingCash < LEGACY_SCENARIOS[0].cash,
    true,
    false,
  ],
  [
    "recordsEnergyMeters",
    117,
    (game) => needsObjectiveEnergyMeters(game),
    true,
    false,
  ],
  ["hydroInventoryKey", 117, getHydroInventoryKey, "legacy-sierra", "SF"],
])("%s comes from a term's data", (field, id, read, authored, bare) => {
  const term = LEGACY_SCENARIOS.find((scenario) => scenario.id === id)!;
  const play = () =>
    read(createGame({ scenarioId: id, seed: 4120, difficulty: "Manager" }));
  expect(play()).toEqual(authored);
  const kept = { ...term };
  delete term[field];
  try {
    expect(play()).toEqual(bare);
  } finally {
    Object.assign(term, kept);
  }
});

test("moneyBasis comes from a term's data", () => {
  const term = LEGACY_SCENARIOS[0];
  // Saved goal evidence is tied to the money its goals are read in.
  const evidence = () =>
    createGame({ scenarioId: 117, seed: 4122, difficulty: "Manager" })
      .objectiveProgress!.rulesDigest;
  const authored = evidence();
  delete term.moneyBasis;
  try {
    expect(evidence()).not.toBe(authored);
  } finally {
    term.moneyBasis = "nominal";
  }
});

test("a custom game cannot inherit a term's score scale", () => {
  const custom = {
    ...DEFAULT_CUSTOM_SCENARIO,
    scoreScale: LEGACY_SCENARIOS[0].scoreScale,
  };
  const summary = { ...EMPTY_HISTORY, supplyWh: 1e12 };
  expect(computeScoreBreakdown(custom, summary, 0)).toEqual(
    computeScoreBreakdown(DEFAULT_CUSTOM_SCENARIO, summary, 0),
  );
});
test("edited opening wires cannot move the first municipal offer", () => {
  const game = opening();
  const edited = {
    ...game,
    municipalUtilities: {
      ...game.municipalUtilities!,
      openingTiles: game.municipalUtilities!.openingTiles.filter(
        (id) => id !== "frontier:0:5",
      ),
    },
  };
  expect(acquisitionMarketFor(edited)!.competitors[0].town).toBe("Sunnyvale");
});

test("a small 1980 custom utility keeps its opening survey as demand changes", () => {
  const scenario = {
    ...DEFAULT_CUSTOM_SCENARIO,
    startingYear: 1980,
    startingCustomers: 10000,
    facilities: [{ name: "Oil", fuel: "Oil" as const, peakW: 50e6 }],
  };
  const game = createGame({ scenarioId: scenario.id, scenario, seed: 611 });
  const offers = acquisitionMarketFor(game)!.competitors.map((t) => t.id);
  expect(offers).toHaveLength(5);
  const later = {
    ...game,
    date: getDateFromMinute(25 * 12 * MINUTES_PER_MONTH, 1980),
    customerMarketSize: 1e6,
  };
  expect(acquisitionMarketFor(later)!.competitors.map((t) => t.id)).toEqual(
    offers,
  );
  expect(regionalMapViews(later).map((v) => v.tile.id)).toEqual(
    regionalMapViews(game).map((v) => v.tile.id),
  );
});
