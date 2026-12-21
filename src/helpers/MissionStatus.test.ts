import * as Forecast from "../engine/Forecast";
import { createNextState as produce } from "@reduxjs/toolkit";
import { createGame } from "../testing/Simulator";
import {
  SCENARIOS,
  TUTORIALS,
  CUSTOM_SCENARIO_ID,
  DEFAULT_CUSTOM_SCENARIO,
} from "../data/Scenarios";
import { GameType, MonthlyHistoryType } from "../Types";
import {
  EMPTY_HISTORY,
  getDateFromMinute,
  MINUTES_PER_MONTH,
} from "./DateTime";
import {
  cashRunwayMonths,
  getMissionStatus,
  projectedShortfall,
  selectMissionRisk,
} from "./MissionStatus";
import * as GameModule from "../reducers/Game";
import { selectProjection } from "./Projection";
import { selectUpcomingStoryEvents } from "../components/views/StoryEventSelectors";
import { store } from "../Store";

const wildfire = SCENARIOS.find((s) => s.id === 111)!;

it("shows the acquisition target and live count", () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const objective = getMissionStatus(game).requirements.find(
    (item) => item.id === "acquire-neighbor",
  )!;
  expect(objective.compact).toBe("Acquire utilities (0/3)");
  expect(objective.target).toBe("Acquire 3 utilities · Dec 2014");
  expect(objective.status).toBe("pending");
});

const createNextState = (
  game: GameType,
  recipe: (game: GameType) => void,
): GameType => produce(game, (draft) => recipe(draft as GameType));

function fixture(month = 0): GameType {
  const game = createGame({ scenarioId: 111, dollarsPerkWh: 0.17 });
  return createNextState(game, (draft) => {
    draft.date = getDateFromMinute(
      month * MINUTES_PER_MONTH,
      draft.startingYear,
    );
    draft.monthlyHistory = [];
    delete draft.objectiveProgress;
    draft.timeline = [
      Object.assign({}, draft.timeline[0], {
        minute: draft.date.minute,
        supplyW: 100,
        demandW: 100,
        reserveW: 0,
        cash: 100,
      }),
    ];
  });
}
const monthRow = (
  year: number,
  month: number,
  supplyWh = 100,
  demandWh = 100,
): MonthlyHistoryType => ({
  ...EMPTY_HISTORY,
  year,
  month,
  supplyWh,
  demandWh,
  customers: 16000,
});
const requirement = (game: GameType, id: string) =>
  getMissionStatus(game).requirements.find((row) => row.id === id)!;

test("a successor's remaining time and objective dates use its own 20-year term", () => {
  const game = createNextState(createGame({ scenarioId: 117 }), (g) => {
    g.scenarioId = 118;
    g.campaign!.generationIndex = 1;
    g.campaign!.termStartMonth = 240;
    g.date = getDateFromMinute(241 * MINUTES_PER_MONTH, g.startingYear);
    delete g.objectiveProgress;
    g.monthlyHistory = [];
    g.timeline = g.timeline.map((tick) => ({
      ...tick,
      minute: tick.minute + 241 * MINUTES_PER_MONTH,
    }));
  });
  const status = getMissionStatus(game);
  expect(status.monthsRemaining).toBe(239);
  expect(status.finalNote).toBeUndefined();
  const growth = status.requirements.find(
    (row) => row.label === "Grow the customer base",
  )!;
  expect(growth.target).not.toContain("1921");
  expect(growth.timing).toBe("Checked at term end.");
  expect(status.requirements.map(({ id }) => id)).toEqual([
    "grow-the-customer-base",
    "cash",
    "survival",
  ]);
});

test("zero demand cannot invent blackout failure", () => {
  const game = createNextState(fixture(38), (g) => {
    g.monthlyHistory = [
      monthRow(2025, 2, 0, 0),
      monthRow(2025, 1, 0, 0),
      monthRow(2024, 12, 0, 0),
    ];
  });
  expect(requirement(game, "survival").status).toBe("in-progress");
});

test("survival is chronological completed evidence and ignores current partial history", () => {
  const game = createNextState(fixture(29), (g) => {
    g.monthlyHistory = [
      monthRow(2024, 3, 80),
      monthRow(2024, 6),
      monthRow(2024, 5, 80),
      monthRow(2024, 4, 80),
    ];
  });
  expect(requirement(game, "survival").status).toBe("failed");
  expect(requirement(game, "survival").compact).toBe(
    "Don't leave more than 5% of demand unserved in each of 3 consecutive months.",
  );
  expect(requirement(game, "cash").timing).toMatch(
    /Keep cash at or above .0 at month end; negative cash now is a warning/,
  );
  expect(requirement(game, "survival").current).toBe(
    "Last 3 months: 80% · 80% · 80% demand served",
  );
  expect(requirement(fixture(), "survival").status).toBe("unknown");
  expect(
    requirement(
      createNextState(game, (g) => {
        g.monthlyHistory.splice(2, 1);
      }),
      "survival",
    ).status,
  ).toBe("unknown");
});

test.each([
  [2_678_123_456, "$2.68B"],
  [2_600_000_000, "$2.60B"],
  [268_123_456, "$268M"],
  [-2_678_123, "-$2.68M"],
])("solvency cash %s uses the header's rounded amount %s", (cash, amount) => {
  const game = createNextState(fixture(), (g) => {
    g.timeline[0].cash = cash;
  });
  expect(requirement(game, "cash")).toMatchObject({
    current: `${amount} now`,
    compact: `Cash ≥ $0 (${amount})`,
  });
});

test("CEO survival text and verdict use the 99.5% firing threshold", () => {
  const game = createNextState(fixture(29), (g) => {
    g.difficulty = "CEO";
    g.monthlyHistory = [
      monthRow(2024, 5, 92),
      monthRow(2024, 4, 92),
      monthRow(2024, 3, 92),
    ];
  });
  expect(requirement(game, "survival")).toMatchObject({
    status: "failed",
    target:
      "Don't leave more than 0.5% of demand unserved in each of 3 consecutive months.",
    compact:
      "Don't leave more than 0.5% of demand unserved in each of 3 consecutive months.",
  });
  expect(
    requirement(
      createNextState(game, (g) => {
        g.difficulty = "Intern";
      }),
      "survival",
    ).status,
  ).toBe("in-progress");
});

test("retention shows completed-month customers against the final target while recoverable", () => {
  const scenario = SCENARIOS.find(
    (s) => s.minimumCustomerRetention !== undefined && s.ownership === "Public",
  )!;
  const game = createGame({ scenarioId: scenario.id });
  const threshold =
    scenario.startingCustomers! * scenario.minimumCustomerRetention!;
  // Below target now, but organic growth over the whole term can still recover it
  const recoverable = Math.ceil(threshold * 0.95);
  const low = createNextState(game, (g) => {
    delete g.objectiveProgress;
    g.date = getDateFromMinute(MINUTES_PER_MONTH, g.startingYear);
    g.monthlyHistory = [
      { ...monthRow(g.startingYear, 1), customers: recoverable },
    ];
    g.timeline[0].customers = 1;
  });
  expect(requirement(low, "retention").status).toBe("in-progress");
  expect(getMissionStatus(low).headline?.id).toBe("retention");
  expect(getMissionStatus(low).headline?.compact).toMatch(
    /^Keep ≥.*% of customer baseline/,
  );
  expect(requirement(low, "retention").target).toContain(
    "Keep ≥90% of customer baseline",
  );
  expect(requirement(low, "retention").definition).toContain(
    "recorded customer baseline",
  );
});

test("retention reads as failed once best-case growth cannot recover it", () => {
  const scenario = SCENARIOS.find(
    (s) => s.minimumCustomerRetention !== undefined && s.ownership === "Public",
  )!;
  const game = createGame({ scenarioId: scenario.id });
  const lost = createNextState(game, (g) => {
    delete g.objectiveProgress;
    g.date = getDateFromMinute(MINUTES_PER_MONTH, g.startingYear);
    g.monthlyHistory = [{ ...monthRow(g.startingYear, 1), customers: 1 }];
    g.timeline[0].customers = scenario.startingCustomers!;
  });
  expect(requirement(lost, "retention").status).toBe("failed");
  expect(requirement(lost, "retention").reason).toContain(
    "Even the fastest possible growth",
  );
});

test("internal decision benchmarks never appear in player requirements", () => {
  const ordinary = createNextState(fixture(), (game) => {
    game.difficulty = "CEO";
  });
  const tutorial = createGame({ scenarioId: TUTORIALS[0].id });
  const custom = createGame({
    scenarioId: CUSTOM_SCENARIO_ID,
    scenario: { ...wildfire, id: CUSTOM_SCENARIO_ID, name: "My grid" },
  });
  for (const game of [ordinary, tutorial, custom]) {
    expect(
      getMissionStatus(game).requirements.some((r) => r.id === "decisions"),
    ).toBe(false);
    expect(getMissionStatus(game).requirements.map((r) => r.id)).toEqual(
      expect.arrayContaining(["cash", "survival"]),
    );
  }
  expect(getMissionStatus(custom).label).toBe("My grid");
  expect(getMissionStatus(custom).scoreNote).toContain("separate");
});

test("risk precedence distinguishes actual shortage, cash, required failure and public event", () => {
  const event = {
    key: "b",
    startsMinute: 60,
    label: "Event",
    message: "Public",
    actionTarget: { card: "EVENTS" as const },
  };
  const future = createNextState(fixture(), (g) => {
    g.timeline.push(
      Object.assign({}, g.timeline[0], { minute: 15, supplyW: 99 }),
    );
  });
  // A shortfall later in the sample belongs to the grid readout, not the mission row.
  expect(selectMissionRisk(future, [event])?.id).toBe("event:b");
  const cash = createNextState(future, (g) => {
    g.timeline[0].cash = -1;
  });
  expect(selectMissionRisk(cash, [event])?.id).toBe("cash");
  expect(selectMissionRisk(cash, [event], getMissionStatus(cash))?.id).toBe(
    "cash",
  );
  const shortage = createNextState(cash, (g) => {
    g.timeline[0].supplyW = 99;
  });
  expect(selectMissionRisk(shortage, [event])?.id).toBe("shortage");
  expect(
    selectMissionRisk(shortage, [event], getMissionStatus(shortage))?.id,
  ).toBe("shortage");
  const failed = createNextState(createGame({ scenarioId: 100 }), (g) => {
    delete g.objectiveProgress;
    g.date = getDateFromMinute(143 * MINUTES_PER_MONTH, g.startingYear);
    g.monthlyHistory = [
      { ...monthRow(g.date.year, g.date.monthNumber - 1), customers: 0 },
    ];
    g.timeline.push(
      Object.assign({}, g.timeline[0], {
        minute: g.date.minute + 15,
        supplyW: 0,
      }),
    );
  });
  expect(selectMissionRisk(failed)?.id).toBe("objective:retention");
  expect(
    selectMissionRisk(fixture(), [event, { ...event, key: "a" }])?.id,
  ).toBe("event:a");
  expect(
    selectMissionRisk(fixture(), [
      {
        ...event,
        actionTarget: { card: "FACILITIES", view: "BUILD_GENERATORS" },
      },
    ])?.target,
  ).toEqual({ card: "EVENTS", eventKey: "b" });
  expect(selectMissionRisk(fixture())).toBeUndefined(); // zero reserve is not shortage
});

test("reuses the current mission status without reading completed history again", () => {
  const game = createNextState(createGame({ scenarioId: 100 }), (g) => {
    delete g.objectiveProgress;
    g.date = getDateFromMinute(143 * MINUTES_PER_MONTH, g.startingYear);
    g.monthlyHistory = [
      { ...monthRow(g.date.year, g.date.monthNumber - 1), customers: 0 },
    ];
  });
  const mission = getMissionStatus(game);
  const expected = selectMissionRisk(game);
  expect(expected?.id).toBe("objective:retention");
  const alreadySummarized = {
    ...game,
    get monthlyHistory(): MonthlyHistoryType[] {
      throw new Error(
        "Completed history was already summarized for this render",
      );
    },
  };
  expect(selectMissionRisk(alreadySummarized, [], mission)).toEqual(expected);
});

// The runway reads the forward projection, not the average of recent months. Scenario 111's
// LADWP-scale utility surpluses at $0.17/kWh and runs a deficit at zero, with the difference
// between the two measured by the projection the same way a player's slider would move it.
const runwayGame = (
  rate: number,
  cash: number,
  history: MonthlyHistoryType[] = [],
) =>
  createNextState(createGame({ scenarioId: 111, seed: 7 }), (g) => {
    g.dollarsPerkWh = rate;
    g.rateFollowsInflation = false;
    g.monthlyHistory = history;
    // A flat current tick: a zero reserve is not a shortage, so no other risk outranks the
    // runway in the assertions below
    g.timeline[0] = Object.assign({}, g.timeline[0], {
      cash,
      supplyW: 100,
      demandW: 100,
      reserveW: 0,
    });
  });

test("a one-time cash hit does not warn while the operating cash flow stays positive", () => {
  // A $30M down payment this month dropped the balance from $50M to $20M -- a steep burn on the
  // old average-of-months test -- but the operating flow at the test rate surpluses, so
  // the projection never approaches zero.
  const hit = runwayGame(0.17, 20_000_000, [
    { ...monthRow(2024, 1), cash: 50_000_000 },
    { ...monthRow(2024, 2), cash: 20_000_000 },
  ]);
  expect(cashRunwayMonths(hit)).toBeUndefined();
  expect(selectMissionRisk(hit)?.id).not.toBe("cash-runway");
});

test("a rate below break-even warns immediately and clears when restored", () => {
  const burning = runwayGame(0, 1_000_000);
  const runway = cashRunwayMonths(burning);
  expect(runway).not.toBeUndefined();
  // Inside the warning horizon, and ahead of the term end, so the risk surfaces
  expect(runway!).toBeGreaterThanOrEqual(1);
  expect(runway!).toBeLessThanOrEqual(12);
  expect(selectMissionRisk(burning)).toMatchObject({
    id: "cash-runway",
    target: { card: "INSIGHTS", layer: "CASH" },
  });
  expect(selectMissionRisk(burning)?.label).toMatch(/Projected cash runs out/);
  // The projection reflects the rate in the call that sets it; restoring it restores the runway
  const restored = createNextState(burning, (g) => {
    g.dollarsPerkWh = 0.17;
  });
  expect(cashRunwayMonths(restored)).toBeUndefined();
  expect(selectMissionRisk(restored)?.id).not.toBe("cash-runway");
});

test("a same-day shortfall is left to the grid readout, not the mission row", () => {
  const burning = runwayGame(0, 1_000_000);
  const shortageAhead = createNextState(burning, (g) => {
    g.timeline[1].supplyW = 0;
    g.timeline[1].demandW = 100;
  });
  expect(projectedShortfall(shortageAhead.timeline, 0)).toBeDefined();
  expect(cashRunwayMonths(shortageAhead)).toBeGreaterThanOrEqual(1);
  expect(selectMissionRisk(shortageAhead)?.id).toBe("cash-runway");
  const cashNegativeNow = createNextState(shortageAhead, (g) => {
    g.timeline[0].cash = -1;
  });
  expect(selectMissionRisk(cashNegativeNow)?.id).toBe("cash");
});

test("cash that stays solvent through the scenario end stays quiet", () => {
  const deepPocket = runwayGame(0, 50_000_000_000);
  const runway = cashRunwayMonths(deepPocket);
  expect(runway).toBeUndefined();
  expect(selectMissionRisk(deepPocket)?.id).not.toBe("cash-runway");
});

test("negative cash now outranks the runway warning", () => {
  const insolvent = runwayGame(0.17, -1);
  expect(cashRunwayMonths(insolvent)).toBeUndefined();
  expect(selectMissionRisk(insolvent)?.id).toBe("cash");
});

test("scan excludes current/past ticks and next month, invalidates after plans and rollover", () => {
  const game = createNextState(fixture(), (g) => {
    g.timeline = [-15, 0, 15, 1440].map((minute) =>
      Object.assign({}, g.timeline[0], {
        minute,
        supplyW: 0,
      }),
    );
  });
  expect(projectedShortfall(game.timeline, 0)?.minute).toBe(15);
  expect(projectedShortfall(game.timeline, 0)).toBe(
    projectedShortfall(game.timeline, 0),
  );
  expect(projectedShortfall(game.timeline, 15)).toBeUndefined();
  const changed = createNextState(game, (g) => {
    g.timeline[2].supplyW = 100;
  });
  expect(projectedShortfall(changed.timeline, 0)).toBeUndefined();
  expect(projectedShortfall(game.timeline, 1440)).toBeUndefined();
  expect(projectedShortfall([], 0)).toBeUndefined();
  expect(
    selectMissionRisk(
      createNextState(game, (g) => {
        g.date = getDateFromMinute(1500, g.startingYear);
      }),
    ),
  ).toBeUndefined();
});

test("public event selector remains the disclosure boundary", () => {
  const game = createGame({ scenarioId: 110 });
  const publicEvents = selectUpcomingStoryEvents({ ...store.getState(), game });
  const risk = selectMissionRisk(game, publicEvents);
  expect(
    !risk?.id.startsWith("event:") ||
      publicEvents.some((e) => risk.id === `event:${e.key}`),
  ).toBe(true);
  expect(publicEvents.some((e) => e.key.endsWith(":trip"))).toBe(false);
});

test("immutable tick reads reuse cached projections without simulation mutations", () => {
  let game = createGame({ scenarioId: 103 });
  // Warm the top-bar cache before checking per-tick reuse and rollover rebuilds.
  selectProjection(game, game.timeline[0], undefined, "top-bar");
  const rebuilds = jest.spyOn(Forecast, "generateForecastTimeline");
  let changed = 0;
  let steadyTicks = 0;
  let rebuildCount = 0;
  for (let i = 0; i < 120; i++) {
    const previous = game.timeline;
    game = createNextState(game, (draft) => {
      GameModule.tickState(draft);
    });
    if (previous !== game.timeline) changed++;
    const before = JSON.stringify(game);
    const callsBefore = rebuilds.mock.calls.length;
    getMissionStatus(game);
    selectMissionRisk(game);
    projectedShortfall(game.timeline, game.date.minute);
    // A month rollover rebuilds the top-bar forecast; ordinary reads reuse it.
    if (rebuilds.mock.calls.length > callsBefore) {
      rebuildCount++;
    } else {
      steadyTicks++;
    }
    expect(JSON.stringify(game)).toBe(before);
  }
  rebuilds.mockRestore();
  expect(changed).toBeGreaterThan(0);
  expect(steadyTicks).toBeGreaterThan(0);
  // At most a rollover or two in a day of ticks
  expect(rebuildCount).toBeLessThanOrEqual(2);
});

test.each([
  [0, 1200, 60, true, "60"],
  [0, 1200, 61, true, undefined],
  [0, 1200, 240, true, undefined],
  [0, 1200, 241, false, undefined],
  [360, 1200, 60, true, "60"],
  [0, 36, 36, true, "36"],
  [0, 36, 37, false, undefined],
  [34, 36, 2, true, "2"],
  [34, 36, 3, false, undefined],
  [36, 36, 2, false, undefined],
  [0, undefined, 12, true, "12"],
  [0, undefined, 13, false, "13"],
])(
  "cash runway at elapsed %i, duration %s, crossing %i, planning %s, top bar %s",
  (elapsed, duration, crossing, planningWarns, shownMonths) => {
    const game = createNextState(fixture(elapsed), (draft) => {
      draft.scenarioId = CUSTOM_SCENARIO_ID;
      draft.customScenario =
        duration === undefined
          ? undefined
          : {
              ...DEFAULT_CUSTOM_SCENARIO,
              startingYear: draft.startingYear,
              durationMonths: duration,
            };
    });
    const generate = jest
      .spyOn(Forecast, "generateForecastTimeline")
      .mockImplementation((_game, _cash, _customers, ticks = 0, step = 60) =>
        Array.from({ length: ticks }, (_, i) =>
          Object.assign({}, game.timeline[0], {
            minute: game.date.minute + i * step,
            cash:
              Math.floor((i * step) / MINUTES_PER_MONTH) + 1 >= crossing
                ? -1
                : 100,
          }),
        ),
      );
    try {
      expect(cashRunwayMonths(game)).toBe(planningWarns ? crossing : undefined);
      const risk = selectMissionRisk(game);
      const cashRisk = risk?.id === "cash-runway" ? risk : undefined;
      expect(cashRisk).toEqual(
        shownMonths === undefined
          ? undefined
          : expect.objectContaining({
              label: expect.stringContaining(`about ${shownMonths} months`),
              shortLabel: `Cash out in ~${shownMonths} mo`,
            }),
      );
    } finally {
      generate.mockRestore();
    }
  },
);

test("supply risk opens the demand forecast after scenario supply planning moves to Events", () => {
  const game = createGame({
    scenarioId: 116,
    seed: 12345,
    dollarsPerkWh: 0.08,
  });
  for (const tick of game.timeline) {
    tick.cash = 1e12;
    tick.supplyW = tick.demandW;
  }
  const risk = selectMissionRisk(game, []);
  expect(risk?.id).toMatch(/^supply-plan:/);
  expect(risk?.target).toEqual({ card: "INSIGHTS", layer: "SUPPLY_DEMAND" });
});
