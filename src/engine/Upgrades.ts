import { reviewedRenewal, scheduledRenewal } from "../helpers/FacilityRenewal";
import { currencyForLocation } from "../helpers/Currency";
import {
  gasConversionQuote,
  GAS_CONVERSION_MINUTES,
} from "../helpers/GasConversion";
import {
  COAL_REPOWER_OPTIONS,
  coalRepowerPurchaseTerms,
  coalRepowerQuote,
  scheduledCoalRepower,
} from "../helpers/CoalRepower";
import { validRetrofitFacility } from "../helpers/BuildValidation";
import { getTimeFromTimeline } from "../helpers/DateTime";
import { formatMoneyConcise } from "../helpers/Format";
import { recordMeaningfulDecision } from "../helpers/MeaningfulDecisions";
import {
  RETROFIT_DOWNTIME_MINUTES,
  RENEWAL_OUTPUT_FRACTION,
  retrofitCost,
  upgradeInProgress,
  isUpgradingAt,
} from "../helpers/Hazards";
import { GameType, FacilityUpgradeType, isCoalRepower } from "../Types";
import { trimWorldEventOccurrences } from "./Stories";
import { refreshInterestRate } from "./Finance";
import { retrofitLabel } from "./Conversions";
import { logGameEvent } from "./Notices";
import { reforecastSupply } from "./Forecast";

/** Levers are lowercase kebab-case; saves reject anything else. */
function retrofitLever(upgrade: FacilityUpgradeType): string {
  if (isCoalRepower(upgrade)) return COAL_REPOWER_OPTIONS[upgrade].decision;
  return upgrade === "combinedCycle"
    ? "combined-cycle"
    : "cold-weather-package";
}

/**
 * Records a retrofit payment (positive) or refund (negative) as a zero-length occurrence. Like an
 * authored scenario choice, it is booked immediately into this tick, and the occurrence lets a
 * re-forecast from the current tick re-add it to the new frame exactly once.
 */
export function recordRetrofitTransaction(
  state: GameType,
  facilityId: number,
  upgrade: FacilityUpgradeType | "renewal",
  cost: number,
  renewalStart?: number,
) {
  const refund = cost < 0;
  // Tie refunds to the purchase receipt even if another project starts and
  // is cancelled on the same simulation tick.
  const key = `retrofit${refund ? "-refund" : ""}:${facilityId}:${upgrade}:${state.date.minute}${renewalStart === undefined ? "" : `:${renewalStart}`}`;
  // Same-tick start/cancel/start keeps one receipt per direction and unique keys.
  const prior =
    upgrade === "renewal" &&
    state.worldEvents.occurrences.find((event) => event.key === key);
  if (prior) {
    prior.attributes.cost = Number(prior.attributes.cost) + cost;
    return;
  }
  state.worldEvents.occurrences.push({
    key,
    definitionId: key,
    startsMinute: state.date.minute,
    endsMinute: state.date.minute,
    attributes: {
      retrofit: true,
      facilityId,
      upgrade,
      cost,
      ...(renewalStart !== undefined ? { renewalStart } : {}),
    },
    effects: {},
  });
  trimWorldEventOccurrences(state);
}

/** Fund a planned overhaul now; its equipment only renews on commissioning. */
export function applyRenewFacility(state: GameType, payload: unknown): boolean {
  const reviewed = reviewedRenewal(state, payload);
  const now = getTimeFromTimeline(state.date.minute, state.timeline);
  if (!reviewed || !now) return false;
  const { facility, cost } = reviewed;
  facility.upgradeInProgress = scheduledRenewal(state.date.minute, cost);
  now.cash -= cost;
  now.netWorth -= cost;
  now.expensesOM += cost;
  now.expensesRenewal = (now.expensesRenewal ?? 0) + cost;
  facility.lifetimeExpenses += cost;
  recordRetrofitTransaction(state, facility.id, "renewal", cost);
  logGameEvent(
    state,
    "BUILD",
    `Retrofitting ${facility.name} for ${formatMoneyConcise(cost, currencyForLocation(state.location, state.startingYear))}. ${RENEWAL_OUTPUT_FRACTION * 100}% of normal capacity for one month.`,
    {
      importance: "NOTABLE",
      actionTarget: { card: "FACILITIES", view: "FLEET" },
    },
  );
  state.timeline = reforecastSupply(state, { simulated: true });
  return true;
}

/** Start work using a fresh quote from the reducer's own state. */
export function applyRetrofitFacility(
  state: GameType,
  payload: unknown,
  bulk = false,
): boolean {
  if (!validRetrofitFacility(payload)) return false;
  const { upgrade } = payload;
  const facility = state.facilities.find(({ id }) => id === payload.facilityId);
  if (
    !facility ||
    facility.yearsToBuildLeft > 0 ||
    facility.expansionInProgress
  )
    return false;
  const conversion = upgrade === "combinedCycle";
  const repower = isCoalRepower(upgrade);
  const project = repower
    ? coalRepowerQuote(facility, state, upgrade)
    : undefined;
  const cost = repower
    ? project?.cost
    : conversion
      ? gasConversionQuote(facility, state)?.cost
      : retrofitCost(facility, state, upgrade);
  const now = getTimeFromTimeline(state.date.minute, state.timeline);
  if (cost === undefined || !Number.isFinite(cost) || cost < 0 || !now)
    return false;
  const terms = project
    ? coalRepowerPurchaseTerms(project, !!payload.financed, state.interestRate)
    : undefined;
  const cashDue = terms?.amountDue ?? cost;
  if (!Number.isFinite(cashDue) || now.cash < cashDue) return false;
  if (terms && !Number.isFinite(terms.monthlyPayment)) return false;

  now.cash -= cashDue;
  if (project && repower) {
    facility.upgradeInProgress = scheduledCoalRepower(
      upgrade,
      project,
      state.date.minute,
    );
    if (terms && terms.loanAmount > 0) {
      facility.repowerLoan = {
        loanAmountTotal: terms.loanAmount,
        loanAmountLeft: terms.loanAmount,
        loanMonthlyPayment: terms.monthlyPayment,
        interestRate: state.interestRate,
      };
      refreshInterestRate(state, now.cash);
    }
  } else {
    now.netWorth -= cost;
    now.expensesOM += cost;
    facility.lifetimeExpenses = (facility.lifetimeExpenses || 0) + cost;
    recordRetrofitTransaction(state, facility.id, upgrade, cost);
    facility.upgradeInProgress = {
      upgrade,
      cost,
      startsMinute: state.date.minute,
      completesMinute:
        state.date.minute +
        (conversion ? GAS_CONVERSION_MINUTES : RETROFIT_DOWNTIME_MINUTES),
    };
  }

  const label = retrofitLabel(upgrade);
  const price = formatMoneyConcise(
    cost,
    currencyForLocation(state.location, state.startingYear),
  );
  const message = project
    ? `Repowering ${facility.name} as ${label} for ${price}. Coal can run during construction.`
    : `Installing ${label} on ${facility.name} for ${price}. ${upgrade === "coldWeatherPackage" ? "Staged work keeps 90% of capacity available for a month." : `Offline for ${conversion ? "six months" : "a month"}.`}`;
  logGameEvent(state, "BUILD", message, {
    importance: "NOTABLE",
    actionTarget: { card: "FACILITIES", view: "FLEET" },
  });
  const lever = retrofitLever(upgrade);
  if (!bulk)
    recordMeaningfulDecision(state, {
      lever: `resilience:${facility.id}:${lever}`,
      label: project
        ? `Convert ${facility.name} to ${label}`
        : `Add ${label} to ${facility.name}`,
      kind: "asset",
      before: "standard",
      after: lever,
    });
  if (!bulk) state.timeline = reforecastSupply(state, { simulated: true });
  return true;
}

/** Cancel the work, settle its conversion loan and return the paid project equity. */
export function applyCancelRetrofit(
  state: GameType,
  payload: unknown,
): boolean {
  if (!Number.isSafeInteger(payload)) return false;
  const facility = state.facilities.find(({ id }) => id === payload);
  const upgrade = facility && upgradeInProgress(facility);
  const now = getTimeFromTimeline(state.date.minute, state.timeline);
  if (
    !facility ||
    !upgrade ||
    !now ||
    !isUpgradingAt(facility, state.date.minute) ||
    !Number.isFinite(upgrade.cost) ||
    upgrade.cost < 0
  )
    return false;
  const repower = isCoalRepower(upgrade.upgrade);
  const projectLoan = repower ? facility.repowerLoan : undefined;
  const refund = upgrade.cost - (projectLoan?.loanAmountLeft ?? 0);
  now.cash += refund;
  if (!repower) {
    now.netWorth += refund;
    now.expensesOM -= refund;
    if (upgrade.upgrade === "renewal")
      now.expensesRenewal = (now.expensesRenewal ?? 0) - refund;
    facility.lifetimeExpenses = (facility.lifetimeExpenses || 0) - refund;
    recordRetrofitTransaction(
      state,
      facility.id,
      upgrade.upgrade,
      -refund,
      upgrade.upgrade === "renewal" ? upgrade.startsMinute : undefined,
    );
  }
  delete facility.upgradeInProgress;
  if (projectLoan) {
    delete facility.repowerLoan;
    refreshInterestRate(state, now.cash);
  }
  if (upgrade.upgrade !== "renewal") {
    const lever = retrofitLever(upgrade.upgrade);
    recordMeaningfulDecision(state, {
      lever: `resilience:${facility.id}:${lever}`,
      label: `Cancel upgrade of ${facility.name}`,
      kind: "asset",
      before: lever,
      after: "standard",
    });
  }
  logGameEvent(
    state,
    "BUILD",
    `Canceled ${retrofitLabel(upgrade.upgrade)} on ${facility.name}; refunded ${formatMoneyConcise(refund, currencyForLocation(state.location, state.startingYear))}.`,
    {
      importance: "NOTABLE",
      actionTarget: { card: "FACILITIES", view: "FLEET" },
    },
  );
  state.timeline = reforecastSupply(state, { simulated: true });
  return true;
}
