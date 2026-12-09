import {
  createBlackoutBatch,
  observeFastForwardBlackout,
  summarizeFastForwardBlackouts,
} from "./BlackoutToast";

it("keeps the first shortage and counts each outage while measuring the peak across all its ticks", () => {
  const batch = createBlackoutBatch();
  observeFastForwardBlackout(batch, 32e6, false);
  observeFastForwardBlackout(batch, 54e6, true);
  observeFastForwardBlackout(batch, 0, true);
  observeFastForwardBlackout(batch, 27e6, false);
  const summary = summarizeFastForwardBlackouts(undefined, batch);
  expect(summary).toEqual({
    count: 2,
    firstShortfallW: 32e6,
    peakShortfallW: 54e6,
    ongoing: true,
  });
  const recovered = createBlackoutBatch();
  observeFastForwardBlackout(recovered, 68e6, true);
  observeFastForwardBlackout(recovered, 0, true);
  expect(summarizeFastForwardBlackouts(summary, recovered)).toEqual({
    count: 2,
    firstShortfallW: 32e6,
    peakShortfallW: 68e6,
    ongoing: false,
  });
  expect(observeFastForwardBlackout(undefined, 20e6, false)).toBe(false);
});

it("reports an outage already underway when fast-forward starts and updates the same burst", () => {
  const batch = createBlackoutBatch();
  observeFastForwardBlackout(batch, 25e6, true);
  observeFastForwardBlackout(batch, 0, true);
  observeFastForwardBlackout(batch, 28e6, false);
  const summary = summarizeFastForwardBlackouts(undefined, batch)!;
  expect(summary.count).toBe(2);
  const later = createBlackoutBatch();
  observeFastForwardBlackout(later, 0, true);
  observeFastForwardBlackout(later, 40e6, false);
  expect(summarizeFastForwardBlackouts(summary, later)).toMatchObject({
    count: 3,
    firstShortfallW: 25e6,
  });
  expect(summarizeFastForwardBlackouts(undefined, later)).toEqual({
    count: 1,
    firstShortfallW: 40e6,
    peakShortfallW: 40e6,
    ongoing: true,
  });
});

it("leaves a recovery-only first batch to the original blackout notification", () => {
  const first = createBlackoutBatch();
  expect(observeFastForwardBlackout(first, 0, true)).toBe(false);
  expect(summarizeFastForwardBlackouts(undefined, first)).toBeUndefined();

  const previous = {
    count: 1,
    firstShortfallW: 31e6,
    peakShortfallW: 45e6,
    ongoing: true,
  };
  const later = createBlackoutBatch(true);
  expect(observeFastForwardBlackout(later, 0, true)).toBe(true);
  expect(summarizeFastForwardBlackouts(previous, later)).toEqual({
    ...previous,
    ongoing: false,
  });
});
