import type { FastForwardBlackoutSummary } from "../Types";

/** Shared so the blackout toast and its all-clear can recognize and replace each other. */
export const BLACKOUT_TOAST_PREFIX = "Blackout:";
export const BLACKOUT_OVER_TOAST = "Blackout over.";

export interface BlackoutBatch {
  count: number;
  firstShortfallW?: number;
  firstAlreadyOngoing?: boolean;
  peakShortfallW: number;
  ongoing: boolean;
}

export function createBlackoutBatch(ongoing = false): BlackoutBatch {
  return { count: 0, peakShortfallW: 0, ongoing };
}

/** Returns whether the grouped notice handles this tick's shortage or recovery. */
export function observeFastForwardBlackout(
  batch: BlackoutBatch | undefined,
  shortfallW: number,
  wasInBlackout: boolean,
) {
  if (!batch) return false;
  const capturedOutage = batch.ongoing;
  batch.ongoing = shortfallW > 0;
  if (shortfallW > 0) {
    if (batch.firstShortfallW === undefined) {
      batch.firstShortfallW = shortfallW;
      batch.firstAlreadyOngoing = wasInBlackout;
    }
    if (!wasInBlackout) batch.count++;
    batch.peakShortfallW = Math.max(batch.peakShortfallW, shortfallW);
  }
  return batch.ongoing || capturedOutage;
}

export function summarizeFastForwardBlackouts(
  previous: FastForwardBlackoutSummary | undefined,
  batch: BlackoutBatch,
): FastForwardBlackoutSummary | undefined {
  if (!previous) {
    return batch.firstShortfallW === undefined
      ? undefined
      : {
          count: batch.count + Number(!!batch.firstAlreadyOngoing),
          firstShortfallW: batch.firstShortfallW,
          peakShortfallW: batch.peakShortfallW,
          ongoing: batch.ongoing,
        };
  }
  const peakShortfallW = Math.max(
    previous.peakShortfallW,
    batch.peakShortfallW,
  );
  if (
    !batch.count &&
    peakShortfallW === previous.peakShortfallW &&
    batch.ongoing === previous.ongoing
  )
    return previous;
  return {
    ...previous,
    count: previous.count + batch.count,
    peakShortfallW,
    ongoing: batch.ongoing,
  };
}
