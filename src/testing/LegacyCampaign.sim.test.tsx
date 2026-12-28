import {
  InitialBuildType,
  runSimulation,
  ScheduledSimActionType,
} from "./Simulator";
import {
  FIRST_FALLS_SURVEY_KEY,
  LEGACY_CAMPAIGN_ID,
} from "../data/LegacyCampaign";
import cloneDeep from "lodash.clonedeep";
import { createGame } from "./Simulator";
import {
  officialCommand,
  officialQuote,
} from "./OfficialScenarioExecutionFixtures";
import { getMarketRate } from "../helpers/Customers";
import { legacyMarketReferenceRate } from "../helpers/LegacyCampaign";
import { currentTick } from "../helpers/GameSelectors";
import { getScenario } from "../data/Scenarios";
import { gameObjectiveResults } from "../helpers/ObjectiveRules";
import { legacyTermScore, totalScore } from "../helpers/Scoring";
import { scoredMonthEnd } from "../helpers/MonthEndResult";
import {
  buildFacility,
  continueLegacyCampaign,
  delta,
  hasChronicBlackouts,
  reprioritizeFacility,
  sellFacility,
  tickState,
} from "../reducers/Game";
import { DIFFICULTY_IDS, TICKS_PER_MONTH } from "../Constants";
import type { DifficultyType } from "../Types";
import { parseSave, serializeSave } from "../SaveGame";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../helpers/DateTime";
import { sliderTickToW, wToSliderTick } from "../helpers/BuildSizing";
import { getHydroAvailability } from "../data/HydroSites";
import {
  chooseScenarioResponse,
  schedulePolicy,
} from "../reducers/GameActions";

function playbookSizeUsesExistingControls(
  game: ReturnType<typeof createGame>,
  name: string,
  peakW: number,
): boolean {
  return (
    sliderTickToW(wToSliderTick(peakW)) === peakW ||
    (name === "Hydro" &&
      getHydroAvailability(game, peakW).selected?.maxPeakW === peakW)
  );
}

test("the playbook rejects intermediate sizes and permits the dated hydro site shortcut", () => {
  const game = createGame({ scenarioId: LEGACY_CAMPAIGN_ID, seed: 611 });
  expect(playbookSizeUsesExistingControls(game, "Coal", 100000)).toBe(true);
  expect(playbookSizeUsesExistingControls(game, "Coal", 125000)).toBe(false);
  expect(playbookSizeUsesExistingControls(game, "Hydro", 750000)).toBe(false);
  game.date = getDateFromMinute(13 * 12 * MINUTES_PER_MONTH, 1882);
  expect(playbookSizeUsesExistingControls(game, "Hydro", 750000)).toBe(true);
});

const thermalPlan: ScheduledSimActionType[] = [
  {
    month: 0,
    type: "build",
    build: { name: "Coal", peakW: 50000, financed: true },
  },
  {
    month: 80,
    type: "build",
    build: { name: "Coal", peakW: 50000, financed: true },
  },
];

test("one small build covers the first wave on Manager but leaves later blackouts", () => {
  const result = runSimulation({
    scenarioId: LEGACY_CAMPAIGN_ID,
    difficulty: "Manager",
    seed: 611,
    months: 240,
    scheduledActions: [thermalPlan[0]],
  });
  expect(result.builds).toHaveLength(1);
  const shortage = (month: (typeof result.months)[number]) =>
    month.supplyWh < month.demandWh * 0.99;
  expect(result.months.slice(24, 96).some(shortage)).toBe(false);
  expect(result.months.slice(96, 168).some(shortage)).toBe(true);
});

const steamFinish: ScheduledSimActionType = {
  month: 150,
  type: "build",
  build: { name: "Coal", peakW: 200000, financed: true },
};
const hydroPlan: ScheduledSimActionType[] = [
  thermalPlan[0],
  // Carry enough reserve until the first dam comes online.
  {
    month: 80,
    type: "build",
    build: { name: "Coal", peakW: 100000, financed: true },
  },
  {
    month: 157,
    type: "build",
    build: { name: "Hydro", peakW: 200000, financed: true },
  },
];

test.each(
  DIFFICULTY_IDS.flatMap((difficulty) => [
    {
      name: "incremental steam",
      actions: [...thermalPlan, steamFinish],
      hydro: false,
      difficulty,
    },
    {
      name: "steam followed by hydro",
      actions: hydroPlan,
      hydro: true,
      difficulty,
    },
  ]),
)(
  "First Light supports $name on $difficulty through a real 20-year generation",
  ({ actions, hydro, difficulty }) => {
    const result = runSimulation({
      scenarioId: LEGACY_CAMPAIGN_ID,
      difficulty,
      seed: 611,
      months: 240,
      scheduledActions: actions,
    });
    expect({
      outcome: result.outcome,
      months: result.months.length,
      bankruptAt: result.bankruptAtMonth,
      firedAt: result.firedAtMonth,
      cash: result.finalCash >= 0,
      violations: result.violations.slice(0, 3),
    }).toEqual({
      outcome: "completed",
      months: 240,
      bankruptAt: null,
      firedAt: null,
      cash: true,
      violations: [],
    });
    expect(
      result.objectiveResults.every(
        (goal) => !goal.required || goal.status === "completed",
      ),
    ).toBe(true);
    expect(
      result.finalFacilities.some((facility) => facility.fuel === "Hydro"),
    ).toBe(hydro);
    expect(result.months.at(-1)!.customers).toBeGreaterThanOrEqual(90);
  },
);

test.each(["Intern", "CEO"] as const)(
  "First Light can commission early hydro before the 1896 demand surge on %s",
  (difficulty) => {
    const result = runSimulation({
      scenarioId: LEGACY_CAMPAIGN_ID,
      difficulty,
      seed: 611,
      months: 240,
      scenarioResponses: { [FIRST_FALLS_SURVEY_KEY]: "survey" },
      scheduledActions: [
        ...hydroPlan.slice(0, 2),
        { ...hydroPlan[2], month: 121 },
      ],
    });
    expect(result.violations).toEqual([]);
    expect(result.outcome).toBe("completed");
    const dam = result.finalFacilities.find((f) => f.fuel === "Hydro");
    expect(dam?.minuteOperational).toBeLessThan(168 * MINUTES_PER_MONTH);
  },
);

test.each<{ difficulty: DifficultyType; steamFirst: boolean }>([
  { difficulty: "Intern", steamFirst: false },
  { difficulty: "Manager", steamFirst: false },
  { difficulty: "Employee", steamFirst: false },
  { difficulty: "VP", steamFirst: false },
  { difficulty: "CEO", steamFirst: false },
  { difficulty: "Manager", steamFirst: true },
])(
  "a single $difficulty company operates through all nine generations (steam first: $steamFirst)",
  ({ difficulty, steamFirst }) => {
    let game = cloneDeep(
      createGame({
        scenarioId: LEGACY_CAMPAIGN_ID,
        difficulty,
        seed: 611,
      }),
    );
    const builds = new Map<number, InitialBuildType>([
      [0, { name: "Coal", peakW: 50000, financed: true }],
      [80, { name: "Coal", peakW: 100000, financed: true }],
      [157, { name: "Hydro", peakW: 750000, financed: true }],
      [240, { name: "Coal", peakW: 500000, financed: true }],
      [504, { name: "Hydro", peakW: 2000000, financed: false }],
      [720, { name: "Oil", peakW: 1000000, financed: false }],
      [936, { name: "Geothermal", peakW: 3000000, financed: false }],
      [1440, { name: "Geothermal", peakW: 8000000, financed: true }],
      [1680, { name: "Geothermal", peakW: 20000000, financed: true }],
      [1920, { name: "Enhanced Geothermal", peakW: 40000000, financed: true }],
    ]);
    if (steamFirst) {
      builds.delete(157);
      builds.set(150, { name: "Coal", peakW: 200000, financed: true });
      builds.set(241, { name: "Hydro", peakW: 750000, financed: true });
    }
    // Keep reserve ahead of growing load as the early turbines age.
    if (difficulty === "Manager" && !steamFirst) {
      builds.set(1296, { name: "Oil", peakW: 1000000, financed: false });
      builds.set(1440, { name: "Geothermal", peakW: 10000000, financed: true });
    }
    const needsOilReserve = difficulty === "VP" || difficulty === "CEO";
    if (needsOilReserve) {
      builds.set(816, {
        name: "Natural Gas Peaker",
        peakW: 1000000,
        financed: true,
      });
      // Keep working cash after paying for the two dam routes.
      builds.set(936, { name: "Geothermal", peakW: 1000000, financed: true });
      builds.set(1296, { name: "Oil", peakW: 3000000, financed: false });
      builds.set(1440, { name: "Geothermal", peakW: 10000000, financed: true });
      builds.set(1680, { name: "Geothermal", peakW: 20000000, financed: true });
      builds.set(1800, { name: "Geothermal", peakW: 30000000, financed: true });
      builds.set(1920, {
        name: "Enhanced Geothermal",
        peakW: 30000000,
        financed: true,
      });
      // Commission the second future project before demand rises again in 2052.
      builds.set(1998, {
        name: "Enhanced Geothermal",
        peakW: 10000000,
        financed: true,
      });
      builds.set(2028, {
        name: "Battery",
        peakWh: 200000000,
        financed: true,
      });
      builds.set(2076, {
        name: "Enhanced Geothermal",
        peakW: 20000000,
        financed: true,
      });
    }
    const savedHandovers: boolean[] = [];
    let finalVerdict: ReturnType<typeof tickState>;
    for (let month = 0; month < 2160; month++) {
      if (month === 120) {
        game = officialCommand(
          game,
          chooseScenarioResponse({
            decisionId: FIRST_FALLS_SURVEY_KEY,
            optionId: "defer",
          }),
        );
      }
      const scenario = getScenario(game.scenarioId)!;
      const marketRate = getMarketRate(
        legacyMarketReferenceRate(game, scenario),
        game.date,
        game.startingYear,
        game.seed,
      );
      game = officialCommand(
        game,
        delta({
          // One selectable investor-rate step below market builds the customer base;
          // the ordinary market-match control resumes after the first decade.
          dollarsPerkWh:
            month >= 240 && month < 360
              ? (Math.floor(marketRate * 1000) - 1) / 1000
              : marketRate,
        }),
      );
      if (month === 1104) {
        game = officialCommand(
          game,
          schedulePolicy({ id: "efficiency", tier: "On", month: month + 1 }),
        );
        if (game.policies?.programs.efficiency.pending?.tier !== "On")
          throw new Error("Rejected efficiency enrollment in 1974");
      }
      const build = builds.get(month);
      if (build) {
        const size = build.peakWh !== undefined ? build.peakWh : build.peakW;
        if (!playbookSizeUsesExistingControls(game, build.name, size))
          throw new Error(
            `Unavailable size control for ${build.name}: ${size} ${build.peakWh === undefined ? "W" : "Wh"} at month ${month}`,
          );
        const before = game.facilities.length;
        const quote = officialQuote(game, build);
        const cashBefore = currentTick(game)?.cash;
        game = officialCommand(
          game,
          buildFacility({
            facility: quote,
            financed: build.financed,
          }),
        );
        if (game.facilities.length !== before + 1)
          throw new Error(
            `Rejected ${build.name} purchase at month ${month}: cash ${cashBefore}, cost ${quote.buildCost}, financed ${build.financed}`,
          );
        if (needsOilReserve && build.name === "Oil") {
          // A new oil plant starts first in dispatch. Keep this reserve behind
          // inherited hydro and geothermal instead of burning it as baseload.
          game = officialCommand(
            game,
            reprioritizeFacility({
              spotInList: 0,
              delta: game.facilities.length - 1,
            }),
          );
        }
      }
      if (steamFirst && month === 241) {
        const spotInList = game.facilities.findIndex(
          (facility) => facility.fuel === "Coal" && facility.btuPerWh === 35,
        );
        game = officialCommand(
          game,
          reprioritizeFacility({ spotInList, delta: -spotInList }),
        );
      }
      if (month === 270) {
        for (const facility of game.facilities.filter(
          (facility) =>
            facility.fuel === "Coal" && (facility.btuPerWh ?? 0) > 35,
        ))
          game = officialCommand(game, sellFacility(facility.id));
      }
      if (month === 1512) {
        for (const facility of game.facilities
          .filter(
            (facility) => facility.fuel === "Coal" || facility.fuel === "Oil",
          )
          .filter(
            (facility) =>
              !needsOilReserve ||
              facility.fuel !== "Oil" ||
              facility.minuteCreated < 1296 * MINUTES_PER_MONTH,
          ))
          game = officialCommand(game, sellFacility(facility.id));
      }
      if (game.date.year === 2035 && game.date.monthNumber === 12) {
        const startingYear = game.startingYear;
        for (const facility of game.facilities.filter(
          (facility) =>
            facility.fuel === "Oil" &&
            facility.minuteOperational !== undefined &&
            getDateFromMinute(facility.minuteOperational, startingYear).year <=
              2000,
        ))
          game = officialCommand(game, sellFacility(facility.id));
      }
      for (let tick = 0; tick < TICKS_PER_MONTH; tick++) {
        const verdict = tickState(game);
        if (verdict) finalVerdict = verdict;
      }
      const failed = gameObjectiveResults(game).find(
        (goal) => goal.required && goal.status === "failed",
      );
      if (
        (currentTick(game)?.cash ?? -1) < 0 ||
        hasChronicBlackouts(game.monthlyHistory, game.difficulty) ||
        failed
      ) {
        throw new Error(
          JSON.stringify({
            month: month + 1,
            year: game.date.year,
            cash: currentTick(game)?.cash,
            customers: currentTick(game)?.customers,
            failed,
            history: game.monthlyHistory
              .slice(0, 3)
              .map(
                ({
                  peakDemandW,
                  demandWh,
                  supplyWh,
                  revenue,
                  expensesOM,
                  expensesInterest,
                  minimumSupplyMarginW,
                }) => ({
                  peakDemandW,
                  demandWh,
                  supplyWh,
                  revenue,
                  expensesOM,
                  expensesInterest,
                  minimumSupplyMarginW,
                }),
              ),
            terms: game.campaign?.completedTerms.map((term) => ({
              generationIndex: term.generationIndex,
              closingCash: term.closingCash,
              closingCustomers: term.closingCustomers,
            })),
          }),
        );
      }
      if (game.campaign?.pendingHandover) {
        savedHandovers.push(parseSave(serializeSave(game)) !== null);
        game = officialCommand(game, continueLegacyCampaign());
      }
    }
    expect(game.date.monthsElapsed).toBe(2160);
    expect(game.campaign?.completedTerms).toHaveLength(9);
    expect(finalVerdict?.outcome).toBe("completed");
    const result = finalVerdict && scoredMonthEnd(game, finalVerdict);
    expect(result).toMatchObject({
      ranked: true,
      scenarioId: LEGACY_CAMPAIGN_ID,
    });
    const scores = game.campaign!.completedTerms.map(({ generationIndex }) =>
      totalScore(legacyTermScore(generationIndex, game.monthlyHistory)),
    );

    expect(
      scores.filter((score) => score !== 0 && Math.abs(score) <= 100).length,
    ).toBeGreaterThanOrEqual(7);
    expect(result?.score).toBe(scores.reduce((sum, score) => sum + score, 0));
    expect(result?.score).toBeGreaterThanOrEqual(0);
    expect(savedHandovers).toEqual(Array(8).fill(true));
    expect(parseSave(serializeSave(game))).not.toBeNull();
  },
  180000,
);
