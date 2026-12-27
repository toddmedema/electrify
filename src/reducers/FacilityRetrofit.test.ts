import cloneDeep from "lodash.clonedeep";
import {
  DAYS_PER_YEAR,
  TICK_MINUTES,
  GAME_TO_REAL_YEARS,
  TICKS_PER_HOUR,
  TICKS_PER_MONTH,
} from "../Constants";
import { initEconomyFromCsv } from "../data/Economy";
import { loadSimData } from "../testing/SimData";
import { isStorage } from "../Types";
import { parseSave, serializeSave } from "../SaveGame";
import {
  facilityAgeYears,
  facilityCashBack,
  facilityOutputFactor,
} from "../helpers/Financials";
import { MINUTES_PER_MONTH, getDateFromMinute } from "../helpers/DateTime";
import { planStorageCharging } from "../engine/DispatchPlan";
import { completeRetrofits } from "../engine/Conversions";
import { generateForecastTimeline } from "../engine/Forecast";
import { retrofitOutputMultiplier } from "../helpers/Hazards";
import { currentTick } from "../helpers/GameSelectors";
import { retrofitCost } from "../helpers/Retrofit";
import { validateGameCommand } from "../multiplayer/Commands";
import { createGame } from "../testing/Simulator";
import reducer, {
  loaded,
  setSpeed,
  tick,
  renewFacility,
  resume,
  tickState,
  cancelRetrofit,
  togglePauseFacility,
  sellFacility,
} from "./Game";

const scenario = () => createGame({ scenarioId: 102, seed: 4242 });
const year = DAYS_PER_YEAR * 1440;

it("renews equipment once, retains the original site and cannot generate instant resale profit", () => {
  const game = scenario();
  const plant = game.facilities.find((f) => f.peakW === 200000000)!;
  const minute = game.date.minute;
  const cost = retrofitCost(plant, game)!;
  expect(cost).toBeGreaterThan(0);
  const cash = currentTick(game)!.cash;
  const request = { facilityId: plant.id, quotedCost: cost };
  expect(validateGameCommand(game, "renewFacility", request)).toEqual({
    payload: request,
  });
  const after = reducer(game, renewFacility(request));
  const updated = after.facilities.find((f) => f.id === plant.id)!;
  expect(updated.upgradeInProgress).toMatchObject({
    upgrade: "renewal",
    startsMinute: minute,
  });
  expect(facilityAgeYears(updated, minute)).toBe(
    facilityAgeYears(plant, minute),
  );
  expect(updated.renewal).toBe(plant.renewal);
  expect(retrofitOutputMultiplier(updated, minute)).toBe(0.5);
  // On the original normal budget, the same opening now has less reserve when
  // buying an overhaul rather than deferring it.
  expect(currentTick(after)!.reserveW).toBeLessThan(
    currentTick(game)!.reserveW!,
  );
  expect(updated.minuteOperational).toBe(plant.minuteOperational);
  expect(updated.lifetimeExpenses).toBeCloseTo(plant.lifetimeExpenses + cost);
  expect(currentTick(after)!.cash).toBeCloseTo(cash - cost);
  expect(facilityCashBack(updated, minute)).toBeCloseTo(
    facilityCashBack(plant, minute),
  );
  expect(reducer(after, renewFacility(request))).toBe(after);
  expect(validateGameCommand(after, "renewFacility", request)).toHaveProperty(
    "error",
  );

  const saved = JSON.parse(JSON.stringify(serializeSave(after)));
  const parsed = parseSave(saved)!;
  expect(parsed).not.toBeNull();
  expect(
    parseSave(JSON.parse(JSON.stringify(serializeSave(parsed.game))))?.game
      .facilities,
  ).toEqual(parsed.game.facilities);
  const continued = cloneDeep(reducer(undefined, resume(parsed.game)));
  const played = cloneDeep(after);
  tickState(continued);
  tickState(played);
  expect(currentTick(continued)?.cash).toBeCloseTo(currentTick(played)!.cash);
  expect(continued.facilities).toEqual(played.facilities);
  expect(
    played.facilities.find(({ id }) => id === plant.id)!.currentW,
  ).toBeLessThanOrEqual(plant.peakW * 0.5);
  const edited = saved.game.facilities.find(
    (f: { id: number }) => f.id === plant.id,
  );
  const pending = edited.upgradeInProgress;
  edited.upgradeInProgress = { ...pending, startsMinute: minute + 1 };
  expect(parseSave(saved)).toBeNull();
  edited.upgradeInProgress = { ...pending, completesMinute: minute + 1 };
  expect(parseSave(saved)).toBeNull();
  edited.upgradeInProgress = { ...pending, cost: -1 };
  expect(parseSave(saved)).toBeNull();
  edited.upgradeInProgress = { ...pending, cost: pending.cost + 1 };
  expect(parseSave(saved)).toBeNull();

  // Forecast dispatch advances its private equipment and cannot commission the live plant.
  const completion = minute + MINUTES_PER_MONTH;
  const observations: Array<{ minute: number; age: number; max: number }> = [];
  generateForecastTimeline(
    after,
    currentTick(after)!.cash,
    currentTick(after)!.customers,
    26,
    60,
    (state, tick) => {
      const f = state.facilities.find(({ id }) => id === plant.id)!;
      observations.push({
        minute: tick.minute,
        age: facilityAgeYears(f, tick.minute),
        max: retrofitOutputMultiplier(f, tick.minute),
      });
    },
  );
  expect(observations.find((v) => v.minute === completion - 60)?.max).toBe(0.5);
  expect(observations.find((v) => v.minute === completion)?.age).toBe(0);
  expect(observations.find((v) => v.minute === completion)?.max).toBe(1);
  expect(updated.upgradeInProgress).toBeDefined();

  // Resume and real ticks give identical progress, dispatch and financial settlement.
  for (let i = 1; i < MINUTES_PER_MONTH / TICK_MINUTES; i++) {
    tickState(continued);
    tickState(played);
  }
  expect(played.date.minute).toBe(completion);
  const finished = played.facilities.find(({ id }) => id === plant.id)!;
  expect(finished.upgradeInProgress).toBeUndefined();
  expect(facilityAgeYears(finished, completion)).toBe(0);
  expect(facilityAgeYears(finished, completion + year)).toBe(1);
  expect(finished.minuteOperational).toBe(plant.minuteOperational);
  expect(finished.loanAmountTotal).toBe(plant.loanAmountTotal);
  expect(finished.lifetimeExpenses).toBeGreaterThanOrEqual(
    updated.lifetimeExpenses,
  );
  expect(continued.facilities).toEqual(played.facilities);
  expect(currentTick(continued)!.cash).toBeCloseTo(currentTick(played)!.cash);
  expect(reducer(played, cancelRetrofit(plant.id))).toBe(played);
});

it("keeps the live clock running through renewal after restoring the last pending tick", () => {
  const game = scenario();
  const plant = game.facilities.find((f) => f.peakW === 200e6)!;
  const quotedCost = retrofitCost(plant, game)!;
  const paid = reducer(
    game,
    renewFacility({ facilityId: plant.id, quotedCost }),
  );
  const pending = cloneDeep(paid);
  for (let i = 1; i < TICKS_PER_MONTH; i++) tickState(pending);
  const saved = parseSave(JSON.parse(JSON.stringify(serializeSave(pending))))!;
  const restored = reducer(reducer(undefined, resume(saved.game)), loaded());
  const running = reducer(restored, setSpeed("NORMAL"));
  const completion = game.date.minute + MINUTES_PER_MONTH;
  expect(running.date.minute).toBe(completion - TICK_MINUTES);
  const canceled = reducer(running, cancelRetrofit(plant.id));
  expect(currentTick(canceled)!.cash).toBeCloseTo(
    currentTick(running)!.cash + quotedCost,
  );
  expect(reducer(canceled, tick()).date.minute).toBe(completion);
  expect(
    canceled.facilities.find((f) => f.id === plant.id)?.renewal,
  ).toBeUndefined();

  const finished = reducer(running, tick());
  expect(finished.date.minute).toBe(completion);
  expect(running.meaningfulDecisions).toEqual(paid.meaningfulDecisions);
  const renewed = finished.facilities.find((f) => f.id === plant.id)!;
  expect(renewed.upgradeInProgress).toBeUndefined();
  expect(renewed.renewal?.minute).toBe(completion);
  expect(retrofitOutputMultiplier(renewed, completion)).toBe(1);
  const next = reducer(finished, tick());
  expect(next.date.minute).toBe(completion + TICK_MINUTES);
  expect(
    next.meaningfulDecisions.filter((d) => d.key === `renewal:${plant.id}`),
  ).toHaveLength(1);
  tickState(pending);
  tickState(pending);
  expect(currentTick(next)!.cash).toBeCloseTo(currentTick(pending)!.cash);
  expect(next.facilities).toEqual(pending.facilities);
  // A second renewal updates the existing record in place on a mutable simulation.
  const earlier = cloneDeep(running);
  const key = `renewal:${plant.id}`;
  earlier.meaningfulDecisions.push({
    key,
    lever: key,
    label: `Retrofit ${plant.name}`,
    kind: "asset",
    before: "aged",
    after: "renewed",
    month: 0,
  });
  const frozen = reducer(earlier, setSpeed("FAST"));
  const repeated = reducer(frozen, tick());
  expect(frozen.meaningfulDecisions[0].month).toBe(0);
  expect(repeated.meaningfulDecisions).toEqual([
    { ...frozen.meaningfulDecisions[0], month: repeated.date.monthsElapsed },
  ]);
});

it("reopens pending work before the price index has loaded, as Continue does", () => {
  // A year in, so the quote differs from an unindexed one.
  const game = cloneDeep(scenario());
  for (let i = 0; i < TICKS_PER_MONTH * 12; i++) tickState(game);
  const plant = game.facilities.find((f) => f.peakW === 200000000)!;
  const cost = retrofitCost(plant, game)!;
  currentTick(game)!.cash = cost;
  const paid = reducer(
    game,
    renewFacility({ facilityId: plant.id, quotedCost: cost }),
  );
  const saved = JSON.parse(JSON.stringify(serializeSave(paid)));
  // A fresh page reads the save before it downloads any simulation data.
  initEconomyFromCsv("");
  try {
    expect(parseSave(saved)).not.toBeNull();
  } finally {
    loadSimData(game.location);
  }
});

it("rejects a stale price or insufficient cash and restores age-related output at exact cash", () => {
  const game = cloneDeep(createGame({ scenarioId: 108, seed: 4242 }));
  const plant = game.facilities.find((f) => f.fuel === "Sun")!;
  plant.minuteOperational = game.date.minute - year * plant.lifespanYears;
  const cost = retrofitCost(plant, game)!;
  const request = { facilityId: plant.id, quotedCost: cost };
  expect(facilityOutputFactor(plant, game.date.minute)).toBeLessThan(1);
  currentTick(game)!.cash = cost - 1;
  expect(validateGameCommand(game, "renewFacility", request)).toHaveProperty(
    "error",
  );
  expect(reducer(game, renewFacility(request))).toBe(game);
  const funded = cloneDeep(game);
  currentTick(funded)!.cash = cost;
  expect(
    reducer(funded, renewFacility({ ...request, quotedCost: cost - 1 })),
  ).toBe(funded);
  const after = reducer(funded, renewFacility(request));
  expect(
    facilityOutputFactor(
      after.facilities.find((f) => f.id === plant.id)!,
      game.date.minute,
    ),
  ).toBeLessThan(1);
  expect(currentTick(after)!.cash).toBeCloseTo(0);
  const finished = cloneDeep(after);
  finished.date = getDateFromMinute(
    game.date.minute + MINUTES_PER_MONTH,
    game.startingYear,
  );
  completeRetrofits(finished);
  expect(
    facilityOutputFactor(
      finished.facilities.find((f) => f.id === plant.id)!,
      finished.date.minute,
    ),
  ).toBe(1);
});

it("cancels and restarts a retrofit without granting any renewal or duplicate cash", () => {
  const game = scenario();
  const plant = game.facilities.find((f) => f.peakW === 200000000)!;
  const request = {
    facilityId: plant.id,
    quotedCost: retrofitCost(plant, game)!,
  };
  const paid = reducer(game, renewFacility(request));
  expect(reducer(paid, sellFacility(plant.id))).toBe(paid);
  expect(validateGameCommand(paid, "sellFacility", plant.id)).toHaveProperty(
    "error",
  );
  const canceled = reducer(paid, cancelRetrofit(plant.id));
  expect(currentTick(canceled)!.cash).toBeCloseTo(currentTick(game)!.cash);
  expect(canceled.facilities.find((f) => f.id === plant.id)?.renewal).toBe(
    plant.renewal,
  );
  expect(reducer(canceled, cancelRetrofit(plant.id))).toBe(canceled);
  expect(
    parseSave(JSON.parse(JSON.stringify(serializeSave(canceled)))),
  ).not.toBeNull();
  const restarted = reducer(canceled, renewFacility(request));
  expect(currentTick(restarted)!.cash).toBeCloseTo(currentTick(paid)!.cash);
  const receipts = restarted.worldEvents.occurrences.filter(
    (e) => e.attributes.upgrade === "renewal",
  );
  expect(new Set(receipts.map((e) => e.key)).size).toBe(receipts.length);
  expect(receipts.reduce((n, e) => n + Number(e.attributes.cost), 0)).toBe(
    request.quotedCost,
  );
  expect(
    parseSave(JSON.parse(JSON.stringify(serializeSave(restarted)))),
  ).not.toBeNull();
  const forged = JSON.parse(JSON.stringify(serializeSave(restarted)));
  const refund = forged.game.worldEvents.occurrences.find(
    (e: { key: string }) => e.key.startsWith("retrofit-refund:"),
  );
  refund.attributes.cost = -request.quotedCost * 3;
  expect(parseSave(forged)).toBeNull();
});

it("rejects a canceled renewal copied onto accounts that never paid for it", () => {
  const game = scenario();
  const plant = game.facilities.find((f) => f.peakW === 200000000)!;
  const quotedCost = retrofitCost(plant, game)!;
  const paid = cloneDeep(
    reducer(game, renewFacility({ facilityId: plant.id, quotedCost })),
  );
  const unpaid = cloneDeep(game);
  tickState(paid);
  tickState(unpaid);
  const canceled = reducer(paid, cancelRetrofit(plant.id));
  expect(currentTick(canceled)!.cash).toBeCloseTo(
    currentTick(paid)!.cash + quotedCost,
  );
  const saved = JSON.parse(JSON.stringify(serializeSave(canceled)));
  expect(parseSave(saved)).not.toBeNull();
  const forged = JSON.parse(JSON.stringify(serializeSave(unpaid)));
  forged.game.worldEvents.occurrences = saved.game.worldEvents.occurrences;
  expect(parseSave(forged) === null).toBe(true);

  // Even a posted reversal needs its debit while the purchase tick is retained.
  expect(currentTick(saved.game)!.expensesRenewal).toBe(-quotedCost);
  const debit = saved.game.timeline.find(
    (tick: { minute: number }) => tick.minute === game.date.minute,
  );
  expect(debit.expensesRenewal).toBe(quotedCost);
  delete debit.expensesRenewal;
  expect(parseSave(saved)).toBeNull();
});

it("keeps storage energy and loans while capping charge and discharge power during renewal", () => {
  const game = cloneDeep(createGame({ scenarioId: 108, seed: 4242 }));
  const battery = game.facilities.find(isStorage)!;
  battery.minuteOperational = game.date.minute - year * battery.lifespanYears;
  const cost = retrofitCost(battery, game)!;
  currentTick(game)!.cash = cost * 2;
  const request = { facilityId: battery.id, quotedCost: cost };
  const paid = reducer(game, renewFacility(request));
  const pending = paid.facilities
    .filter(isStorage)
    .find((f) => f.id === battery.id)!;
  expect(pending.currentWh).toBe(battery.currentWh);
  expect(pending.peakWh).toBe(battery.peakWh);
  expect(pending.loanAmountLeft).toBe(battery.loanAmountLeft);
  expect(pending.upgradeInProgress?.upgrade).toBe("renewal");
  const empty = { ...pending, currentWh: 0 };
  const charges = new Map<number, number>();
  const requestPlan = planStorageCharging(
    [empty],
    {},
    game.date.minute,
    TICKS_PER_HOUR,
    false,
    charges,
  );
  expect(requestPlan.totalChargeNeeded).toBeCloseTo(battery.peakW * 0.5);
  expect(charges.get(battery.id)).toBeCloseTo(battery.peakW * 0.5);
  const paused = reducer(paid, togglePauseFacility(battery.id));
  expect(paused.facilities.find((f) => f.id === battery.id)?.paused).toBe(true);
  const resumed = reducer(paused, togglePauseFacility(battery.id));
  expect(
    resumed.facilities.find((f) => f.id === battery.id)?.upgradeInProgress,
  ).toEqual(pending.upgradeInProgress);
  let observed = 0;
  generateForecastTimeline(
    resumed,
    currentTick(resumed)!.cash,
    currentTick(resumed)!.customers,
    24,
    60,
    (state, _tick) => {
      const storage = state.facilities.find((f) => f.id === battery.id)!;
      expect(Math.abs(storage.currentW)).toBeLessThanOrEqual(
        battery.peakW * 0.5 + 0.001,
      );
      observed++;
    },
  );
  expect(observed).toBeGreaterThan(0);
  expect(
    parseSave(JSON.parse(JSON.stringify(serializeSave(resumed)))),
  ).not.toBeNull();
});

it("bypasses mandatory water that cannot pass a derated dam turbine", () => {
  const game = cloneDeep(createGame({ scenarioId: 108, seed: 4242 }));
  const dam = game.facilities.find((f) => f.reservoirCapacityWh)!;
  dam.minuteOperational = game.date.minute - year * dam.lifespanYears;
  dam.reservoirWh = dam.reservoirCapacityWh!;
  dam.currentW = 0;
  dam.hydroMeanMonthlyInflowWh = dam.reservoirCapacityWh! * 10;
  const cost = retrofitCost(dam, game)!;
  currentTick(game)!.cash = cost * 2;
  const paid = cloneDeep(
    reducer(game, renewFacility({ facilityId: dam.id, quotedCost: cost })),
  );
  const before = paid.facilities.find((f) => f.id === dam.id)!.reservoirWh!;
  tickState(paid);
  const after = paid.facilities.find((f) => f.id === dam.id)!;
  const generated = (after.currentW / TICKS_PER_HOUR) * GAME_TO_REAL_YEARS;
  expect(after.currentW).toBeLessThanOrEqual(dam.peakW * 0.5);
  expect(after.hydroLastBypassWh).toBeGreaterThan(0);
  expect(after.hydroLastBypassWh! + generated + 0.001).toBeGreaterThanOrEqual(
    after.hydroLastMandatedReleaseWh!,
  );
  expect(after.reservoirWh).toBeCloseTo(
    Math.max(
      0,
      before +
        after.hydroLastInflowWh! -
        after.hydroLastSpillWh! -
        generated -
        after.hydroLastBypassWh!,
    ),
  );
});

it.each([
  [1, 0.999, 0.995],
  [50, 0.951205628197, 0.75],
])(
  "ages the turbine and spills displaced water at year %i",
  (age, power, storage) => {
    const game = cloneDeep(createGame({ scenarioId: 108, seed: 4242 }));
    const dam = game.facilities.find((f) => f.fuel === "Hydro")!;
    dam.minuteOperational = game.date.minute + TICK_MINUTES - age * year;
    const design = dam.reservoirCapacityWh!;
    dam.reservoirWh = design;
    dam.currentW = dam.peakW;
    dam.hydroMeanMonthlyInflowWh = design * 10;
    tickState(game);
    const now = currentTick(game)!;
    expect(now.hydroMandatedReleaseW / dam.peakW).toBeCloseTo(power, 10);
    expect(now.hydroReservoirCapacityWh / design).toBeCloseTo(storage, 10);
    expect(now.hydroSpillWh).toBeCloseTo(
      design + dam.hydroLastInflowWh! - design * storage,
    );
    expect(
      dam.reservoirWh! +
        dam.hydroLastBypassWh! +
        (dam.currentW / TICKS_PER_HOUR) * GAME_TO_REAL_YEARS,
    ).toBeCloseTo(design * storage);
  },
);

it("opens Kariba full at its inherited age and renews only equipment", () => {
  const game = cloneDeep(createGame({ scenarioId: 114, seed: 4242 }));
  const dam = game.facilities.find((f) => f.fuel === "Hydro")!;
  const design = dam.reservoirCapacityWh!;
  expect(currentTick(game)!.hydroReservoirCapacityWh / design).toBeCloseTo(
    0.81,
    8,
  );
  const cost = retrofitCost(dam, game)!;
  currentTick(game)!.cash = cost * 2;
  const paid = cloneDeep(
    reducer(game, renewFacility({ facilityId: dam.id, quotedCost: cost })),
  );
  paid.date = getDateFromMinute(
    game.date.minute + MINUTES_PER_MONTH,
    game.startingYear,
  );
  completeRetrofits(paid);
  const renewed = paid.facilities.find((f) => f.id === dam.id)!;
  expect(renewed.renewal).toBeDefined();
  expect(facilityOutputFactor(renewed, paid.date.minute)).toBe(1);
  expect(renewed.minuteOperational).toBe(dam.minuteOperational);
  expect(renewed.reservoirWh).toBe(dam.reservoirWh);
});

it("does not spend reservoir water opening the game or reforecasting the settled minute", () => {
  const game = cloneDeep(createGame({ scenarioId: 108, seed: 4242 }));
  const dam = game.facilities.find((f) => f.fuel === "Hydro")!;
  const now = currentTick(game)!;
  expect(dam.reservoirWh).toBeCloseTo(now.hydroReservoirCapacityWh / 2);
  for (const step of [15, 60]) {
    const forecast = generateForecastTimeline(
      game,
      now.cash,
      now.customers,
      3,
      step,
    );
    expect(forecast[0].hydroReservoirWh).toBe(dam.reservoirWh);
    expect(forecast[1].hydroReservoirCapacityWh).toBeLessThan(
      now.hydroReservoirCapacityWh,
    );
  }
  const next = game.timeline[1].hydroReservoirWh;
  tickState(game);
  expect(currentTick(game)!.hydroReservoirWh).toBeCloseTo(next);
});
