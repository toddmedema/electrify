import { createForecastDataLoader } from "./ForecastData";
import { DIFFICULTY_IDS } from "../Constants";
import { getScenarioLocation } from "../helpers/Locations";
import {
  calculateScenarioStartingPeak,
  ScenarioStartingPeakResponse,
} from "../helpers/ScenarioStartingPeakCalculation";
import type { DifficultyType, ScenarioType } from "../Types";

const loadData = createForecastDataLoader();
const worker = globalThis as unknown as Worker;
worker.onmessage = async ({
  data,
}: MessageEvent<{ scenario: ScenarioType }>) => {
  try {
    const location = getScenarioLocation(data.scenario);
    if (!location) throw new Error("The scenario has no playable location.");
    await loadData(location);
    const peaks = {} as Record<DifficultyType, number>;
    for (const difficulty of DIFFICULTY_IDS) {
      const peak = calculateScenarioStartingPeak(
        data.scenario,
        difficulty,
        data.scenario.seed ?? 0,
      );
      if (peak === undefined)
        throw new Error(
          "The scenario's starting peak could not be calculated.",
        );
      peaks[difficulty] = peak;
    }
    worker.postMessage({ peaks } satisfies ScenarioStartingPeakResponse);
  } catch (error) {
    worker.postMessage({
      error:
        error instanceof Error
          ? error.message
          : "The scenario's data could not be prepared.",
    } satisfies ScenarioStartingPeakResponse);
  }
};
