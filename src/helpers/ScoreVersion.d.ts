export function scoreVersionForScenario(scenarioId: number): 2 | 3;
export function isSupportedScoreVersion(
  scenarioId: number,
  version: unknown,
): version is 1 | 2 | 3 | undefined;
