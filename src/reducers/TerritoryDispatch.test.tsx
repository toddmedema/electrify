import { createLegacyAgreementGame } from "../testing/LegacyAgreementFixture";
import { STORAGE } from "../data/Facilities";
import { isStorage } from "../Types";
import { currentTick } from "../helpers/GameSelectors";
import { createGame } from "../testing/Simulator";
import type { GameType, GeneratorOperatingType } from "../Types";
import { tickState } from "./Game";
import { acquisitionQuote, transferUtility } from "../helpers/Expansion";
import {
  acceptAgreement,
  powerAgreementQuote,
  connectionAgreements,
} from "../helpers/PowerAgreements";
import { assetSeller } from "../helpers/UtilityMarket";
import { ACROSS_THE_VALLEY_MARKET } from "../data/UtilityExpansion";
import {
  borderingGame,
  buyCompetitorRoutes,
} from "../testing/AcquisitionFixtures";
import { runMonths } from "../testing/SimulationTestHelpers";

function isolated() {
  const game = borderingGame(["ridge-electric"], { seed: 61, cash: 1e9 });
  const quote = acquisitionQuote(game, "ridge-electric")!;
  transferUtility(game, {
    targetId: "ridge-electric",
    financed: false,
    quoteKey: quote.quoteKey,
  });
  game.facilities = [];

  game.transmission!.buyingRule = "NONE";
  game.transmission!.sellingRule = "NONE";
  return game;
}
function demand(game: GameType, demandW = 600e6) {
  const next = game.timeline.find((t) => t.minute > game.date.minute)!;
  next.demandW = demandW;
  Object.keys(next.demandByType).forEach((k) => {
    next.demandByType[k as keyof typeof next.demandByType] =
      k === "Residential" ? demandW : 0;
  });
}
it("neighbor contracts are finite, nonstacking and terminate as external supply on acquisition", () => {
  let game = createLegacyAgreementGame({ scenarioId: 116, seed: 61 });
  currentTick(game)!.cash = 1e9;
  const quote = powerAgreementQuote(game, "ridge-purchase", 1)!;
  expect(quote).toBeDefined();
  expect(quote.deliverableW).toBeLessThanOrEqual(30e6);
  expect(
    acceptAgreement(game, {
      blockId: quote.id,
      quoteKey: quote.quoteKey,
      durationYears: 1,
    }),
  ).toBe(true);
  expect(powerAgreementQuote(game, "ridge-purchase")).toBeUndefined();
  // Buying the seller needs wired company land on its border.
  game = buyCompetitorRoutes(game, ["ridge-electric"]);
  runMonths(game, 3);
  const before = connectionAgreements(game, "champlain").find(
    (s) => s.id === "ridge-purchase:0",
  )!;
  expect(before.active).toBe(true);
  expect(before.endMinute).toBeGreaterThan(before.startMinute);
  const acquisition = acquisitionQuote(game, "ridge-electric")!;
  expect(
    transferUtility(game, {
      targetId: "ridge-electric",
      financed: false,
      quoteKey: acquisition.quoteKey,
    }),
  ).toBe(true);
  expect(
    connectionAgreements(game, "champlain").find((s) => s.id === before.id)!
      .active,
  ).toBe(false);
  expect(
    game.facilities.some(
      (f) =>
        assetSeller(ACROSS_THE_VALLEY_MARKET, f.startingAssetId)?.id ===
        "ridge-electric",
    ),
  ).toBe(true);
  expect(powerAgreementQuote(game, "ridge-purchase")).toBeUndefined();
  expect(game.transmission!.lines).toEqual([]);
});

it("does not buy redundant agreement power after native wind has charged storage", () => {
  const game = isolated();
  const wind = createGame({ scenarioId: 116, seed: 61 }).facilities.find(
    (facility): facility is GeneratorOperatingType =>
      !isStorage(facility) && facility.fuel === "Wind",
  )!;
  const battery = STORAGE(
    { ...game, date: { ...game.date, year: 2025 } },
    100e6,
  ).find((facility) => facility.name === "Battery")!;
  game.facilities = [
    {
      ...wind,
      id: 900,
      peakW: 100e6,
      annualOutputDegradation: 0,
    },
    {
      ...battery,
      id: 901,
      peakW: 50e6,
      roundTripEfficiency: 1,
      currentW: 0,
      currentWh: 0,
      yearsToBuildLeft: 0,
      minuteCreated: 0,
      loanAmountTotal: 0,
      loanAmountLeft: 0,
      loanMonthlyPayment: 0,
      interestRate: 0,
      lifetimeWh: 0,
      lifetimePotentialWh: 0,
      lifetimeRevenue: 0,
      lifetimeExpenses: 0,
      hourlyLoss: 0,
    },
  ];
  demand(game, 50e6);
  game.timeline.find((t) => t.minute > game.date.minute)!.windKph = 45;
  tickState(game);
  const now = currentTick(game)!;
  expect(now.supplyByFuel.Wind).toBe(100e6);
  expect(now.storageChargeW).toBe(50e6);
  expect(now.importedW).toBe(0);
  expect(now.exportedW).toBe(0);
});

it("keeps acquired supply on its own interface when filling a shortage from spot", () => {
  const game = isolated();
  game.transmission!.buyingRule = "SHORTAGES";
  demand(game);
  tickState(game);
  const now = currentTick(game)!;
  const line = game.transmission!.lines[0];
  expect(now.importedW).toBeGreaterThan(now.entitlementImportedW!);
  expect(line.currentFlowW).toBeLessThanOrEqual(line.capacityW);
  expect(now.importedW).toBeGreaterThan(line.capacityW);
});
