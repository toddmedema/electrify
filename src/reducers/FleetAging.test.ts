import { runMonths } from "../testing/RunMonths";
import { DEFAULT_CUSTOM_SCENARIO } from "../data/Scenarios";
import { roundTrip } from "../testing/SaveForgery";
import { buildFacilityHelper } from "../engine/Projects";
import { completeRenewal, scheduledRenewal } from "../helpers/FacilityRenewal";
import { parseSave, serializeSave } from "../SaveGame";
import { FacilityOperatingType, isStorage } from "../Types";
import {
  LOCATIONS,
  DIFFICULTIES,
  DAYS_PER_YEAR,
  TICK_MINUTES,
} from "../Constants";
import { getCostTableIndex } from "../data/Economy";
import { GENERATORS, STORAGE } from "../data/Facilities";
import { getTimeFromTimeline } from "../helpers/DateTime";
import { facilityOutputFactor, usableStorageWh } from "../helpers/Financials";
import { createGame } from "../testing/Simulator";
import { tickState } from "./Game";

const years = (n: number) => n * DAYS_PER_YEAR * 1440;

function dispatchGas(age: number, demandW: number, renewed = false) {
  const game = createGame({ scenarioId: 103, seed: 44 });
  const gas = GENERATORS(game, 1e8, [], []).find(
    (g) => g.gasCycle === "combined",
  )!;
  const minute = game.date.minute + TICK_MINUTES;
  const plant = {
    id: 1,
    minuteCreated: 0,
    lifetimeWh: 0,
    lifetimePotentialWh: 0,
    lifetimeExpenses: 0,
    lifetimeRevenue: 0,
    loanAmountTotal: 0,
    loanMonthlyPayment: 0,
    loanAmountLeft: 0,
    interestRate: 0,
    ...gas,
    yearsToBuildLeft: 0,
    currentW: gas.peakW,
    minuteOperational: minute - years(age),
    spinMinutes: 1,
    renewal: renewed ? { minute, retainedDepreciation: 0 } : undefined,
  };
  game.facilities = [plant];
  game.timeline.forEach((t) => {
    t.demandW = demandW;
  });
  tickState(game);
  return { plant, tick: getTimeFromTimeline(minute, game.timeline)! };
}

it("limits forty-year gas output and restores it on renewal", () => {
  expect(dispatchGas(40, 2e8).plant.currentW / 1e8).toBeCloseTo(0.92304, 4);
  expect(dispatchGas(40, 2e8, true).plant.currentW).toBe(1e8);
});

it("charges fuel and records emissions at the worn heat rate for equal production", () => {
  const old = dispatchGas(40, 8e7).tick;
  const fresh = dispatchGas(40, 8e7, true).tick;
  expect(old.supplyW).toBe(fresh.supplyW);
  expect(old.expensesFuel / fresh.expensesFuel).toBeCloseTo(1.0832, 4);
  expect(old.localKgco2e! / fresh.localKgco2e!).toBeCloseTo(1.0832, 4);
});

it("books lost battery energy even while paused and retains only maintenance O&M", () => {
  const game = createGame({ scenarioId: 103, seed: 44 });
  game.date.year = 2030;
  const quoteDate = game.date;
  const quote = STORAGE(game, 1e8).find((g) => g.name === "Battery")!;
  const minute = game.date.minute + TICK_MINUTES;
  const battery = {
    id: 1,
    minuteCreated: 0,
    lifetimeWh: 0,
    lifetimePotentialWh: 0,
    lifetimeExpenses: 0,
    lifetimeRevenue: 0,
    loanAmountTotal: 0,
    loanMonthlyPayment: 0,
    loanAmountLeft: 0,
    interestRate: 0,
    ...quote,
    currentW: 0,
    yearsToBuildLeft: 0,
    minuteOperational: minute - years(20),
    currentWh: 1e8,
    paused: true,
    hourlyLoss: 0,
  };
  game.facilities = [battery];
  tickState(game);
  const tick = getTimeFromTimeline(minute, game.timeline)!;
  expect(battery.currentWh / 1e8).toBeCloseTo(0.73914, 4);
  expect(tick.storageLossWh + battery.currentWh).toBeCloseTo(1e8);
  expect(facilityOutputFactor(battery, minute)).toBe(1);
  expect(quote.annualOperatingCost).toBeCloseTo(
    400000 *
      DIFFICULTIES[game.difficulty].expensesOM *
      getCostTableIndex(quoteDate, game.startingYear, game.seed),
  );
});

it("round trips the opening fleet and rejects extra charge and altered wear", () => {
  const game = createGame({ scenarioId: 108, seed: 44 });
  const saved = JSON.parse(JSON.stringify(serializeSave(game)));
  expect(parseSave(saved)?.game.facilities).toEqual(saved.game.facilities);
  const battery = saved.game.facilities.find(
    (f: FacilityOperatingType) => f.name === "Battery",
  );
  battery.currentWh = battery.peakWh;
  expect(parseSave(saved)).toBeNull();
  battery.currentWh = 0;
  const gas = saved.game.facilities.find(
    (f: FacilityOperatingType) => f.fuel === "Natural Gas",
  );
  for (const rate of [undefined, 0, "bad", 1]) {
    gas.annualOutputDegradation = rate;
    expect(parseSave(saved)).toBeNull();
  }
});

it("applies the right wear to each technology and restores output without adding charge", () => {
  const game = createGame({ scenarioId: 108, seed: 44 });
  const location = LOCATIONS.SF;
  const catalog = (year: number) =>
    GENERATORS(
      { ...game, location, date: { ...game.date, year } },
      1e8,
      [],
      [],
    );
  const generators = [...catalog(2035), ...catalog(1985)];
  const base = game.facilities.find((f) => !isStorage(f))!;
  if (isStorage(base)) throw new Error("missing generator");
  for (const [name, remaining] of [
    ["Coal", 0.96075],
    ["Oil", 0.96075],
    ["Biomass", 0.96075],
    ["Natural Gas Peaker", 0.96075],
    ["Natural Gas Steam", 0.96075],
    ["Natural Gas CC", 0.96075],
    ["Wind", 0.96075],
    ["Offshore Wind", 0.96075],
    ["Airborne Wind", 0.96075],
    ["Geothermal", 0.90461],
    ["Enhanced Geothermal", 0.90461],
    ["Solar", 0.90461],
    ["Nuclear", 1],
  ] as const) {
    const quote = generators.find((q) => q.name === name);
    if (!quote) throw new Error("missing quote for " + name);
    const plant = {
      ...base,
      ...quote,
      annualOutputDegradation: quote.annualOutputDegradation,
      minuteOperational: 0,
    };
    expect(facilityOutputFactor(plant, years(20))).toBeCloseTo(remaining, 4);
    expect(
      facilityOutputFactor(
        { ...plant, minuteOperational: undefined },
        years(20),
      ),
    ).toBe(1);
    completeRenewal(plant, scheduledRenewal(years(20), 100));
    expect(facilityOutputFactor(plant, plant.renewal!.minute)).toBe(1);
  }
  const storage = game.facilities.find(isStorage)!;
  for (const quote of STORAGE(
    { ...game, location, date: { ...game.date, year: 2035 } },
    1e8,
  )) {
    const store = {
      ...storage,
      ...quote,
      annualEnergyDegradation: quote.annualEnergyDegradation,
      minuteOperational: 0,
      currentWh: 5e7,
    };
    expect(facilityOutputFactor(store, years(20))).toBeCloseTo(
      store.name === "Pumped Hydro" ? 0.98019 : 1,
      4,
    );
    expect(usableStorageWh(store, years(20)) / 1e8).toBeCloseTo(
      store.name === "Battery" ? 0.73914 : 1,
      4,
    );
    completeRenewal(store, scheduledRenewal(years(20), 100));
    expect(usableStorageWh(store, store.renewal!.minute)).toBe(1e8);
    expect(store.currentWh).toBe(5e7);
  }
});

it("uses the commissioning month for fractional inherited wind ages", () => {
  const game = createGame({ scenarioId: 108, seed: 44 });
  game.startingYear = game.date.year = 2008;
  game.date.minute = years(11 / 12);
  game.timeline[0].minute = game.date.minute;
  const wind = GENERATORS(game, 1e8, [], []).find((g) => g.fuel === "Wind")!;
  game.facilities = [];
  buildFacilityHelper(game, wind, {
    financed: false,
    newGame: true,
    initialAgeYears: 0.5,
  });
  expect(game.facilities[0].annualOutputDegradation).toBe(0.002);
});

it("rejects missing and malformed creation times on wind turbines", () => {
  const game = createGame({ scenarioId: 108, seed: 44 });
  const wind = GENERATORS(game, 1e8, [], []).find((g) => g.fuel === "Wind")!;
  buildFacilityHelper(game, wind, { financed: false, newGame: true });
  const saved = JSON.parse(JSON.stringify(serializeSave(game)));
  expect(parseSave(saved)).not.toBeNull();
  for (const value of [undefined, "bad", game.date.minute + 1]) {
    saved.game.facilities[0].minuteCreated = value;
    expect(!!parseSave(saved)).toBe(false);
  }
});

it.each([
  ["Sun", "minuteCreated"],
  ["Wind", "minuteOperational"],
] as const)("rejects malformed %s %s without coercion", (fuel, field) => {
  const game = createGame({ scenarioId: 108, seed: 44 });
  const saved = roundTrip(game);
  const plant = saved.game.facilities.find(
    (f: FacilityOperatingType) => f.fuel === fuel,
  );
  expect(plant.minuteOperational).toBeLessThan(0);
  expect(parseSave(saved)).not.toBeNull();
  for (const value of [{ toString: null }, "0", null]) {
    plant[field] = value;
    expect(parseSave(saved)).toBeNull();
  }
});

it("keeps the pre-2008 wind quote across commissioning vintage changes", () => {
  const game = createGame({
    scenarioId: 999,
    scenario: {
      ...DEFAULT_CUSTOM_SCENARIO,
      startingYear: 2007,
      startingMonth: 12,
    },
    seed: 44,
  });
  const wind = GENERATORS(game, 1e7, [], []).find((g) => g.fuel === "Wind")!;
  buildFacilityHelper(game, wind, { financed: false });
  const saved = roundTrip(game);
  const plant = saved.game.facilities.find(
    (f: FacilityOperatingType) => f.fuel === "Wind",
  );
  expect(plant.annualOutputDegradation).toBe(0.005);
  expect(plant.minuteOperational).toBeUndefined();
  expect(parseSave(saved)).not.toBeNull();
  plant.minuteOperational = plant.minuteCreated;
  expect(parseSave(saved)).toBeNull();

  runMonths(game, 6);
  const commissioned = parseSave(roundTrip(game))?.game.facilities.find(
    (f) => f.fuel === "Wind",
  );
  expect(commissioned?.minuteOperational).toBeGreaterThanOrEqual(years(1));
  expect(commissioned?.annualOutputDegradation).toBe(0.005);
});
