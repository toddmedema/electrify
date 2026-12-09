import { currentTick } from "./GameSelectors";
import { LOW_CASH_THRESHOLD } from "./LowCashRate";
import { utilityAcquisitions } from "./Expansion";
import { needsObjectiveEnergyMeters } from "./ScenarioRules";
import { GAME_TO_REAL_YEARS } from "../Constants";
import { getScenario } from "../data/Scenarios";
import {
  MINUTES_PER_MONTH,
  getTimeFromTimeline,
  summarizeTimeline,
  summarizeTimelineByMonth,
} from "./DateTime";
import { forecastShortfalls } from "./ForecastShortfalls";
import { sampleForecastTimeline } from "./ForecastSampling";
import {
  generateForecastTimeline,
  forecastMonthClosingTimelineAtCustomerRate,
} from "../reducers/Game";
import { GameType, MonthlyHistoryType, TickPresentFutureType } from "../Types";
import type { ObjectiveMonthFacts } from "../data/ScenarioObjectives";
import {
  objectiveOwnedVintageFuels,
  scenarioObjectiveDefinitions,
} from "./ObjectiveRules";
import { getTotalDebt } from "./Financials";
import { legacyMonthOffset } from "./LegacyCampaign";

export type ProjectionScope = "planning" | "top-bar";

const MAX_FORECAST_YEARS = 20;
const TOP_BAR_FORECAST_MONTHS = 5 * 12;
const HOURS_PER_RECORDED_MONTH = 24 * GAME_TO_REAL_YEARS;

/** Warn through the scenario end, capped at 20 years; unbounded games get one year. */
export function cashRunwayHorizon(game: GameType): number {
  const duration = getScenario(
    game.scenarioId,
    game.customScenario,
  )?.durationMonths;
  return duration !== undefined && Number.isFinite(duration) && duration > 0
    ? Math.min(
        MAX_FORECAST_YEARS * 12,
        Math.max(
          0,
          duration + legacyMonthOffset(game) - game.date.monthsElapsed,
        ),
      )
    : 12;
}

/** End of the top bar's rolling forecast, limited to the active scenario term. */
export function topBarForecastEndMinute(game: GameType): number {
  const limit = game.date.minute + TOP_BAR_FORECAST_MONTHS * MINUTES_PER_MONTH;
  const scenario = getScenario(game.scenarioId, game.customScenario);
  if (scenario?.tutorialSteps?.[game.tutorialStep]?.capstone) return limit;
  const duration = scenario?.durationMonths || MAX_FORECAST_YEARS * 12;
  return Math.min(
    limit,
    (duration + legacyMonthOffset(game)) * MINUTES_PER_MONTH,
  );
}

/** The full span the forecast charts can be scrolled through, in game minutes. */
export function forecastViewportBounds(game: GameType): [number, number] {
  return [0, game.date.minute + MAX_FORECAST_YEARS * 12 * MINUTES_PER_MONTH];
}

export interface ProjectionView {
  /** Private forecast fleet/loan facts for objectives that monthly chart rows cannot measure. */
  objectiveAssets?: Pick<
    ObjectiveMonthFacts,
    | "month"
    | "debtPrincipal"
    | "ownedFuels"
    | "ownedVintageFuels"
    | "ownedUtilities"
    | "ownedAssetIds"
  >[];
  timeline: TickPresentFutureType[];
  sampled: TickPresentFutureType[];
  supplyDemandTimeline: TickPresentFutureType[];
  domain: { x: [number, number]; y: [number, number] };
  blackouts: BlackoutEdges[];
  // The simulated hours alone; supplyDemandTimeline leads with recorded monthly averages.
  forecast: TickPresentFutureType[];
  // Forecast shortfall inside the displayed range, filled in per render for the viewport.
  // startYear is the year of the first simulated shortfall hour, which is never in the past.
  shortfall?: { wh: number; peakW: number; startYear: number };
  hasStorage: boolean;
  hasHydro: boolean;
  financePast: MonthlyHistoryType[];
  financeProjected: MonthlyHistoryType[];
  /** Settled current-month balance for Finance guidance in the planning projection. */
  settledClosingCash?: number;
  cashProjected: MonthlyHistoryType[];
  projectionStepMinutes: number;
  // What the simulation started from; callers that anchor on live balances diff against these
  startingCash: number;
  startingCustomers: number;
  // Original within-month balances: ordinary operating drift is already in the forecast.
  cashBaseline: TickPresentFutureType[];
}

interface BlackoutEdges {
  minute: number;
  value: number;
}

export function monthMinute(
  month: MonthlyHistoryType,
  startingYear: number,
): number {
  return (
    ((month.year - startingYear) * 12 + month.month - 1) * MINUTES_PER_MONTH
  );
}

export function policySignature(game: GameType): string {
  const policies = game.policies;
  if (!policies) return "";
  return JSON.stringify([
    policies.month,
    ...Object.keys(policies.programs)
      .sort()
      .map((id) => {
        const program = policies.programs[id as keyof typeof policies.programs];
        return [
          id,
          program.tier,
          program.adoption,
          program.spending,
          program.pending?.tier,
          program.startHour,
          program.pending?.startHour,
          program.pending?.month,
        ];
      }),
  ]);
}

// Construction progress is deliberately reduced to built or not. The remaining years tick down
// every game tick, and keying on them re-simulated the whole projection each frame from a start
// minute that had moved on by one tick, so the hourly-sampled forecast (wind most of all) jittered
// under the player. The month rollover already refreshes progress; completion refreshes it too.
export function facilitySignature(game: GameType): string {
  const facilities = game.facilities
    .map((facility) =>
      [
        facility.id,
        facility.paused,
        facility.yearsToBuildLeft > 0,
        facility.peakW,
        facility.gasCycle,
        facility.expansionInProgress?.quoteKey,
        facility.expansionInProgress?.targetSize,
        facility.upgradeInProgress?.upgrade,
        facility.upgradeInProgress?.completesMinute,
      ].join(":"),
    )
    .join("|");
  const transmission = (game.transmission?.lines || [])
    .map((line) =>
      [
        line.id,
        line.corridorId,
        line.paused,
        line.yearsToBuildLeft > 0,
        line.capacityW,
      ].join(":"),
    )
    .join("|");
  return `${facilities}/${game.transmission?.buyingRule || "SHORTAGES"}/${game.transmission?.sellingRule || "SURPLUS"}/${transmission}/${JSON.stringify(game.transmission?.acceptedAgreements ?? [])}/${game.transmission?.agreementDispatchOrder?.join(",") ?? ""}`;
}

/**
 * Everything that can move the projection, and nothing that cannot.
 *
 * The run identity (scenario, year, seed) keeps two different games from ever sharing an entry:
 * a fresh game and a long one can agree on every monthly fact and still price weather and fuel
 * differently. Within a run, the rest of the key changes only on a month rollover or a
 * player-visible decision, which is what a rebuild is worth.
 */
export function projectionSignature(game: GameType): string {
  const territory = game.territoryNetwork;
  return [
    game.scenarioId,
    game.difficulty,
    JSON.stringify(game.location),
    game.customerMarketSize,
    game.startingDemandScale,
    game.campaign
      ? JSON.stringify([
          game.campaign.generationIndex,
          game.campaign.termStartMonth,
          game.campaign.openingCustomers,
          game.campaign.referenceRate,
          game.campaign.inheritedDemandMultiplier,
          game.campaign.peakMW,
          game.campaign.northCapacityMW,
          game.campaign.debtAllowance,
          game.campaign.emissionsBudgetTonnes,
        ])
      : "",
    JSON.stringify(
      game.utilityExpansion && {
        acquisitions: game.utilityExpansion.acquisitions,
        networkAssets: game.utilityExpansion.networkAssets.map(
          ({ targetId, activatedMinute, initialValue }) => ({
            targetId,
            activatedMinute,
            initialValue,
          }),
        ),
      },
    ),
    // Property transactions and newly energized tiles affect the forecast.
    territory
      ? JSON.stringify([
          territory.tilePurchases,
          territory.tilePurchases?.filter(
            ({ connectionMinute }) =>
              connectionMinute !== undefined &&
              connectionMinute <= game.date.minute,
          ).length,
        ])
      : "",
    // Regional connections spend cash the same way, so they refresh the forecast too.
    game.regionalConnections ? JSON.stringify(game.regionalConnections) : "",
    game.creditPremium,
    JSON.stringify(game.loadAdditions),
    game.storyEffectsDisabled,
    JSON.stringify(game.worldEvents),
    game.startingYear,
    game.startingMonth,
    game.tutorialStep,
    game.seed,
    game.customScenario ? JSON.stringify(game.customScenario) : "",
    game.date.monthsElapsed,
    game.monthlyHistory.length,
    game.dollarsPerkWh,
    !!game.rateFollowsInflation,
    game.feePerKgCO2e,
    facilitySignature(game),
    policySignature(game),
  ].join("|");
}

function needsSettledCash(game: GameType, scope: ProjectionScope): boolean {
  return (
    scope === "planning" &&
    !game.campaign &&
    (currentTick(game)?.cash ?? Infinity) < LOW_CASH_THRESHOLD
  );
}

/** Entering the advisory range, or a financial action changing its ending frame,
 * refreshes the planning worker without invalidating the separate top-bar forecast. */
export function projectionCacheKey(
  game: GameType,
  scope: ProjectionScope,
  signature = projectionSignature(game),
): string {
  return needsSettledCash(game, scope)
    ? `${signature}|closing-cash:${game.timeline[game.timeline.length - 1].cash}`
    : signature;
}

function buildProjection(
  game: GameType,
  now: TickPresentFutureType,
  scope: ProjectionScope,
): ProjectionView {
  const projectionStepMinutes = 60;
  const [rangeMin, planningEnd] = forecastViewportBounds(game);
  const topBar = scope === "top-bar";
  const rangeMax = topBar
    ? Math.max(game.date.minute, topBarForecastEndMinute(game))
    : planningEnd;
  const ticks = Math.ceil(
    (rangeMax - game.date.minute) / projectionStepMinutes,
  );
  const monthsAhead = topBar
    ? TOP_BAR_FORECAST_MONTHS
    : MAX_FORECAST_YEARS * 12;
  const cashMonths = topBar ? monthsAhead : cashRunwayHorizon(game);
  const objectives = scenarioObjectiveDefinitions(
    getScenario(game.scenarioId, game.customScenario),
    game,
  );
  const needsAssets = objectives.some(({ metric }) =>
    [
      "monthEndDebt",
      "fuelRetirement",
      "utilityOwnership",
      "assetRetirement",
    ].includes(metric),
  );
  const objectiveAssets: NonNullable<ProjectionView["objectiveAssets"]> = [];
  const observeAssets = (state: GameType, tick: TickPresentFutureType) => {
    const month = Math.floor(tick.minute / MINUTES_PER_MONTH);
    if (
      Math.floor((tick.minute + projectionStepMinutes) / MINUTES_PER_MONTH) ===
      month
    )
      return;
    const ownedFuels: ObjectiveMonthFacts["ownedFuels"] = {};
    for (const facility of state.facilities) {
      if (facility.fuel)
        ownedFuels[facility.fuel] = (ownedFuels[facility.fuel] ?? 0) + 1;
    }
    const ownedVintageFuels = objectiveOwnedVintageFuels(state, objectives);
    objectiveAssets.push({
      month,
      ownedFuels,
      ...(ownedVintageFuels.length ? { ownedVintageFuels } : {}),
      debtPrincipal: getTotalDebt([
        ...state.facilities,
        ...(state.transmission?.lines ?? []),
        ...(state.utilityExpansion?.loans ?? []),
      ]),
      ...(state.utilityExpansion
        ? {
            ownedUtilities: utilityAcquisitions(state).map((a) => a.targetId),
            ownedAssetIds: state.facilities.flatMap((f) =>
              f.startingAssetId ? [f.startingAssetId] : [],
            ),
          }
        : {}),
    });
  };
  const timeline = ticks
    ? generateForecastTimeline(
        game,
        now.cash,
        now.customers,
        ticks,
        projectionStepMinutes,
        needsAssets ? observeAssets : undefined,
      )
    : [];
  const historicalSupplyDemand = [...game.monthlyHistory]
    .reverse()
    .map((month) => {
      const tick = { ...now } as TickPresentFutureType;
      tick.minute = monthMinute(month, game.startingYear);
      tick.supplyW = month.supplyWh / HOURS_PER_RECORDED_MONTH;
      tick.demandW = month.demandWh / HOURS_PER_RECORDED_MONTH;
      return tick;
    });
  const historicalCharts = [...game.monthlyHistory]
    .reverse()
    .flatMap((month) =>
      month.chartAverage
        ? [
            {
              ...month.chartAverage,
              minute: monthMinute(month, game.startingYear),
            } as TickPresentFutureType,
          ]
        : [],
    );
  let domainMin = Number.POSITIVE_INFINITY;
  let domainMax = 0;
  for (const tick of [...historicalSupplyDemand, ...timeline]) {
    domainMin = Math.min(domainMin, tick.supplyW, tick.demandW);
    domainMax = Math.max(domainMax, tick.supplyW, tick.demandW);
  }
  const { blackouts } = forecastShortfalls(
    timeline,
    projectionStepMinutes,
    domainMax,
  );
  blackouts.unshift({ minute: rangeMin, value: 0 });
  const sampled = sampleForecastTimeline(timeline, 240 * MAX_FORECAST_YEARS);

  const cashGuidance = needsSettledCash(game, scope);
  const closingTimeline =
    ticks && (game.utilityExpansion || cashGuidance)
      ? forecastMonthClosingTimelineAtCustomerRate(game, game.dollarsPerkWh)
      : undefined;
  const financeProjected = ticks
    ? [
        summarizeTimeline(
          game.utilityExpansion
            ? (closingTimeline ?? game.timeline)
            : game.timeline,
          game.startingYear,
          undefined,
          needsObjectiveEnergyMeters(game),
        ),
        ...summarizeTimelineByMonth(
          timeline,
          game.startingYear,
          needsObjectiveEnergyMeters(game),
        ).slice(1),
      ]
    : [];
  return {
    ...(needsAssets ? { objectiveAssets } : {}),
    timeline: [...historicalCharts, ...timeline],
    sampled: [...historicalCharts, ...sampled],
    supplyDemandTimeline: [...historicalSupplyDemand, ...timeline],
    domain: {
      x: [rangeMin, rangeMax],
      y: [domainMin === Infinity ? 0 : domainMin, domainMax],
    },
    blackouts,
    forecast: timeline,
    hasStorage: [...historicalCharts, ...timeline].some(
      (tick) => tick.storedWh > 0,
    ),
    hasHydro:
      game.facilities.some((facility) => facility.fuel === "Hydro") ||
      historicalCharts.some((tick) => tick.hydroReservoirCapacityWh > 0),
    financePast: game.monthlyHistory,
    financeProjected: financeProjected.slice(0, monthsAhead + 1),
    settledClosingCash:
      cashGuidance && closingTimeline
        ? getTimeFromTimeline(
            (game.date.monthsElapsed + 1) * MINUTES_PER_MONTH,
            closingTimeline,
          )?.cash
        : undefined,
    cashProjected: financeProjected.slice(0, cashMonths),
    projectionStepMinutes,
    startingCash: now.cash,
    startingCustomers: now.customers,
    cashBaseline: game.timeline,
  };
}

// Keep one result per scope so the top bar and an open Insights view can update independently.
const cachedProjections: Partial<
  Record<
    ProjectionScope,
    { key: string; history: MonthlyHistoryType[]; projection: ProjectionView }
  >
> = {};

/** Adopt an isolated worker's result using the original main-thread history identity. */
export function cacheProjection(
  game: GameType,
  projection: ProjectionView,
  scope: ProjectionScope = "planning",
): void {
  cachedProjections[scope] = {
    key: projectionCacheKey(game, scope),
    history: game.monthlyHistory,
    projection,
  };
}

/**
 * The game's long-range projection, memoized on the inputs that can change it.
 *
 * Callers render on every tick, and only a month rollover or a player decision changes the key,
 * so most calls are a string comparison; the expensive simulation runs at most once per such
 * change, and the next caller reuses the result.
 */
export function selectProjection(
  game: GameType,
  now: TickPresentFutureType,
  // Callers that already hold this game's signature pass it to skip rebuilding it
  key?: string,
  scope: ProjectionScope = "planning",
): ProjectionView {
  key ??= projectionCacheKey(game, scope);
  const cachedProjection = cachedProjections[scope];
  // History identity is stable during ordinary ticks, but changes on restart or save import,
  // even when both runs happen to have the same seed, decisions and month count.
  if (
    cachedProjection?.key === key &&
    cachedProjection.history === game.monthlyHistory
  ) {
    return cachedProjection.projection;
  }
  const projection = buildProjection(game, now, scope);
  cachedProjections[scope] = { key, history: game.monthlyHistory, projection };
  return projection;
}
