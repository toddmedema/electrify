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
import { competitiveBest, competitiveBestKey } from "./CompetitiveBests";

interface Pending {
  id: string;
  uid: string;
  appVersion: string;
  date: number;
  submission: HighscoreSubmissionType;
}
const prefix = (uid: string) => `valley-v3:${encodeURIComponent(uid)}:`;
const key = (record: Pending) => prefix(record.uid) + record.id;

// Keep distinct attempts separate across tabs. A failed read or full storage
// must not prevent a live attempt from reaching Firestore.
export function pendingValleyScores(uid: string) {
  const pending: Pending[] = [];
  const storage = getLocalStorage();
  for (let i = 0; i < storage.length; i++) {
    const name = storage.key(i);
    if (!name?.startsWith(prefix(uid))) continue;
    const record = getStorageJson<Partial<Pending>>(name, {});
    const score = record?.submission;
    const breakdown = score?.scoreBreakdown;
    if (
      record?.uid === uid &&
      typeof record.id === "string" &&
      /^[\w-]{21}$/.test(record.id) &&
      name === prefix(uid) + record.id &&
      typeof record.appVersion === "string" &&
      Number.isSafeInteger(record.date) &&
      score?.scenarioId === 116 &&
      score.scoreVersion === 3 &&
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

export async function publishValleyScore(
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
  if (record.uid !== uid) return;
  if (!replay) setStorageKeyValue(key(record), record);
  const db = getDb();
  await new Promise<void>((resolve, reject) => {
    const stop = onSnapshot(
      doc(db, "scoreSeasons", "116-v3"),
      (snapshot) => {
        if (!snapshot.exists()) return;
        stop();
        resolve();
      },
      reject,
    );
  });
  if (currentUid() !== uid) return;
  const { score, scoreBreakdown, difficulty } = record.submission;
  const { appVersion, date } = record;
  const best: BestScoreType = {
    score,
    scoreVersion: 3,
    difficulty,
    appVersion,
    date,
  };
  const receipt = doc(db, "scores", "valley-" + record.id);
  const profile = doc(db, "users", uid);
  // A committed transaction may lose its acknowledgement. Replaying the same
  // attempt must neither duplicate the row nor lower a concurrent better result.
  const accepted = await runTransaction(db, async (tx) => {
    const prior = (await tx.get(receipt)).data();
    const user = (await tx.get(profile)).data();
    const previous = competitiveBest(user?.bests, 116);
    if (prior) {
      if (
        prior.uid !== uid ||
        prior.scenarioId !== 116 ||
        prior.scoreVersion !== 3 ||
        prior.outcome !== "completed" ||
        prior.appVersion !== appVersion ||
        prior.difficulty !== difficulty ||
        prior.score !== score ||
        Object.entries(scoreBreakdown).some(
          ([field, value]) => prior.scoreBreakdown?.[field] !== value,
        )
      )
        throw new Error("Valley score receipt mismatch");
    } else {
      const row: ScoreType = {
        uid,
        scenarioId: 116,
        scoreVersion: 3,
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
        bests: { [competitiveBestKey(116)]: best },
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    return best;
  });
  removeStorageKey(key(record));
  return accepted;
}
