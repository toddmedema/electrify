import { DIFFICULTY_IDS } from "../Constants";
import { CHERNOBYL_SCENARIO_ID } from "../data/ChernobylScenario";
import { LEGACY_CAMPAIGN_ID } from "../data/LegacyCampaign";
import { getScenario, SCENARIOS } from "../data/Scenarios";
import { currentTick } from "../helpers/GameSelectors";
import { projectMission } from "../helpers/MissionProjection";
import { selectProjection } from "../helpers/Projection";
import {
  INTERN_ONE_BUILD_PLAYS,
  STANDARD_BALANCE_PLAYS,
} from "./BalancePlaybooks";
import { expectNoViolations } from "./SimulationTestHelpers";
import { createGame, runSimulation } from "./Simulator";

jest.setTimeout(120_000);

const officialMissions = [
  ...SCENARIOS.filter(({ tutorialSteps }) => !tutorialSteps),
  getScenario(LEGACY_CAMPAIGN_ID)!,
];
const difficulties = DIFFICULTY_IDS.filter(
  (difficulty) => difficulty !== "Intern",
);

describe.each(difficulties)("official openings on %s", (difficulty) => {
  test.each(officialMissions)("$name loses without intervention", ({ id }) => {
    const result = runSimulation({ scenarioId: id, difficulty });
    expectNoViolations(result);
    expect(result.outcome).not.toBe("completed");
  });

  test.each([108, 110, 111, 113, 115, CHERNOBYL_SCENARIO_ID])(
    "scenario %i also loses without intervention on alternate seeds",
    (scenarioId) => {
      for (const seed of [1, 7, 42]) {
        const result = runSimulation({ scenarioId, difficulty, seed });
        expectNoViolations(result);
        expect([seed, result.outcome]).not.toEqual([seed, "completed"]);
      }
    },
  );

  test.each([107, 108, 110, 111, 113, 115, CHERNOBYL_SCENARIO_ID])(
    "scenario %i can win with preparation",
    (scenarioId) => {
      const plan =
        scenarioId === CHERNOBYL_SCENARIO_ID
          ? { dollarsPerkWh: 0.06 }
          : difficulty === "CEO"
            ? STANDARD_BALANCE_PLAYS[scenarioId]
            : INTERN_ONE_BUILD_PLAYS[scenarioId];
      const result = runSimulation({ scenarioId, difficulty, ...plan });
      expectNoViolations(result);
      expect(result.outcome).toBe("completed");
    },
  );
});

test.each([1, 7, 12345])(
  "Easy Load Shedding projects chronic blackouts at the opening (seed %i)",
  (seed) => {
    const game = createGame({ scenarioId: 113, difficulty: "Employee", seed });
    const outlook = projectMission(
      game,
      selectProjection(game, currentTick(game)!),
    );
    expect(outlook.status).toBe("loss");
    expect(outlook.requirements).toContainEqual(
      expect.objectContaining({ id: "survival", status: "at-risk" }),
    );
  },
);
