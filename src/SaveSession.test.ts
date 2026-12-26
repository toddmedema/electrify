import {
  ActiveSaveSession,
  deleteSavedGame,
  renameSavedGame,
  resumeSavedGame,
  failSaveLoading,
  getLoadingGeneration,
  completeSaveLoading,
  runSaveTransition,
  quitSavedGame,
  exportCurrentSave,
  startSaveSessions,
  snapshotSavedGame,
  checkpointForDesktopExit,
  releaseDesktopSaveWriter,
  renewDesktopSaveWriter,
} from "./SaveSession";
import { mapDispatchToProps } from "./components/views/LoadingContainer";
import * as simulationData from "./data/SimulationData";
import { configureStore } from "@reduxjs/toolkit";
import { liveClockMiddleware } from "./LiveClock";
import { createLiveGameReducer } from "./LiveGameReducer";
import { TICKS_PER_MONTH, TICK_MINUTES, TICK_MS } from "./Constants";
import { downloadSave } from "./SaveFile";
import { store } from "./Store";
import { navigateBack } from "./reducers/Card";
import { quit } from "./reducers/GameActions";
import {
  dialogClose,
  dialogOpen,
  manualHelpClose,
  victoryClose,
} from "./reducers/UI";
import { CreateSaveOptions, SaveRepository } from "./SaveRepository";
import { SaveRepositoryError } from "./SaveModel";
import { createGame } from "./testing/Simulator";
import type {
  GameType,
  SaveMetadata,
  SaveRecord,
  SavedRunResult,
  SaveLease,
  SaveGameType,
} from "./Types";
import { serializeSave } from "./SaveGame";
import { CUSTOM_SCENARIO_ID, SCENARIOS, TUTORIALS } from "./data/Scenarios";
import {
  checkpointTutorialCampaignForExit,
  continueTutorialCampaign,
  hasTutorialCampaign,
  isActiveTutorialCampaign,
  openTutorialCampaign,
  refreshTutorialCampaignHint,
  resetTutorialCampaignExercise,
} from "./TutorialCampaign";
import { subscribeCloudSaveRequests } from "./SaveEffects";
import { presentMonthEnd } from "./RunEndEffects";
import { sessionChanged } from "./SaveLibrary";
import { delta, loaded, setSpeed, tick, tickState } from "./reducers/Game";
import { MINUTES_PER_MONTH } from "./helpers/DateTime";
import uiReducer from "./reducers/UI";
import { registerMultiplayerRuntime } from "./multiplayer/Registry";

jest.mock("./SaveFile", () => ({ downloadSave: jest.fn() }));
jest.mock("./SaveRepository", () => {
  const mockRepository = {
    prepareResume: jest.fn(),
    delete: jest.fn().mockResolvedValue(undefined),
    rename: jest.fn(),
    release: jest.fn().mockResolvedValue(undefined),
    markOpened: jest.fn(),
    renew: jest.fn(),
    writeSnapshot: jest.fn(),
    readTutorialChapter: jest.fn(),
    writeTutorialChapter: jest.fn(),
    list: jest.fn().mockResolvedValue([]),
    initialize: jest.fn().mockResolvedValue(undefined),
    subscribe: jest.fn().mockReturnValue(() => undefined),
  };
  return {
    SaveRepository: jest.fn().mockImplementation(() => mockRepository),
    mockRepository,
  };
});
jest.setTimeout(60000);

beforeEach(() => {
  const repository = require("./SaveRepository").mockRepository;
  repository.release.mockResolvedValue(undefined);
  repository.list.mockResolvedValue([]);
  repository.renew.mockResolvedValue(undefined);
  repository.initialize.mockResolvedValue(undefined);
  repository.subscribe.mockReturnValue(() => undefined);
  repository.writeSnapshot.mockResolvedValue({ ...metadata(3) });
  repository.markOpened.mockImplementation(async (lease: SaveLease) => ({
    ...lease,
    revision: lease.revision + 1,
  }));
});

let game: GameType;
beforeAll(() => {
  game = createGame({ scenarioId: 101, seed: 31337 });
});

function metadata(revision = 1): SaveMetadata {
  return {
    id: "A",
    name: "Experiment",
    createdAt: "2026-01-01T00:00:00.000Z",
    savedAt: "2026-01-01T00:00:00.000Z",
    revision,
    status: "inProgress",
    scenarioId: 101,
    scenarioName: "Scenario",
    locationName: game.location.name,
    difficulty: game.difficulty,
    date: { month: game.date.month, year: game.date.year },
  };
}
function record(): SaveRecord {
  return { metadata: metadata(), save: serializeSave(game) };
}
function fakeRepository() {
  const repository = {
    create: jest
      .fn<Promise<SaveRecord>, [CreateSaveOptions]>()
      .mockResolvedValue(record()),
    renew: jest.fn<Promise<void>, [SaveLease]>().mockResolvedValue(undefined),
    writeSnapshot: jest
      .fn<Promise<SaveMetadata>, [SaveLease, SaveGameType, string]>()
      .mockResolvedValue(metadata(2)),
    recordOutcome: jest
      .fn<
        Promise<SaveMetadata>,
        [SaveLease, SaveGameType, string, SavedRunResult]
      >()
      .mockResolvedValue(metadata(2)),
    release: jest.fn<Promise<void>, [SaveLease]>().mockResolvedValue(undefined),
    delete: jest
      .fn<Promise<void>, [string, SaveLease]>()
      .mockResolvedValue(undefined),
  };
  return repository;
}
function session(
  repository: ReturnType<typeof fakeRepository>,
  existing?: SaveRecord,
) {
  const notify = jest.fn();
  return {
    writer: new ActiveSaveSession(
      repository as unknown as SaveRepository,
      "A",
      "Experiment",
      4,
      game,
      notify,
      existing,
      "writer-A",
    ),
    notify,
  };
}
function result(outcome: SavedRunResult["outcome"]): SavedRunResult {
  return {
    scenarioId: 101,
    scenarioName: "Scenario",
    difficulty: game.difficulty,
    score: 100,
    breakdown: {
      supply: 10,
      netWorth: 10,
      customers: 10,
      rate: 10,
      emissions: 10,
      blackouts: 10,
    },
    outcome,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

test("coalesces tick snapshots behind the one in-flight creation and keeps its save binding", async () => {
  const repository = fakeRepository();
  const creation = deferred<SaveRecord>();
  repository.create.mockReturnValueOnce(creation.promise);
  const { writer } = session(repository);
  const initial = writer.flush();
  writer.capture({ ...game, dollarsPerkWh: 0.1 });
  const second = writer.flush();
  const latest = { ...game, dollarsPerkWh: 0.12 };
  writer.capture(latest);
  const third = writer.flush();
  creation.resolve(record());
  await Promise.all([initial, second, third]);
  expect(repository.create).toHaveBeenCalledTimes(1);
  expect(repository.writeSnapshot).toHaveBeenCalledTimes(1);
  expect(repository.create.mock.calls[0][0]).toMatchObject({
    id: "A",
    writerToken: "writer-A",
  });
  expect(repository.writeSnapshot.mock.calls[0][0]).toEqual({
    saveId: "A",
    writerToken: "writer-A",
    revision: 2,
  });
  expect(repository.writeSnapshot.mock.calls[0][1].game.dollarsPerkWh).toBe(
    0.12,
  );
  expect(writer.saved).toBe(latest);
});

test("an outcome after a failed first save never creates a finished save", async () => {
  const repository = fakeRepository();
  const creation = deferred<SaveRecord>();
  repository.create.mockReturnValueOnce(creation.promise);
  const { writer, notify } = session(repository);
  const initial = writer.flush();
  const final = { ...game, speed: "PAUSED" as const };
  writer.outcome(final, result("fired"));
  creation.reject(new SaveRepositoryError("quota", "full"));
  await expect(initial).rejects.toThrow("full");
  expect(writer.created).toBe(false);
  expect(writer.mutationLease).toEqual({
    saveId: "A",
    writerToken: "writer-A",
    revision: 0,
  });
  expect(writer.file()).toMatchObject({
    status: "fired",
    result: { outcome: "fired" },
  });
  expect(notify).toHaveBeenLastCalledWith(
    "failed",
    undefined,
    expect.stringContaining("storage is full"),
  );
  await writer.flush();
  expect(writer.mutationLease).toBeUndefined();
  expect(repository.create).toHaveBeenCalledTimes(1);
  expect(repository.delete).not.toHaveBeenCalled();
  expect(repository.release).not.toHaveBeenCalled();
});

test.each(["completed", "bankrupt", "fired"] as const)(
  "%s deletes the save and cannot recreate it on a later checkpoint",
  async (outcome) => {
    const repository = fakeRepository();
    const { writer } = session(repository, record());
    const cloudRequest = jest.fn();
    const unsubscribe = subscribeCloudSaveRequests(cloudRequest);
    writer.outcome(game, result(outcome));
    await writer.flush();
    expect(repository.delete).toHaveBeenCalledWith("A", {
      saveId: "A",
      writerToken: "writer-A",
      revision: 1,
    });
    expect(cloudRequest).toHaveBeenCalledWith("A");
    unsubscribe();
    expect(repository.release).not.toHaveBeenCalled();
    const continued = { ...game, dollarsPerkWh: 0.15 };
    writer.capture(continued);
    await writer.flush();
    expect(repository.writeSnapshot).not.toHaveBeenCalled();
    expect(repository.create).not.toHaveBeenCalled();
    expect(writer.file().result?.outcome).toBe(outcome);
    expect(writer.mutationLease).toBeUndefined();
  },
);

test("an outcome waits for in-flight creation before deleting that same save", async () => {
  const repository = fakeRepository();
  const creation = deferred<SaveRecord>();
  repository.create.mockReturnValueOnce(creation.promise);
  const { writer } = session(repository);
  const initial = writer.flush();
  writer.outcome(game, result("completed"));
  expect(repository.delete).not.toHaveBeenCalled();
  creation.resolve(record());
  await initial;
  await writer.flush();
  expect(repository.delete).toHaveBeenCalledTimes(1);
  expect(repository.delete).toHaveBeenCalledWith(
    "A",
    expect.objectContaining({ revision: 1 }),
  );
  expect(repository.writeSnapshot).not.toHaveBeenCalled();
});

test("failed outcome deletion retries without saving or losing the result", async () => {
  const repository = fakeRepository();
  repository.delete.mockRejectedValueOnce(
    new SaveRepositoryError("unavailable", "offline"),
  );
  const { writer, notify } = session(repository, record());
  writer.outcome(game, result("bankrupt"));
  await expect(writer.flush()).rejects.toThrow("offline");
  expect(notify).toHaveBeenLastCalledWith(
    "failed",
    undefined,
    expect.any(String),
  );
  await writer.flush();
  expect(repository.delete).toHaveBeenCalledTimes(2);
  expect(repository.writeSnapshot).not.toHaveBeenCalled();
  expect(writer.file().result?.outcome).toBe("bankrupt");
  expect(writer.mutationLease).toBeUndefined();
});

test("a fenced old writer retains an exportable snapshot and never recreates the record", async () => {
  const repository = fakeRepository();
  const { writer } = session(repository, record());
  repository.renew.mockRejectedValue(
    new SaveRepositoryError("conflict", "newer revision"),
  );
  const changed = { ...game, dollarsPerkWh: 0.17 };
  writer.capture(changed);
  await expect(writer.flush()).rejects.toThrow("newer revision");
  expect(repository.writeSnapshot).not.toHaveBeenCalled();
  expect(repository.create).not.toHaveBeenCalled();
  expect(writer.file().save.game).toBe(changed);
});

test("suspending a writer settles in-flight creation and cancels its queued snapshots", async () => {
  const repository = fakeRepository();
  const creation = deferred<SaveRecord>();
  repository.create.mockReturnValueOnce(creation.promise);
  const { writer } = session(repository);
  const initial = writer.flush();
  writer.capture({ ...game, dollarsPerkWh: 0.16 });
  writer.suspended = true;
  creation.resolve(record());
  await initial;
  await writer.settle();
  expect(writer.created).toBe(true);
  expect(repository.writeSnapshot).not.toHaveBeenCalled();
  await writer.flush();
  expect(repository.writeSnapshot).not.toHaveBeenCalled();
});

test("a rejected save writer reports one load failure before releasing the target", async () => {
  const repository = require("./SaveRepository").mockRepository;
  repository.prepareResume.mockResolvedValue({
    record: record(),
    lease: { saveId: "A", writerToken: "resume-A", revision: 1 },
  });
  repository.markOpened.mockRejectedValueOnce(new Error("private details"));
  const data = jest
    .spyOn(simulationData, "loadSimulationData")
    .mockResolvedValue(undefined);
  try {
    store.dispatch(quit());
    expect(await resumeSavedGame("A")).toBe(true);
    await mapDispatchToProps(store.dispatch).load(
      store.getState().game,
      jest.fn(),
    );
    expect(repository.release).toHaveBeenCalledTimes(1);
    expect(store.getState().card.name).toBe("SAVED_GAMES");
    expect(
      window.electrifyAnalyticsQueue?.filter(({ name }) =>
        name.startsWith("scenario_"),
      ),
    ).toEqual([
      {
        name: "scenario_load_failed",
        params: {
          id: 101,
          difficulty: game.difficulty,
          resumed: true,
          stage: "save",
          app_version: expect.any(String),
        },
      },
    ]);
  } finally {
    data.mockRestore();
    store.dispatch(dialogClose());
  }
});

test("failed resume loading releases the target and Back cannot expose abandoned gameplay", async () => {
  const repository = require("./SaveRepository").mockRepository;
  const target = record();
  repository.prepareResume.mockResolvedValue({
    record: target,
    lease: { saveId: "A", writerToken: "resume-A", revision: 1 },
  });
  store.dispatch(quit());
  expect(await resumeSavedGame("A")).toBe(true);
  expect(store.getState().card.name).toBe("LOADING");
  expect(store.getState().game.timeline.length).toBeGreaterThan(0);
  await failSaveLoading(
    getLoadingGeneration(),
    new Error("Weather download failed"),
  );
  expect(repository.release).toHaveBeenCalledWith({
    saveId: "A",
    writerToken: "resume-A",
    revision: 1,
  });
  expect(repository.markOpened).not.toHaveBeenCalled();
  expect(store.getState().card.name).toBe("SAVED_GAMES");
  expect(store.getState().game.timeline).toEqual([]);
  store.dispatch(navigateBack());
  expect(store.getState().card.name).toBe("MAIN_MENU");
  expect(store.getState().game.inGame).toBe(false);
});

test("capture during an awaited checkpoint settles the latest snapshot without a second flush call", async () => {
  const repository = fakeRepository();
  const checkpoint = deferred<SaveMetadata>();
  repository.writeSnapshot.mockReturnValueOnce(checkpoint.promise);
  const { writer } = session(repository, record());
  writer.capture({ ...game, dollarsPerkWh: 0.1 });
  const finalFlush = writer.flush();
  const latest = { ...game, dollarsPerkWh: 0.18 };
  writer.capture(latest);
  checkpoint.resolve(metadata(2));
  await finalFlush;
  expect(repository.writeSnapshot).toHaveBeenCalledTimes(2);
  expect(writer.saved).toBe(latest);
  expect(repository.writeSnapshot.mock.calls[1][1].game.dollarsPerkWh).toBe(
    0.18,
  );
});

test("an old rejected Resume cannot replace a newer accepted loading request with an error", async () => {
  const repository = require("./SaveRepository").mockRepository;
  const older = deferred<unknown>();
  const target = record();
  repository.prepareResume
    .mockReturnValueOnce(older.promise)
    .mockResolvedValueOnce({
      record: target,
      lease: { saveId: "A", writerToken: "newer", revision: 1 },
    });
  store.dispatch(quit());
  store.dispatch(dialogClose());
  const oldRequest = resumeSavedGame("old-A");
  expect(await resumeSavedGame("new-B")).toBe(true);
  const currentGeneration = getLoadingGeneration();
  older.reject(new SaveRepositoryError("missing", "Old save disappeared"));
  expect(await oldRequest).toBe(false);
  expect(store.getState().card.name).toBe("LOADING");
  expect(store.getState().ui.dialog.open).toBe(false);
  expect(getLoadingGeneration()).toBe(currentGeneration);
  await failSaveLoading(currentGeneration);
});

test("a save from a newer app offers a one-click update instead of calling it broken", async () => {
  const repository = require("./SaveRepository").mockRepository;
  repository.prepareResume.mockRejectedValueOnce(
    new SaveRepositoryError(
      "incompatible",
      "This save needs a newer version of Electrify.",
    ),
  );
  store.dispatch(quit());
  store.dispatch(dialogClose());
  expect(await resumeSavedGame("newer")).toBe(false);
  expect(store.getState().ui.dialog).toMatchObject({
    open: true,
    title: "Could not open this save",
    message: "This save needs a newer version of Electrify.",
    actionLabel: "Refresh to update",
    closeText: "Not now",
  });
  expect(store.getState().saves.unavailable?.newer).toBeUndefined();
});

test("periodic renewal cannot reclaim a save during Save & Exit", async () => {
  await quitSavedGame();
  store.dispatch(dialogClose());
  jest.useFakeTimers();
  const repository = require("./SaveRepository").mockRepository;
  const saved = record();
  let owner: string | undefined;
  repository.prepareResume.mockImplementation(
    async (_id: string, token: string) => {
      if (owner && owner !== token) {
        throw new SaveRepositoryError(
          "conflict",
          "The previous writer still owns this save",
        );
      }
      owner = token;
      return {
        record: saved,
        lease: { saveId: "A", writerToken: token, revision: 1 },
      };
    },
  );
  repository.renew.mockImplementation(async (lease: SaveLease) => {
    owner = lease.writerToken;
  });
  const cleanup = startSaveSessions(store);
  const released = deferred<void>();
  const finishRelease = deferred<void>();
  try {
    expect(await resumeSavedGame("A")).toBe(true);
    expect(await completeSaveLoading(getLoadingGeneration())).toBe(true);
    const outgoing = owner;
    repository.renew.mockClear();
    jest.advanceTimersByTime(10_000);
    expect(repository.renew).toHaveBeenCalledWith(
      expect.objectContaining({ writerToken: outgoing }),
    );

    repository.release.mockImplementationOnce(async () => {
      owner = undefined;
      released.resolve(undefined);
      await finishRelease.promise;
    });
    const exit = quitSavedGame();
    await released.promise;
    jest.advanceTimersByTime(10_000);
    finishRelease.resolve(undefined);
    expect(await exit).toBe(true);

    expect(await resumeSavedGame("A")).toBe(true);
    expect(owner).not.toBe(outgoing);
    expect(await completeSaveLoading(getLoadingGeneration())).toBe(true);
    expect(store.getState().game.date).toEqual(saved.save.game.date);
    await quitSavedGame();
  } finally {
    finishRelease.resolve(undefined);
    cleanup();
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  }
});

test("a failed source lease release retains the live game and offers transition recovery", async () => {
  const repository = require("./SaveRepository").mockRepository;
  const target = record();
  repository.prepareResume.mockResolvedValue({
    record: target,
    lease: { saveId: "A", writerToken: "release-A", revision: 1 },
  });
  store.dispatch(quit());
  store.dispatch(dialogClose());
  expect(await resumeSavedGame("A")).toBe(true);
  expect(await completeSaveLoading(getLoadingGeneration())).toBe(true);
  repository.release.mockRejectedValueOnce(
    new SaveRepositoryError("unavailable", "release unavailable"),
  );
  const proceed = jest.fn();
  expect(await runSaveTransition(proceed)).toBe(false);
  expect(proceed).not.toHaveBeenCalled();
  expect(store.getState().saves.activeId).toBe("A");
  expect(store.getState().game.timeline.length).toBeGreaterThan(0);
  expect(store.getState().ui.dialog.title).toBe("Your game could not be saved");
  expect(store.getState().ui.dialog.actionLabel).toBe("Retry");
  expect(await quitSavedGame()).toBe(true);
});

async function openActive(saved = record()) {
  const repository = require("./SaveRepository").mockRepository;
  await quitSavedGame();
  store.dispatch(dialogClose());
  repository.prepareResume.mockResolvedValue({
    record: saved,
    lease: { saveId: "A", writerToken: "handoff-A", revision: 1 },
  });
  expect(await resumeSavedGame("A")).toBe(true);
  expect(await completeSaveLoading(getLoadingGeneration())).toBe(true);
  return repository;
}

test.each(["bankrupt", "inProgress"] as const)(
  "a December close only writes the annual checkpoint when play continues (%s)",
  async (outcome) => {
    await quitSavedGame();
    store.dispatch(dialogClose());
    const repository = require("./SaveRepository").mockRepository;
    const closing = createGame({ scenarioId: 101, seed: 31337 });
    while (closing.date.minute < 12 * MINUTES_PER_MONTH - TICK_MINUTES)
      tickState(closing);
    if (outcome === "bankrupt")
      for (const frame of closing.timeline) frame.cash = -1e9;
    repository.prepareResume.mockResolvedValue({
      record: { metadata: metadata(), save: serializeSave(closing) },
      lease: { saveId: "A", writerToken: "december-close", revision: 1 },
    });

    const cleanup = startSaveSessions(store);
    let wallClock = 0;
    const now = jest
      .spyOn(performance, "now")
      .mockImplementation(() => wallClock);
    try {
      expect(await resumeSavedGame("A")).toBe(true);
      expect(await completeSaveLoading(getLoadingGeneration())).toBe(true);
      store.dispatch(loaded());
      await snapshotSavedGame("A");
      repository.writeSnapshot.mockClear();
      repository.delete.mockClear();

      store.dispatch(setSpeed("FAST"));
      wallClock += TICK_MS.FAST * 2;
      store.dispatch(tick());
      expect(store.getState().game.date.monthsElapsed).toBe(12);
      const terminal = outcome === "bankrupt";
      const expectedMutation = terminal
        ? repository.delete
        : repository.writeSnapshot;
      await eventually(() => expectedMutation.mock.calls.length === 1);
      expect(repository.delete).toHaveBeenCalledTimes(terminal ? 1 : 0);
      expect(repository.writeSnapshot).toHaveBeenCalledTimes(terminal ? 0 : 1);
      const saved = repository.writeSnapshot.mock.calls[0]?.[1] as
        SaveGameType | undefined;
      expect(saved?.game.date.year).toBe(
        terminal ? undefined : closing.date.year + 1,
      );
      expect(store.getState().ui.victory?.outcome).toBe(
        terminal ? outcome : undefined,
      );
    } finally {
      now.mockRestore();
      await quitSavedGame();
      cleanup();
    }
  },
);

test("desktop shutdown commits progress before releasing its lease for immediate relaunch", async () => {
  const repository = await openActive();
  repository.release.mockClear();
  const commit = deferred<SaveMetadata>();
  repository.writeSnapshot.mockReturnValueOnce(commit.promise);
  store.dispatch({ type: "game/delta", payload: { dollarsPerkWh: 0.12 } });
  const exiting = checkpointForDesktopExit();
  await eventually(() =>
    repository.writeSnapshot.mock.results.some(
      (call: { value: unknown }) => call.value === commit.promise,
    ),
  );
  expect(repository.release).not.toHaveBeenCalled();
  commit.resolve(metadata(3));
  await exiting;
  expect(repository.release).not.toHaveBeenCalled();
  await releaseDesktopSaveWriter();
  expect(repository.release).toHaveBeenCalledWith({
    saveId: "A",
    writerToken: "handoff-A",
    revision: 3,
  });
  expect(await quitSavedGame()).toBe(true);
});

test("only a successful Save & Quit requests the invitation and immediate cloud backup", async () => {
  const repository = await openActive();
  store.dispatch(sessionChanged({ cloudPromptRequested: false }));
  const cloud = jest.fn();
  const unsubscribe = subscribeCloudSaveRequests(cloud);
  try {
    store.dispatch({ type: "game/delta", payload: { dollarsPerkWh: 0.12 } });
    repository.writeSnapshot.mockRejectedValueOnce(
      new SaveRepositoryError("quota", "full"),
    );
    expect(await quitSavedGame()).toBe(false);
    expect(store.getState().saves.cloudPromptRequested).toBe(false);
    expect(cloud).not.toHaveBeenCalled();
    store.dispatch(dialogClose());
    expect(await quitSavedGame()).toBe(true);
    expect(store.getState().saves.cloudPromptRequested).toBe(true);
    expect(cloud).toHaveBeenCalledWith("A");
  } finally {
    unsubscribe();
  }
});

test("sharing a snapshot requests immediate cloud backup without the invitation", async () => {
  await openActive();
  store.dispatch(sessionChanged({ cloudPromptRequested: false }));
  const cloud = jest.fn();
  const unsubscribe = subscribeCloudSaveRequests(cloud);
  try {
    await snapshotSavedGame("A");
    expect(cloud).toHaveBeenCalledWith("A");
    expect(store.getState().saves.cloudPromptRequested).toBe(false);
    await quitSavedGame();
  } finally {
    unsubscribe();
  }
});
async function eventually(predicate: () => boolean) {
  for (let attempt = 0; attempt < 30 && !predicate(); attempt++)
    await new Promise((resolve) => setTimeout(resolve, 0));
  expect(predicate()).toBe(true);
}

async function openTutorialForTransition() {
  const repository = require("./SaveRepository").mockRepository;
  const tutorial = createGame({ scenarioId: 0 });
  await quitSavedGame();
  repository.readTutorialChapter.mockReset().mockResolvedValue(undefined);
  repository.writeTutorialChapter.mockReset().mockResolvedValue(undefined);
  await openTutorialCampaign(store.dispatch, tutorial.scenarioId);
  store.dispatch(
    delta({
      ...tutorial,
      inGame: true,
      tutorialCampaign: true,
      tutorialStep: 0,
    }),
  );
  store.dispatch(delta({ tutorialStep: 1 }));
  repository.prepareResume.mockResolvedValue({
    record: record(),
    lease: { saveId: "A", writerToken: "after-tutorial", revision: 1 },
  });
  return repository;
}

async function closeTutorialTransitionTest() {
  store.dispatch(quit());
  localStorage.removeItem("electrify-tutorial-chapter");
  await quitSavedGame();
}

test("writes chapter IDs only; a live exercise retry keeps its chapter opening", async () => {
  const repository = await openTutorialForTransition();

  try {
    const generators = TUTORIALS[1].id;
    const next = deferred<void>();
    repository.writeTutorialChapter.mockReturnValueOnce(next.promise);
    const advancing = continueTutorialCampaign(store.dispatch, generators);
    expect(store.getState().game.scenarioId).toBe(0);
    const exiting = checkpointTutorialCampaignForExit();
    expect(repository.writeTutorialChapter.mock.calls).toEqual([
      [undefined, 0],
      [0, generators],
    ]);
    next.resolve();
    await exiting;
    await advancing;

    const opening = store.getState().game;
    expect(opening.tutorialChapterFirstFacilityId).toBeDefined();
    expect(
      (window.electrifyAnalyticsQueue ?? []).filter(
        ({ name }) => name === "scenario_start",
      ),
    ).toEqual([
      {
        name: "scenario_start",
        params: expect.objectContaining({
          id: generators,
          difficulty: opening.difficulty,
          resumed: false,
        }),
      },
    ]);
    store.dispatch(delta({ tutorialStep: 2 }));
    expect(resetTutorialCampaignExercise(store.dispatch, generators, 1)).toBe(
      true,
    );
    const retried = store.getState().game;
    expect(retried.tutorialStep).toBe(1);
    expect(retried.seed).toBe(opening.seed);
    expect(retried.tutorialChapterFirstFacilityId).toBe(
      opening.tutorialChapterFirstFacilityId,
    );
    expect(retried.facilities).toEqual(opening.facilities);
    await checkpointTutorialCampaignForExit();
    expect(repository.writeTutorialChapter).toHaveBeenCalledTimes(2);
  } finally {
    await closeTutorialTransitionTest();
  }
});

test("a stored chapter starts fresh even when its position in the tutorial list changes", async () => {
  const repository = await openTutorialForTransition();
  const [electricity, generators] = TUTORIALS;
  try {
    await quitSavedGame();
    repository.readTutorialChapter.mockResolvedValue(generators.id);
    localStorage.removeItem("electrify-tutorial-chapter");
    expect(hasTutorialCampaign()).toBe(false);
    await refreshTutorialCampaignHint();
    expect(hasTutorialCampaign()).toBe(true);
    [TUTORIALS[0], TUTORIALS[1]] = [generators, electricity];
    await openTutorialCampaign(store.dispatch, electricity.id);
    const resumed = store.getState().game;
    expect(resumed.scenarioId).toBe(generators.id);
    expect(resumed.timeline).toEqual([]);
    expect(resumed.tutorialStep).toBe(-1);
    expect(resumed.tutorialChapterFirstFacilityId).toBeUndefined();
    expect(repository.writeTutorialChapter.mock.calls).toEqual([
      [undefined, 0],
    ]);
  } finally {
    [TUTORIALS[0], TUTORIALS[1]] = [electricity, generators];
    await closeTutorialTransitionTest();
  }
});

test("the full-term tutorial completion dialog records the next chapter", async () => {
  const repository = await openTutorialForTransition();
  try {
    presentMonthEnd(store, store.getState().game, {
      outcome: "completed",
      month: 12,
      atTerm: true,
    });
    const completion = store.getState().ui.dialog;
    expect(completion.actionLabel).toBe("Next chapter");
    completion.action?.({} as React.MouseEvent<HTMLElement>);
    await eventually(
      () => store.getState().game.scenarioId === TUTORIALS[1].id,
    );
    expect(repository.writeTutorialChapter.mock.calls).toEqual([
      [undefined, 0],
      [0, TUTORIALS[1].id],
    ]);
  } finally {
    await closeTutorialTransitionTest();
  }
});

test("opening a regular save does not write mid-chapter tutorial progress", async () => {
  const repository = await openTutorialForTransition();
  repository.writeTutorialChapter.mockRejectedValue(new Error("Unavailable"));
  try {
    expect(await resumeSavedGame("A")).toBe(true);
    expect(repository.writeTutorialChapter).toHaveBeenCalledTimes(1);
    expect(store.getState().game.scenarioId).toBe(game.scenarioId);
    expect(isActiveTutorialCampaign()).toBe(false);
  } finally {
    await closeTutorialTransitionTest();
  }
});

test("a failed chapter write leaves the currently loaded lesson intact", async () => {
  const repository = await openTutorialForTransition();
  try {
    repository.writeTutorialChapter.mockRejectedValueOnce(
      new SaveRepositoryError("unavailable", "Test database write failed"),
    );
    await continueTutorialCampaign(store.dispatch, TUTORIALS[1].id);
    expect(store.getState().game.scenarioId).toBe(0);
    expect(store.getState().game.tutorialStep).toBe(1);
    expect(isActiveTutorialCampaign()).toBe(true);
    expect(store.getState().ui.dialog.title).toBe(
      "Could not save tutorial progress",
    );
  } finally {
    await closeTutorialTransitionTest();
  }
});

test("closing another store’s run leaves the open solo save intact", async () => {
  const other = createGame({
    scenarioId: CUSTOM_SCENARIO_ID,
    scenario: {
      ...SCENARIOS[0],
      id: CUSTOM_SCENARIO_ID,
      durationMonths: 1,
      tutorialSteps: undefined,
    },
  });
  for (let step = 1; step < TICKS_PER_MONTH; step++) tickState(other);
  const repository = await openActive({
    ...record(),
    save: serializeSave(other),
  });
  const reduceGame = createLiveGameReducer();
  const initial = { ...store.getState(), game: { ...other, inGame: true } };
  const second = configureStore({
    reducer: (state = initial, action) => ({
      ...state,
      game: reduceGame(state.game, action),
      ui: uiReducer(state.ui, action),
    }),
    middleware: (defaults) =>
      defaults({ serializableCheck: false, immutableCheck: false }).concat(
        liveClockMiddleware,
      ),
  });
  let elapsed = 0;
  const now = jest.spyOn(performance, "now").mockImplementation(() => elapsed);
  const finalize = jest.spyOn(ActiveSaveSession.prototype, "outcome");
  repository.delete.mockClear();
  try {
    second.dispatch(setSpeed("FAST"));
    elapsed += TICK_MS.FAST;
    second.dispatch(tick());
    expect(second.getState().ui.victory?.outcome).toBe("completed");
    expect(finalize).not.toHaveBeenCalled();
    expect(repository.delete).not.toHaveBeenCalled();
    store.dispatch(loaded());
    store.dispatch(setSpeed("FAST"));
    elapsed += TICK_MS.FAST;
    store.dispatch(tick());
    expect(store.getState().ui.victory?.outcome).toBe("completed");
    expect(finalize).toHaveBeenCalledTimes(1);
    await eventually(() => repository.delete.mock.calls.length === 1);
    expect(repository.delete).toHaveBeenCalledWith(
      "A",
      expect.objectContaining({ saveId: "A" }),
    );
  } finally {
    finalize.mockRestore();
    now.mockRestore();
    second.dispatch(quit());
    await quitSavedGame();
  }
});

test("handoff fences decisions and checkpoints while release waits, and only the newest accepted intent proceeds", async () => {
  const repository = await openActive();
  store.dispatch(
    dialogOpen({ title: "Existing dialog", message: "", open: true }),
  );
  const release = deferred<void>();
  const entered = jest.fn();
  repository.release.mockImplementationOnce(() => {
    entered();
    return release.promise;
  });
  const older = jest.fn(),
    newer = jest.fn();
  const first = runSaveTransition(older);
  await eventually(() => !!entered.mock.calls.length);
  const savedGame = store.getState().game;
  const writes = repository.writeSnapshot.mock.calls.length;
  store.dispatch({ type: "game/delta", payload: { dollarsPerkWh: 0.99 } });
  expect(store.getState().game).toBe(savedGame);
  store.dispatch(dialogClose());
  store.dispatch(victoryClose());
  store.dispatch(manualHelpClose());
  expect(store.getState().game).toBe(savedGame);
  expect(store.getState().ui.dialog.open).toBe(true);
  store.dispatch(tick());
  expect(store.getState().game).toBe(savedGame);
  const second = runSaveTransition(newer);
  expect(store.getState().saves.transitioning).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(newer).not.toHaveBeenCalled();
  release.resolve();
  expect(await first).toBe(false);
  expect(await second).toBe(true);
  expect(older).not.toHaveBeenCalled();
  expect(newer).toHaveBeenCalledTimes(1);
  expect(repository.writeSnapshot).toHaveBeenCalledTimes(writes);
  expect(store.getState().saves.transitioning).toBe(false);
  expect(store.getState().saves.activeId).toBeUndefined();
});

test("an intent superseded during prepared-target release never proceeds", async () => {
  const repository = require("./SaveRepository").mockRepository;
  repository.prepareResume.mockResolvedValue({
    record: record(),
    lease: { saveId: "A", writerToken: "prepared-A", revision: 1 },
  });
  expect(await resumeSavedGame("A")).toBe(true);
  const release = deferred<void>(),
    entered = jest.fn();
  repository.release.mockImplementationOnce(() => {
    entered();
    return release.promise;
  });
  const older = jest.fn(),
    newer = jest.fn();
  const first = runSaveTransition(older);
  await eventually(() => !!entered.mock.calls.length);
  const second = runSaveTransition(newer);
  release.resolve();
  expect(await first).toBe(false);
  expect(await second).toBe(true);
  expect(older).not.toHaveBeenCalled();
  expect(newer).toHaveBeenCalledTimes(1);
});

test("export remains bound to the requested session when a concurrent transition clears active", async () => {
  await openActive();
  const exporting = deferred<void>();
  const flush = jest
    .spyOn(ActiveSaveSession.prototype, "flush")
    .mockImplementationOnce(() => exporting.promise);
  const exported = exportCurrentSave();
  expect(await quitSavedGame()).toBe(true);
  exporting.resolve();
  await exported;
  expect(downloadSave).toHaveBeenLastCalledWith(
    expect.objectContaining({
      name: "Experiment",
      save: expect.objectContaining({
        game: expect.objectContaining({ scenarioId: 101 }),
      }),
    }),
  );
  flush.mockRestore();
});

test("teardown releases token locks even when IndexedDB release fails, allowing remount", async () => {
  await quitSavedGame();
  const originalLocks = navigator.locks;
  const held = new Set<string>();
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: async (
        name: string,
        _options: LockOptions,
        callback: (lock: Lock | null) => Promise<void>,
      ) => {
        if (held.has(name)) return callback(null);
        held.add(name);
        try {
          await callback({ name, mode: "exclusive" } as Lock);
        } finally {
          held.delete(name);
        }
      },
    },
  });
  const repository = require("./SaveRepository").mockRepository;
  repository.prepareResume.mockImplementation(
    async (_id: string, writerToken: string) => ({
      record: record(),
      lease: { saveId: "A", writerToken, revision: 1 },
    }),
  );
  let cleanup = startSaveSessions(store);
  try {
    expect(await resumeSavedGame("A")).toBe(true);
    expect(await completeSaveLoading(getLoadingGeneration())).toBe(true);
    expect(held.size).toBe(1);
    repository.release.mockRejectedValueOnce(new Error("storage disappeared"));
    cleanup();
    await eventually(() => held.size === 0);
    expect(store.getState().saves.activeId).toBeUndefined();
    cleanup = startSaveSessions(store);
    expect(await resumeSavedGame("A")).toBe(true);
    expect(await completeSaveLoading(getLoadingGeneration())).toBe(true);
    expect(held.size).toBe(1);
  } finally {
    cleanup();
    await eventually(() => held.size === 0);
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: originalLocks,
    });
  }
});

test("a co-op player leaves even when the first attempt cannot save", async () => {
  await quitSavedGame();
  store.dispatch(dialogClose());
  store.dispatch(delta({ multiplayer: { seat: "guest" } }));
  const leave = jest.fn(async (options?: { skipSave?: boolean }) => {
    if (!options?.skipSave)
      throw new Error("The host could not finish the save");
    // The real session clears its view, which unregisters the runtime.
    registerMultiplayerRuntime(undefined);
  });
  registerMultiplayerRuntime({
    command: jest.fn(),
    submit: jest.fn(),
    activity: jest.fn(),
    leave,
  });
  const proceed = jest.fn(() => {
    store.dispatch(quit());
  });
  try {
    expect(await runSaveTransition(proceed)).toBe(true);
    expect(proceed).toHaveBeenCalledTimes(1);
    expect(leave).toHaveBeenLastCalledWith({ skipSave: true });
    expect(store.getState().ui.dialog.title).not.toBe(
      "Your game could not be saved",
    );
    expect(store.getState().game.multiplayer).toBeUndefined();
  } finally {
    registerMultiplayerRuntime(undefined);
  }
});

test("a local company never replaces its own screen when the shared exit is cancelled", async () => {
  const leave = jest.fn().mockRejectedValue(new Error("Save & Quit cancelled"));
  const proceed = jest.fn();
  Object.defineProperty(window, "electrifyCouch", {
    configurable: true,
    value: { role: "seat" },
  });
  registerMultiplayerRuntime({
    command: jest.fn(),
    submit: jest.fn(),
    activity: jest.fn(),
    leave,
  });
  try {
    expect(await runSaveTransition(proceed)).toBe(false);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(proceed).not.toHaveBeenCalled();
    leave.mockResolvedValue(undefined);
    expect(await runSaveTransition(proceed)).toBe(true);
    expect(proceed).not.toHaveBeenCalled();
  } finally {
    Reflect.deleteProperty(window, "electrifyCouch");
    registerMultiplayerRuntime(undefined);
  }
});

test("waking renews the same desktop writer without releasing or stealing its lease", async () => {
  const repository = await openActive();
  repository.release.mockClear();
  repository.renew.mockClear();
  await renewDesktopSaveWriter();
  expect(repository.renew).toHaveBeenCalledWith(
    expect.objectContaining({ saveId: "A", writerToken: "handoff-A" }),
  );
  expect(repository.release).not.toHaveBeenCalled();
  repository.renew.mockRejectedValueOnce(
    new SaveRepositoryError("conflict", "Game changed while asleep"),
  );
  await expect(renewDesktopSaveWriter()).rejects.toThrow(
    "Game changed while asleep",
  );
  expect(store.getState().saves.saveState).toBe("failed");
  expect(repository.release).not.toHaveBeenCalled();
});

test("a committed deletion completes even if the library refresh never settles", async () => {
  const repository = await openActive();
  const refresh = deferred<SaveMetadata[]>();
  repository.list.mockReturnValueOnce(refresh.promise);
  try {
    await deleteSavedGame("A");
    expect(repository.delete).toHaveBeenCalledWith(
      "A",
      expect.objectContaining({ saveId: "A" }),
      undefined,
    );
    expect(store.getState().saves.activeId).toBeUndefined();
    expect(store.getState().game.inGame).toBe(false);
  } finally {
    refresh.resolve([]);
    repository.list.mockResolvedValue([]);
  }
});

test("canceling deletion while a writer is settling leaves it usable and never deletes late", async () => {
  const repository = await openActive();
  repository.delete.mockClear();
  const settling = deferred<void>();
  const settle = jest
    .spyOn(ActiveSaveSession.prototype, "settle")
    .mockReturnValueOnce(settling.promise);
  const abort = new AbortController();
  try {
    const deleting = deleteSavedGame("A", abort.signal);
    await eventually(() => settle.mock.calls.length > 0);
    abort.abort();
    await expect(deleting).rejects.toMatchObject({ name: "AbortError" });
    settling.resolve();
    await settling.promise;
    expect(repository.delete).not.toHaveBeenCalled();
    expect(store.getState().saves.activeId).toBe("A");
    repository.writeSnapshot.mockClear();
    store.dispatch(delta({ dollarsPerkWh: 0.19 }));
    await snapshotSavedGame("A");
    expect(repository.writeSnapshot).toHaveBeenCalled();
  } finally {
    settling.resolve();
    settle.mockRestore();
    await quitSavedGame();
  }
});

test("a retry waits for canceled deletion cleanup before suspending the same writer", async () => {
  const repository = await openActive();
  repository.delete.mockClear();
  const rollback = deferred<void>();
  const retryCommit = deferred<void>();
  repository.delete
    .mockReturnValueOnce(rollback.promise)
    .mockReturnValueOnce(retryCommit.promise);
  const abort = new AbortController();
  const first = deleteSavedGame("A", abort.signal);
  await eventually(() => repository.delete.mock.calls.length === 1);
  abort.abort();
  const retry = deleteSavedGame("A");
  try {
    await Promise.resolve();
    await Promise.resolve();
    expect(repository.delete).toHaveBeenCalledTimes(1);
    rollback.reject(new DOMException("Canceled", "AbortError"));
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    await eventually(() => repository.delete.mock.calls.length === 2);
    repository.writeSnapshot.mockClear();
    store.dispatch(delta({ dollarsPerkWh: 0.21 }));
    await snapshotSavedGame("A");
    expect(repository.writeSnapshot).not.toHaveBeenCalled();
    retryCommit.resolve();
    await retry;
    expect(store.getState().saves.activeId).toBeUndefined();
  } finally {
    rollback.resolve();
    retryCommit.resolve();
    await first.catch(() => undefined);
    await retry;
    await quitSavedGame();
  }
});

test("renaming waits for canceled deletion cleanup and keeps its writer suspended", async () => {
  const repository = await openActive();
  repository.delete.mockClear();
  repository.rename.mockClear();
  const rollback = deferred<void>();
  const renamed = deferred<SaveMetadata>();
  repository.delete.mockReturnValueOnce(rollback.promise);
  repository.rename.mockReturnValueOnce(renamed.promise);
  const abort = new AbortController();
  const deleting = deleteSavedGame("A", abort.signal);
  await eventually(() => repository.delete.mock.calls.length === 1);
  abort.abort();
  const renaming = renameSavedGame("A", "New name");
  try {
    await Promise.resolve();
    await Promise.resolve();
    expect(repository.rename).not.toHaveBeenCalled();
    rollback.reject(new DOMException("Canceled", "AbortError"));
    await expect(deleting).rejects.toMatchObject({ name: "AbortError" });
    await eventually(() => repository.rename.mock.calls.length === 1);
    repository.writeSnapshot.mockClear();
    store.dispatch(delta({ dollarsPerkWh: 0.22 }));
    await snapshotSavedGame("A");
    expect(repository.writeSnapshot).not.toHaveBeenCalled();
    renamed.resolve({ ...metadata(2), name: "New name" });
    await renaming;
    expect(store.getState().saves.activeId).toBe("A");
    expect(store.getState().saves.pendingName).toBe("New name");
  } finally {
    rollback.resolve();
    renamed.resolve({ ...metadata(2), name: "New name" });
    await deleting.catch(() => undefined);
    await renaming;
    await quitSavedGame();
  }
});
