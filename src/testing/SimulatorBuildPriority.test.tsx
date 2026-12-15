import { createGame, runSimulation } from "./Simulator";
import { getScenario } from "../data/Scenarios";
import { currentTick } from "../helpers/GameSelectors";
import { regionalConnectionQuotes } from "../helpers/RegionalConnections";
import gameReducer from "../reducers/Game";
import { acquireTile } from "../reducers/GameActions";
import type { InitialBuildType } from "./Simulator";

const oil: InitialBuildType = { name: "Oil", peakW: 50e6, financed: true };

test("reserve purchases go behind the inherited fleet through dispatch actions", () => {
  const normal = createGame({ scenarioId: 106, initialBuild: oil });
  const explicitDefault = createGame({
    scenarioId: 106,
    initialBuild: { ...oil, priority: "default" },
  });
  const reserve = createGame({
    scenarioId: 106,
    initialBuild: { ...oil, priority: "reserve" },
  });
  expect(normal.facilities.map(({ id }) => id)).toEqual([3, 1, 2]);
  expect(explicitDefault).toEqual(normal);
  expect(reserve.facilities.map(({ id }) => id)).toEqual([1, 2, 3]);
  expect(reserve.facilities.find(({ id }) => id === 3)).toMatchObject({
    loanAmountLeft: expect.any(Number),
    yearsToBuildLeft: expect.any(Number),
  });
  expect(
    reserve.facilities.find(({ id }) => id === 3)!.loanAmountLeft,
  ).toBeGreaterThan(0);
  expect(
    reserve.facilities.find(({ id }) => id === 3)!.yearsToBuildLeft,
  ).toBeGreaterThan(0);
});

test("a rejected reserve cash purchase never reorders an existing asset", () => {
  const before = createGame({ scenarioId: 106 });
  const rejected = createGame({
    scenarioId: 106,
    initialBuild: {
      name: "Oil",
      peakW: 100000e6,
      financed: false,
      priority: "reserve",
    },
  });
  expect(rejected.facilities).toEqual(before.facilities);
});

test("the public simulation API rejects an unknown build priority", () => {
  expect(() =>
    createGame({
      scenarioId: 106,
      initialBuild: {
        ...oil,
        priority: "cheat" as InitialBuildType["priority"],
      },
    }),
  ).toThrow("Build priority must be default or reserve");
});

test("scheduled reserve orders use the same placement contract", () => {
  const result = runSimulation({
    scenarioId: 106,
    months: 1,
    scheduledActions: [
      { month: 0, type: "build", build: { ...oil, priority: "reserve" } },
    ],
  });
  expect(result.violations).toEqual([]);
  expect(result.builds).toHaveLength(1);
  expect(result.finalFacilities.map(({ id }) => id)).toEqual([1, 2, 3]);
});

test("a rejected later connection order cannot pass because an earlier one was purchased", () => {
  const options = {
    scenarioId: 116,
    scenario: { ...getScenario(116)!, cash: 1e9 },
    months: 1,
  };
  const before = createGame(options);
  const [first, second] = [...regionalConnectionQuotes(before).values()].sort(
    (a, b) => a.price - b.price,
  );
  options.scenario.cash = first.price;
  currentTick(before)!.cash = first.price;
  const paid = gameReducer(
    before,
    acquireTile({ tileId: first.tileId, quoteKey: first.quoteKey }),
  );
  expect(paid.regionalConnections).toEqual([
    {
      tileId: first.tileId,
      minute: before.date.minute,
      price: first.price,
      connectionDistance: first.connectionDistance,
      connectionMinute: first.connectionMinute,
    },
  ]);
  expect(currentTick(paid)!.cash).toBe(options.scenario.cash - first.price);
  const next = regionalConnectionQuotes(paid).get(second.tileId)!;
  expect(next).toBeDefined();
  expect(currentTick(paid)!.cash).toBeLessThan(next.price);
  expect(
    gameReducer(
      paid,
      acquireTile({ tileId: next.tileId, quoteKey: next.quoteKey }),
    ),
  ).toEqual(paid);

  const tile = (tileId: typeof first.tileId) =>
    ({ month: 0, type: "tile", tileId }) as const;
  expect(() =>
    runSimulation({ ...options, scheduledActions: [tile(first.tileId)] }),
  ).not.toThrow();
  expect(() =>
    runSimulation({
      ...options,
      scheduledActions: [tile(first.tileId), tile(second.tileId)],
    }),
  ).toThrow("Connection rejected");
});
