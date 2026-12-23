export function initialScoreVersionForScenario(scenarioId: number): number;
export function scoreVersionForScenario(scenarioId: number): number;
export function isSupportedScoreVersion(
  scenarioId: number,
  version: unknown,
): version is number | undefined;
export function scoreVersionFromStart(
  scenarioId: number,
  started: unknown,
): number | undefined;
export function scoreSeasonReleaseMarker(
  scenarioId: number,
  version: number,
): string | undefined;
export function scoreSeasonReleaseMarkers(): string[];
