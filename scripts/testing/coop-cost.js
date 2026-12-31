const { TARGET_USD } = require("../../firebase/functions/coop-usage.cjs");

function costReport(rows, additionalUsd) {
  const httpOnly = additionalUsd === "--http-only";
  if (httpOnly) additionalUsd = 0;
  if (
    !Array.isArray(rows) ||
    !Number.isFinite(additionalUsd) ||
    additionalUsd < 0
  )
    throw new Error(
      "Supply usage logs and either --http-only or a nonnegative additional USD amount.",
    );
  const totals = {
    roomMs: 0,
    playerMs: 0,
    requests: 0,
    roomPolls: 0,
    signalPolls: 0,
    turnRequests: 0,
    saves: 0,
    rejected: 0,
    reads: 0,
    writes: 0,
    busyMs: 0,
    estimatedUsd: 0,
  };
  for (const row of rows) {
    const event = row.jsonPayload ?? row;
    if (event.metric !== "coopUsageV1") continue;
    for (const key of Object.keys(totals)) {
      if (!Number.isFinite(event[key]) || event[key] < 0)
        throw new Error("Invalid usage field " + key);
      totals[key] += event[key];
    }
  }
  if (!totals.roomMs) throw new Error("No renewed room time in these logs.");
  const roomHours = totals.roomMs / 3600000;
  const estimatedUsdPerRoomHour =
    (totals.estimatedUsd + additionalUsd) / roomHours;
  return {
    ...totals,
    scope: httpOnly
      ? "HTTP service estimate only"
      : "HTTP service estimate plus supplied costs",
    roomHours,
    averagePlayers: totals.playerMs / totals.roomMs,
    additionalUsd,
    estimatedUsdPerRoomHour,
    targetUsd: TARGET_USD,
    overBudget: estimatedUsdPerRoomHour >= TARGET_USD,
  };
}

if (require.main === module) {
  const data = require("node:fs").readFileSync(0, "utf8");
  const extra = process.argv[2];
  const report = costReport(
    JSON.parse(data),
    extra === "--http-only" || !extra?.trim() ? extra : Number(extra),
  );
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  if (report.overBudget) process.exitCode = 1;
}
module.exports = { costReport };
