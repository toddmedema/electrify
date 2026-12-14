import {
  localCoopScores,
  saveLocalCoopScore,
  type CoopScoreBoard,
} from "./Leaderboard";

const board = {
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
