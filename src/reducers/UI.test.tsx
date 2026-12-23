import reducer, {
  facilityPurchased,
  acknowledgeFacilityArrival,
  delta,
  BANKRUPTCY_NOTICE_GROUP,
  snackbarOpen,
  snackbarClose,
  snackbarDismiss,
  showFastForwardBlackouts,
} from "./UI";
import { multiplayerSnapshot } from "./GameActions";
import type { GameType } from "../Types";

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
  const purchased = reducer(
    undefined,
    facilityPurchased({ id: 7, amount: 9e6, at: 0 }),
  );
  expect(purchased.selectedFacilityId).toBeNull();
  expect(purchased.buildPayment?.amount).toBe(9e6);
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
    expect(reducer(purchased, { type }).buildPayment).toBeUndefined();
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
      message: "Freeze warning",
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

it("shows a stopped-clock explanation and operation feedback ahead of routine news", () => {
  const queued = [
    openNotice("Blackout history", { routine: true, group: "blackouts" }),
    openNotice("A storm arrived", {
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
    "A storm arrived",
    "Construction started",
    "Blackout history",
  ]) {
    expect(state.snackbar.message).toBe(message);
    const dismiss = snackbarClose(state.snackbar.id);
    state = reducer(state, dismiss);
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

it("protects feedback and a pause explanation when the routine queue fills up", () => {
  const state = [
    ...Array.from({ length: 12 }, (_, id) =>
      openNotice("Event " + id, { routine: true, group: "event:" + id }),
    ),
    openNotice("The project could not be saved."),
    openNotice("A storm arrived", {
      keepsSlot: true,
      group: "event-pause",
    }),
    openNotice("Copied", { overModal: true }),
  ].reduce(
    (ui, action) => reducer(ui, action),
    reducer(undefined, { type: "init" }),
  );

  expect(state.snackbar.message).toBe("Copied");
  expect(state.snackbarQueue?.map(({ message }) => message)).toEqual([
    "A storm arrived",
    "The project could not be saved.",
    "Event 0",
    "Event 1",
    "Event 2",
  ]);
});

it("honors a dismissal already accepted before another notice took the front", () => {
  const first = reducer(
    undefined,
    openNotice("Plant available", { group: "plant" }),
  );
  const prioritized = reducer(first, openNotice("Copied", { overModal: true }));
  expect(reducer(prioritized, snackbarClose(first.snackbar.id))).toBe(
    prioritized,
  );
  const dismissed = reducer(prioritized, snackbarDismiss(first.snackbar.id!));
  expect(dismissed.snackbar).toBe(prioritized.snackbar);
  expect(dismissed.snackbarQueue).toBeUndefined();
});

it("only retires notices on a replacement multiplayer scope", () => {
  const projectNotice = openNotice("Construction complete", {
    group: "commissioning:1",
    runId: 0,
  });
  const state = reducer(undefined, projectNotice);
  const sameRun = reducer(state, multiplayerSnapshot({} as GameType));
  expect(sameRun).toBe(state);
  const replacement = reducer(
    sameRun,
    multiplayerSnapshot({} as GameType, true),
  );
  expect(replacement.evidenceRunId).toBe(1);
  expect(replacement.snackbar.open).toBe(false);
  expect(reducer(replacement, projectNotice)).toBe(replacement);
});

it("removes waiting run notices and rejects late publications from the old run", () => {
  const paused = reducer(
    undefined,
    openNotice("Wind construction complete", {
      group: "commissioning:1",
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

it("places bankruptcy in front of a stopped-clock notice without losing the other cards", () => {
  const regular = reducer(
    undefined,
    openNotice("Solar complete", { routine: true }),
  );
  const paused = reducer(
    regular,
    openNotice("Storm arrived", { keepsSlot: true, group: "event-pause" }),
  );
  const bankruptcy = reducer(
    paused,
    openNotice("Bankruptcy imminent", {
      group: BANKRUPTCY_NOTICE_GROUP,
      actionLabel: "Raise rates 26%",
      keepsSlot: true,
      timeout: null,
    }),
  );
  expect(bankruptcy.snackbar.message).toBe("Bankruptcy imminent");
  expect(bankruptcy.snackbar.timeout).toBeNull();
  expect(bankruptcy.snackbarQueue?.map(({ message }) => message)).toEqual([
    "Storm arrived",
    "Solar complete",
  ]);
  expect(
    reducer(bankruptcy, snackbarDismiss(bankruptcy.snackbar.id!)).snackbar
      .message,
  ).toBe("Storm arrived");
});

it.each(["host", "guest", "couch"] as const)(
  "can restore solo difficulty after %s preview",
  (role) => {
    const solo = reducer(undefined, delta({ previewDifficulty: "Intern" }));
    const choosing = reducer(
      solo,
      delta({
        coop: {
          role: role === "guest" ? "guest" : "host",
          ...(role === "couch" ? { local: true } : {}),
          hostName: "Host",
          players: [],
          ready: false,
          starting: false,
        },
        previewDifficulty: "Employee",
      }),
    );
    expect(choosing.previewDifficulty).toBe("Employee");
    expect(
      reducer(choosing, delta({ coop: undefined })).previewDifficulty,
    ).toBe("Intern");
  },
);
