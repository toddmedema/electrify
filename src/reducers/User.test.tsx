import { competitiveBest } from "../helpers/CompetitiveBests";
import { pendingSeasonScores } from "../helpers/SeasonScores";
import { invalidateLeaderboards, loadLeaderboard } from "../Leaderboard";
import { configureStore } from "@reduxjs/toolkit";
import userReducer, {
  delta,
  reset,
  saveDisplayName,
  fetchGlobalRank,
  loadProfile,
  logout,
  submitHighscore,
  restoreCompetitiveBests,
} from "./User";
import { UserType } from "../Types";

jest.mock("../AppVersion", () => ({ APP_VERSION: "26sept26-1507" }));

const mockAddDoc = jest.fn();
const mockOnSnapshot = jest.fn();
const mockTransaction = jest.fn();
const records = new Map<string, unknown>();
const commitScore = async (
  _db: unknown,
  run: (transaction: unknown) => Promise<unknown>,
) =>
  run({
    get: async ({ path }: { path: string }) => ({
      exists: () => records.has(path),
      data: () => records.get(path),
    }),
    set: ({ path }: { path: string }, value: unknown, options?: unknown) => {
      records.set(path, value);
      if (path.startsWith("scores/")) mockAddDoc({ name: "scores" }, value);
      else mockSetDoc({ path }, value, options);
    },
  });
const mockGetDoc = jest.fn();
const mockGetDocs = jest.fn();
const mockSetDoc = jest.fn();
const mockGetCount = jest.fn();
const mockBatchUpdate = jest.fn();
const mockBatchCommit = jest.fn();
const mockSignOut = jest.fn();

jest.mock("firebase/firestore", () => ({
  runTransaction: (...args: unknown[]) => mockTransaction(...args),
  onSnapshot: (...args: unknown[]) => mockOnSnapshot(...args),
  addDoc: (...args: unknown[]) => mockAddDoc(...args),
  collection: (_db: unknown, name: string) => ({ name }),
  doc: (_db: unknown, name: string, id: string) => ({ path: `${name}/${id}` }),
  getCountFromServer: (...args: unknown[]) => mockGetCount(...args),
  getDoc: (...args: unknown[]) => mockGetDoc(...args),
  getDocs: (...args: unknown[]) => mockGetDocs(...args),
  limit: (n: number) => ({ limit: n }),
  orderBy: (field: string) => ({ orderBy: field }),
  query: (...parts: unknown[]) => ({ parts }),
  serverTimestamp: () => "SERVER_TIMESTAMP",
  setDoc: (...args: unknown[]) => mockSetDoc(...args),
  where: (field: string, op: string, value: unknown) => ({ field, op, value }),
  writeBatch: () => ({ update: mockBatchUpdate, commit: mockBatchCommit }),
}));

jest.mock("../Globals", () => ({
  getDb: () => ({}),
  getLocalStorage: () => localStorage,
  logout: () => mockSignOut(),
}));

const SIGNED_IN: UserType = { uid: "player-1" };

function makeStore(user: UserType = {}) {
  return configureStore({
    reducer: { user: userReducer },
    preloadedState: { user },
  });
}

function aSubmission(score = 420) {
  return {
    score,
    scoreVersion: 3,
    outcome: "completed" as const,
    scoreBreakdown: { service: 400, financial: 20, environmental: 0 },
    scenarioId: 111,
    difficulty: "Employee" as const,
  };
}

function writesTo(name: string) {
  return mockAddDoc.mock.calls.filter((call) => call[0].name === name);
}

function silenceWarnings() {
  return jest.spyOn(console, "warn").mockImplementation(() => undefined);
}

beforeEach(() => {
  invalidateLeaderboards();
  jest.clearAllMocks();
  localStorage.clear();
  records.clear();
  mockTransaction.mockImplementation(commitScore);
  mockOnSnapshot.mockImplementation((_, notify) => {
    queueMicrotask(() => notify({ exists: () => true }));
    return jest.fn();
  });
  mockAddDoc.mockResolvedValue({ id: "score-1" });
  mockSetDoc.mockResolvedValue(undefined);
  mockGetDocs.mockResolvedValue({
    empty: true,
    docs: [],
    forEach: () => undefined,
  });
  mockBatchCommit.mockResolvedValue(undefined);
  mockSignOut.mockResolvedValue(undefined);
});

describe("scenario score versions", () => {
  const archived = { scoreVersion: 2, score: 9900, difficulty: "CEO", date: 1 };
  it.each([
    [101, 3],
    [108, 4],
    [111, 3],
    [116, 3],
    [117, 4],
    [126, 3],
  ])(
    "starts a new best on %i without changing historical keys",
    async (scenarioId, scoreVersion) => {
      const bests = {
        "101": archived,
        "v2:101": archived,
        ["v2:" + scenarioId]: archived,
      };
      const store = makeStore({ ...SIGNED_IN, bests });
      await store.dispatch(
        submitHighscore({ ...aSubmission(), scenarioId, scoreVersion }),
      );
      expect(writesTo("scores")[0][1]).toMatchObject({
        scenarioId,
        scoreVersion,
        outcome: "completed",
      });
      const key = "v" + scoreVersion + ":" + scenarioId;
      const current = expect.objectContaining({ scoreVersion, score: 420 });
      expect(mockSetDoc).toHaveBeenCalledWith(
        { path: "users/player-1" },
        { bests: { [key]: current }, updatedAt: "SERVER_TIMESTAMP" },
        { merge: true },
      );
      await store.dispatch(
        submitHighscore({ ...aSubmission(300), scenarioId, scoreVersion }),
      );
      expect(mockSetDoc).toHaveBeenCalledTimes(1);
      expect(store.getState().user.bests).toEqual({ ...bests, [key]: current });
    },
  );

  it.each([
    [108, 300, 9900],
    [111, 300, 9900],
    [108, 10000, 10000],
    [111, 10000, 10000],
  ])(
    "keeps scenario %i's higher archived best when a delayed profile reports %i",
    async (scenarioId, score, expected) => {
      const scoreVersion = scenarioId === 108 ? 4 : 3;
      const key = "v2:" + scenarioId;
      const store = makeStore({
        ...SIGNED_IN,
        bests: { [key]: archived, local: archived },
      });
      let finish!: (value: unknown) => void;
      mockGetDoc.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const pending = store.dispatch(loadProfile({ uid: SIGNED_IN.uid! }));
      await store.dispatch(
        submitHighscore({ ...aSubmission(), scenarioId, scoreVersion }),
      );
      finish({
        exists: () => true,
        data: () => ({
          bests: { [key]: { ...archived, score }, remote: archived },
        }),
      });
      await pending;
      expect(store.getState().user.bests).toEqual({
        local: archived,
        remote: archived,
        [key]: { ...archived, score: expected },
        ["v" + scoreVersion + ":" + scenarioId]: expect.objectContaining({
          scoreVersion,
          score: 420,
        }),
      });
      expect(mockSetDoc).toHaveBeenCalledTimes(1);
    },
  );
  it("only restores canonical current Steam bests", () => {
    const store = makeStore({ ...SIGNED_IN, bests: { "v2:108": archived } });
    const best = { ...archived, scoreVersion: 4, score: 400 };
    store.dispatch(
      restoreCompetitiveBests({
        uid: SIGNED_IN.uid!,
        bests: {
          "v4:108": best,
          "v3:101": best,
          "v3:111": archived,
          "v2:111": archived,
          "v2:101junk": archived,
          "v2:102": { ...archived, score: Infinity },
        },
      }),
    );
    expect(store.getState().user.bests).toEqual({
      "v2:108": archived,
      "v4:108": best,
    });
  });

  it.each([
    [101, 3],
    [108, 4],
  ])(
    "merges a late profile with a new best on %i",
    async (scenarioId, scoreVersion) => {
      const key = "v" + scoreVersion + ":" + scenarioId;
      const store = makeStore({ ...SIGNED_IN, bests: { "v2:111": archived } });
      let finish!: (value: unknown) => void;
      mockGetDoc.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const pending = store.dispatch(loadProfile({ uid: SIGNED_IN.uid! }));
      await store.dispatch(
        submitHighscore({ ...aSubmission(), scenarioId, scoreVersion }),
      );
      const stale = { ...archived, scoreVersion, score: 300 };
      finish({
        exists: () => true,
        data: () => ({
          bests: { "101": archived, "v2:108": archived, [key]: stale },
        }),
      });
      await pending;
      expect(store.getState().user.bests).toEqual({
        "101": archived,
        "v2:108": archived,
        "v2:111": archived,
        [key]: expect.objectContaining({ scoreVersion, score: 420 }),
      });
    },
  );

  it.each([[111, 3]])(
    "does not mirror a lower score after a higher best loads on %i",
    async (scenarioId, scoreVersion) => {
      const key = "v" + scoreVersion + ":" + scenarioId;
      const store = makeStore(SIGNED_IN);
      let finish!: (value: unknown) => void;
      mockAddDoc.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const pending = store.dispatch(
        submitHighscore({ ...aSubmission(), scenarioId, scoreVersion }),
      );
      const higher = { ...archived, scoreVersion };
      mockGetDoc.mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ bests: { [key]: higher } }),
      });
      await store.dispatch(loadProfile({ uid: SIGNED_IN.uid! }));
      finish({ id: "row" });
      await pending;
      expect(mockSetDoc).not.toHaveBeenCalled();
      expect(store.getState().user.bests).toEqual({ [key]: higher });
    },
  );
});

describe("submitHighscore", () => {
  it("keeps the local Valley best across failed publications", async () => {
    const store = makeStore(SIGNED_IN);
    for (const score of [640, 500]) {
      mockTransaction.mockRejectedValueOnce(new Error("offline"));
      await store.dispatch(
        submitHighscore({
          ...aSubmission(score),
          scenarioId: 116,
          scoreVersion: 3,
        }),
      );
      expect(competitiveBest(store.getState().user.bests, 116)?.score).toBe(
        640,
      );
      expect(
        pendingSeasonScores("player-1").map((r) => r.submission.score),
      ).toContain(score);
    }
    expect(mockSetDoc).not.toHaveBeenCalled();
    expect(records.size).toBe(0);
    expect(writesTo("scores")).toHaveLength(0);
  });

  it("does not credit a failed Valley publication to another account", async () => {
    const store = makeStore(SIGNED_IN);
    let fail!: () => void;
    const started = new Promise<void>((resolve) =>
      mockTransaction.mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            fail = () => reject(new Error("offline"));
            resolve();
          }),
      ),
    );
    const pending = store.dispatch(
      submitHighscore({
        ...aSubmission(640),
        scenarioId: 116,
        scoreVersion: 3,
      }),
    );
    await started;
    store.dispatch(delta({ uid: "other" }));
    fail();
    await pending;
    expect(competitiveBest(store.getState().user.bests, 116)).toBeUndefined();
    expect(pendingSeasonScores("player-1")).toHaveLength(1);
  });

  it("keeps a higher Valley best committed by another tab while publication was pending", async () => {
    const store = makeStore(SIGNED_IN);
    const higher = { score: 999, scoreVersion: 3, date: 1, difficulty: "CEO" };
    records.set("users/player-1", { bests: { "v3:116": higher } });
    await store.dispatch(
      submitHighscore({ ...aSubmission(), scenarioId: 116, scoreVersion: 3 }),
    );
    expect(writesTo("scores")).toHaveLength(1);
    expect(mockSetDoc).not.toHaveBeenCalled();
    expect(store.getState().user.bests?.["v3:116"]).toEqual(higher);
  });

  it("does not flush a waiting Valley score after an account switch", async () => {
    const store = makeStore(SIGNED_IN);
    mockOnSnapshot.mockReturnValueOnce(jest.fn());
    const pending = store.dispatch(
      submitHighscore({ ...aSubmission(), scenarioId: 116, scoreVersion: 3 }),
    );
    store.dispatch(delta({ uid: "other" }));
    mockOnSnapshot.mock.calls[0][1]({ exists: () => true });
    await pending;
    expect(mockTransaction).not.toHaveBeenCalled();
    expect(writesTo("scores")).toHaveLength(0);
  });

  it("replays a closed Valley board after reload only for the original account", async () => {
    const original = makeStore(SIGNED_IN);
    const score = { ...aSubmission(), scenarioId: 116, scoreVersion: 3 };
    mockOnSnapshot.mockReturnValueOnce(jest.fn());
    void original.dispatch(submitHighscore(score));
    mockOnSnapshot.mock.calls[0][1]({ exists: () => false });
    expect(writesTo("scores")).toHaveLength(0);
    // Discard this store and listener. Only browser storage survives the reload.
    async function login(uid: string) {
      const next = makeStore({ uid });
      mockGetDoc.mockResolvedValueOnce({
        exists: () => true,
        data: () => ({}),
      });
      await next.dispatch(loadProfile({ uid }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      return next;
    }
    await login("other");
    expect(mockOnSnapshot).toHaveBeenCalledTimes(1);
    mockTransaction.mockRejectedValueOnce(new Error("offline"));
    await login("player-1");
    expect(mockTransaction).toHaveBeenCalledTimes(1);
    expect(writesTo("scores")).toHaveLength(0);
    mockTransaction.mockImplementationOnce(async (db, run) => {
      await commitScore(db, run);
      throw new Error("lost acknowledgement");
    });
    await login("player-1");
    expect(writesTo("scores")).toHaveLength(1);
    expect(writesTo("scores")[0][1]).toMatchObject({
      ...score,
      uid: "player-1",
      appVersion: "26sept26-1507",
    });
    expect(records.get("users/player-1")).toMatchObject({
      bests: { "v3:116": { score: 420 } },
    });
    await login("player-1");
    expect(mockTransaction).toHaveBeenCalledTimes(3);
    await login("player-1");
    expect(mockTransaction).toHaveBeenCalledTimes(3);
    expect(writesTo("scores")).toHaveLength(1);
  });
  it.each([
    [115, 3],
    [108, 4],
  ])(
    "queues municipal scenario %i until the release is open, preserving archived bests",
    async (scenarioId, scoreVersion) => {
      const previous = {
        score: 9999,
        scoreVersion: scoreVersion - 1,
        difficulty: "CEO",
        date: 1,
      };
      const historicalKey = "v" + previous.scoreVersion + ":" + scenarioId;
      const currentKey = "v" + scoreVersion + ":" + scenarioId;
      const store = makeStore({
        ...SIGNED_IN,
        bests: { [historicalKey]: previous },
      });
      mockOnSnapshot.mockReturnValueOnce(jest.fn());
      void store.dispatch(
        submitHighscore({ ...aSubmission(), scenarioId, scoreVersion }),
      );
      const [marker, notify] = mockOnSnapshot.mock.calls[0];
      expect(marker.path).toBe("scoreSeasons/municipal-utilities-v1");
      notify({ exists: () => false });
      expect(writesTo("scores")).toHaveLength(0);
      expect(pendingSeasonScores("player-1")).toHaveLength(1);
      expect(pendingSeasonScores("other")).toHaveLength(0);
      records.set("users/player-1", { bests: { [historicalKey]: previous } });
      const next = makeStore({
        ...SIGNED_IN,
        bests: { [historicalKey]: previous },
      });
      mockGetDoc.mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ bests: { [historicalKey]: previous } }),
      });
      await next.dispatch(loadProfile({ uid: "player-1" }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(writesTo("scores")).toHaveLength(1);
      expect(writesTo("scores")[0][1]).toMatchObject({
        scenarioId,
        scoreVersion,
      });
      expect(next.getState().user.bests).toMatchObject({
        [historicalKey]: previous,
        [currentKey]: { scoreVersion, score: 420 },
      });
      expect(pendingSeasonScores("player-1")).toHaveLength(0);
    },
  );
  it("retries a queued Legacy v3 result without replacing the v4 best", async () => {
    const store = makeStore(SIGNED_IN);
    const id = "a".repeat(21);
    const submission = { ...aSubmission(), scenarioId: 117 };
    await store.dispatch(submitHighscore(submission));
    expect(writesTo("scores")).toHaveLength(0);
    expect(pendingSeasonScores("player-1")).toHaveLength(0);
    localStorage.setItem(
      "gated-score:player-1:" + id,
      JSON.stringify({
        uid: "player-1",
        id,
        date: 1,
        appVersion: "1.0",
        submission,
      }),
    );
    const active = { score: 65, scoreVersion: 4, difficulty: "CEO", date: 2 };
    mockGetDoc.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({ bests: { "v4:117": active } }),
    });
    await store.dispatch(loadProfile({ uid: "player-1" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(writesTo("scores")).toHaveLength(1);
    expect(writesTo("scores")[0][1]).toMatchObject({
      ...submission,
      appVersion: "1.0",
    });
    expect(mockOnSnapshot.mock.calls[0][0]).toEqual({
      path: "scoreSeasons/municipal-utilities-v1",
    });
    expect(mockSetDoc).toHaveBeenCalledTimes(1);
    expect(mockSetDoc).toHaveBeenCalledWith(
      { path: "users/player-1" },
      {
        bests: {
          "v3:117": expect.objectContaining({ score: 420, scoreVersion: 3 }),
        },
        updatedAt: "SERVER_TIMESTAMP",
      },
      { merge: true },
    );
    expect(pendingSeasonScores("player-1")).toHaveLength(0);
    expect(store.getState().user.bests).toMatchObject({
      "v3:117": { score: 420, scoreVersion: 3 },
      "v4:117": active,
    });
  });
  it("holds a Valley score until publication and then posts it once as v3", async () => {
    const store = makeStore(SIGNED_IN);
    const unsubscribe = jest.fn();
    mockOnSnapshot.mockReturnValueOnce(unsubscribe);
    const pending = store.dispatch(
      submitHighscore({ ...aSubmission(), scenarioId: 116, scoreVersion: 3 }),
    );
    expect(writesTo("scores")).toHaveLength(0);
    const [marker, notify] = mockOnSnapshot.mock.calls[0];
    expect(marker.path).toBe("scoreSeasons/116-v3");
    notify({ exists: () => false });
    await Promise.resolve();
    expect(writesTo("scores")).toHaveLength(0);
    notify({ exists: () => true });
    await pending;
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(writesTo("scores")).toHaveLength(1);
    expect(writesTo("scores")[0][1]).toMatchObject({
      scenarioId: 116,
      scoreVersion: 3,
      uid: SIGNED_IN.uid,
    });
  });
  it.each([
    [101, 2, 3],
    [108, 3, 4],
    [116, 2, 3],
  ])(
    "does not move a previous season's result onto the active board for %i",
    async (scenarioId, oldVersion, currentVersion) => {
      const store = makeStore(SIGNED_IN);
      const previous = {
        ...aSubmission(),
        scenarioId,
        scoreVersion: oldVersion,
      };
      await store.dispatch(submitHighscore(previous));
      expect(writesTo("scores")).toHaveLength(0);
      expect(
        store.getState().user.bests?.["v" + currentVersion + ":" + scenarioId],
      ).toBeUndefined();
    },
  );

  it("merges delayed Steam hydration without replacing a newer personal best or legacy records", () => {
    const legacy = { score: 9999, difficulty: "CEO", date: 1 };
    const higher = { scoreVersion: 3, score: 900, difficulty: "CEO", date: 2 };
    const store = makeStore({
      ...SIGNED_IN,
      bests: { "101": legacy, "v3:101": higher },
    });
    const restored = {
      scoreVersion: 3,
      score: 800,
      difficulty: "Employee",
      date: 1,
    };
    store.dispatch(
      restoreCompetitiveBests({
        uid: SIGNED_IN.uid!,
        bests: { "v3:101": restored },
      }),
    );
    expect(store.getState().user.bests).toEqual({
      "101": legacy,
      "v3:101": higher,
    });
    store.dispatch(
      restoreCompetitiveBests({
        uid: "another-account",
        bests: { "v2:102": restored },
      }),
    );
    expect(store.getState().user.bests?.["v2:102"]).toBeUndefined();
  });
  it.each(["bankrupt", "fired"] as const)(
    "rejects a %s result before any score or personal-best write",
    async (outcome) => {
      const store = makeStore(SIGNED_IN);
      await store.dispatch(submitHighscore({ ...aSubmission(), outcome }));
      expect(mockAddDoc).not.toHaveBeenCalled();
      expect(mockSetDoc).not.toHaveBeenCalled();
      expect(store.getState().user.bests).toBeUndefined();
    },
  );

  it("starts a current competitive best without replacing the legacy record", async () => {
    const legacy = { score: 9999, difficulty: "CEO", date: 1 };
    const store = makeStore({ ...SIGNED_IN, bests: { "101": legacy } });
    await store.dispatch(submitHighscore(aSubmission()));
    expect(store.getState().user.bests?.["101"]).toEqual(legacy);
    expect(store.getState().user.bests?.["v3:111"]?.score).toBe(420);
    expect(writesTo("scores")[0][1]).toMatchObject({
      scoreVersion: 3,
      outcome: "completed",
    });
  });
  it("writes nothing for a player who isn't signed in", async () => {
    await makeStore().dispatch(submitHighscore(aSubmission()));
    expect(mockAddDoc).not.toHaveBeenCalled();
  });

  it("submits the score with its build version", async () => {
    await makeStore(SIGNED_IN).dispatch(submitHighscore(aSubmission()));
    expect(mockAddDoc).toHaveBeenCalledTimes(1);
    expect(writesTo("scores")[0][1]).toMatchObject({
      score: 420,
      appVersion: "26sept26-1507",
    });
  });

  // Denormalized onto the score so that drawing a fifty row board is one query rather than
  // fifty-one, and so a board row survives the profile it came from being unreadable
  it("carries the player's leaderboard name onto the score", async () => {
    await makeStore({ ...SIGNED_IN, displayName: "Ada" }).dispatch(
      submitHighscore(aSubmission()),
    );
    expect(writesTo("scores")[0][1].displayName).toBe("Ada");
  });

  it("leaves the name off a score set before one was picked", async () => {
    await makeStore(SIGNED_IN).dispatch(submitHighscore(aSubmission()));
    // Firestore rejects a document carrying an undefined field
    expect("displayName" in writesTo("scores")[0][1]).toBe(false);
  });

  it("records a first score as the personal best", async () => {
    const store = makeStore(SIGNED_IN);
    await store.dispatch(submitHighscore(aSubmission(640)));

    expect(store.getState().user.bests?.["v3:111"].score).toBe(640);
    // Mirrored onto the profile document too, so it survives a new browser
    const [ref, data] = mockSetDoc.mock.calls[0];
    expect(ref.path).toBe("users/player-1");
    expect(data.bests["v3:111"].score).toBe(640);
    expect(data.bests["v3:111"].appVersion).toBe("26sept26-1507");
  });

  it("replaces the personal best only when the run beat it", async () => {
    const store = makeStore({
      ...SIGNED_IN,
      bests: {
        "v3:111": { scoreVersion: 3, score: 640, difficulty: "VP", date: 1 },
      },
    });

    await store.dispatch(submitHighscore(aSubmission(500)));
    expect(store.getState().user.bests?.["v3:111"].score).toBe(640);
    expect(mockSetDoc).not.toHaveBeenCalled();

    await store.dispatch(submitHighscore(aSubmission(812)));
    expect(store.getState().user.bests?.["v3:111"]).toEqual(
      expect.objectContaining({ score: 812, difficulty: "Employee" }),
    );
  });

  // Every scenario keeps its own best, so beating one must not wipe the others
  it("leaves other scenarios' bests alone", async () => {
    const store = makeStore({
      ...SIGNED_IN,
      bests: { "102": { score: 900, difficulty: "CEO", date: 1 } },
    });
    await store.dispatch(submitHighscore(aSubmission()));
    expect(store.getState().user.bests?.["102"].score).toBe(900);
    expect(store.getState().user.bests?.["v3:111"].score).toBe(420);
  });
});

describe("loadProfile", () => {
  it("takes the name and bests off an existing profile", async () => {
    mockGetDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({
        displayName: "Ada",
        bests: {
          "v2:101": { scoreVersion: 2, score: 640, difficulty: "VP", date: 1 },
        },
      }),
    });
    const store = makeStore(SIGNED_IN);
    await store.dispatch(loadProfile({ uid: "player-1" }));

    const user = store.getState().user;
    expect(user.displayName).toBe("Ada");
    expect(user.bests?.["v2:101"].score).toBe(640);
    expect(user.profileLoaded).toBe(true);
    expect(user.needsDisplayName).toBe(false);
  });

  it("creates a profile on first login and asks for a name", async () => {
    mockGetDoc.mockResolvedValue({ exists: () => false });
    const store = makeStore(SIGNED_IN);
    await store.dispatch(loadProfile({ uid: "player-1" }));

    expect(mockSetDoc.mock.calls[0][0].path).toBe("users/player-1");
    expect(store.getState().user.needsDisplayName).toBe(true);
  });

  /**
   * The profile is a leaderboard nicety. Rules that haven't been deployed yet, or a player on a
   * plane, must not leave the game prompting for a name it could not save anyway.
   */
  it("doesn't prompt for a name it couldn't store", async () => {
    const warn = silenceWarnings();
    mockGetDoc.mockRejectedValue(new Error("permission-denied"));
    const store = makeStore(SIGNED_IN);
    await store.dispatch(loadProfile({ uid: "player-1" }));

    expect(store.getState().user.profileLoaded).toBe(true);
    expect(store.getState().user.needsDisplayName).toBeFalsy();
    warn.mockRestore();
  });
});

describe("saveDisplayName", () => {
  it("saves a normalized name only on the profile and merges other fields", async () => {
    const store = makeStore(SIGNED_IN);
    await store.dispatch(saveDisplayName("  Ada Lovelace "));
    expect(mockSetDoc).toHaveBeenCalledTimes(1);
    expect(mockSetDoc).toHaveBeenCalledWith(
      { path: "users/player-1" },
      { displayName: "Ada Lovelace", updatedAt: "SERVER_TIMESTAMP" },
      { merge: true },
    );
    expect(mockGetDoc).not.toHaveBeenCalled();
    expect(store.getState().user.displayName).toBe("Ada Lovelace");
    expect(store.getState().user.needsDisplayName).toBe(false);
  });

  it("allows two players to save the same name", async () => {
    const first = makeStore(SIGNED_IN);
    const second = makeStore({ uid: "player-2" });
    await first.dispatch(saveDisplayName("Ada"));
    await second.dispatch(saveDisplayName("Ada"));
    expect(first.getState().user.displayName).toBe("Ada");
    expect(second.getState().user.displayName).toBe("Ada");
    expect(mockSetDoc.mock.calls.map(([ref]) => ref.path)).toEqual([
      "users/player-1",
      "users/player-2",
    ]);
  });

  it("renames a profile, including case-only changes", async () => {
    const store = makeStore({ ...SIGNED_IN, displayName: "Ada" });
    await store.dispatch(saveDisplayName("ada"));
    expect(store.getState().user.displayName).toBe("ada");
    await store.dispatch(saveDisplayName("Grace"));
    expect(store.getState().user.displayName).toBe("Grace");
  });

  it("rejects an invalid name without touching Firestore", async () => {
    const result = await makeStore(SIGNED_IN).dispatch(saveDisplayName("!!"));
    expect(saveDisplayName.rejected.match(result)).toBe(true);
    expect(mockSetDoc).not.toHaveBeenCalled();
  });

  it("rejects when nobody is logged in", async () => {
    const result = await makeStore().dispatch(saveDisplayName("Ada"));
    expect(saveDisplayName.rejected.match(result)).toBe(true);
    expect(result.payload).toMatch(/logged in/);
  });

  it("reports a failed write rather than changing the previous name", async () => {
    const warn = silenceWarnings();
    mockSetDoc.mockRejectedValueOnce(new Error("unavailable"));
    const store = makeStore({ ...SIGNED_IN, displayName: "Grace" });
    const result = await store.dispatch(saveDisplayName("Ada"));

    expect(saveDisplayName.rejected.match(result)).toBe(true);
    expect(store.getState().user.displayName).toBe("Grace");
    expect(mockGetDocs).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  // Cosmetic, and explicitly best effort: a rename must not fail because old rows couldn't be
  // refreshed
  it("keeps the name when backfilling old scores fails", async () => {
    const warn = silenceWarnings();
    mockGetDocs.mockRejectedValue(new Error("permission-denied"));
    const store = makeStore(SIGNED_IN);
    await store.dispatch(saveDisplayName("Ada"));

    expect(store.getState().user.displayName).toBe("Ada");
    warn.mockRestore();
  });

  it("rewrites the name on the player's own old scores", async () => {
    mockGetDocs.mockResolvedValue({
      empty: false,
      docs: [],
      forEach: (fn: (d: { ref: string }) => void) => {
        fn({ ref: "scores/a" });
        fn({ ref: "scores/b" });
      },
    });
    await makeStore(SIGNED_IN).dispatch(saveDisplayName("Ada"));
    // The backfill is deliberately not awaited by the thunk
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mockBatchUpdate).toHaveBeenCalledWith("scores/a", {
      displayName: "Ada",
    });
    expect(mockBatchCommit).toHaveBeenCalled();
  });
});

describe("logout", () => {
  it("drops the whole slice, not just the uid", async () => {
    const store = makeStore({
      ...SIGNED_IN,
      displayName: "Ada",
      bests: {
        "v2:101": { scoreVersion: 2, score: 640, difficulty: "VP", date: 1 },
      },
      profileLoaded: true,
    });
    await store.dispatch(logout());
    expect(store.getState().user).toEqual({});
  });

  // Sign-out failed, so the player is still signed in - clearing the slice would have shown them
  // a logged-out game they are not actually logged out of
  it("keeps the player signed in when sign-out fails", async () => {
    const warn = silenceWarnings();
    mockSignOut.mockRejectedValue(new Error("network"));
    const store = makeStore({ ...SIGNED_IN, displayName: "Ada" });
    await store.dispatch(logout());

    expect(store.getState().user.uid).toBe("player-1");
    warn.mockRestore();
  });
});

describe("fetchGlobalRank", () => {
  it.each([
    [101, 3],
    [108, 4],
    [111, 3],
  ])(
    "counts only better runs in the active version for %i",
    async (scenarioId, scoreVersion) => {
      mockGetCount.mockResolvedValue({ data: () => ({ count: 3 }) });
      expect(await fetchGlobalRank(scenarioId, 812)).toBe(4);
      // Strictly greater, so the player's own run never counts against them
      const { parts } = mockGetCount.mock.calls[0][0];
      expect(parts).toContainEqual({ field: "score", op: ">", value: 812 });
      expect(parts).toContainEqual({
        field: "scoreVersion",
        op: "==",
        value: scoreVersion,
      });
      expect(parts).toContainEqual({
        field: "outcome",
        op: "==",
        value: "completed",
      });
    },
  );
});

describe("async account ownership", () => {
  it.each(["reset", "switch"])(
    "ignores a previous profile after %s",
    async (transition) => {
      let finish!: (value: unknown) => void;
      mockGetDoc.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const store = makeStore(SIGNED_IN);
      const pending = store.dispatch(loadProfile({ uid: "player-1" }));
      store.dispatch(
        transition === "reset" ? reset() : delta({ uid: "player-2" }),
      );
      const current = store.getState().user;
      finish({
        exists: () => true,
        data: () => ({ displayName: "Old player" }),
      });
      await pending;
      expect(store.getState().user).toBe(current);
    },
  );

  it("ignores rejected profiles from an old account", async () => {
    let fail!: (reason: Error) => void;
    mockGetDoc.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );
    const store = makeStore(SIGNED_IN);
    const pending = store.dispatch(loadProfile({ uid: "player-1" }));
    store.dispatch(reset());
    fail(new Error("offline"));
    await pending;
    expect(store.getState().user).toEqual({});
  });

  it("keeps the latest profile when requests finish out of order", async () => {
    let finish!: (value: unknown) => void;
    mockGetDoc.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const store = makeStore(SIGNED_IN);
    const pending = store.dispatch(loadProfile({ uid: "player-1" }));
    mockGetDoc.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({ displayName: "New" }),
    });
    await store.dispatch(loadProfile({ uid: "player-1" }));
    finish({ exists: () => true, data: () => ({ displayName: "Old" }) });
    await pending;
    expect(store.getState().user.displayName).toBe("New");
  });

  it("ignores a pending rename after account changes", async () => {
    let finish!: () => void;
    mockSetDoc.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    const store = makeStore(SIGNED_IN);
    const pending = store.dispatch(saveDisplayName("Ada"));
    store.dispatch(delta({ uid: "player-2", displayName: "Grace" }));
    finish();
    expect((await pending).payload).toBe("Ada");
    expect(store.getState().user).toEqual({
      uid: "player-2",
      displayName: "Grace",
    });
  });

  it("ignores a pending score after sign-out", async () => {
    let finish!: (value: { id: string }) => void;
    mockAddDoc.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const store = makeStore(SIGNED_IN);
    const pending = store.dispatch(submitHighscore(aSubmission()));
    store.dispatch(reset());
    finish({ id: "score" });
    await pending;
    expect(mockSetDoc).not.toHaveBeenCalled();
    expect(store.getState().user).toEqual({});
  });
});

it("invalidates the shared public and private score caches after a submitted score", async () => {
  await loadLeaderboard(101, "Employee");
  await loadLeaderboard(101, "Employee", "player", SIGNED_IN.uid);
  expect(mockGetDocs).toHaveBeenCalledTimes(2);
  await makeStore(SIGNED_IN).dispatch(submitHighscore(aSubmission()));
  await loadLeaderboard(101, "Employee");
  await loadLeaderboard(101, "Employee", "player", SIGNED_IN.uid);
  expect(mockGetDocs).toHaveBeenCalledTimes(4);
});
it("invalidates boards when a name changes and again when its delayed backfill finishes", async () => {
  await loadLeaderboard(101, "Employee");
  let finish!: () => void;
  mockGetDocs.mockResolvedValueOnce({ empty: false, forEach: () => undefined });
  mockBatchCommit.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  await makeStore(SIGNED_IN).dispatch(saveDisplayName("Ada"));
  await loadLeaderboard(101, "Employee");
  expect(mockGetDocs).toHaveBeenCalledTimes(3);
  finish();
  await Promise.resolve();
  await Promise.resolve();
  await loadLeaderboard(101, "Employee");
  expect(mockGetDocs).toHaveBeenCalledTimes(4);
});
