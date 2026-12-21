/**
 * Entry point for `npm run perf:bench` (benchmarks B1 and headless B7 in docs/perf-plan.md).
 * Deliberately named so CRA's default testMatch ignores it; scripts/perf/bench.js points jest at
 * this file explicitly, the same way scripts/sim.js runs SimCli.tsx.
 *
 * It times the real reducer tick two ways, on the plain object the headless simulator mutates and
 * inside Immer's produce the way the browser's `tick` case reducer pays for it, then times the
 * forecasts the mounted screens rebuild when a month rolls over or the catalog opens. Results go to the file named
 * by PERF_RESULT_FILE; bench.js owns the gating so ceilings stay out of the TS pipeline.
 */
import * as fs from "fs";
// The browser's reducers get Immer through Redux Toolkit, which carries its own (newer) copy.
// A bare "immer" import here would resolve the older one react-scripts hoists instead.
import { createNextState, freeze } from "@reduxjs/toolkit";
import cloneDeep from "lodash.clonedeep";
import { TICK_MINUTES, TICKS_PER_MONTH, TICKS_PER_YEAR } from "../Constants";
import { GENERATORS, STORAGE } from "../data/Facilities";
import { getTimeFromTimeline } from "../helpers/DateTime";
import { reservoirOutlook } from "../helpers/HydroOutlook";
import { selectProjection } from "../helpers/Projection";
import { pendingScenarioChoice } from "../helpers/ScenarioChoices";
import gameReducer, { buildFacility } from "../reducers/Game";
import { generateNewTimeline } from "../engine/Forecast";
import { tickState } from "../engine/Tick";
import { chooseScenarioResponse } from "../reducers/GameActions";
import { GameType } from "../Types";
import { createGame } from "./Simulator";
import { counterbalancedSamples } from "./CounterbalancedSamples";

jest.setTimeout(600000);

/**
 * The plan's workload was scenario 103 with an 800 MWh battery at month 0, but batteries only
 * become buildable after 2008 and The Shale Boom starts in 2006, and an 800 MWh battery bankrupts
 * the company once they are. This is the nearest workload that plays all 240 months: the battery
 * arrives with the first year it exists, sized so the run survives, at a rate that keeps the
 * company solvent. A bench that stopped at a bankruptcy would silently time a shorter run.
 */
export const WORKLOAD = {
  scenarioId: 103,
  seed: 12345,
  difficulty: "Employee" as const,
  dollarsPerkWh: 0.035,
  months: 240,
  build: {
    month: 36,
    name: "Battery",
    peakWh: 200000000,
    financed: true,
  },
  forecastMonth: 60,
};

interface TickSampleType {
  ms: number;
  rollover: boolean;
  january: boolean;
}

interface RunType {
  plainMsPerTick: number;
  immerMsPerTick: number;
  ticks: number;
  monthsPlayed: number;
  endedEarly: string | null;
  medianOrdinaryMs: number;
  plainMedianOrdinaryMs: number;
  plainMedianRolloverMs: number;
  medianRolloverMs: number;
  worstRolloverMs: number;
  worstJanuaryMs: number;
  forecastState: GameType | null;
}

function median(values: number[]): number {
  if (values.length === 0) {
    return NaN;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function write(s: string) {
  process.stdout.write(s + "\n");
}

/** The same free-choice bot the simulator uses; the game never answers a decision itself. */
function answerPendingChoice(state: GameType): GameType {
  const decision = pendingScenarioChoice(state);
  if (!decision) {
    return state;
  }
  const option = decision.options.find(
    (candidate) => candidate.cost(state.difficulty) === 0,
  );
  if (!option) {
    throw new Error(`Bench has no free response for ${decision.id}`);
  }
  return gameReducer(
    state,
    chooseScenarioResponse({ decisionId: decision.id, optionId: option.id }),
  );
}

function buildScheduled(state: GameType): GameType {
  const { build } = WORKLOAD;
  const facility = STORAGE(state, build.peakWh).find(
    (candidate) => candidate.available && candidate.name === build.name,
  );
  if (!facility) {
    throw new Error(`Cannot build ${build.name} in month ${build.month}`);
  }
  return gameReducer(
    state,
    buildFacility({ facility, financed: build.financed }),
  );
}

/**
 * Plays the workload once. `immer` wraps every tick in produce, as the browser's tick reducer
 * does; otherwise the plain object is mutated in place, as the headless simulator does. Reducer
 * actions between ticks (a choice, the build) are untimed on both paths.
 */
function play(
  months: number,
  immer: boolean,
): {
  totalMs: number;
  samples: TickSampleType[];
  monthsPlayed: number;
  endedEarly: string | null;
  forecastState: GameType | null;
} {
  const created = createGame({
    scenarioId: WORKLOAD.scenarioId,
    seed: WORKLOAD.seed,
    difficulty: WORKLOAD.difficulty,
    dollarsPerkWh: WORKLOAD.dollarsPerkWh,
  });
  // The store's state is frozen; the plain path needs a mutable copy after every reducer call
  let state: GameType = immer ? freeze(created, true) : created;
  const adopt = (next: GameType) => (immer ? next : cloneDeep(next));
  const samples: TickSampleType[] = [];
  let totalMs = 0;
  let endedEarly: string | null = null;
  let forecastState: GameType | null = null;
  const tick = (draft: GameType) => {
    tickState(draft);
  };

  // Each path starts with only its own live game. Garbage from the preceding playthrough
  // must not be charged to the next path; collections created during this run remain timed.
  if (!global.gc)
    throw new Error("Run the benchmark through npm run perf:bench");
  global.gc();

  while (state.date.monthsElapsed < months) {
    if (pendingScenarioChoice(state)) {
      state = adopt(answerPendingChoice(state));
    }
    const before = state.monthlyHistory.length;
    const started = performance.now();
    if (immer) {
      state = createNextState(state, tick);
    } else {
      tickState(state);
    }
    const ms = performance.now() - started;
    totalMs += ms;
    const rollover = state.monthlyHistory.length > before;
    samples.push({
      ms,
      rollover,
      january: rollover && state.date.monthNumber === 1,
    });
    if (!rollover) {
      continue;
    }
    const now = getTimeFromTimeline(state.date.minute, state.timeline);
    if (!now || now.cash < 0) {
      endedEarly = `bankrupt at month ${state.date.monthsElapsed}`;
      break;
    }
    if (state.date.monthsElapsed === WORKLOAD.build.month) {
      state = adopt(buildScheduled(state));
    }
    if (immer && state.date.monthsElapsed === WORKLOAD.forecastMonth) {
      forecastState = state;
    }
  }
  return {
    totalMs,
    samples,
    monthsPlayed: state.date.monthsElapsed,
    endedEarly,
    forecastState,
  };
}

function runOnce(months: number, immerFirst = false): RunType {
  // Each measured group includes both orders (ABBA or BAAB). Alternating only between
  // three groups gives one order a majority and can turn timing drift into a false regression.
  const runs = counterbalancedSamples(
    (immer) => play(months, immer),
    immerFirst,
  );
  const ticks = runs.plain[0].samples.length;
  for (const run of [...runs.plain, ...runs.immer])
    if (run.samples.length !== ticks)
      throw new Error(
        `Plain and Immer paths diverged: ${ticks} vs ${run.samples.length} ticks`,
      );
  const combine = (plays: ReturnType<typeof play>[]) => ({
    ...plays[0],
    totalMs: plays.reduce((total, run) => total + run.totalMs, 0),
    samples: plays.flatMap((run) => run.samples),
  });
  const plain = combine(runs.plain);
  const immer = combine(runs.immer);
  const ordinary = immer.samples.filter((s) => !s.rollover).map((s) => s.ms);
  const rollovers = immer.samples.filter((s) => s.rollover).map((s) => s.ms);
  const januaries = immer.samples.filter((s) => s.january).map((s) => s.ms);
  const plainOrdinary = plain.samples.filter((s) => !s.rollover);
  const plainRollovers = plain.samples.filter((s) => s.rollover);
  return {
    plainMsPerTick: plain.totalMs / plain.samples.length,
    immerMsPerTick: immer.totalMs / immer.samples.length,
    ticks,
    monthsPlayed: immer.monthsPlayed,
    endedEarly: immer.endedEarly,
    medianOrdinaryMs: median(ordinary),
    plainMedianOrdinaryMs: median(plainOrdinary.map((s) => s.ms)),
    plainMedianRolloverMs: median(plainRollovers.map((s) => s.ms)),
    medianRolloverMs: median(rollovers),
    worstRolloverMs: Math.max(...rollovers),
    worstJanuaryMs: januaries.length ? Math.max(...januaries) : NaN,
    forecastState: immer.forecastState,
  };
}

/**
 * Each forecast a mounted screen runs, called exactly as that screen calls it. The first three are
 * keyed on the month and now run after paint rather than in the rollover frame (see
 * components/base/AfterPaint and DeferredProjection); the build quote runs when the catalog opens,
 * memoized per game state. Each is still a long task wherever it lands.
 */
function uiForecasts(game: GameType): { name: string; run: () => unknown }[] {
  const now = getTimeFromTimeline(game.date.minute, game.timeline)!;
  const buildTimeline = () =>
    generateNewTimeline(game, now.cash, now.customers, TICKS_PER_YEAR * 3);
  // The build screen opens on the size of the newest non-storage facility
  const buildPeakW =
    [...game.facilities].filter((f) => !f.peakWh).sort((a, b) => b.id - a.id)[0]
      ?.peakW || 500000000;
  // TransmissionPanel's two-year hourly outlook, with unfinished assets left out
  const intertieStepMinutes = 60;
  return [
    {
      // selectProjection caches on the history array's identity, so a fresh array times a rebuild
      name: "Shared projection, 20 years",
      run: () =>
        selectProjection(
          { ...game, monthlyHistory: [...game.monthlyHistory] },
          now,
        ),
    },
    {
      name: "Hydro outlook (1 year)",
      run: () =>
        reservoirOutlook(
          now,
          generateNewTimeline(game, now.cash, now.customers, TICKS_PER_YEAR),
          game.startingYear,
        ),
    },
    {
      name: "Intertie outlook (2 years, hourly)",
      run: () =>
        generateNewTimeline(
          {
            ...game,
            facilities: game.facilities.filter((f) => f.yearsToBuildLeft <= 0),
            transmission: {
              buyingRule: game.transmission?.buyingRule || "SHORTAGES",
              sellingRule: game.transmission?.sellingRule || "SURPLUS",
              lines: (game.transmission?.lines || [])
                .filter((l) => l.yearsToBuildLeft <= 0)
                .map((l) => ({ ...l, upgrade: undefined })),
            },
          },
          now.cash,
          now.customers,
          (TICKS_PER_YEAR * 2 * TICK_MINUTES) / intertieStepMinutes,
          intertieStepMinutes,
        ),
    },
    {
      name: "BuildGenerators 3y quote (+GENERATORS)",
      run: () => {
        const forecast = buildTimeline();
        return GENERATORS(
          game,
          buildPeakW,
          forecast.map((w) => w.windKph),
          forecast.map((w) => w.solarIrradianceWM2),
          forecast.flatMap((w) =>
            w.windOffshoreKph === undefined ? [] : [w.windOffshoreKph],
          ),
          forecast.map((w) => w.windAirborneKph),
        );
      },
    },
  ];
}

function timeForecasts(game: GameType, reps: number) {
  return uiForecasts(game).map(({ name, run }) => {
    run(); // warmup
    const samples: number[] = [];
    for (let i = 0; i < reps; i++) {
      const started = performance.now();
      run();
      samples.push(performance.now() - started);
    }
    return { name, ms: median(samples) };
  });
}

it("perf bench", () => {
  const benchStarted = performance.now();
  const runs = Math.max(1, Number(process.env.PERF_RUNS) || 3);
  const months = Number(process.env.PERF_MONTHS) || WORKLOAD.months;
  const quiet = process.env.PERF_QUIET === "1";

  // Warm the complete measured workload on both paths, including the battery built at month
  // 36 and the growing history. A 24-month prefix left those shapes/allocations cold and made
  // the draft/plain ratio depend on JIT and GC timing during the first measured pair.
  runOnce(months);
  const measured: RunType[] = [];
  for (let i = 0; i < runs; i++) {
    measured.push(runOnce(months, i % 2 === 1));
  }
  const pick = (key: keyof RunType) =>
    median(measured.map((run) => run[key] as number));
  const immerRatios = measured.map((r) => r.immerMsPerTick / r.plainMsPerTick);
  // The same comparison without the month rollovers, which carry most of the GC noise
  const ordinaryImmerRatios = measured.map(
    (r) => r.medianOrdinaryMs / r.plainMedianOrdinaryMs,
  );
  const rolloverRatios = measured.map(
    (r) => r.worstRolloverMs / r.medianOrdinaryMs,
  );
  // Median rollover over median ordinary tick: the typical hiccup, without the GC-prone maximum
  const typicalRolloverRatios = measured.map(
    (r) => r.medianRolloverMs / r.medianOrdinaryMs,
  );
  // Pair the same month-forecast workload on the plain and draft paths. Dividing rollover
  // by an ordinary tick penalizes improvements to ordinary ticks even when both get faster.
  const rolloverImmerRatios = measured.map(
    (r) => r.medianRolloverMs / r.plainMedianRolloverMs,
  );
  const medianRolloverMs = pick("medianRolloverMs");
  const worstRolloverMs = pick("worstRolloverMs");

  const forecastState = measured[0].forecastState;
  const forecasts = forecastState
    ? timeForecasts(forecastState, Math.max(3, runs)).map((f) => ({
        ...f,
        xMedianRollover: f.ms / medianRolloverMs,
        xWorstRollover: f.ms / worstRolloverMs,
      }))
    : [];

  const result = {
    workload: { ...WORKLOAD, months },
    runs,
    playsPerPathPerRun: 2,
    ticks: measured[0].ticks,
    monthsPlayed: measured[0].monthsPlayed,
    endedEarly: measured[0].endedEarly,
    ms: {
      plainPerTick: pick("plainMsPerTick"),
      immerPerTick: pick("immerMsPerTick"),
      plainPerSimYear: pick("plainMsPerTick") * TICKS_PER_YEAR,
      immerPerSimYear: pick("immerMsPerTick") * TICKS_PER_YEAR,
      medianOrdinaryTick: pick("medianOrdinaryMs"),
      plainMedianOrdinaryTick: pick("plainMedianOrdinaryMs"),
      plainMedianRolloverTick: pick("plainMedianRolloverMs"),
      medianRolloverTick: medianRolloverMs,
      worstRolloverTick: worstRolloverMs,
      worstJanuaryTick: pick("worstJanuaryMs"),
    },
    ratios: {
      immerOverheadRatio: median(immerRatios),
      ordinaryTickImmerRatio: median(ordinaryImmerRatios),
      rolloverRatio: median(rolloverRatios),
      typicalRolloverRatio: median(typicalRolloverRatios),
      rolloverImmerRatio: median(rolloverImmerRatios),
    },
    perRun: {
      immerOverheadRatio: immerRatios,
      ordinaryTickImmerRatio: ordinaryImmerRatios,
      rolloverRatio: rolloverRatios,
      typicalRolloverRatio: typicalRolloverRatios,
      rolloverImmerRatio: rolloverImmerRatios,
    },
    forecastMonth: forecastState ? WORKLOAD.forecastMonth : null,
    forecasts,
    ticksPerMonth: TICKS_PER_MONTH,
    benchMs: performance.now() - benchStarted,
  };

  if (process.env.PERF_RESULT_FILE) {
    fs.writeFileSync(process.env.PERF_RESULT_FILE, JSON.stringify(result));
  }
  if (quiet) {
    return;
  }
  const f = (n: number, digits = 3) =>
    Number.isFinite(n) ? n.toFixed(digits) : "-";
  const row = (label: string, value: string) =>
    write(`  ${label.padEnd(44)} ${value}`);
  write("");
  write(
    `  Scenario ${WORKLOAD.scenarioId}, seed ${WORKLOAD.seed}, ${months} months ` +
      `(${result.ticks} ticks/play), ${runs} warmed counterbalanced runs (2 plays/path) + a ${months}-month warmup`,
  );
  if (result.endedEarly) {
    write(`  WARNING: workload ended early (${result.endedEarly})`);
  }
  write("");
  row("Plain ms/tick", f(result.ms.plainPerTick));
  row("Immer ms/tick", f(result.ms.immerPerTick));
  row("Plain ms per simulated year", f(result.ms.plainPerSimYear, 0));
  row("Immer ms per simulated year", f(result.ms.immerPerSimYear, 0));
  row("Plain median ordinary tick (ms)", f(result.ms.plainMedianOrdinaryTick));
  row(
    "Plain median month rollover (ms)",
    f(result.ms.plainMedianRolloverTick, 2),
  );
  row("Immer median ordinary tick (ms)", f(result.ms.medianOrdinaryTick));
  row("Immer median month rollover (ms)", f(medianRolloverMs, 2));
  row("Immer worst month rollover (ms)", f(worstRolloverMs, 2));
  row("Immer worst January rollover (ms)", f(result.ms.worstJanuaryTick, 2));
  row(
    "Immer overhead ratio (gated)",
    `${f(result.ratios.immerOverheadRatio, 2)}  runs: ${immerRatios.map((r) => f(r, 2)).join(" ")}`,
  );
  row(
    "Immer ordinary-tick ratio",
    `${f(result.ratios.ordinaryTickImmerRatio, 2)}  runs: ${ordinaryImmerRatios.map((r) => f(r, 2)).join(" ")}`,
  );
  row(
    "Worst rollover ratio (worst/median)",
    `${f(result.ratios.rolloverRatio, 1)}  runs: ${rolloverRatios.map((r) => f(r, 1)).join(" ")}`,
  );
  row(
    "Typical rollover ratio (rollover/ordinary)",
    `${f(result.ratios.typicalRolloverRatio, 1)}  runs: ${typicalRolloverRatios.map((r) => f(r, 1)).join(" ")}`,
  );
  row(
    "Rollover Immer overhead ratio (gated)",
    `${f(result.ratios.rolloverImmerRatio, 2)}  runs: ${rolloverImmerRatios.map((r) => f(r, 2)).join(" ")}`,
  );
  if (forecasts.length) {
    write("");
    write(
      `  UI forecasts at month ${WORKLOAD.forecastMonth}                     ms    × median rollover  × worst`,
    );
    forecasts.forEach((forecast) =>
      row(
        forecast.name,
        `${f(forecast.ms, 1).padStart(8)}  ${f(forecast.xMedianRollover, 1).padStart(10)}  ${f(forecast.xWorstRollover, 1).padStart(10)}`,
      ),
    );
  }
  write("");
  row("Bench time in jest (s)", f(result.benchMs / 1000, 1));
});
