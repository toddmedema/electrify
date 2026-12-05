import type { FastForwardBlackoutSummary } from "../Types";

/** Shared so the blackout toast and its all-clear can recognize and replace each other. */
export const BLACKOUT_TOAST_PREFIX = "Blackout:";
export const BLACKOUT_OVER_TOAST = "Blackout over.";

export function isBlackoutToast(message: string): boolean {
  return (
    message.startsWith(BLACKOUT_TOAST_PREFIX) || message === BLACKOUT_OVER_TOAST
  );
}

/**
 * A blackout change yields only to an unrelated toast, such as an Undo it must not steal. A
 * blackout toast it supersedes is replaced, shown or held, so neither one can go stale.
 */
export function blackoutToastCanShow(snackbar: {
  open: boolean;
  message: string;
}): boolean {
  return !snackbar.open || isBlackoutToast(snackbar.message);
}

interface BlackoutBatch {
  count: number;
  firstShortfallW?: number;
  firstAlreadyOngoing?: boolean;
  peakShortfallW: number;
  ongoing: boolean;
}

// The live store captures a batch before month rollover can replace its settled frames.
let liveBatch: BlackoutBatch | undefined;

export function captureFastForwardBlackouts<T>(
  advance: () => T,
  ongoing = false,
) {
  const previous = liveBatch;
  const batch: BlackoutBatch = { count: 0, peakShortfallW: 0, ongoing };
  liveBatch = batch;
  try {
    return { result: advance(), batch };
  } finally {
    liveBatch = previous;
  }
}

/** Returns whether the grouped notice handles this tick's shortage or recovery. */
export function observeFastForwardBlackout(
  shortfallW: number,
  wasInBlackout: boolean,
) {
  if (!liveBatch) return false;
  const capturedOutage = liveBatch.ongoing;
  liveBatch.ongoing = shortfallW > 0;
  if (shortfallW > 0) {
    if (liveBatch.firstShortfallW === undefined) {
      liveBatch.firstShortfallW = shortfallW;
      liveBatch.firstAlreadyOngoing = wasInBlackout;
    }
    if (!wasInBlackout) liveBatch.count++;
    liveBatch.peakShortfallW = Math.max(liveBatch.peakShortfallW, shortfallW);
  }
  return liveBatch.ongoing || capturedOutage;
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
