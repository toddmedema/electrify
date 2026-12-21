import { facilityBuildConnectionMinute } from "../helpers/TerritoryConnections";
import { projectReview, projectSiteQuote } from "../helpers/ProjectBuild";
import { multiplayerBuildAvailability } from "../helpers/MultiplayerTerritory";
import type { TerritoryId } from "../Types";
import { facilityConstructionReview } from "../helpers/FacilityConstructionReview";
import {
  acquisitionQuote,
  acquisitionPaymentDue,
  expansionRetentionBaseline,
  transferUtility,
} from "../helpers/Expansion";
import { coalRepowerQuote, scheduledCoalRepower } from "../helpers/CoalRepower";
import { rebaseGameRetentionBaseline } from "../helpers/ObjectiveRules";
import cloneDeep from "lodash.clonedeep";
import { current, isDraft } from "@reduxjs/toolkit";
import {
  getTimeFromTimeline,
  MINUTES_PER_MONTH,
  summarizeTimeline,
} from "../helpers/DateTime";
import { TICK_MINUTES, TICKS_PER_YEAR } from "../Constants";
import { getMatchingBuildFacilityQuote } from "../data/Facilities";
import {
  FacilityShoppingType,
  GameType,
  TickPresentFutureType,
  CoalRepowerType,
  isStorage,
} from "../Types";
import { generateForecastTimeline, type ForecastObserver } from "./Forecast";
import {
  constructionHydroSiteId,
  buildFacilityHelper,
  applyBuildFacility,
} from "./Projects";

export interface UtilityAcquisitionPreview {
  beforeMarginW: number;
  afterMarginW: number;
  beforeMonthlyCash: number;
  afterMonthlyCash: number;
}

/** Review uses the same company demand and dispatch owners on private snapshots. */
export function previewUtilityAcquisition(
  game: GameType,
  targetId: string,
  financed: boolean,
): UtilityAcquisitionPreview | undefined {
  const quote = acquisitionQuote(game, targetId);
  if (!quote || !game.utilityExpansion) return undefined;
  const snapshot = cloneDeep(isDraft(game) ? current(game) : game);
  const tick = getTimeFromTimeline(snapshot.date.minute, snapshot.timeline);
  if (!tick) return undefined;
  const before = generateForecastTimeline(snapshot, tick.cash, tick.customers);
  const due = acquisitionPaymentDue(quote, financed);
  if (!Number.isFinite(due)) return undefined;
  const cashBefore = tick.cash;
  tick.cash = Math.max(cashBefore, due);
  if (
    !transferUtility(snapshot, {
      targetId: quote.targetId,
      financed,
      quoteKey: quote.quoteKey,
    })
  )
    return undefined;
  rebaseGameRetentionBaseline(snapshot, expansionRetentionBaseline(snapshot));
  tick.cash = cashBefore - due;
  const after = generateForecastTimeline(snapshot, tick.cash, tick.customers);
  const margin = (ticks: TickPresentFutureType[]) =>
    Math.min(
      ...ticks.map((tick) => tick.reserveW ?? tick.supplyW - tick.demandW),
    );
  return {
    beforeMarginW: margin(before),
    afterMarginW: margin(after),
    beforeMonthlyCash: before.at(-1)?.cash ?? cashBefore,
    afterMonthlyCash: after.at(-1)?.cash ?? tick.cash,
  };
}

/** Forecast the year on either side of the selected project's actual commissioning tick. */
export function previewFacilityBuild(
  game: GameType,
  facility: FacilityShoppingType,
  territoryId: TerritoryId = "champlain",
  tileId?: import("../Types").TerritoryTileId,
): {
  commissionedMinute: number;
  before: TickPresentFutureType[];
  after: TickPresentFutureType[];
} {
  const snapshot = cloneDeep(isDraft(game) ? current(game) : game);
  const now = getTimeFromTimeline(snapshot.date.minute, snapshot.timeline);
  if (!now) throw new Error("No current simulation tick");
  const cash = now.cash;
  const customers = now.customers;
  const existingIds = new Set(snapshot.facilities.map(({ id }) => id));
  const placement = snapshot.multiplayer?.territorial
    ? multiplayerBuildAvailability(snapshot, facility, tileId)
    : undefined;
  if (placement && !placement.buildable) throw new Error(placement.reason);
  const selectedTileId = placement?.tileId ?? tileId;
  if (selectedTileId !== undefined || facility.hydroSiteId !== undefined) {
    const priced = getMatchingBuildFacilityQuote(
      snapshot,
      facility,
      territoryId,
      selectedTileId,
    );
    if (!priced)
      throw new Error("This facility is unavailable at the selected site");
    // Reprice the quote while retaining preview-only construction timing overrides.
    facility = { ...priced, yearsToBuild: facility.yearsToBuild };
  }
  const hydroSiteId = constructionHydroSiteId(
    snapshot,
    facility,
    territoryId,
    selectedTileId,
  );
  buildFacilityHelper(
    snapshot,
    { ...facility, ...(hydroSiteId ? { hydroSiteId } : {}) },
    { financed: false },
  );
  const added = snapshot.facilities.find(({ id }) => !existingIds.has(id));
  if (!added) throw new Error("No facility added to the forecast");
  const damTileId = snapshot.retiredRegionalDams?.find(
    ({ siteId }) => siteId === hydroSiteId,
  )?.tileId;
  if (selectedTileId !== undefined || damTileId !== undefined)
    added.tileId = selectedTileId ?? damTileId;
  const year = TICKS_PER_YEAR * TICK_MINUTES;
  const step = TICK_MINUTES;
  let commissionedMinute: number | undefined;
  // Cover rounding at commissioning and the end of its first year.
  const ticks =
    Math.ceil((facility.yearsToBuild * year) / step) + year / step + 2;
  const timeline = generateForecastTimeline(
    snapshot,
    cash,
    customers,
    ticks,
    step,
    (state, tick) => {
      if (
        commissionedMinute === undefined &&
        state.facilities.find(({ id }) => id === added.id)?.yearsToBuildLeft ===
          0
      ) {
        commissionedMinute = tick.minute;
      }
    },
  );
  if (commissionedMinute === undefined)
    throw new Error("Project did not commission");
  const opening = commissionedMinute;
  return {
    commissionedMinute: opening,
    before: timeline.filter(
      (tick) => tick.minute >= opening - year && tick.minute < opening,
    ),
    after: timeline.filter(
      (tick) => tick.minute >= opening && tick.minute < opening + year,
    ),
  };
}

interface BuildMonthOutcome {
  demandW: number[];
  reachableSupplyW: number[];
  minimumMarginW: number;
  unservedWh: number;
  closingCash: number;
}

export interface BuildComparison {
  month: number;
  commissionedMinute: number;
  financed: boolean;
  baseline: BuildMonthOutcome;
  proposed: BuildMonthOutcome;
}

/** Compare both plans under the same calendar, weather assumptions and dispatch resolution. */
export function previewBuildComparison(
  game: GameType,
  facility: FacilityShoppingType,
  financed: boolean,
  territoryId: TerritoryId = "champlain",
  tileId?: import("../Types").TerritoryTileId,
): BuildComparison {
  const proposed = cloneDeep(isDraft(game) ? current(game) : game);
  const site =
    tileId !== undefined
      ? projectSiteQuote(proposed, facility, tileId)
      : undefined;
  if (site && !site.facility) throw new Error(site.reason);
  const reviewKey = site?.facility
    ? projectReview(proposed, site, financed).buildKey
    : facilityConstructionReview(proposed, facility, financed, tileId).key;
  const existingIds = new Set(game.facilities.map(({ id }) => id));
  // Apply the same site, connection, loan, cash and availability checks as the purchase.
  if (
    !applyBuildFacility(proposed, {
      facility,
      financed,
      territoryId,
      tileId,
      reviewKey,
      connectionQuoteKey: site?.connection?.quoteKey,
    })
  )
    throw new Error("Project unavailable with these payment terms");
  const added = proposed.facilities.find(({ id }) => !existingIds.has(id));
  if (!added) throw new Error("No project in forecast");
  // Allow a tick of commissioning roundoff and a full operating month.
  const opening = Math.max(
    game.date.minute +
      Math.ceil(added.yearsToBuildLeft * TICKS_PER_YEAR) * TICK_MINUTES,
    facilityBuildConnectionMinute(proposed, added) ?? 0,
  );
  const end = opening + 2 * MINUTES_PER_MONTH + TICK_MINUTES;
  const forecast = (plan: GameType, observe?: ForecastObserver) => {
    const now = getTimeFromTimeline(plan.date.minute, plan.timeline);
    if (!now) throw new Error("No current simulation tick");
    return generateForecastTimeline(
      plan,
      now.cash,
      now.customers,
      Math.ceil((end - plan.date.minute) / TICK_MINUTES) + 1,
      TICK_MINUTES,
      observe,
    );
  };
  let commissionedMinute: number | undefined;
  const projectTicks = forecast(proposed, (state, tick) => {
    if (
      commissionedMinute === undefined &&
      state.facilities.find(({ id }) => id === added.id)?.yearsToBuildLeft === 0
    )
      commissionedMinute = tick.minute;
  });
  if (commissionedMinute === undefined)
    throw new Error("Project did not commission");
  const month = Math.ceil(commissionedMinute / MINUTES_PER_MONTH);
  const start = month * MINUTES_PER_MONTH;
  const close = start + MINUTES_PER_MONTH;
  const outcome = (ticks: TickPresentFutureType[]): BuildMonthOutcome => {
    const inMonth = ticks.filter(
      (tick) => tick.minute >= start && tick.minute < close,
    );
    const closing = ticks.find((tick) => tick.minute === close);
    if (!closing || inMonth.length * TICK_MINUTES !== MINUTES_PER_MONTH)
      throw new Error("Incomplete planning month");
    const summary = summarizeTimeline(inMonth, game.startingYear);
    return {
      demandW: inMonth.map((tick) => tick.demandW),
      // Include only headroom reachable by the next tick, matching Lowest reserve.
      reachableSupplyW: inMonth.map((tick) =>
        tick.reserveW === undefined
          ? tick.supplyW
          : tick.demandW + tick.reserveW,
      ),
      minimumMarginW: summary.minimumSupplyMarginW!,
      unservedWh: Math.max(0, summary.demandWh - summary.supplyWh),
      closingCash: closing.cash,
    };
  };
  return {
    month,
    commissionedMinute,
    financed,
    baseline: outcome(forecast(game)),
    proposed: outcome(projectTicks),
  };
}

/** Compare both fleet plans in the same twelve months after the proposed changeover. */
export function previewCoalRepowerImpact(
  game: GameType,
  facilityId: number,
  kind: CoalRepowerType,
) {
  const facility = game.facilities.find(({ id }) => id === facilityId);
  const quote = facility && coalRepowerQuote(facility, game, kind);
  const now = getTimeFromTimeline(game.date.minute, game.timeline);
  if (!facility || isStorage(facility) || !quote || !now) return undefined;

  const project = scheduledCoalRepower(kind, quote, game.date.minute);
  const year = TICKS_PER_YEAR * TICK_MINUTES;
  const step = 60;
  const ticks = Math.ceil((quote.durationMinutes + year) / step) + 1;
  const startsMinute = project.completesMinute;
  const months = Array.from(
    { length: year / MINUTES_PER_MONTH },
    (_, month) => month,
  );
  const monthlyMargins = (plan: GameType) => {
    const forecast = generateForecastTimeline(
      plan,
      now.cash,
      now.customers,
      ticks,
      step,
    );
    const lowest = months.map(() => Infinity);
    for (const tick of forecast) {
      const month = Math.floor(
        (tick.minute - startsMinute) / MINUTES_PER_MONTH,
      );
      if (month >= 0 && month < lowest.length)
        lowest[month] = Math.min(
          lowest[month],
          tick.reserveW ?? tick.supplyW - tick.demandW,
        );
    }
    return lowest;
  };
  const before = monthlyMargins(game);
  const after = monthlyMargins({
    ...game,
    facilities: game.facilities.map((candidate) =>
      candidate.id === facilityId
        ? { ...facility, upgradeInProgress: project }
        : candidate,
    ),
  });
  if (!before.every(Number.isFinite) || !after.every(Number.isFinite))
    return undefined;
  return {
    startsMinute,
    months,
    before: { monthlyMarginW: before },
    after: { monthlyMarginW: after },
    beforeW: Math.min(...before),
    afterW: Math.min(...after),
  };
}
