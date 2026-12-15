import { createCustomGameForecastWorker } from "../../helpers/CustomGameForecastClient";
import {
  CustomGameForecastRequest,
  CustomGameForecastResponse,
  YearOneOutlook,
  firstYearRequirement,
} from "../../helpers/CustomGameForecast";
import type { DifficultyType, ScenarioType } from "../../Types";
import {
  useWorkerRequest,
  type WorkerRequestOptions,
} from "./useWorkerRequest";
import type { FirstYearStatus } from "./CoopBrowseBar";

/** The setup one first-year forecast covers. */
export interface FirstYearForecastJob {
  scenario: ScenarioType;
  difficulty: DifficultyType;
  seed: number;
}

const FIRST_YEAR_FORECAST_WORKER: WorkerRequestOptions<
  CustomGameForecastResponse,
  YearOneOutlook
> = {
  createWorker: () => createCustomGameForecastWorker(),
  debounceMs: 250,
  reuseWorker: true,
  read: (data: CustomGameForecastResponse) =>
    "outlook" in data ? { result: data.outlook } : undefined,
};

/**
 * The viewer's first-year outlook for a setup every seat plays, as the co-op bar and Ready gate
 * read it: a forecast that is still running holds Ready, a forecast that cannot be made does
 * not, and a finished forecast sets the bar against the difficulty's requirement.
 */
export function useFirstYearOutlook(
  job: FirstYearForecastJob | undefined,
): FirstYearStatus | undefined {
  const request = useWorkerRequest<
    CustomGameForecastRequest,
    CustomGameForecastResponse,
    YearOneOutlook
  >(
    job
      ? {
          key: [job.scenario.id, job.difficulty, job.seed].join(":"),
          // Identity catches in-place edits the key cannot name.
          scope: job.scenario,
          message: (requestId: number): CustomGameForecastRequest => ({
            requestId,
            scenario: job.scenario,
            difficulty: job.difficulty,
            seed: job.seed,
          }),
        }
      : undefined,
    FIRST_YEAR_FORECAST_WORKER,
  );
  if (!job) return undefined;
  if (request.status === "ready")
    return {
      status: "ready",
      served: request.result.demandServed,
      required: firstYearRequirement(job.difficulty),
    };
  if (request.status === "error") return { status: "unavailable" };
  return { status: "loading" };
}

/**
 * May this player mark Ready? A forecast that is still running must settle first; one that
 * cannot be made cannot verify, so it does not hold the button.
 */
export function firstYearReadyAllowed(
  firstYear: FirstYearStatus | undefined,
): boolean {
  if (!firstYear || firstYear.status === "unavailable") return true;
  if (firstYear.status === "loading") return false;
  return firstYear.served >= firstYear.required;
}
