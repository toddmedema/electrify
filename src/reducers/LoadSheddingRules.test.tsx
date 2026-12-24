import { deserialize, serialize } from "v8";
import cloneDeep from "lodash.clonedeep";
import { createNextState } from "@reduxjs/toolkit";
import { DIFFICULTY_IDS, TICKS_PER_MONTH } from "../Constants";
import { forecastWorkerSnapshot } from "../components/base/ForecastWorkerSnapshot";
import {
  packProjection,
  projectionDecoder,
} from "../components/base/ProjectionTransport";
import { DEFAULT_CUSTOM_SCENARIO, getScenario } from "../data/Scenarios";
import type { CompiledScenarioRules } from "../data/ScenarioRules";
import {
  resolveStoryAtDate,
  upcomingStoryPhases,
  type StoryContextType,
} from "../data/WorldEvents";
import { accessContextForGame } from "../data/IntertieAccess";
import {
  getDateFromMinute,
  getTimeFromTimeline,
  MINUTES_PER_MONTH,
} from "../helpers/DateTime";
import { selectProjection } from "../helpers/Projection";
import { compileOfficialArcEvents } from "../helpers/ScenarioRuleArcs";
import { captureRuleReportObservation } from "../helpers/ScenarioRuleRuntime";
import { scenarioRules, scenarioRulesIdentity } from "../helpers/ScenarioRules";
import { validScenarioRuleState } from "../helpers/ScenarioRuleValidation";
import { buildStorySnapshot } from "../helpers/Story";
import { canonical, digest } from "../testing/CanonicalHash";
import { parseSave } from "../SaveGame";
import { expectSaveForgeries, roundTrip } from "../testing/SaveForgery";
import { createGame } from "../testing/Simulator";
import type { ActiveWorldEventType, GameType } from "../Types";
import { pendingScenarioChoice } from "../helpers/ScenarioChoices";
import { applyScenarioResponse } from "../engine/Decisions";
import { currentTick } from "../helpers/GameSelectors";
import { generateNewTimeline, tickState } from "./Game";

const context = (game: GameType): StoryContextType => ({
  scenarioId: game.scenarioId,
  difficulty: game.difficulty,
  seed: game.seed,
  date: game.date,
  location: game.location,
  occurrences: game.worldEvents.occurrences,
  snapshot: buildStorySnapshot(
    game.monthlyHistory,
    game.facilities,
    game.date.minute,
  ),
});
const advance = (game: GameType, minute: number) => {
  while (game.date.minute < minute) {
    const pending = pendingScenarioChoice(game);
    if (pending)
      expect(
        applyScenarioResponse(game, {
          decisionId: pending.id,
          optionId: "defer",
        }),
      ).toBe(true);
    tickState(game);
  }
  expect(game.date.minute).toBe(minute);
};

test("planned coal work costs cash and capacity for six months before four years of higher availability", () => {
  const game = createGame({
    scenarioId: 113,
    difficulty: "Employee",
    seed: 12345,
  });
  advance(game, 29 * MINUTES_PER_MONTH);
  const decisionId = "story:113:load-shedding:maintenance-plan";
  expect(pendingScenarioChoice(game)?.id).toBe(decisionId);
  const deferred = cloneDeep(game);
  const openingRates = deferred.timeline.map((tick) => tick.customerRate);
  expect(
    applyScenarioResponse(deferred, { decisionId, optionId: "defer" }),
  ).toBe(true);
  expect(deferred.timeline.map((tick) => tick.customerRate)).toEqual(
    openingRates,
  );
  expect(
    applyScenarioResponse(game, { decisionId, optionId: "overhaul" }),
  ).toBe(true);
  expect(currentTick(deferred)!.cash - currentTick(game)!.cash).toBeCloseTo(
    12000000,
  );
  expect(
    applyScenarioResponse(game, { decisionId, optionId: "overhaul" }),
  ).toBe(false);
  const at = (state: GameType, month: number) =>
    resolveStoryAtDate({
      ...context(state),
      date: getDateFromMinute(month * MINUTES_PER_MONTH, state.startingYear),
    }).effects;
  for (const month of [30, 35]) {
    expect(at(game, month).facilityOutputMultipliersByFuel?.Coal).toBe(0.9);
    expect(
      at(deferred, month).facilityOutputMultipliersByFuel?.Coal,
    ).toBeUndefined();
  }
  for (const [step, coal] of [0.67, 0.65, 0.62, 0.58].entries()) {
    const month = 36 + step * 12;
    const original = at(deferred, month);
    expect(original.facilityOutputMultipliersByFuel?.Coal).toBe(coal);
    expect(at(game, month)).toEqual({
      ...original,
      facilityOutputMultipliersByFuel: {
        Coal: Math.round((coal + 0.1) * 100) / 100,
      },
    });
  }
  advance(game, 36 * MINUTES_PER_MONTH);
  advance(deferred, 36 * MINUTES_PER_MONTH);
  const wrongBranch = deferred.worldEvents.occurrences.find((event) =>
    event.key.endsWith(":availability-step-1"),
  )!;
  expectSaveForgeries(game, [
    [
      "declined branch receipt alongside paid work",
      (copy) => {
        copy.worldEvents.occurrences.push(wrongBranch);
      },
    ],
  ]);
  expect(parseSave(roundTrip(game))).not.toBeNull();
  expect(game.worldEvents.active.map((event) => event.key)).toContain(
    "story:113:load-shedding:overhauled-step-1",
  );
});

test.each(DIFFICULTY_IDS)(
  "the official %s starting grid uses native rules",
  (difficulty) => {
    const game = createGame({ scenarioId: 113, difficulty, seed: 12345 });
    expect(game.customScenario).toBeUndefined();
    expect(accessContextForGame(game).scenarioId).toBe(113);
    const rules = scenarioRules(getScenario(113), game)!;
    expect(rules.namespace.kind).toBe("official");
    expect(
      rules.events.map((event) => event.startMonth).sort((a, b) => a - b),
    ).toEqual([30, 30, 36, 36, 48, 48, 60, 60, 72, 72]);
    expect(rules.objectives).toEqual([]);
  },
);

test("trusted compiled pilot identities bind actual difficulty and seed without mutable cache poisoning", () => {
  const scenario = getScenario(113)!;
  const parameters = { difficulty: "CEO" as const, seed: 1 };
  const original = scenarioRules(scenario, parameters)!;
  expect(scenarioRules(scenario, parameters)).toBe(original);
  expect(Object.isFrozen(original.events[0].effects)).toBe(true);
  const otherDifficulty = scenarioRules(scenario, {
    ...parameters,
    difficulty: "Employee",
  })!;
  const otherSeed = scenarioRules(scenario, { ...parameters, seed: 12345 })!;
  expect(otherDifficulty).not.toBe(original);
  expect(otherSeed.seed).toBe(12345);
  expect(scenarioRulesIdentity(otherDifficulty)).not.toBe(
    scenarioRulesIdentity(original),
  );
  expect(scenarioRulesIdentity(otherSeed)).not.toBe(
    scenarioRulesIdentity(original),
  );
  const mutable = cloneDeep(original);
  const before = scenarioRulesIdentity(mutable);
  mutable.events[0].effects.facilityOutputMultipliersByFuel = { Coal: 0.25 };
  expect(scenarioRulesIdentity(mutable)).not.toBe(before);
  expect(scenarioRulesIdentity(original)).toBe(
    scenarioRulesIdentity(scenarioRules(scenario, parameters)),
  );
});

test("a mutable trusted cost edit changes the actual cached future forecast", () => {
  const scenario = getScenario(113)!;
  const previous = scenario.rules;
  const mutable = cloneDeep(
    scenarioRules(scenario, { difficulty: "Employee", seed: 12345 })!,
  );
  const event = mutable.events.find(
    (event) => event.id === "availability-step-1",
  )!;
  delete event.requiresChoice; // Move this synthetic cost ahead of the real offer.
  event.startMonth = 1;
  event.durationMonths = 2;
  event.effects = { operatingExpensePerMonth: 100 };
  scenario.rules = mutable;
  try {
    const game = createGame({
      scenarioId: 113,
      difficulty: "Employee",
      seed: 12345,
    });
    const now = getTimeFromTimeline(game.date.minute, game.timeline)!;
    const forecast = () =>
      generateNewTimeline(
        game,
        now.cash,
        now.customers,
        2 * TICKS_PER_MONTH,
      ).find(
        (tick) =>
          tick.minute ===
          MINUTES_PER_MONTH + MINUTES_PER_MONTH / TICKS_PER_MONTH,
      )!;
    const baseline = forecast();
    expect(baseline).toBeDefined();
    event.effects.operatingExpensePerMonth = 1e6;
    const changed = forecast();
    expect(changed.expensesOM).toBeGreaterThan(baseline.expensesOM);
    expect(changed.demandW).toBe(baseline.demandW);
  } finally {
    if (previous) scenario.rules = previous;
    else delete scenario.rules;
  }
});

/** Resolves each declared phase at its onset, accumulating receipts as play would. */
function phasesAtOnset(probe: StoryContextType, game: GameType) {
  const rules = scenarioRules(getScenario(113), game)!;
  const receipts: ActiveWorldEventType[] = [];
  return rules.events
    .filter((event) => event.requiresChoice?.optionIds.includes("defer"))
    .map((event) => {
      probe.date = getDateFromMinute(
        event.startMonth * MINUTES_PER_MONTH,
        game.startingYear,
      );
      probe.occurrences = receipts;
      const actual = resolveStoryAtDate(probe).occurrences.find(
        (item) => item.key === event.key,
      )!;
      expect(actual).toBeDefined();
      receipts.push(actual);
      return actual;
    });
}

// Availability does not branch on recent supply, income or fleet facts, so one probe suffices.
test.each(DIFFICULTY_IDS)(
  "%s phase and forecast facts are pinned",
  (difficulty) => {
    const game = createGame({ scenarioId: 113, difficulty, seed: 12345 });
    const probe = context(game);
    const previews = upcomingStoryPhases(probe);
    const phases = phasesAtOnset(probe, game);
    for (const phase of phases.filter(
      (phase) => phase.endsMinute > phase.startsMinute,
    )) {
      const at = (minute: number) =>
        resolveStoryAtDate({
          ...probe,
          date: getDateFromMinute(minute, game.startingYear),
        }).active.some((event) => event.key === phase.key);
      expect(at(phase.endsMinute - 1)).toBe(true);
      expect(at(phase.endsMinute)).toBe(false);
    }
    expect({
      grid: digest(game.facilities),
      phases: digest({ previews, phases }),
    }).toMatchSnapshot();
  },
);

test.each(DIFFICULTY_IDS)(
  "the same plain definitions compile %s official and community imports",
  (difficulty) => {
    for (const seed of [1, 12345]) {
      const official = scenarioRules(getScenario(113), { difficulty, seed })!;
      const compiled = compileOfficialArcEvents(
        {
          namespace: { kind: "mod", id: "pilot-import" },
          difficulty,
          seed,
          startingYear: 2050,
          durationMonths: 84,
          startingAssetIds: [],
          receivingScenario: { ...DEFAULT_CUSTOM_SCENARIO, startingYear: 2050 },
        },
        [113],
      );
      expect(compiled).toHaveLength(10);
      for (const phase of official.events) {
        const event = compiled.find(
          (event) => event.source.phaseId === phase.id,
        )!;
        expect(event.key).toBe(
          `mod:pilot-import:arc:113:load-shedding:${event.source.phaseId}`,
        );
        expect(event.startMonth).toBe(phase.startMonth);
        expect(event.effects).toEqual(phase.effects);
        expect(event.requiresChoice).toEqual(phase.requiresChoice);
        expect(event.source.scenarioId).toBe(113);
      }
    }
  },
);

test("an actual onset preserves plain, Immer batch, worker and save results", () => {
  const before = createGame({ scenarioId: 113, difficulty: "CEO", seed: 1 });
  advance(before, 36 * MINUTES_PER_MONTH - MINUTES_PER_MONTH / TICKS_PER_MONTH);
  const plain = cloneDeep(before);
  for (let i = 0; i < 12; i++) tickState(plain);
  const batch = createNextState(before, (draft) => {
    for (let i = 0; i < 12; i++) tickState(draft);
  });
  expect(JSON.parse(JSON.stringify(batch))).toEqual(
    JSON.parse(JSON.stringify(plain)),
  );
  expect(
    plain.worldEvents.active.some((event) =>
      event.key.endsWith("availability-step-1"),
    ),
  ).toBe(true);
  const restored = parseSave(roundTrip(plain));
  expect(restored).not.toBeNull();
  expect(restored!.game.worldEvents).toEqual(
    JSON.parse(JSON.stringify(plain.worldEvents)),
  );
  expect(restored!.game.customScenario).toBeUndefined();
  const projection = selectProjection(
    plain,
    getTimeFromTimeline(plain.date.minute, plain.timeline)!,
  );
  const transferred: GameType = deserialize(
    serialize(forecastWorkerSnapshot(plain)),
  );
  const workerNow = getTimeFromTimeline(
    transferred.date.minute,
    transferred.timeline,
  )!;
  const workerProjection = selectProjection(transferred, workerNow);
  const { transport } = packProjection(workerProjection);
  const decoded = projectionDecoder(
    transport,
    plain,
    getTimeFromTimeline(plain.date.minute, plain.timeline)!,
  )(Infinity)!;
  expect(canonical(decoded)).toEqual(canonical(projection));
});

test("missing, duplicate, forged, future and active-copy edits reject beside an intact save", () => {
  const game = createGame({
    scenarioId: 113,
    difficulty: "Manager",
    seed: 12345,
  });
  advance(game, 36 * MINUTES_PER_MONTH);
  const step = (copy: GameType) =>
    copy.worldEvents.active.find((event) =>
      event.key.endsWith("availability-step-1"),
    )!;
  const last = (copy: GameType) => copy.worldEvents.occurrences.at(-1)!;
  expectSaveForgeries(game, [
    ["missing receipt", (copy) => void copy.worldEvents.occurrences.pop()],
    [
      "duplicate receipt",
      (copy) =>
        void copy.worldEvents.occurrences.push(
          cloneDeep(copy.worldEvents.occurrences[0]),
        ),
    ],
    [
      "edited effects",
      (copy) => {
        last(copy).effects.facilityOutputMultipliersByFuel = { Coal: 1 };
      },
    ],
    ["edited message", (copy) => void (last(copy).message = "Edited outcome")],
    [
      "future start",
      (copy) => void (last(copy).startsMinute += MINUTES_PER_MONTH),
    ],
    [
      "edited active effects",
      (copy) => {
        step(copy).effects.facilityOutputMultipliersByFuel = { Coal: 1 };
      },
    ],
    [
      "edited active message",
      (copy) => void (step(copy).message = "Forged active outcome"),
    ],
    [
      "duplicate active copy",
      (copy) => void copy.worldEvents.active.push(cloneDeep(step(copy))),
    ],
  ]);
});

test("rolling regional journal retention cannot discard declared official onset facts", () => {
  const game = createGame({
    scenarioId: 113,
    difficulty: "Manager",
    seed: 12345,
  });
  advance(game, 36 * MINUTES_PER_MONTH);
  const original = cloneDeep(
    game.worldEvents.occurrences.filter((event) =>
      event.key.startsWith("story:113:load-shedding:"),
    ),
  );
  expect(parseSave(roundTrip(game))).not.toBeNull();
  game.worldEvents.occurrences.push(
    ...Array.from({ length: 2500 }, (_, index) => ({
      key: `regional-fixture:${index}`,
      definitionId: "regional-fixture",
      startsMinute: game.date.minute,
      endsMinute: game.date.minute,
      attributes: {},
      effects: {},
    })),
  );
  advance(game, 37 * MINUTES_PER_MONTH);
  expect(game.worldEvents.occurrences.length).toBeLessThan(2500);
  expect(
    game.worldEvents.occurrences.filter((event) =>
      event.key.startsWith("story:113:load-shedding:"),
    ),
  ).toEqual(original);
  expect(validScenarioRuleState(game)).toBe(true);
  expect(parseSave(roundTrip(game))).not.toBeNull();
});

test("report close captures capacity facts once and leaves history-only reliability receipts unchanged", () => {
  const game = createGame({ scenarioId: 113, seed: 12345 });
  const rules = cloneDeep(scenarioRules(getScenario(113), game)!);
  rules.debriefReports = [
    { id: "history", kind: "reliability", fromMonth: 72, throughMonth: 83 },
  ];
  const probe = {
    ...context(game),
    rules,
    date: getDateFromMinute(84 * MINUTES_PER_MONTH, game.startingYear),
  };
  captureRuleReportObservation(game, probe);
  expect(game.worldEvents.occurrences).toEqual([]);
  rules.debriefReports = [
    { id: "capacity", kind: "firmCoverage", fromMonth: 72, throughMonth: 83 },
  ];
  const earlier = {
    ...probe,
    date: getDateFromMinute(83 * MINUTES_PER_MONTH, game.startingYear),
  };
  captureRuleReportObservation(game, earlier);
  expect(game.worldEvents.occurrences).toEqual([]);
  captureRuleReportObservation(game, probe);
  captureRuleReportObservation(game, probe);
  expect(game.worldEvents.occurrences).toHaveLength(1);
  expect(game.worldEvents.occurrences[0].attributes).toEqual({
    ruleObservation: true,
    month: 83,
    firmPeakW: probe.snapshot.firmPeakW,
    storagePeakW: probe.snapshot.storagePeakW,
    storagePeakWh: probe.snapshot.storagePeakWh,
  });
  const storage: CompiledScenarioRules = {
    ...rules,
    debriefReports: [
      {
        id: "storage",
        kind: "storageCoverage",
        fromMonth: 72,
        throughMonth: 83,
      },
    ],
  };
  const other = cloneDeep(game);
  other.worldEvents.occurrences = [];
  captureRuleReportObservation(other, { ...probe, rules: storage });
  expect(other.worldEvents.occurrences).toHaveLength(1);
});
