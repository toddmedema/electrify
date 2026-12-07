import { isUtilityExpansionScenario } from "../helpers/ExpansionContext";
import type { ScenarioType } from "../Types";

/** Co-op supports ordinary grids. The Valley's acquisition board is single-player. */
export function supportsCoopScenario(
  scenario: Pick<ScenarioType, "id" | "mod" | "tutorialSteps">,
): boolean {
  return !scenario.tutorialSteps && !isUtilityExpansionScenario(scenario);
}
