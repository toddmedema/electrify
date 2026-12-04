import { utilityAcquisitions } from "../helpers/Expansion";
import { INTERN_ONE_BUILD_PLAYS } from "./BalancePlaybooks";
import {
  baselineMeaningfulChoices,
  ECONOMICS_SCENARIOS,
  expectNoViolations,
} from "./SimulationTestHelpers";
import { runSimulation } from "./Simulator";

jest.setTimeout(120000);

describe("simulation economics", () => {
  ECONOMICS_SCENARIOS.forEach((scenario) => {
    it(`validates the investment balance playbook on Intern in "${scenario.name}"`, () => {
      const passive = runSimulation({
        scenarioId: scenario.id,
        difficulty: "Intern",
      });
      expectNoViolations(passive);
      expect(passive.meaningfulDecisionCount).toBe(
        baselineMeaningfulChoices(scenario.id, passive),
      );
      // The internal action benchmark must not change a player outcome.
      expect(passive.meaningfulDecisionCount).toBeLessThanOrEqual(1);

      const plan = INTERN_ONE_BUILD_PLAYS[scenario.id];
      const active = runSimulation({
        scenarioId: scenario.id,
        difficulty: "Intern",
        ...plan,
      });
      expectNoViolations(active);
      expect(active.meaningfulDecisionCount).toBe(
        scenario.id === 116
          ? 10
          : 1 +
              (plan.scheduledActions?.filter(({ type }) => type === "rate")
                .length ?? 0) +
              baselineMeaningfulChoices(scenario.id, active),
      );
      expect(active.builds).toHaveLength(scenario.id === 116 ? 6 : 1);
      expect(
        utilityAcquisitions({
          utilityExpansion: active.finalUtilityExpansion,
          territoryNetwork: active.finalTerritoryNetwork,
        }),
      ).toHaveLength(scenario.id === 116 ? 3 : 0);
      expect(active.meaningfulDecisionCategories).toEqual(
        scenario.id === 116 ? ["asset", "rate"] : expect.any(Array),
      );
      expect(active.outcome).toBe("completed");
    });
  });
});
