import {
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
} from "firebase/firestore";
import { APP_VERSION } from "../AppVersion";
import { DIFFICULTIES } from "../Constants";
import { getDb, getLocalStorage } from "../Globals";
import {
  getStorageJson,
  removeStorageKey,
  setStorageKeyValue,
} from "../LocalStorage";
import type { HighscoreSubmissionType } from "../reducers/User";
import type { BestScoreType, ScoreType } from "../Types";
import { scoreSeasonReleaseMarker } from "./ScoreSeason";

interface Pending {
  id: string;
  uid: string;
  appVersion: string;
  date: number;
  submission: HighscoreSubmissionType;
}
// The original Valley queue/receipt IDs remain stable across this release.
const valleyPrefix = (uid: string) => `valley-v3:${encodeURIComponent(uid)}:`;
const seasonPrefix = (uid: string) => `gated-score:${encodeURIComponent(uid)}:`;
const markerFor = ({ scenarioId, scoreVersion }: HighscoreSubmissionType) =>
  scoreSeasonReleaseMarker(scenarioId, scoreVersion);
const key = (record: Pending) => {
  const marker = markerFor(record.submission);
  return (
    (marker === "116-v3"
      ? valleyPrefix(record.uid)
      : seasonPrefix(record.uid)) + record.id
  );
};

// Keep distinct attempts separate across tabs. A failed read or full storage
// must not prevent a live attempt from reaching Firestore.
export function pendingSeasonScores(uid: string) {
  const pending: Pending[] = [];
  const storage = getLocalStorage();
  for (let i = 0; i < storage.length; i++) {
    const name = storage.key(i);
    if (
      !name ||
      (!name.startsWith(valleyPrefix(uid)) &&
        !name.startsWith(seasonPrefix(uid)))
    )
      continue;
    const record = getStorageJson<Partial<Pending>>(name, {});
    const score = record?.submission;
    const breakdown = score?.scoreBreakdown;
    if (
      record?.uid === uid &&
      typeof record.id === "string" &&
      /^[\w-]{21}$/.test(record.id) &&
      typeof record.appVersion === "string" &&
      Number.isSafeInteger(record.date) &&
      score &&
      Number.isSafeInteger(score.scenarioId) &&
      Number.isSafeInteger(score.scoreVersion) &&
      markerFor(score) &&
      name === key(record as Pending) &&
      score.outcome === "completed" &&
      typeof score.difficulty === "string" &&
      Object.prototype.hasOwnProperty.call(DIFFICULTIES, score.difficulty) &&
      breakdown &&
      Object.keys(breakdown).length === 3 &&
      [
        score.score,
        breakdown.service,
        breakdown.financial,
        breakdown.environmental,
      ].every(Number.isSafeInteger)
    )
      pending.push(record as Pending);
  }
  return pending;
}

export async function publishSeasonScore(
  uid: string,
  submission: HighscoreSubmissionType,
  requestId: string,
  currentUid: () => string | undefined,
  replay?: Pending,
) {
  const record = replay ?? {
    uid,
    submission,
    id: requestId,
    appVersion: APP_VERSION,
    date: Date.now(),
  };
  const marker = markerFor(record.submission);
  if (
    !marker ||
    record.uid !== uid ||
    record.submission.scenarioId !== submission.scenarioId ||
    record.submission.scoreVersion !== submission.scoreVersion
  )
    return;
  if (!replay) setStorageKeyValue(key(record), record);
  const db = getDb();
  await new Promise<void>((resolve, reject) => {
    const stop = onSnapshot(
      doc(db, "scoreSeasons", marker),
      (snapshot) => {
        if (!snapshot.exists()) return;
        stop();
        resolve();
      },
      reject,
    );
  });
  if (currentUid() !== uid) return;
  const { score, scoreBreakdown, difficulty, scenarioId, scoreVersion } =
    record.submission;
  // The saved attempt owns its destination, not a future active selector.
  const bestKey = `v${scoreVersion}:${scenarioId}`;
  const { appVersion, date } = record;
  const best: BestScoreType = {
    score,
    scoreVersion,
    difficulty,
    appVersion,
    date,
  };
  const receipt = doc(
    db,
    "scores",
    (marker === "116-v3" ? "valley-" : "season-") + record.id,
  );
  const profile = doc(db, "users", uid);
  // A committed transaction may lose its acknowledgement. Replaying the same
  // attempt must neither duplicate the row nor lower a concurrent better result.
  const accepted = await runTransaction(db, async (tx) => {
    const prior = (await tx.get(receipt)).data();
    const user = (await tx.get(profile)).data();
    const proposed = user?.bests?.[bestKey] as BestScoreType | undefined;
    const previous =
      proposed?.scoreVersion === scoreVersion && Number.isFinite(proposed.score)
        ? proposed
        : undefined;
    if (prior) {
      if (
        prior.uid !== uid ||
        prior.scenarioId !== scenarioId ||
        prior.scoreVersion !== scoreVersion ||
        prior.outcome !== "completed" ||
        prior.appVersion !== appVersion ||
        prior.difficulty !== difficulty ||
        prior.score !== score ||
        Object.entries(scoreBreakdown).some(
          ([field, value]) => prior.scoreBreakdown?.[field] !== value,
        )
      )
        throw new Error("Score season receipt mismatch");
    } else {
      const row: ScoreType = {
        uid,
        scenarioId,
        scoreVersion,
        outcome: "completed",
        score,
        scoreBreakdown,
        difficulty,
        appVersion,
        date: serverTimestamp(),
        ...(user?.displayName ? { displayName: user.displayName } : {}),
      };
      tx.set(receipt, row);
    }
    if (previous && previous.score >= score) return previous;
    tx.set(
      profile,
      {
        bests: { [bestKey]: best },
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    return best;
  });
  removeStorageKey(key(record));
  return accepted;
}
