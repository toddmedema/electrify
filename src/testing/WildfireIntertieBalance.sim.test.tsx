import cloneDeep from "lodash.clonedeep";
import * as authoredWildfire from "../helpers/AuthoredWildfire";
import { parseSave, serializeSave } from "../SaveGame";
import { runMonths } from "./SimulationTestHelpers";
import { createGame, runSimulation } from "./Simulator";
import { expectNoViolations } from "./SimulationTestHelpers";
jest.setTimeout(120000);

it.each(["Intern", "CEO"] as const)(
  "wildfire shortages improve with distinct local supply plans on %s",
  (difficulty) => {
    for (const seed of [12345, 1, 7]) {
      const play = (name?: string, peakW?: number) =>
        runSimulation({
          scenarioId: 111,
          difficulty,
          seed,
          ...(name
            ? { initialBuild: { name, peakW: peakW!, financed: true } }
            : {}),
        });
      const neglected = play();
      expectNoViolations(neglected);
      expect(neglected.outcome).toBe("completed");
      const shortage = (result: typeof neglected) =>
        result.months
          .filter((month) => month.year === 2025 && month.month <= 2)
          .reduce(
            (total, month) =>
              total + Math.max(0, month.demandWh - month.supplyWh),
            0,
          );
      expect(shortage(neglected)).toBeGreaterThan(0);
      for (const [name, peakW] of [
        ["Natural Gas Peaker", 20e6],
        ["Natural Gas CC", 30e6],
      ] as const) {
        const prepared = play(name, peakW);
        expectNoViolations(prepared);
        expect(prepared.outcome).toBe("completed");
        expect(shortage(prepared)).toBeLessThan(shortage(neglected));
      }
      const upgrades = runSimulation({
        scenarioId: 111,
        difficulty,
        seed,
        scheduledActions: [0, 12, 24].map((month) => ({
          month,
          type: "intertie-upgrade",
          corridorId: "california-north",
          financed: true,
        })),
      });
      expectNoViolations(upgrades);
      expect(shortage(upgrades)).toBeGreaterThan(0);
    }
  },
);

// Seeds whose starting fleet stands on the map fire's path (a plant on a burning tile is cut).
it.each(["Intern", "CEO"] as const)(
  "a plant caught by the map fire costs output but never the run on %s",
  (difficulty) => {
    for (const seed of [1, 5, 10]) {
      const play = (name?: string, peakW?: number) =>
        runSimulation({
          scenarioId: 111,
          difficulty,
          seed,
          ...(name
            ? { initialBuild: { name, peakW: peakW!, financed: true } }
            : {}),
        });
      const shortage = (result: ReturnType<typeof play>) =>
        result.months
          .filter((month) => month.year === 2025 && month.month <= 2)
          .reduce(
            (total, month) =>
              total + Math.max(0, month.demandWh - month.supplyWh),
            0,
          );
      const neglected = play();
      const prepared = play("Natural Gas Peaker", 20e6);
      const spared = jest
        .spyOn(authoredWildfire, "authoredWildfireContacts")
        .mockReturnValue([]);
      const withoutDamage = play();
      spared.mockRestore();
      for (const result of [neglected, prepared]) {
        expectNoViolations(result);
        expect(result.outcome).toBe("completed");
      }
      // The fire hit a plant, so the shortage grows, but preparing still beats neglecting.
      expect(shortage(neglected)).toBeGreaterThan(shortage(withoutDamage));
      expect(shortage(neglected)).toBeLessThan(shortage(withoutDamage) * 1.25);
      expect(shortage(prepared)).toBeLessThan(shortage(neglected));
    }
  },
);

it("preserves the outage and its restoration across save continuation", () => {
  const game = createGame({
    scenarioId: 111,
    difficulty: "CEO",
    seed: 7,
    initialBuild: { name: "Natural Gas CC", peakW: 30e6, financed: true },
  });
  runMonths(game, 37);
  const resumed = cloneDeep(parseSave(serializeSave(game))!.game);
  runMonths(game, 2);
  runMonths(resumed, 2);
  expect(resumed.monthlyHistory).toEqual(game.monthlyHistory);
  expect(resumed.worldEvents).toEqual(game.worldEvents);
});
