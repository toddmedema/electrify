import type { ScenarioType } from "../Types";
import { getScenario } from "../data/Scenarios";

/** A mod plays in co-op when the scenario it is based on does. */
export const supportsCoopBaseScenario = (baseScenarioId: number) => {
  const base = getScenario(baseScenarioId);
  return !base || supportsCoopScenario(base);
};

/** Co-op supports ordinary grids. Acquisitions and inherited contracts are single-player. */
export function supportsCoopScenario(
  scenario: Pick<ScenarioType, "tutorialSteps" | "utilityMarket">,
): boolean {
  return !scenario.tutorialSteps && !scenario.utilityMarket;
}
