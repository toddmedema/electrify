import type {
  GameType,
  GeneratorOperatingType,
  StorageOperatingType,
} from "../Types";
import { STORAGE } from "../data/Facilities";
import { runMonths } from "../testing/SimulationTestHelpers";
import { validUtilityExpansion } from "../helpers/ExpansionValidation";
import cloneDeep from "lodash.clonedeep";
import { createGame } from "../testing/Simulator";
import { copyOfficialGame } from "../testing/OfficialScenarioExecutionFixtures";
import {
  MINUTES_PER_MONTH,
  getDateFromMinute,
  getTimeFromTimeline,
  summarizeTimeline,
  summarizeTimelineByMonth,
} from "../helpers/DateTime";
import { currentTick } from "../helpers/GameSelectors";
import {
  INHERITED_CONNECTIONS,
  acceptAgreement,
  agreementDate,
  agreementIntervalMinutes,
  validPowerAgreements,
  agreementYearMinute,
  connectionAgreements,
  dispatchOrderedAgreements,
  inheritedConnection,
  powerAgreementQuote,
  agreementDurationDiscount,
  agreementPrice,
  recordAgreementSettlements,
  validPowerAgreementAction,
} from "../helpers/PowerAgreements";
import * as Transmission from "../helpers/Transmission";
import { acquisitionQuote, entitlementSources } from "../helpers/Expansion";
import {
  adjacentMarketPricePerMWh,
  intertieContextForGame,
  intertieBuildQuote,
  physicalNeighborImportSupplyW,
} from "../helpers/Transmission";
import { facilitySignature, selectProjection } from "../helpers/Projection";
import { intertieForecastKey } from "../helpers/IntertieOutlook";
import { parseSave, serializeSave } from "../SaveGame";
import { GAME_TO_REAL_YEARS, TICK_MINUTES, TICKS_PER_HOUR } from "../Constants";
import { DEMAND_TYPES } from "../data/DemandProfiles";
import reducer, {
  generateForecastTimeline,
  generateNewTimeline,
  forecastMonthClosingCashAtCustomerRate,
  reprioritizePowerAgreement,
  tickState,
  togglePauseTransmissionLine,
} from "./Game";
import {
  acceptPowerAgreement,
  acquireUtility,
  loaded,
  resume,
} from "./GameActions";

function stripTerritoryStateForLegacySave(game: GameType) {
  delete game.territoryNetwork;
  game.facilities.forEach((facility) => delete facility.territoryId);
  game.timeline.forEach((tick) => delete tick.territories);
}

function at(month = 156) {
  const game = createGame({
    scenarioId: 116,
    seed: 12345,
    difficulty: "Employee",
  });
  game.transmission!.inheritedAgreementTerms = 2;
  game.date = getDateFromMinute(month * MINUTES_PER_MONTH, 2005);
  // This clock-boundary fixture has no played historical objective observations.
  game.objectiveProgress = undefined;
  game.timeline.forEach((tick) => {
    tick.minute += game.date.minute;
  });
  return game;
}
function sign(game: ReturnType<typeof at>, blockId = "champlain-nuclear") {
  const quote = powerAgreementQuote(game, blockId)!;
  expect(quote).toBeDefined();
  return copyOfficialGame(
    reducer(game, acceptPowerAgreement({ blockId, quoteKey: quote.quoteKey })),
  );
}
it.each([
  ["valley-purchase", "valley-electric"],
  ["ridge-purchase", "ridge-electric"],
] as const)(
  "keeps a purchased neighbor %s contract honest across acquisition and save/resume",
  (blockId, targetId) => {
    let game = createGame({
      scenarioId: 116,
      seed: 61,
      difficulty: "Employee",
    });
    game.timeline.forEach((tick) => {
      tick.cash = 1e9;
    });
    game = sign(game, blockId);
    tickState(game);
    expect(entitlementSources(game, currentTick(game)!)).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: `${blockId}:0` })]),
    );
    expect(powerAgreementQuote(game, blockId)).toBeUndefined();
    const settled = cloneDeep(
      game.transmission!.agreementAccounts!.find(
        (account) => account.agreementId === `${blockId}:0`,
      ),
    );
    const quote = acquisitionQuote(game, targetId)!;
    game = copyOfficialGame(
      reducer(
        game,
        acquireUtility({ targetId, financed: false, quoteKey: quote.quoteKey }),
      ),
    );
    expect(
      game.facilities.some((facility) => facility.territoryId === targetId),
    ).toBe(true);
    expect(
      entitlementSources(game, currentTick(game)!).some(
        (source) => source.id === `${blockId}:0`,
      ),
    ).toBe(false);
    expect(game.transmission!.acceptedAgreements).toHaveLength(1);
    expect(game.transmission!.lines).toEqual([]);
    expect(validPowerAgreements(game)).toBe(true);
    expect(
      game.transmission!.agreementAccounts!.find(
        (account) => account.agreementId === `${blockId}:0`,
      ),
    ).toEqual(settled);
    const saved = serializeSave(game);
    const reopened = parseSave(saved);
    expect(reopened).not.toBeNull();
    const resumed = copyOfficialGame(reopened!.game);
    tickState(game);
    tickState(resumed);
    expect(currentTick(resumed)).toEqual(currentTick(game));
    expect(resumed.transmission!.agreementAccounts).toEqual(
      game.transmission!.agreementAccounts,
    );
    expect(resumed.facilities).toEqual(game.facilities);
    expect(
      resumed.transmission!.agreementAccounts!.find(
        (account) => account.agreementId === `${blockId}:0`,
      ),
    ).toEqual(settled);
    expect(
      entitlementSources(resumed, currentTick(resumed)!).some(
        (source) => source.id === `${blockId}:0`,
      ),
    ).toBe(false);
    expect(parseSave(serializeSave(resumed))).not.toBeNull();
  },
);
function request(game: ReturnType<typeof at>, watts: number) {
  game.facilities = [];
  const next = game.timeline.find((tick) => tick.minute > game.date.minute)!;
  next.demandW = watts;
  DEMAND_TYPES.forEach((type) => {
    next.demandByType[type] = type === "Residential" ? watts : 0;
  });
}

let playedSignedGame: ReturnType<typeof at> | undefined;
function playedAgreement() {
  if (!playedSignedGame) {
    const played = createGame({
      scenarioId: 116,
      seed: 12345,
      difficulty: "Employee",
    });
    played.transmission!.inheritedAgreementTerms = 2;
    runMonths(played, 156);
    const quote = powerAgreementQuote(played, "champlain-nuclear", 2)!;
    played.transmission!.acceptedAgreements = [quote.receipt];
    playedSignedGame = played;
  }
  return copyOfficialGame(playedSignedGame);
}

it("opens with inherited finite power commitments and no owned wire", () => {
  const game = at(0);
  expect(game.transmission!.lines).toEqual([]);
  expect(currentTick(game)!.importedW).toBeGreaterThan(0);
  expect(intertieBuildQuote("vt-champlain-regional", 2005)).toBeUndefined();
});

it("sells surplus through a signed regional trade, meters earnings, and resumes that trade", () => {
  const opening = at(0);
  const blockId = "champlain-sale";
  const id = `${blockId}:0`;
  const quote = powerAgreementQuote(opening, blockId)!;
  expect(quote.direction).toBe("sell");
  expect(quote.minimumMWhPerMonth).toBe(0);
  expect(powerAgreementQuote(opening, blockId, 2)).toBeUndefined();

  const signed = sign(opening, blockId);
  expect(
    dispatchOrderedAgreements(signed).some((trade) => trade.id === id),
  ).toBe(false);
  const unsigned = copyOfficialGame(opening);
  const prepareSurplus = (game: GameType) => {
    const next = game.timeline.find((tick) => tick.minute > game.date.minute)!;
    next.demandW = 0;
    for (const kind of DEMAND_TYPES) next.demandByType[kind] = 0;
    next.windKph = 45;
    tickState(game);
    return currentTick(game)!;
  };
  const without = prepareSurplus(unsigned);
  const delivered = prepareSurplus(signed);
  expect(delivered.agreementExportedW).toBeGreaterThan(0);
  expect(delivered.exportedW).toBeLessThanOrEqual(quote.deliverableW);
  expect(delivered.exportedW).toBe(delivered.agreementExportedW);
  expect(delivered.importedW).toBe(0);
  expect(delivered.supplyW + delivered.exportedW!).toBeCloseTo(
    without.supplyW,
    5,
  );
  expect(without.revenueExports).toBe(0);
  expect(delivered.revenueExports).toBeCloseTo(
    delivered.agreementUsefulMWh![id] * quote.priceToday,
    6,
  );
  const proceeds = signed.transmission!.agreementAccounts!.find(
    (account) => account.agreementId === id,
  )!.months[0];
  expect(proceeds.payment).toBeCloseTo(delivered.revenueExports!, 6);

  const raw = JSON.parse(JSON.stringify(serializeSave(signed)));
  const parsed = parseSave(raw);
  expect(parsed).not.toBeNull();
  const resumed = copyOfficialGame(parsed!.game);
  raw.game.timeline.find(
    (tick: GameType["timeline"][number]) => tick.minute === signed.date.minute,
  ).agreementExportedW = delivered.exportedW! + 1;
  expect(parseSave(raw)).toBeNull();

  for (const game of [signed, resumed]) {
    const next = game.timeline.find((tick) => tick.minute > game.date.minute)!;
    next.demandW = 600e6;
    next.demandByType.Residential = next.demandW;
    tickState(game);
    const frame = currentTick(game)!;
    expect(frame.importedW).toBeGreaterThan(0);
    expect(frame.exportedW).toBe(0);
    expect(frame.agreementPayments![id]).toBe(0);
  }
  expect(currentTick(resumed)).toEqual(currentTick(signed));
  expect(resumed.transmission).toEqual(signed.transmission);
});

it("books only metered surplus in an hourly forecast that crosses the sale end", () => {
  const blockId = "champlain-sale";
  const id = `${blockId}:0`;
  const opening = at(0);
  const sale = powerAgreementQuote(opening, blockId)!.receipt;
  const game = sign(opening, blockId);
  const offset = sale.endMinute - 60 - TICK_MINUTES * 3;
  game.date = getDateFromMinute(offset, game.startingYear);
  game.timeline.forEach((tick) => (tick.minute += offset));
  game.customerMarketSize = 0;

  const now = currentTick(game)!;
  const [preview, full, partial, expired] = generateForecastTimeline(
    game,
    now.cash,
    0,
    4,
    60,
  );
  expect(preview.revenueExports).toBeGreaterThan(0);
  expect(full.minute).toBe(sale.endMinute - 45);
  expect(partial.minute).toBe(sale.endMinute + 15);
  for (const frame of [full, partial]) {
    expect(frame.agreementExportedW).toBeGreaterThan(0);
    expect(frame.exportedW).toBe(frame.agreementExportedW);
    expect(frame.revenueExports).toBeCloseTo(frame.agreementPayments![id], 8);
  }
  expect(expired.revenueExports).toBe(0);
});

it("reassigns live and forecast imports in the new order without resettling prior deliveries", () => {
  const game = at(0);
  request(game, 30e6);
  tickState(game);
  const from = "champlain-quebec";
  const to = "champlain-nuclear";
  expect(currentTick(game)!.agreementImportedW).toMatchObject({
    [to]: 30e6,
    [from]: 0,
  });
  const move = reprioritizePowerAgreement({
    id: from,
    targetId: to,
    place: "before",
  });
  const reordered = copyOfficialGame(reducer(game, move));
  expect(reordered.transmission!.agreementDispatchOrder).toEqual([from, to]);
  expect(currentTick(reordered)!.agreementImportedW).toMatchObject({
    [from]: 30e6,
    [to]: 0,
  });
  expect(reordered.transmission!.agreementAccounts).toEqual(
    game.transmission!.agreementAccounts,
  );
  expect(currentTick(reordered)!.cash).toBe(currentTick(game)!.cash);
  for (const key of [facilitySignature, intertieForecastKey])
    expect(key(reordered)).not.toBe(key(game));
  request(reordered, 30e6);
  tickState(reordered);
  expect(currentTick(reordered)!.agreementUsefulMWh![from]).toBeGreaterThan(0);
  expect(currentTick(reordered)!.agreementUsefulMWh![to]).toBe(0);
});

function atReplacementMonth(inheritedTerms: 1 | 2 | 3) {
  const game = at(180);
  game.transmission!.inheritedAgreementTerms = inheritedTerms;
  game.monthlyHistory = Array.from(
    { length: 180 },
    () => ({ year: 2019, month: 12 }) as (typeof game.monthlyHistory)[number],
  );
  return game;
}

function moveAgreement(state: GameType, before: string, after: string) {
  const history = cloneDeep(state.transmission!.agreementAccounts);
  const cash = currentTick(state)!.cash;
  const moved = copyOfficialGame(
    reducer(
      state,
      reprioritizePowerAgreement({
        id: before,
        targetId: after,
        place: "before",
      }),
    ),
  );
  expect(moved.transmission!.agreementAccounts).toEqual(history);
  expect(currentTick(moved)!.cash).toBe(cash);
  return moved;
}

it.each(["route", "regional supply"] as const)(
  "dispatches scarce capacity in Fleet order with a constrained %s while retaining the firm monthly minimum",
  (constraint) => {
    jest.spyOn(Transmission, "adjacentMarketPricePerMWh").mockReturnValue(20);
    const opening = atReplacementMonth(1);
    const game = sign(opening);
    const newer = "champlain-nuclear:0";
    const legacy = "champlain-quebec";
    const limitW = 50e6;
    if (constraint === "route") {
      jest.spyOn(Transmission, "transmissionRatingW").mockReturnValue(limitW);
    } else {
      for (const name of [
        "intertieOfferLimits",
        "firmIntertieOfferLimits",
      ] as const) {
        const limits = Transmission[name];
        jest
          .spyOn(Transmission, name)
          .mockImplementation((line, context, minute, conditions) => ({
            ...limits(line, context, minute, conditions),
            marketImportLimitW: limitW,
          }));
      }
    }
    // Settle the last four intervals of a month. Both trades share a 50 MW route.
    game.date = getDateFromMinute(
      181 * MINUTES_PER_MONTH - 4 * TICK_MINUTES,
      2005,
    );
    request(game, 2 * limitW);
    tickState(game);
    expect(currentTick(game)!.agreementImportedW).toMatchObject({
      [newer]: limitW,
      [legacy]: 0,
    });
    const legacyFirst = moveAgreement(game, legacy, newer);
    const intervalMWh = (limitW / 1e6 / TICKS_PER_HOUR) * GAME_TO_REAL_YEARS;
    for (const demandW of [0, 2 * limitW]) {
      request(legacyFirst, demandW);
      tickState(legacyFirst);
      const now = currentTick(legacyFirst)!;
      const deliveryW = Math.min(limitW, demandW);
      expect(now.entitlementImportedW).toBe(deliveryW);
      expect(now.agreementImportedW).toMatchObject({
        [legacy]: deliveryW,
        [newer]: 0,
      });
      expect(now.agreementAvailableMWh![newer]).toBeCloseTo(intervalMWh, 8);
      expect(now.agreementUsefulMWh![newer]).toBe(0);
    }
    const firmFirst = moveAgreement(legacyFirst, newer, legacy);
    const rates = connectionAgreements(firmFirst, "champlain");
    const firmRate = rates.find((offer) => offer.id === newer)!.priceToday;
    const legacyRate = rates.find((offer) => offer.id === legacy)!.priceToday;
    // The closing tick reuses the last frame's demand.
    tickState(firmFirst);
    const accounts = firmFirst.transmission!.agreementAccounts!;
    const firm = accounts.find((account) => account.agreementId === newer)!
      .months[0];
    const delivered = accounts.find(
      (account) => account.agreementId === legacy,
    )!.months[0];
    expect(firm.availableMWh).toBeCloseTo(4 * intervalMWh, 8);
    expect(firm.usefulMWh).toBeCloseTo(2 * intervalMWh, 8);
    expect(firm.usefulValue).toBeCloseTo(2 * intervalMWh * firmRate, 6);
    expect(firm.payment).toBeCloseTo(0.7 * 4 * intervalMWh * firmRate, 6);
    expect(delivered.usefulMWh).toBeCloseTo(intervalMWh, 8);
    expect(delivered.payment).toBeCloseTo(intervalMWh * legacyRate, 6);
  },
);

it.each([
  [50, 50, 0],
  [100, 57, 43],
])(
  "keeps v2 and v3 invoices fixed on a %i MW route when Fleet reverses them",
  (routeMW, v2ReadyMW, v3ReadyMW) => {
    jest.spyOn(Transmission, "adjacentMarketPricePerMWh").mockReturnValue(20);
    const game = sign(atReplacementMonth(2));
    jest
      .spyOn(Transmission, "transmissionRatingW")
      .mockReturnValue(routeMW * 1e6);
    const v2 = "champlain-quebec",
      v3 = "champlain-nuclear:0";
    const start = 181 * MINUTES_PER_MONTH - 4 * TICK_MINUTES;
    game.date = getDateFromMinute(start, 2005);
    request(game, 0);
    tickState(game);
    const reordered = moveAgreement(copyOfficialGame(game), v3, v2);
    const hours = GAME_TO_REAL_YEARS / TICKS_PER_HOUR;
    const rates = connectionAgreements(game, "champlain");
    const v2Rate = rates.find((offer) => offer.id === v2)!.priceToday;
    const v3Rate = rates.find((offer) => offer.id === v3)!.priceToday;
    for (const state of [game, reordered]) {
      const v3UsedMW = state === reordered ? Math.min(v3ReadyMW, 10) : 0;
      for (const demandMW of [0, 10]) {
        request(state, demandMW * 1e6);
        tickState(state);
        const frame = currentTick(state)!;
        expect(frame.agreementAvailableMWh![v2]).toBeCloseTo(
          v2ReadyMW * hours,
          8,
        );
        expect(frame.agreementAvailableMWh![v3]).toBeCloseTo(
          v3ReadyMW * hours,
          8,
        );
        const importedV3 = Math.min(demandMW, v3UsedMW) * 1e6;
        expect(frame.agreementImportedW).toMatchObject({
          [v2]: demandMW * 1e6 - importedV3,
          [v3]: importedV3,
        });
        expect(frame.importedW).toBe(demandMW * 1e6);
      }
      // The closing interval repeats the last frame's 10 MW load.
      tickState(state);
      const bill = (id: string) =>
        state.transmission!.agreementAccounts!.find(
          (a) => a.agreementId === id,
        )!.months[0];
      expect(bill(v2).payment).toBeCloseTo(4 * v2ReadyMW * hours * v2Rate, 6);
      expect(bill(v3).usefulMWh).toBeCloseTo(2 * v3UsedMW * hours, 8);
      expect(bill(v3).payment).toBeCloseTo(
        0.7 * 4 * v3ReadyMW * hours * v3Rate,
        6,
      );
    }
  },
);

it.each([
  [1, "champlain-quebec", 19.8],
  [10, "champlain-nuclear:0", 16],
] as const)(
  "uses price and identity for payable readiness with a %i-year v3 trade",
  (durationYears, paidId, signedRate) => {
    jest.spyOn(Transmission, "adjacentMarketPricePerMWh").mockReturnValue(20);
    const opening = atReplacementMonth(3);
    const quote = powerAgreementQuote(
      opening,
      "champlain-nuclear",
      3,
      durationYears,
    )!;
    const signed = copyOfficialGame(
      reducer(
        opening,
        acceptPowerAgreement({
          blockId: quote.id,
          quoteKey: quote.quoteKey,
          durationYears,
        }),
      ),
    );
    const [paid, other] = dispatchOrderedAgreements(signed);
    expect(paid.id).toBe(paidId);
    const rates = connectionAgreements(signed, "champlain");
    expect(
      rates.find((offer) => offer.id === "champlain-quebec")!.priceToday,
    ).toBeCloseTo(16, 10);
    expect(
      rates.find((offer) => offer.id === "champlain-nuclear:0")!.priceToday,
    ).toBeCloseTo(signedRate, 10);
    jest.spyOn(Transmission, "transmissionRatingW").mockReturnValue(50e6);
    const moved = moveAgreement(signed, other.id, paid.id);
    request(moved, 0);
    tickState(moved);
    const now = currentTick(moved)!;
    expect(now.importedW).toBe(0);
    expect(now.agreementAvailableMWh![paid.id]).toBeCloseTo(
      (50 * GAME_TO_REAL_YEARS) / TICKS_PER_HOUR,
      8,
    );
    expect(now.agreementAvailableMWh![other.id]).toBe(0);
  },
);

it("retains explicit order across save import and rejects unknown or duplicate positions", () => {
  const game = createGame({
    scenarioId: 112,
    seed: 61,
    difficulty: "Employee",
  });
  const [first, second] = dispatchOrderedAgreements(game);
  const previous = cloneDeep(serializeSave(game));
  previous.game.timeline.forEach((frame) => delete frame.agreementImportedW);
  const upgraded = parseSave({ ...previous, schemaVersion: 28 });
  expect(upgraded).not.toBeNull();
  expect(upgraded!.game.transmission!.agreementDispatchOrder).toBeUndefined();
  expect(
    reducer(
      game,
      reprioritizePowerAgreement({
        id: second.id,
        targetId: "missing",
        place: "before",
      }),
    ),
  ).toBe(game);
  const reordered = reducer(
    game,
    reprioritizePowerAgreement({
      id: second.id,
      targetId: first.id,
      place: "before",
    }),
  );
  const saved = serializeSave(reordered);
  const imported = parseSave(saved);
  expect(imported).not.toBeNull();
  expect(imported!.game.transmission!.agreementDispatchOrder).toEqual([
    second.id,
    first.id,
  ]);
  const resumed = copyOfficialGame(
    reducer(reducer(undefined, resume(imported!.game)), loaded()),
  );
  const original = copyOfficialGame(reordered);
  tickState(resumed);
  tickState(original);
  expect(currentTick(resumed)?.agreementImportedW).toEqual(
    currentTick(original)?.agreementImportedW,
  );
  for (const invalid of [[first.id, first.id], ["missing"]]) {
    const malformed = cloneDeep(saved);
    malformed.game.transmission!.agreementDispatchOrder = invalid;
    expect(parseSave(malformed)).toBeNull();
  }
});
it("rejects a forged public quote, accepts its valid neighbor once and invalidates both forecast caches", () => {
  const game = at();
  const quote = powerAgreementQuote(game, "champlain-nuclear")!;
  const forged = acceptPowerAgreement({
    blockId: quote.id,
    quoteKey:
      quote.quoteKey.replace('"startMinute":259200', '"startMinute":259215') +
      "forged",
  });
  expect(reducer(game, forged)).toEqual(game);
  const signed = sign(game);
  expect(signed.transmission!.acceptedAgreements).toEqual([quote.receipt]);
  expect(
    reducer(
      signed,
      acceptPowerAgreement({ blockId: quote.id, quoteKey: quote.quoteKey }),
    ),
  ).toEqual(signed);
  expect(facilitySignature(signed)).not.toBe(facilitySignature(game));
  expect(intertieForecastKey(signed)).not.toBe(intertieForecastKey(game));
  const paused = reducer(signed, togglePauseTransmissionLine(100000));
  expect(facilitySignature(paused)).toBe(facilitySignature(signed));
  expect(intertieForecastKey(paused)).toBe(intertieForecastKey(signed));
});
it("refreshes v3 reviews when the signing market changes and rejects a changed delivery month", () => {
  const game = at();
  const quote = powerAgreementQuote(game, "champlain-nuclear")!;
  const legacy = powerAgreementQuote(game, quote.id, 2)!;
  game.date = getDateFromMinute(game.date.minute + TICK_MINUTES, 2005);
  expect(powerAgreementQuote(game, quote.id, 2)!.quoteKey).toBe(
    legacy.quoteKey,
  );
  const refreshed = powerAgreementQuote(game, quote.id)!;
  expect(refreshed.quoteKey).not.toBe(quote.quoteKey);
  expect(
    reducer(
      game,
      acceptPowerAgreement({ blockId: quote.id, quoteKey: quote.quoteKey }),
    ),
  ).toEqual(game);
  const accepted = reducer(
    game,
    acceptPowerAgreement({ blockId: quote.id, quoteKey: refreshed.quoteKey }),
  );
  expect(accepted.transmission!.acceptedAgreements).toEqual([
    refreshed.receipt,
  ]);

  const late = at(181);
  const lateQuote = powerAgreementQuote(late, "champlain-nuclear")!;
  late.date = getDateFromMinute(182 * MINUTES_PER_MONTH, 2005);
  expect(
    reducer(
      late,
      acceptPowerAgreement({
        blockId: lateQuote.id,
        quoteKey: lateQuote.quoteKey,
      }),
    ),
  ).toEqual(late);
});
it("owns exact inherited dates and calendar terms, including late signing and recurring cycles", () => {
  const game = at(155);
  expect(powerAgreementQuote(game, "champlain-nuclear")).toBeUndefined();
  game.date = getDateFromMinute(156 * MINUTES_PER_MONTH, 2005);
  const quote = powerAgreementQuote(game, "champlain-quebec")!;
  expect(quote.receipt).toMatchObject({
    startMinute: agreementYearMinute(2020),
    endMinute: agreementYearMinute(2030),
  });
  const before = connectionAgreements(
    game,
    "champlain",
    agreementYearMinute(2020) - 15,
  );
  const after = connectionAgreements(
    game,
    "champlain",
    agreementYearMinute(2020),
  );
  expect(
    before.find((source) => source.id === "champlain-nuclear")!.active,
  ).toBe(true);
  expect(
    after.find((source) => source.id === "champlain-nuclear")!.active,
  ).toBe(false);
  expect(
    after.find((source) => source.id === "champlain-quebec")!.nominalW,
  ).toBe(60e6);
  const late = at(180);
  late.date = getDateFromMinute(late.date.minute + 15, 2005);
  expect(powerAgreementQuote(late, "champlain-nuclear")!.receipt).toMatchObject(
    {
      startMinute: 181 * MINUTES_PER_MONTH,
      endMinute: 241 * MINUTES_PER_MONTH,
    },
  );
  const valley = at(120);
  valley.utilityExpansion!.acquisitions.push({
    targetId: "valley-electric",
    minute: 0,
    financed: false,
    transferredCustomers: 159000,
  });
  valley.transmission!.lines.push(inheritedConnection("valley-electric", 2));
  const valleySigned = sign(valley, "valley-nuclear");
  valleySigned.date = getDateFromMinute(180 * MINUTES_PER_MONTH, 2005);
  expect(
    powerAgreementQuote(valleySigned, "valley-nuclear")!.receipt,
  ).toMatchObject({
    cycle: 1,
    startMinute: agreementYearMinute(2022),
    endMinute: agreementYearMinute(2027),
  });
  valleySigned.date = getDateFromMinute(240 * MINUTES_PER_MONTH, 2005);
  expect(powerAgreementQuote(valleySigned, "valley-nuclear")).toBeUndefined();
});
it("signs and delivers finite agreements without a physical interface", () => {
  const signed = sign(at());
  expect(signed.transmission!.lines).toEqual([]);
  request(signed, 500e6);
  tickState(signed);
  expect(currentTick(signed)!.entitlementImportedW).toBeGreaterThan(0);
});
it.each(["NONE", "SHORTAGES", "SHORTAGES_AND_STORAGE"] as const)(
  "keeps contracts available under %s without implicit spot purchases",
  (buyingRule) => {
    const game = at(0);
    game.transmission!.buyingRule = buyingRule;
    request(game, 500e6);
    const next = game.timeline[1];
    const sources = entitlementSources(game, next);
    const covered = sources.reduce((sum, source) => sum + source.capacityW, 0);
    tickState(game);
    const now = currentTick(game)!;
    expect(now.entitlementImportedW).toBe(covered);
    expect(now.importedW).toBe(covered);
    const spot = adjacentMarketPricePerMWh(
      INHERITED_CONNECTIONS.champlain,
      intertieContextForGame(game),
      now.minute,
      now,
    );
    const weighted =
      sources.reduce(
        (sum, source) => sum + source.capacityW * source.pricePerMWh,
        0,
      ) +
      (now.importedW! - covered) * spot;
    expect(now.expensesImports).toBeCloseTo(
      (weighted / 1e6 / TICKS_PER_HOUR) * GAME_TO_REAL_YEARS,
      4,
    );
  },
);
it("does not invent uncovered market purchases after every agreement expires", () => {
  const game = at(240);
  request(game, 100e6);
  tickState(game);
  expect(currentTick(game)!.entitlementImportedW).toBe(0);
  expect(currentTick(game)!.importedW).toBe(0);
  expect(game.transmission!.lines).toEqual([]);
});
it("rejects impossible saved receipts and inherited provenance through the real parser; valid neighbors round trip", () => {
  const signed = sign(at());
  const raw = JSON.parse(JSON.stringify(serializeSave(signed)));
  expect(validPowerAgreements(signed)).toBe(true);
  expect(validUtilityExpansion(signed)).toBe(true);
  expect(parseSave(raw)).not.toBeNull();
  expect(parseSave(parseSave(raw))).toEqual(parseSave(raw));
  for (const mutate of [
    (save: typeof raw) => {
      save.game.transmission.acceptedAgreements[0].endMinute +=
        MINUTES_PER_MONTH;
    },
    (save: typeof raw) => {
      save.game.transmission.acceptedAgreements.push(
        save.game.transmission.acceptedAgreements[0],
      );
    },
    (save: typeof raw) => {
      save.game.transmission.acceptedAgreements[0].blockId = "seller-forgery";
    },
    (save: typeof raw) => {
      save.game.territoryNetwork.version = 1;
    },
    (save: typeof raw) => {
      save.game.transmission.acceptedAgreements[0].signingMarketPricePerMWh += 0.1;
    },
    (save: typeof raw) => {
      delete save.game.transmission.acceptedAgreements[0].signingTemperatureC;
    },
    (save: typeof raw) => {
      save.game.transmission.acceptedAgreements[0].signingTemperatureC = -101;
    },
    (save: typeof raw) => {
      save.game.transmission.acceptedAgreements[0].signingTemperatureC = 20;
    },
    (save: typeof raw) => {
      save.game.transmission.acceptedAgreements[0].signingTemperatureC = null;
    },
    (save: typeof raw) => {
      save.game.transmission.acceptedAgreements[0].pricePerMWh = 1;
    },
  ]) {
    const malformed = cloneDeep(raw);
    mutate(malformed);
    expect(parseSave(malformed)).toBeNull();
  }
  const legacy = JSON.parse(JSON.stringify(serializeSave(at(0))));
  legacy.schemaVersion = 9;
  stripTerritoryStateForLegacySave(legacy.game);
  delete legacy.game.transmission.inheritedAgreementTerms;
  legacy.game.transmission.lines = [];
  const upgraded = parseSave(legacy)!;
  expect(upgraded).not.toBeNull();
  expect(upgraded.game.transmission!.lines).toEqual([]);
  expect(upgraded.game.territoryNetwork!.legacyConnections).toEqual([
    inheritedConnection("champlain", 1),
  ]);
  expect(upgraded.game.transmission!.acceptedAgreements).toEqual([]);
  expect(upgraded.game.timeline).toEqual(legacy.game.timeline);
});
it("isolates forecast clones and exposes no offers or acceptance outside the authored scenario", () => {
  const signed = sign(at());
  const before = JSON.stringify(signed);
  generateForecastTimeline(
    signed,
    currentTick(signed)!.cash,
    currentTick(signed)!.customers,
    96,
  );
  expect(JSON.stringify(signed)).toBe(before);
  const mod = cloneDeep(signed);
  mod.scenarioId = 999;
  expect(powerAgreementQuote(mod, "champlain-nuclear")).toBeUndefined();
  const ordinary = createGame({ scenarioId: 101, seed: 12345 });
  expect(powerAgreementQuote(ordinary, "champlain-nuclear")).toBeUndefined();
  expect(
    reducer(
      ordinary,
      acceptPowerAgreement({
        blockId: "champlain-nuclear",
        quoteKey: "forged",
      }),
    ),
  ).toEqual(ordinary);
});

it.each([20, -40])(
  "bills covered rates before the real spot rate at %s°C, including when spot is cheaper",
  (temperatureC) => {
    const game = playedAgreement();
    runMonths(game, 24);
    expect(game.date.minute).toBe(agreementYearMinute(2020));
    request(game, 400e6);
    const next = game.timeline[1];
    next.temperatureC = temperatureC;
    const sources = entitlementSources(game, next);
    const covered = sources.reduce((sum, source) => sum + source.capacityW, 0);
    const spot = adjacentMarketPricePerMWh(
      INHERITED_CONNECTIONS.champlain,
      intertieContextForGame(game),
      next.minute,
      next,
    );
    const agreed = sources.find(
      (source) => source.id === "champlain-nuclear:0",
    )!;
    expect(spot < agreed.pricePerMWh).toBe(temperatureC === 20);
    tickState(game);
    const now = currentTick(game)!;
    expect(now.entitlementImportedW).toBe(covered);
    expect(now.importedW).toBe(covered);
    const weighted =
      sources.reduce(
        (sum, source) => sum + source.capacityW * source.pricePerMWh,
        0,
      ) +
      (now.importedW! - covered) * spot;
    expect(now.expensesImports).toBeCloseTo(
      (weighted / 1e6 / TICKS_PER_HOUR) * GAME_TO_REAL_YEARS,
      4,
    );
    expect(agreed.emissionsKgPerMWh).toBeGreaterThan(0);
  },
);
it("keeps real played saves deterministic after signing and a rejected legacy line command", () => {
  let live = playedAgreement();
  live = copyOfficialGame(reducer(live, togglePauseTransmissionLine(100000)));
  const saved = parseSave(JSON.parse(JSON.stringify(serializeSave(live))));
  expect(saved).not.toBeNull();
  const restored = copyOfficialGame(
    reducer(reducer(undefined, resume(saved!.game)), loaded()),
  );
  for (let i = 0; i < 3; i++) {
    tickState(live);
    tickState(restored);
  }
  expect(currentTick(restored)).toEqual(currentTick(live));
  expect(restored.transmission).toEqual(live.transmission);
});
it("formats calendar month ends accurately across a leap year without inventing inherited starts", () => {
  expect(agreementDate(182 * MINUTES_PER_MONTH, true)).toBe("29 Feb 2020");
  expect(agreementDate(194 * MINUTES_PER_MONTH, true)).toBe("28 Feb 2021");
});

it("charges supplier-ready minimums with zero demand, without phantom energy", () => {
  for (const _paused of [false, true]) {
    const game = at(0);
    game.transmission!.buyingRule = "NONE";

    request(game, 0);
    tickState(game);
    const now = currentTick(game)!;
    expect(now.expensesImports).toBeGreaterThan(0);
    expect(now.importedW).toBe(0);
    expect(now.importedKgco2e).toBe(0);
    expect(now.exportedW).toBe(0);
    expect(game.transmission!.agreementAccounts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          agreementId: "champlain-nuclear",
          accountedThroughMinute: TICK_MINUTES,
          months: [
            expect.objectContaining({
              usefulMWh: 0,
              payment: expect.any(Number),
            }),
          ],
        }),
      ]),
    );
  }
});

it("records available, useful and payment separately and rejects forged history", () => {
  const game = at(0);
  request(game, 1e6);
  tickState(game);
  const raw = JSON.parse(JSON.stringify(serializeSave(game)));
  expect(parseSave(raw)).not.toBeNull();
  const account = game.transmission!.agreementAccounts![0];
  expect(account.months[0].availableMWh).toBeGreaterThan(
    account.months[0].usefulMWh,
  );
  for (const mutate of [
    (save: typeof raw) => {
      save.game.transmission.agreementAccounts[0].months[0].payment += 1;
    },
    (save: typeof raw) => {
      save.game.transmission.agreementAccounts[0].months[0].usefulMWh = 1e20;
    },
    (save: typeof raw) => {
      save.game.transmission.agreementAccounts[0].accountedThroughMinute +=
        TICK_MINUTES;
    },
    (save: typeof raw) => {
      save.game.transmission.agreementAccounts[0].agreementId = "invented";
    },
    (save: typeof raw) => {
      save.game.transmission.agreementAccounts[0].months[0].month += 1;
    },
  ]) {
    const forged = cloneDeep(raw);
    mutate(forged);
    expect(parseSave(forged)).toBeNull();
  }
  const before = JSON.stringify(game.transmission!.agreementAccounts);
  generateForecastTimeline(
    game,
    currentTick(game)!.cash,
    currentTick(game)!.customers,
    96,
  );
  expect(JSON.stringify(game.transmission!.agreementAccounts)).toBe(before);
});

it("rejects internally consistent stale accounts before a resumed settlement can encounter a gap", () => {
  const game = at(0);
  request(game, 1e6);
  tickState(game);
  const stale = cloneDeep(game.transmission!.agreementAccounts);
  tickState(game);
  const raw = JSON.parse(JSON.stringify(serializeSave(game)));
  const valid = parseSave(raw)!;
  expect(valid).not.toBeNull();
  expect(() => tickState(copyOfficialGame(valid.game))).not.toThrow();
  raw.game.transmission.agreementAccounts = stale;
  expect(parseSave(raw)).toBeNull();
});

it("prorates half-open terms and records the final elapsed interval before expiry exactly once", () => {
  expect(agreementIntervalMinutes(0, 15, 5, 10)).toBe(5);
  expect(agreementIntervalMinutes(0, 15, 15, 30)).toBe(0);
  const game = at(239);
  game.date = getDateFromMinute(agreementYearMinute(2025) - TICK_MINUTES, 2005);
  // Keep the engine's clamped last monthly frame and completed-month ownership.
  game.monthlyHistory = Array.from(
    { length: 239 },
    () => ({ year: 2024, month: 11 }) as (typeof game.monthlyHistory)[number],
  );
  game.timeline.forEach((tick, index) => {
    tick.minute = 239 * MINUTES_PER_MONTH + index * TICK_MINUTES;
  });
  game.facilities = [];
  tickState(game);
  const accounts = cloneDeep(game.transmission!.agreementAccounts);
  expect(
    accounts!.every(
      (account) => account.accountedThroughMinute === agreementYearMinute(2025),
    ),
  ).toBe(true);
  expect(accounts!.every((account) => account.months.length === 1)).toBe(true);
  expect(currentTick(game)!.entitlementImportedW).toBe(0);
  tickState(game);
  expect(game.transmission!.agreementAccounts).toEqual(accounts);
});

it("preserves existing delivered-energy promises while future offers bind monthly-energy terms", () => {
  const game = at();
  game.transmission!.acceptedAgreements = [
    powerAgreementQuote(game, "champlain-nuclear", 1)!.receipt,
  ];
  const raw = JSON.parse(JSON.stringify(serializeSave(game)));
  raw.schemaVersion = 10;
  stripTerritoryStateForLegacySave(raw.game);
  delete raw.game.transmission.inheritedAgreementTerms;
  for (const receipt of raw.game.transmission.acceptedAgreements)
    delete receipt.termsVersion;
  const migrated = parseSave(raw)!;
  expect(migrated).not.toBeNull();
  expect(migrated.game.transmission!.inheritedAgreementTerms).toBe(1);
  expect(migrated.game.transmission!.acceptedAgreements![0].termsVersion).toBe(
    1,
  );
  expect(migrated.game.timeline).toEqual(raw.game.timeline);
  const live = copyOfficialGame(migrated.game);
  const forecast = generateForecastTimeline(
    live,
    currentTick(live)!.cash,
    0,
    2,
  );
  expect(forecast[1].entitlementImportedW).toBe(0);
  expect(forecast[1].expensesImports).toBe(0);
  const nextOffer = powerAgreementQuote(live, "champlain-quebec")!;
  expect(nextOffer.receipt.termsVersion).toBe(3);
});

it("reduces the payable minimum to zero when the supplier has no available power", () => {
  const game = at(0);
  request(game, 0);
  const availability = Transmission.firmIntertieOfferLimits;
  jest
    .spyOn(Transmission, "firmIntertieOfferLimits")
    .mockImplementation((...args) => ({
      ...availability(...args),
      importLimitW: 0,
    }));
  tickState(game);
  expect(currentTick(game)!.expensesImports).toBe(0);
  expect(Object.values(currentTick(game)!.agreementAvailableMWh!)).toEqual([
    0, 0,
  ]);
});

it("uses the dispatch timestamp's shared physical supply when an agreement interval starts before peak scarcity", () => {
  const game = at(96);
  game.difficulty = "CEO";
  game.utilityExpansion!.acquisitions.push({
    targetId: "valley-electric",
    minute: 0,
    financed: false,
    transferredCustomers: 159000,
  });
  game.transmission!.lines.push(inheritedConnection("valley-electric", 2));
  game.monthlyHistory = Array.from(
    { length: 96 },
    () => ({ year: 2012, month: 12 }) as (typeof game.monthlyHistory)[number],
  );
  game.date = getDateFromMinute(game.date.minute + 16 * 60 + 45, 2005);
  game.facilities = [];
  const next = getTimeFromTimeline(
    game.date.minute + TICK_MINUTES,
    game.timeline,
  )!;
  next.demandW = 1e9;
  next.temperatureC = -30;
  DEMAND_TYPES.forEach((type) => {
    next.demandByType[type] = type === "Residential" ? 1e9 : 0;
  });
  tickState(game);
  const now = currentTick(game)!;
  expect(now.minute % MINUTES_PER_MONTH).toBe(17 * 60);
  const pool = physicalNeighborImportSupplyW(
    INHERITED_CONNECTIONS.champlain,
    intertieContextForGame(game),
    now.minute,
    now,
  );
  expect(now.demandW).toBe(1e9);
  expect(now.entitlementImportedW).toBeGreaterThan(0);
  expect(now.importedW).toBeLessThanOrEqual(pool + 1);
});

it("v3 defers unused monthly energy payment until the exclusive month end", () => {
  const game = at(0);
  game.transmission!.inheritedAgreementTerms = 3;
  game.transmission!.buyingRule = "NONE";
  request(game, 0);
  tickState(game);
  expect(currentTick(game)!.expensesImports).toBe(0);
  expect(game.transmission!.agreementAccounts![0].months[0].payment).toBe(0);
  expect(game.transmission!.agreementAccounts![0].months[0]).toHaveProperty(
    "availableValue",
  );
});

it("uses fully paid v2 supply before v3 monthly energy credit in a mixed-version month", () => {
  jest.spyOn(Transmission, "adjacentMarketPricePerMWh").mockReturnValue(20);
  const accepted = powerAgreementQuote(
    at(),
    "champlain-nuclear",
    3,
    10,
  )!.receipt;
  const game = at(180);
  game.transmission!.acceptedAgreements = [accepted];
  game.transmission!.buyingRule = "NONE";
  game.monthlyHistory = Array.from(
    { length: 180 },
    () => ({ year: 2019, month: 11 }) as (typeof game.monthlyHistory)[number],
  );
  game.facilities = [];
  for (let i = 0; i < 96; i++) {
    const frame = getTimeFromTimeline(
      game.date.minute + TICK_MINUTES,
      game.timeline,
    )!;
    frame.demandW = 80e6;
    DEMAND_TYPES.forEach((type) => {
      frame.demandByType[type] = type === "Residential" ? 80e6 : 0;
    });
    tickState(game);
  }
  const accounts = game.transmission!.agreementAccounts!;
  const inherited = accounts.find(
    (account) => account.agreementId === "champlain-quebec",
  )!;
  const replacement = accounts.find(
    (account) => account.agreementId !== "champlain-quebec",
  )!;
  expect(inherited.termsVersion).toBe(2);
  expect(replacement.termsVersion).toBe(3);
  const paid = inherited.months[0];
  const minimum = replacement.months[0];
  expect(paid.usefulMWh).toBeCloseTo(paid.availableMWh, 6);
  expect(minimum.usefulMWh / minimum.availableMWh).toBeCloseTo(23 / 95, 10);
  expect(minimum.payment).toBeCloseTo(minimum.availableValue! * 0.7, 6);
  expect(paid.payment).toBeGreaterThan(0);
});

afterEach(() => jest.restoreAllMocks());

it("binds 1–10 whole years to canonical duration, discount, action and saved receipt", () => {
  const game = at();
  expect(agreementDurationDiscount(1)).toBeCloseTo(0.01, 12);
  expect(agreementDurationDiscount(10)).toBeCloseTo(0.2, 12);
  for (const years of [1, 4, 10]) {
    const quote = powerAgreementQuote(game, "champlain-nuclear", 3, years)!;
    const action = {
      blockId: quote.id,
      quoteKey: quote.quoteKey,
      durationYears: years,
    };
    expect(quote.receipt.endMinute - quote.receipt.startMinute).toBe(
      years * 12 * MINUTES_PER_MONTH,
    );
    expect(quote.minimumMWhPerMonth).toBeCloseTo(
      quote.maximumMWhPerMonth * 0.7,
      9,
    );
    expect(validPowerAgreementAction(game, action)).toBe(true);
    expect(
      validPowerAgreementAction(game, {
        ...action,
        durationYears: years === 1 ? 10 : 1,
      }),
    ).toBe(false);
    const signed = copyOfficialGame(
      reducer(game, acceptPowerAgreement(action)),
    );
    const raw = JSON.parse(JSON.stringify(serializeSave(signed)));
    expect(parseSave(raw)?.game.transmission!.acceptedAgreements).toEqual([
      quote.receipt,
    ]);
    for (const invalid of [undefined, 0, 11, 1.5, "5", null]) {
      const forged = cloneDeep(raw);
      forged.game.transmission.acceptedAgreements[0].durationYears = invalid;
      expect(parseSave(forged)).toBeNull();
    }
  }
  for (const durationYears of [0, 11, 1.5, NaN, Infinity]) {
    expect(
      powerAgreementQuote(game, "champlain-nuclear", 3, durationYears),
    ).toBeUndefined();
  }
});

it.each([20, -40])(
  "quotes new v3 terms exactly 1%% or 20%% below the current market at %s°C",
  (temperatureC) => {
    const game = at();
    currentTick(game)!.temperatureC = temperatureC;
    const spot = adjacentMarketPricePerMWh(
      INHERITED_CONNECTIONS.champlain,
      intertieContextForGame(game),
      game.date.minute,
      currentTick(game)!,
    );
    for (const [years, fraction] of [
      [1, 0.99],
      [10, 0.8],
    ]) {
      const quote = powerAgreementQuote(game, "champlain-nuclear", 3, years)!;
      expect(quote.priceToday).toBeCloseTo(spot * fraction, 10);
      expect(quote.receipt).toMatchObject({
        signingMarketPricePerMWh: spot,
        signingTemperatureC: temperatureC,
      });
    }
  },
);

it("picks up a newly signed agreement on a previously read company ledger", () => {
  const game = at();
  game.transmission!.acceptedAgreements = [];
  const quote = powerAgreementQuote(game, "champlain-nuclear")!;
  const id = `${quote.id}:0`;
  expect(
    connectionAgreements(game, "champlain").some((term) => term.id === id),
  ).toBe(false);
  expect(
    acceptAgreement(game, { blockId: quote.id, quoteKey: quote.quoteKey }),
  ).toBe(true);
  expect(connectionAgreements(game, "champlain")).toContainEqual(
    expect.objectContaining({ id, startMinute: quote.receipt.startMinute }),
  );
});

it("indexes each signed ceiling from its own signing CPI and preserves the authored older promises", () => {
  const game = at();
  for (const termsVersion of [1, 2] as const) {
    game.transmission!.acceptedAgreements = [];
    const receipt = powerAgreementQuote(
      game,
      "champlain-nuclear",
      termsVersion,
    )!.receipt;
    expect(Object.keys(receipt)).toHaveLength(6);
    game.transmission!.acceptedAgreements = [receipt];
    const source = connectionAgreements(game, "champlain").find(
      (entry) => !entry.inherited,
    )!;
    expect(source.pricePerMWh).toBe(70);
    expect(source.priceToday).toBe(agreementPrice(game, 70));
  }
  game.transmission!.acceptedAgreements = [];
  game.transmission!.inheritedAgreementTerms = 3;
  currentTick(game)!.temperatureC = -40;
  const first = powerAgreementQuote(game, "champlain-nuclear", 3, 1)!;
  game.transmission!.acceptedAgreements = [first.receipt];
  game.date = getDateFromMinute(168 * MINUTES_PER_MONTH, 2005);
  const second = powerAgreementQuote(game, "champlain-quebec", 3, 10)!;
  game.transmission!.acceptedAgreements.push(second.receipt);
  const sources = connectionAgreements(
    game,
    "champlain",
    agreementYearMinute(2020),
  );
  expect(
    sources.find(
      (source) => source.inherited && source.id === "champlain-quebec",
    )!.pricePerMWh,
  ).toBe(60);
  for (const quote of [first, second]) {
    const source = sources.find((entry) => entry.id === `${quote.id}:0`)!;
    expect(
      agreementPrice(game, source.pricePerMWh, quote.receipt.acceptedMinute),
    ).toBeCloseTo(quote.receipt.signingMarketPricePerMWh!, 10);
  }
  const futureMinute = agreementYearMinute(2021);
  const market = jest
    .spyOn(Transmission, "adjacentMarketPricePerMWh")
    .mockReturnValue(500);
  for (const quote of [first, second]) {
    const source = connectionAgreements(game, "champlain", futureMinute).find(
      (entry) => entry.id === `${quote.id}:0`,
    )!;
    expect(source.priceToday).toBeCloseTo(
      (quote.priceToday * agreementPrice(game, 1, futureMinute)) /
        agreementPrice(game, 1, quote.receipt.acceptedMinute),
      10,
    );
  }
  market.mockReturnValue(5);
  expect(
    connectionAgreements(game, "champlain", futureMinute).find(
      (entry) => entry.id === `${second.id}:0`,
    )!.priceToday,
  ).toBeCloseTo(4, 10);
});

it("settles and reloads a v3 signing ceiling above the old authored ceiling, using bounded historical quote conditions", () => {
  const game = playedAgreement();
  runMonths(game, 24);
  game.transmission!.acceptedAgreements = [];
  currentTick(game)!.temperatureC = -40;
  const quote = powerAgreementQuote(game, "champlain-nuclear", 3, 1)!;
  const payload = {
    blockId: quote.id,
    quoteKey: quote.quoteKey,
    durationYears: 1,
    signingMarketPricePerMWh: 1,
    signingTemperatureC: 100,
  };
  const signed = copyOfficialGame(reducer(game, acceptPowerAgreement(payload)));
  expect(signed.transmission!.acceptedAgreements).toEqual([quote.receipt]);
  request(signed, 500e6);
  signed.timeline[1].temperatureC = -40;
  tickState(signed);
  const row = signed.transmission!.agreementAccounts!.find(
    (account) => account.agreementId === `${quote.id}:0`,
  )!.months[0];
  expect(row.usefulMWh).toBeGreaterThan(0);
  expect(row.availableValue! / row.availableMWh).toBeGreaterThan(
    agreementPrice(signed, 70),
  );
  // Old acceptance weather can leave the rolling timeline; validate its canonical seeded snapshot.
  signed.timeline[0].temperatureC = 20;
  expect(validPowerAgreements(signed)).toBe(true);
  expect(validUtilityExpansion(signed)).toBe(true);
  const raw = JSON.parse(JSON.stringify(serializeSave(signed)));
  const parsed = parseSave(raw);
  expect(parsed).not.toBeNull();
  const restored = copyOfficialGame(parsed!.game);
  for (let i = 0; i < 3; i++) {
    tickState(signed);
    tickState(restored);
  }
  expect(restored.transmission).toEqual(signed.transmission);
  expect(currentTick(restored)).toEqual(currentTick(signed));
});

it.each([5, 250])(
  "caps actual v3 dispatch below the unchanged current spot price %s",
  (price) => {
    const game = at(0);
    game.transmission!.inheritedAgreementTerms = 3;
    // A falling market between interval start and dispatch catches stale-price capping.
    const next = game.timeline[1];
    jest
      .spyOn(Transmission, "adjacentMarketPricePerMWh")
      .mockImplementation((_id, _context, minute) =>
        minute === next.minute ? price : 500,
      );
    request(game, 500e6);
    tickState(game);
    const now = currentTick(game)!;
    for (const [id, usefulMWh] of Object.entries(now.agreementUsefulMWh!)) {
      expect(usefulMWh).toBeGreaterThan(0);
      expect(now.agreementPayments![id] / usefulMWh).toBeLessThanOrEqual(
        price * 0.8 + 1e-8,
      );
    }
  },
);

it("credits shifted monthly MWh and closes one prorated weighted-rate minimum, without phantom delivery", () => {
  const game = at(0);
  game.transmission!.inheritedAgreementTerms = 3;
  const profiles = [
    [80, 0],
    [0, 80],
  ];
  const payments = profiles.map((profile) => {
    const ledger = cloneDeep(game);
    for (let i = 0; i < 2; i++) {
      const usefulMWh = profile[i];
      const row = {
        agreementId: "champlain-nuclear",
        availableMWh: 100,
        usefulMWh,
        availableValue: 2000,
        usefulValue: usefulMWh * 20,
        payment: usefulMWh * 20,
      };
      const start = (i * MINUTES_PER_MONTH) / 2;
      const topUp = recordAgreementSettlements(
        ledger,
        start,
        start + MINUTES_PER_MONTH / 2,
        [row],
      );
      expect(topUp).toBe(i === 0 ? 0 : 1200);
      expect(ledger.transmission!.agreementAccounts![0].months[0].payment).toBe(
        profile.slice(0, i + 1).reduce((sum, energy) => sum + energy * 20, 0) +
          (i === 1 ? 1200 : 0),
      );
    }
    return ledger.transmission!.agreementAccounts![0].months[0];
  });
  expect(payments[0]).toEqual(payments[1]);
  expect(payments[0].payment).toBe(2800);
  const aboveMinimum = {
    agreementId: "champlain-nuclear",
    availableMWh: 100,
    usefulMWh: 75,
    availableValue: 2000,
    usefulValue: 1500,
    payment: 1500,
  };
  expect(
    recordAgreementSettlements(cloneDeep(game), 0, MINUTES_PER_MONTH, [
      aboveMinimum,
    ]),
  ).toBe(0);
  const outage = {
    ...aboveMinimum,
    availableMWh: 0,
    usefulMWh: 0,
    availableValue: 0,
    usefulValue: 0,
    payment: 0,
  };
  expect(
    recordAgreementSettlements(cloneDeep(game), 0, MINUTES_PER_MONTH, [outage]),
  ).toBe(0);
});

it("bills the real v3 month once with zero demand, preserves schema11 promises, and rejects forged weighted meters", () => {
  const game = at(0);
  game.transmission!.inheritedAgreementTerms = 3;

  game.facilities = [];
  game.timeline.forEach((tick) => {
    tick.customers = 0;
    tick.demandW = 0;
    for (const type of DEMAND_TYPES) tick.demandByType[type] = 0;
  });
  for (let i = 0; i < 48; i++) {
    tickState(game);
    expect(
      game.transmission!.agreementAccounts!.every(
        (account) => account.months[0].payment === 0,
      ),
    ).toBe(true);
  }
  const rawV3 = JSON.parse(JSON.stringify(serializeSave(game)));
  expect(parseSave(rawV3)).not.toBeNull();
  const restored = copyOfficialGame(
    reducer(reducer(undefined, resume(parseSave(rawV3)!.game)), loaded()),
  );
  for (const mutate of [
    (save: typeof rawV3) => {
      save.game.transmission.agreementAccounts[0].months[0].availableValue = 1e20;
    },
    (save: typeof rawV3) => {
      save.game.transmission.agreementAccounts[0].months[0].usefulValue = 1;
    },
    (save: typeof rawV3) => {
      save.game.transmission.agreementAccounts[0].months[0].payment += 1;
    },
  ]) {
    const forged = cloneDeep(rawV3);
    mutate(forged);
    expect(parseSave(forged)).toBeNull();
  }
  for (let i = 0; i < 47; i++) {
    tickState(game);
    tickState(restored);
    expect(
      game.transmission!.agreementAccounts!.every(
        (account) => account.months[0].payment === 0,
      ),
    ).toBe(true);
  }
  tickState(game);
  tickState(restored);
  expect(game.date.minute).toBe(MINUTES_PER_MONTH);
  expect(restored!.transmission).toEqual(game.transmission);
  expect(currentTick(restored!)!.cash).toBe(currentTick(game)!.cash);
  for (const account of game.transmission!.agreementAccounts!) {
    expect(account.accountedThroughMinute).toBe(MINUTES_PER_MONTH);
    expect(account.months[0].payment).toBeCloseTo(
      account.months[0].availableValue! * 0.7,
      6,
    );
    expect(account.months[0].usefulMWh).toBe(0);
  }
  expect(currentTick(game)!.importedW).toBe(0);
  const before = cloneDeep(game.transmission!.agreementAccounts);
  tickState(game);
  expect(
    game.transmission!.agreementAccounts!.map((account) => account.months[0]),
  ).toEqual(before!.map((account) => account.months[0]));
  const legacy = at(0);
  request(legacy, 0);
  tickState(legacy);
  const raw = JSON.parse(JSON.stringify(serializeSave(legacy)));
  raw.schemaVersion = 11;
  stripTerritoryStateForLegacySave(raw.game);
  expect(parseSave(raw)?.game.transmission).toEqual(legacy.transmission);
});

it("allows all canonical annual renewal cycles beyond the old six-receipt limit", () => {
  const game = at();
  for (let i = 0; i < 5; i++) {
    game.date = getDateFromMinute(agreementYearMinute(2018 + i), 2005);
    for (const blockId of ["champlain-nuclear", "champlain-quebec"]) {
      const quote = powerAgreementQuote(game, blockId, 3, 1)!;
      expect(quote).toBeDefined();
      (game.transmission!.acceptedAgreements ??= []).push(quote.receipt);
    }
  }
  expect(game.transmission!.acceptedAgreements).toHaveLength(10);
  expect(validPowerAgreements(game)).toBe(true);
});

it.each([48, 72])(
  "real reducer gives equal monthly energy credit when %s full-delivery intervals shift",
  (usedTicks) => {
    jest.spyOn(Transmission, "adjacentMarketPricePerMWh").mockReturnValue(20);
    const rows = [false, true].map((late) => {
      const game = at(0);
      game.transmission!.inheritedAgreementTerms = 3;
      game.transmission!.buyingRule = "NONE";
      game.facilities = [];
      for (let i = 0; i < 96; i++) {
        const used = late ? i >= 96 - usedTicks : i < usedTicks;
        const frame = getTimeFromTimeline(
          game.date.minute + TICK_MINUTES,
          game.timeline,
        )!;
        frame.demandW = used ? 209e6 : 0;
        DEMAND_TYPES.forEach((type) => {
          frame.demandByType[type] = type === "Residential" ? frame.demandW : 0;
        });
        tickState(game);
      }
      return game.transmission!.agreementAccounts!.map(
        (account) => account.months[0],
      );
    });
    expect(rows[0]).toEqual(rows[1]);
    for (const row of rows[0]) {
      expect(row.usefulMWh / row.availableMWh).toBeCloseTo(usedTicks / 96, 10);
      expect(row.payment).toBeCloseTo(
        Math.max(row.usefulMWh, row.availableMWh * 0.7) * 16,
        6,
      );
    }
  },
);

it("rejects historical agreement delivery above the capacity recorded for that tick", () => {
  const game = at(0);
  const raw = JSON.parse(JSON.stringify(serializeSave(game)));
  expect(parseSave(raw)).not.toBeNull();
  const tick = raw.game.timeline[0];
  tick.entitlementImportedW = 50e6;
  tick.importedW = Math.max(tick.importedW, 50e6);
  tick.entitlementImportCapacityW = 0;
  expect(parseSave(raw)).toBeNull();
});

it.each(["NONE", "SHORTAGES"] as const)(
  "preserves agreement supply used to charge storage under %s",
  (buyingRule) => {
    const game = at(0);
    game.transmission!.buyingRule = buyingRule;
    game.transmission!.sellingRule = "NONE";
    const base = game.facilities[0];
    const generator: GeneratorOperatingType = {
      ...base,
      fuel: "Natural Gas",
      id: 100,
      peakW: 100e6,
      currentW: 0,
      yearsToBuildLeft: 0,
      spinMinutes: 1,
      minimumStableOutput: 0,
      paused: false,
      tracksStarts: false,
    } as GeneratorOperatingType;
    const battery: StorageOperatingType = {
      ...STORAGE({ ...game, date: { ...game.date, year: 2030 } }, 1000e6).find(
        (facility) => facility.name === "Battery",
      )!,
      id: 101,
      peakW: 100e6,
      currentW: 0,
      currentWh: 0,
      yearsToBuildLeft: 0,
      minuteCreated: 0,
      spinMinutes: 1,
      paused: false,
      roundTripEfficiency: 0.8,
      hourlyLoss: 0,
      loanAmountLeft: 0,
      loanAmountTotal: 0,
      loanMonthlyPayment: 0,
      interestRate: 0,
      lifetimeWh: 0,
      lifetimePotentialWh: 0,
      lifetimeRevenue: 0,
      lifetimeExpenses: 0,
    };
    request(game, 100e6);
    game.facilities = [generator, battery];
    tickState(game);
    const now = currentTick(game)!;
    // The paid agreements serve both local load and storage before the more expensive gas plant.
    expect(now.storageChargeW).toBeCloseTo(100e6, 0);
    expect(now.supplyW).toBeCloseTo(now.demandW, 0);
    expect(
      game.facilities.find((facility) => facility.id === generator.id)!
        .currentW,
    ).toBe(0);
    expect(now.entitlementImportedW).toBeCloseTo(
      now.demandW + now.storageChargeW!,
      0,
    );
    expect(now.importedW).toBe(now.entitlementImportedW);
    expect(now.entitlementImportedW).toBeLessThanOrEqual(
      now.entitlementImportCapacityW!,
    );
    expect(game.transmission!.lines).toEqual([]);
    expect(now.exportedW).toBe(0);
  },
);

it.each([0, 15])(
  "includes exclusive monthly minimums in forecast cash and the closing month from offset %s",
  (offset) => {
    const game = at(0);
    game.transmission!.inheritedAgreementTerms = 3;

    game.facilities = [];
    game.timeline.forEach((tick) => {
      tick.customers = 0;
      tick.demandW = 0;
      for (const type of DEMAND_TYPES) tick.demandByType[type] = 0;
    });
    const now = currentTick(game)!;
    game.timeline = generateNewTimeline(game, now.cash, now.customers);
    const expected = summarizeTimeline(game.timeline, game.startingYear);
    expect(expected.expensesImports).toBeGreaterThan(0);
    runMonths(game, 1);
    expect(game.monthlyHistory[0].expensesImports).toBeCloseTo(
      expected.expensesImports!,
      6,
    );
    expect(game.monthlyHistory[0].cash).toBeCloseTo(expected.cash, 6);

    if (offset) tickState(game);
    const accounts: NonNullable<
      NonNullable<typeof game.transmission>["agreementAccounts"]
    > = [];
    const timeline = generateForecastTimeline(
      game,
      currentTick(game)!.cash,
      currentTick(game)!.customers,
      48,
      60,
      (state) => {
        accounts.splice(
          0,
          accounts.length,
          ...state.transmission!.agreementAccounts!,
        );
      },
    );
    const months = summarizeTimelineByMonth(timeline, game.startingYear);
    for (const month of months) {
      const index = (month.year - game.startingYear) * 12 + month.month - 1;
      const payment = accounts.reduce(
        (sum, account) =>
          sum +
          (account.months.find((row) => row.month === index)?.payment ?? 0),
        0,
      );
      const complete = accounts.every(
        (account) =>
          account.accountedThroughMinute >= (index + 1) * MINUTES_PER_MONTH,
      );
      expect(payment > 0).toBe(complete);
      expect(month.expensesImports).toBeCloseTo(payment, 6);
    }
  },
);

it("keeps the closing minimum in the finance projection when the current frame is the last in the month", () => {
  const game = at(0);
  game.transmission!.inheritedAgreementTerms = 3;

  game.facilities = [];
  game.timeline.forEach((tick) => {
    tick.customers = 0;
    tick.demandW = 0;
    for (const type of DEMAND_TYPES) tick.demandByType[type] = 0;
  });
  for (let i = 0; i < 95; i++) tickState(game);
  const closingCash = forecastMonthClosingCashAtCustomerRate(
    game,
    game.dollarsPerkWh,
  );
  expect(closingCash).toBeLessThan(currentTick(game)!.cash);
  expect(
    selectProjection(game, currentTick(game)!).financeProjected[0].cash,
  ).toBeCloseTo(closingCash, 6);
});

it("retains settled agreement accounts and the closing month when acquiring a territory", () => {
  let game = at(0);
  currentTick(game)!.cash = 10e9;
  game.transmission!.inheritedAgreementTerms = 3;

  game.facilities = [];
  game.timeline.forEach((tick) => {
    tick.customers = 0;
    tick.demandW = 0;
    for (const type of DEMAND_TYPES) tick.demandByType[type] = 0;
  });
  let settled: GameType | undefined;
  const timeline = generateForecastTimeline(
    game,
    currentTick(game)!.cash,
    currentTick(game)!.customers,
    97,
    TICK_MINUTES,
    (state, tick) => {
      if (tick.minute === MINUTES_PER_MONTH) settled = copyOfficialGame(state);
    },
  );
  expect(settled).toBeDefined();
  game = settled!;
  game.timeline = timeline;
  game.date = getDateFromMinute(MINUTES_PER_MONTH, game.startingYear);
  const before = cloneDeep(currentTick(game)!);
  expect(before.agreementClosingExpenses!["0"]).toBeGreaterThan(0);
  expect(
    Object.values(before.agreementPayments!).some((payment) => payment > 0),
  ).toBe(true);
  const closedBefore = summarizeTimelineByMonth(
    game.timeline,
    game.startingYear,
  )[0];
  const quote = acquisitionQuote(game, "valley-electric")!;
  expect(quote).toBeDefined();
  game = copyOfficialGame(
    reducer(
      game,
      acquireUtility({
        targetId: "valley-electric",
        financed: false,
        quoteKey: quote.quoteKey,
      }),
    ),
  );
  const after = currentTick(game)!;
  for (const field of [
    "agreementAvailableMWh",
    "agreementUsefulMWh",
    "agreementPayments",
    "agreementUsefulValues",
    "agreementClosingExpenses",
    "agreementUnusedExpenses",
    "expensesImports",
  ] as const)
    expect(after[field]).toEqual(before[field]);
  const closedAfter = summarizeTimelineByMonth(
    game.timeline,
    game.startingYear,
  )[0];
  expect(closedAfter.expensesImports).toBeCloseTo(
    closedBefore.expensesImports!,
    6,
  );
  expect(closedAfter.cash).toBeCloseTo(closedBefore.cash, 6);
  expect(closedAfter.netWorth).toBeCloseTo(closedBefore.netWorth, 6);
});
