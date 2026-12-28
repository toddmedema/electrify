import { windAnnualOutputDegradation } from "../data/FacilityAging";
import { reservoirCapacityAt } from "../helpers/Hydro";
import { nextFacilityId } from "../helpers/FacilityIds";
import {
  regionalMapViews,
  regionalProjectSite,
  regionalProjectSites,
  regionalTileCoordinates,
} from "../helpers/RegionalMap";
import {
  purchaseRegionalConnection,
  regionalConnectionQuote,
} from "../helpers/RegionalConnections";
import { projectReview, type ProjectSelection } from "../helpers/ProjectBuild";
import {
  facilityExpansionQuote,
  facilityExpansionRefund,
  validExpandFacilityAction,
  validCancelFacilityExpansionAction,
  recordAcquiredExpansion,
} from "../helpers/FacilityExpansion";
import {
  multiplayerBuildAvailability,
  multiplayerClaimQuote,
  multiplayerClaimReceipt,
  multiplayerHydroAvailability,
  withMultiplayerProjectClaims,
} from "../helpers/MultiplayerTerritory";
import type { TerritoryId } from "../Types";
import { currencyForLocation } from "../helpers/Currency";
import { getLegacyBuildBounds, usesPeriodTechnology } from "../data/LegacyEra";
import { gasHeatRate } from "../data/GasPlantVintages";
import {
  facilityConstructionReview,
  facilityBuildYears,
} from "../helpers/FacilityConstructionReview";
import { acquisitionMarketFor } from "../helpers/UtilityMarket";
import { coalRepowerInProgress } from "../helpers/CoalRepower";
import { getHydroAvailability, isConventionalHydro } from "../data/HydroSites";
import { validBuildFacility } from "../helpers/BuildValidation";
import { defaultDispatchIndex } from "../helpers/DispatchOrder";
import {
  openingOutput,
  startingFacilityStarts,
} from "../helpers/StartingFacilityStarts";
import {
  getMonthYearFromMinute,
  getTimeFromTimeline,
} from "../helpers/DateTime";
import {
  facilityCashBack,
  facilityOutputFactor,
  facilityPermanentlyShutdown,
  purchaseTerms,
  facilityLoanMonths,
} from "../helpers/Financials";
import { getInflationIndex, hasEconomy } from "../data/Economy";
import {
  formatMoneyConcise,
  formatWatts,
  formatWattHours,
} from "../helpers/Format";
import { arrayMove } from "../helpers/Math";
import { buildStartedMessage } from "../helpers/BuildConsequences";
import {
  isMaterialCapacityDecision,
  recordMeaningfulDecision,
} from "../helpers/MeaningfulDecisions";
import { isSoloRegionalGame } from "../helpers/SoloMapVersion";
import { DAYS_PER_YEAR } from "../Constants";
import { getMatchingBuildFacilityQuote } from "../data/Facilities";
import { getViableLocationsRemaining } from "../data/FacilitySites";
import {
  FacilityOperatingType,
  FacilityShoppingType,
  GameType,
  isStorage,
} from "../Types";
import { logGameEvent } from "./Notices";
import { refreshInterestRate } from "./Finance";
import { reforecastSupply } from "./Forecast";
import { endWeatherHazardsForFacility } from "./Hazards";

export interface BuildFacilityAction {
  facility: ProjectSelection | FacilityShoppingType;
  financed: boolean;
  territoryId?: TerritoryId;
  tileId?: import("../Types").TerritoryTileId;
  reviewKey?: string;
  connectionQuoteKey?: string;
}

export interface ReprioritizeAction {
  spotInList: number;
  delta: number;
}

/** Use the priced site's identity, or the standard best fit for an untargeted build. */
export function constructionHydroSiteId(
  game: GameType,
  facility: FacilityShoppingType,
  territoryId: TerritoryId,
  tileId?: import("../Types").TerritoryTileId,
): string | undefined {
  if (!isConventionalHydro(facility)) return undefined;
  return (
    facility.hydroSiteId ??
    (game.multiplayer?.territorial
      ? multiplayerHydroAvailability(game, facility.peakW, tileId)
      : getHydroAvailability(game, facility.peakW, territoryId, tileId)
    ).selected?.id
  );
}

export function applyBuildFacility(
  state: GameType,
  payload: BuildFacilityAction,
): boolean {
  if (
    !payload?.facility ||
    typeof payload.facility !== "object" ||
    typeof payload.financed !== "boolean" ||
    ("buildCost" in payload.facility && !validBuildFacility(payload)) ||
    Object.prototype.hasOwnProperty.call(payload, "operatingAreaId")
  )
    return false;
  const project = payload.facility;
  const territoryId = "champlain";
  if (payload.territoryId !== undefined && payload.territoryId !== "champlain")
    return false;
  const territorial = state.multiplayer?.territorial;
  const regionalTileId =
    payload.tileId !== undefined && !territorial ? payload.tileId : undefined;
  let connection =
    regionalTileId !== undefined && payload.connectionQuoteKey !== undefined
      ? regionalConnectionQuote(state, regionalTileId)
      : undefined;
  const claim =
    territorial && payload.connectionQuoteKey !== undefined
      ? multiplayerClaimQuote(state, payload.tileId)
      : undefined;

  if (
    payload.connectionQuoteKey !== undefined &&
    ((claim ?? connection)?.quoteKey !== payload.connectionQuoteKey ||
      typeof payload.reviewKey !== "string")
  )
    return false;
  const placementGame = claim
    ? withMultiplayerProjectClaims(state, [claim])
    : state;
  const placement = territorial
    ? multiplayerBuildAvailability(placementGame, project, payload.tileId)
    : undefined;
  if (placement && !placement.buildable) return false;
  // Non-regional catalogue snapshots may carry an inventory suggestion. The
  // governing board resolves the dam for an unreviewed order.
  const order =
    !isSoloRegionalGame(state) &&
    "buildCost" in project &&
    payload.reviewKey === undefined &&
    project.hydroSiteId !== undefined
      ? { ...project, hydroSiteId: undefined }
      : project;
  const requested = getMatchingBuildFacilityQuote(
    placementGame,
    order,
    territoryId,
    placement?.tileId ?? regionalTileId,
  );
  if (!requested) return false;
  const regionalSite =
    regionalTileId !== undefined
      ? regionalProjectSite(
          regionalMapViews(state),
          requested,
          regionalTileId,
          !!connection,
        )
      : undefined;
  if (regionalTileId !== undefined && !regionalSite) return false;
  if (usesPeriodTechnology(state)) {
    const bounds = getLegacyBuildBounds(state);
    if (!isStorage(requested) && bounds && requested.peakW < bounds.minW)
      return false;
    // Older callers can supply a full shopping model. Reject a plant from the wrong era.
    if (
      "available" in project &&
      (!project.available ||
        (!isStorage(requested) &&
          (project.btuPerWh !== requested.btuPerWh ||
            project.spinMinutes !== requested.spinMinutes)))
    )
      return false;
  }
  const hydro = isConventionalHydro(requested);
  const hydroSiteId = constructionHydroSiteId(
    placementGame,
    requested,
    territoryId,
    placement?.tileId ?? regionalTileId,
  );
  if (hydro && (state.date.year <= 1882 || !hydroSiteId)) return false;
  const damTileId = state.retiredRegionalDams?.find(
    ({ siteId }) => siteId === hydroSiteId,
  )?.tileId;
  if (
    damTileId !== undefined &&
    regionalTileId !== undefined &&
    regionalTileId !== damTileId
  )
    return false;
  // Catalogue and simulation orders also need a physical site. Shared
  // regional grids can use an unnamed reservoir for a new dam.
  let tileId = placement?.tileId ?? regionalTileId ?? damTileId;
  if (hydro && tileId === undefined) {
    if (territorial) return false;
    tileId = regionalProjectSites(regionalMapViews(state), requested).find(
      (site) =>
        site.hydroSiteId === hydroSiteId ||
        (!isSoloRegionalGame(state) && !site.hydroSiteId),
    )?.id;
    if (tileId === undefined) return false;
  }
  // Direct catalogue and simulation orders also pay for the route. A reviewed
  // order must carry the exact route the player approved.
  if (
    hydro &&
    isSoloRegionalGame(state) &&
    tileId !== undefined &&
    !connection
  ) {
    const view = regionalMapViews(state).find((v) => v.tile.id === tileId);
    if (!view?.owned) {
      if (payload.reviewKey !== undefined) return false;
      connection = regionalConnectionQuote(state, tileId);
      if (!connection) return false;
    }
  }
  const built = hydroSiteId ? { ...requested, hydroSiteId } : requested;
  const now = getTimeFromTimeline(state.date.minute, state.timeline);
  const { amountDue } = purchaseTerms(
    built.buildCost,
    !!payload.financed,
    state.interestRate,
  );
  // The dialog's quote can be stale by the time an action lands (or an import can be
  // malformed). Never let a purchase drive cash below zero merely because the UI once enabled it.
  if (!now || now.cash < amountDue + (claim?.price ?? connection?.price ?? 0)) {
    return false;
  }
  const viableLocationsRemaining = getViableLocationsRemaining(
    state.location,
    state.facilities,
    built.name,
  );
  // Recheck current state instead of trusting the shopping-card snapshot in the action. It keeps
  // a stale dialog action from claiming one more site after the last one was used.
  if (
    !hydro &&
    viableLocationsRemaining !== undefined &&
    viableLocationsRemaining <= 0
  ) {
    return false;
  }
  if (connection) {
    const tile =
      regionalSite ??
      (tileId &&
        regionalProjectSite(regionalMapViews(state), requested, tileId, true));
    if (!tile) return false;
    const review = projectReview(
      state,
      {
        facility: built,
        tile,
        connection,
      },
      payload.financed,
    );
    if (
      payload.connectionQuoteKey !== undefined &&
      payload.reviewKey !== review.buildKey
    )
      return false;
    if (
      !purchaseRegionalConnection(state, {
        tileId: connection.tileId,
        quoteKey: connection.quoteKey,
      })
    )
      return false;
  } else if (
    payload.reviewKey !== undefined &&
    payload.reviewKey !==
      facilityConstructionReview(
        state,
        requested,
        payload.financed,
        placement?.tileId ?? regionalTileId,
      ).key
  ) {
    return false;
  }
  const existingIds = new Set(state.facilities.map(({ id }) => id));
  const instant = state.multiplayer?.buildingStartingGrid === true;
  if (claim && territorial) {
    now.cash -= claim.price;
    territorial.claims.push(
      ...claim.purchases.map((step) => multiplayerClaimReceipt(state, step)),
    );
  }
  logGameEvent(
    state,
    "BUILD",
    instant ? `${built.name} is online` : buildStartedMessage(built),
    {
      importance: "NOTABLE",
      actionTarget: { card: "FACILITIES", view: "FLEET" },
    },
  );
  state = buildFacilityHelper(
    state,
    {
      ...built,
      yearsToBuild: instant
        ? built.yearsToBuild
        : facilityBuildYears(state, built, tileId),
    },
    {
      financed: payload.financed,
      instant,
    },
  );
  const added = state.facilities.find(({ id }) => !existingIds.has(id));
  if (!added) return false;
  if (tileId !== undefined) added.tileId = tileId;
  // Book this loan at the quoted rate, then price the next one against the new debt and cash.
  if (payload.financed || claim || connection)
    refreshInterestRate(state, now.cash);
  if (isMaterialCapacityDecision(state, added.peakW)) {
    recordMeaningfulDecision(state, {
      lever: `asset-build:${added.id}`,
      label: `Build ${added.name} (${formatWatts(added.peakW)})`,
      kind: "asset",
      before: "absent",
      after: `${added.name}:${added.peakWh ?? added.peakW}:${payload.financed ? "financed" : "cash"}`,
    });
  }
  // Assigned rather than spread into a new object: this is an immer draft, so a fresh object
  // assigned to the parameter is discarded and the forecast would never reach state
  state.timeline = reforecastSupply(state);
  return true;
}

/** Forecasts preserve the settled cash and recompute project equity. */
export function applyExpandFacility(
  state: GameType,
  payload: unknown,
): boolean {
  if (!validExpandFacilityAction(payload)) return false;
  const quote = facilityExpansionQuote(
    state,
    payload.facilityId,
    payload.targetSize,
    payload.financed,
  );
  const now = getTimeFromTimeline(state.date.minute, state.timeline);
  if (
    quote.status !== "ready" ||
    quote.quoteKey !== payload.quoteKey ||
    !now ||
    now.cash < quote.amountDue
  )
    return false;
  const facility = state.facilities.find(
    ({ id }) => id === payload.facilityId,
  )!;
  now.cash -= quote.amountDue;
  facility.expansionSequence = quote.projectSequence;
  // Keep only the validated project terms, not UI quote metadata or a replacement plant.
  facility.expansionInProgress = {
    projectSequence: quote.projectSequence,
    targetSize: quote.targetSize,
    targetPeakW: quote.targetPeakW,
    ...(quote.targetPeakWh !== undefined
      ? { targetPeakWh: quote.targetPeakWh }
      : {}),
    cost: quote.cost,
    landCost: quote.landCost,
    ...(quote.loan && { loan: quote.loan }),
    annualOperatingCostDelta: quote.annualOperatingCostDelta,
    costPerStartDelta: quote.costPerStartDelta,
    startsMinute: quote.startsMinute,
    yearsToBuild: quote.yearsToBuild,
    yearsToBuildLeft: quote.yearsToBuildLeft,
    constructionKgco2eTotal: quote.constructionKgco2eTotal,
    constructionKgco2eEmitted: 0,
    quoteKey: quote.quoteKey,
  };
  if (quote.loan) refreshInterestRate(state, now.cash);
  logGameEvent(
    state,
    "BUILD",
    `Expanding ${facility.name} to ${isStorage(facility) ? formatWattHours(quote.targetSize) : formatWatts(quote.targetSize)} for ${formatMoneyConcise(quote.cost, currencyForLocation(state.location, state.startingYear))}. Existing capacity remains available.`,
    {
      importance: "NOTABLE",
      actionTarget: { card: "FACILITIES", view: "FLEET" },
    },
  );
  state.timeline = reforecastSupply(state, { simulated: true });
  return true;
}

export function applyCancelFacilityExpansion(
  state: GameType,
  payload: unknown,
): boolean {
  if (!validCancelFacilityExpansionAction(payload)) return false;
  const facility = state.facilities.find(({ id }) => id === payload.facilityId);
  const expansion = facility?.expansionInProgress;
  const now = getTimeFromTimeline(state.date.minute, state.timeline);
  if (
    !facility ||
    !expansion ||
    expansion.quoteKey !== payload.quoteKey ||
    !now
  )
    return false;
  const refund = facilityExpansionRefund(expansion);
  now.cash += refund;
  // Cancellation unwinds the investment. Already emitted construction carbon remains.
  const emitted = expansion.constructionKgco2eEmitted ?? 0;
  recordAcquiredExpansion(
    acquisitionMarketFor(state),
    facility,
    0,
    0,
    emitted,
    emitted,
  );
  facility.constructionKgco2eTotal =
    (facility.constructionKgco2eTotal ?? 0) + emitted;
  facility.constructionKgco2eEmitted =
    (facility.constructionKgco2eEmitted ?? 0) + emitted;
  delete facility.expansionInProgress;
  if (expansion.loan) refreshInterestRate(state, now.cash);
  logGameEvent(
    state,
    "BUILD",
    `Canceled capacity expansion of ${facility.name}; refunded ${formatMoneyConcise(refund, currencyForLocation(state.location, state.startingYear))}.`,
  );
  state.timeline = reforecastSupply(state, { simulated: true });
  return true;
}

export function applySellFacility(state: GameType, id: number): boolean {
  const sold = state.facilities.find((g: FacilityOperatingType) => g.id === id);
  if (
    !sold ||
    sold.saleRestricted ||
    coalRepowerInProgress(sold) ||
    sold.upgradeInProgress?.upgrade === "renewal"
  )
    return false;
  logGameEvent(
    state,
    sold.yearsToBuildLeft > 0 ? "BUILD" : "SELL",
    sold.yearsToBuildLeft > 0
      ? `Canceled construction of ${sold.name}`
      : `Sold ${sold.name}, ${sold.peakWh ? formatWattHours(sold.peakWh) : formatWatts(sold.peakW)} for ${formatMoneyConcise(facilityCashBack(sold, state.date.minute), currencyForLocation(state.location, state.startingYear))}`,
  );
  const ownedState = `${sold.name}:${sold.peakWh ?? sold.peakW}:${sold.loanAmountTotal > 0 || sold.repowerLoan ? "financed" : "cash"}`;
  if (
    !state.multiplayer?.territorial &&
    !state.multiplayer?.buildingStartingGrid &&
    isConventionalHydro(sold) &&
    sold.hydroSiteId &&
    state.commissionedHydroSiteIds.includes(sold.hydroSiteId) &&
    !state.retiredRegionalDams?.some(
      ({ siteId }) => siteId === sold.hydroSiteId,
    )
  ) {
    const damTile =
      sold.tileId ??
      regionalMapViews(state).find(
        ({ operatingFacility }) => operatingFacility?.id === sold.id,
      )?.tile.id;
    if (damTile && regionalTileCoordinates(damTile))
      (state.retiredRegionalDams ??= []).push({
        siteId: sold.hydroSiteId,
        tileId: damTile,
      });
  }
  // An instant build sold during setup leaves no commissioned reservoir.
  if (state.multiplayer?.buildingStartingGrid && isConventionalHydro(sold))
    state.commissionedHydroSiteIds = state.commissionedHydroSiteIds.filter(
      (site) => site !== sold.hydroSiteId,
    );
  endWeatherHazardsForFacility(state, id);
  // in one loop, refund cash from selling + remove from list
  state.facilities = state.facilities.filter((g: FacilityOperatingType) => {
    if (g.id === id) {
      const now = getTimeFromTimeline(state.date.minute, state.timeline);
      if (now) {
        now.cash += facilityCashBack(g, state.date.minute);
      }
      return false;
    }
    return true;
  });
  if (sold.yearsToBuildLeft > 0) {
    // Cancelling construction undoes the investment rather than earning another decision.
    state.meaningfulDecisions = state.meaningfulDecisions.filter(
      (decision) => decision.lever !== `asset-build:${id}`,
    );
  } else if (isMaterialCapacityDecision(state, sold.peakW)) {
    recordMeaningfulDecision(state, {
      lever: `asset-sale:${id}`,
      label: `Sell ${sold.name} (${formatWatts(sold.peakW)})`,
      kind: "sale",
      before: ownedState,
      after: "absent",
    });
  }
  state.timeline = reforecastSupply(state);
  return true;
}

export function applyTogglePauseFacility(state: GameType, id: number): boolean {
  const facility = state.facilities.find((item) => item.id === id);
  if (!facility || facilityPermanentlyShutdown(facility, state.date.minute))
    return false;
  const before = facility.paused ? "paused" : "operating";
  facility.paused = !facility.paused;
  recordMeaningfulDecision(state, {
    lever: `operation:${id}`,
    label: `${facility.paused ? "Pause" : "Run"} ${facility.name}`,
    kind: "operation",
    before,
    after: facility.paused ? "paused" : "operating",
  });
  state.timeline = reforecastSupply(state);
  return true;
}

export function applyReprioritizeFacility(
  state: GameType,
  payload: ReprioritizeAction,
): boolean {
  const destination = payload.spotInList + payload.delta;
  if (
    !Number.isInteger(payload.spotInList) ||
    !Number.isInteger(payload.delta) ||
    payload.delta === 0 ||
    payload.spotInList < 0 ||
    payload.spotInList >= state.facilities.length ||
    destination < 0 ||
    destination >= state.facilities.length
  )
    return false;
  const movedId = state.facilities[payload.spotInList].id;
  arrayMove(
    state.facilities,
    payload.spotInList,
    payload.spotInList + payload.delta,
  );
  recordMeaningfulDecision(state, {
    lever: `dispatch:${movedId}`,
    label: `Set ${state.facilities[destination].name} dispatch priority`,
    kind: "dispatch",
    before: String(payload.spotInList),
    after: String(destination),
  });
  state.timeline = reforecastSupply(state);
  return true;
}

/**
 * Edits the state in place to handle all of the one-off consequences of building
 * (not including reforecasting, which should be done once after multiple builds)
 */
export function buildFacilityHelper(
  state: GameType,
  g: FacilityShoppingType,
  {
    financed,
    newGame = false,
    instant = false,
    initialAgeYears = 0,
    initialReservoirFraction = 0.5,
    hydroSiteId,
  }: {
    financed: boolean;
    newGame?: boolean;
    instant?: boolean;
    initialAgeYears?: number;
    initialReservoirFraction?: number;
    hydroSiteId?: string;
  },
): GameType {
  const now = getTimeFromTimeline(state.date.minute, state.timeline);

  if (now) {
    let financing = {
      loanAmountTotal: 0,
      loanAmountLeft: 0,
      loanMonthlyPayment: 0,
      interestRate: 0, // Nothing borrowed, nothing owed
    };
    if (newGame) {
      // Don't charge anything for initial builds
    } else {
      const terms = purchaseTerms(
        g.buildCost,
        financed,
        state.interestRate,
        facilityLoanMonths(g.lifespanYears),
      );
      now.cash -= terms.amountDue;
      if (financed) {
        financing = {
          loanAmountTotal: terms.loanAmount,
          loanAmountLeft: terms.loanAmount,
          loanMonthlyPayment: terms.monthlyPayment,
          interestRate: state.interestRate,
        };
      }
    }
    // Site availability belongs to the current fleet quote, not the facility bought from it. A
    // saved operating asset must not retain a permanently stale "remaining" count.
    // Nor does the resilience option's share of the price: it is only for the build dialog.
    const {
      viableLocationsRemaining: _viableLocationsRemaining,
      resilienceExtraBuildCost: _resilienceExtraBuildCost,
      startingAssetId: _startingAssetId,
      assetId: _assetId,
      ...facilitySnapshot
    } = g as FacilityShoppingType & {
      startingAssetId?: string;
      assetId?: string;
    };
    const commissioningMinute =
      state.date.minute - initialAgeYears * DAYS_PER_YEAR * 24 * 60;
    const vintageYear = getMonthYearFromMinute(
      commissioningMinute,
      state.startingYear,
    ).year;
    const facility = {
      ...facilitySnapshot,
      hydroSiteId: hydroSiteId ?? g.hydroSiteId,
      ...(newGame && (g.gasCycle === "simple" || g.gasCycle === "steam")
        ? { btuPerWh: gasHeatRate(vintageYear, g.gasCycle) }
        : {}),
      // A scenario's catalog is priced in its starting year, but an inherited wind farm belongs
      // to its commissioning vintage and should use that cohort's observed degradation rate.
      ...(newGame && g.fuel === "Wind"
        ? {
            annualOutputDegradation: windAnnualOutputDegradation(vintageYear),
          }
        : {}),
      ...financing,
      // The quote's O&M is in this month's dollars; escalation is measured from here. The
      // starting fleet is quoted on the opening day, where the index is 1.
      ...(!newGame && hasEconomy()
        ? {
            costIndexAtBuild: getInflationIndex(
              state.date,
              state.startingYear,
              state.seed,
            ),
          }
        : {}),
      lifetimeWh: 0,
      lifetimePotentialWh: 0,
      lifetimeRevenue: 0,
      lifetimeExpenses: 0,
      lifetimeStarts: newGame ? startingFacilityStarts(g, initialAgeYears) : 0,
      id: nextFacilityId(state),
      ...openingOutput(g, newGame || instant),
      yearsToBuildLeft: newGame || instant ? 0 : g.yearsToBuild,
      // Resolved from the quote rather than recomputed later, so a standing plant keeps the
      // embodied emissions of the year it was actually built. The starting fleet was built
      // before the run opened and carries none: nothing of it is emitted on the player's watch.
      constructionKgco2eTotal:
        newGame || instant
          ? 0
          : (g.constructionKgco2ePerW || 0) * g.peakW +
            (g.constructionKgco2ePerWh || 0) * (g.peakWh || 0),
      minuteCreated: state.date.minute,
      minuteOperational:
        newGame || instant || g.yearsToBuild === 0
          ? commissioningMinute
          : undefined,
    } as FacilityOperatingType;
    if (
      isConventionalHydro(facility) &&
      facility.hydroSiteId &&
      facility.yearsToBuildLeft === 0 &&
      !state.commissionedHydroSiteIds.includes(facility.hydroSiteId)
    )
      state.commissionedHydroSiteIds.push(facility.hydroSiteId);
    if (g.fuel === "Hydro" && g.reservoirCapacityWh) {
      // A completed dam starts at a neutral mid-pool unless a scenario states the level it
      // opens on. New construction carries this initial value until commissioning rather than
      // conjuring five years of unobserved inflow.
      facility.reservoirWh =
        reservoirCapacityAt(facility, state.date.minute) *
        initialReservoirFraction;
      facility.hydroLastInflowWh = 0;
      facility.hydroLastSpillWh = 0;
      facility.hydroLastMandatedReleaseWh = 0;
      facility.hydroLastBypassWh = 0;
    }
    facility.currentW *= facilityOutputFactor(facility, state.date.minute);
    if (g.peakWh) {
      facility.currentWh = 0;
      state.facilities.push(facility); // add storage to bottom so that it's on by default
    } else if (newGame) {
      // The authored fleet is put back into scenario order after it is built; see initGame
      state.facilities.unshift(facility);
    } else {
      // New generators go to the top so that they produce by default, and peakers above only
      // the other peakers so they are not run as baseload
      state.facilities.splice(
        defaultDispatchIndex(state.facilities, facility),
        0,
        facility,
      );
    }
  }

  return state;
}
