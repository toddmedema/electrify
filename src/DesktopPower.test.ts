import { CloudSaveSync } from "./CloudSaveSync";
import { DesktopSaveTransport } from "./DesktopSaveTransport";
import savesReducer, {
  initialSaveLibrary,
  SaveLibraryState,
} from "./SaveLibrary";
import { waitFor } from "@testing-library/react";
import {
  retryDesktopCloud,
  initializeDesktopSaves,
  startDesktopSaves,
} from "./DesktopSaves";
import type { DesktopBridge, DesktopPowerState, DesktopState } from "./Desktop";
import type { AppStore } from "./Store";
import {
  checkpointForDesktopExit,
  renewDesktopSaveWriter,
  releaseDesktopSaveWriter,
  refreshSavedGames,
} from "./SaveSession";
import { registerShutdownCheckpoint } from "./desktop/Shutdown";

jest.mock("./SaveSession", () => ({
  saveRepository: {
    list: async () => [],
    pendingCloudDeletes: async () => [],
    initialize: async () => {},
    recoverDesktopWriterLeases: async () => {},
    markDesktopInitialized: async () => {},
    backup: async () => ({ version: 1, saves: [], payloads: [], sync: [] }),
    subscribe: () => () => {},
  },
  checkpointForDesktopExit: jest.fn().mockResolvedValue(undefined),
  renewDesktopSaveWriter: jest.fn().mockResolvedValue(undefined),
  releaseDesktopSaveWriter: jest.fn().mockResolvedValue(undefined),
  refreshSavedGames: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("./CloudSaveSync", () => ({
  AUTO_CLOUD_SAVE_MS: 60000,
  CloudSaveSync: class {
    sync = mockSync;
  },
}));
jest.mock("./SaveEffects", () => ({
  subscribeCloudSaveRequests: () => () => {},
}));

const mockSync = jest.fn<
  ReturnType<CloudSaveSync["sync"]>,
  Parameters<CloudSaveSync["sync"]>
>();
async function settle() {
  for (let i = 0; i < 30; i++) await Promise.resolve();
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function fixture(steamId?: string) {
  let stateChanged!: (state: DesktopState) => void;
  const state: DesktopState = {
    display: { fullscreen: false, width: 1280, height: 720, resolutions: [] },
    steam: { steamId, available: true, online: true, cloudEnabled: !!steamId },
    power: { phase: "awake", generation: 0 },
  };
  let changed!: (power: DesktopPowerState) => void;
  const desktop = {
    apiVersion: 1,
    getState: jest.fn().mockResolvedValue(state),
    onPowerStateChanged: (listener: typeof changed) => {
      changed = listener;
      return jest.fn();
    },
    onStateChanged: (listener: typeof stateChanged) => {
      stateChanged = listener;
      return () => {};
    },
    onBeforeQuit: () => () => {},
    readyAfterResume: jest.fn().mockResolvedValue(undefined),
    readSaveLibrary: jest
      .fn()
      .mockResolvedValue({ local: null, cloud: null, cloudState: "disabled" }),
    writeSaveLibrary: jest.fn().mockResolvedValue({ cloudState: "disabled" }),
  } as unknown as DesktopBridge;
  window.electrifyDesktop = desktop;
  let saves: SaveLibraryState = {
    ...initialSaveLibrary,
    cloudUid: steamId && "steam:" + steamId,
    cloudFailures: [{ id: "previous", reason: "stale" }],
  };
  const store = {
    dispatch: jest.fn((action) => {
      saves = savesReducer(saves, action);
    }),
    getState: () => ({ saves }),
  } as unknown as AppStore;
  await initializeDesktopSaves();
  const stop = startDesktopSaves(store);
  return {
    desktop,
    changeSteam: (id: string | undefined, online = true) => {
      state.steam = { ...state.steam, steamId: id, online };
      stateChanged(state);
    },
    changed: (power: DesktopPowerState) => changed(power),
    stop,
    store,
  };
}
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  (refreshSavedGames as jest.Mock).mockResolvedValue(undefined);
  (checkpointForDesktopExit as jest.Mock).mockResolvedValue(undefined);
  (renewDesktopSaveWriter as jest.Mock).mockResolvedValue(undefined);
});
afterEach(() => {
  delete window.electrifyDesktop;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test("sleep checkpoints solo and co-op progress without releasing the writer; wake waits for disk", async () => {
  const f = await fixture();
  const shared = deferred();
  const participant = jest.fn().mockReturnValue(shared.promise);
  const stopParticipant = registerShutdownCheckpoint(participant);
  const disk = deferred();
  (f.desktop.writeSaveLibrary as jest.Mock).mockReturnValueOnce(disk.promise);
  try {
    f.changed({ phase: "suspended", generation: 1 });
    f.changed({ phase: "resuming", generation: 2 });
    await settle();
    expect(participant).toHaveBeenCalledWith("suspend");
    expect(checkpointForDesktopExit).toHaveBeenCalledTimes(1);
    expect(f.desktop.writeSaveLibrary).toHaveBeenCalledTimes(1);
    expect(f.desktop.readyAfterResume).not.toHaveBeenCalled();
    expect(releaseDesktopSaveWriter).not.toHaveBeenCalled();
    disk.resolve();
    shared.resolve();
    await waitFor(() =>
      expect(f.desktop.readyAfterResume).toHaveBeenCalledWith(2),
    );
    expect(renewDesktopSaveWriter).toHaveBeenCalledTimes(1);
    expect(checkpointForDesktopExit).toHaveBeenCalledTimes(2);
    expect(f.desktop.writeSaveLibrary).toHaveBeenCalledTimes(2);
    expect(releaseDesktopSaveWriter).not.toHaveBeenCalled();
  } finally {
    stopParticipant();
    f.stop();
  }
});

test("a second sleep prevents an old asynchronous wake from enabling native input", async () => {
  const f = await fixture();
  const renewal = deferred();
  (renewDesktopSaveWriter as jest.Mock).mockReturnValueOnce(renewal.promise);
  try {
    f.changed({ phase: "resuming", generation: 2 });
    await settle();
    f.changed({ phase: "suspended", generation: 3 });
    renewal.resolve();
    await settle();
    expect(f.desktop.readyAfterResume).not.toHaveBeenCalled();
    f.changed({ phase: "resuming", generation: 4 });
    await waitFor(() =>
      expect(f.desktop.readyAfterResume).toHaveBeenCalledWith(4),
    );
    expect(f.desktop.readyAfterResume).toHaveBeenCalledTimes(1);
  } finally {
    f.stop();
  }
});

test("a failed wake lease renewal reports a local save error and still returns UI control", async () => {
  const f = await fixture();
  (renewDesktopSaveWriter as jest.Mock).mockRejectedValueOnce(
    new Error("Writer changed"),
  );
  try {
    f.changed({ phase: "resuming", generation: 2 });
    await settle();
    expect(f.store.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({ saveState: "failed" }),
      }),
    );
    expect(f.desktop.readyAfterResume).toHaveBeenCalledWith(2);
    expect(releaseDesktopSaveWriter).not.toHaveBeenCalled();
  } finally {
    f.stop();
  }
});

it.each(
  [[{ id: "current", reason: "upload failed" }], []].map((cloudFailures) => ({
    cloudFailures,
  })),
)(
  "updates Steam failures to $cloudFailures before the final library read fails",
  async ({ cloudFailures }) => {
    mockSync.mockResolvedValue({
      conflicts: false,
      deferred: false,
      cloudFailures,
    });
    jest
      .spyOn(DesktopSaveTransport.prototype, "library")
      .mockRejectedValueOnce(new Error("disk"));
    const f = await fixture("1");
    try {
      await settle();
      expect(f.store.getState().saves.cloudState).toBe("failed");
      expect(f.store.getState().saves.cloudFailures).toEqual(cloudFailures);
    } finally {
      f.stop();
    }
  },
);

it.each(["online", "offline", "stopped", "unchanged", "signed out"] as const)(
  "coalesces a Steam switch during publication (%s)",
  async (mode) => {
    mockSync.mockResolvedValue({
      conflicts: false,
      deferred: false,
      cloudFailures: [{ id: "failed", reason: "offline" }],
      incompatibleCloudSaves: [
        { id: "old", code: "unsupported", version: "v1" },
      ],
    });
    const blocked = deferred();
    const publish = jest
      .spyOn(DesktopSaveTransport.prototype, "publish")
      .mockImplementationOnce(async () => {
        await blocked.promise;
        return { cloudState: "ready" };
      });
    const f = await fixture("1");
    try {
      await settle();
      expect(publish).toHaveBeenCalledTimes(1);
      if (mode === "unchanged") f.changeSteam("1");
      else if (mode === "signed out") f.changeSteam(undefined);
      else {
        f.changeSteam("2");
        f.changeSteam("3", mode !== "offline");
        f.changeSteam("3", mode !== "offline");
      }
      if (mode === "stopped") f.stop();
      blocked.resolve();
      await settle();
      await settle();
      const expected = {
        "signed out": {
          cloudUid: undefined,
          cloudState: "offline",
          cloudFailures: [],
          incompatibleCloudSaves: [],
        },
        offline: { cloudUid: "steam:3", cloudState: "offline" },
        online: { cloudUid: "steam:3" },
        stopped: { cloudUid: "steam:1" },
        unchanged: { cloudUid: "steam:1" },
      };
      expect(f.store.getState().saves).toMatchObject(expected[mode]);
      expect(mockSync.mock.calls.map(([uid]) => uid)).toEqual(
        mode === "online" ? ["steam:1", "steam:3"] : ["steam:1"],
      );
    } finally {
      f.stop();
    }
  },
);

it.each(["current", "stopped", "switched"])(
  "coalesces explicit Steam retries after the queue snapshot (%s)",
  async (mode) => {
    const blocked = deferred();
    const queue: string[] = [];
    const snapshots: string[][] = [];
    mockSync.mockImplementation(async (uid) => {
      snapshots.push(uid === "steam:1" ? [...queue] : []);
      await blocked.promise;
      return { conflicts: false, deferred: false };
    });
    const f = await fixture("1");
    try {
      await settle();
      expect(snapshots).toEqual([[]]);
      queue.push("confirmed");
      retryDesktopCloud();
      retryDesktopCloud();
      f.changeSteam(mode === "switched" ? "2" : "1");
      if (mode === "stopped") f.stop();
      blocked.resolve();
      await settle();
      await settle();
      expect(snapshots).toEqual(
        mode === "current"
          ? [[], ["confirmed"]]
          : mode === "switched"
            ? [[], []]
            : [[]],
      );
    } finally {
      f.stop();
    }
  },
);
