const { isSupportedScoreVersion } = require("../src/helpers/ScoreVersion.js");

function validateBoard(input) {
  const difficulties = ["Intern", "Employee", "Manager", "VP", "CEO"];
  if (
    !input ||
    !Number.isSafeInteger(input.scenarioId) ||
    input.scenarioId < 0 ||
    input.scenarioId > 100000 ||
    !isSupportedScoreVersion(input.scenarioId, input.scoreVersion) ||
    !difficulties.includes(input.difficulty) ||
    typeof input.challengeId !== "string" ||
    input.challengeId.length > 100 ||
    !/^[a-zA-Z0-9:_-]+$/.test(input.challengeId)
  )
    throw new Error("Invalid leaderboard selection");
  return {
    scenarioId: input.scenarioId,
    difficulty: input.difficulty,
    challengeId: input.challengeId,
    ...(input.scoreVersion !== undefined
      ? { scoreVersion: input.scoreVersion }
      : {}),
  };
}

function validateScore(input) {
  const board = validateBoard(input);
  const competitive = board.scoreVersion >= 2;
  if (competitive && input.outcome !== "completed")
    throw new Error("Only completed missions can submit competitive scores");
  if (
    !Number.isFinite(input.score) ||
    input.score < -2147483648 ||
    input.score > 2147483647
  )
    throw new Error("Score is outside the Steam integer range");
  if (
    input.appVersion !== undefined &&
    (typeof input.appVersion !== "string" ||
      !/^[a-zA-Z0-9.-]{1,64}$/.test(input.appVersion))
  )
    throw new Error("Invalid score app version");
  return {
    ...board,
    score: Math.round(input.score),
    ...(input.appVersion ? { appVersion: input.appVersion } : {}),
    ...(competitive ? { outcome: "completed" } : {}),
  };
}

module.exports = { validateBoard, validateScore };
