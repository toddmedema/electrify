export function initialScoreVersionForScenario(scenarioId: number): number;
export function scoreVersionForScenario(scenarioId: number): number;
export function isSupportedScoreVersion(
  scenarioId: number,
  version: unknown,
): version is number | undefined;
