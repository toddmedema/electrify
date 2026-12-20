// The lifetime-rate targets changed only for Heatwave + Drought and Wildfire Emergency.
// Steam also partitions each version by run compatibility.
function scoreVersionForScenario(scenarioId) {
  return scenarioId === 108 || scenarioId === 111 ? 3 : 2;
}

// Completed saves and offline Steam submissions keep their original board identity.
function isSupportedScoreVersion(scenarioId, version) {
  return (
    version === undefined ||
    version === 1 ||
    version === 2 ||
    version === scoreVersionForScenario(scenarioId)
  );
}

module.exports = { scoreVersionForScenario, isSupportedScoreVersion };
