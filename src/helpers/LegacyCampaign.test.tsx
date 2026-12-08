import { store } from "../Store";
import { playOutOnTheStore } from "../testing/LiveClockFixture";
import { runEffects } from "../RunEndEffects";
import { encodeSave } from "../SaveEncoding";
import {
  savedRunResult,
  validateSaveFileEnvelope,
  validateStatusResult,
} from "../SaveModel";
import { GENERATORS } from "../data/Facilities";
import {
  hasEconomy,
  initEconomyFromCsv,
  getInflationIndex,
  getRateInflationIndex,
} from "../data/Economy";
import { loanBalanceAfterTicks } from "./Financials";
import { interpretScenarioRuleReport } from "./ScenarioRuleRuntime";
import cloneDeep from "lodash.clonedeep";
import { TICKS_PER_MONTH, TICK_MINUTES } from "../Constants";
import { LEGACY_SCENARIOS } from "../data/LegacyCampaign";
import { getScenario } from "../data/Scenarios";
import {
  retiredLegacyScenarioObjectives,
  scenarioRules,
} from "./ScenarioRules";
import {
  MINUTES_PER_MONTH,
  summarizeTimeline,
  summarizeHistory,
} from "./DateTime";
import {
  computeScoreBreakdown,
  startingDollarRevenue,
  totalScore,
} from "./Scoring";
import {
  gameObjectiveResults,
  scenarioObjectiveDefinitions,
  objectiveOwnedVintageFuels,
  objectiveContextForDefinitions,
  objectiveContextForGame,
} from "./ObjectiveRules";
import {
  objectiveMonthObservation,
  objectiveTargetMet,
  createObjectiveProgress,
  evaluateScenarioObjectives,
  recordObjectiveMonth,
} from "./ScenarioObjectives";
import { roundToSignificantDigits } from "./Math";
import { EMPTY_HISTORY } from "./DateTime";
import { parseSave, serializeSave } from "../SaveGame";
import reducer, {
  continueLegacyCampaign,
  buildFacility,
  generateNewTimeline,
  start,
  tickState,
} from "../reducers/Game";
import { loadSimData } from "../testing/SimData";
import {
  firstCompany,
  closingCompany,
  closeProtocolGeneration,
  prepareClosingProtocolGeneration,
} from "../testing/LegacyCampaignProtocolFixtures";
import { validLegacyCampaign } from "./LegacyCampaign";
import { isStorage } from "../Types";
import type { GameType, SaveGameType, VictoryType } from "../Types";

/** Continue validates the wire save before Loading downloads simulation data. */
function expectColdImport(save: SaveGameType): void {
  const wire = JSON.parse(JSON.stringify(encodeSave(save)));
  initEconomyFromCsv("");
  try {
    expect(hasEconomy()).toBe(false);
    if (!parseSave(wire))
      throw new Error(
        `Cold import failed for generation ${save.game.campaign?.generationIndex}`,
      );
  } finally {
    loadSimData(save.game.location);
  }
}

test("campaign initialization uses the native setup and rejects forged progress", () => {
  const game = firstCompany();
  expectColdImport(serializeSave(game));
  expect(game.campaign?.generationIndex).toBe(0);
  expect(game.campaign?.openingCustomers).toBe(100);
  expect(game.runIdentity).toBeUndefined();
  expect(validLegacyCampaign(game)).toBe(true);
  expect(parseSave(serializeSave(game))).not.toBeNull();
  const forged = cloneDeep(serializeSave(game));
  forged.game.campaign!.termStartMonth = 240;
  expect(parseSave(forged)).toBeNull();
  for (const field of [
    "peakMW",
    "goalRateIndex",
    "goalCostIndex",
    "northCapacityMW",
    "emissionsBudgetTonnes",
    "inheritedDemandMultiplier",
  ] as const) {
    const changed = cloneDeep(serializeSave(game));
    changed.game.campaign![field] += 1;
    expect(parseSave(changed)).toBeNull();
  }
});

test("campaign money uses final-year nominal limits and actual monthly amounts", () => {
  const second = reducer(closingCompany(), continueLegacyCampaign());
  const third = reducer(
    closeProtocolGeneration(second),
    continueLegacyCampaign(),
  );
  const scenario = LEGACY_SCENARIOS[2];
  const goals = scenarioObjectiveDefinitions(scenario, third);
  const archivedGoals = retiredLegacyScenarioObjectives(scenario, third);
  const debt = archivedGoals.find((goal) => goal.metric === "monthEndDebt")!;
  const rate = goals.find((goal) => goal.metric === "monthlyBilledRate")!;
  const expectedDebt = roundToSignificantDigits(
    third.campaign!.debtAllowance *
      getInflationIndex({ year: 1941, monthNumber: 12 }, 1882, third.seed),
    3,
  );
  const expectedRate = roundToSignificantDigits(
    third.campaign!.referenceRate *
      1.1 *
      getRateInflationIndex({ year: 1941, monthNumber: 12 }, 1882, third.seed),
    3,
  );
  expect(debt).toMatchObject({ maxDebt: expectedDebt });
  expect(rate).toMatchObject({ maxDollarsPerKWh: expectedRate });
  expect(objectiveTargetMet(debt, expectedDebt)).toBe(true);
  expect(objectiveTargetMet(debt, expectedDebt + 1)).toBe(false);
  expect(objectiveTargetMet(rate, expectedRate)).toBe(true);
  expect(objectiveTargetMet(rate, expectedRate + 0.001)).toBe(false);
  const row = {
    ...EMPTY_HISTORY,
    year: 1941,
    month: 1,
    supplyWh: 1e6,
    revenue: expectedRate * 1000,
  };
  const context = objectiveContextForGame(third, scenario);
  expect(
    objectiveMonthObservation(
      debt,
      { month: 228, history: row, debtPrincipal: expectedDebt },
      context,
      100,
    ),
  ).toEqual([228, expectedDebt, 1]);
  expect(
    objectiveMonthObservation(rate, { month: 228, history: row }, context, 100),
  ).toEqual([228, expectedRate * 1000, 1000]);
  expectColdImport(serializeSave(third));
});

test("continues a schema 27 handover while preserving the original term verdicts", () => {
  const game = closingCompany();
  const scenario = LEGACY_SCENARIOS[0];
  const definitions = retiredLegacyScenarioObjectives(scenario, game);
  const context = objectiveContextForDefinitions(game, scenario, definitions);
  let previous = createObjectiveProgress(
    definitions,
    context,
    game.campaign!.openingCustomers,
  );
  for (const history of game.monthlyHistory.slice().reverse()) {
    const month = (history.year - game.startingYear) * 12 + history.month - 1;
    previous = recordObjectiveMonth(
      previous,
      definitions,
      { month, history },
      context,
    );
  }
  const verdicts = evaluateScenarioObjectives(definitions, previous, context);
  const term = game.campaign!.completedTerms[0];
  term.objectiveProgress = previous;
  term.objectiveResults = definitions.map(({ id }) =>
    verdicts.find((verdict) => verdict.id === id)!,
  );
  term.debrief.objectiveResults = term.objectiveResults;
  game.objectiveProgress = previous;
  const save = { ...serializeSave(game), schemaVersion: 27 };
  const restored = parseSave(JSON.parse(JSON.stringify(save)))!;
  expect(restored.game.campaign!.completedTerms[0]).toEqual(term);
  expect(restored.game.objectiveProgress?.entries).toEqual([
    expect.objectContaining({
      id: "first-profitable-year",
      observations: previous.entries.find(
        ({ id }) => id === "first-profitable-year",
      )!.observations,
    }),
  ]);
  const successor = reducer(restored.game, continueLegacyCampaign());
  expect(successor.campaign!.generationIndex).toBe(1);
  expect(
    scenarioObjectiveDefinitions(LEGACY_SCENARIOS[1], successor),
  ).toHaveLength(1);
  expectColdImport(serializeSave(successor));
  const corrupt = cloneDeep(restored);
  corrupt.game.campaign!.completedTerms[0].objectiveProgress.checksum = `sha256-${"0".repeat(64)}`;
  expect(parseSave(corrupt)).toBeNull();
});

test("oil retirement counts paused commissioned equipment, excludes replacements, and deduplicates cohort facts", () => {
  const game = firstCompany();
  const generator = game.facilities[0];
  if (isStorage(generator))
    throw new Error("Expected the starting steam generator");
  game.facilities = [2000, 2001, undefined].map((year, index) => ({
    ...generator,
    id: index + 1,
    fuel: "Oil",
    paused: true,
    minuteOperational:
      year === undefined ? undefined : (year - 1882) * 12 * MINUTES_PER_MONTH,
  }));
  const objectives = scenarioObjectiveDefinitions(LEGACY_SCENARIOS[7]);
  const cohortGoal = objectives.find(
    (goal) => goal.metric === "fuelRetirement",
  )!;
  expect(
    objectiveOwnedVintageFuels(game, [
      cohortGoal,
      { ...cohortGoal, id: "second-oil-deadline" },
    ]),
  ).toEqual([{ fuel: "Oil", commissionedBeforeYear: 2001, count: 1 }]);
  game.facilities.shift();
  expect(objectiveOwnedVintageFuels(game, [cohortGoal])[0].count).toBe(0);
});

test("only the scheduled 20-year boundary pauses for a CEO handover and continuation preserves the company", () => {
  const game = closingCompany();
  expect(game.date.monthsElapsed).toBe(240);
  expect(game.campaign?.pendingHandover).toBe(true);
  expect(game.campaign?.completedTerms).toHaveLength(1);
  expect(
    gameObjectiveResults(game).every(
      (result) => !result.required || result.status === "completed",
    ),
  ).toBe(true);
  const minute = game.date.minute;
  tickState(game);
  expect(game.date.minute).toBe(minute);
  expect(parseSave(serializeSave(game))).not.toBeNull();
  const next = reducer(game, continueLegacyCampaign());
  expect(next.scenarioId).toBe(118);
  expect(next.date).toEqual(game.date);
  expect(next.startingYear).toBe(1882);
  expect(next.facilities).toEqual(game.facilities);
  expect(next.customerMarketSize).toBe(game.customerMarketSize);
  expect(next.customerRate).toBe(game.customerRate);
  expect(next.dollarsPerkWh).toBe(game.dollarsPerkWh);
  expect(next.timeline[0].cash).toBe(game.timeline[0].cash);
  expect(next.campaign?.openingCustomers).toBe(
    next.campaign?.completedTerms[0].closingCustomers,
  );
  expect(validLegacyCampaign(next)).toBe(true);
  expect(next.campaign?.pendingHandover).toBe(false);
  expect(next.campaign?.inheritedDemandMultiplier).toBeCloseTo(2.025);
  expect(next.objectiveProgress?.completedMonths).toBe(0);
  expect(next.objectiveProgress?.retentionBaseline).toBe(
    game.timeline[0].customers,
  );
  expect(parseSave(serializeSave(next))).not.toBeNull();
  const rules = scenarioRules(getScenario(next.scenarioId), next)!;
  expect(rules.events[0].startMonth).toBeGreaterThanOrEqual(240);
  expect(
    rules.objectives.find((objective) => objective.metric === "customerCount"),
  ).toMatchObject({ deadlineMonth: 239 });
});

test("a CEO handover records the closed term before opening transactions", () => {
  const game = prepareClosingProtocolGeneration(firstCompany());
  const openingGrant = 1e6;
  const openingMinute = game.date.minute + TICK_MINUTES;
  game.worldEvents.occurrences.push({
    key: "handover-opening-grant",
    definitionId: "handover-opening-grant",
    startsMinute: openingMinute,
    endsMinute: openingMinute + MINUTES_PER_MONTH,
    attributes: { ruleEvent: true, upfrontGrant: openingGrant },
    effects: {},
  });

  expect(tickState(game)?.outcome).toBe("completed");
  const closed = game.monthlyHistory[0];
  const nextOpeningCash = game.timeline[0].cash;
  expect(nextOpeningCash).toBe(closed.cash + openingGrant);
  expect(game.campaign?.completedTerms[0]).toMatchObject({
    closingCash: closed.cash,
    closingCustomers: closed.customers,
    debrief: { finalCash: closed.cash, finalCustomers: closed.customers },
  });

  const next = reducer(game, continueLegacyCampaign());
  expect(next.timeline[0].cash).toBe(nextOpeningCash);
});

test("a paused handover preserves customers and price memory before forecasting future ticks", () => {
  const game = closingCompany();
  const closing = game.timeline[0];
  closing.customerRate = 0.3;
  closing.customerBillingRate = 0.24;

  const next = reducer(game, continueLegacyCampaign());

  expect(next.date.minute).toBe(game.date.minute);
  expect(next.timeline[0].customers).toBe(closing.customers);
  expect(next.timeline[0].customerRate).toBe(closing.customerRate);
  expect(next.timeline[0].customerBillingRate).toBe(
    closing.customerBillingRate,
  );
  expect(next.timeline[1].customers).not.toBe(closing.customers);
  expect(next.timeline[1].customerRate).toBeLessThan(closing.customerRate);
});

test("archived completion is checked against evidence and loading resumes the same next tick", () => {
  const game = reducer(closingCompany(), continueLegacyCampaign());
  const original = cloneDeep(serializeSave(game));
  const forged = cloneDeep(original);
  forged.game.campaign!.completedTerms[0].objectiveResults[0].observed = 0;
  expect(parseSave(forged)).toBeNull();
  const restored = parseSave(original)!.game;
  const left = cloneDeep(game),
    right = cloneDeep(restored);
  tickState(left);
  tickState(right);
  expect(right).toEqual(left);
});

test("starting a later campaign link begins the first generation with no inherited state", () => {
  const game = reducer(firstCompany(), start(125));
  expect(game.scenarioId).toBe(117);
  expect(game.inGame).toBe(false);
  expect(game.date.minute).toBe(0);
  expect(game.campaign).toBeUndefined();
  expect(game.facilities).toEqual([]);
});

test("late CEO reports keep bounded local windows in both linked and standalone contexts", () => {
  const game = firstCompany();
  const scenario = LEGACY_SCENARIOS[5];
  const row = summarizeTimeline(game.timeline, 1882);
  const months = Array.from({ length: 12 }, (_, month) => ({
    ...row,
    year: 2001,
    month: month + 1,
  }));
  const campaign = {
    ...game.campaign!,
    generationIndex: 5,
    termStartMonth: 1200,
  };
  const linked = scenarioRules(scenario, { ...game, campaign })!;
  const local = scenarioRules(scenario, {
    difficulty: game.difficulty,
    seed: game.seed,
  })!;
  const report = {
    id: "late-service",
    kind: "reliability" as const,
    fromMonth: 228,
    throughMonth: 239,
  };
  expect(
    interpretScenarioRuleReport(report, local, {
      startingYear: 1982,
      completedMonths: 240,
      monthlyHistory: months,
    }).available,
  ).toBe(true);
  expect(
    interpretScenarioRuleReport(
      { ...report, fromMonth: 1428, throughMonth: 1439 },
      linked,
      {
        startingYear: 1882,
        completedMonths: 1440,
        monthlyHistory: months,
      },
    ).available,
  ).toBe(true);
});

test("a resumed later generation does not mistake missing presentation history for an unclosed month", () => {
  const game = cloneDeep(reducer(closingCompany(), continueLegacyCampaign()));
  game.monthlyHistory = [];
  const restored = parseSave(serializeSave(game));
  expect(restored).not.toBeNull();
  tickState(restored!.game);
  expect(restored!.game.monthlyHistory).toEqual([]);
  expect(restored!.game.objectiveProgress?.completedMonths).toBe(0);
});

test("all nine generations retain bounded, verifiable saves past 1200 global months", () => {
  jest.useFakeTimers();
  const submit = jest
    .spyOn(runEffects, "submitHighscore")
    .mockImplementation(() => {});
  try {
    let game = firstCompany();
    const outcomes: VictoryType[] = [];
    const handovers: { before: GameType; after: GameType }[] = [];
    for (let index = 0; index < 9; index++) {
      const closing = prepareClosingProtocolGeneration(game);
      playOutOnTheStore(closing, (index + 1) * 240);
      game = cloneDeep(store.getState().game);
      const victory = store.getState().ui.victory;
      if (victory) outcomes.push(victory);
      expect(game.date.monthsElapsed).toBe((index + 1) * 240);
      expect(game.campaign?.completedTerms).toHaveLength(index + 1);
      expect(game.objectiveProgress?.completedMonths).toBe(240);
      expect(game.campaign?.pendingHandover).toBe(index < 8);
      jest.advanceTimersByTime(1);
      expect(outcomes).toHaveLength(index === 8 ? 1 : 0);
      expect(submit).toHaveBeenCalledTimes(index === 8 ? 1 : 0);
      expect(
        validateStatusResult(
          "completed",
          {
            scenarioId: 117,
            scenarioName: "Legacy campaign",
            difficulty: game.difficulty,
            score: 999,
            breakdown: {},
            outcome: "completed",
          },
          game,
        ),
      ).toBe(index === 8);
      const save = cloneDeep(serializeSave(game));
      if (!parseSave(save))
        throw new Error(`Protocol save rejected after term ${index + 1}`);
      expectColdImport(save);
      expect(
        parseSave(JSON.parse(JSON.stringify(encodeSave(save)))),
      ).not.toBeNull();
      const fakeClock = cloneDeep(save);
      fakeClock.game.campaign!.termStartMonth += 240;
      expect(parseSave(fakeClock)).toBeNull();
      const fakeBaseline = cloneDeep(save);
      fakeBaseline.game.campaign!.referenceRate *= 2;
      expect(parseSave(fakeBaseline)).toBeNull();
      const fakePlace = cloneDeep(save);
      fakePlace.game.location = {
        ...game.location,
        id: "Paris",
        lat: 48.8566,
        long: 2.3522,
      };
      expect(parseSave(fakePlace)).toBeNull();
      if (index < 8) {
        const before = game;
        game = cloneDeep(reducer(game, continueLegacyCampaign()));
        handovers.push({ before, after: game });
      }
    }
    expect(handovers).toHaveLength(8);
    for (const { before, after } of handovers) {
      expect(after.facilities).toEqual(before.facilities);
      expect(after.date).toEqual(before.date);
      expect(after.campaign?.openingCustomers).toBe(
        before.timeline[0].customers,
      );
      expect(after.campaign?.openingCash).toBe(before.timeline[0].cash);
      expect(after.objectiveProgress?.completedMonths).toBe(0);
      expect(parseSave(serializeSave(after))).not.toBeNull();
    }
    expect(game.date.year).toBe(2062);
    expect(game.runIdentity).toBeUndefined();
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].outcome).toBe("completed");
    const breakdown = computeScoreBreakdown(
      LEGACY_SCENARIOS[8],
      summarizeHistory(game.monthlyHistory),
      startingDollarRevenue(game.monthlyHistory, game.startingYear, game.seed),
    );
    expect(outcomes[0]).toMatchObject({
      ranked: true,
      scenarioId: 117,
      scenarioName: "Legacy campaign",
      breakdown,
      score: totalScore(breakdown),
    });
    const completedFile = {
      name: "Nine-term utility",
      status: "completed",
      result: savedRunResult(outcomes[0]),
      save: serializeSave(game),
    };
    expect(
      validateSaveFileEnvelope(completedFile, parseSave).result?.scenarioId,
    ).toBe(117);
    expect(game.campaign?.openingCash).not.toBe(LEGACY_SCENARIOS[8].cash);
    const openingDebrief = game.campaign!.completedTerms[0].debrief;
    expect(outcomes[0].debrief?.startingCash).toBe(openingDebrief.startingCash);
    expect(outcomes[0].debrief?.startingFleet).toEqual(
      openingDebrief.startingFleet,
    );
    jest.advanceTimersByTime(1);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        scenarioId: 117,
        difficulty: game.difficulty,
        score: totalScore(breakdown),
        scoreBreakdown: breakdown,
        outcome: "completed",
      }),
      expect.any(Function),
    );
    expect(store.getState().ui.victory?.debrief?.startingCash).toBe(
      openingDebrief.startingCash,
    );
    expect(store.getState().ui.victory?.debrief?.startingFleet).toEqual(
      openingDebrief.startingFleet,
    );
    for (let tick = 0; tick < MINUTES_PER_MONTH / TICK_MINUTES; tick++)
      tickState(game);
    expect(game.date.monthsElapsed).toBe(2161);
    expect(game.campaign?.completedTerms).toHaveLength(9);
    jest.advanceTimersByTime(1);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(parseSave(serializeSave(game))).not.toBeNull();
  } finally {
    submit.mockRestore();
    jest.clearAllTimers();
    jest.useRealTimers();
  }
});

test("a failed campaign never submits a competitive score", () => {
  jest.useFakeTimers();
  const submit = jest
    .spyOn(runEffects, "submitHighscore")
    .mockImplementation(() => {});
  try {
    const game = prepareClosingProtocolGeneration(firstCompany());
    game.timeline.forEach((tick) => {
      tick.cash = -1e12;
    });
    playOutOnTheStore(game, 240);
    expect(store.getState().ui.victory).toMatchObject({
      ranked: false,
      outcome: "bankrupt",
    });
    jest.advanceTimersByTime(1);
    expect(submit).not.toHaveBeenCalled();
  } finally {
    submit.mockRestore();
    jest.clearAllTimers();
    jest.useRealTimers();
  }
});

test("campaign purchases reject unavailable, undersized, oversized, and wrong-era quotes", () => {
  const game = firstCompany();
  const quote = GENERATORS(game, 100000, [], []).find(
    (quote) => quote.name === "Coal",
  )!;
  const rejected = [
    { ...quote, available: false },
    { ...quote, peakW: 10000 },
    { ...quote, peakW: 1000000 },
    { ...quote, btuPerWh: 8.638 },
  ];
  for (const facility of rejected) {
    const next = reducer(game, buildFacility({ facility, financed: true }));
    expect(next.facilities).toEqual(game.facilities);
    expect(next.timeline[0].cash).toBe(game.timeline[0].cash);
  }
  expect(
    reducer(game, buildFacility({ facility: quote, financed: true }))
      .facilities,
  ).toHaveLength(game.facilities.length + 1);
});

test("a campaign failure debrief keeps the actual CEO opening company", () => {
  jest.useFakeTimers();
  try {
    const game = firstCompany();
    game.timeline = generateNewTimeline(game, -1e12, 100);
    playOutOnTheStore(game, 1);
    const victory = store.getState().ui.victory;
    expect(victory?.outcome).toBe("bankrupt");
    expect(victory?.debrief?.startingCash).toBe(game.campaign?.openingCash);
    expect(victory?.debrief?.startingFleet).toEqual(
      game.campaign?.openingFleet,
    );
  } finally {
    jest.clearAllTimers();
    jest.useRealTimers();
  }
});

test("monthly campaign pre-rolls cannot make extra loan payments", () => {
  let game = firstCompany();
  const quote = GENERATORS(game, 100000, [], []).find(
    (quote) => quote.name === "Coal",
  )!;
  game = cloneDeep(
    reducer(game, buildFacility({ facility: quote, financed: true })),
  );
  const financed = game.facilities.find(
    (facility) => facility.loanAmountLeft > 0,
  )!;
  const principal = financed.loanAmountLeft;
  const expected = loanBalanceAfterTicks(
    principal,
    financed.loanMonthlyPayment,
    financed.interestRate,
    TICKS_PER_MONTH * 12,
  );
  for (let tick = 0; tick < TICKS_PER_MONTH * 12; tick++) tickState(game);
  expect(game.date.monthsElapsed).toBe(12);
  expect(
    game.facilities.find((facility) => facility.id === financed.id)!
      .loanAmountLeft,
  ).toBeCloseTo(expected, 5);
});
