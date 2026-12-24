import "../Store";
import cloneDeep from "lodash.clonedeep";
import { TICKS_PER_MONTH } from "../Constants";
import { GENERATORS } from "../data/Facilities";
import { getScenario } from "../data/Scenarios";
import { accessContextForGame } from "../data/IntertieAccess";
import { currentTick } from "../helpers/GameSelectors";
import {
  facilityLoanMonths,
  purchaseTerms,
  loanBalanceAfterTicks,
} from "../helpers/Financials";
import { getScenarioLocation } from "../helpers/Locations";
import { gameObjectiveResults } from "../helpers/ObjectiveRules";
import { pendingScenarioChoice } from "../helpers/ScenarioChoices";
import { scenarioRules } from "../helpers/ScenarioRules";
import { digest } from "../testing/CanonicalHash";
import { checkMonth, InvariantCollector } from "../testing/Invariants";
import { coopSeats } from "../testing/MultiplayerFixtures";
import { loadSimData } from "../testing/SimData";
import type { Command, World } from "./Types";
import {
  applyCommand,
  checkpointWorld,
  createWorld,
  restoreWorld,
  stepWorld,
} from "./World";
const codec = require("../../electron/steam-multiplayer.cjs");

jest.setTimeout(120000);
const command = (world: World, seat: string, action: Command) => {
  const error = applyCommand(world, seat, {
    matchId: world.matchId,
    epoch: world.epoch,
    sequence: (world.sequences[seat] ?? 0) + 1,
    command: action,
  });
  expect(error).toBeUndefined();
};
function advance(world: World, month: number) {
  for (
    let tick = 0;
    world.grids[0].date.monthsElapsed < month &&
    tick < (month + 1) * TICKS_PER_MONTH;
    tick++
  )
    stepWorld(world);
  expect(world.grids.map((game) => game.date.monthsElapsed)).toEqual([
    month,
    month,
  ]);
}

/** Same reproducible UI-legal strategy can be executed by an independent old-owner capture. */
export function playLoadSheddingWorld() {
  loadSimData(getScenarioLocation(getScenario(113))!);
  const world = createWorld(
    { scenarioId: 113, difficulty: "Employee" },
    coopSeats(2),
    "load-shedding-official-pilot",
    "initial",
  );
  const initial = cloneDeep(world);
  for (const [index, seat] of world.seats.entries()) {
    const game = world.grids[index];
    const facility = GENERATORS(
      game,
      500e6,
      game.timeline.map((tick) => tick.windKph),
      game.timeline.map((tick) => tick.solarIrradianceWM2),
    ).find((quote) => quote.name === "Natural Gas Peaker" && quote.available)!;
    expect(facility).toBeDefined();
    command(world, seat.id, {
      kind: "action",
      name: "buildFacility",
      payload: { facility, financed: true },
    });
    command(world, seat.id, { kind: "rate", value: 0.12 });
    expect(world.grids[index].facilities).toContainEqual(
      expect.objectContaining({ name: "Natural Gas Peaker", peakW: 500e6 }),
    );
  }
  for (const seat of world.seats) command(world, seat.id, { kind: "ready" });
  const reached: {
    month: number;
    occurrences: World["grids"][number]["worldEvents"]["occurrences"][];
    active: string[][];
    activeFacts: World["grids"][number]["worldEvents"]["active"][];
  }[] = [];
  let resumed: World | undefined;
  advance(world, 29);
  for (const [index, seat] of world.seats.entries()) {
    const choice = pendingScenarioChoice(world.grids[index]);
    expect(choice?.options.map((option) => option.id)).toContain("defer");
    command(world, seat.id, {
      kind: "action",
      name: "chooseScenarioResponse",
      payload: { decisionId: choice!.id, optionId: "defer" },
    });
  }
  for (const month of [30, 36, 48, 60, 72, 84]) {
    advance(world, month);
    reached.push({
      month,
      occurrences: cloneDeep(
        world.grids.map((game) => game.worldEvents.occurrences),
      ),
      active: world.grids.map((game) =>
        game.worldEvents.active.map((event) => event.key),
      ),
      activeFacts: cloneDeep(
        world.grids.map((game) => game.worldEvents.active),
      ),
    });
    if (month === 36) {
      resumed = restoreWorld(
        codec.parse(codec.stringify(checkpointWorld(world))),
        "restored",
      );
      for (const seat of resumed.seats)
        command(resumed, seat.id, { kind: "ready" });
    } else if (resumed) advance(resumed, month);
  }
  return { initial, world, resumed: resumed!, reached };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

test("two real official companies reach every Load Shedding step and term end with exact checkpoint continuation", () => {
  const { world, resumed, reached } = playLoadSheddingWorld();
  expect(world.spec).toEqual({ scenarioId: 113, difficulty: "Employee" });
  expect(reached.map((point) => point.month)).toEqual([30, 36, 48, 60, 72, 84]);
  const declared = [
    "maintenance-backlog",
    "availability-step-1",
    "availability-step-2",
    "availability-step-3",
    "availability-step-4",
  ].map((id) => `story:113:load-shedding:${id}`);
  for (const [index, seat] of world.seats.entries()) {
    const game = world.grids[index];
    expect(game.scenarioId).toBe(113);
    expect(game.customScenario).toBeUndefined();
    expect(game.runIdentity).toBeUndefined(); // Co-op companies have always been unranked.
    expect(accessContextForGame(game).scenarioId).toBe(113);
    expect(scenarioRules(getScenario(113), game)!.namespace.kind).toBe(
      "official",
    );
    expect(scenarioRules(getScenario(113), game)!.seed).toBe(game.seed);
    expect(game.monthlyHistory).toHaveLength(84);
    expect(
      game.worldEvents.occurrences
        .filter((event) => declared.includes(event.key))
        .map((event) => event.key),
    ).toEqual(declared);
    expect(
      game.worldEvents.active.some((event) => declared.includes(event.key)),
    ).toBe(false);
    expect(gameObjectiveResults(game)).toEqual([]);
    expect(world.outcomes[seat.id].outcome).toBe("completed");
    const violations = new InvariantCollector();
    for (const month of game.monthlyHistory)
      checkMonth(violations, month, `${month.year}-${month.month}`);
    expect(violations.getViolations()).toEqual([]);
    const restored = resumed.grids[index];
    expect(restored.monthlyHistory).toEqual(game.monthlyHistory);
    expect(restored.facilities).toEqual(game.facilities);
    expect(restored.worldEvents).toEqual(game.worldEvents);
    expect(restored.objectiveProgress).toEqual(game.objectiveProgress);
    expect(currentTick(restored)).toEqual(currentTick(game));
  }
  expect(resumed.outcomes).toEqual(world.outcomes);
  for (const [index, point] of reached.slice(1, 5).entries()) {
    for (const active of point.active)
      expect(active).toContain(declared[index + 1]);
  }
});

const PEAKER = { name: "Natural Gas Peaker", peakW: 100e6 };
/** Per-scenario builds by seat; the reactor shutdown needs a large first seat and a small second. */
const BUILDS: Record<number, { name: string; peakW: number }[]> = {
  111: [
    { name: "Solar", peakW: 8e6 },
    { name: "Oil", peakW: 6e6 },
  ],
  110: [
    { name: "Natural Gas Peaker", peakW: 700e6 },
    { name: "Oil", peakW: 300e6 },
  ],
};
/** Both companies build one quoted generator, then answer each choice with their own seat's option. */
function playWorld(scenarioId: number) {
  const scenario = getScenario(scenarioId)!;
  loadSimData(getScenarioLocation(scenario)!);
  const world = createWorld(
    { scenarioId, difficulty: "Employee" },
    coopSeats(2),
    `world-hash-${scenarioId}`,
    "initial",
  );
  const initial = cloneDeep(world);
  const loans: { id: number; expectedBalance: number }[] = [];
  const monthEndBalances: number[] = [];
  for (const [index, seat] of world.seats.entries()) {
    const game = world.grids[index];
    if (scenarioId === 111)
      command(world, seat.id, { kind: "rate", value: 0.06 });
    const build = (BUILDS[scenarioId] ?? [PEAKER, PEAKER])[index];
    const facility = GENERATORS(
      game,
      build.peakW,
      game.timeline.map((tick) => tick.windKph),
      game.timeline.map((tick) => tick.solarIrradianceWM2),
    ).find((quote) => quote.name === build.name && quote.available)!;
    expect(facility.landCost).toBeGreaterThan(0);
    const openingCash = currentTick(game)!.cash;
    const openingFacilityIds = new Set(game.facilities.map(({ id }) => id));
    const terms = purchaseTerms(
      facility.buildCost,
      true,
      game.interestRate,
      facilityLoanMonths(facility.lifespanYears),
    );
    command(world, seat.id, {
      kind: "action",
      name: "buildFacility",
      payload: { facility, financed: true },
    });
    const builtGame = world.grids[index];
    const built = builtGame.facilities.find(
      ({ id }) => !openingFacilityIds.has(id),
    );
    expect(built).toMatchObject({
      buildCost: facility.buildCost,
      landCost: facility.landCost,
      loanAmountTotal: terms.loanAmount,
    });
    loans.push({
      id: built!.id,
      expectedBalance: loanBalanceAfterTicks(
        terms.loanAmount,
        terms.monthlyPayment,
        built!.interestRate,
        TICKS_PER_MONTH,
      ),
    });
    expect(currentTick(builtGame)!.cash).toBeCloseTo(
      openingCash - terms.amountDue,
      2,
    );
    command(world, seat.id, { kind: "ready" });
  }
  for (
    let steps = 0;
    Object.keys(world.outcomes).length < world.seats.length &&
    steps < (scenario.durationMonths + 1) * TICKS_PER_MONTH;
    steps++
  ) {
    for (const [index, seat] of world.seats.entries()) {
      const choice = world.outcomes[seat.id]
        ? undefined
        : pendingScenarioChoice(world.grids[index]);
      if (choice)
        command(world, seat.id, {
          kind: "action",
          name: "chooseScenarioResponse",
          payload: {
            decisionId: choice.id,
            optionId:
              choice.options[Math.min(index, choice.options.length - 1)].id,
          },
        });
    }
    stepWorld(world);
    // An opening project owes one month of payments even when the clock pre-rolls.
    if (steps + 1 === TICKS_PER_MONTH) {
      for (const [index, loan] of loans.entries()) {
        const project = world.grids[index].facilities.find(
          (f) => f.id === loan.id,
        );
        monthEndBalances.push(project!.loanAmountLeft);
      }
    }
  }
  expect(monthEndBalances).toHaveLength(world.seats.length);
  loans.forEach((loan, i) => {
    expect(monthEndBalances[i]).toBeCloseTo(loan.expectedBalance, 2);
  });
  return { initial, world };
}

test.each([113, 111, 110])(
  "two real official companies keep their exact World state in scenario %i",
  (scenarioId) => {
    const { initial, world } = playWorld(scenarioId);
    for (const game of initial.grids)
      expect(game.transmission).toMatchObject({
        buyingRule: "SHORTAGES",
        sellingRule: "PROFITABLE",
      });
    expect(Object.keys(world.outcomes)).toHaveLength(2);
    const { rules: _initialRules, ...initialState } = initial;
    const { rules: _finalRules, ...finalState } = world;
    expect({
      initial: digest(initialState),
      final: digest(finalState),
      outcomes: world.outcomes,
    }).toMatchSnapshot();
  },
);
