import { PEER_CORRIDOR_DERATE } from "../../data/Multiplayer";
import { getRawSolarIrradianceWM2, hasWeather } from "../../data/Weather";
import { createWeatherForecast } from "../../helpers/WeatherForecast";
import { transmissionRatingFactor } from "../../helpers/Transmission";
import { tradeSeasons } from "../../helpers/TradeSeasons";
import {
  GAME_TO_REAL_YEARS,
  MONTHS,
  TICK_MINUTES,
  TICKS_PER_DAY,
  TICKS_PER_YEAR,
} from "../../Constants";
import { currentTick } from "../../helpers/GameSelectors";
import {
  reservoirOutlook,
  ReservoirOutlookPoint,
} from "../../helpers/HydroOutlook";
import {
  forecastMonthClosingCashAtCustomerRate,
  generateForecastTimeline,
} from "../../engine/Forecast";
import { generateResourceForecast } from "../../engine/Demand";
import {
  previewBuildComparison,
  previewCoalRepowerImpact,
  previewFacilityBuild,
} from "../../engine/Previews";
import type {
  CoalRepowerType,
  FacilityShoppingType,
  GameType,
  TerritoryId,
  TerritoryTileId,
  TickPresentFutureType,
} from "../../Types";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { wrapIndex } from "../../helpers/Math";
import { monthMinute } from "../../helpers/Projection";
import type { OutputWeatherTick } from "../../helpers/ExpectedOutput";

export interface BuildForecast {
  timeline: OutputWeatherTick[];
  windSpeeds: number[];
  offshoreWindSpeeds: number[];
  airborneWindSpeeds: number[];
  solarIrradiances: number[];
}

// Also shares synchronous fallback work across StrictMode renders and catalog remounts.
const buildForecasts = new WeakMap<GameType, BuildForecast>();

/** Weather, load and route restrictions needed by the neighboring market outlook. */
export type IntertieForecastTick = Pick<
  TickPresentFutureType,
  | "minute"
  | "demandW"
  | "temperatureC"
  | "solarIrradianceWM2"
  | "transmissionCapacityLimitsWByCorridor"
>;

/** Within an hourly forecast, moving the live clock only changes the outlook at this boundary. */
export function forecastCutoffIndex(
  timeline: readonly IntertieForecastTick[],
  minute: number,
): number {
  let first = 0;
  let last = timeline.length;
  while (first < last) {
    const middle = Math.floor((first + last) / 2);
    if (timeline[middle].minute < minute) first = middle + 1;
    else last = middle;
  }
  return first;
}

interface BuildImpactPeriod {
  startMinute: number;
  monthlyMarginW: Array<number | null>;
  unservedWh: number | null;
  averageDayW: Array<number | null>;
  averageDayByMonthW: Array<Array<number | null>>;
}
export interface BuildImpactForecast {
  months: number[];
  estimatedHistory: boolean;
  before: BuildImpactPeriod;
  after: BuildImpactPeriod;
}

const supplyMargin = (tick: TickPresentFutureType) =>
  tick.reserveW ?? tick.supplyW - tick.demandW;

/** Reconstruct the absent detail using the fleet and load known when opening the review. */
function estimateBuildHistory(
  game: GameType,
  now: TickPresentFutureType,
  start: number,
  end: number,
) {
  if (start >= end) return [];
  return generateForecastTimeline(
    {
      ...game,
      date: getDateFromMinute(start, game.startingYear),
      transmission: game.transmission && {
        ...game.transmission,
        // The live ledger is already settled beyond this private forecast's cutoff.
        agreementAccounts: undefined,
      },
      facilities: game.facilities.flatMap((facility) => {
        const opening = facility.minuteOperational ?? facility.minuteCreated;
        if (facility.yearsToBuildLeft > 0) return [];
        // Existing opening assets also serve the estimated pregame period.
        if (opening <= Math.max(0, start)) return [facility];
        if (opening >= end) return [];
        return [
          {
            ...facility,
            currentW: 0,
            yearsToBuildLeft:
              (opening - start) / (TICKS_PER_YEAR * TICK_MINUTES),
          },
        ];
      }),
    },
    now.cash,
    now.customers,
    (end - start) / TICK_MINUTES,
    TICK_MINUTES,
    undefined,
    undefined,
    { estimateHistory: true },
  );
}

function buildImpactPeriod(
  game: GameType,
  timeline: readonly TickPresentFutureType[],
  startMinute: number,
): BuildImpactPeriod {
  const end = startMinute + TICKS_PER_YEAR * TICK_MINUTES;
  const history = new Map(
    game.monthlyHistory.map((month) => [
      monthMinute(month, game.startingYear),
      month,
    ]),
  );
  const dailyTotals = new Array<number>(TICKS_PER_DAY).fill(0);
  const dailyCounts = new Array<number>(TICKS_PER_DAY).fill(0);
  const monthTotals = MONTHS.map(() =>
    new Array<number>(TICKS_PER_DAY).fill(0),
  );
  const monthCounts = MONTHS.map(() =>
    new Array<number>(TICKS_PER_DAY).fill(0),
  );
  const monthlyMarginW: Array<number | null> = [];
  let unservedWh: number | null = 0;
  let index = 0;
  for (
    let month = Math.floor(startMinute / MINUTES_PER_MONTH) * MINUTES_PER_MONTH;
    month < end;
    month += MINUTES_PER_MONTH
  ) {
    const start = Math.max(startMinute, month);
    const finish = Math.min(end, month + MINUTES_PER_MONTH);
    const calendarMonth =
      getDateFromMinute(month, game.startingYear).monthNumber - 1;
    let minimum = Infinity;
    let shortage = 0;
    while (index < timeline.length && timeline[index].minute < start) index++;
    const first = index;
    while (index < timeline.length && timeline[index].minute < finish) {
      const tick = timeline[index++];
      const slot = wrapIndex(tick.minute, 1440) / TICK_MINUTES;
      const margin = supplyMargin(tick);
      minimum = Math.min(minimum, margin);
      shortage += Math.max(0, tick.demandW - tick.supplyW);
      dailyTotals[slot] += margin;
      dailyCounts[slot]++;
      monthTotals[calendarMonth][slot] += margin;
      monthCounts[calendarMonth][slot]++;
    }
    const saved =
      start === month && finish === month + MINUTES_PER_MONTH
        ? history.get(month)
        : undefined;
    const covered = (index - first) * TICK_MINUTES === finish - start;
    monthlyMarginW.push(
      saved?.minimumSupplyMarginW ?? (covered ? minimum : null),
    );
    if (unservedWh !== null) {
      if (saved) unservedWh += Math.max(0, saved.demandWh - saved.supplyWh);
      else if (covered)
        unservedWh += shortage * (TICK_MINUTES / 60) * GAME_TO_REAL_YEARS;
      else unservedWh = null;
    }
  }
  return {
    startMinute,
    monthlyMarginW,
    unservedWh,
    averageDayW: dailyTotals.map((total, slot) =>
      dailyCounts[slot] ? total / dailyCounts[slot] : null,
    ),
    averageDayByMonthW: monthTotals.map((totals, month) =>
      totals.map((total, slot) =>
        monthCounts[month][slot] ? total / monthCounts[month][slot] : null,
      ),
    ),
  };
}

export interface CoalRepowerImpactRequest {
  facilityId: number;
  upgrade: CoalRepowerType;
}

export interface OutlookResults {
  seasonalTrade:
    | Record<
        number,
        {
          marginW: number;
          cost: number;
          mwh: number;
          lineLowW: Record<string, number>;
        }
      >
    | undefined;
  financeClosingCash: number | undefined;
  buildImpact: BuildImpactForecast | undefined;
  buildComparison: ReturnType<typeof previewBuildComparison> | undefined;
  coalRepowerImpact: ReturnType<typeof previewCoalRepowerImpact>;
  build: BuildForecast | undefined;
  hydro: ReservoirOutlookPoint[] | undefined;
  intertie: IntertieForecastTick[] | undefined;
}
export type OutlookKind = keyof OutlookResults;
export interface OutlookRequest {
  requestId: number;
  kind: OutlookKind;
  game: GameType;
  facility?: FacilityShoppingType;
  territoryId?: TerritoryId;
  tileId?: TerritoryTileId;
  repower?: CoalRepowerImpactRequest;
  comparison?: { financed: boolean };
}
export type OutlookReply = {
  requestId: number;
  result?: OutlookResults[OutlookKind];
  error?: boolean;
};

function addSeasonalLineRatings(
  game: GameType,
  windows: ReturnType<typeof tradeSeasons>,
  seasons: NonNullable<OutlookResults["seasonalTrade"]>,
) {
  // The minimum of the two endpoint minima is the line's seasonal low.
  // Sample every dispatch tick so short midday dips survive the hourly outlook.
  const peers = game.multiplayer?.peers?.filter((peer) => peer.connected) ?? [];
  const lows = new Map<string, Record<number, number>>();
  for (const location of [
    game.location,
    ...peers.map((p) => p.trading?.remoteLocation),
  ]) {
    if (!location || lows.has(location.id) || !hasWeather(location)) continue;
    const weather = createWeatherForecast(game.date, game.seed, location.id);
    const factors: Record<number, number> = {};
    for (const { start, end } of windows) {
      let low = 1;
      for (
        let minute = Math.max(game.date.minute, start * MINUTES_PER_MONTH);
        minute < (end + 1) * MINUTES_PER_MONTH;
        minute += TICK_MINUTES
      ) {
        const date = getDateFromMinute(minute, game.startingYear);
        const conditions = weather(date);
        low = Math.min(
          low,
          transmissionRatingFactor(PEER_CORRIDOR_DERATE, {
            temperatureC: conditions.TEMP_C,
            solarIrradianceWM2: getRawSolarIrradianceWM2(
              date,
              location,
              conditions.CLOUD_PCT,
            ),
          }),
        );
      }
      factors[end] = low;
    }
    lows.set(location.id, factors);
  }
  const local = lows.get(game.location.id);
  for (const peer of peers) {
    const remote = lows.get(peer.locationId);
    if (!local || !remote) continue;
    for (const { end } of windows) {
      if (seasons[end])
        seasons[end].lineLowW[peer.id] =
          peer.corridor.capacityW * Math.min(local[end], remote[end]);
    }
  }
}

export function computeOutlook<K extends OutlookKind>(
  kind: K,
  game: GameType,
  facility?: FacilityShoppingType,
  territoryId?: TerritoryId,
  tileId?: TerritoryTileId,
  repower?: CoalRepowerImpactRequest,
  comparison?: OutlookRequest["comparison"],
): OutlookResults[K] {
  const now = currentTick(game);
  if (!now) return undefined;
  if (kind === "seasonalTrade") {
    // No simulated neighbor can promise future supply. Measure the tightest
    // hourly local margin for each season before any discretionary trading.
    const windows = tradeSeasons(game);
    const end =
      ((windows.at(-1)?.end ?? game.date.monthsElapsed) + 1) *
      MINUTES_PER_MONTH;
    const hourly = generateForecastTimeline(
      {
        ...game,
        transmission: game.transmission && {
          ...game.transmission,
          buyingRule: "NONE",
          sellingRule: "NONE",
          lines: [],
        },
      },
      now.cash,
      now.customers,
      Math.ceil((end - game.date.minute) / 60),
      60,
    );
    const seasons: NonNullable<OutlookResults["seasonalTrade"]> = {};
    for (const tick of hourly) {
      const month = Math.floor(tick.minute / MINUTES_PER_MONTH);
      const window = windows.find((w) => month >= w.start && month <= w.end);
      if (!window) continue;
      const margin =
        tick.supplyW < tick.demandW
          ? tick.supplyW - tick.demandW
          : supplyMargin(tick);
      const totals = (seasons[window.end] ??= {
        lineLowW: {},
        marginW: Infinity,
        cost: 0,
        mwh: 0,
      });
      totals.marginW = Math.min(totals.marginW, margin);
      // Each forecast hour represents one hour on every day of the month.
      // Count local generation once, excluding imports and storage discharge.
      totals.mwh +=
        (Object.values(tick.supplyByFuel).reduce<number>(
          (sum, w) => sum + (w ?? 0),
          0,
        ) *
          GAME_TO_REAL_YEARS) /
        1e6;
      totals.cost +=
        tick.expensesFuel + tick.expensesOM + tick.expensesCarbonFee;
    }
    addSeasonalLineRatings(game, windows, seasons);
    return seasons as OutlookResults[K];
  }
  if (kind === "financeClosingCash") {
    return forecastMonthClosingCashAtCustomerRate(
      game,
      game.dollarsPerkWh,
    ) as OutlookResults[K];
  }
  if (kind === "coalRepowerImpact") {
    return (repower &&
      previewCoalRepowerImpact(
        game,
        repower.facilityId,
        repower.upgrade,
      )) as OutlookResults[K];
  }
  if (kind === "buildComparison") {
    return (facility &&
      comparison &&
      previewBuildComparison(
        game,
        facility,
        comparison.financed,
        territoryId,
        tileId,
      )) as OutlookResults[K];
  }
  if (kind === "buildImpact") {
    if (!facility) return undefined;
    const { before, after, commissionedMinute } = previewFacilityBuild(
      game,
      facility,
      territoryId,
      tileId,
    );
    const start = commissionedMinute - TICKS_PER_YEAR * TICK_MINUTES;
    const recorded = game.timeline.filter(
      (tick) => tick.minute >= start && tick.minute < game.date.minute,
    );
    const estimatedHistory = estimateBuildHistory(
      game,
      now,
      start,
      recorded[0]?.minute ?? game.date.minute,
    );
    const beforePeriod = buildImpactPeriod(
      game,
      [...estimatedHistory, ...recorded, ...before],
      start,
    );
    const afterPeriod = buildImpactPeriod(game, after, commissionedMinute);
    return {
      months: afterPeriod.monthlyMarginW.map((_, index) =>
        Math.max(
          0,
          Math.floor(commissionedMinute / MINUTES_PER_MONTH) +
            index -
            commissionedMinute / MINUTES_PER_MONTH,
        ),
      ),
      estimatedHistory: estimatedHistory.length > 0,
      before: beforePeriod,
      after: afterPeriod,
    } as OutlookResults[K];
  }

  if (kind === "build") {
    let result = buildForecasts.get(game);
    if (!result) {
      const timeline = generateResourceForecast(game);
      result = {
        timeline,
        windSpeeds: timeline.map((tick) => tick.windKph),
        offshoreWindSpeeds: timeline.flatMap((tick) =>
          tick.windOffshoreKph === undefined ? [] : [tick.windOffshoreKph],
        ),
        airborneWindSpeeds: timeline.map((tick) => tick.windAirborneKph),
        solarIrradiances: timeline.map((tick) => tick.solarIrradianceWM2),
      };
      buildForecasts.set(game, result);
    }
    return result as OutlookResults[K];
  }
  if (kind === "hydro") {
    return reservoirOutlook(
      now,
      generateForecastTimeline(game, now.cash, now.customers, TICKS_PER_YEAR),
      game.startingYear,
    ) as OutlookResults[K];
  }
  const hourly = generateForecastTimeline(
    {
      ...game,
      facilities: game.facilities.filter((f) => f.yearsToBuildLeft <= 0),
      transmission: {
        ...game.transmission,
        acceptedAgreements: game.transmission?.acceptedAgreements?.map(
          (receipt) => ({ ...receipt }),
        ),
        buyingRule: game.transmission?.buyingRule || "SHORTAGES",
        sellingRule: game.transmission?.sellingRule || "SURPLUS",
        lines: (game.transmission?.lines || [])
          .filter((l) => l.yearsToBuildLeft <= 0)
          .map((l) => ({ ...l })),
      },
    },
    now.cash,
    now.customers,
    (TICKS_PER_YEAR * 2 * TICK_MINUTES) / 60,
    60,
  );
  // Return hundreds of four-number readings rather than thousands of economic properties.
  return hourly.map(
    ({
      minute,
      demandW,
      temperatureC,
      solarIrradianceWM2,
      transmissionCapacityLimitsWByCorridor,
    }) => ({
      minute,
      demandW,
      temperatureC,
      solarIrradianceWM2,
      ...(transmissionCapacityLimitsWByCorridor
        ? { transmissionCapacityLimitsWByCorridor }
        : {}),
    }),
  ) as OutlookResults[K];
}
