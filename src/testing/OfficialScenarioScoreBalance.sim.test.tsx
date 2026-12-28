import { DIFFICULTY_IDS } from "../Constants";
import { SCENARIOS } from "../data/Scenarios";
import { CHERNOBYL_SCENARIO_ID } from "../data/ChernobylScenario";
import type { DifficultyType } from "../Types";
import { summarizeHistory } from "../helpers/DateTime";
import {
  computeScoreBreakdown,
  startingDollarRevenue,
  totalScore,
} from "../helpers/Scoring";
import {
  INTERN_ONE_BUILD_PLAYS,
  STANDARD_BALANCE_PLAYS,
} from "./BalancePlaybooks";
import { expectNoViolations } from "./SimulationTestHelpers";
import {
  runSimulation,
  type SimOptionsType,
  type SimResultType,
} from "./Simulator";

function scoreRun(result: SimResultType) {
  const history = [...result.months].reverse();
  return totalScore(
    computeScoreBreakdown(
      result.scenario,
      summarizeHistory(history),
      startingDollarRevenue(
        history,
        result.scenario.startingYear,
        result.options.seed,
      ),
    ),
  );
}

const wildfirePlan: Partial<SimOptionsType> = {
  scheduledActions: [
    { month: 0, type: "rate", dollarsPerkWh: 0.05 },
    {
      month: 10,
      type: "build",
      build: { name: "Solar", peakW: 8e6, financed: true },
    },
  ],
};

it("scores a funded Wildfire Emergency win on Easy at zero or higher", () => {
  const result = runSimulation({
    scenarioId: 111,
    difficulty: "Employee",
    seed: 12345,
    ...wildfirePlan,
  });
  expectNoViolations(result);
  expect(result.builds).toHaveLength(1);
  expect(result.outcome).toBe("completed");
  expect(scoreRun(result)).toBeGreaterThanOrEqual(0);
});

const hurricaneExpert = STANDARD_BALANCE_PLAYS[104];
const loadSheddingExpert = STANDARD_BALANCE_PLAYS[113];
const scorePlays: Readonly<Record<number, Partial<SimOptionsType>>> = {
  ...STANDARD_BALANCE_PLAYS,
  104: {
    ...hurricaneExpert,
    scheduledActions: hurricaneExpert.scheduledActions?.map((action) =>
      action.type === "rate" ? { ...action, dollarsPerkWh: 0.14 } : action,
    ),
  },
  105: {
    dollarsPerkWh: 0.1,
    initialBuild: { name: "Natural Gas CC", peakW: 900e6, financed: true },
  },
  106: INTERN_ONE_BUILD_PLAYS[106],
  110: INTERN_ONE_BUILD_PLAYS[110],
  111: wildfirePlan,
  113: {
    ...loadSheddingExpert,
    scheduledActions: loadSheddingExpert.scheduledActions?.map((action) =>
      action.type === "rate" ? { ...action, dollarsPerkWh: 0.075 } : action,
    ),
  },
  // On CEO the gas peaker arrives after the drought. Build wind before
  // the dry season and pay the mines to cut demand during the trough.
  114: {
    initialBuild: { name: "Wind", peakW: 300e6, financed: true },
    scenarioResponses: { "story:114:kariba-drought:mine-contract": "reduce" },
  },
  115: {
    dollarsPerkWh: 0.1,
    initialBuild: {
      name: "Natural Gas Peaker",
      peakW: 400e6,
      financed: true,
      priority: "reserve",
    },
    scheduledActions: [3, 3, 4, 4, 2].map((facilityId) => ({
      month: 0,
      type: "reprioritize",
      facilityId,
    })),
  },
  [CHERNOBYL_SCENARIO_ID]: { dollarsPerkWh: 0.06 },
};

const shortScorePlays: Readonly<
  Partial<Record<number, Partial<SimOptionsType>>>
> = {
  104: INTERN_ONE_BUILD_PLAYS[104],
  113: INTERN_ONE_BUILD_PLAYS[113],
  114: INTERN_ONE_BUILD_PLAYS[114],
};

const officialScoredMissions = SCENARIOS.filter(
  ({ tutorialSteps }) => !tutorialSteps,
);

function expectScoredWin(
  scenarioId: number,
  difficulty: DifficultyType,
  seed?: number,
) {
  const plan =
    (difficulty === "CEO" ? undefined : shortScorePlays[scenarioId]) ??
    scorePlays[scenarioId];
  expect(plan).toBeDefined();
  const result = runSimulation({ ...plan, scenarioId, difficulty, seed });
  expectNoViolations(result);
  expect(result.outcome).toBe("completed");
  expect(scoreRun(result)).toBeGreaterThanOrEqual(0);
}

jest.setTimeout(120_000);

describe.each(DIFFICULTY_IDS)(
  "official positive-score balance on %s",
  (difficulty) => {
    test.each(officialScoredMissions)(
      "$name has a non-negative win",
      ({ id }) => {
        expectScoredWin(id, difficulty);
      },
    );
  },
);

describe.each(["Employee", "VP"] as const)(
  "alternate seeds on %s",
  (difficulty) => {
    test.each([102, 108, 111, 115])(
      "scenario %i still has a non-negative win",
      (id) => {
        for (const seed of [1, 7, 42]) expectScoredWin(id, difficulty, seed);
      },
    );
  },
);
