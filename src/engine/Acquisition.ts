import {
  acquisitionQuote,
  expansionRetentionBaseline,
  transferUtility,
  entitlementSources,
} from "../helpers/Expansion";
import { desktopSimulationHooks } from "../achievements/SimulationHooks";
import { rebaseGameRetentionBaseline } from "../helpers/ObjectiveRules";
import { getTimeFromTimeline } from "../helpers/DateTime";
import { recordMeaningfulDecision } from "../helpers/MeaningfulDecisions";
import { GameType } from "../Types";
import { refreshInterestRate } from "./Finance";
import { reforecastDemand } from "./Demand";
import { reforecastSupply } from "./Forecast";
import { logGameEvent } from "./Notices";

export function applyAcquireUtility(
  state: GameType,
  payload: unknown,
): boolean {
  const quote =
    payload && typeof payload === "object"
      ? acquisitionQuote(state, (payload as { targetId: string }).targetId)
      : undefined;
  if (!quote || !transferUtility(state, payload)) return false;
  const now = getTimeFromTimeline(state.date.minute, state.timeline)!;
  if (!state.municipalUtilities)
    now.entitlementImportCapacityW = entitlementSources(state, now).reduce(
      (sum, source) => sum + source.capacityW,
      0,
    );
  if (!state.campaign)
    rebaseGameRetentionBaseline(state, expansionRetentionBaseline(state));
  refreshInterestRate(state, now.cash, now.netWorth);
  // The settled current tick retains its meters, stored energy and program queues. Ownership
  // and cash transfer now; the enlarged demand and shared fleet settle on the next elapsed tick.
  state.timeline = reforecastDemand(state, 1, [], [], undefined, true);
  state.timeline = reforecastSupply(state, {
    simulated: true,
    preserveCurrentFrame: true,
  });
  logGameEvent(
    state,
    "BUILD",
    `Acquired ${quote.name}: ${Math.round(quote.customers).toLocaleString()} customers`,
    {
      importance: "NOTABLE",
      actionTarget: { card: "FACILITIES", view: "FLEET" },
    },
  );
  recordMeaningfulDecision(state, {
    lever: `acquisition:${quote.targetId}`,
    label: `Acquire ${quote.name}`,
    kind: "asset",
    before: "Independent utility",
    after: "Owned utility",
  });
  desktopSimulationHooks()?.acquired(state);
  return true;
}
