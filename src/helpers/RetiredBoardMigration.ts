import { LOAN_MONTHS, TICK_MINUTES } from "../Constants";
import { getInflationIndex, hasEconomy } from "../data/Economy";
import type {
  AcquisitionLoan,
  ScenarioType,
  FacilityOperatingType,
  GameType,
  UtilityExpansionState,
  UtilityNetworkAsset,
} from "../Types";
import { customerMarketSizeAt } from "./Customers";
import { getDateFromMinute, getTimeFromTimeline } from "./DateTime";
import {
  acquiredCustomerMarket,
  expansionNetWorth,
  expansionRetentionBaseline,
  regionalAcquisitionValuation,
  sellerCustomers,
} from "./Expansion";
import {
  facilityCashBack,
  getMonthlyPayment,
  loanBalanceAfterTicks,
  maxLoanAmount,
} from "./Financials";
import { reissueMigratedObjectiveProgress } from "./ObjectiveRules";
import { modRuntimeDigest, modSetupDigest } from "./ScenarioMod";
import { getScenario } from "../data/Scenarios";
import { marketCompetitor, utilityMarketFor } from "./UtilityMarket";

/** A town utility on the retired board: its city lot, and the competitor that now serves it. */
const RETIRED_TOWN_LOTS: Readonly<Record<string, string>> = {
  "parcel-1:city": "vergennes-electric",
  "parcel-5:city": "waterbury-light-power",
  "parcel-9:city": "bristol-power",
  "parcel-11:city": "middlebury-municipal-light",
};
/** Dams on the retired board's hydro lots, which the regional board doesn't have. */
const RETIRED_HYDRO_SITE =
  /^scenario-116-(parcel-\d+|frontier:-?\d+:-?\d+)-hydro$/;

interface RetiredTileReceipt {
  tileId: string;
  minute: number;
  price: number;
  connectionMinute?: number;
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** The retired board's town utilities by lot, as the old ownership goal named them. */
const RETIRED_TOWNS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(RETIRED_TOWN_LOTS).map(([lot, id]) => [lot.split(":")[0], id]),
);

/**
 * A mod saved before markets were data carries its base scenario's rules but not its market. It
 * inherits the market now, its ownership goal names the towns' utilities instead of their lots,
 * and its digests are reissued. Anything else is returned unchanged; null for a shape it can't read.
 */
function withInheritedMarket(scenario: unknown): unknown {
  if (
    !record(scenario) ||
    scenario.utilityMarket !== undefined ||
    !record(scenario.mod)
  )
    return scenario;
  const mod = scenario.mod as unknown as NonNullable<ScenarioType["mod"]>;
  const base = getScenario(mod.parameters?.baseScenarioId);
  if (!base?.utilityMarket) return scenario;
  if (!record(mod.rules) || !Array.isArray(mod.rules.objectives)) return null;
  const objectives = mod.rules.objectives.map((objective) =>
    objective.metric === "utilityOwnership" && Array.isArray(objective.targets)
      ? {
          ...objective,
          targets: objective.targets.map((id) => RETIRED_TOWNS[id] ?? id),
        }
      : objective,
  );
  const inherited = {
    ...(scenario as unknown as ScenarioType),
    utilityMarket: base.utilityMarket,
    mod: { ...mod, rules: { ...mod.rules, objectives } },
  };
  inherited.mod.setupDigest = modSetupDigest(inherited);
  inherited.mod.runtimeDigest = modRuntimeDigest(inherited.mod);
  return inherited;
}

/**
 * Moves a solo run from the retired hand-made board onto the regional board. Town lots become
 * acquisitions of the town's utility at today's terms. Every other lot, and any dam on a retired
 * hydro lot, is refunded, so net worth is unchanged. Returns null for a shape it can't read.
 */
export function migrateRetiredBoard(
  game: Record<string, unknown>,
): Record<string, unknown> | null {
  const network = game.territoryNetwork;
  if (
    !record(network) ||
    !Array.isArray(network.tilePurchases) ||
    !Array.isArray(game.facilities) ||
    !Array.isArray(game.timeline) ||
    !Array.isArray(game.commissionedHydroSiteIds) ||
    !record(game.date) ||
    typeof game.date.minute !== "number"
  )
    return null;
  const receipts = network.tilePurchases as RetiredTileReceipt[];
  if (
    receipts.some(
      (receipt) =>
        !record(receipt) ||
        typeof receipt.tileId !== "string" ||
        typeof receipt.price !== "number" ||
        typeof receipt.minute !== "number",
    )
  )
    return null;
  const minute = game.date.minute;
  const customScenario = withInheritedMarket(game.customScenario);
  if (customScenario === null) return null;
  const source =
    customScenario === game.customScenario ? game : { ...game, customScenario };
  const old = source as unknown as GameType;
  const timeline = old.timeline.map((tick) => {
    if (!record(tick)) return tick;
    const { territories: _territories, ...rest } = tick;
    return rest;
  });
  const now = getTimeFromTimeline(minute, timeline);
  if (!now) return null;
  let refund = receipts.reduce((sum, receipt) => sum + receipt.price, 0);

  const facilities: FacilityOperatingType[] = [];
  for (const facility of old.facilities) {
    if (!record(facility)) return null;
    const {
      territoryId: _territoryId,
      tileId: _tileId,
      ...rest
    } = facility as FacilityOperatingType;
    if (RETIRED_HYDRO_SITE.test(String(facility.hydroSiteId))) {
      refund += facilityCashBack(facility as FacilityOperatingType, minute);
      continue;
    }
    facilities.push(rest as FacilityOperatingType);
  }
  const { territoryNetwork: _network, ...rest } = source;
  const next = {
    ...rest,
    // What a new run records at this step: the surveyed board and named Hydro sites.
    regionalMapVersion: 5,
    regionalHydroSitingVersion: 1,
    facilities,
    timeline,
    commissionedHydroSiteIds: old.commissionedHydroSiteIds.filter(
      (id) => !RETIRED_HYDRO_SITE.test(id),
    ),
  } as unknown as GameType;

  const market = utilityMarketFor(old);
  const state = old.utilityExpansion as UtilityExpansionState | undefined;
  if (market && state) {
    if (
      !Array.isArray(state.loans) ||
      !Array.isArray(state.acquisitions) ||
      !Array.isArray(state.networkAssets)
    )
      return null;
    const before = expansionNetWorth(old, minute);
    const loans: AcquisitionLoan[] = [];
    const acquisitions = [...state.acquisitions];
    const networkAssets: UtilityNetworkAsset[] = [...state.networkAssets];
    for (const loan of state.loans) {
      if (!record(loan)) return null;
      if (marketCompetitor(market, loan.targetId))
        loans.push({
          ...loan,
          id: `acquisition-${loan.targetId}-${loan.kind}`,
        });
    }
    next.utilityExpansion = { networkAssets, loans, acquisitions };
    for (const receipt of receipts) {
      const target = marketCompetitor(
        market,
        RETIRED_TOWN_LOTS[receipt.tileId],
      );
      const at = receipt.connectionMinute ?? receipt.minute;
      if (
        !target ||
        at > minute ||
        acquisitions.some((a) => a.targetId === target.id)
      )
        continue;
      const date = getDateFromMinute(at, next.startingYear);
      const index = hasEconomy()
        ? getInflationIndex(date, market.priceYear, next.seed)
        : 1;
      const valuation = regionalAcquisitionValuation(
        { ...next, date },
        target,
        index,
      );
      if (!valuation) return null;
      // Town purchases were the only ones on the retired board financed under the lot's name.
      const townId = receipt.tileId.split(":")[0];
      const oldLoan = state.loans.find(
        (loan) => loan.targetId === townId && loan.kind === "purchase",
      );
      acquisitions.push({
        targetId: target.id,
        minute: at,
        financed: !!oldLoan,
        transferredCustomers: sellerCustomers(target, at),
      });
      networkAssets.push({
        targetId: target.id,
        activatedMinute: at,
        initialValue: valuation.networkInitialValue,
        retentionLowWatermark: 1,
      });
      if (oldLoan) {
        const principal = maxLoanAmount(valuation.equityPrice);
        const loanMonthlyPayment = getMonthlyPayment(
          principal,
          oldLoan.interestRate,
          LOAN_MONTHS,
        );
        loans.push({
          id: `acquisition-${target.id}-purchase`,
          targetId: target.id,
          kind: "purchase",
          principal,
          loanAmountLeft: loanBalanceAfterTicks(
            principal,
            loanMonthlyPayment,
            oldLoan.interestRate,
            (minute - at) / TICK_MINUTES,
          ),
          loanMonthlyPayment,
          interestRate: oldLoan.interestRate,
          months: LOAN_MONTHS,
          minuteCreated: at,
        });
      }
    }
    acquisitions.sort((a, b) => a.minute - b.minute);
    next.customerMarketSize = acquiredCustomerMarket(market, acquisitions);
    // Customers from cities that aren't utilities on the regional board don't carry over.
    const cap = customerMarketSizeAt(next.customerMarketSize, minute);
    next.timeline = timeline.map((tick) =>
      tick.minute >= minute && tick.customers > cap
        ? { ...tick, customers: cap }
        : tick,
    );
    const current = getTimeFromTimeline(minute, next.timeline)!;
    const retained = Math.min(
      1,
      current.customers / expansionRetentionBaseline(next),
    );
    next.utilityExpansion.networkAssets = networkAssets.map((asset) => ({
      ...asset,
      retentionLowWatermark: Math.min(asset.retentionLowWatermark, retained),
    }));
    // Ownership goals count the same towns, now named by their utilities; retention measures the
    // company's utilities only. A run kept going after its final month is rebound too.
    if (!reissueMigratedObjectiveProgress(next)) return null;
    refund += before - expansionNetWorth(next, minute);
  }
  next.timeline = next.timeline.map((tick) =>
    tick.minute === now.minute ? { ...tick, cash: tick.cash + refund } : tick,
  );
  return next as unknown as Record<string, unknown>;
}
