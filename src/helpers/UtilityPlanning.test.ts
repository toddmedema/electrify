import { createGame } from "../testing/Simulator";
import { ACROSS_THE_VALLEY_MARKET } from "../data/UtilityExpansion";
import { borderingGame } from "../testing/AcquisitionFixtures";
import { networkAnnualOM } from "./UtilityMarket";
import { acquisitionQuote, transferUtility, utilityOffer } from "./Expansion";
import { utilityPlanning, utilityServiceGap } from "./UtilityPlanning";
import { selectProjection } from "./Projection";
import { currentTick } from "./GameSelectors";
import { getDateFromMinute, MINUTES_PER_MONTH } from "./DateTime";

const sellers = ACROSS_THE_VALLEY_MARKET.competitors.filter(
  ({ tieCorridorId }) => tieCorridorId,
);

it("shows executable dated offers without a wire and rejects forged terms without mutation", () => {
  const game = createGame({
    scenarioId: 116,
    difficulty: "Employee",
    seed: 12345,
  });
  // Terms are public from the start; buying also needs land that borders the seller.
  const wired = borderingGame(sellers.map(({ id }) => id));
  const before = JSON.stringify(game);
  const beforeWired = JSON.stringify(wired);
  expect(sellers.map(({ id }) => id)).toEqual([
    "valley-electric",
    "ridge-electric",
  ]);
  for (const target of sellers) {
    const offer = utilityOffer(game, target.id)!;
    expect(offer.equityPrice).toBeGreaterThan(0);
    expect(offer.assumedDebt).toBe(target.assumedDebt);
    expect(offer.facilities).toHaveLength(3);
    expect(offer.contracts.length).toBeGreaterThan(0);
    expect(acquisitionQuote(game, target.id)).toBeUndefined();
    const current = utilityOffer(wired, target.id)!;
    expect(acquisitionQuote(wired, target.id)).toMatchObject({
      targetId: target.id,
      equityPrice: current.equityPrice,
      assumedDebt: current.assumedDebt,
    });
    expect(
      transferUtility(wired, {
        targetId: target.id,
        financed: true,
        quoteKey: "not-an-executable-offer",
      }),
    ).toBe(false);
  }
  expect(utilityOffer(game, "toString")).toBeUndefined();
  expect(JSON.stringify(game)).toBe(before);
  expect(JSON.stringify(wired)).toBe(beforeWired);
});

it("quotes reference lead times by difficulty and shows only owned or deliberately reviewed supply", () => {
  const easy = createGame({
    scenarioId: 116,
    difficulty: "Employee",
    seed: 12345,
  });
  const expert = createGame({
    scenarioId: 116,
    difficulty: "CEO",
    seed: 12345,
  });
  expect(utilityPlanning(easy)?.buildMonths).toBe(12);
  expect(utilityPlanning(expert)?.buildMonths).toBe(39);
  expect(
    utilityPlanning(easy)?.supplyChanges.map((change) => [
      change.utility,
      change.year,
    ]),
  ).toEqual([
    ["Champlain Electric", 2020],
    ["Champlain Electric", 2025],
  ]);
  const prospective = utilityPlanning(expert, undefined, "valley-electric")!;
  expect(
    prospective.supplyChanges.find(
      (change) => change.utility === "Valley Electric" && change.year === 2017,
    )?.startMonth,
  ).toBe(105);
  const common = prospective.supplyChanges.find(
    (change) => change.utility === "Champlain Electric" && change.year === 2020,
  )!;
  expect(
    common.contracts.find((source) => source.id === "champlain-nuclear")
      ?.nominalW,
  ).toBe(0);
  expect(
    common.contracts.find((source) => source.id === "champlain-quebec")
      ?.nominalW,
  ).toBe(60e6);
  easy.date = getDateFromMinute(180 * MINUTES_PER_MONTH, 2005);
  expect(utilityPlanning(easy)?.supplyChanges).toMatchObject([
    { year: 2025, contracts: [{ id: "champlain-quebec", nominalW: 0 }] },
  ]);
});

it("bases customer and peak-demand guidance on the real tariff-sensitive forecast", () => {
  const fair = createGame({
    scenarioId: 116,
    difficulty: "Employee",
    seed: 12345,
  });
  const cheap = createGame({
    scenarioId: 116,
    difficulty: "Employee",
    seed: 12345,
    dollarsPerkWh: 0.08,
  });
  const fairPlan = utilityPlanning(
    fair,
    selectProjection(fair, currentTick(fair)!),
  )!;
  const cheapPlan = utilityPlanning(
    cheap,
    selectProjection(cheap, currentTick(cheap)!),
  )!;
  expect(cheapPlan.nextCustomers).toBeGreaterThan(fairPlan.nextCustomers!);
  expect(cheapPlan.nextPeakW).toBeGreaterThan(fairPlan.nextPeakW!);
  expect(cheapPlan.gap).toBeDefined();
});

it("funds routine network maintenance, renewal and customer growth without erasing inherited costs", () => {
  const utilityNetworkAnnualOM = (utilities: string[], customers: number) =>
    networkAnnualOM(ACROSS_THE_VALLEY_MARKET, utilities, customers);
  expect(utilityNetworkAnnualOM(["champlain"], 90000)).toBe(40e6);
  expect(utilityNetworkAnnualOM(["champlain"], 180000)).toBe(80e6);
  expect(utilityNetworkAnnualOM(["champlain"], 45000)).toBe(40e6);
  expect(utilityNetworkAnnualOM(["champlain", "valley-electric"], 249000)).toBe(
    85e6,
  );
  expect(utilityNetworkAnnualOM(["champlain", "ridge-electric"], 140000)).toBe(
    55e6,
  );
});

it("warns through the scored term and includes later supply risks only after Keep playing", () => {
  const game = createGame({
    scenarioId: 116,
    difficulty: "Employee",
    seed: 12345,
  });
  const projection = selectProjection(game, currentTick(game)!);
  const row = projection.financeProjected[0];
  const december = {
    ...row,
    year: 2024,
    month: 12,
    demandWh: 100,
    supplyWh: 96,
  };
  const january = { ...row, year: 2025, month: 1, demandWh: 100, supplyWh: 94 };
  const future = { ...projection, financeProjected: [december, january] };
  expect(utilityServiceGap(game, future)).toBeUndefined();
  expect(
    utilityServiceGap(game, {
      ...future,
      financeProjected: [{ ...december, supplyWh: 94 }, january],
    }),
  ).toMatchObject({ year: 2024, month: 12 });
  game.date = getDateFromMinute(240 * MINUTES_PER_MONTH, game.startingYear);
  expect(utilityServiceGap(game, future)).toBe(january);
});
