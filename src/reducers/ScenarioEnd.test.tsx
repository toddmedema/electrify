import { createNextState as produce } from "@reduxjs/toolkit";
import cloneDeep from "lodash.clonedeep";
import { CUSTOM_SCENARIO_ID, SCENARIOS, TUTORIALS } from "../data/Scenarios";
import { getStore } from "../StoreRegistry";
import { getPlayedScenarioIds } from "../LocalStorage";
import { createGame } from "../testing/Simulator";
import { parseSave, serializeSave } from "../SaveGame";
import { SAVE_SCHEMA_VERSION } from "../SaveSchema";
import {
  loaded,
  hasChronicBlackouts,
  quit,
  resume,
  setSpeed,
  tick as tickAction,
  tickState,
} from "./Game";
import { TICK_MS } from "../Constants";
import { GameType, MonthlyHistoryType, ScenarioType } from "../Types";
import { applyPresentation } from "./Settings";
import * as User from "./User";

/**
 * The end of scenario triggers hand their dialogs off to setTimeout so that the autosave
 * subscriber doesn't write the finished run straight back. Everything those callbacks read has to
 * come out of the Immer draft first, because the draft is revoked the moment the reducer returns.
 *
 * The rest of the suite ticks a plain object rather than a draft, so it can't see this - these run
 * through produce() the way createSlice does.
 */

// Custom rather than authored: for a custom game the scenario itself lives on the slice, so the
// end of game dialog reads its title, message and ownership off the draft too
function customScenario(overrides: Partial<ScenarioType>): ScenarioType {
  return {
    ...SCENARIOS[0],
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

/**
 * Hands a part-played run to the real store and lets its own tick loop carry it to `untilMonth`.
 *
 * produce() above is the cheap way to cover ground, but it isn't a dispatch: everything the tick
 * reducer is forbidden from doing while Redux is inside it - reading the store back, most of all -
 * looks perfectly fine there. The last month of a run is where the end of scenario triggers live,
 * so that's the stretch worth paying for.
 */
function playOutOnTheStore(state: GameType, untilMonth: number) {
  const store = getStore();
  const { autoPauseOnFacilityCompletion } = store.getState().settings;
  // The loop paces itself off the wall clock, which stands still inside a synchronous test - so
  // the clock is what gets driven here, one tick's worth per dispatch
  let wallClockMs = 0;
  const now = jest
    .spyOn(performance, "now")
    .mockImplementation(() => wallClockMs);
  try {
    // These unattended runs advance to scenario milestones without stopping at commissioning.
    store.dispatch(applyPresentation({ autoPauseOnFacilityCompletion: false }));
    store.dispatch(resume(state));
    store.dispatch(loaded()); // Marks the game live, the way the loading screen does
    store.dispatch(setSpeed("FAST"));
    // Bounded so that a tick loop which stops advancing fails the assertion below rather than
    // hanging the suite
    for (
      let i = 0;
      i < 10000 && store.getState().game.date.monthsElapsed < untilMonth;
      i++
    ) {
      wallClockMs += TICK_MS.FAST * 2;
      store.dispatch(tickAction());
    }
  } finally {
    now.mockRestore();
    store.dispatch(applyPresentation({ autoPauseOnFacilityCompletion }));
  }
  expect(store.getState().game.date.monthsElapsed).toBe(untilMonth);
}

describe("ending a scenario from inside the reducer", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  /**
   * The score screen is a component now rather than JSX built in here, so what the reducer owes it
   * is the numbers. previousBest in particular is read before the score write, so that "was 640"
   * reports the run before this one and not the one just finished.
   */
  it("hands the score screen everything it needs", () => {
    getStore().dispatch(quit());
    const scenario = customScenario({ durationMonths: 2, name: "A Test Run" });
    let state = createGame({
      scenarioId: CUSTOM_SCENARIO_ID,
      scenario,
      difficulty: "CEO",
    });
    while (state.date.monthsElapsed < (scenario.durationMonths as number)) {
      state = tick(state);
    }
    jest.runOnlyPendingTimers();

    const victory = getStore().getState().ui.victory;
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
    expect(getStore().getState().game.speed).toBe("PAUSED");
  });

  it("shows the public lifetime rate in cents with its starting-dollar basis", () => {
    getStore().dispatch(quit());
    const scenario = customScenario({
      durationMonths: 2,
      startingMonth: 3,
      ownership: "Public",
      dollarsPerkWh: 0.099,
    });
    let state = createGame({ scenarioId: CUSTOM_SCENARIO_ID, scenario });
    while (state.date.monthsElapsed < 4) state = tick(state);
    jest.runOnlyPendingTimers();
    expect(
      getStore().getState().ui.victory?.debrief?.scenarioMetrics,
    ).toContainEqual({
      concept: "money",
      label: `lifetime rate · ${state.startingYear} dollars`,
      value: "9.9¢/kWh",
    });
  });

  /**
   * The freeze this guards against: the reducer read the player's previous best straight off the
   * store, which Redux refuses to do while a reducer is running. The throw came out of the tick
   * loop's own setTimeout, so nothing rescheduled it and nothing opened the dialog - the game
   * stopped dead on the last month of every run, score screen and all.
   */
  it("keeps the clock alive through the end of a scored run", () => {
    getStore().dispatch(quit());
    const scenario = SCENARIOS.find(
      (s: ScenarioType) => s.id === 100,
    ) as ScenarioType;
    const duration = scenario.durationMonths as number;
    let state = createGame({
      scenarioId: scenario.id,
      difficulty: "Intern",
      initialBuild: { name: "Natural Gas CC", peakW: 500e6, financed: true },
    });
    // Cheap up to the second to last month, then the store drives the one that ends the run
    while (state.date.monthsElapsed < duration - 1) {
      state = tick(state);
    }
    playOutOnTheStore(state, duration);
    jest.runOnlyPendingTimers();

    const victory = getStore().getState().ui.victory;
    expect(victory).not.toBeNull();
    expect(victory?.scenarioName).toBe(scenario.name);
    // An authored scenario is the case that reads the previous best and submits a score
    expect(victory?.ranked).toBe(true);
  });

  it.each(["schema-only", "changed-rules"])(
    "preserves leaderboard eligibility and completion credit after a %s save upgrade",
    (upgrade) => {
      const submitHighscore = jest.spyOn(User, "submitHighscore");
      getStore().dispatch(quit());
      window.localStorage.removeItem("plays");
      const scenario = SCENARIOS.find((s) => s.id === 100)!;
      const duration = scenario.durationMonths!;
      const state = createGame({
        scenarioId: scenario.id,
        difficulty: "Intern",
        initialBuild: { name: "Natural Gas CC", peakW: 500e6, financed: true },
      });
      while (state.date.monthsElapsed < duration - 1) tickState(state);
      const raw = JSON.parse(JSON.stringify(serializeSave(state)));
      raw.schemaVersion = 8;
      if (upgrade === "changed-rules")
        raw.game.runIdentity.compatibilityId = `rules-1-${"0".repeat(64)}`;
      const migrated = parseSave(raw);
      expect(migrated).not.toBeNull();
      expect(migrated!.schemaVersion).toBe(SAVE_SCHEMA_VERSION);
      expect(migrated!.game.rulesChanged).toBe(
        upgrade === "changed-rules" ? true : undefined,
      );
      expect(getPlayedScenarioIds()).not.toContain(scenario.id);
      playOutOnTheStore(migrated!.game, duration);
      jest.runOnlyPendingTimers();
      const victory = getStore().getState().ui.victory;
      expect(victory?.outcome).toBe("completed");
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
    getStore().dispatch(quit());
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
    expect(getStore().getState().game.monthlyHistory[0].cash).toBeLessThan(0);
    getStore().dispatch(quit());
    jest.runOnlyPendingTimers();
    expect(getStore().getState().ui.victory?.runIdentity).toEqual(identity);
    expect(getStore().getState().ui.victory?.challenge).toEqual(invitation);

    const victory = getStore().getState().ui.victory;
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
    getStore().dispatch(quit());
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

    const victory = getStore().getState().ui.victory;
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
    getStore().dispatch(quit());
  });
  afterEach(() => jest.useRealTimers());

  it("pauses at the duration instead of bypassing unfinished objectives", () => {
    window.localStorage.clear();
    let state = createGame({ scenarioId: tutorial.id });
    const initialStep = state.tutorialStep;
    state.speed = "FAST";
    while (state.date.monthsElapsed < tutorial.durationMonths) {
      state = tick(state);
    }
    jest.runOnlyPendingTimers();

    expect(state.speed).toBe("PAUSED");
    expect(state.tutorialStep).toBe(initialStep);
    expect(getStore().getState().ui.dialog.open).toBe(false);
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
    playOutOnTheStore(state, tutorial.durationMonths);
    jest.runOnlyPendingTimers();

    const completed = getStore().getState();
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
    const continuing = getStore().getState();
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
    expect(getStore().getState().ui.dialog).toEqual(
      expect.objectContaining({ open: true, tutorialComplete: true }),
    );
    expect(getPlayedScenarioIds()).toContain(mission.id);
  });
});
