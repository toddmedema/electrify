import { createLiveGameReducer } from "../LiveGameReducer";
import { CUSTOMER_BATTERIES } from "../data/CustomerBatteries";
import cloneDeep from "lodash.clonedeep";
import {
  advancePolicies,
  applyPeakDemand,
  applyPolicyDemand,
  buildoutCompletionMonth,
  buildoutMonthsDone,
  efficiencyInEffect,
  emptyPolicies,
  policyIncrementCost,
  policyRemainingCost,
  policyTotalCost,
  programCustomers,
  validPolicies,
} from "./Policies";
import { validPolicyChange } from "./Policies";
import { validateGameCommand } from "../multiplayer/Commands";
import { policySignature } from "./Projection";
import { incrementalParticipationCost } from "./ProgramParticipation";
import {
  flexibilityMonths,
  quoteFlexibilityEnrollment,
} from "./CustomerFlexibility";
import { DEFAULT_CUSTOM_SCENARIO } from "../data/Scenarios";
import { POLICIES, residentialSolarCostPerW } from "../data/Policies";
import { createGame } from "../testing/Simulator";
import {
  generateForecastTimeline,
  generateNewTimeline,
  tickState,
  setSpeed,
} from "../reducers/Game";
import {
  schedulePolicy,
  cancelPolicy,
  chooseScenarioResponse,
  openPolicyDecision,
  closePolicyDecision,
} from "../reducers/GameActions";
import {
  getTimeFromTimeline,
  summarizeTimeline,
  deriveExpandedSummary,
} from "./DateTime";
import { previewPolicy } from "./PolicyPreview";
import { pendingScenarioChoice } from "./ScenarioChoices";
import { parseSave, serializeSave } from "../SaveGame";
import { TICK_MINUTES, TICKS_PER_MONTH, TICKS_PER_YEAR } from "../Constants";
import { GameType } from "../Types";
import { modScenario } from "../mods/ModScenario";
import { modPackage } from "../testing/ModFixtures";

const gameReducer = createLiveGameReducer();

function month(game: GameType) {
  const target = game.date.monthsElapsed + 1;
  while (game.date.monthsElapsed < target) tickState(game);
}
const change = { id: "efficiency", tier: "On", month: 1 } as const;
const BUILDOUT = POLICIES.solar.buildoutMonths;

test("only the dialog that owns a pause restores its previous speed", () => {
  jest.useFakeTimers();
  let game = {
    ...createGame({ scenarioId: 106 }),
    speed: "SLOW" as const,
  } as GameType;
  game = gameReducer(game, openPolicyDecision("one"));
  expect(game.speed).toBe("PAUSED");
  expect(gameReducer(game, closePolicyDecision("other")).speed).toBe("PAUSED");
  expect(gameReducer(game, closePolicyDecision("one")).speed).toBe("SLOW");
  game = gameReducer(game, setSpeed("NORMAL"));
  expect(gameReducer(game, closePolicyDecision("one")).speed).toBe("NORMAL");
  jest.clearAllTimers();
  jest.useRealTimers();
});

test("forecast resolution cannot multiply monthly spending or mutate live adoption", () => {
  const game = createGame({
    scenarioId: 106,
    initialPrograms: { efficiency: "On", solar: "On" },
  });
  const snapshot = cloneDeep(game.policies);
  const now = game.timeline[0];
  const fine = generateNewTimeline(
    game,
    now.cash,
    now.customers,
    TICKS_PER_MONTH * 3,
  );
  const hourly = generateNewTimeline(
    game,
    now.cash,
    now.customers,
    (TICKS_PER_MONTH * 3) / 4,
    60,
  );
  const expense = (timeline: typeof fine) =>
    timeline.reduce((sum, t) => sum + (t.expensesPolicy || 0), 0);
  expect(expense(hourly)).toBeCloseTo(expense(fine));
  expect(game.policies).toEqual(snapshot);
});

test("schedule, replace, cancel and reject stale/no-op edits without changing the scheduled policy", () => {
  let game = createGame({ scenarioId: 106, seed: 4 });
  game = gameReducer(game, schedulePolicy(change));
  expect(game.policies!.programs.efficiency.pending).toEqual({
    tier: "On",
    month: 1,
  });
  expect(gameReducer(game, schedulePolicy(change))).toEqual(game);
  expect(gameReducer(game, schedulePolicy({ ...change, month: 2 }))).toEqual(
    game,
  );
  // Multiplayer commands reach this reducer as untrusted JSON.
  const malformed = { ...change, tier: "Huge" } as unknown as typeof change;
  expect(gameReducer(game, schedulePolicy(malformed))).toBe(game);
  // Scheduling the current tier replaces the pending start with no change.
  game = gameReducer(game, schedulePolicy({ ...change, tier: "Off" }));
  expect(game.policies!.programs.efficiency.pending).toBeUndefined();
  game = gameReducer(game, schedulePolicy(change));
  expect(
    gameReducer(game, cancelPolicy({ ...change, tier: "Off" })).policies!
      .programs.efficiency.pending!.tier,
  ).toBe("On");
  game = gameReducer(game, cancelPolicy(change));
  expect(game.policies!.programs.efficiency.pending).toBeUndefined();
  expect(game.policies!.programs.efficiency.spending).toBe(0);
  const tutorial = createGame({ scenarioId: 0 });
  expect(
    gameReducer(tutorial, schedulePolicy(change)).policies,
  ).toBeUndefined();
  const ended = { ...game, date: { ...game.date, monthsElapsed: 191 } };
  expect(gameReducer(ended, schedulePolicy({ ...change, month: 192 }))).toEqual(
    ended,
  );
});

test("adoption and actual spending are bounded, idempotent, and stop at saturation", () => {
  const game = createGame({ scenarioId: 106 });
  game.policies = emptyPolicies();
  const program = game.policies.programs.efficiency;
  program.tier = "On";
  program.adoption = 0.99;
  advancePolicies(game, 1);
  expect(program.adoption).toBe(1);
  expect(program.completedMonth).toBe(1);
  // The final partial month pays for 0.01 of the pool at the one-month rate.
  expect(program.spending).toBeCloseTo(
    policyRemainingCost(game, "efficiency", 1, 0.99, 1),
  );
  expect(program.spent).toBe(program.spending);
  const saved = cloneDeep(game.policies);
  advancePolicies(game, 1);
  expect(game.policies).toEqual(saved);
  advancePolicies(game, 2);
  expect(program.spending).toBe(0);
  expect(program.completedMonth).toBe(1);
});

test("a build-out finishes after exactly its funded months, then costs nothing and cannot be rescheduled", () => {
  const game = createGame({ scenarioId: 106, seed: 4 });
  game.policies = emptyPolicies();
  const program = game.policies.programs.solar;
  expect(buildoutCompletionMonth("solar", 0, 1)).toBe(BUILDOUT);
  program.tier = "On";
  let total = 0;
  const completed: (number | undefined)[] = [];
  for (let m = 1; m <= BUILDOUT; m++) {
    const quote = policyIncrementCost(game, "solar", m, program.adoption, 1);
    advancePolicies(game, m);
    expect(buildoutMonthsDone("solar", program.adoption)).toBe(m);
    expect(program.spending).toBeCloseTo(quote);
    total += program.spending;
    completed.push(program.completedMonth);
  }
  expect(completed.slice(0, -1).every((m) => m === undefined)).toBe(true);
  expect(program.adoption).toBe(1);
  expect(program.completedMonth).toBe(BUILDOUT);
  expect(program.spent).toBeCloseTo(total);
  // Panel prices and inflation move the monthly price, so the sum lands between the totals
  // quoted at the start and at the end of the build-out.
  const quotes = [1, BUILDOUT].map((m) => policyTotalCost(game, "solar", m));
  expect(total).toBeGreaterThan(Math.min(...quotes) * 0.99);
  expect(total).toBeLessThan(Math.max(...quotes) * 1.01);
  advancePolicies(game, BUILDOUT + 1);
  expect(program.spending).toBe(0);
  expect(program.spent).toBeCloseTo(total);
  // Pausing a finished project has no effect, so the reducer leaves it unchanged.
  const fresh = createGame({ scenarioId: 106, seed: 4 });
  fresh.policies = emptyPolicies(fresh.date.monthsElapsed);
  Object.assign(fresh.policies.programs.solar, cloneDeep(program));
  expect(
    gameReducer(fresh, schedulePolicy({ id: "solar", tier: "Off", month: 1 })),
  ).toEqual(fresh);
  expect(
    gameReducer(fresh, schedulePolicy(change)).policies?.programs.efficiency
      .pending,
  ).toEqual({ tier: "On", month: 1 });
});

test("expired home battery contracts free slots for current equipment", () => {
  const game = createGame({ scenarioId: 106 });
  const expiration = 1 + CUSTOMER_BATTERIES.endLifeMonths;
  game.policies = emptyPolicies(expiration - 1);
  const battery = game.policies.programs.battery;
  battery.tier = "On";
  battery.adoption = 1;
  battery.installs = Array.from({ length: 12 }, (_, i) => [i + 1, 1 / 12]);
  advancePolicies(game, expiration);
  const installments = battery.installs;
  expect(installments.map(([month]) => month)).toEqual([
    ...Array.from({ length: 11 }, (_, i) => i + 2),
    expiration,
  ]);
  expect(validPolicies(game.policies, expiration)).toBe(true);

  battery.tier = "Off";
  advancePolicies(game, expiration + 1);
  expect(battery.adoption).toBeCloseTo(11 / 12);
  expect(battery.spending).toBe(0);
  expect(validPolicies(game.policies, expiration + 1)).toBe(true);
});

test("the tariff repays shifted load evenly through eight hours across midnight", () => {
  const game = createGame({ scenarioId: 106 });
  game.policies = emptyPolicies();
  const tariff = game.policies.programs.timeOfUse;
  tariff.tier = "On";
  tariff.startHour = 21;
  const tickAt = (minute: number) => ({
    ...game.timeline[0],
    minute,
    demandByType: { ...game.timeline[0].demandByType, Residential: 100 },
  });
  const peak = tickAt(22 * 60);
  applyPeakDemand(game, peak, [], 60);
  expect(peak.demandByType.Residential).toBe(90);
  expect(peak.deferredResidential).toEqual([
    { energyWh: 10, recoveryStartMinute: 25 * 60, recoveryEndMinute: 33 * 60 },
  ]);
  // Cancel while energy is still owed. Existing batches finish on their original schedule.
  tariff.tier = "Off";
  let queue = peak.deferredResidential;
  const recovery = Array.from({ length: 10 }, (_, offset) => {
    const tick = tickAt((24 + offset) * 60);
    applyPeakDemand(game, tick, queue, 60);
    queue = tick.deferredResidential;
    return tick.shiftedResidentialW;
  });
  expect(recovery).toEqual([0, ...Array<number>(8).fill(1.25), 0]);
  expect(queue).toEqual([]);
});

test("solar affects only eligible daylight load after efficiency; neutral demand is exact", () => {
  const game = createGame({ scenarioId: 106 });
  const original = cloneDeep(game.timeline[0]);
  const tick = cloneDeep(original);
  applyPolicyDemand(game, tick);
  expect(tick).toEqual(original);
  game.policies = emptyPolicies();
  game.policies.programs.solar.adoption = 1;
  tick.solarIrradianceWM2 = 0;
  applyPolicyDemand(game, tick);
  expect(tick.demandByType).toEqual(original.demandByType);
  Object.assign(game.policies.programs.efficiency, {
    adoption: 1,
    installs: [[0, 1]],
  });
  // A 25 C cell at full sun produces exactly nameplate before the rooftop derate.
  tick.solarIrradianceWM2 = 1000;
  tick.temperatureC = -5;
  const eligible =
    original.demandByType.Residential + original.demandByType.Commercial;
  applyPolicyDemand(game, tick, 0.5);
  // Half the load is heating and cooling: 10% off the rest, 35% off that half.
  expect(tick.efficiencySavedW).toBeCloseTo(eligible * 0.225);
  const panels =
    POLICIES.solar.cap * programCustomers(game) * POLICIES.solar.derate;
  expect(tick.rooftopSolarW).toBeCloseTo(Math.min(panels, eligible * 0.775));
  expect(
    tick.demandByType.Residential + tick.demandByType.Commercial,
  ).toBeCloseTo(eligible * 0.775 - tick.rooftopSolarW!);
  expect(tick.demandByType["Data Centers"]).toBe(
    original.demandByType["Data Centers"],
  );
  expect(tick.demandByType.Industrial).toBe(original.demandByType.Industrial);
});

test("campaign months meter gross eligible demand and zero savings even with programs off", () => {
  const game = createGame({ scenarioId: 117, seed: 611 });
  const opening = game.timeline[0];
  expect(opening.efficiencySavedW).toBe(0);
  expect(opening.rebateEligibleW).toBeCloseTo(
    opening.demandByType.Residential + opening.demandByType.Commercial,
  );
  month(game);
  const row = game.monthlyHistory[0];
  expect(row.efficiencySavedWh).toBe(0);
  expect(row.efficiencyEligibleWh).toBeGreaterThan(0);
  expect(row.eveningDemandWh).toBeGreaterThan(0);
  expect(row.eveningUnservedWh).toBeGreaterThanOrEqual(0);
});

test.each([121, 123])(
  "standalone native scenario %s records its first month's objective meters without campaign context",
  (scenarioId) => {
    const game = createGame({ scenarioId, seed: 611 });
    expect(game.scenarioId).toBe(scenarioId);
    expect(game.campaign).toBeUndefined();
    expect(game.timeline[0].efficiencySavedW).toBe(0);
    expect(game.timeline[0].rebateEligibleW).toBeCloseTo(
      game.timeline[0].demandByType.Residential +
        game.timeline[0].demandByType.Commercial,
    );
    month(game);
    expect(game.monthlyHistory).toHaveLength(1);
    const row = game.monthlyHistory[0];
    expect(row.efficiencySavedWh).toBe(0);
    expect(row.efficiencyEligibleWh).toBeGreaterThan(0);
    expect(row.eveningDemandWh).toBeGreaterThan(0);
    expect(row.eveningUnservedWh).toBeGreaterThanOrEqual(0);
    expect(row.eveningUnservedWh).toBeLessThanOrEqual(row.eveningDemandWh!);
  },
);

test("community efficiency and evening goals meter actual completed months with programs off", () => {
  const game = createGame({
    scenarioId: 999,
    scenario: modScenario(
      modPackage({
        officialArcs: [],
        objectives: [
          {
            id: "save-electricity",
            label: "Save eligible electricity",
            metric: "efficiencySavings",
            minShare: 0.05,
            fromMonth: 1,
            throughMonth: 3,
          },
          {
            id: "serve-evenings",
            label: "Serve evening demand",
            metric: "demandServedShare",
            hours: [17, 21],
            minShare: 0.995,
            fromMonth: 1,
            throughMonth: 3,
          },
        ],
        scenario: {
          durationMonths: 6,
          startingYear: 2020,
          startingCustomers: 1000,
          cash: 1e9,
        },
      }),
      undefined,
      "Employee",
    ),
  });
  expect(game.campaign).toBeUndefined();
  expect(game.timeline[0].efficiencySavedW).toBe(0);
  expect(game.timeline[0].rebateEligibleW).toBeGreaterThan(0);
  month(game);
  expect(game.monthlyHistory).toHaveLength(1);
  const row = game.monthlyHistory[0];
  expect(row.efficiencySavedWh).toBe(0);
  expect(row.efficiencyEligibleWh).toBeGreaterThan(0);
  expect(row.eveningDemandWh).toBeGreaterThan(0);
  expect(row.eveningUnservedWh).toBeGreaterThanOrEqual(0);
  expect(row.eveningUnservedWh).toBeLessThanOrEqual(row.eveningDemandWh!);
  expect(parseSave(serializeSave(game))).not.toBeNull();
});

test("optional campaign meters round trip, keep old observations absent, and reject invalid values", () => {
  const game = createGame({ scenarioId: 106 });
  month(game);
  const old = JSON.parse(JSON.stringify(serializeSave(game)));
  expect(parseSave(old)?.game.monthlyHistory[0]).not.toHaveProperty(
    "efficiencySavedWh",
  );
  const meters = {
    efficiencySavedWh: 10,
    efficiencyEligibleWh: 100,
    eveningDemandWh: 100,
    eveningUnservedWh: 1,
  };
  Object.assign(old.game.monthlyHistory[0], meters);
  expect(parseSave(old)?.game.monthlyHistory[0]).toMatchObject(meters);
  for (const field of Object.keys(meters)) {
    for (const invalid of [-1, NaN, Infinity, "bad", null]) {
      const corrupted = JSON.parse(JSON.stringify(old));
      corrupted.game.monthlyHistory[0][field] = invalid;
      expect(parseSave(corrupted)).toBeNull();
    }
  }
  for (const [numerator, denominator] of [
    ["efficiencySavedWh", "efficiencyEligibleWh"],
    ["eveningUnservedWh", "eveningDemandWh"],
  ]) {
    const corrupted = JSON.parse(JSON.stringify(old));
    corrupted.game.monthlyHistory[0][numerator] =
      corrupted.game.monthlyHistory[0][denominator] + 1;
    expect(parseSave(corrupted)).toBeNull();
  }
});

test("preview is isolated, matches the estimated forecast and monthly costs reach cash/history", () => {
  let game = createGame({ scenarioId: 106, seed: 4 });
  const untouched = cloneDeep(game);
  const preview = previewPolicy(game, change, 1);
  expect(game).toEqual(untouched);
  game = cloneDeep(gameReducer(game, schedulePolicy(change)));
  const now = getTimeFromTimeline(game.date.minute, game.timeline)!;
  const forecast = generateForecastTimeline(
    game,
    now.cash,
    now.customers,
    TICKS_PER_MONTH * 2,
  );
  expect(forecast.slice(TICKS_PER_MONTH).map((t) => t.demandW)).toEqual(
    preview.changed,
  );
  month(game);
  expect(game.policies!.programs.efficiency.adoption).toBeCloseTo(1 / BUILDOUT);
  const expected = game.policies!.programs.efficiency.spending;
  expect(
    summarizeTimeline(game.timeline, game.startingYear).expensesPolicy,
  ).toBeCloseTo(expected);
  const first = cloneDeep(game.timeline);
  month(game);
  expect(game.monthlyHistory[0].expensesPolicy).toBeCloseTo(expected);
  expect(
    deriveExpandedSummary(game.monthlyHistory[0]).expenses,
  ).toBeGreaterThanOrEqual(expected);
  expect(
    first.every(
      (t) =>
        Object.values(t.demandByType).reduce((a, b) => a + b, 0) === t.demandW,
    ),
  ).toBe(true);
});

test("Off preserves installed upgrades through save/load and continues normally", () => {
  let game = cloneDeep(
    gameReducer(
      createGame({ scenarioId: 106, seed: 4 }),
      schedulePolicy(change),
    ),
  );
  month(game);
  game = cloneDeep(
    gameReducer(game, schedulePolicy({ ...change, tier: "Off", month: 2 })),
  );
  month(game);
  const stock = game.policies!.programs.efficiency.adoption;
  expect(stock).toBeCloseTo(1 / BUILDOUT);
  expect(game.policies!.programs.efficiency.spending).toBe(0);
  const restored = parseSave(
    JSON.parse(JSON.stringify(serializeSave(game))),
  )!.game;
  expect(restored.policies).toEqual(game.policies);
  month(restored);
  expect(restored.policies!.programs.efficiency.adoption).toBe(stock);
});

test("neutral saves round-trip and malformed stocks are rejected", () => {
  const game = createGame({ scenarioId: 106 });
  const restored = parseSave(serializeSave(game))!;
  // A game that never touched a program has no policy record, and resuming it must not add one
  expect(restored.game.policies).toBeUndefined();
  const bad = cloneDeep(restored);
  bad.game.policies = emptyPolicies(restored.game.date.monthsElapsed);
  expect(parseSave(bad)).not.toBeNull();
  bad.game.policies!.programs.solar.adoption = 2;
  expect(parseSave(bad)).toBeNull();
});

test("a paused and resumed build-out completes through the reducer and its completion survives a save", () => {
  const solar = { id: "solar", tier: "On", month: 1 } as const;
  let game = cloneDeep(
    gameReducer(
      createGame({ scenarioId: 106, seed: 4 }),
      schedulePolicy(solar),
    ),
  );
  const program = () => game.policies!.programs.solar;
  const schedule = (tier: "On" | "Off") => {
    game = cloneDeep(
      gameReducer(
        game,
        schedulePolicy({
          ...solar,
          tier,
          month: game.date.monthsElapsed + 1,
        }),
      ),
    );
  };
  month(game);
  month(game);
  expect(buildoutMonthsDone("solar", program().adoption)).toBe(2);
  schedule("Off");
  month(game);
  month(game);
  expect(program().tier).toBe("Off");
  expect(buildoutMonthsDone("solar", program().adoption)).toBe(2);
  expect(program().spending).toBe(0);
  schedule("On");
  month(game);
  expect(program().tier).toBe("On");
  expect(buildoutMonthsDone("solar", program().adoption)).toBe(3);
  // Two paused months push the finish back by two months.
  expect(
    buildoutCompletionMonth(
      "solar",
      program().adoption,
      game.date.monthsElapsed + 1,
    ),
  ).toBe(BUILDOUT + 2);
  while (game.date.monthsElapsed < BUILDOUT + 2) {
    // Data Center Boom pauses for its connection decision; take the free option like the sim.
    const decision = pendingScenarioChoice(game);
    const difficulty = game.difficulty;
    if (decision)
      game = cloneDeep(
        gameReducer(
          game,
          chooseScenarioResponse({
            decisionId: decision.id,
            optionId: decision.options.find((o) => o.cost(difficulty) === 0)!
              .id,
          }),
        ),
      );
    month(game);
  }
  expect(program().adoption).toBe(1);
  expect(program().completedMonth).toBe(BUILDOUT + 2);
  const spent = program().spent;
  month(game);
  expect(program().spending).toBe(0);
  expect(program().spent).toBe(spent);
  const restored = parseSave(
    JSON.parse(JSON.stringify(serializeSave(game))),
  )!.game;
  expect(restored.policies).toEqual(game.policies);
  // Only build-outs finish, and never before the first month of play.
  const saved = () => cloneDeep(serializeSave(game));
  const operating = saved();
  operating.game.policies!.programs.timeOfUse.completedMonth = 3;
  expect(parseSave(operating)).toBeNull();
  const early = saved();
  early.game.policies!.programs.solar.completedMonth = 0;
  expect(parseSave(early)).toBeNull();
  // A finished build-out cannot carry a scheduled change.
  const rescheduled = saved();
  rescheduled.game.policies!.programs.solar.pending = {
    tier: "Off",
    month: rescheduled.game.date.monthsElapsed + 1,
  };
  expect(parseSave(rescheduled)).toBeNull();
});

test("efficiency cohorts save fully for ten years, then fade to nothing at twenty", () => {
  const program = {
    ...emptyPolicies().programs.efficiency,
    adoption: 1,
    installs: [
      [1, 0.5],
      [13, 0.5],
    ] as [number, number][],
  };
  expect(efficiencyInEffect(program, 121)).toBe(1);
  // The first cohort is halfway through its fade; the second, a year younger, is 60% intact.
  expect(efficiencyInEffect(program, 181)).toBeCloseTo(0.25 + 0.3);
  expect(efficiencyInEffect(program, 241)).toBeCloseTo(0.5 * (12 / 120));
  expect(efficiencyInEffect(program, 253)).toBe(0);
});

test("rooftop rebates follow the installed price of their year", () => {
  expect(residentialSolarCostPerW(2000)).toBeCloseTo(14);
  expect(residentialSolarCostPerW(2010)).toBeCloseTo(8.5);
  expect(residentialSolarCostPerW(2023)).toBeCloseTo(4.2);
  expect(residentialSolarCostPerW(2040)).toBeCloseTo(3.6);
  const perWatt = (scenarioId: number) => {
    const game = createGame({ scenarioId });
    return (
      policyTotalCost(game, "solar", 1) /
      (programCustomers(game) * POLICIES.solar.cap)
    );
  };
  // Start-year dollars plus one month of inflation.
  expect(perWatt(105) / (0.15 * residentialSolarCostPerW(2003))).toBeCloseTo(
    1,
    1,
  );
  expect(perWatt(106)).toBeLessThan(perWatt(105) / 2);
});

test("efficiency saves more where heating and cooling drive demand", () => {
  // A year of hourly forecast on the real demand path, with the whole pool installed.
  const savedShare = (scenarioId: number) => {
    const game = createGame({ scenarioId, seed: 4 });
    game.policies = emptyPolicies(game.date.monthsElapsed);
    Object.assign(game.policies.programs.efficiency, {
      tier: "On",
      adoption: 1,
      installs: [[game.date.monthsElapsed, 1]],
      completedMonth: game.date.monthsElapsed,
    });
    const now = game.timeline[0];
    const year = generateNewTimeline(
      game,
      now.cash,
      now.customers,
      (TICKS_PER_YEAR * TICK_MINUTES) / 240,
      240,
    );
    const total = (field: "efficiencySavedW" | "rebateEligibleW") =>
      year.reduce((sum, tick) => sum + (tick[field] ?? 0), 0);
    return total("efficiencySavedW") / total("rebateEligibleW");
  };
  const mild = savedShare(100); // San Francisco
  const extreme = savedShare(107); // Austin
  expect(mild).toBeGreaterThanOrEqual(POLICIES.efficiency.applianceSaving);
  expect(extreme).toBeGreaterThan(mild);
});

test("a limited efficiency enrollment stops at its funded target and costs more per added customer at higher enrollment", () => {
  const game = createGame({ scenarioId: 106, seed: 4 });
  game.policies = emptyPolicies();
  const program = game.policies.programs.efficiency;
  Object.assign(program, { tier: "On", participationTarget: 25 });
  const early: number[] = [];
  for (let m = 1; m <= 12; m++) {
    advancePolicies(game, m);
    early.push(program.spending / policyTotalCost(game, "efficiency", m));
  }
  expect(program.adoption).toBeCloseTo(0.25);
  const installs = cloneDeep(program.installs);
  advancePolicies(game, 13);
  expect(program.adoption).toBeCloseTo(0.25);
  expect(program.installs).toEqual(installs);
  expect(program.spending).toBe(0);
  Object.assign(program, { participationTarget: 50 });
  advancePolicies(game, 14);
  expect(program.adoption).toBeGreaterThan(0.25);
  expect(
    program.spending / policyTotalCost(game, "efficiency", 14),
  ).toBeGreaterThan(early[11]);
});

test.each(["efficiency", "solar", "evCharging", "battery"] as const)(
  "%s target caps installations, pauses without losing cohorts, and grows only from newly funded months",
  (id) => {
    const game = createGame({
      scenarioId: 999,
      seed: 4,
      scenario: { ...DEFAULT_CUSTOM_SCENARIO, startingYear: 2040 },
    });
    game.policies = emptyPolicies();
    const program = game.policies.programs[id];
    const flex = id === "evCharging" || id === "battery";
    const months = flex ? flexibilityMonths(id) : BUILDOUT;
    Object.assign(program, { tier: "On", participationTarget: 25 });
    advancePolicies(game, Math.ceil(months / 4), 20e6);
    expect(program.adoption).toBe(0.25);
    const installs = cloneDeep(program.installs);
    const spent = program.spent;
    advancePolicies(game, Math.ceil(months / 4) + 1, 20e6);
    expect(program.installs).toEqual(installs);
    expect(program.adoption).toBe(0.25);
    expect(program.spending > 0).toBe(flex);
    expect(program.spent > spent).toBe(flex);
    program.tier = "Off";
    advancePolicies(game, Math.ceil(months / 4) + 2, 20e6);
    expect(program.spending).toBe(0);
    expect(program.installs).toEqual(installs);
    program.tier = "On";
    program.participationTarget = 50;
    advancePolicies(game, Math.ceil(months / 4) + 3, 20e6);
    expect(program.adoption).toBeGreaterThan(0.25);
    expect(program.adoption).toBeLessThan(0.5);
    expect(program.installs!.slice(0, installs!.length)).toEqual(installs);
    expect(validPolicies(game.policies, game.policies.month)).toBe(true);
  },
);

test("funded choices, preview identity, and save format use the same next-month target contract", () => {
  let game = createGame({ scenarioId: 106, seed: 4 });
  const small = { ...change, participationTarget: 25 } as const;
  const large = { ...change, participationTarget: 50 } as const;
  expect(validateGameCommand(game, "schedulePolicy", small)).toEqual({
    payload: small,
  });
  for (const invalid of [0, 20, 75, 101, "25", NaN, Infinity, null]) {
    const forged = { ...small, participationTarget: invalid };
    expect(validPolicyChange(forged)).toBe(false);
    expect(validateGameCommand(game, "schedulePolicy", forged)).toHaveProperty(
      "error",
    );
  }
  expect(validPolicyChange({ ...small, tier: "Off" })).toBe(false);
  expect(validPolicyChange({ ...small, id: "timeOfUse" })).toBe(false);
  expect(validPolicyChange({ ...small, additional: true })).toBe(false);
  const smallGame = gameReducer(game, schedulePolicy(small));
  const largeGame = gameReducer(smallGame, schedulePolicy(large));
  expect(smallGame.policies!.programs.efficiency.pending).toEqual({
    tier: "On",
    month: 1,
    participationTarget: 25,
  });
  expect(largeGame.policies!.programs.efficiency.pending).toEqual({
    tier: "On",
    month: 1,
    participationTarget: 50,
  });
  expect(policySignature(smallGame)).not.toBe(policySignature(largeGame));
  expect(gameReducer(largeGame, cancelPolicy(small))).toBe(largeGame);
  expect(validateGameCommand(largeGame, "cancelPolicy", small)).toHaveProperty(
    "error",
  );
  expect(validateGameCommand(largeGame, "cancelPolicy", large)).toEqual({
    payload: large,
  });
  expect(
    validateGameCommand(game, "schedulePolicy", { ...small, month: 2 }),
  ).toHaveProperty("error");
  expect(
    gameReducer(largeGame, cancelPolicy(large)).policies!.programs.efficiency
      .pending,
  ).toBeUndefined();
  const restored = parseSave(
    JSON.parse(JSON.stringify(serializeSave(smallGame))),
  )!.game;
  expect(restored.policies).toEqual(smallGame.policies);
  const invalidSave = serializeSave(cloneDeep(restored));
  Object.assign(invalidSave.game.policies!.programs.efficiency.pending!, {
    participationTarget: 200,
  });
  expect(parseSave(invalidSave)).toBeNull();
  game = cloneDeep(restored);
  month(game);
  expect(game.policies!.programs.efficiency.participationTarget).toBe(25);
  const program = game.policies!.programs.efficiency;
  expect(program.adoption).toBeCloseTo(1 / BUILDOUT);
  const amount = program.spending;
  const preview = previewPolicy(game, { ...large, month: 2 }, 2);
  const updated = cloneDeep(
    gameReducer(game, schedulePolicy({ ...large, month: 2 })),
  );
  month(updated);
  expect(updated.policies!.programs.efficiency.participationTarget).toBe(50);
  expect(updated.monthlyHistory[0].expensesPolicy).toBeCloseTo(amount);
  expect(preview.after.expensesPolicy).toBeCloseTo(
    updated.policies!.programs.efficiency.spending,
  );
  const atCap = cloneDeep(updated);
  const capped = atCap.policies!.programs.efficiency;
  // A forged lower target must not undo installed work or reset its age.
  capped.adoption = 0.5;
  capped.installs = [
    [1, 0.25],
    [2, 0.25],
  ];
  const lower = { ...small, month: 3 };
  expect(gameReducer(atCap, schedulePolicy(lower))).toBe(atCap);
  expect(validateGameCommand(atCap, "schedulePolicy", lower)).toHaveProperty(
    "error",
  );
  expect(() => previewPolicy(atCap, lower, 3)).toThrow();
  const forgedSave = serializeSave(cloneDeep(atCap));
  forgedSave.game.policies!.programs.efficiency.participationTarget = 25;
  expect(parseSave(forgedSave)).toBeNull();
});

test("a battery target quote accounts for old enrollment expiring without mutating its cohort", () => {
  const start = 1 + CUSTOMER_BATTERIES.endLifeMonths;
  const original = {
    ...emptyPolicies(start - 1).programs.battery,
    tier: "On" as const,
    participationTarget: 25 as const,
    adoption: 0.25,
    installs: [[1, 0.25]] as [number, number][],
  };
  const snapshot = cloneDeep(original);
  const quote = quoteFlexibilityEnrollment(original, "battery", start, 25);
  expect(quote.finish).toBe(start + 2);
  expect(quote.proposed.adoption).toBe(0.25);
  expect(quote.proposed.installs!.map(([joined]) => joined)).toEqual([
    start,
    start + 1,
    start + 2,
  ]);
  expect(original).toEqual(snapshot);
});

test("an explicit funded cohort cannot exceed the real monthly installation pace", () => {
  const game = createGame({ scenarioId: 106 });
  game.policies = emptyPolicies();
  const program = game.policies.programs.efficiency;
  Object.assign(program, { tier: "On", participationTarget: 25 });
  advancePolicies(game, 12);
  expect(validPolicies(game.policies, 12)).toBe(true);
  program.installs = [[1, 0.25]];
  expect(validPolicies(game.policies, 12)).toBe(false);
});

test("the staged cost integral is independent of chosen tranches at constant prices", () => {
  const first = incrementalParticipationCost(0, 0.25);
  const second = incrementalParticipationCost(0.25, 0.5);
  const last = incrementalParticipationCost(0.5, 1);
  expect(second).toBeGreaterThan(first);
  expect(last / 2).toBeGreaterThan(second);
  expect(first + second + last).toBeCloseTo(1, 12);
  expect(first + second).toBeCloseTo(incrementalParticipationCost(0, 0.5), 12);
});
