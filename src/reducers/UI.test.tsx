import reducer, {
  facilityPurchased,
  acknowledgeFacilityArrival,
  delta,
  snackbarOpen,
  showFastForwardBlackouts,
} from "./UI";

it("keeps a pending data center guide through loading and clears it between runs", () => {
  const requested = reducer(
    undefined,
    delta({ dataCenterGuideRequested: true }),
  );
  for (const type of ["game/initGame", "game/loaded"]) {
    expect(reducer(requested, { type }).dataCenterGuideRequested).toBe(true);
  }
  for (const type of [
    "game/quit",
    "game/start",
    "game/resume",
    "game/launchRun",
  ]) {
    expect(
      reducer(requested, { type }).dataCenterGuideRequested,
    ).toBeUndefined();
  }
});

it("consumes only the matching purchase and clears arrivals between runs", () => {
  const purchased = reducer(undefined, facilityPurchased(7));
  expect(purchased.selectedFacilityId).toBeNull();
  expect(purchased.arrivingFacilityId).toBe(7);
  expect(
    reducer(purchased, acknowledgeFacilityArrival(6)).arrivingFacilityId,
  ).toBe(7);
  expect(
    reducer(purchased, acknowledgeFacilityArrival(7)).arrivingFacilityId,
  ).toBeUndefined();
  for (const type of [
    "game/quit",
    "game/start",
    "game/resume",
    "game/loaded",
    "game/initGame",
  ]) {
    expect(reducer(purchased, { type }).arrivingFacilityId).toBeUndefined();
  }
});

it("clears a run-owned notice and its fast-forward evidence when the run is replaced", () => {
  const previousRun = reducer(
    undefined,
    showFastForwardBlackouts({
      count: 2,
      firstShortfallW: 20e6,
      peakShortfallW: 24e6,
      ongoing: false,
    }),
  );
  const notice = reducer(
    previousRun,
    snackbarOpen({
      open: true,
      message: "Paused: Freeze warning",
      timeout: 6000,
      actionLabel: "View events",
      keepsSlot: true,
      runId: 0,
    }),
  );
  expect(notice.snackbar.keepsSlot).toBe(true);
  const replacement = reducer(notice, { type: "game/resume" });
  expect(replacement.snackbar.open).toBe(false);
  expect(replacement.fastForwardBlackouts).toBeUndefined();
});
