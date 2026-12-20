import {
  competitiveBest as cutoverBest,
  competitiveBestKey as cutoverBestKey,
} from "./Scoring";
import {
  initialScoreVersionForScenario,
  scoreVersionForScenario,
} from "./ScoreSeason";
import type { BestScoreType } from "../Types";

export function competitiveBestKey(scenarioId: number): string {
  const version = scoreVersionForScenario(scenarioId);
  return version === initialScoreVersionForScenario(scenarioId)
    ? cutoverBestKey(scenarioId)
    : `v${version}:${scenarioId}`;
}

export function competitiveBest(
  bests: Record<string, BestScoreType> | undefined,
  scenarioId: number,
): BestScoreType | undefined {
  const version = scoreVersionForScenario(scenarioId);
  if (version === initialScoreVersionForScenario(scenarioId))
    return cutoverBest(bests, scenarioId);
  const best = bests?.[competitiveBestKey(scenarioId)];
  if (best?.scoreVersion === version && Number.isFinite(best.score))
    return best;
}
