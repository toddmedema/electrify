const {
  scoreVersionForScenario: initialScoreVersionForScenario,
} = require("./ScoreVersion");

// The frozen ScoreVersion module describes the pre-cutover boards. New seasons
// are selected only by ranking code, outside the shared simulation runtime.
// Across the Valley opens with McNeil biomass instead of combined-cycle gas.
const newerSeasons = { 116: 3 };

function scoreVersionForScenario(scenarioId) {
  return newerSeasons[scenarioId] ?? initialScoreVersionForScenario(scenarioId);
}

// Historical results can still name a previous season.
function isSupportedScoreVersion(scenarioId, version) {
  return (
    version === undefined ||
    (Number.isSafeInteger(version) &&
      version >= 1 &&
      version <= scoreVersionForScenario(scenarioId))
  );
}

function scoreVersionFromStart(scenarioId, started) {
  if (started === undefined) return initialScoreVersionForScenario(scenarioId);
  if (isSupportedScoreVersion(scenarioId, started) && started >= 2)
    return started;
  // A malformed leaderboard stamp must not prevent finishing the underlying save.
  return undefined;
}

module.exports = {
  initialScoreVersionForScenario,
  scoreVersionForScenario,
  isSupportedScoreVersion,
  scoreVersionFromStart,
};
