import { parseSave, serializeSave } from "../SaveGame";
import { FacilityOperatingType } from "../Types";
import { DIFFICULTIES, DAYS_PER_YEAR, TICK_MINUTES } from "../Constants";
import { getCostTableIndex } from "../data/Economy";
import { GENERATORS, STORAGE } from "../data/Facilities";
import { getTimeFromTimeline } from "../helpers/DateTime";
import { facilityOutputFactor } from "../helpers/Financials";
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
