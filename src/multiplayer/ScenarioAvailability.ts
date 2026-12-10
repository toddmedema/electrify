import type { ScenarioType } from "../Types";

/** Co-op supports ordinary grids. Acquisitions and inherited contracts are single-player. */
export function supportsCoopScenario(
  scenario: Pick<ScenarioType, "tutorialSteps" | "utilityMarket">,
): boolean {
  return !scenario.tutorialSteps && !scenario.utilityMarket;
}
