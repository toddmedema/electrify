import { DIFFICULTY_IDS } from "../Constants";
import type { CompanyResultType, DifficultyType, ScenarioType } from "../Types";
import { getScenarioLocation, isValidLocationId } from "../helpers/Locations";
import { combinedScore } from "./Scoring";
import { CUSTOM_SCENARIO_ID } from "../data/Scenarios";

export interface CoopScoreBoard {
  locationId: string;
  difficulty: DifficultyType;
  playerCount: number;
}

export interface CoopScoreEntry {
  score: number;
  companies: string[];
}

export function coopScoreBoard(
  scenario: ScenarioType | undefined,
  difficulty: DifficultyType,
  playerCount: number,
): CoopScoreBoard | undefined {
  const locationId = getScenarioLocation(scenario)?.id;
  if (
    scenario?.id !== CUSTOM_SCENARIO_ID ||
    scenario.mod ||
    !isValidLocationId(locationId) ||
    ![2, 3, 4].includes(playerCount)
  )
    return undefined;
  return { locationId, difficulty, playerCount };
}

export function winningScore(
  results: CompanyResultType[],
  playerCount: number,
): CoopScoreEntry | undefined {
  if (
    results.length !== playerCount ||
    !results.every((result) => result.outcome === "completed")
  )
    return undefined;
  return {
    score: combinedScore(results),
    companies: results.map((result) => result.name),
  };
}

export const COOP_SCORE_LIMIT = 10;

const scoreBoardChanges = new EventTarget();

export function notifyCoopScoreSaved() {
  scoreBoardChanges.dispatchEvent(new Event("score-saved"));
}

export function subscribeCoopScores(refresh: () => void) {
  scoreBoardChanges.addEventListener("score-saved", refresh);
  return () => scoreBoardChanges.removeEventListener("score-saved", refresh);
}

function isScoreEntry(
  value: unknown,
  board: CoopScoreBoard,
): value is CoopScoreEntry {
  const entry = value as Partial<CoopScoreEntry> | null;
  return (
    !!entry &&
    Number.isSafeInteger(entry.score) &&
    Array.isArray(entry.companies) &&
    entry.companies.length === board.playerCount &&
    entry.companies.every(
      (name) => typeof name === "string" && !!name.trim() && name.length <= 80,
    )
  );
}

export function readScoreEntries(
  value: unknown,
  board: CoopScoreBoard,
): CoopScoreEntry[] {
  if (
    !Array.isArray(value) ||
    value.length > COOP_SCORE_LIMIT ||
    !value.every((entry) => isScoreEntry(entry, board))
  )
    throw new Error("Invalid co-op scores");
  return value;
}

// Keep the couch leaderboard on the TV even when Steam is offline.
const localKey = (board: CoopScoreBoard) =>
  `electrify.coop-scores.v1:${board.locationId}:${board.difficulty}:${board.playerCount}`;

type LocalScore = CoopScoreEntry & { matchId: string };

export function localCoopScores(board: CoopScoreBoard): LocalScore[] {
  const raw = localStorage.getItem(localKey(board));
  if (raw === null) return [];
  // Never replace an unreadable board with a single new score.
  const entries = readScoreEntries(JSON.parse(raw), board);
  if (
    !entries.every(
      (entry): entry is LocalScore =>
        "matchId" in entry &&
        typeof entry.matchId === "string" &&
        !!entry.matchId.trim(),
    )
  )
    throw new Error("Invalid local co-op scores");
  return entries;
}

export function saveLocalCoopScore(
  board: CoopScoreBoard,
  matchId: string,
  entry: CoopScoreEntry,
) {
  if (!DIFFICULTY_IDS.includes(board.difficulty) || !isScoreEntry(entry, board))
    return;
  const entries = localCoopScores(board);
  if (entries.some((score) => score.matchId === matchId)) return;
  localStorage.setItem(
    localKey(board),
    JSON.stringify(
      [...entries, { ...entry, matchId }]
        .sort((a, b) => b.score - a.score)
        .slice(0, COOP_SCORE_LIMIT),
    ),
  );
}
