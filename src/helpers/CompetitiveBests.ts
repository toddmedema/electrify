import { scoreVersionForScenario } from "./ScoreSeason";
import type { BestScoreType } from "../Types";

export function competitiveBestKey(scenarioId: number): string {
  return `v${scoreVersionForScenario(scenarioId)}:${scenarioId}`;
}

export function competitiveBest(
  bests: Record<string, BestScoreType> | undefined,
  scenarioId: number,
): BestScoreType | undefined {
  const version = scoreVersionForScenario(scenarioId);
  const best = bests?.[competitiveBestKey(scenarioId)];
  if (best?.scoreVersion === version && Number.isFinite(best.score))
    return best;
}
