const { createHash } = require("node:crypto");
const { canonicalRuleJson } = require("../../src/helpers/RuleIdentity");
const { loadSimData } = require("../../src/testing/SimData");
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
const { currentTick } = require("../../src/helpers/GameSelectors");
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
  matchLocations(spec, input.seats?.length ?? 0).forEach(loadSimData);
  const hydrated = hydrateWorld(input);
  // Lobby names belong to the account. Checkpoints carry canonical company branding.
  if (
    input.seats.some(({ id, name, utilityLogo }, i) => {
      const company = hydrated.seats[i];
      return (
        id !== company.id ||
        name !== company.name ||
        utilityLogo !== company.utilityLogo
      );
    })
  )
    throw new Error("Inconsistent company branding");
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
      const verdict = monthEndVerdict(grid, scenario, currentTick(grid));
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
