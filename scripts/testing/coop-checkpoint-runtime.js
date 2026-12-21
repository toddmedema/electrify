const { createHash } = require("node:crypto");
const { canonicalRuleJson } = require("../../src/helpers/RuleIdentity");
const {
  getSimLocation,
  loadSimData,
  simCities,
} = require("../../src/testing/SimData");
const {
  regionalMultiplayerLocations,
} = require("../../src/data/MultiplayerRegions");
const { achievementHooks } = require("../../src/achievements/Achievements");
const {
  installSimulationHooks,
} = require("../../src/achievements/SimulationHooks");
const { isLocalRoster } = require("../../src/couch/Protocol");
const { decodeWire, encodeWire } = require("../../src/multiplayer/WireJson");
const {
  hydrateWorld,
  companyResults,
  matchLocations,
  RULES,
  savedMatchSpec,
} = require("../../src/multiplayer/World");
const {
  coopScoreBoard,
  winningScore,
} = require("../../src/multiplayer/Leaderboard");
const { monthEndVerdict } = require("../../src/helpers/ObjectiveRules");
const { SAVE_SCHEMA_VERSION } = require("../../src/SaveSchema");

// Sort only object keys. Arrays and the wire codec's exceptional values retain their meaning.
function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, ordered(value[key])]),
  );
}

function validateCheckpoint(json) {
  const input = decodeWire(json);
  if (input?.rules !== RULES || input?.gameSchema !== SAVE_SCHEMA_VERSION)
    throw new Error("Incompatible multiplayer checkpoint");
  const spec = savedMatchSpec(input);
  const locations = matchLocations(spec, input.seats?.length ?? 0);
  if (spec.customScenario?.coopSetupMode === "standard") {
    const anchor = locations[0];
    const catalog = simCities();
    const knownAnchor = [
      getSimLocation(anchor.id),
      catalog.find((city) => city.id === anchor.id),
    ].some(
      (city) => city && canonicalRuleJson(city) === canonicalRuleJson(anchor),
    );
    const roster =
      knownAnchor &&
      regionalMultiplayerLocations(anchor, input.seats.length, catalog);
    if (!roster || canonicalRuleJson(roster) !== canonicalRuleJson(locations))
      throw new Error("Standard co-op must use the shipped city roster");
    installSimulationHooks(achievementHooks);
  }
  locations.forEach(loadSimData);
  const hydrated = hydrateWorld(input);
  const { matchId, epoch, revision, schema, gameSchema, rules, seats } = input;
  const scenario = spec.customScenario;
  const board = coopScoreBoard(scenario, spec.difficulty, seats.length);
  const entry =
    board &&
    hydrated.grids.every((grid, i) => {
      const outcome = hydrated.outcomes[seats[i].id];
      if (
        outcome?.outcome !== "completed" ||
        outcome.month !== grid.date.monthsElapsed ||
        grid.monthlyHistory.length !== scenario.durationMonths
      )
        return false;
      // The live timeline already includes the next month's opening transactions.
      const cash = grid.monthlyHistory[0]?.cash;
      if (!Number.isFinite(cash)) return false;
      const verdict = monthEndVerdict(grid, scenario, {
        cash,
        minute: grid.date.minute,
      });
      return (
        verdict.outcome === "completed" &&
        verdict.month === scenario.durationMonths
      );
    }) &&
    winningScore(companyResults(hydrated), seats.length);
  const scenarioDigest = createHash("sha256")
    .update(canonicalRuleJson(spec))
    .digest("hex");
  // A lifecycle pause changes the clock projection without advancing the simulation revision.
  const stable = { ...input };
  for (const key of ["ready", "readyRequired", "paused", "reason", "speed"])
    delete stable[key];
  const stateDigest = createHash("sha256")
    .update(encodeWire(ordered(stable)))
    .digest("hex");
  return {
    matchId,
    epoch,
    revision,
    schema,
    gameSchema,
    rules,
    localRoster: isLocalRoster(seats),
    ...(entry && { ranking: { ...board, ...entry } }),
    seats: seats.map(({ id, name }) => ({ id, name })),
    activeSeatIds: seats
      .filter(({ id }) => !input.outcomes[id])
      .map(({ id }) => id),
    scenarioDigest,
    stateDigest,
  };
}

module.exports = { validateCheckpoint };
