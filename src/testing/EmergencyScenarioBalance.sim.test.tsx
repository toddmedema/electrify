import { currentTick } from "../helpers/GameSelectors";
import { projectMission } from "../helpers/MissionProjection";
import { selectProjection } from "../helpers/Projection";
import { INTERN_ONE_BUILD_PLAYS } from "./BalancePlaybooks";
import { expectNoViolations } from "./SimulationTestHelpers";
import { createGame, runSimulation } from "./Simulator";

jest.setTimeout(120_000);

test.each([107, 108, 111, 113, 114, 115])(
  "scenario %i requires preparation and is winnable on Easy",
  (scenarioId) => {
    const options = { scenarioId, difficulty: "Employee" } as const;
    const passive = runSimulation(options);
    const prepared = runSimulation({
      ...options,
      ...INTERN_ONE_BUILD_PLAYS[scenarioId],
    });
    expectNoViolations(passive);
    expectNoViolations(prepared);
    expect(passive.outcome).toBe("fired");
    expect(prepared.outcome).toBe("completed");
  },
);

test.each([1, 7, 12345])(
  "Load Shedding projects a shortage and requires a response on Easy (seed %i)",
  (seed) => {
    const options = { scenarioId: 113, difficulty: "Employee", seed } as const;
    const game = createGame(options);
    const forecast = projectMission(
      game,
      selectProjection(game, currentTick(game)!),
    );
    expect(forecast.status).toBe("loss");
    expect(forecast.requirements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "emergency-reliability",
          status: "at-risk",
          required: true,
        }),
      ]),
    );
    const passive = runSimulation(options);
    expect(passive.meaningfulDecisionCount).toBe(0);
    expect(passive.outcome).toBe("fired");
  },
);
