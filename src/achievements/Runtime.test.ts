import type { DesktopBridge } from "../Desktop";
import { unlockedDifficulty } from "./DifficultyUnlocks";
import cloneDeep from "lodash.clonedeep";
import { store, RootState } from "../Store";
import { createGame } from "../testing/Simulator";
import { achievementJournal, AchievementJournal } from "./Journal";
import {
  initializeAchievements,
  startAchievementServices,
  retryAchievementSync,
} from "./Runtime";
import {
  emptyRecord,
  mergeRecords,
  recordIntent,
  TUTORIAL_IDS,
} from "./Progress";
import type { AchievementTransport } from "./FirebaseTransport";
import type { GameType } from "../Types";

function fixture(uid?: string) {
  let state: RootState = {
    ...store.getState(),
    game: cloneDeep(createGame({ scenarioId: 101 })),
    user: { uid },
  };
  state.game.inGame = false;
  const listeners = new Set<() => void>();
  const observer = {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const publish = (game: Partial<GameType> = {}, nextUid = state.user.uid) => {
    state = {
      ...state,
      game: { ...state.game, ...game },
      user: { uid: nextUid },
    };
    listeners.forEach((listener) => listener());
  };
  const values = new Map<string, string>();
  const storage = () => ({
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  });
  const journal = new AchievementJournal(storage);
  return { observer, publish, journal, storage, game: () => state.game };
}
const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};
beforeAll(initializeAchievements);
beforeEach(() => {
  jest.useFakeTimers();
  localStorage.clear();
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: false,
  });
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    value: true,
  });
});
afterEach(() => {
  jest.clearAllTimers();
  delete window.electrifyDesktop;
  jest.useRealTimers();
});

test("live awards toast once while loaded and custom evidence never count", () => {
  const f = fixture();
  const stop = startAchievementServices(f.observer, f.journal);
  f.publish({ inGame: true });
  const progress = f.game().desktopAchievements!;
  f.publish({ desktopAchievements: { ...progress, earned: ["OUT_OF_JUICE"] } });
  f.publish();
  expect(f.journal.getSnapshot().notifications).toEqual(["OUT_OF_JUICE"]);
  f.journal.clearNotifications();
  // A resumed save or shared link carries someone's earlier evidence, including a finished run.
  f.publish({
    inGame: false,
    desktopAchievements: {
      ...progress,
      earned: ["FIRST_SPARK", "LIGHTS_ON"],
      completion: { scenarioId: 101, difficulty: "CEO" },
    },
  });
  f.publish({ inGame: true });
  expect(f.journal.getSnapshot().progress.earned).toEqual(["OUT_OF_JUICE"]);
  // Play continuing from that save still earns what happens live.
  f.publish({
    desktopAchievements: {
      ...f.game().desktopAchievements!,
      earned: ["FIRST_SPARK", "LIGHTS_ON", "FOUR_NINES"],
    },
  });
  expect(f.journal.getSnapshot().progress.earned).toEqual([
    "FOUR_NINES",
    "OUT_OF_JUICE",
  ]);
  expect(f.journal.getSnapshot().notifications).toEqual(["FOUR_NINES"]);
  stop();
});

test("a guest award claimed by another tab is not announced or re-offered to the guest", () => {
  const f = fixture();
  const stop = startAchievementServices(f.observer, f.journal);
  f.publish({ inGame: true });
  const progress = f.game().desktopAchievements!;
  f.publish({ desktopAchievements: { ...progress, earned: ["LIGHTS_ON"] } });
  expect(f.journal.getSnapshot().notifications).toEqual(["LIGHTS_ON"]);
  f.journal.clearNotifications();
  new AchievementJournal(f.storage).activate("alice");
  f.journal.refresh();
  expect(f.journal.getSnapshot().progress.earned).toEqual([]);
  f.publish({
    desktopAchievements: { ...progress, earned: ["LIGHTS_ON", "FOUR_NINES"] },
  });
  expect(f.journal.getSnapshot().notifications).toEqual(["FOUR_NINES"]);
  expect(f.journal.getSnapshot().progress.earned).toEqual(["FOUR_NINES"]);
  stop();
});

test("guest progress uploads on login, cloud awards download silently and offline writes retry", async () => {
  const f = fixture();
  f.journal.merge(recordIntent({ earned: ["FIRST_SPARK"] }));
  let remote = recordIntent({ earned: ["LIGHTS_ON"] });
  const merge = jest.fn<
    ReturnType<AchievementTransport["merge"]>,
    Parameters<AchievementTransport["merge"]>
  >(async (_uid, local) => {
    remote = mergeRecords(remote, local);
    return remote;
  });
  const stop = startAchievementServices(f.observer, f.journal, { merge });
  f.publish({}, "alice");
  await flush();
  expect(merge).toHaveBeenCalledWith(
    "alice",
    expect.objectContaining({ earned: ["FIRST_SPARK"] }),
    expect.any(Function),
  );
  expect(f.journal.getSnapshot().progress.earned).toEqual([
    "FIRST_SPARK",
    "LIGHTS_ON",
  ]);
  expect(f.journal.getSnapshot().notifications).toEqual([]);
  expect(f.journal.getSnapshot().sync).toBe("synced");
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    value: false,
  });
  f.publish({ inGame: true });
  f.publish({
    desktopAchievements: {
      ...f.game().desktopAchievements!,
      earned: ["OUT_OF_JUICE"],
    },
  });
  expect(f.journal.getSnapshot().sync).toBe("offline");
  expect(remote.earned).not.toContain("OUT_OF_JUICE");
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    value: true,
  });
  window.dispatchEvent(new Event("online"));
  await flush();
  expect(remote.earned).toContain("OUT_OF_JUICE");
  expect(f.journal.getSnapshot().sync).toBe("synced");
  stop();
});

test("foreground wake retries failed legacy tutorial writes without reinitializing", () => {
  const f = fixture();
  const storage = f.storage();
  let blocked = true;
  const journal = new AchievementJournal(() => ({
    ...storage,
    setItem: (key, value) => {
      if (blocked) throw new Error("Quota exceeded");
      storage.setItem(key, value);
    },
  }));
  journal.importTutorialHistory([0, 2]);
  const stop = startAchievementServices(f.observer, journal);
  try {
    expect(journal.getSnapshot().storageAvailable).toBe(false);
    expect(journal.getSnapshot().progress).toEqual(emptyRecord());

    blocked = false;
    window.dispatchEvent(new Event("focus"));
    expect(journal.getSnapshot()).toMatchObject({
      storageAvailable: true,
      progress: { ...emptyRecord(), tutorials: [2] },
      notifications: [],
    });
    expect(new AchievementJournal(f.storage).getSnapshot().progress).toEqual(
      journal.getSnapshot().progress,
    );
  } finally {
    stop();
  }
});

test("verified tutorials sync across devices while the legacy guide offer stays local", async () => {
  const origin = fixture("alice");
  let remote = emptyRecord();
  const transport: AchievementTransport = {
    async merge(_uid, local) {
      remote = mergeRecords(remote, local);
      return remote;
    },
  };
  const stopOrigin = startAchievementServices(
    origin.observer,
    origin.journal,
    transport,
  );
  await flush();
  origin.publish({ inGame: true });
  origin.publish({
    desktopAchievements: {
      ...origin.game().desktopAchievements!,
      completion: { scenarioId: 1, difficulty: "Intern" },
    },
  });
  await flush();
  expect(remote.tutorials).toEqual([1]);
  stopOrigin();

  const history = JSON.stringify({
    plays: TUTORIAL_IDS.filter((id) => id !== 1).map((scenarioId) => ({
      scenarioId,
      timesPlayed: 1,
      date: "2026-11-02",
    })),
  });
  localStorage.setItem("plays", history);
  initializeAchievements();
  const other = fixture();
  const stopOther = startAchievementServices(
    other.observer,
    achievementJournal,
    transport,
  );
  other.publish({}, "alice");
  await flush();
  expect(remote.tutorials).toEqual(TUTORIAL_IDS.slice(1));
  expect(remote.earned).toEqual([]);
  expect(achievementJournal.getSnapshot().notifications).toEqual([]);
  expect(localStorage.getItem("plays")).toBe(history);

  other.publish({ inGame: true });
  other.publish({
    desktopAchievements: {
      ...other.game().desktopAchievements!,
      completion: { scenarioId: 0, difficulty: "Intern" },
    },
  });
  await flush();
  expect(remote.tutorials).toEqual(TUTORIAL_IDS);
  expect(remote.earned).toEqual(["FIRST_SPARK", "GRID_GRADUATE"]);
  stopOther();
  achievementJournal.activate();
});

test("a late cloud response and the prior account's active run cannot leak into another account", async () => {
  const f = fixture("alice");
  let resolve!: (record: ReturnType<typeof emptyRecord>) => void;
  const first = new Promise<ReturnType<typeof emptyRecord>>((done) => {
    resolve = done;
  });
  const merge = jest
    .fn<
      ReturnType<AchievementTransport["merge"]>,
      Parameters<AchievementTransport["merge"]>
    >()
    .mockImplementationOnce(() => first)
    .mockImplementation(async (_uid, local) => local);
  const stop = startAchievementServices(f.observer, f.journal, { merge });
  await flush();
  expect(merge.mock.calls[0][0]).toBe("alice");
  f.publish({
    inGame: true,
    desktopAchievements: {
      ...f.game().desktopAchievements!,
      earned: ["LIGHTS_ON"],
    },
  });
  f.publish({}, "bob");
  resolve(recordIntent({ earned: ["FIRST_SPARK", "LIGHTS_ON"] }));
  await flush();
  expect(f.journal.getSnapshot().uid).toBe("bob");
  expect(f.journal.getSnapshot().progress).toEqual(emptyRecord());
  f.publish({
    desktopAchievements: {
      ...f.game().desktopAchievements!,
      earned: ["LIGHTS_ON", "OUT_OF_JUICE"],
    },
  });
  await flush();
  expect(f.journal.getSnapshot().progress.earned).toEqual(["OUT_OF_JUICE"]);
  expect(f.journal.getSnapshot().notifications).toEqual(["OUT_OF_JUICE"]);
  stop();
});

test("awards earned during an upload drain afterward; a failed upload offers a retry", async () => {
  const f = fixture("alice");
  let resolve!: (record: ReturnType<typeof emptyRecord>) => void;
  const first = new Promise<ReturnType<typeof emptyRecord>>((done) => {
    resolve = done;
  });
  const merge = jest
    .fn<
      ReturnType<AchievementTransport["merge"]>,
      Parameters<AchievementTransport["merge"]>
    >()
    .mockImplementationOnce(() => first)
    .mockImplementationOnce(async () => {
      throw new Error("Network failed");
    })
    .mockImplementation(async (_uid, local) => local);
  const stop = startAchievementServices(f.observer, f.journal, { merge });
  f.publish({ inGame: true });
  f.publish({
    desktopAchievements: {
      ...f.game().desktopAchievements!,
      earned: ["OUT_OF_JUICE"],
    },
  });
  resolve(emptyRecord());
  await flush();
  expect(merge).toHaveBeenCalledTimes(2);
  expect(f.journal.getSnapshot().sync).toBe("failed");
  retryAchievementSync();
  await flush();
  expect(merge).toHaveBeenCalledTimes(3);
  expect(f.journal.getSnapshot().progress.earned).toEqual(["OUT_OF_JUICE"]);
  expect(f.journal.getSnapshot().sync).toBe("synced");
  stop();
});

test("only a live completed scenario unlocks the next difficulty and keeps it after restart", () => {
  const f = fixture();
  const stop = startAchievementServices(f.observer, f.journal);
  f.publish({ inGame: true });
  const progress = f.game().desktopAchievements!;
  f.publish({ desktopAchievements: { ...progress, earned: ["OUT_OF_JUICE"] } });
  expect(unlockedDifficulty(f.journal.getSnapshot().progress)).toBe("Intern");
  f.publish({
    desktopAchievements: {
      ...progress,
      completion: { scenarioId: 101, difficulty: "Intern" },
    },
  });
  expect(unlockedDifficulty(f.journal.getSnapshot().progress)).toBe("Employee");
  expect(
    unlockedDifficulty(
      new AchievementJournal(f.storage).getSnapshot().progress,
    ),
  ).toBe("Employee");
  stop();
});

test("does no unchanged transaction polling and deliberate refresh still sees remote progress", async () => {
  const f = fixture("alice");
  let remote = emptyRecord();
  const merge = jest.fn(async () => remote);
  const stop = startAchievementServices(f.observer, f.journal, { merge });
  await flush();
  expect(merge).toHaveBeenCalledTimes(1);
  for (let i = 0; i < 30; i++) {
    jest.advanceTimersByTime(60_000);
    await flush();
  }
  expect(merge).toHaveBeenCalledTimes(1);
  remote = recordIntent({ earned: ["LIGHTS_ON"] });
  retryAchievementSync();
  await flush();
  expect(f.journal.getSnapshot().progress.earned).toEqual(["LIGHTS_ON"]);
  expect(merge).toHaveBeenCalledTimes(2);
  stop();
});
test("pauses hidden network work and retries failed transactions with backoff", async () => {
  const f = fixture("alice");
  const merge = jest.fn().mockRejectedValue(new Error("offline"));
  const stop = startAchievementServices(f.observer, f.journal, { merge });
  await flush();
  expect(merge).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(29_999);
  await flush();
  expect(merge).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(1);
  await flush();
  expect(merge).toHaveBeenCalledTimes(2);
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: true,
  });
  document.dispatchEvent(new Event("visibilitychange"));
  retryAchievementSync();
  jest.advanceTimersByTime(300_000);
  await flush();
  expect(merge).toHaveBeenCalledTimes(2);
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: false,
  });
  merge.mockImplementation(async (_uid, local) => local);
  document.dispatchEvent(new Event("visibilitychange"));
  await flush();
  expect(merge).toHaveBeenCalledTimes(3);
  expect(f.journal.getSnapshot().sync).toBe("synced");
  stop();
});

test("drains a deliberate refresh requested during an unchanged in-flight merge", async () => {
  const f = fixture("alice");
  let finish!: (value: ReturnType<typeof emptyRecord>) => void;
  const merge = jest
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          finish = done;
        }),
    )
    .mockImplementation(async (_uid, local) => local);
  const stop = startAchievementServices(f.observer, f.journal, { merge });
  await flush();
  retryAchievementSync();
  finish(emptyRecord());
  await flush();
  expect(merge).toHaveBeenCalledTimes(2);
  expect(f.journal.getSnapshot().sync).toBe("synced");
  stop();
});

test("initial cloud ownership does not discard an asynchronous native achievement read", async () => {
  const f = fixture("alice");
  let finish!: (record: ReturnType<typeof emptyRecord>) => void;
  window.electrifyDesktop = {
    apiVersion: 1,
    readAchievements: () =>
      new Promise((done) => {
        finish = done;
      }),
    getState: async () => ({ steam: { available: false } }),
    onStateChanged: () => () => {},
  } as unknown as DesktopBridge;
  const merge = jest.fn(async (_uid, local) => local);
  const stop = startAchievementServices(f.observer, f.journal, { merge });
  await flush();
  finish(recordIntent({ earned: ["LIGHTS_ON"] }));
  await flush();
  expect(f.journal.getSnapshot().progress.earned).toEqual(["LIGHTS_ON"]);
  stop();
  delete window.electrifyDesktop;
});

test("Steam tutorial progress arriving after startup reaches the active journal", async () => {
  const f = fixture("steam:alice");
  const readAchievements = jest.fn(async () => emptyRecord());
  window.electrifyDesktop = {
    apiVersion: 1,
    readAchievements,
    getState: async () => ({ steam: { available: true } }),
    onStateChanged: () => () => {},
  } as unknown as DesktopBridge;
  const stop = startAchievementServices(f.observer, f.journal);
  await flush();
  expect(f.journal.getSnapshot().progress.tutorials).toEqual([]);
  readAchievements.mockResolvedValue({ ...emptyRecord(), tutorials: [0, 1] });
  jest.advanceTimersByTime(30_000);
  await flush();
  expect(f.journal.getSnapshot().progress.tutorials).toEqual([0, 1]);
  expect(f.journal.getSnapshot().notifications).toEqual([]);
  stop();
});
test("followers receive account-scoped sync status without duplicate merges", async () => {
  const leader = fixture("alice"),
    follower = fixture("alice");
  const merge = jest.fn(async (_uid, local) => local);
  const stopLeader = startAchievementServices(leader.observer, leader.journal, {
    merge,
  });
  await flush();
  const stopFollower = startAchievementServices(
    follower.observer,
    follower.journal,
    { merge },
  );
  await flush();
  expect(merge).toHaveBeenCalledTimes(1);
  expect(follower.journal.getSnapshot().sync).toBe("synced");
  const key = "electrify-sync:achievements:alice:status";
  localStorage.setItem(key, JSON.stringify("failed"));
  window.dispatchEvent(new StorageEvent("storage", { key }));
  expect(follower.journal.getSnapshot().sync).toBe("failed");
  stopLeader();
  stopFollower();
});

test("online Standard resume treats the first active snapshot as earlier evidence", () => {
  const f = fixture();
  const stop = startAchievementServices(f.observer, f.journal);
  const state = f.observer.getState();
  state.ui = { ...state.ui, evidenceRunId: 9 };
  state.saves = { ...state.saves, transitioning: true };
  const progress = f.game().desktopAchievements!;
  f.publish({
    inGame: true,
    multiplayer: { seat: "guest", standardSetup: true },
    customScenario: { coopSetupMode: "standard" } as GameType["customScenario"],
    desktopAchievements: { ...progress, earned: ["LIGHTS_ON"] },
  });
  f.observer.getState().saves.transitioning = false;
  f.publish();
  expect(f.journal.getSnapshot().progress.earned).toEqual([]);
  f.publish({
    desktopAchievements: { ...progress, earned: ["LIGHTS_ON", "FOUR_NINES"] },
  });
  expect(f.journal.getSnapshot().progress.earned).toEqual(["FOUR_NINES"]);
  stop();
});
