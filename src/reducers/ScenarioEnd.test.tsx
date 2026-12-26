import { runMonths } from "../testing/SimulationTestHelpers";
import { createNextState as produce } from "@reduxjs/toolkit";
import cloneDeep from "lodash.clonedeep";
import { getStartingCustomers } from "../data/LocationProfiles";
import { CUSTOM_SCENARIO_ID, SCENARIOS, TUTORIALS } from "../data/Scenarios";
import { store } from "../Store";
import * as SaveSession from "../SaveSession";
import { presentMonthEnd, runEffects } from "../RunEndEffects";
import { playOutOnTheStore } from "../testing/LiveClockFixture";
import { getPlayedScenarioIds } from "../LocalStorage";
import { createGame } from "../testing/Simulator";
import { parseSave, serializeSave } from "../SaveGame";
import { SAVE_SCHEMA_VERSION } from "../SaveSchema";
import { parseSavedRunResult } from "../SaveModel";
import { createLiveGameReducer } from "../LiveGameReducer";
import {
  hasChronicBlackouts,
  initGame,
  quit,
  resume,
  start,
  tickState,
} from "./Game";
import { TICKS_PER_MONTH } from "../Constants";
import {
  GameType,
  MonthlyHistoryType,
  ScenarioType,
  VictoryType,
} from "../Types";
import * as User from "./User";

// Custom rather than authored: for a custom game the scenario itself lives on the slice, so the
// end of game dialog reads its title, message and ownership off the draft too
function customScenario(overrides: Partial<ScenarioType>): ScenarioType {
  return {
    ...SCENARIOS[0],
    // Mission 1 now opens in July; reset so the runs below behave like the January-scoped ones
    // they were written for, unless a test opts into a specific month.
    startingMonth: 1,
    id: CUSTOM_SCENARIO_ID,
    tutorialSteps: undefined,
    ...overrides,
  };
}

function tick(state: GameType): GameType {
  return produce(state, (draft: GameType) => {
    tickState(draft);
  });
}

describe("ending a scenario from inside the reducer", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it("records the active season during live solo initialization, not resume", () => {
    const scenario = SCENARIOS.find((item) => item.id === 108)!;
    const fixture = createGame({
      scenarioId: scenario.id,
      difficulty: "Intern",
    });
    const live = createLiveGameReducer();
    const fresh = live(
      live(undefined, start(scenario.id)),
      initGame({
        facilities: scenario.facilities,
        cash: scenario.cash,
        customers:
          scenario.startingCustomers || getStartingCustomers(fixture.location),
        location: fixture.location,
      }),
    );
    expect(fresh.scoreVersionAtStart).toBe(4);
    const resumed = live(fresh, resume({ ...fresh, scoreVersionAtStart: 2 }));
    expect(resumed.scoreVersionAtStart).toBe(2);
    expect(live(resumed, start(101)).scoreVersionAtStart).toBeUndefined();
  });

  it.each([
    [108, 2, 2, false],
    [108, 3, 3, false],
    [108, undefined, 3, false],
    [108, 4, 4, true],
    [108, 5, undefined, false],
    [101, 3, 3, true],
    [101, 2, 2, false],
    [101, 4, undefined, false],
    [115, undefined, 2, false],
    [115, 3, 3, true],
    [111, 3, 3, true],
    [116, undefined, 2, false],
    [116, 2, 2, false],
    [116, 3, 3, true],
  ] as const)(
    "finishes saved scenario %i from start season %i without misclassifying its score",
    (scenarioId, started, scoreVersion, publishes) => {
      store.dispatch(quit());
      const game = createGame({ scenarioId, difficulty: "Intern" });
      const raw = JSON.parse(
        JSON.stringify(
          serializeSave({ ...game, scoreVersionAtStart: started }),
        ),
      );
      // The ordinary carry-forward path strips the shared rules hash, not the
      // separate start-time score version.
      raw.game.runIdentity.compatibilityId = `rules-1-${"0".repeat(64)}`;
      const restored = parseSave(raw);
      expect(restored).not.toBeNull();
      expect(restored!.game.runIdentity).toBeUndefined();
      expect(restored!.game.scoreVersionAtStart).toBe(started);
      const submit = jest
        .spyOn(runEffects, "submitHighscore")
        .mockImplementation(() => {});
      const credit = jest
        .spyOn(runEffects, "recordScenarioPlayed")
        .mockImplementation(() => {});
      jest.spyOn(SaveSession, "saveRunOutcome").mockImplementation(() => {});
      presentMonthEnd(store, restored!.game, {
        outcome: "completed",
        month: 12,
        atTerm: true,
      });
      const victory = store.getState().ui.victory;
      expect(victory).toMatchObject({ scenarioId, outcome: "completed" });
      expect(victory?.scoreVersion).toBe(scoreVersion);
      expect(parseSavedRunResult(victory)).not.toBeNull();
      expect(credit).toHaveBeenCalledWith(scenarioId);
      expect(submit.mock.calls).toEqual(
        publishes
          ? [
              [
                expect.objectContaining({ scenarioId, scoreVersion }),
                expect.any(Function),
              ],
            ]
          : [],
      );
    },
  );

  /**
   * The score screen is a component now rather than JSX built in here, so what the reducer owes it
   * is the numbers. previousBest in particular is read before the score write, so that "was 640"
   * reports the run before this one and not the one just finished.
   */
  it("hands the score screen everything it needs", () => {
    store.dispatch(quit());
    const scenario = customScenario({ durationMonths: 2, name: "A Test Run" });
    const state = createGame({
      scenarioId: CUSTOM_SCENARIO_ID,
      scenario,
      difficulty: "CEO",
    });
    const log = jest.spyOn(runEffects, "logEvent");
    playOutOnTheStore(state, scenario.durationMonths);
    expect(
      log.mock.calls.filter(([name]) => name === "scenario_first_month"),
    ).toEqual([
      ["scenario_first_month", { id: CUSTOM_SCENARIO_ID, difficulty: "CEO" }],
    ]);
    jest.runOnlyPendingTimers();

    const victory = store.getState().ui.victory;
    expect(victory).not.toBeNull();
    expect(victory?.scenarioName).toBe("A Test Run");
    expect(state.meaningfulDecisions).toEqual([]);
    expect(victory?.outcome).toBe("completed");
    expect(victory?.debrief?.scenarioMetrics).not.toContainEqual(
      expect.objectContaining({ label: "tenure" }),
    );
    expect(Object.keys(victory?.breakdown || {}).length).toBeGreaterThan(0);
    expect(victory?.debrief).toEqual(
      expect.objectContaining({
        startingFleet: expect.any(Array),
        finalFleet: expect.any(Array),
        reliability: expect.any(Number),
        highlights: expect.any(Array),
      }),
    );
    // Every custom game shares one id, so its score belongs to nothing comparable
    expect(victory?.ranked).toBe(false);
    // Opening the score screen stops the clock, the way any other dialog does
    expect(store.getState().game.speed).toBe("PAUSED");
  });

  it("shows the public lifetime rate in cents with its starting-dollar basis", () => {
    store.dispatch(quit());
    const scenario = customScenario({
      durationMonths: 2,
      startingMonth: 3,
      ownership: "Public",
      dollarsPerkWh: 0.099,
    });
    const state = createGame({ scenarioId: CUSTOM_SCENARIO_ID, scenario });
    playOutOnTheStore(state, 4);
    jest.runOnlyPendingTimers();
    expect(
      store.getState().ui.victory?.debrief?.scenarioMetrics,
    ).toContainEqual({
      concept: "money",
      label: `lifetime rate · ${state.startingYear} dollars`,
      value: "9.9¢/kWh",
      dollars: expect.any(Number),
      rateYear: state.startingYear,
    });
  });

  /**
   * The freeze this guards against: the reducer read the player's previous best straight off the
   * store, which Redux refuses to do while a reducer is running. The throw came out of the tick
   * loop's own setTimeout, so nothing rescheduled it and nothing opened the dialog - the game
   * stopped dead on the last month of every run, score screen and all.
   */
  it("keeps the clock alive through the end of a scored run", () => {
    store.dispatch(quit());
    const scenario = SCENARIOS.find(
      (s: ScenarioType) => s.id === 100,
    ) as ScenarioType;
    const duration = scenario.durationMonths as number;
    const state = createGame({
      scenarioId: scenario.id,
      difficulty: "Intern",
      initialBuild: { name: "Natural Gas CC", peakW: 500e6, financed: true },
    });
    // Cheap up to the second to last month, then the store drives the one that ends the run
    runMonths(state, duration - 1);
    playOutOnTheStore(state, duration);
    jest.runOnlyPendingTimers();

    const victory = store.getState().ui.victory;
    expect(victory).not.toBeNull();
    expect(victory?.scenarioName).toBe(scenario.name);
    // An authored scenario is the case that reads the previous best and submits a score
    expect(victory?.ranked).toBe(true);
  });

  it.each(["current", "changed-rules"])(
    "credits the closing tick exactly once after resuming a %s save",
    (upgrade) => {
      const submitHighscore = jest.spyOn(User, "submitHighscore");
      store.dispatch(quit());
      window.localStorage.removeItem("plays");
      const scenario = SCENARIOS.find((s) => s.id === 100)!;
      const duration = scenario.durationMonths!;
      const state = createGame({
        scenarioId: scenario.id,
        difficulty: "Intern",
        initialBuild: { name: "Natural Gas CC", peakW: 500e6, financed: true },
      });
      // This fixture represents a fresh ranked start, not an unstamped historical save.
      state.scoreVersionAtStart = 3;
      runMonths(state, duration - 1);
      const raw = JSON.parse(JSON.stringify(serializeSave(state)));
      if (upgrade === "changed-rules")
        raw.game.runIdentity.compatibilityId = `rules-1-${"0".repeat(64)}`;
      const restored = parseSave(raw);
      expect(restored).not.toBeNull();
      expect(restored!.schemaVersion).toBe(SAVE_SCHEMA_VERSION);
      expect(restored!.game.rulesChanged).toBe(
        upgrade === "changed-rules" ? true : undefined,
      );
      expect(getPlayedScenarioIds()).not.toContain(scenario.id);
      const save = jest.spyOn(SaveSession, "saveRunOutcome");
      const log = jest.spyOn(runEffects, "logEvent");
      const credit = jest.spyOn(runEffects, "recordScenarioPlayed");
      const detached = cloneDeep(restored!.game);
      for (let i = 0; i < TICKS_PER_MONTH; i++) tickState(detached);
      jest.runOnlyPendingTimers();
      expect(
        log.mock.calls.filter(([name]) => name === "scenario_end"),
      ).toHaveLength(0);
      expect(credit).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
      expect(submitHighscore).not.toHaveBeenCalled();
      expect(store.getState().ui.victory).toBeNull();
      const shown = new Set<VictoryType>();
      const unsubscribe = store.subscribe(() => {
        const displayed = store.getState().ui.victory;
        if (displayed) shown.add(displayed);
      });
      try {
        playOutOnTheStore(restored!.game, duration);
        jest.runOnlyPendingTimers();
      } finally {
        unsubscribe();
      }
      const victory = store.getState().ui.victory;
      expect(victory?.outcome).toBe("completed");
      expect(
        log.mock.calls.filter(([name]) => name === "scenario_end"),
      ).toHaveLength(1);
      expect(credit).toHaveBeenCalledTimes(1);
      expect([...shown]).toEqual([victory]);
      expect({
        ranked: victory?.ranked,
        submissions: submitHighscore.mock.calls.map(([submission]) => ({
          scenarioId: submission.scenarioId,
          difficulty: submission.difficulty,
          score: submission.score,
          outcome: submission.outcome,
        })),
        completed: getPlayedScenarioIds().includes(scenario.id),
      }).toEqual({
        ranked: true,
        submissions: [
          {
            scenarioId: scenario.id,
            difficulty: "Intern",
            score: victory!.score,
            outcome: "completed",
          },
        ],
        completed: true,
      });
      expect(save).toHaveBeenCalledTimes(1);
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({ scenarioId: scenario.id }),
        expect.objectContaining({
          outcome: "completed",
          score: victory?.score,
        }),
      );
      const resumed = parseSave(serializeSave(store.getState().game))!;
      store.dispatch(quit());
      playOutOnTheStore(resumed.game, duration + 1);
      expect(
        log.mock.calls.filter(([name]) => name === "scenario_end"),
      ).toHaveLength(1);
      expect(credit).toHaveBeenCalledTimes(1);
      expect(submitHighscore).toHaveBeenCalledTimes(1);
      expect(store.getState().ui.victory).toBeNull();
      expect(save).toHaveBeenCalledTimes(1);
    },
  );

  it("goes bankrupt without reading the revoked draft", () => {
    // No cash and free electricity: operating the fleet puts it under within a month
    const scenario = customScenario({ cash: 0, durationMonths: 12 * 20 });
    let state = createGame({
      scenarioId: CUSTOM_SCENARIO_ID,
      scenario,
      dollarsPerkWh: 0,
    });
    while (state.date.monthsElapsed < 2) {
      state = tick(state);
    }
    expect(state.monthlyHistory[0].cash).toBeLessThan(0);
    expect(() => jest.runOnlyPendingTimers()).not.toThrow();
  });

  it("shows a useful unranked breakdown after bankruptcy", () => {
    const submitHighscore = jest.spyOn(User, "submitHighscore");
    store.dispatch(quit());
    const scenario = SCENARIOS.find(
      (s: ScenarioType) => s.id === 100,
    ) as ScenarioType;
    const state = createGame({ scenarioId: scenario.id });
    state.challenge = {
      scenarioId: state.scenarioId,
      difficulty: state.difficulty,
      target: -25,
    };
    const identity = JSON.parse(JSON.stringify(state.runIdentity));
    const invitation = JSON.parse(JSON.stringify(state.challenge));
    // Start the month already overdrawn so this test reaches the bankruptcy path without relying
    // on the removed marketing expense as an artificial cash drain.
    // Deep enough that a profitable month cannot climb back out of it.
    state.timeline.forEach((tick) => {
      tick.cash = -1e10;
    });

    playOutOnTheStore(state, 1);
    expect(store.getState().game.monthlyHistory[0].cash).toBeLessThan(0);
    jest.runOnlyPendingTimers();
    expect(store.getState().ui.victory?.runIdentity).toEqual(identity);
    expect(store.getState().ui.victory?.challenge).toEqual(invitation);

    const victory = store.getState().ui.victory;
    expect(victory).toEqual(
      expect.objectContaining({
        scenarioId: scenario.id,
        outcome: "bankrupt",
        ranked: false,
      }),
    );
    expect(victory?.breakdown).toEqual(
      expect.objectContaining({
        service: expect.any(Number),
        financial: expect.any(Number),
        environmental: expect.any(Number),
      }),
    );
    expect(victory?.debrief?.finalCustomers).toEqual(expect.any(Number));
    expect(victory?.debrief?.scenarioMetrics).toContainEqual({
      concept: "time",
      label: "tenure",
      value: "1 month",
    });
    expect(victory?.endMessage).not.toContain("You survived");
    expect(submitHighscore).not.toHaveBeenCalled();
  });

  it("shows a useful unranked breakdown after the player is fired", () => {
    const submitHighscore = jest.spyOn(User, "submitHighscore");
    store.dispatch(quit());
    const scenario = SCENARIOS.find(
      (s: ScenarioType) => s.id === 100,
    ) as ScenarioType;
    const state = createGame({ scenarioId: scenario.id });
    while (state.date.monthsElapsed < 3) {
      tickState(state);
    }
    const blackoutMonth: MonthlyHistoryType = {
      expensesPolicy: 0,
      expensesImports: 0,
      revenueExports: 0,
      revenueGrants: 0,
      year: scenario.startingYear,
      month: 0,
      supplyWh: 1,
      demandWh: 100,
      deliveredWhByFuel: {},
      peakDemandW: 100,
      cash: scenario.cash,
      customers: 100,
      netWorth: scenario.cash,
      revenue: 1,
      expensesFuel: 0,
      expensesOM: 0,
      expensesCarbonFee: 0,
      expensesInterest: 0,
      kgco2e: 0,
      interestRate: 0.05,
      inflationRate: 0.02,
    };
    state.monthlyHistory = [
      { ...blackoutMonth, month: 3 },
      { ...blackoutMonth, month: 2 },
      { ...blackoutMonth, month: 1 },
    ];
    expect(
      hasChronicBlackouts(
        [
          { ...blackoutMonth, month: 4, supplyWh: 100 },
          ...state.monthlyHistory,
        ],
        state.difficulty,
      ),
    ).toBe(false);
    state.facilities.forEach((facility) => {
      facility.paused = true;
      facility.currentW = 0;
    });

    playOutOnTheStore(state, 4);
    jest.runOnlyPendingTimers();

    const victory = store.getState().ui.victory;
    expect(victory).toEqual(
      expect.objectContaining({
        scenarioId: scenario.id,
        outcome: "fired",
        ranked: false,
      }),
    );
    expect(victory?.breakdown).toEqual(
      expect.objectContaining({
        service: expect.any(Number),
        financial: expect.any(Number),
        environmental: expect.any(Number),
      }),
    );
    expect(victory?.debrief?.finalCustomers).toEqual(expect.any(Number));
    expect(submitHighscore).not.toHaveBeenCalled();
  });
});

describe("finishing a tutorial", () => {
  const tutorial = TUTORIALS[0];

  beforeEach(() => {
    jest.useFakeTimers();
    // The store is a module singleton, so each case starts from a game that isn't running
    store.dispatch(quit());
  });
  afterEach(() => jest.useRealTimers());

  it("pauses at the duration instead of bypassing unfinished objectives", () => {
    window.localStorage.clear();
    let state = createGame({ scenarioId: tutorial.id });
    const initialStep = state.tutorialStep;
    state.speed = "FAST";
    // Mission 1 opens in July, so its one-month run ends on the absolute month, not the duration.
    const endMonth =
      (tutorial.startingMonth ?? 1) - 1 + (tutorial.durationMonths ?? 1);
    while (state.date.monthsElapsed < endMonth) {
      state = tick(state);
    }
    jest.runOnlyPendingTimers();

    expect(state.speed).toBe("PAUSED");
    expect(state.tutorialStep).toBe(initialStep);
    expect(store.getState().ui.dialog.open).toBe(false);
    expect(getPlayedScenarioIds()).not.toContain(tutorial.id);
  });

  it("lets an active capstone own completion at the scenario boundary", () => {
    window.localStorage.clear();
    const capstoneIndex = tutorial.tutorialSteps!.findIndex(
      (step) => step.capstone,
    );
    const state = createGame({ scenarioId: tutorial.id });
    state.tutorialStep = capstoneIndex;

    // Mission 1's one-day capstone and one-month scenario boundary are the same game instant.
    // The capstone success must pause and explain the result instead of racing a second, stale
    // scenario-complete dialog onto the screen.
    const endMonth =
      (tutorial.startingMonth ?? 1) - 1 + (tutorial.durationMonths ?? 1);
    playOutOnTheStore(state, endMonth);
    jest.runOnlyPendingTimers();

    const completed = store.getState();
    expect(
      (window.electrifyAnalyticsQueue ?? []).filter(
        ({ name }) => name === "scenario_end",
      ),
    ).toEqual([
      {
        name: "scenario_end",
        params: expect.objectContaining({
          id: tutorial.id,
          difficulty: state.difficulty,
          type: "win",
        }),
      },
    ]);
    expect(completed.ui.dialog).toEqual(
      expect.objectContaining({
        open: true,
        notCancellable: true,
        actionLabel: "Next tutorial",
        secondaryLabel: "Main menu",
      }),
    );
    expect(completed.ui.snackbar.open).toBe(false);
    expect(completed.game.speed).toBe("PAUSED");
    expect(getPlayedScenarioIds()).toContain(tutorial.id);

    // Keep playing is optional practice, not a second attempt.
    presentMonthEnd(store, completed.game, {
      month: 2,
      atTerm: false,
      outcome: "bankrupt",
      cause: "cash",
      title: "Bankrupt!",
    });
    expect(
      window.electrifyAnalyticsQueue?.filter(
        ({ name }) => name === "scenario_end",
      ),
    ).toHaveLength(1);
  });

  it("lets storage construction outlast two years and completes after a fully supplied day", () => {
    window.localStorage.clear();
    const mission = TUTORIALS.find((scenario) => scenario.id === 2)!;
    const capstoneIndex = mission.tutorialSteps!.findIndex(
      (step) => step.capstone,
    );
    const objective = mission.tutorialSteps![capstoneIndex].capstone!;
    let state = createGame({
      scenarioId: mission.id,
      scenario: { ...mission, facilities: objective.checkpoint!.facilities! },
      difficulty: "Employee",
      initialBuild: { name: "Pumped Hydro", peakWh: 1e9, financed: true },
    });
    state.tutorialStep = capstoneIndex;
    expect(
      state.facilities.find((facility) => facility.name === "Pumped Hydro")!
        .yearsToBuildLeft,
    ).toBeGreaterThan(2);
    while (state.date.monthsElapsed < 23) state = tick(state);

    playOutOnTheStore(state, 24);
    jest.runOnlyPendingTimers();
    const continuing = store.getState();
    expect(continuing.game.tutorialStep).toBe(capstoneIndex);
    expect(continuing.ui.dialog.open).toBe(false);
    expect(getPlayedScenarioIds()).not.toContain(mission.id);

    const forecast = cloneDeep(continuing.game);
    for (
      let i = 0;
      i < 1200 && !objective.success({ ...continuing, game: forecast });
      i++
    ) {
      tickState(forecast);
    }
    expect(objective.success({ ...continuing, game: forecast })).toBe(true);
    playOutOnTheStore(continuing.game, forecast.date.monthsElapsed);
    jest.runOnlyPendingTimers();
    expect(store.getState().ui.dialog).toEqual(
      expect.objectContaining({ open: true, tutorialComplete: true }),
    );
    expect(getPlayedScenarioIds()).toContain(mission.id);
  });
});
