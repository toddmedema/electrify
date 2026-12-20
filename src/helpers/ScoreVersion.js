// Freeze the seasons that were active when runs began recording their own version.
// Never change this fallback when a scenario moves to a new competitive season.
function initialScoreVersionForScenario(scenarioId) {
  return scenarioId === 108 || scenarioId === 111 ? 3 : 2;
}

const newerSeasons = {};

function scoreVersionForScenario(scenarioId) {
  return newerSeasons[scenarioId] ?? initialScoreVersionForScenario(scenarioId);
}

// Completed saves and offline Steam scores may still name a previous season.
function isSupportedScoreVersion(scenarioId, version) {
  return (
    version === undefined ||
    (Number.isSafeInteger(version) &&
      version >= 1 &&
      version <= scoreVersionForScenario(scenarioId))
  );
}

module.exports = {
  initialScoreVersionForScenario,
  scoreVersionForScenario,
  isSupportedScoreVersion,
};
