import {
  pendingSeasonScores,
  publishSeasonScore,
} from "../helpers/SeasonScores";
import { measureFirestoreRead } from "../FirestoreReads";
import { invalidateLeaderboards } from "../Leaderboard";
import { createAsyncThunk, createSlice, PayloadAction } from "@reduxjs/toolkit";
import {
  BestScoreType,
  DifficultyType,
  ScoreBreakdownType,
  ScoreType,
  UserType,
  VictoryType,
} from "../Types";
import {
  addDoc,
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { getDb, logout as signOutOfFirebase } from "../Globals";
import {
  normalizeDisplayName,
  validateDisplayName,
} from "../helpers/DisplayName";
import { isDesktopApp } from "../Desktop";
import { APP_VERSION } from "../AppVersion";
import {
  scoreSeasonReleaseMarker,
  scoreVersionForScenario,
} from "../helpers/ScoreSeason";
import {
  competitiveBest,
  competitiveBestKey,
} from "../helpers/CompetitiveBests";

export const initialUser: UserType = {};

/**
 * The only slice these thunks read. Narrower than RootState on purpose: it keeps them dispatchable
 * against a store holding nothing but this reducer, which is what the tests do.
 */
interface UserSliceStateType {
  user: UserType;
}

// How many of a player's own scores a rename backfills. Denormalized names are a display
// convenience, so the cost of keeping them fresh is capped rather than unbounded -- and a
// Firestore batch tops out at 500 writes anyway
const RENAME_BACKFILL_LIMIT = 100;

export interface HighscoreSubmissionType {
  outcome: NonNullable<VictoryType["outcome"]>;
  score: number;
  scoreVersion: number;
  scoreBreakdown: ScoreBreakdownType; // For analytics purposes only
  scenarioId: number;
  difficulty: DifficultyType;
}

async function submitScore(
  uid: string,
  displayName: string | undefined,
  submission: HighscoreSubmissionType,
) {
  const scoreSubmission: ScoreType = {
    appVersion: APP_VERSION,
    scoreVersion: submission.scoreVersion,
    outcome: "completed",
    score: submission.score,
    scoreBreakdown: submission.scoreBreakdown, // For analytics purposes only
    scenarioId: submission.scenarioId,
    difficulty: submission.difficulty,
    date: serverTimestamp(),
    uid,
    // Denormalized so that rendering a board is one query rather than one plus a read per row
    ...(displayName ? { displayName } : {}),
  };
  try {
    await addDoc(collection(getDb(), "scores"), scoreSubmission);
    invalidateLeaderboards();
  } catch (err) {
    console.warn("Couldn't submit the score: ", err);
  }
}

/**
 * Mirrors a new personal best onto the profile document. Its own write and its own failure: a
 * board score that landed shouldn't be lost because the profile write didn't.
 */
async function saveBest(uid: string, scenarioId: number, best: BestScoreType) {
  try {
    await setDoc(
      doc(getDb(), "users", uid),
      {
        bests: { [competitiveBestKey(scenarioId)]: best },
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  } catch (err) {
    console.warn("Couldn't save your best score: ", err);
  }
}

/**
 * Rewrites the denormalized name on the player's own past scores, so old rows don't keep showing
 * the name they just left behind. Best effort by design: the board reads fine either way, and a
 * rename must not fail because a backfill did.
 */
async function backfillScoreNames(uid: string, displayName: string) {
  try {
    const db = getDb();
    const mine = await measureFirestoreRead(
      "profile.rename",
      () =>
        getDocs(
          query(
            collection(db, "scores"),
            where("uid", "==", uid),
            limit(RENAME_BACKFILL_LIMIT),
          ),
        ),
      (snapshot) => snapshot.docs.length,
    );
    if (mine.empty) {
      return;
    }
    const batch = writeBatch(db);
    mine.forEach((score) => batch.update(score.ref, { displayName }));
    await batch.commit();
    invalidateLeaderboards();
  } catch (err) {
    console.warn("Couldn't update the name on your old scores: ", err);
  }
}

/**
 * Where a score sits on the global board: one aggregate read counting the runs that beat it,
 * rather than downloading them.
 *
 * Counts runs, not distinct players, so someone holding the top three scores occupies three
 * ranks. That matches the board itself, which already lists one row per run.
 */
export async function fetchGlobalRank(
  scenarioId: number,
  score: number,
  difficulty: DifficultyType = "Employee",
): Promise<number> {
  if (process.env.REACT_APP_DESKTOP === "true" && isDesktopApp()) {
    const { desktopGlobalRank } = await import("../DesktopScores");
    return desktopGlobalRank(scenarioId, difficulty, score);
  }
  const better = await measureFirestoreRead("leaderboard.rank", () =>
    getCountFromServer(
      query(
        collection(getDb(), "scores"),
        where("scenarioId", "==", scenarioId),
        where("scoreVersion", "==", scoreVersionForScenario(scenarioId)),
        where("outcome", "==", "completed"),
        where("score", ">", score),
        orderBy("score", "desc"),
      ),
    ),
  );
  return better.data().count + 1;
}

export interface ProfileType {
  displayName?: string;
  bests?: { [scenarioId: string]: BestScoreType };
}

/**
 * Reads users/{uid} on login, creating it when it isn't there yet. A new profile is created empty
 * so the player can choose their public name.
 */
export const loadProfile = createAsyncThunk<
  ProfileType,
  { uid: string; googleDisplayName?: string | null },
  { state: UserSliceStateType }
>("user/loadProfile", async ({ uid }, { dispatch, getState }) => {
  const ref = doc(getDb(), "users", uid);
  const snapshot = await measureFirestoreRead(
    "profile.load",
    () => getDoc(ref),
    (snapshot) => (snapshot.exists() ? 1 : 0),
  );
  if (!snapshot.exists()) {
    await setDoc(ref, { createdAt: serverTimestamp() }, { merge: true });
  }
  if (
    getState().user.uid === uid &&
    !(process.env.REACT_APP_DESKTOP === "true" && isDesktopApp())
  ) {
    for (const replay of pendingSeasonScores(uid))
      void dispatch(submitHighscore({ ...replay.submission, replay }));
  }
  if (!snapshot.exists()) return {};
  const data = snapshot.data() as ProfileType;
  return { displayName: data.displayName, bests: data.bests };
});

/** Saves the public display name on the player profile. Names need not be unique. */
export const saveDisplayName = createAsyncThunk<
  string,
  string,
  { state: UserSliceStateType; rejectValue: string }
>("user/saveDisplayName", async (requested, { getState, rejectWithValue }) => {
  const { uid } = getState().user;
  if (!uid) {
    return rejectWithValue("You need to be logged in to pick a name.");
  }
  const invalid = validateDisplayName(requested);
  if (invalid) {
    return rejectWithValue(invalid);
  }
  const name = normalizeDisplayName(requested);
  const db = getDb();
  try {
    await setDoc(
      doc(db, "users", uid),
      { displayName: name, updatedAt: serverTimestamp() },
      { merge: true },
    );
  } catch (err) {
    console.warn("Couldn't save the name: ", err);
    return rejectWithValue("Couldn't save that name. Try again.");
  }
  // Deliberately not awaited: the name is the player's the moment the profile write completes, and
  // refreshing their old rows is cosmetic
  invalidateLeaderboards();
  void backfillScoreNames(uid, name);
  return name;
});

export const logout = createAsyncThunk("user/logout", async () => {
  await signOutOfFirebase();
});

/**
 * Writes the score, and the personal best behind it. A thunk rather than the side effect inside a
 * reducer this used to be: it has to be awaitable for anything to know the write landed, and
 * firing network calls out of a reducer is what made that impossible.
 */
export const submitHighscore = createAsyncThunk<
  { uid?: string; scenarioId: number; best?: BestScoreType },
  HighscoreSubmissionType & {
    replay?: ReturnType<typeof pendingSeasonScores>[number];
  },
  { state: UserSliceStateType }
>("user/submitHighscore", async (submission, { getState, requestId }) => {
  const { uid, displayName } = getState().user;
  const desktop = process.env.REACT_APP_DESKTOP === "true" && isDesktopApp();
  // Only a queued web receipt can post to a superseded season.
  const marker = scoreSeasonReleaseMarker(
    submission.scenarioId,
    submission.scoreVersion,
  );
  if (
    !uid ||
    submission.outcome !== "completed" ||
    (submission.scoreVersion !==
      scoreVersionForScenario(submission.scenarioId) &&
      (desktop || !submission.replay || !marker))
  ) {
    return { uid, scenarioId: submission.scenarioId };
  }
  const localBest = (): BestScoreType => ({
    appVersion: APP_VERSION,
    scoreVersion: submission.scoreVersion,
    score: submission.score,
    difficulty: submission.difficulty,
    date: Date.now(),
  });
  if (process.env.REACT_APP_DESKTOP === "true" && desktop) {
    const { submitDesktopScore } = await import("../DesktopScores");
    await submitDesktopScore(submission);
    invalidateLeaderboards();
  } else if (marker) {
    let accepted;
    try {
      accepted = await publishSeasonScore(
        uid,
        submission,
        requestId,
        () => getState().user.uid,
        submission.replay,
      );
    } catch (error) {
      // A fresh result still counts locally. Only the queued transaction may
      // write the remote best, and a replay isn't a new local result.
      if (submission.replay) throw error;
      return { uid, scenarioId: submission.scenarioId, best: localBest() };
    }
    if (accepted) invalidateLeaderboards();
    return { uid, scenarioId: submission.scenarioId, best: accepted };
  } else await submitScore(uid, displayName, submission);

  // A profile read or account switch may have finished during the upload.
  const user = getState().user;
  if (user.uid !== uid) return { uid, scenarioId: submission.scenarioId };
  const previous = competitiveBest(user.bests, submission.scenarioId);
  if (previous && previous.score >= submission.score) {
    return { uid, scenarioId: submission.scenarioId };
  }
  const best = localBest();
  if (!(process.env.REACT_APP_DESKTOP === "true" && isDesktopApp()))
    await saveBest(uid, submission.scenarioId, best);
  return { uid, scenarioId: submission.scenarioId, best };
});

/** A delayed profile can contain older results on both active and archived boards. */
function mergeProfileBests(
  local: UserType["bests"],
  profile: NonNullable<UserType["bests"]>,
) {
  const merged = { ...local, ...profile };
  for (const [key, best] of Object.entries(local ?? {})) {
    if (!Number.isFinite(best?.score)) continue;
    const version = best.scoreVersion;
    const matchesKey =
      version === undefined
        ? !key.includes(":")
        : key.startsWith(`v${version}:`);
    if (!matchesKey) continue;
    const incoming = profile[key];
    if (
      !incoming ||
      incoming.scoreVersion !== version ||
      !Number.isFinite(incoming.score) ||
      best.score > incoming.score
    )
      merged[key] = best;
  }
  return merged;
}

/** Merge only valid active scores from a second source, keeping the better run. */
function mergeCompetitiveBests(
  base: UserType["bests"],
  incoming: UserType["bests"],
) {
  const merged = { ...base };
  for (const key of Object.keys(incoming ?? {})) {
    const id = Number(key.split(":")[1]);
    if (!Number.isSafeInteger(id) || key !== competitiveBestKey(id)) continue;
    const best = competitiveBest(incoming, id);
    if (best && best.score > (competitiveBest(merged, id)?.score ?? -Infinity))
      merged[key] = best;
  }
  return merged;
}

export const userSlice = createSlice({
  name: "user",
  initialState: initialUser,
  reducers: {
    restoreCompetitiveBests: (
      state,
      action: PayloadAction<{
        uid: string;
        bests: NonNullable<UserType["bests"]>;
      }>,
    ) => {
      if (state.uid !== action.payload.uid) return;
      state.bests = mergeCompetitiveBests(state.bests, action.payload.bests);
    },
    delta: (state, action: PayloadAction<Partial<UserType>>) => {
      return state.uid !== action.payload.uid &&
        action.payload.uid !== undefined
        ? { ...initialUser, ...action.payload }
        : { ...state, ...action.payload };
    },
    // Everything about the signed-in player, gone. Dispatched when auth reports nobody is signed
    // in, so that one player's name and bests can't survive into the next player's session
    reset: () => {
      return { ...initialUser };
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(loadProfile.pending, (state, action) => {
        if (state.uid === action.meta.arg.uid)
          state.profileRequestId = action.meta.requestId;
      })
      .addCase(saveDisplayName.pending, (state, action) => {
        state.nameRequestId = action.meta.requestId;
      })
      .addCase(logout.pending, (state, action) => {
        state.logoutRequestId = action.meta.requestId;
      })
      .addCase(loadProfile.fulfilled, (state, action) => {
        if (
          state.uid !== action.meta.arg.uid ||
          state.profileRequestId !== action.meta.requestId
        )
          return;
        delete state.profileRequestId;
        state.displayName = action.payload.displayName;
        if (action.payload.bests)
          state.bests = mergeProfileBests(state.bests, action.payload.bests);
        state.profileLoaded = true;
        // Nobody is forced to pick one -- the dialog can be dismissed, and Settings offers it
        // again -- but a board full of Anonymous is worth one prompt
        state.needsDisplayName = !action.payload.displayName;
      })
      .addCase(loadProfile.rejected, (state, action) => {
        if (
          state.uid !== action.meta.arg.uid ||
          state.profileRequestId !== action.meta.requestId
        )
          return;
        delete state.profileRequestId;
        // A profile that can't be read (rules not deployed yet, offline) mustn't block play, and
        // mustn't prompt for a name that couldn't be saved either
        console.warn("Couldn't load your profile: ", action.error.message);
        state.profileLoaded = true;
      })
      .addCase(saveDisplayName.fulfilled, (state, action) => {
        if (state.nameRequestId !== action.meta.requestId) return;
        delete state.nameRequestId;
        state.displayName = action.payload;
        state.needsDisplayName = false;
      })
      .addCase(saveDisplayName.rejected, (state, action) => {
        if (state.nameRequestId === action.meta.requestId)
          delete state.nameRequestId;
      })
      .addCase(logout.fulfilled, (state, action) => {
        if (state.logoutRequestId !== action.meta.requestId) return;
        return { ...initialUser };
      })
      .addCase(logout.rejected, (state, action) => {
        if (state.logoutRequestId !== action.meta.requestId) return;
        delete state.logoutRequestId;
        // Sign-out failed, so the player is still signed in and the state is still accurate
        console.warn("Couldn't log out: ", action.error.message);
      })
      .addCase(submitHighscore.fulfilled, (state, action) => {
        if (state.uid !== action.payload.uid) return;
        const { best, scenarioId } = action.payload;
        if (!best) return;
        const key = `v${best.scoreVersion}:${scenarioId}`;
        const previous = state.bests?.[key];
        if (
          previous &&
          previous.scoreVersion === best.scoreVersion &&
          Number.isFinite(previous.score) &&
          previous.score >= best.score
        )
          return;
        state.bests = { ...state.bests, [key]: best };
      });
  },
});

export const { delta, reset, restoreCompetitiveBests } = userSlice.actions;

export default userSlice.reducer;
