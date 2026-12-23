import cloneDeep from "lodash.clonedeep";
import { createGame } from "../testing/Simulator";
import reducer, { buildTransmissionLine } from "./Game";
import { currentTick } from "../helpers/GameSelectors";
import { powerAgreementQuote } from "../helpers/PowerAgreements";

import {
  connectionAgreements,
  validPowerAgreements,
  agreementMonthTopUp,
  acceptAgreement,
} from "../helpers/PowerAgreements";
import {
  agreementMarketFor,
  hasMinimumPurchaseCommitment,
  regionalContractEndMinute,
} from "../helpers/RegionalPowerContracts";
import { entitlementSources } from "../helpers/Expansion";
import { getScenario } from "../data/Scenarios";
import { legacyCompletedMonths } from "../helpers/LegacyCampaign";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../helpers/DateTime";
import { runMonths } from "../testing/SimulationTestHelpers";
import { acceptPowerAgreement } from "./GameActions";
import { togglePauseTransmissionLine, tickState } from "./Game";
import { parseSave, serializeSave } from "../SaveGame";
import { transmissionRatingW } from "../helpers/Transmission";

it("offers regional firm supply on an operating Californian intertie", () => {
  const game = createGame({ scenarioId: 100, seed: 61 });
  expect(
    powerAgreementQuote(game, "regional:california-north:firm"),
  ).toBeUndefined();
  const built = cloneDeep(
    reducer(
      game,
      buildTransmissionLine({
        corridorId: "california-north",
        financed: false,
      }),
    ),
  );
  expect(built.transmission!.lines[0]).toBeDefined();
  built.transmission!.lines[0].yearsToBuildLeft = 0;
  expect(
    powerAgreementQuote(built, "regional:california-north:firm"),
  ).toBeDefined();
  expect(currentTick(built)!.cash).toBeGreaterThan(0);
});

const corridorId = "california-north";
const block = (product: "firm" | "seasonal" | "takeOrPay") =>
  `regional:${corridorId}:${product}`;
function operating() {
  const initial = createGame({ scenarioId: 100, seed: 61 });
  const game = cloneDeep(
    reducer(initial, buildTransmissionLine({ corridorId, financed: false })),
  );
  expect(currentTick(game)!.cash).toBeGreaterThan(0);
  // Unit fixture: commission the real purchased project without stepping eighteen months.
  game.transmission!.lines[0].yearsToBuildLeft = 0;
  // Advance the date for a legitimate already-commissioned test fixture.
  const minute = 18 * MINUTES_PER_MONTH;
  game.date = getDateFromMinute(minute, game.startingYear);
  for (const tick of game.timeline) tick.minute += minute;
  game.objectiveProgress = undefined;
  return game;
}
function accepted(
  game: ReturnType<typeof operating>,
  product: "firm" | "seasonal" | "takeOrPay",
) {
  const quote = powerAgreementQuote(game, block(product))!;
  expect(quote).toBeDefined();
  return cloneDeep(
    reducer(
      game,
      acceptPowerAgreement({
        blockId: quote.id,
        durationYears: quote.durationYears,
        quoteKey: quote.quoteKey,
      }),
    ),
  );
}

it("offers distinct product tradeoffs and never overlaps contracts on one intertie", () => {
  const game = operating();
  const seasonal = powerAgreementQuote(game, block("seasonal"))!;
  const firm = powerAgreementQuote(game, block("firm"))!;
  const long = powerAgreementQuote(game, block("takeOrPay"))!;
  expect(seasonal.priceToday).toBeLessThan(firm.priceToday);
  expect(long.priceToday).toBeLessThan(firm.priceToday);
  expect(seasonal.minimumMWhPerMonth).toBe(0);
  expect(firm.minimumMWhPerMonth).toBeCloseTo(firm.maximumMWhPerMonth * 0.1);
  expect(long.minimumMWhPerMonth).toBeCloseTo(long.maximumMWhPerMonth * 0.7);
  expect(powerAgreementQuote(game, block("takeOrPay"), 1)).toBeUndefined();
  expect(long.durationYears).toBeGreaterThanOrEqual(3);
  expect(long.deliverableW).toBeLessThan(game.transmission!.lines[0].capacityW);
  const signed = accepted(game, "takeOrPay");
  expect(signed.transmission!.acceptedAgreements).toHaveLength(1);
  expect(powerAgreementQuote(signed, block("firm"))).toBeUndefined();
  expect(powerAgreementQuote(signed, block("seasonal"))).toBeUndefined();
  expect(
    acceptAgreement(signed, { blockId: firm.id, quoteKey: firm.quoteKey }),
  ).toBe(false);
  const pause = reducer(
    signed,
    togglePauseTransmissionLine(signed.transmission!.lines[0].id),
  );
  expect(pause.transmission!.lines[0].paused).toBeFalsy();
  const wrong = cloneDeep(signed);
  wrong.transmission!.acceptedAgreements![0].signingMarketPricePerMWh += 1;
  expect(validPowerAgreements(wrong)).toBe(false);
});

it("keeps interruptible supply out of unused firm reserve and shares physical line flow with spot", () => {
  const game = operating();
  const seasonal = accepted(game, "seasonal");
  const firm = accepted(game, "firm");
  const month = 24 * MINUTES_PER_MONTH;
  const capacities: { high: number; low: number }[] = [];
  for (const state of [seasonal, firm]) {
    const start = state.transmission!.acceptedAgreements![0].startMinute;
    const shift = start - state.date.minute;
    state.date = getDateFromMinute(start, state.startingYear);
    for (const tick of state.timeline) tick.minute += shift;
    const now = currentTick(state)!;
    const sources = entitlementSources(state, { ...now, minute: month });
    expect(sources).toHaveLength(1);
    expect(sources[0].firm).toBe(state === firm);
    const high = entitlementSources(state, {
      ...now,
      minute: 28 * MINUTES_PER_MONTH,
      temperatureC: 15,
      solarIrradianceWM2: 0,
    })[0].capacityW;
    const low = entitlementSources(state, {
      ...now,
      minute: 21 * MINUTES_PER_MONTH,
      temperatureC: 15,
      solarIrradianceWM2: 0,
    })[0].capacityW;
    capacities.push({ high, low });
    expect(sources[0].offer.lineId).toBe(
      `local:${state.transmission!.lines[0].id}`,
    );
    expect(sources[0].capacityW).toBeLessThanOrEqual(
      transmissionRatingW(state.transmission!.lines[0], now),
    );
    tickState(state);
    const current = currentTick(state)!;
    expect(current.importedW).toBeLessThanOrEqual(
      transmissionRatingW(state.transmission!.lines[0], current) + 0.1,
    );
    expect(
      Math.abs(state.transmission!.lines[0].currentFlowW),
    ).toBeLessThanOrEqual(
      transmissionRatingW(state.transmission!.lines[0], current) + 0.1,
    );
    expect(connectionAgreements(state, "regional-home")).toHaveLength(1);
  }
  expect(capacities[0].low).toBeLessThan(capacities[0].high);
  expect(capacities[1].low).toBeCloseTo(capacities[1].high, 5);
});

it("charges unused minimum for reserved firm and long-term supply", () => {
  const row = {
    month: 0,
    availableMWh: 100,
    usefulMWh: 20,
    payment: 2000,
    availableValue: 10000,
    usefulValue: 2000,
  };
  expect(agreementMonthTopUp(row, "seasonal")).toBe(0);
  expect(agreementMonthTopUp(row, "firm")).toBe(0);
  expect(
    agreementMonthTopUp({ ...row, usefulMWh: 0, usefulValue: 0 }, "firm"),
  ).toBe(1000);
  expect(agreementMonthTopUp(row, "takeOrPay")).toBe(5000);
  expect(agreementMonthTopUp(row)).toBe(5000);
  expect(
    agreementMonthTopUp({ ...row, usefulMWh: 5, usefulValue: 500 }, "firm"),
  ).toBe(500);
  expect(
    agreementMonthTopUp({ ...row, usefulMWh: 10, usefulValue: 1000 }, "firm"),
  ).toBe(0);
});

it("keeps a normal-budget agreement through monthly settlement and save/resume", () => {
  let game = createGame({ scenarioId: 100, seed: 61 });
  game = cloneDeep(
    reducer(game, buildTransmissionLine({ corridorId, financed: false })),
  );
  runMonths(game, 18);
  expect(game.transmission!.lines[0].yearsToBuildLeft).toBeLessThanOrEqual(0);
  expect(currentTick(game)!.cash).toBeGreaterThan(0);
  game = accepted(game, "takeOrPay");
  runMonths(game, 2);
  const account = game.transmission!.agreementAccounts!.find(
    (entry) => entry.agreementId === `${block("takeOrPay")}:0`,
  )!;
  expect(account.months.length).toBeGreaterThan(0);
  expect(account.months[0].payment).toBeGreaterThanOrEqual(
    account.months[0].usefulValue!,
  );
  expect(validPowerAgreements(game)).toBe(true);
  const resumed = parseSave(serializeSave(game))?.game;
  expect(resumed?.transmission?.acceptedAgreements).toEqual(
    game.transmission!.acceptedAgreements,
  );
  expect(resumed?.transmission?.agreementAccounts).toEqual(
    game.transmission!.agreementAccounts,
  );
  const tampered = cloneDeep(game);
  currentTick(tampered)!.entitlementImportedW = 1e12;
  expect(validPowerAgreements(tampered)).toBe(false);
  currentTick(tampered)!.entitlementImportedW =
    currentTick(game)!.entitlementImportedW;
  currentTick(tampered)!.agreementImportedW = { forged: 1 };
  expect(validPowerAgreements(tampered)).toBe(false);
}, 30000);

it("keeps old-layout games on their existing agreement catalog", () => {
  const older = operating();
  delete older.regionalContracts;
  expect(agreementMarketFor(older)).toBeUndefined();
  expect(powerAgreementQuote(older, block("seasonal"))).toBeUndefined();
});

it("protects inherited purchases from pause without a signed agreement", () => {
  const game = createGame({ scenarioId: 116, seed: 61 });
  const line = game.transmission!.lines[0];
  expect(game.transmission!.acceptedAgreements ?? []).toHaveLength(0);
  expect(hasMinimumPurchaseCommitment(game, corridorId)).toBe(false);
  expect(
    reducer(game, togglePauseTransmissionLine(line.id)).transmission!.lines[0]
      .paused,
  ).toBeFalsy();
});

it("rejects a paused inherited line when loading a regional save", () => {
  const game = createGame({ scenarioId: 116, seed: 61 });
  const saved = parseSave(serializeSave(game))!;
  expect(saved.game.transmission!.lines).toEqual(game.transmission!.lines);
  game.transmission!.lines[0].paused = true;
  expect(validPowerAgreements(game)).toBe(false);
  expect(parseSave(serializeSave(game))).toBeNull();
});

it("keeps the inherited minimum while Québec still supplies 60 MW", () => {
  const game = createGame({ scenarioId: 116, seed: 61 });
  game.date = getDateFromMinute(15 * 12 * MINUTES_PER_MONTH, game.startingYear);
  expect(connectionAgreements(game, "champlain")).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "champlain-nuclear", active: false }),
      expect.objectContaining({
        id: "champlain-quebec",
        active: true,
        nominalW: 60e6,
      }),
    ]),
  );
  expect(
    hasMinimumPurchaseCommitment(game, game.transmission!.lines[0].corridorId),
  ).toBe(true);
});

it("offers the standard intertie agreements alongside dated opening supply and spot power", () => {
  const game = createGame({ scenarioId: 116, seed: 61 });
  const corridor = "vt-champlain-regional";
  expect(game.transmission?.lines.map((line) => line.corridorId)).toEqual([
    corridor,
  ]);
  expect(game.transmission?.buyingRule).toBe("SHORTAGES");
  const offers = agreementMarketFor(game)!.agreementBlocks.filter((b) =>
    powerAgreementQuote(game, b.id),
  );
  expect(offers.map((b) => b.product)).toEqual([
    "seasonal",
    "firm",
    "takeOrPay",
  ]);
  expect(powerAgreementQuote(game, "valley-purchase")).toBeUndefined();
  const nuclear = (minute: number) =>
    connectionAgreements(game, "champlain", minute).find(
      (a) => a.id === "champlain-nuclear",
    )!;
  expect(nuclear(0).active).toBe(true);
  expect(nuclear(0).pricePerMWh).toBe(40);
  expect(nuclear(15 * 12 * MINUTES_PER_MONTH).active).toBe(false);
  const quote = powerAgreementQuote(game, offers[1].id)!;
  expect(
    acceptAgreement(game, { blockId: quote.id, quoteKey: quote.quoteKey }),
  ).toBe(true);
  tickState(game);
  expect(validPowerAgreements(game)).toBe(true);
  expect(parseSave(serializeSave(game))).toBeTruthy();
});

it("starts a scenario without acquisitions on its historical rate until the authored expiry", () => {
  const base = getScenario(100)!;
  const scenario = {
    ...base,
    id: 999,
    startingAgreements: {
      corridorId,
      purchases: [
        {
          id: "opening",
          name: "Opening supply",
          nominalW: 10e6,
          deliverability: 1,
          pricePerMWh: 123,
          indexedPrice: true as const,
          endYear: base.startingYear + 2,
        },
      ],
    },
  };
  const game = createGame({ scenarioId: scenario.id, scenario, seed: 61 });
  const home = agreementMarketFor(game)!.home.id;
  const end = 24 * MINUTES_PER_MONTH;
  expect(connectionAgreements(game, home, 0)[0]).toMatchObject({
    active: true,
    priceToday: 123,
    endMinute: end,
  });
  expect(entitlementSources(game, currentTick(game)!)[0]).toMatchObject({
    id: "opening",
    pricePerMWh: 123,
  });
  expect(connectionAgreements(game, home, end - 1)[0].active).toBe(true);
  expect(connectionAgreements(game, home, end)[0].active).toBe(false);
  expect(powerAgreementQuote(game, block("seasonal"))).toBeDefined();
  tickState(game);
  expect(validPowerAgreements(game)).toBe(true);
  game.date = getDateFromMinute(end, game.startingYear);
  expect(hasMinimumPurchaseCommitment(game, corridorId)).toBe(false);
});

it("uses firm imports only for residual shortage and keeps unused firm headroom", () => {
  const game = operating();
  game.transmission!.buyingRule = "NONE";
  const firm = accepted(game, "firm");
  const seasonal = accepted(game, "seasonal");
  expect(
    reducer(
      cloneDeep(firm),
      togglePauseTransmissionLine(firm.transmission!.lines[0].id),
    ).transmission!.lines[0].paused,
  ).toBeFalsy();
  expect(
    reducer(
      cloneDeep(seasonal),
      togglePauseTransmissionLine(seasonal.transmission!.lines[0].id),
    ).transmission!.lines[0].paused,
  ).toBe(true);
  const start = firm.transmission!.acceptedAgreements![0].startMinute;
  const shift = start - firm.date.minute;
  firm.date = getDateFromMinute(start, firm.startingYear);
  for (const tick of firm.timeline) tick.minute += shift;
  seasonal.date = getDateFromMinute(start, seasonal.startingYear);
  for (const tick of seasonal.timeline) tick.minute += shift;
  const local = cloneDeep(game);
  local.date = getDateFromMinute(start, local.startingYear);
  for (const tick of local.timeline) tick.minute += shift;
  tickState(local);
  tickState(firm);
  tickState(seasonal);
  const reference = currentTick(local)!;
  const covered = currentTick(firm)!;
  // Regardless of the weather in this seeded opening, firm deliveries only fill residual unmet load.
  expect(covered.entitlementImportedW).toBeCloseTo(
    Math.min(
      Math.max(0, reference.demandW - reference.supplyW),
      covered.entitlementImportCapacityW!,
    ),
    3,
  );
  expect(reference.supplyW).toBeGreaterThanOrEqual(reference.demandW - 0.01);
  expect(covered.agreementImportedW![`${block("firm")}:0`]).toBeCloseTo(0, 3);
  const referenceReserve = reference.reserveW;
  expect(referenceReserve).toEqual(expect.any(Number));
  expect(covered.reserveW).toEqual(expect.any(Number));
  const seasonalReserve = currentTick(seasonal)!.reserveW;
  expect(seasonalReserve).toEqual(expect.any(Number));
  expect(covered.reserveW).toBeGreaterThan(referenceReserve!);
  expect(seasonalReserve).toBeCloseTo(referenceReserve!, 3);
  const shortage = cloneDeep(firm);
  for (const plant of shortage.facilities) plant.paused = true;
  tickState(shortage);
  expect(currentTick(shortage)!.entitlementImportedW).toBeGreaterThan(0);
});

it("credits local output its share of sales alongside firm imports", () => {
  const game = operating();
  game.transmission!.buyingRule = "NONE";
  const firm = accepted(game, "firm");
  const start = firm.transmission!.acceptedAgreements![0].startMinute;
  for (const tick of firm.timeline) tick.minute += start - firm.date.minute;
  firm.date = getDateFromMinute(start, firm.startingYear);
  for (const plant of firm.facilities) plant.peakW = 10e6;
  tickState(firm);
  const booked = () =>
    firm.facilities.reduce((sum, plant) => sum + plant.lifetimeRevenue, 0);
  const before = booked();
  tickState(firm);
  const now = currentTick(firm)!;
  const localW = firm.facilities.reduce(
    (sum, plant) => sum + plant.currentW,
    0,
  );
  expect(localW).toBeGreaterThan(0);
  expect(now.entitlementImportedW).toBeGreaterThan(0);
  expect(now.importedW).toBe(now.entitlementImportedW);
  expect(booked() - before).toBeCloseTo(
    (now.revenue * localW) / (localW + now.importedW!),
    4,
  );
});

it("rejects a receipt backdated before the intertie was commissioned", () => {
  const game = operating();
  const signed = accepted(game, "firm");
  expect(validPowerAgreements(signed)).toBe(true);
  const tampered = cloneDeep(signed);
  const receipt = tampered.transmission!.acceptedAgreements![0];
  // Reproduce consistent earlier signing terms through the quote path, not just a random field mutation.
  const before = cloneDeep(game);
  before.date = getDateFromMinute(0, before.startingYear);
  for (const tick of before.timeline) tick.minute -= game.date.minute;
  const early = powerAgreementQuote(before, block("firm"))!;
  expect(early).toBeDefined();
  Object.assign(receipt, early.receipt);
  expect(validPowerAgreements(tampered)).toBe(false);
});

it("uses the actual playable term end for a non-January opening", () => {
  const game = operating();
  game.startingMonth = 7;
  const duration = getScenario(game.scenarioId)!.durationMonths;
  const finish = regionalContractEndMinute(game);
  expect(finish).toBe((duration + 6) * MINUTES_PER_MONTH);
  expect(
    legacyCompletedMonths({
      ...game,
      date: getDateFromMinute(finish, game.startingYear),
    }),
  ).toBe(duration);
  const minute = finish - 13 * MINUTES_PER_MONTH;
  const shift = minute - game.date.minute;
  game.date = getDateFromMinute(minute, game.startingYear);
  for (const tick of game.timeline) tick.minute += shift;
  expect(powerAgreementQuote(game, block("firm"), 1)?.receipt.endMinute).toBe(
    finish,
  );
  expect(powerAgreementQuote(game, block("firm"), 2)).toBeUndefined();
});

it("rejects entitlement capacity claimed before the signed delivery term", () => {
  const game = accepted(operating(), "firm");
  const receipt = game.transmission!.acceptedAgreements![0];
  expect(receipt.startMinute).toBeGreaterThan(game.date.minute);
  expect(validPowerAgreements(game)).toBe(true);
  const forged = cloneDeep(game);
  currentTick(forged)!.entitlementImportCapacityW = 1;
  expect(validPowerAgreements(forged)).toBe(false);
});
