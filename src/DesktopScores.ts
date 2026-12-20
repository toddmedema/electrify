import { getDesktop } from "./Desktop";
import { APP_VERSION } from "./AppVersion";
import type { DifficultyType, ScoreType, VictoryType, UserType } from "./Types";
import { competitiveBestKey } from "./helpers/CompetitiveBests";
import {
  initialScoreVersionForScenario,
  scoreVersionForScenario,
} from "./helpers/ScoreSeason";
import type { SaveRepository } from "./SaveRepository";
import { isRankedScenarioId } from "./data/Scenarios";
import { Timestamp } from "firebase/firestore";

/** Restore only explicitly current completed official results after a Steam restart. */
export async function readDesktopCompetitiveBests(
  repository: Pick<SaveRepository, "list" | "read">,
): Promise<NonNullable<UserType["bests"]>> {
  const bests: NonNullable<UserType["bests"]> = {};
  for (const entry of await repository.list()) {
    try {
      const { result } = await repository.read(entry.id);
      if (
        !result ||
        result.scoreVersion !== scoreVersionForScenario(result.scenarioId) ||
        result.outcome !== "completed" ||
        entry.status !== "completed" ||
        !isRankedScenarioId(result.scenarioId)
      )
        continue;
      const key = competitiveBestKey(result.scenarioId);
      if (result.score > (bests[key]?.score ?? -Infinity))
        bests[key] = {
          scoreVersion: result.scoreVersion,
          score: result.score,
          difficulty: result.difficulty,
          date: Date.parse(entry.savedAt),
        };
    } catch {
      /* A damaged historical save cannot prevent playing. */
    }
  }
  return bests;
}

// Keep the physical board from the cutover release source (ee3dfea2) for the
// existing score versions. Only deliberately opening a new season moves boards.
const CUTOVER_BOARD_KEY =
  "rules-3-61385b64a33e14fdcff47e7184e749e58865182ade20dffc8a6186aa3c0c5815";

function liveBoard(scenarioId: number) {
  const scoreVersion = scoreVersionForScenario(scenarioId);
  return {
    scenarioId,
    challengeId:
      scoreVersion === initialScoreVersionForScenario(scenarioId)
        ? CUTOVER_BOARD_KEY
        : "score-season",
    scoreVersion,
  };
}

/**
 * `topRows` asks Steam for only the first ranks (at most 100, its page size) of a global board,
 * which is all that a compact board shows. Friends and personal boards are small already, and
 * Steam can't range them.
 */
export async function desktopScores(
  scenarioId: number,
  difficulty: DifficultyType | undefined,
  scope: "global" | "friends" | "player",
  topRows?: number,
): Promise<ScoreType[]> {
  const desktop = getDesktop();
  if (!desktop) return [];
  const entries = await desktop.getLeaderboard({
    difficulty,
    scope,
    ...(scope === "global" && topRows !== undefined
      ? { startRank: 1, endRank: topRows }
      : {}),
    ...liveBoard(scenarioId),
  });
  return entries.map((entry) => ({
    ...entry,
    uid: `steam:${entry.steamId}`,
    date: Timestamp.fromMillis(0),
    scoreBreakdown: {},
  }));
}
// Submissions still in flight, so a rank lookup for a just-finished run can wait for its score.
const submissions = new Set<Promise<void>>();
export async function submitDesktopScore(submission: {
  outcome: NonNullable<VictoryType["outcome"]>;
  scenarioId: number;
  difficulty: DifficultyType;
  score: number;
  scoreVersion: number;
}): Promise<void> {
  const board = liveBoard(submission.scenarioId);
  if (
    submission.outcome !== "completed" ||
    submission.scoreVersion !== board.scoreVersion
  )
    return;
  const request = (async () => {
    await getDesktop()?.submitScore({
      ...submission,
      appVersion: APP_VERSION,
      ...board,
    });
  })();
  submissions.add(request);
  try {
    await request;
  } finally {
    submissions.delete(request);
  }
}

const RANK_ATTEMPTS = 4;
const RANK_RETRY_MS = 1000;
/**
 * Steam keeps one score per player, so a rank exists only for a run that is the player's best.
 * The victory dialog can ask before the run's own submission has reached Steam; retry briefly.
 */
export async function desktopGlobalRank(
  scenarioId: number,
  difficulty: DifficultyType,
  score: number,
): Promise<number> {
  const target = Math.round(score);
  for (let attempt = 1; attempt <= RANK_ATTEMPTS; attempt++) {
    await Promise.allSettled([...submissions]);
    const scores = await getDesktop()?.getLeaderboard({
      difficulty,
      scope: "player",
      ...liveBoard(scenarioId),
    });
    const entry = scores?.[0];
    if (entry && entry.score === target && entry.rank) return entry.rank;
    if (entry && entry.score > target)
      throw new Error("This run is not your best Steam score.");
    if (attempt < RANK_ATTEMPTS)
      await new Promise((resolve) => setTimeout(resolve, RANK_RETRY_MS));
  }
  throw new Error("Steam rank is unavailable.");
}

/** Rank this run even if Steam retained a higher personal best. */
export async function desktopScoreRank(
  scenarioId: number,
  difficulty: DifficultyType,
  score: number,
): Promise<number> {
  await Promise.allSettled([...submissions]);
  const desktop = getDesktop();
  if (!desktop) throw new Error("Steam rank is unavailable.");
  const selection = {
    difficulty,
    ...liveBoard(scenarioId),
  };
  const target = Math.round(score);
  const own = (
    await desktop.getLeaderboard({ ...selection, scope: "player" })
  )[0];
  if (own?.score === target) return own.rank;
  // Probe ranks exponentially, then find the first score no greater than this run.
  // This also handles runs below the first hundred and scores not yet uploaded.
  const at = async (rank: number) =>
    (
      await desktop.getLeaderboard({
        ...selection,
        scope: "global",
        startRank: rank,
        endRank: rank,
      })
    )[0];
  let low = 1;
  let high = 1;
  for (;;) {
    const entry = await at(high);
    if (!entry || entry.score <= target) break;
    low = high + 1;
    high = Math.min(high * 2, 2147483647);
    if (low > high) throw new Error("Steam rank is unavailable.");
  }
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const entry = await at(middle);
    if (entry && entry.score > target) low = middle + 1;
    else high = middle;
  }
  return low;
}
