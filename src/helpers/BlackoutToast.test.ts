import {
  BLACKOUT_OVER_TOAST,
  BLACKOUT_TOAST_PREFIX,
  blackoutToastCanShow,
  captureFastForwardBlackouts,
  observeFastForwardBlackout,
  summarizeFastForwardBlackouts,
} from "./BlackoutToast";

const started = `${BLACKOUT_TOAST_PREFIX} 31MW short.`;

it("replaces a shown or held blackout toast when the blackout ends", () => {
  expect(blackoutToastCanShow({ open: true, message: started })).toBe(true);
});

it("replaces a shown or held all-clear when a new blackout starts", () => {
  expect(
    blackoutToastCanShow({ open: true, message: BLACKOUT_OVER_TOAST }),
  ).toBe(true);
});

it("still yields to an unrelated toast, and shows when nothing is open", () => {
  expect(blackoutToastCanShow({ open: true, message: "Paused Coal" })).toBe(
    false,
  );
  expect(blackoutToastCanShow({ open: false, message: "" })).toBe(true);
});

it("keeps the first shortage and counts each outage while measuring the peak across all its ticks", () => {
  const { batch } = captureFastForwardBlackouts(() => {
    observeFastForwardBlackout(32e6, false);
    observeFastForwardBlackout(54e6, true);
    observeFastForwardBlackout(0, true);
    observeFastForwardBlackout(27e6, false);
  });
  const summary = summarizeFastForwardBlackouts(undefined, batch);
  expect(summary).toEqual({
    count: 2,
    firstShortfallW: 32e6,
    peakShortfallW: 54e6,
    ongoing: true,
  });
  const { batch: recovered } = captureFastForwardBlackouts(() => {
    observeFastForwardBlackout(68e6, true);
    observeFastForwardBlackout(0, true);
  });
  expect(summarizeFastForwardBlackouts(summary, recovered)).toEqual({
    count: 2,
    firstShortfallW: 32e6,
    peakShortfallW: 68e6,
    ongoing: false,
  });
  expect(observeFastForwardBlackout(20e6, false)).toBe(false);
});

it("reports an outage already underway when fast-forward starts and honors dismissal within that burst", () => {
  const { batch } = captureFastForwardBlackouts(() => {
    observeFastForwardBlackout(25e6, true);
    observeFastForwardBlackout(0, true);
    observeFastForwardBlackout(28e6, false);
  });
  const summary = summarizeFastForwardBlackouts(undefined, batch)!;
  expect(summary.count).toBe(2);
  const { batch: later } = captureFastForwardBlackouts(() => {
    observeFastForwardBlackout(0, true);
    observeFastForwardBlackout(40e6, false);
  });
  expect(
    summarizeFastForwardBlackouts({ ...summary, dismissed: true }, later),
  ).toMatchObject({ count: 3, firstShortfallW: 25e6, dismissed: true });
  expect(summarizeFastForwardBlackouts(undefined, later)).toEqual({
    count: 1,
    firstShortfallW: 40e6,
    peakShortfallW: 40e6,
    ongoing: true,
  });
});

it("leaves a recovery-only first batch to the original blackout notification", () => {
  const captureRecovery = (ongoing: boolean) =>
    captureFastForwardBlackouts(
      () => observeFastForwardBlackout(0, true),
      ongoing,
    );
  const firstBatch = captureRecovery(false);
  expect(firstBatch.result).toBe(false);
  expect(
    summarizeFastForwardBlackouts(undefined, firstBatch.batch),
  ).toBeUndefined();

  const previous = {
    count: 1,
    firstShortfallW: 31e6,
    peakShortfallW: 45e6,
    ongoing: true,
  };
  const laterBatch = captureRecovery(true);
  expect(laterBatch.result).toBe(true);
  expect(summarizeFastForwardBlackouts(previous, laterBatch.batch)).toEqual({
    ...previous,
    ongoing: false,
  });
});
