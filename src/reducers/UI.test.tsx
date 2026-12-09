import reducer, {
  facilityPurchased,
  acknowledgeFacilityArrival,
  delta,
  snackbarOpen,
  snackbarClose,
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

function openNotice(
  message: string,
  options: Partial<import("../Types").SnackbarType> = {},
) {
  return snackbarOpen({ open: true, message, timeout: 6000, ...options });
}

it("keeps regular news behind Undo and a pause explanation and advances in order", () => {
  const queued = [
    openNotice("Blackout history", { routine: true, group: "blackouts" }),
    openNotice("Paused Wind", { actionLabel: "Undo", group: "facility:1" }),
    openNotice("Paused Coal", { actionLabel: "Undo", group: "facility:2" }),
    openNotice("Paused: A storm arrived", {
      keepsSlot: true,
      group: "event-pause",
    }),
    openNotice("Construction started"),
  ].reduce(
    (ui, action) => reducer(ui, action),
    reducer(undefined, { type: "init" }),
  );

  let state = queued;
  for (const message of [
    "Paused Wind",
    "Paused Coal",
    "Paused: A storm arrived",
    "Construction started",
    "Blackout history",
  ]) {
    expect(state.snackbar.message).toBe(message);
    const dismiss = snackbarClose(state.snackbar.id);
    state = reducer(state, dismiss);
    // A timer or swipe callback from the old card can arrive after it has closed.
    expect(reducer(state, dismiss)).toBe(state);
  }
  expect(state.snackbar.open).toBe(false);
});

it("replaces the pending state of the same operation and preserves unrelated feedback", () => {
  const feedback = reducer(undefined, snackbarOpen("Construction started"));
  const started = reducer(
    feedback,
    openNotice("Blackout started", {
      routine: true,
      group: "blackout-status",
    }),
  );
  const cleared = reducer(
    started,
    openNotice("Blackout over.", {
      routine: true,
      group: "blackout-status",
    }),
  );
  const copied = reducer(
    cleared,
    openNotice("Link copied", { overModal: true }),
  );
  const replaced = reducer(
    copied,
    openNotice("Link copied again", { overModal: true }),
  );
  expect(replaced.snackbar.message).toBe("Link copied again");
  const resumed = reducer(replaced, snackbarClose(replaced.snackbar.id));
  expect(resumed.snackbar.message).toBe("Construction started");
  expect(reducer(resumed, snackbarClose()).snackbar.message).toBe(
    "Blackout over.",
  );
  expect(
    reducer(reducer(resumed, snackbarClose()), snackbarClose()).snackbar.open,
  ).toBe(false);
});

it("drops excess news without evicting an actionable Undo or operation feedback", () => {
  const failure = reducer(
    undefined,
    snackbarOpen("The project could not be saved."),
  );
  const undo = reducer(
    failure,
    openNotice("Paused Wind", { actionLabel: "Undo", group: "facility:1" }),
  );
  let state = undo;
  for (let id = 0; id < 12; id++) {
    state = reducer(
      state,
      openNotice(`Event ${id}`, { routine: true, group: `event:${id}` }),
    );
  }
  expect(state.snackbar.message).toBe("Paused Wind");
  expect(state.snackbarQueue?.map(({ message }) => message)).toEqual([
    "The project could not be saved.",
    "Event 0",
    "Event 1",
    "Event 2",
    "Event 3",
  ]);
});

it("removes waiting run notices and rejects late publications from the old run", () => {
  const paused = reducer(
    undefined,
    openNotice("Paused Wind", {
      actionLabel: "Undo",
      group: "facility:1",
      runId: 0,
    }),
  );
  const receipt = openNotice("Blackout started", {
    routine: true,
    group: "blackout-status",
    runId: 0,
  });
  const queued = reducer(paused, receipt);
  const nextRun = reducer(queued, { type: "game/resume" });
  expect(nextRun.snackbar.open).toBe(false);
  expect(nextRun.snackbarQueue).toBeUndefined();
  expect(reducer(nextRun, receipt)).toBe(nextRun);
});
