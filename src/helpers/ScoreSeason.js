const {
  scoreVersionForScenario: initialScoreVersionForScenario,
} = require("./ScoreVersion");

// The frozen ScoreVersion module describes the pre-cutover boards. New seasons
// are selected only by ranking code, outside the shared simulation runtime.
// Municipal acquisition changes the competitive options on new solo regional
// boards. The authored Valley season remains separate from this release.
const municipalSeasons = {
  100: 3,
  101: 3,
  102: 3,
  103: 3,
  104: 3,
  105: 3,
  106: 3,
  107: 3,
  108: 4,
  110: 3,
  113: 3,
  114: 3,
  115: 3,
  117: 3,
  126: 3,
};
const newerSeasons = { 116: 3, ...municipalSeasons, 117: 4 };

// Immutable release gates are separate from the per-scenario board identity.
const municipalMarker = "municipal-utilities-v1";
function scoreSeasonReleaseMarker(scenarioId, version) {
  if (scenarioId === 117 && version === 4) return "117-v4";
  if (scenarioId === 116 && version === 3) return "116-v3";
  if (
    Object.hasOwn(municipalSeasons, scenarioId) &&
    municipalSeasons[scenarioId] === version
  )
    return municipalMarker;
}
function scoreSeasonReleaseMarkers() {
  return ["116-v3", municipalMarker, "117-v4"];
}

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
  scoreSeasonReleaseMarker,
  scoreSeasonReleaseMarkers,
};
