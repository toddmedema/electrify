import {
  getWindCapacityFactor,
  getOffshoreWindCapacityFactor,
  getAirborneWindCapacityFactor,
  getSolarCapacityFactor,
} from "./Energy";
import { getSunAltitude, getSunriseSunsetTimes } from "./SunCalc";
import {
  DAYS_PER_MONTH,
  DAYS_PER_YEAR,
  GAME_TO_REAL_YEARS,
  MONTHS,
  TICK_MINUTES,
  TICKS_PER_HOUR,
} from "../Constants";
import {
  DateType,
  DerivedHistoryType,
  FuelNameType,
  LocationType,
  MonthlyHistoryType,
  TickPresentFutureType,
} from "../Types";

/** A game month, in minutes -- the unit the forecast charts step their x axis in. */
export const MINUTES_PER_MONTH = DAYS_PER_MONTH * 1440;

/** Scenario dates count minutes from January, even for a later opening. */
export function scenarioOpeningMinute(startingMonth = 1): number {
  return (startingMonth - 1) * MINUTES_PER_MONTH;
}

export const EMPTY_HISTORY: MonthlyHistoryType = {
  month: 0,
  year: 0,
  supplyWh: 0,
  demandWh: 0,
  deliveredWhByFuel: {},
  peakDemandW: 0,
  customers: 0,
  cash: 0,
  kgco2e: 0,
  localKgco2e: 0,
  importedKgco2e: 0,
  constructionKgco2e: 0,
  revenue: 0,
  expensesFuel: 0,
  expensesOM: 0,
  expensesCarbonFee: 0,
  expensesInterest: 0,
  expensesPolicy: 0,
  expensesImports: 0,
  revenueExports: 0,
  revenueGrants: 0,
  netWorth: 0,
  interestRate: 0,
  inflationRate: 0,
};

function emptyHistory(campaignMeters = false): MonthlyHistoryType {
  return {
    ...EMPTY_HISTORY,
    deliveredWhByFuel: {},
    ...(campaignMeters
      ? {
          efficiencySavedWh: 0,
          efficiencyEligibleWh: 0,
          eveningDemandWh: 0,
          eveningUnservedWh: 0,
        }
      : {}),
  };
}

// edits acc in place to avoid making tons of extra objects
export function reduceHistories(
  acc: MonthlyHistoryType,
  t: MonthlyHistoryType,
): MonthlyHistoryType {
  // Several chart reducers seed with `{ ...EMPTY_HISTORY }`. Clone the nested map on first use so
  // one summary cannot write fuel totals into the exported constant or another summary.
  if (acc.deliveredWhByFuel === EMPTY_HISTORY.deliveredWhByFuel) {
    acc.deliveredWhByFuel = {};
  }
  acc.supplyWh += t.supplyWh;
  acc.demandWh += t.demandWh;
  (
    Object.entries(t.deliveredWhByFuel || {}) as [FuelNameType, number][]
  ).forEach(([fuel, wh]) => {
    if (wh !== undefined) {
      acc.deliveredWhByFuel[fuel] = (acc.deliveredWhByFuel[fuel] || 0) + wh;
    }
  });
  acc.peakDemandW = Math.max(acc.peakDemandW, t.peakDemandW || 0);
  if (t.minimumSupplyMarginW !== undefined) {
    acc.minimumSupplyMarginW =
      acc.minimumSupplyMarginW === undefined
        ? t.minimumSupplyMarginW
        : Math.min(acc.minimumSupplyMarginW, t.minimumSupplyMarginW);
  }
  acc.kgco2e += t.kgco2e;
  acc.localKgco2e = (acc.localKgco2e || 0) + (t.localKgco2e || 0);
  acc.importedKgco2e = (acc.importedKgco2e || 0) + (t.importedKgco2e || 0);
  acc.constructionKgco2e =
    (acc.constructionKgco2e || 0) + (t.constructionKgco2e || 0);
  acc.revenue += t.revenue;
  acc.expensesFuel += t.expensesFuel;
  acc.expensesOM += t.expensesOM;
  acc.expensesCarbonFee += t.expensesCarbonFee;
  acc.expensesInterest += t.expensesInterest;
  acc.expensesPolicy = (acc.expensesPolicy || 0) + (t.expensesPolicy || 0);
  acc.expensesImports = (acc.expensesImports || 0) + (t.expensesImports || 0);
  acc.revenueExports = (acc.revenueExports || 0) + (t.revenueExports || 0);
  acc.revenueGrants = (acc.revenueGrants || 0) + (t.revenueGrants || 0);
  acc.cash = t.cash;
  acc.customers = t.customers;
  acc.netWorth = t.netWorth;
  // Rates are a level, not a flow: adding twelve months of them together would be nonsense, so
  // the period reports the one in force at its end
  acc.interestRate = t.interestRate;
  acc.inflationRate = t.inflationRate;
  acc.month = t.month;
  acc.year = t.year;
  return acc;
}

export function deriveExpandedSummary(
  s: MonthlyHistoryType,
): DerivedHistoryType {
  const expenses =
    s.expensesFuel +
    s.expensesOM +
    s.expensesCarbonFee +
    s.expensesInterest +
    (s.expensesPolicy || 0);
  const expensesWithImports = expenses + (s.expensesImports || 0);
  const supplykWh = (s.supplyWh || 1) / 1000;
  return {
    ...s,
    profit: s.revenue - expensesWithImports,
    profitPerkWh: (s.revenue - expensesWithImports) / supplykWh,
    revenuePerkWh: s.revenue / supplykWh,
    expenses: expensesWithImports,
    // Operational emissions only. Construction emissions belong to a project's whole schedule,
    // not to the megawatt-hours one month happened to deliver, and dividing them by this
    // month's supply would spike the intensity of any month somebody broke ground in.
    kgco2ePerMWh:
      ((s.localKgco2e ?? s.kgco2e) + (s.importedKgco2e || 0)) /
      (supplykWh / 1000),
  };
}

/**
 * Everything reduceHistories does for a single tick, without first building the copy of it that
 * used to be spread into a MonthlyHistoryType. A year-long forecast is over a thousand ticks and
 * a twenty-year one over twenty thousand, so that copy was the bulk of the work.
 */
function accumulateTick(
  summary: MonthlyHistoryType,
  t: TickPresentFutureType,
  startingYear: number,
  tickScale: number,
  campaignMeters = false,
) {
  const date = getMonthYearFromMinute(t.minute, startingYear);
  const weight = summary.chartTickWeight || 0;
  const share = tickScale / (weight + tickScale);
  const factors = {
    Wind: getWindCapacityFactor([t.windKph]),
    "Offshore Wind": getOffshoreWindCapacityFactor(
      t.windOffshoreKph === undefined ? [] : [t.windOffshoreKph],
    ),
    "Airborne Wind": getAirborneWindCapacityFactor([t.windAirborneKph]),
    Solar: getSolarCapacityFactor([t.solarIrradianceWM2]),
  };
  if (!summary.chartAverage) {
    // Runtime dispatch metadata uses symbol keys and must never enter a persisted chart record.
    const sample = Object.fromEntries(
      // Optional inactive meters may be explicitly undefined in live browser frames. Keep
      // the persisted numeric chart record identical before and after JSON/IndexedDB encoding.
      Object.entries(t).filter(([, value]) => value !== undefined),
    ) as TickPresentFutureType;
    // Local resumable frames and recovery batches are not numeric averaged chart history.
    delete sample.deferredResidential;
    delete sample.deferredResidentialStart;
    delete sample.deferredCharging;
    delete sample.deferredChargingStart;
    // Territory balances describe a constrained dispatch frame, not a monthly average.
    // Retaining the first frame would disagree with the averaged company chart totals.
    delete sample.territories;
    delete sample.agreementImportedW;
    delete sample.agreementExportedW;
    sample.renewableCapacityFactors = factors;
    summary.chartAverage = {
      ...sample,
      demandByType: { ...t.demandByType },
      supplyByFuel: { ...t.supplyByFuel },
    } as TickPresentFutureType;
  } else {
    // Average levels, including fuel prices and weather. Financial totals live above this
    // chart-only record. Clone nested maps so summarizing never mutates simulation ticks.
    // This runs for every tick of every month, so it reads the tick directly instead of first
    // copying it: Object.keys skips the same symbol keys the copy did, and the recovery batches
    // and capacity factors the copy replaced are never numbers.
    const average = summary.chartAverage as unknown as Record<string, unknown>;
    const tick = t as unknown as Record<string, unknown>;
    for (const key of Object.keys(tick)) {
      const value = tick[key];
      if (
        typeof value === "number" &&
        key !== "deferredResidentialStart" &&
        key !== "agreementExportedW" &&
        key !== "renewableCapacityFactors"
      ) {
        const previous = Number(average[key] ?? value);
        average[key] = previous + (value - previous) * share;
      }
    }
    for (const [previous, current] of [
      [average.demandByType, t.demandByType],
      [average.supplyByFuel, t.supplyByFuel],
      [average.renewableCapacityFactors, factors],
    ] as Array<[Record<string, number>, Record<string, number> | undefined]>) {
      const next = current || {};
      for (const name of Object.keys(previous)) {
        previous[name] =
          (previous[name] || 0) +
          ((next[name] || 0) - (previous[name] || 0)) * share;
      }
      for (const name of Object.keys(next)) {
        if (!Object.prototype.hasOwnProperty.call(previous, name)) {
          previous[name] = 0 + ((next[name] || 0) - 0) * share;
        }
      }
    }
  }
  summary.chartTickWeight = weight + tickScale;
  // Integrate instantaneous electricity (watts) to watt hours
  // Only electricity isn't multiplied by this during tick calculations (financials are)
  summary.supplyWh +=
    (Math.min(t.demandW, t.supplyW) / TICKS_PER_HOUR) *
    GAME_TO_REAL_YEARS *
    tickScale;
  summary.demandWh +=
    (t.demandW / TICKS_PER_HOUR) * GAME_TO_REAL_YEARS * tickScale;
  if (campaignMeters) {
    const representedHours = (GAME_TO_REAL_YEARS * tickScale) / TICKS_PER_HOUR;
    if (t.rebateEligibleW === undefined || t.efficiencySavedW === undefined) {
      // An imported old timeline cannot reconstruct its pre-program counterfactual. Once any
      // tick is missing, keep the whole month's efficiency observation absent.
      delete summary.efficiencySavedWh;
      delete summary.efficiencyEligibleWh;
    } else if (
      summary.efficiencySavedWh !== undefined &&
      summary.efficiencyEligibleWh !== undefined
    ) {
      summary.efficiencySavedWh += t.efficiencySavedW * representedHours;
      summary.efficiencyEligibleWh += t.rebateEligibleW * representedHours;
    }
    const minuteOfDay = ((t.minute % 1440) + 1440) % 1440;
    if (minuteOfDay >= 17 * 60 && minuteOfDay < 21 * 60) {
      summary.eveningDemandWh! += t.demandW * representedHours;
      summary.eveningUnservedWh! +=
        Math.max(0, t.demandW - t.supplyW) * representedHours;
    }
  }
  // Dispatch can briefly oversupply while a minimum-load plant ramps. Attribute only the share
  // that demand accepted, so fuel totals describe delivered energy and never claim the curtailed
  // excess. Storage is deliberately absent because it is not a fuel.
  const grossSourcesW =
    Object.values(t.supplyByFuel).reduce<number>(
      (sum, watts) => sum + (watts || 0),
      0,
    ) +
    (t.storageDischargeW || 0) +
    (t.importedW || 0) -
    (t.storageImportedW || 0);
  const deliveredShare =
    grossSourcesW > 0 ? Math.min(t.demandW, t.supplyW) / grossSourcesW : 0;
  (Object.entries(t.supplyByFuel) as [FuelNameType, number][]).forEach(
    ([fuel, watts]) => {
      if (watts !== undefined) {
        summary.deliveredWhByFuel[fuel] =
          (summary.deliveredWhByFuel[fuel] || 0) +
          ((watts * deliveredShare) / TICKS_PER_HOUR) *
            GAME_TO_REAL_YEARS *
            tickScale;
      }
    },
  );
  summary.peakDemandW = Math.max(summary.peakDemandW, t.demandW);
  const supplyMarginW = t.reserveW ?? t.supplyW - t.demandW;
  summary.minimumSupplyMarginW =
    summary.minimumSupplyMarginW === undefined
      ? supplyMarginW
      : Math.min(summary.minimumSupplyMarginW, supplyMarginW);
  summary.kgco2e += t.kgco2e;
  summary.localKgco2e = (summary.localKgco2e || 0) + (t.localKgco2e || 0);
  summary.importedKgco2e =
    (summary.importedKgco2e || 0) + (t.importedKgco2e || 0);
  summary.constructionKgco2e =
    (summary.constructionKgco2e || 0) + (t.constructionKgco2e || 0);
  summary.revenue += t.revenue;
  summary.expensesFuel += t.expensesFuel;
  summary.expensesOM += t.expensesOM;
  summary.expensesCarbonFee += t.expensesCarbonFee;
  summary.expensesInterest += t.expensesInterest;
  summary.expensesPolicy =
    (summary.expensesPolicy || 0) + (t.expensesPolicy || 0);
  summary.expensesImports =
    (summary.expensesImports || 0) + (t.expensesImports || 0);
  summary.revenueExports =
    (summary.revenueExports || 0) + (t.revenueExports || 0);
  summary.revenueGrants = (summary.revenueGrants || 0) + (t.revenueGrants || 0);
  summary.cash = t.cash;
  summary.customers = t.customers;
  summary.netWorth = t.netWorth;
  // Levels rather than flows, carried the same way reduceHistories carries them
  summary.interestRate = t.interestRate;
  summary.inflationRate = t.inflationRate;
  summary.month = date.monthNumber;
  summary.year = date.year;
}

// start + end inclusive - can be used to summarize a month, but also any arbitrary timeline group
export function summarizeTimeline(
  timeline: TickPresentFutureType[],
  startingYear: number,
  filter?: (t: TickPresentFutureType) => boolean,
  campaignMeters = false,
): MonthlyHistoryType {
  const summary = emptyHistory(campaignMeters);
  const tickScale =
    timeline.length > 1
      ? Math.max(1, (timeline[1].minute - timeline[0].minute) / TICK_MINUTES)
      : 1;
  // Ticks are ordered oldest first, so walk forwards: reduceHistories keeps the last value it
  // sees for the point-in-time fields, and the period should report the balances it ended on.
  // Note that summarizeHistory below walks the other way, because monthlyHistory is newest first.
  for (let i = 0; i < timeline.length; i++) {
    const t = timeline[i];
    if (!filter || filter(t)) {
      accumulateTick(summary, t, startingYear, tickScale, campaignMeters);
    }
  }
  return summary;
}

/**
 * Every month a timeline spans, oldest first, in a single pass.
 *
 * The same answer as calling summarizeTimeline once per month with a filter, which is what the
 * finances chart did while it only ever projected to the end of the current year. That approach
 * is O(months x ticks): twelve scans of a year-long forecast is merely wasteful, but 240 scans of
 * a twenty-year one takes over a second and a half -- more than ten times what simulating those
 * twenty years costs in the first place.
 */
export function summarizeTimelineByMonth(
  timeline: TickPresentFutureType[],
  startingYear: number,
  campaignMeters = false,
): MonthlyHistoryType[] {
  const byMonth = new Map<number, MonthlyHistoryType>();
  const tickScale =
    timeline.length > 1
      ? Math.max(1, (timeline[1].minute - timeline[0].minute) / TICK_MINUTES)
      : 1;
  // Forwards, with each tick overwriting the ending values, for the same reason summarizeTimeline
  // does it -- so a month summarized here reads the same way as one recorded during play, and
  // each one reports the balances it ended on rather than the ones it opened with
  for (let i = 0; i < timeline.length; i++) {
    const t = timeline[i];
    // DAYS_PER_MONTH is 1, so this is the same count getMonthYearFromMinute works from, and it
    // keeps counting past 12 rather than wrapping, which makes it unique across years
    const month = Math.floor(t.minute / MINUTES_PER_MONTH);
    let summary = byMonth.get(month);
    if (!summary) {
      summary = emptyHistory(campaignMeters);
      byMonth.set(month, summary);
    }
    accumulateTick(summary, t, startingYear, tickScale, campaignMeters);
    // A boundary frame pays the preceding month's minimum. Its physical flows belong to its
    // timestamp, but this closing payment and its cash effect belong to the month it closes.
    for (const [closedMonth, expense] of Object.entries(
      t.agreementClosingExpenses ?? {},
    )) {
      if (Number(closedMonth) === month) continue;
      summary.expensesImports = (summary.expensesImports ?? 0) - expense;
      const closed = byMonth.get(Number(closedMonth));
      if (closed) {
        closed.expensesImports = (closed.expensesImports ?? 0) + expense;
        closed.cash -= expense;
        closed.netWorth -= expense;
      }
    }
  }
  return [...byMonth.keys()]
    .sort((a, b) => a - b)
    .map((month) => byMonth.get(month) as MonthlyHistoryType);
}

export function summarizeHistory(
  timeline: MonthlyHistoryType[],
  filter?: (t: MonthlyHistoryType) => boolean,
): MonthlyHistoryType {
  const summary = emptyHistory();
  // Months are ordered newest first (state.monthlyHistory is built by unshifting), so walking
  // backwards is what ends on the most recent one - the opposite direction to summarizeTimeline
  // above, for the opposite array order.
  for (let i = timeline.length - 1; i >= 0; i--) {
    if (!filter || filter(timeline[i])) {
      reduceHistories(summary, timeline[i]);
    }
  }
  return summary;
}

export function getTimeFromTimeline(
  minute: number,
  timeline: TickPresentFutureType[],
): null | TickPresentFutureType {
  if (!timeline[0]) {
    return null;
  }
  const startingTime = timeline[0].minute;
  const deltaTicks = Math.floor((minute - startingTime) / TICK_MINUTES);
  if (deltaTicks >= timeline.length || timeline[deltaTicks] === undefined) {
    return timeline[timeline.length - 1];
  }
  return timeline[deltaTicks];
}

export function axisTicksAreYearly(splits: number[], unit: number): boolean {
  return splits.length > 1 && Math.abs(splits[1] - splits[0]) >= 12 * unit;
}

export function formatMonthChartAxis(
  t: number,
  multiyear: boolean,
  yearOnly = false,
) {
  t--;
  if (yearOnly) {
    return String(Math.floor(t / 12));
  }
  if (multiyear) {
    return (
      (t % 12) +
      1 +
      "/" +
      Math.floor(t / 12)
        .toString()
        .slice(-2)
    );
  }
  return MONTHS[t % 12];
}

/**
 * The month label for a point on a forecast chart, whose x is a minute of the game rather than
 * a month index. Every forecast chart's x axis wants this.
 */
export function formatMinuteAsMonthAxis(
  minute: number,
  startingYear: number,
  multiyear: boolean,
  yearOnly = false,
): string {
  return formatMonthChartAxis(
    // formatMonthChartAxis accepts the one-based month index used by finance
    // records, while a game minute resolves to a zero-based elapsed month.
    getDateFromMinute(minute, startingYear).monthsElapsed +
      12 * startingYear +
      1,
    multiyear,
    yearOnly,
  );
}

/**
 * "6:00 PM" -- the clock readout, its tooltip, the digital display and the grid shortage warning
 * share one format. The minute always renders, even at :00, so the text keeps a steady width as
 * the clock advances.
 */
export function formatClockTime(date: DateType): string {
  const hour = Math.floor(date.minuteOfDay / 60);
  const minute = date.minuteOfDay % 60;
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

export function formatHour(date: DateType): string {
  const time = new Date(
    `${date.year}-${date.monthNumber}-1 ${Math.floor(date.minuteOfDay / 60)}:00`,
  );
  return time.toLocaleString("en-US", { hour: "numeric", hour12: true });
}

/**
 * "Jan 2030, 4 PM" -- the header line every tooltip on a minute-based chart leads with. It names
 * the hour only, unlike the app bar clock, which always shows the minute.
 */
export function formatMinuteAsTooltipHeader(
  minute: number,
  startingYear: number,
): string {
  const date = getDateFromMinute(minute, startingYear);
  return `${date.month} ${date.year}, ${formatHour(date)}`;
}

// Faster subset of getDateFromMinute
export function getMonthYearFromMinute(minute: number, startingYear: number) {
  const dayOfGame = Math.floor(minute / 1440);
  const yearsEllapsed = Math.floor(dayOfGame / DAYS_PER_YEAR);
  const dayOfYear = dayOfGame - yearsEllapsed * DAYS_PER_YEAR;
  const monthNumber = Math.floor(dayOfYear / DAYS_PER_MONTH) + 1;
  const year = yearsEllapsed + startingYear;

  return {
    monthNumber,
    year,
  };
}

export interface SunriseSunsetType {
  sunrise: number;
  sunset: number;
  daylight: "normal" | "polar-day" | "polar-night";
}

/**
 * Sun times only move with the month, the year and the location, so a whole game month's worth
 * of ticks all get the same answer. Working it out from scratch each time was the single most
 * expensive thing in the simulation: parsing a date out of a string and running the full
 * solar model costs ~17us a call, and a year-long forecast asks for one per tick -- twice, once
 * for irradiance and once for demand. Caching turns tens of milliseconds per forecast into a
 * map lookup. One entry per month played (plus however far the forecasts look ahead), so the
 * map stays in the hundreds of entries for even a very long game.
 */
const sunriseSunsetCache = new Map<string, SunriseSunsetType>();

/**
 * Minutes since midnight at `timeZone` for an instant, read out of the tz database rather than
 * off the clock of whatever machine happens to be running. Date's own getHours() answers in the
 * runner's zone, which for a player outside the scenario's own timezone put sunrise after sunset
 * and left the sun switched off for the whole game.
 */
function minuteOfDayIn(date: Date, location: LocationType): number {
  if (location.timeZone) {
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: location.timeZone,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).formatToParts(date);
      const value = (type: string) =>
        Number(
          parts.find((p: Intl.DateTimeFormatPart) => p.type === type)?.value,
        );
      return value("hour") * 60 + value("minute");
    } catch (_error) {
      // Hand-authored coordinates can carry a stale or misspelled zone. They are still playable:
      // fall through to the same solar-time approximation used when no zone was supplied.
    }
  }
  const offsetMinutes = Math.round(location.long / 15) * 60;
  const utcMinutes = date.getUTCHours() * 60 + date.getUTCMinutes();
  return (utcMinutes + offsetMinutes + 1440) % 1440;
}

// returns minutes since midnight, in the location's own timezone
export function getSunriseSunset(
  date: DateType,
  location: LocationType,
): SunriseSunsetType {
  const key = `${date.monthNumber}|${date.year}|${location.id}|${location.lat}|${location.long}|${location.timeZone || "solar"}`;
  const cached = sunriseSunsetCache.get(key);
  if (cached) {
    return cached;
  }

  // Built in UTC rather than parsed from a string, which Date reads in the runner's zone -- the
  // instant handed to the solar model would otherwise shift with the machine too. Midday keeps the
  // instant well inside the day being asked about whatever the location's offset is.
  const calc = getSunriseSunsetTimes(
    new Date(Date.UTC(date.year, date.monthNumber - 1, 1, 12)),
    location.lat,
    location.long,
  );

  const valid = (d: Date | null): d is Date => !!d && !isNaN(d.getTime());
  let times: SunriseSunsetType;
  if (!valid(calc.sunrise) || !valid(calc.sunset)) {
    // There is no sunrise or sunset during a polar day/night. The sun's altitude tells which one
    // it is; sentinels keep every existing daylight calculation simple and truthful.
    const sunUp =
      getSunAltitude(
        new Date(Date.UTC(date.year, date.monthNumber - 1, 1, 12)),
        location.lat,
        location.long,
      ) > 0;
    times = sunUp
      ? { sunrise: 0, sunset: 1440, daylight: "polar-day" }
      : { sunrise: 0, sunset: 0, daylight: "polar-night" };
  } else {
    times = {
      sunrise: minuteOfDayIn(calc.sunrise, location),
      sunset: minuteOfDayIn(calc.sunset, location),
      daylight: "normal",
    };
  }
  sunriseSunsetCache.set(key, times);
  return times;
}

export function getDateFromMinute(
  minute: number,
  startingYear: number,
): DateType {
  const dayOfGame = Math.floor(minute / 1440);
  const minuteOfDay = minute - dayOfGame * 1440;
  const hourOfDay = Math.floor(minuteOfDay / 60);
  const yearsEllapsed = Math.floor(dayOfGame / DAYS_PER_YEAR);
  const dayOfYear = dayOfGame - yearsEllapsed * DAYS_PER_YEAR;
  const monthsElapsed = Math.floor(dayOfGame / DAYS_PER_MONTH);
  const year = yearsEllapsed + startingYear;
  const monthNumber = Math.floor(dayOfYear / DAYS_PER_MONTH) + 1;
  const month = MONTHS[monthNumber - 1];
  const percentOfMonth = minuteOfDay / 1440;
  const minuteOfYear = minute - yearsEllapsed * DAYS_PER_YEAR * 1440;
  const percentOfYear = minuteOfYear / (DAYS_PER_YEAR * 1440);
  const hourOfFullYear = Math.floor(monthNumber * 30 * 24 + hourOfDay);

  return {
    minute,
    minuteOfDay,
    hourOfDay,
    hourOfFullYear,
    percentOfMonth: percentOfMonth || 0.00001,
    percentOfYear: percentOfYear || 0.00001,
    month,
    monthNumber,
    monthsElapsed,
    year,
  };
}

// eg "4 AM", "12 PM" - a bare clock time for chart axes, where the day and month are already known
export function formatMinuteOfDayChartAxis(minute: number): string {
  const hourOfDay = Math.floor((minute % 1440) / 60);
  return (
    (hourOfDay % 12 === 0 ? 12 : hourOfDay % 12) +
    (hourOfDay < 12 ? " AM" : " PM")
  );
}

/**
 * Clock ticks across a span of minutes, snapped to a whole number of hours and spaced so that
 * at most `maxTicks` of them land in the span.
 */
export function getHourTicks(
  rangeMin: number,
  rangeMax: number,
  maxTicks = 6,
): number[] {
  const hoursSpanned = (rangeMax - rangeMin) / 60;
  const step =
    ([1, 2, 3, 4, 6, 8, 12] as number[]).find(
      (h) => hoursSpanned / h <= maxTicks,
    ) || 24;
  const stepMinutes = step * 60;
  const ticks = [];
  for (
    let m = Math.ceil(rangeMin / stepMinutes) * stepMinutes;
    m <= rangeMax;
    m += stepMinutes
  ) {
    ticks.push(m);
  }
  return ticks;
}
