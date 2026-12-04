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
          endOnDecidedObjective: false,
          ...(name
            ? { initialBuild: { name, peakW: peakW!, financed: true } }
            : {}),
        });
      const neglected = play();
      expectNoViolations(neglected);
      expect(neglected.outcome).toBe("fired");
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
        endOnDecidedObjective: false,
        scheduledActions: [0, 12, 24].map((month) => ({
          month,
          type: "intertie-upgrade",
          corridorId: "california-north",
          financed: true,
        })),
      });
      expectNoViolations(upgrades);
      expect(upgrades.outcome).toBe("fired");
      expect(shortage(upgrades)).toBeGreaterThan(0);
    }
  },
);

const play = (
  difficulty: "Intern" | "CEO",
  seed: number,
  name?: string,
  peakW?: number,
) =>
  runSimulation({
    scenarioId: 111,
    difficulty,
    seed,
    endOnDecidedObjective: false,
    ...(name ? { initialBuild: { name, peakW: peakW!, financed: true } } : {}),
  });
const outageShortage = (result: ReturnType<typeof play>) =>
  result.months
    .filter((month) => month.year === 2025 && month.month <= 2)
    .reduce(
      (total, month) => total + Math.max(0, month.demandWh - month.supplyWh),
      0,
    );
const withoutFireDamage = <T,>(run: () => T): T => {
  const spared = jest
    .spyOn(authoredWildfire, "authoredWildfireContacts")
    .mockReturnValue([]);
  try {
    return run();
  } finally {
    spared.mockRestore();
  }
};

// The opening fleet is placed by the seed, so a fire on its tile would be luck, not a choice.
// These seeds put one of its plants on a burning tile, and the run is exactly the same.
it.each(["Intern", "CEO"] as const)(
  "the map fire never cuts the opening fleet on %s",
  (difficulty) => {
    for (const seed of [1, 5, 10]) {
      const neglected = play(difficulty, seed);
      expectNoViolations(neglected);
      expect(neglected.outcome).toBe("fired");
      const undamaged = withoutFireDamage(() => play(difficulty, seed));
      expect(outageShortage(neglected)).toBeGreaterThan(0);
      expect(outageShortage(neglected)).toBe(outageShortage(undamaged));
    }
  },
);

// A plant built without choosing a tile is placed by the seed, exactly like the opening fleet.
// On these seeds that position is on the fire's path, and a solar plant (the plan a cut could
// hurt) is exactly as productive as with the fire's damage switched off: nothing the player did
// put it there. Preparing still beats neglecting. A plant the player sites on a burning tile is
// cut, and `reducers/AuthoredWildfire.test.ts` covers that case.
it.each(["Intern", "CEO"] as const)(
  "a plant built without choosing a tile is never cut by the map fire on %s",
  (difficulty) => {
    for (const seed of [6, 11, 20]) {
      const neglected = play(difficulty, seed);
      const prepared = play(difficulty, seed, "Solar", 20e6);
      const undamaged = withoutFireDamage(() =>
        play(difficulty, seed, "Solar", 20e6),
      );
      for (const result of [neglected, prepared, undamaged]) {
        expectNoViolations(result);
      }
      expect(neglected.outcome).toBe("fired");
      expect(prepared.outcome).toBe(undamaged.outcome);
      expect(outageShortage(prepared)).toBe(outageShortage(undamaged));
      expect(outageShortage(prepared)).toBeLessThan(outageShortage(neglected));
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
