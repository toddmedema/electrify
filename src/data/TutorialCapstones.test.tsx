import { tutorialGuideSite } from "../helpers/TutorialGuide";
import {
  tutorialMessage,
  tutorialPresentation,
} from "../components/tutorials/Presentation";
import { solarDispatchPromptText } from "../components/tutorials/TutorialSolarDispatchPrompt";
import cloneDeep from "lodash.clonedeep";
import { store } from "../Store";
import { TICK_MINUTES } from "../Constants";
import { captureLiveTick } from "../LiveTick";
import { AppStateType, GameType, isStorage, ScenarioType } from "../Types";
import gameReducer, {
  buildFacility,
  delta,
  initGame,
  reprioritizeFacility,
  sellFacility,
  setSpeed,
  start,
  tick,
  tickState,
  togglePauseFacility,
} from "../reducers/Game";
import {
  deriveExpandedSummary,
  EMPTY_HISTORY,
  getTimeFromTimeline,
  MINUTES_PER_MONTH,
} from "../helpers/DateTime";
import { parseSave, serializeSave } from "../SaveGame";
import { nextFacilityId } from "../helpers/FacilityIds";
import { projectSiteQuote, selectProject } from "../helpers/ProjectBuild";
import {
  firstShortfallMinute,
  forecastShortfalls,
} from "../helpers/ForecastShortfalls";
import { powerAgreementQuote } from "../helpers/PowerAgreements";
import { selectProjection } from "../helpers/Projection";
import { selectUpcomingStoryEvents } from "../components/views/StoryEventSelectors";
import { FORECASTING_HEAT_WAVE_KEY } from "./OfficialScenarioRules";
import { GENERATORS, STORAGE } from "./Facilities";
import { createGame } from "../testing/Simulator";
import {
  acceptPowerAgreement,
  loaded,
  resume,
  tutorialStorageEnergyChanged,
} from "../reducers/GameActions";
import { TUTORIAL_BATTERY } from "./TutorialMap";
import { TUTORIALS } from "./Scenarios";

function tutorial(id: number): ScenarioType {
  return TUTORIALS.find((scenario) => scenario.id === id) as ScenarioType;
}

function capstone(id: number) {
  return tutorial(id).tutorialSteps!.find((step) => step.capstone)!.capstone!;
}

function appState(game: GameType): AppStateType {
  return { ...store.getState(), game };
}

function tickUntil(
  game: GameType,
  predicate: (state: AppStateType) => boolean,
  maxTicks = 2000,
): boolean {
  for (let i = 0; i < maxTicks; i++) {
    tickState(game);
    if (predicate(appState(game))) {
      return true;
    }
  }
  return false;
}

describe("authored tutorial capstones", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it("shows the noon shortfall without advancing the clock or logging a blackout", () => {
    const steps = tutorial(0).tutorialSteps!;
    const noon = steps.find(
      (step) =>
        tutorialPresentation(step).action === "Watch the grid until noon",
    )!;
    const pause = steps.find(
      (step) => tutorialPresentation(step).action === "Pause Solar",
    )!;
    const resume = steps.find(
      (step) => tutorialPresentation(step).action === "Resume Solar",
    )!;
    const game = cloneDeep(createGame({ scenarioId: 0 }));
    const solar = game.facilities.find(({ fuel }) => fuel === "Sun")!;
    const coal = game.facilities.find(({ fuel }) => fuel === "Coal")!;
    const read = (state: GameType) =>
      getTimeFromTimeline(state.date.minute, state.timeline)!;

    // July's noon is 8640 + 720 minutes into the game year.
    expect(noon.pauseAtMinute?.(game)).toBe(9360);
    // The tuned fleet covers every hour of the day while both plants run; only the
    // demonstrated pause dips below demand.
    expect(
      game.timeline.every(({ supplyW, demandW }) => supplyW >= demandW),
    ).toBe(true);
    expect(tickUntil(game, ({ game }) => game.date.minute >= 9360)).toBe(true);
    expect(game.date.minute).toBe(9360);
    const before = read(game);
    expect(before.supplyByFuel.Sun).toBeGreaterThan(0);
    expect(before.reserveW).toBeGreaterThan(0);
    expect(pause.advanceOn!(appState(game))).toBe(false);
    expect(
      pause.advanceOn!(
        appState(gameReducer(game, togglePauseFacility(coal.id))),
      ),
    ).toBe(false);

    // The demonstration replans dispatch at a frozen clock. It doesn't run the simulated outage.
    const demonstration = gameReducer(
      game,
      delta({
        inGame: true,
        speed: "PAUSED",
        tutorialStep: steps.indexOf(pause),
      }),
    );
    const paused = gameReducer(demonstration, togglePauseFacility(solar.id));
    const during = read(paused);
    expect(pause.advanceOn!(appState(paused))).toBe(true);
    expect(resume.advanceOn!(appState(paused))).toBe(false);
    expect(during.supplyByFuel.Sun ?? 0).toBe(0);
    expect(during.supplyByFuel.Coal).toBeGreaterThan(before.supplyByFuel.Coal!);
    expect(during.supplyW).toBeLessThan(during.demandW);
    expect(solarDispatchPromptText(paused, false, true)).toContain(
      "short of demand",
    );
    expect(solarDispatchPromptText(paused, false, true)).not.toMatch(
      /blackout/i,
    );
    expect(solarDispatchPromptText(paused, true, true)).toContain(
      "short of demand",
    );
    expect(solarDispatchPromptText(paused, true, true)).not.toMatch(
      /picks up the load|blackout/i,
    );
    expect(tutorialPresentation(resume).reviewText).toContain(
      "short of demand",
    );
    expect(tutorialPresentation(resume).reviewText).not.toMatch(
      /picked up the load|less reserve/,
    );
    expect(paused.date.minute).toBe(game.date.minute);
    expect(gameReducer(paused, tick())).toBe(paused);
    expect(paused.blackout).toBeUndefined();
    expect(paused.eventLog.some(({ kind }) => kind === "BLACKOUT")).toBe(false);

    const resumed = gameReducer(paused, togglePauseFacility(solar.id));
    const after = read(resumed);
    expect(resume.advanceOn!(appState(resumed))).toBe(true);
    expect(after.supplyW).toBeGreaterThanOrEqual(after.demandW);
    expect(resumed.date.minute).toBe(9360);
    expect(resumed.eventLog.some(({ kind }) => kind === "BLACKOUT")).toBe(
      false,
    );
    expect(tickUntil(cloneDeep(resumed), capstone(0).success, 96)).toBe(true);
  });

  it("fails Mission 1 for a real capstone blackout even when the grid has recovered", () => {
    const game = createGame({ scenarioId: 0 });
    expect(tickUntil(game, ({ game }) => game.date.minute >= 9360)).toBe(true);
    const steps = tutorial(0).tutorialSteps!;
    const solar = game.facilities.find(({ fuel }) => fuel === "Sun")!;
    const challenge = gameReducer(
      game,
      delta({
        inGame: true,
        speed: "PAUSED",
        tutorialStep: steps.findIndex(({ capstone }) => capstone !== undefined),
      }),
    );
    const withoutSolar = gameReducer(challenge, togglePauseFacility(solar.id));
    const running = gameReducer(withoutSolar, setSpeed("FAST"));

    // A slow frame can advance several simulated hours before the objective sees the state.
    const midnight = gameReducer(
      running,
      captureLiveTick(tick(), { steps: (12 * 60) / TICK_MINUTES }),
    );
    expect(midnight.date.minute).toBe(10080);
    expect(midnight.blackout).toBeUndefined();
    expect(
      midnight.eventLog.filter(({ kind }) => kind === "BLACKOUT"),
    ).toHaveLength(1);
    expect(midnight.eventLog.some(({ kind }) => kind === "BLACKOUT_OVER")).toBe(
      true,
    );
    expect(capstone(0).failure?.(appState(midnight))).toBe(true);
    expect(capstone(0).success(appState(midnight))).toBe(false);
  });

  it("holds Mission 1 at noon when a running clock owes several ticks", () => {
    const game = createGame({ scenarioId: 0 });
    const observation = tutorial(0).tutorialSteps!.findIndex(
      ({ id }) => id === "electricity.watchNoon",
    );
    expect(tickUntil(game, ({ game }) => game.date.minute === 9345)).toBe(true);
    const ready = gameReducer(
      { ...game, inGame: true, speed: "PAUSED", tutorialStep: observation },
      tick(),
    );
    const wallClock = jest.spyOn(performance, "now").mockReturnValue(0);
    try {
      const running = gameReducer(ready, setSpeed("FAST"));
      expect(running.speed).toBe("FAST");
      wallClock.mockReturnValue(90);
      const atNoon = gameReducer(running, tick());
      expect(atNoon.date.minute).toBe(9360);
      expect(atNoon.speed).toBe("PAUSED");
    } finally {
      wallClock.mockRestore();
    }
  });

  it.each([
    [1, "Natural Gas Peaker", "Solar"],
    [2, "Battery", "Solar"],
  ])("requires the named technology in Mission %s", (id, correct, wrong) => {
    const build = (name: string) =>
      createGame({
        scenarioId: id,
        initialBuild: {
          name,
          ...(name === "Battery" ? { peakWh: 100e6 } : { peakW: 20e6 }),
          financed: true,
        },
      });
    const gate = tutorial(id).tutorialSteps!.find(
      ({ advanceOn }) => advanceOn,
    )!.advanceOn!;
    expect(gate(appState(build(wrong)))).toBe(false);
    expect(gate(appState(build(correct)))).toBe(true);
  });

  it.each([
    ["Natural Gas Peaker", "Solar"],
    ["Solar", "Wind"],
    ["Solar", "Natural Gas Peaker"],
    ["Natural Gas CC", "Natural Gas Peaker"],
  ])(
    "completes Mission 2 when ordering %s then %s, in any fleet order",
    (first, second) => {
      const objective = capstone(1);
      let game = createGame({
        scenarioId: 1,
        initialBuild: { name: first, peakW: 100000000, financed: true },
      });

      expect(objective.success(appState(game))).toBe(false);

      const differentGenerator = GENERATORS(game, 100000000, [20], [500]).find(
        (generator) => generator.available && generator.name === second,
      )!;
      game = gameReducer(
        game,
        buildFacility({ facility: differentGenerator, financed: true }),
      );

      expect(
        game.facilities.find((facility) => facility.name === second)
          ?.yearsToBuildLeft,
      ).toBeGreaterThan(0);
      expect(objective.success(appState(game))).toBe(true);
      for (const facilities of [
        [...game.facilities].reverse(),
        [...game.facilities].sort((a, b) => a.id - b.id),
        game.facilities.map((facility) => ({
          ...facility,
          yearsToBuildLeft: 0,
        })),
      ]) {
        expect(objective.success(appState({ ...game, facilities }))).toBe(true);
      }
    },
  );

  it("counts only Chapter 2 purchases on a carried grid", () => {
    const electricity = createGame({
      scenarioId: 0,
      initialBuild: {
        name: "Natural Gas Peaker",
        peakW: 20e6,
        financed: true,
      },
    });
    let generators = gameReducer(
      electricity,
      delta({
        scenarioId: 1,
        tutorialCampaign: true,
        tutorialChapterFirstFacilityId: nextFacilityId(electricity),
      }),
    );
    const hasNewPeaker = tutorial(1).tutorialSteps!.find(
      ({ advanceOn }) => advanceOn,
    )!.advanceOn!;
    const objective = capstone(1);
    expect(generators.facilities).toHaveLength(3);
    expect(hasNewPeaker(appState(generators))).toBe(false);
    expect(objective.success(appState(generators))).toBe(false);

    for (const name of ["Natural Gas Peaker", "Solar"]) {
      const facility = GENERATORS(generators, 20e6, [20], [500]).find(
        (generator) => generator.available && generator.name === name,
      )!;
      generators = gameReducer(
        generators,
        buildFacility({ facility, financed: true }),
      );
      expect(hasNewPeaker(appState(generators))).toBe(true);
      expect(objective.success(appState(generators))).toBe(name === "Solar");
    }
  });

  it("does not count repeated purchases of one type toward Mission 2", () => {
    let game = createGame({
      scenarioId: 1,
      initialBuild: { name: "Solar", peakW: 100000000, financed: true },
    });
    const solar = GENERATORS(game, 100000000, [20], [500]).find(
      (generator) => generator.name === "Solar",
    )!;
    game = gameReducer(
      game,
      buildFacility({ facility: solar, financed: true }),
    );
    expect(capstone(1).success(appState(game))).toBe(false);
  });

  it("advances the storage lesson only after Energy is set to 200 MWh", () => {
    const step = tutorial(2).tutorialSteps!.find(
      ({ id }) => id === "storage.setEnergy",
    )!;
    const state = appState(createGame({ scenarioId: 2 }));
    const gate = step.advanceOnAction;
    expect(typeof gate).toBe("function");
    if (typeof gate !== "function") return;
    expect(
      gate(tutorialStorageEnergyChanged(TUTORIAL_BATTERY.size / 2), state),
    ).toBe(false);
    expect(
      gate(tutorialStorageEnergyChanged(TUTORIAL_BATTERY.size), state),
    ).toBe(true);
    expect(tutorialPresentation(step).action).toBe("Set Storage to 200 MWh");
    expect(
      tutorial(2).tutorialSteps!.findIndex(
        ({ id }) => id === "storage.setEnergy",
      ),
    ).toBeLessThan(
      tutorial(2).tutorialSteps!.findIndex(
        ({ id }) => id === "storage.orderBattery",
      ),
    );
  });

  it("reserves the guided Battery site during sizing and releases it for the Battery order", () => {
    const sizing = {
      ...createGame({ scenarioId: 2, seed: 123 }),
      tutorialStep: 0,
    };
    // The order step guides the player to one site; sizing must not let another project take it.
    const site = tutorialGuideSite(
      { ...sizing, tutorialStep: 1 },
      TUTORIAL_BATTERY,
    )!;
    expect(site).toBeDefined();
    const solar = { name: "Solar", fuel: "Sun", peakW: 20e6 } as const;
    expect(projectSiteQuote(sizing, solar, site).facility).toBeUndefined();
    expect(
      gameReducer(
        sizing,
        buildFacility({ facility: solar, financed: true, tileId: site }),
      ),
    ).toBe(sizing);

    const ordering = { ...sizing, tutorialStep: 1 };
    const battery = STORAGE(ordering, TUTORIAL_BATTERY.size).find(
      ({ name }) => name === TUTORIAL_BATTERY.name,
    )!;
    const quote = projectSiteQuote(ordering, selectProject(battery), site);
    expect(quote.facility).toMatchObject({
      name: TUTORIAL_BATTERY.name,
      peakWh: TUTORIAL_BATTERY.size,
    });
    const built = gameReducer(
      ordering,
      buildFacility({
        facility: selectProject(battery),
        financed: true,
        tileId: site,
      }),
    );
    expect(built.facilities).toContainEqual(
      expect.objectContaining({ tileId: site, name: TUTORIAL_BATTERY.name }),
    );
  });

  it("protects the two facilities needed by the storage reorder lesson", () => {
    const game = createGame({ scenarioId: 2 });
    for (const facility of game.facilities) {
      expect(gameReducer(game, sellFacility(facility.id))).toBe(game);
    }
  });

  it("requires Coal to move above Pumped Hydro, and rejects unrelated actions and the wrong order", () => {
    const steps = tutorial(2).tutorialSteps!;
    const preparation = steps.findIndex(
      (step) => "id" in step && step.id === "storage.reorderCoal",
    );
    const step = steps[preparation];
    let game = createGame({ scenarioId: 2 });
    const originalOrder = game.facilities.map((f) => f.id);
    game = gameReducer(game, delta({ tutorialStep: preparation }));
    expect(game.facilities.map((f) => f.id)).toEqual(originalOrder);
    expect(game.facilities.map((f) => f.name)).toEqual([
      "Pumped Hydro",
      "Coal",
    ]);
    expect(step.advanceOn!(appState(game))).toBe(false);
    game = gameReducer(
      game,
      reprioritizeFacility({ spotInList: 1, delta: -1 }),
    );
    expect(step.advanceOn!(appState(game))).toBe(true);
  });

  it("starts the storage challenge with only coal and rewards a battery that covers the peaks", () => {
    const scenario = {
      ...tutorial(2),
      id: 9998,
      facilities: capstone(2).checkpoint!.facilities!,
    };
    const objective = capstone(2);
    const game = createGame({
      scenarioId: scenario.id,
      scenario,
      initialBuild: { name: "Battery", peakWh: 200000000, financed: true },
    });
    expect(
      game.facilities
        .filter((f) => f.yearsToBuildLeft === 0)
        .map((f) => f.name),
    ).toEqual(["Coal"]);
    expect(objective.success(appState(game))).toBe(false);
    expect(tickUntil(game, objective.success, 2400)).toBe(true);
    expect(objective.failure?.(appState(game)) ?? false).toBe(false);
    // Blackouts before commissioning are the problem the player fixes, not an instant failure.
    expect(game.eventLog.some((e) => e.kind === "BLACKOUT")).toBe(true);
    let mixed = gameReducer(
      game,
      buildFacility({
        facility: STORAGE(game, 500000000).find(
          (facility) => facility.name === "Pumped Hydro",
        )!,
        financed: true,
      }),
    );
    const pending = mixed.facilities.findIndex(
      (facility) => facility.name === "Pumped Hydro",
    );
    mixed = gameReducer(
      mixed,
      reprioritizeFacility({ spotInList: pending, delta: 1 - pending }),
    );
    expect(mixed.facilities[1].yearsToBuildLeft).toBeGreaterThan(0);
    expect(objective.success(appState(mixed))).toBe(true);
  });

  it.each([undefined, 1000000])(
    "keeps missing or undersized storage incomplete past two years (%s)",
    (peakWh) => {
      const scenario = {
        ...tutorial(2),
        id: 9998,
        facilities: capstone(2).checkpoint!.facilities!,
      };
      const game = createGame({
        scenarioId: scenario.id,
        scenario,
        ...(peakWh
          ? { initialBuild: { name: "Battery", peakWh, financed: true } }
          : {}),
      });
      expect(
        tickUntil(game, (state) => state.game.date.monthsElapsed >= 25, 2400),
      ).toBe(true);
      expect(capstone(2).failure?.(appState(game)) ?? false).toBe(false);
      expect(capstone(2).success(appState(game))).toBe(false);
    },
  );

  it("starts Mission 4's capstone from its authored loss-making checkpoint", () => {
    const scenario = tutorial(4);
    const capstoneIndex = scenario.tutorialSteps!.findIndex(
      (step) => step.capstone,
    );
    // createGame loads the scenario's weather/economy fixtures used by initGame below.
    const baseline = createGame({ scenarioId: scenario.id });
    // Entry preserves guided progress, so the lesson must already start at a loss-making rate.
    expect(baseline.dollarsPerkWh).toBe(0.03);
    expect(capstone(4).success(appState(baseline))).toBe(false);
    let game = gameReducer(undefined, start(scenario.id));
    game = gameReducer(game, delta({ tutorialStep: capstoneIndex }));
    game = gameReducer(
      game,
      initGame({
        facilities: scenario.facilities,
        cash: scenario.cash,
        customers: baseline.customerMarketSize / 2,
        location: baseline.location,
        seed: scenario.seed,
      }),
    );

    expect(game.dollarsPerkWh).toBe(0.03);
    expect(game.customerRate).toBe(0.03);
    expect(game.seed).toBe(249004);
    expect(game.eventLog).toEqual([]);
    expect(game.tutorialStep).toBe(capstoneIndex);
  });

  it("accepts a sustainable Mission 4 rate and rejects the checkpoint rate", () => {
    const objective = capstone(4);
    const scenario = {
      ...tutorial(4),
      id: 9999,
      durationMonths: 2,
    };
    const sustainable = createGame({
      scenarioId: scenario.id,
      scenario,
      dollarsPerkWh: 0.06,
    });
    const lossMaking = createGame({
      scenarioId: scenario.id,
      scenario,
      dollarsPerkWh: 0.03,
    });

    expect(tickUntil(sustainable, objective.success, 120)).toBe(true);
    expect(tickUntil(lossMaking, objective.failure!, 120)).toBe(true);
    expect(objective.success(appState(lossMaking))).toBe(false);
  });

  it("retains the Finances opening forecast alongside the profitable closed month", () => {
    const game = createGame({ scenarioId: 4, dollarsPerkWh: 0.06 });
    const opening = game.tutorialFinanceOpeningProfit;
    expect(opening).toBeLessThan(0);
    expect(tickUntil(game, capstone(4).success, 120)).toBe(true);
    expect(
      deriveExpandedSummary(game.monthlyHistory[0]).profit,
    ).toBeGreaterThan(0);
    expect(game.tutorialFinanceOpeningProfit).toBe(opening);
    expect(
      parseSave(serializeSave(game))?.game.tutorialFinanceOpeningProfit,
    ).toBe(opening);
  });

  it("completes the pricing chapter above 7¢ when customers grew and the last month made a profit", () => {
    const game = createGame({ scenarioId: 3 });
    const objective = capstone(3);
    const customers = (game.customerMarketSize / 2) * 1.05;
    const withLedger = (
      dollarsPerkWh: number,
      revenue: number,
      expensesFuel: number,
      reachedCustomers: boolean,
    ) =>
      ({
        ...game,
        dollarsPerkWh,
        date: { ...game.date, monthsElapsed: 6 },
        eventLog: [],
        monthlyHistory: [
          {
            ...EMPTY_HISTORY,
            deliveredWhByFuel: {},
            month: 6,
            year: game.date.year,
            revenue,
            expensesFuel,
          },
        ],
        timeline: game.timeline.map((tick) => ({
          ...tick,
          customers: reachedCustomers ? customers : customers - 1,
        })),
      }) as GameType;

    const profitable = withLedger(0.09, 1_000_000, 0, true);
    expect(objective.success(appState(profitable))).toBe(true);

    const missed = withLedger(0.05, 1_000_000, 0, false);
    expect(objective.success(appState(missed))).toBe(false);
    const missedMessage = objective.failureMessage;
    expect(
      tutorialMessage(
        typeof missedMessage === "function"
          ? missedMessage(appState(missed))
          : missedMessage,
      ),
    ).toBe(
      "You missed the customer target. Try lowering your rate to attract more customers.",
    );

    const loss = withLedger(0.09, 0, 1_000_000, true);
    expect(objective.success(appState(loss))).toBe(false);
    const lossMessage = objective.failureMessage;
    expect(
      tutorialMessage(
        typeof lossMessage === "function"
          ? lossMessage(appState(loss))
          : lossMessage,
      ),
    ).toBe(
      "Your last month was unprofitable. Reduce costs so the month finishes with a profit.",
    );
  });

  it("records only the first settled generation from a new Forecasting plant", () => {
    const game = createGame({
      scenarioId: 5,
      initialBuild: { name: "Oil", peakW: 50000000, financed: false },
    });
    expect(game.tutorialForecastFirstSupply).toBeUndefined();
    expect(
      tickUntil(game, ({ game }) => !!game.tutorialForecastFirstSupply, 800),
    ).toBe(true);
    const oil = game.facilities.find(({ fuel }) => fuel === "Oil")!;
    const firstSupply = game.tutorialForecastFirstSupply;
    expect(firstSupply?.facilityName).toBe("Oil");
    expect(firstSupply?.minute).toBeGreaterThanOrEqual(oil.minuteOperational!);
    expect(oil.lifetimeWh).toBeGreaterThan(0);
    expect(tickUntil(game, capstone(5).success, 800)).toBe(true);
    expect(game.tutorialForecastFirstSupply).toEqual(firstSupply);
    expect(
      parseSave(serializeSave(game))?.game.tutorialForecastFirstSupply,
    ).toEqual(firstSupply);
  });

  it("rewards profitable customer growth and explains why different rates fail", () => {
    const objective = capstone(3);
    const balanced = createGame({ scenarioId: 3, dollarsPerkWh: 0.06 });
    const tooCheap = createGame({ scenarioId: 3, dollarsPerkWh: 0 });
    const tooExpensive = createGame({ scenarioId: 3, dollarsPerkWh: 0.1 });
    const feedback = (state: AppStateType) =>
      tutorialMessage(
        typeof objective.failureMessage === "function"
          ? objective.failureMessage(state)
          : objective.failureMessage,
      );

    expect(tickUntil(balanced, objective.success, 700)).toBe(true);
    expect(tickUntil(tooCheap, objective.failure!, 700)).toBe(true);
    expect(feedback(appState(tooCheap))).toMatch(/last month was unprofitable/);
    expect(objective.success(appState(tooCheap))).toBe(false);
    expect(tickUntil(tooExpensive, objective.failure!, 700)).toBe(true);
    expect(feedback(appState(tooExpensive))).toMatch(
      /missed the customer target/,
    );
    expect(objective.success(appState(tooExpensive))).toBe(false);
  });

  it("lets timely capacity prevent Mission 6's forecast shortage", () => {
    const objective = capstone(5);
    const prepared = createGame({
      scenarioId: 5,
      initialBuild: { name: "Oil", peakW: 50e6, financed: false },
    });
    const unprepared = createGame({ scenarioId: 5 });

    expect(tickUntil(prepared, objective.success, 800)).toBe(true);
    expect(objective.failure?.(appState(prepared))).toBe(false);
    expect(tickUntil(unprepared, objective.failure!, 800)).toBe(true);
    expect(objective.success(appState(unprepared))).toBe(false);
  });

  describe("Mission 6's starting fleet", () => {
    const hasBlackout = (state: AppStateType) =>
      state.game.eventLog.some((event) => event.kind === "BLACKOUT");

    // Pausing the only plant used to flatten the supply forecast to zero. A supply line has to
    // stand clear of the axis to read as a curve, so a few percent of demand would not count.
    const VISIBLE_SHARE_OF_DEMAND = 0.05;

    it("forecasts a visible August gap before purchase and none with timely Oil", () => {
      const augustStart = 7 * MINUTES_PER_MONTH;
      const augustEnd = 8 * MINUTES_PER_MONTH;
      const projection = (game: GameType) =>
        selectProjection(
          game,
          getTimeFromTimeline(game.date.minute, game.timeline)!,
        );
      const augustPeakShortfall = ({
        forecast,
        projectionStepMinutes,
      }: ReturnType<typeof projection>) =>
        forecastShortfalls(
          forecast.filter(
            ({ minute }) => minute >= augustStart && minute < augustEnd,
          ),
          projectionStepMinutes,
          0,
        ).peakW;
      const game = createGame({ scenarioId: 5 });
      expect(selectUpcomingStoryEvents(appState(game))).toContainEqual(
        expect.objectContaining({
          key: FORECASTING_HEAT_WAVE_KEY,
          startsMinute: augustStart,
          endsMinute: augustEnd,
        }),
      );
      const opening = projection(game);
      expect(augustPeakShortfall(opening)).toBeGreaterThan(20e6);
      expect(firstShortfallMinute(opening.forecast)).toBeGreaterThanOrEqual(
        augustStart,
      );
      const withOil = projection(
        createGame({
          scenarioId: 5,
          initialBuild: { name: "Oil", peakW: 50e6, financed: false },
        }),
      );
      expect(augustPeakShortfall(withOil)).toBe(0);
    });

    it("announces a heat wave when resuming a save from before the event was added", () => {
      const game = createGame({ scenarioId: 5, storyEffectsEnabled: false });
      const midAugust = 7.5 * MINUTES_PER_MONTH;
      expect(
        tickUntil(game, ({ game }) => game.date.minute === midAugust),
      ).toBe(true);
      delete game.storyEffectsDisabled;
      const load = (saved: GameType) => {
        const parsed = parseSave(
          JSON.parse(JSON.stringify(serializeSave(saved))),
        );
        expect(parsed).not.toBeNull();
        return parsed!.game;
      };
      const saved = load(game);
      const restored = gameReducer(
        gameReducer(undefined, resume(saved)),
        loaded(),
      );
      const past = (state: GameType) =>
        state.timeline.filter(({ minute }) => minute <= midAugust);
      expect(past(restored)).toEqual(past(saved));
      expect(restored.monthlyHistory).toEqual(saved.monthlyHistory);
      expect(restored.objectiveProgress).toEqual(saved.objectiveProgress);
      expect(restored.facilities).toEqual(saved.facilities);
      expect(restored.worldEvents.active).toContainEqual(
        expect.objectContaining({ key: FORECASTING_HEAT_WAVE_KEY }),
      );
      const next = (state: GameType) =>
        getTimeFromTimeline(midAugust + TICK_MINUTES, state.timeline)!;
      expect(next(restored).demandW).toBeGreaterThan(next(saved).demandW);
      const running = cloneDeep(restored);
      tickState(running);
      expect(running.date.minute).toBe(midAugust + TICK_MINUTES);
      expect(next(running).demandW).toBe(next(restored).demandW);

      const reloaded = gameReducer(
        gameReducer(undefined, resume(load(restored))),
        loaded(),
      );
      expect(
        reloaded.eventLog.filter(
          ({ storyPhaseKey }) => storyPhaseKey === FORECASTING_HEAT_WAVE_KEY,
        ),
      ).toHaveLength(1);
      expect(reloaded.timeline).toEqual(restored.timeline);
    });

    it("keeps forecast supply visible, and short of demand, with the coal plant paused", () => {
      const game = createGame({ scenarioId: 5 });
      expect(
        game.facilities.some(
          (facility) => !isStorage(facility) && facility.fuel !== "Coal",
        ),
      ).toBe(true);
      const coal = game.facilities.find(
        (facility) => facility.fuel === "Coal",
      )!;
      const paused = gameReducer(game, togglePauseFacility(coal.id));
      const forecast = selectProjection(
        paused,
        getTimeFromTimeline(paused.date.minute, paused.timeline)!,
      ).forecast;

      const faintMonths: number[] = [];
      for (let month = 0; month < 12; month++) {
        const ticks = forecast.filter(
          (tick) => Math.floor(tick.minute / MINUTES_PER_MONTH) === month,
        );
        expect(ticks.length).toBeGreaterThan(0);
        const peakSupply = Math.max(...ticks.map((tick) => tick.supplyW));
        const peakDemand = Math.max(...ticks.map((tick) => tick.demandW));
        if (peakSupply <= peakDemand * VISIBLE_SHARE_OF_DEMAND)
          faintMonths.push(month);
        // Still a predicted blackout all day, so the lesson's chart keeps its warning
        expect(ticks.every((tick) => tick.supplyW < tick.demandW)).toBe(true);
      }
      expect(faintMonths).toEqual([]);
    });

    it("blacks out the unprepared grid on August's heat wave, and not before", () => {
      const game = createGame({ scenarioId: 5 });
      expect(tickUntil(game, hasBlackout, 96 * 9)).toBe(true);
      // The fleet covers the load until the announced heat wave raises demand.
      expect(game.date.monthsElapsed).toBe(7);
      expect(game.eventLog).toContainEqual(
        expect.objectContaining({ storyPhaseKey: FORECASTING_HEAT_WAVE_KEY }),
      );
    });

    it("credits only an acknowledgment of the completed new generator, including one made before the Events step", () => {
      const steps = tutorial(5).tutorialSteps!;
      const openingIndex = steps.findIndex(
        ({ phase }) => phase === "FORECASTING_OPENING",
      );
      const gate = steps[openingIndex].advanceOn!;
      const game = createGame({
        scenarioId: 5,
        initialBuild: { name: "Oil", peakW: 50e6, financed: false },
      });
      const oil = game.facilities.find(({ name }) => name === "Oil")!;
      const coal = game.facilities.find(({ name }) => name === "Coal")!;
      game.eventLog = [
        {
          id: 2,
          kind: "CONSTRUCTION",
          label: "Jul 2020",
          message: "Coal complete",
          actionTarget: { card: "FACILITIES", facilityId: coal.id },
        },
        {
          id: 1,
          kind: "CONSTRUCTION",
          label: "Jun 2020",
          message: "Oil complete",
          actionTarget: { card: "FACILITIES", facilityId: oil.id },
        },
      ];
      game.tutorialStep = openingIndex;
      const state = appState(game);
      expect(gate(state)).toBe(false);
      expect(
        gate({ ...state, ui: { ...state.ui, forecastingOpeningViewed: 2 } }),
      ).toBe(false);
      expect(
        gate({ ...state, ui: { ...state.ui, forecastingOpeningViewed: 1 } }),
      ).toBe(true);
    });

    it("makes a player who builds nothing fail after August, not succeed on the starting fleet", () => {
      const objective = capstone(5);
      const game = createGame({ scenarioId: 5 });
      expect(
        tickUntil(game, (state) => state.game.date.monthsElapsed >= 8, 800),
      ).toBe(true);
      expect(hasBlackout(appState(game))).toBe(true);
      expect(objective.success(appState(game))).toBe(false);
      expect(objective.failure!(appState(game))).toBe(true);
    });
  });

  it("requires recorded imports from a signed agreement in Mission 7", () => {
    const objective = capstone(112);
    const unsigned = createGame({ scenarioId: 112 });
    const quote = powerAgreementQuote(
      unsigned,
      "regional:vt-champlain-regional:takeOrPay",
    )!;
    const signed = gameReducer(
      unsigned,
      acceptPowerAgreement({
        blockId: quote.id,
        quoteKey: quote.quoteKey,
        durationYears: quote.durationYears,
      }),
    );
    expect(signed.transmission?.acceptedAgreements).toHaveLength(1);
    expect(objective.success(appState(signed))).toBe(false);
    const unsignedAfterMonth = cloneDeep(unsigned);
    expect(
      tickUntil(
        unsignedAfterMonth,
        (state) => state.game.date.monthsElapsed >= 1,
        120,
      ),
    ).toBe(true);
    expect(objective.success(appState(unsignedAfterMonth))).toBe(false);
    const importing = cloneDeep(signed);
    expect(tickUntil(importing, objective.success, 120)).toBe(true);
    expect(importing.date.monthsElapsed).toBe(0);
  });
});
