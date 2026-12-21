import {
  localCoopScores,
  saveLocalCoopScore,
  type CoopScoreBoard,
} from "./Leaderboard";

const board = {
  mode: "standard",
  locationId: "SF",
  difficulty: "Manager",
  playerCount: 2,
  ownership: "Public",
  durationMonths: 60,
} satisfies CoopScoreBoard;
const teams = { score: 105, companies: ["North", "Bay"] };

afterEach(() => localStorage.clear());

test("a couch win persists once and appears only for the same setup", () => {
  saveLocalCoopScore(board, "winning-match", teams);
  saveLocalCoopScore(board, "winning-match", teams);
  saveLocalCoopScore(board, "second-match", { ...teams, score: 45 });

  expect(localCoopScores(board).map(({ score }) => score)).toEqual([105, 45]);
  expect(localCoopScores({ ...board, locationId: "Sacramento" })).toEqual([]);
  expect(localCoopScores({ ...board, difficulty: "CEO" })).toEqual([]);
  expect(localCoopScores({ ...board, ownership: "Investor" })).toEqual([]);
  expect(localCoopScores({ ...board, durationMonths: 12 })).toEqual([]);
  expect(localCoopScores({ ...board, playerCount: 3 })).toEqual([]);
});

test("an unreadable board cannot be overwritten by the next win", () => {
  saveLocalCoopScore(board, "first", teams);
  const key = localStorage.key(0)!;
  const records = JSON.parse(localStorage.getItem(key)!);
  for (const invalid of [{ score: 0 }, teams]) {
    const original = JSON.stringify([...records, invalid]);
    localStorage.setItem(key, original);
    expect(() => saveLocalCoopScore(board, "next", teams)).toThrow();
    expect(localStorage.getItem(key)).toBe(original);
  }
});
