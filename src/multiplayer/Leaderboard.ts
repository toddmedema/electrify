import type { CompanyResultType, DifficultyType, ScenarioType } from "../Types";
import { getScenarioLocation, isValidLocationId } from "../helpers/Locations";
import { combinedScore } from "./Scoring";
import { standardCoopScenario } from "./StandardSetup";

export interface CoopScoreBoard {
  mode: "standard";
  locationId: string;
  difficulty: DifficultyType;
  playerCount: number;
  ownership: ScenarioType["ownership"];
  durationMonths: number;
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
    !scenario ||
    !standardCoopScenario(scenario) ||
    !["Public", "Investor"].includes(scenario.ownership) ||
    !Number.isSafeInteger(scenario.durationMonths) ||
    scenario.durationMonths < 1 ||
    !isValidLocationId(locationId) ||
    ![2, 3, 4].includes(playerCount)
  )
    return undefined;
  return {
    mode: "standard",
    locationId,
    difficulty,
    playerCount,
    ownership: scenario.ownership,
    durationMonths: scenario.durationMonths,
  };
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

export function readPlacement(value: unknown) {
  const rank = (value as { rank?: unknown } | null)?.rank;
  if (
    rank === null ||
    (typeof rank === "number" &&
      Number.isInteger(rank) &&
      rank >= 1 &&
      rank <= COOP_SCORE_LIMIT)
  )
    return { rank };
  throw new Error("Invalid team placement");
}
