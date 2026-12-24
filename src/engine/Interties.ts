import { isBuyingRule, isSellingRule } from "../helpers/TradingRules";
import {
  ownedUtilityConnection,
  legacyAgreementMarketFor,
} from "../helpers/UtilityMarket";
import { corridorsForGame } from "../data/IntertieAccess";
import { getTimeFromTimeline } from "../helpers/DateTime";
import { purchaseTerms } from "../helpers/Financials";
import { formatWatts } from "../helpers/Format";
import { recordMeaningfulDecision } from "../helpers/MeaningfulDecisions";
import { adjacentMarketForCorridor } from "../data/AdjacentMarkets";
import { GameType, TransmissionLineOperatingType } from "../Types";
import { isPeerCorridorId } from "../data/Multiplayer";
import { reforecastSupply } from "./Forecast";
import { refreshInterestRate } from "./Finance";
import { logGameEvent } from "./Notices";
import { hasMinimumPurchaseCommitment } from "../helpers/RegionalPowerContracts";

export interface BuildTransmissionLineAction {
  corridorId: string;
  /** The host supplies the company shown in the event, never the saved line identity. */
  peerCompanyName?: string;
  financed: boolean;
}

export function applyTradingRule(
  state: GameType,
  direction: "buyingRule" | "sellingRule",
  value: unknown,
): boolean {
  if (direction === "buyingRule" ? !isBuyingRule(value) : !isSellingRule(value))
    return false;
  const transmission = state.transmission;
  if (!transmission?.lines.length || transmission[direction] === value)
    return false;
  const before = transmission[direction];
  if (direction === "buyingRule" && isBuyingRule(value))
    transmission.buyingRule = value;
  if (direction === "sellingRule" && isSellingRule(value))
    transmission.sellingRule = value;
  recordMeaningfulDecision(state, {
    lever: direction === "buyingRule" ? "trading:buying" : "trading:selling",
    label:
      direction === "buyingRule"
        ? "Set the buying rule"
        : "Set the selling rule",
    kind: "trading",
    before,
    after: String(value),
  });
  state.timeline = reforecastSupply(state, { simulated: true });
  return true;
}

export function applyBuildTransmissionLine(
  state: GameType,
  payload: Partial<BuildTransmissionLineAction>,
): boolean {
  if (legacyAgreementMarketFor(state)) return false;
  if (typeof payload.corridorId !== "string") return false;
  const corridor = corridorsForGame(state).find(
    ({ id }) => id === payload.corridorId,
  );
  const now = getTimeFromTimeline(state.date.minute, state.timeline);
  if (!state.transmission) return false;
  if (
    !corridor?.buildCost ||
    !now ||
    state.transmission.lines.some(
      ({ corridorId }) => corridorId === corridor.id,
    )
  ) {
    return false;
  }
  const financed = !!payload.financed;
  const { amountDue, loanAmount, monthlyPayment } = purchaseTerms(
    corridor.buildCost,
    financed,
    state.interestRate,
  );
  if (now.cash < amountDue) return false;
  now.cash -= amountDue;
  const instant =
    state.multiplayer?.buildingStartingGrid && isPeerCorridorId(corridor.id);
  const line: TransmissionLineOperatingType = {
    id:
      state.transmission.lines.reduce(
        (largest, item) => Math.max(largest, item.id),
        0,
      ) + 1,
    corridorId: corridor.id,
    name: corridor.name,
    capacityW: corridor.capacityW,
    buildCost: corridor.buildCost,
    annualOperatingCost: corridor.annualOperatingCost,
    yearsToBuildLeft: instant ? 0 : corridor.yearsToBuild,
    minuteCreated: state.date.minute,
    financed,
    loanAmountLeft: loanAmount,
    loanMonthlyPayment: monthlyPayment,
    interestRate: financed ? state.interestRate : 0,
    // A line never flows until settlement, even if it is already energized.
    currentFlowW: 0,
    constructionKgco2eTotal: instant ? 0 : corridor.constructionKgco2eTotal,
  };
  state.transmission.lines.push(line);
  if (financed) refreshInterestRate(state, now.cash);
  recordMeaningfulDecision(state, {
    lever: `intertie:${line.id}`,
    label: `Build ${line.name}`,
    kind: "asset",
    before: "absent",
    after: `${line.corridorId}:${financed ? "financed" : "cash"}`,
  });
  logGameEvent(
    state,
    "BUILD",
    isPeerCorridorId(corridor.id)
      ? `Started intertie with ${payload.peerCompanyName ?? corridor.name}: ${formatWatts(corridor.capacityW)}`
      : `Started ${corridor.name}: ${formatWatts(corridor.capacityW)} to ${adjacentMarketForCorridor(corridor.id)?.name}`,
    {
      importance: "NOTABLE",
      actionTarget: { card: "FACILITIES", view: "FLEET" },
    },
  );
  state.timeline = reforecastSupply(state, { simulated: true });
  return true;
}

export function applyCancelTransmissionLine(
  state: GameType,
  id: number,
): boolean {
  if (legacyAgreementMarketFor(state)) return false;
  const line = state.transmission?.lines.find((item) => item.id === id);
  const now = getTimeFromTimeline(state.date.minute, state.timeline);
  if (
    !line ||
    ownedUtilityConnection(state, line.corridorId) ||
    line.yearsToBuildLeft <= 0 ||
    !now ||
    !state.transmission
  )
    return false;
  now.cash += line.buildCost - line.loanAmountLeft;
  state.transmission.lines = state.transmission.lines.filter(
    (item) => item.id !== id,
  );
  state.meaningfulDecisions = state.meaningfulDecisions.filter(
    (item) => item.lever !== `intertie:${id}`,
  );
  logGameEvent(state, "BUILD", `Canceled construction of ${line.name}`);
  state.timeline = reforecastSupply(state, { simulated: true });
  return true;
}

export function applyTogglePauseTransmissionLine(
  state: GameType,
  id: number,
): boolean {
  if (legacyAgreementMarketFor(state)) return false;
  const line = state.transmission?.lines.find((item) => item.id === id);
  if (
    !line ||
    ownedUtilityConnection(state, line.corridorId) ||
    line.yearsToBuildLeft > 0 ||
    (!line.paused && hasMinimumPurchaseCommitment(state, line.corridorId))
  )
    return false;
  const before = line.paused ? "paused" : "operating";
  line.paused = !line.paused;
  recordMeaningfulDecision(state, {
    lever: `intertie-operation:${id}`,
    label: `${line.paused ? "Pause" : "Run"} ${line.name}`,
    kind: "operation",
    before,
    after: line.paused ? "paused" : "operating",
  });
  state.timeline = reforecastSupply(state, { simulated: true });
  return true;
}
