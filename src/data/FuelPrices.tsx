import { SeedProjections } from "../helpers/SeedProjections";
import {
  DateType,
  FuelPricesType,
  LocationType,
  PricedFuelNameType,
} from "../Types";
import { fetchCsv, parseCsv } from "../helpers/Csv";
import { normalAt, RANDOM_STREAM } from "../helpers/Math";
import { regionalizeFuelPrices } from "./LocationProfiles";
import { pow } from "../helpers/Pow";
import { BASE_INFLATION } from "./Economy";
import { exp, log } from "../helpers/Libm";
import { legacyFuelPrices } from "./EarlyEconomy";

// Sources: every column is nominal (that month's own dollars) per million Btu delivered to the
// generator, so a fuel's price times a plant's heat rate is its fuel cost per MWh.

// Coal and natural gas: EIA Monthly Energy Review Table 9.9, "Cost of Fossil-Fuel Receipts at
// Electric Generating Plants" (series CLERDUS and NGERDUS, including taxes), monthly 1975-2019:
// https://www.eia.gov/totalenergy/data/browser/?tbl=T09.09
// Retrieved 2026-09. The gas column used to hold a series 2-5x below every published benchmark,
// which flattered gas against every other technology and set neighbours' import prices adrift.

// Oil: the facility is a distillate-burning reciprocating engine, so from 2001 the column is MER
// Table 9.9's distillate receipts (DKERDUS). Before 2001 EIA does not publish that series; those
// months carry the earlier imported-crude record (https://www.eia.gov/outlooks/steo/realprices/)
// times 1.415, the geometric-mean distillate/crude ratio across the 228 months both exist.

// Uranium: reactor fuel rather than ore. The earlier column divided the U3O8 contract price
// (https://www.eia.gov/uranium/marketing/html/summarytable1b.php) by 35,000 MMBtu/lb, the fission
// energy of pure U-235, which priced nuclear fuel ~600x too cheap. A light-water reactor gets
// about 177 MMBtu of heat per lb of U3O8 after enrichment tails and burnup, so the ore term was
// multiplied by 35e9 / 177e6 (~198) and $0.40/MMBtu of conversion, enrichment and fabrication
// added. 2019 lands at $0.62/MMBtu, ~$6.6/MWh at the game's heat rate, against EIA Electric Power
// Annual Table 8.4's ~5-7 mills/kWh nuclear fuel expense.

// The first recorded year; earlier campaign dates use a labeled proxy anchored to its January.
const EARLIEST_DATA_YEAR = 1975;

// The last year in it. Mirrored as a constant rather than read off the loaded table for the same
// reason EARLIEST_DATA_YEAR is: the new game screens have to price an era before any CSV has been
// downloaded. buildFuelTrends uses the real latest year from the data; this only has to agree
// with it closely enough to quote a retail rate in the right ballpark.
export const LATEST_DATA_YEAR = 2019;

// Fixed so that each fuel always draws from the same slot of the fuel stream, whatever order
// the CSV's columns happen to arrive in. New fuels belong at the end so adding one cannot shift
// the established simulations for every fuel before it.
const FUEL_KEYS: readonly PricedFuelNameType[] = [
  "Natural Gas",
  "Coal",
  "Uranium",
  "Oil",
  "Biomass",
];

// Annual U.S. wood-and-waste prices for electric power, repeated across the twelve months because
// EIA publishes this series annually. Kept beside the older four-fuel CSV until that sheet grows a
// biomass column; collectFuelPriceRow prefers such a column if one is present.
// Series WWEID, state US, dollars per million Btu:
// https://www.eia.gov/opendata/browser/seds
const BIOMASS_PRICES_PER_MBTU: Record<number, number> = {
  1975: 0.92,
  1976: 0.98,
  1977: 1.04,
  1978: 1.12,
  1979: 1.56,
  1980: 1.74,
  1981: 1.24,
  1982: 1.28,
  1983: 1.12,
  1984: 1.28,
  1985: 0.79,
  1986: 0.32,
  1987: 0.95,
  1988: 0.87,
  1989: 0.53,
  1990: 0.34,
  1991: 0.41,
  1992: 0.42,
  1993: 0.52,
  1994: 1.09,
  1995: 1.13,
  1996: 0.75,
  1997: 0.53,
  1998: 0.66,
  1999: 0.54,
  2000: 0.68,
  2001: 1.3,
  2002: 1.66,
  2003: 1.69,
  2004: 1.61,
  2005: 2.31,
  2006: 2.56,
  2007: 3.22,
  2008: 2.53,
  2009: 2.4,
  2010: 2.63,
  2011: 2.66,
  2012: 2.31,
  2013: 2.26,
  2014: 2.72,
  2015: 2.59,
  2016: 2.52,
  2017: 2.37,
  2018: 2.15,
  2019: 2.28,
};

// Real fuel price growth beyond general inflation in the reference future. EIA's Annual Energy
// Outlook reference cases project roughly flat real coal and gas prices, and a real premium
// compounds absurdly over a century-long sandbox (a 1.5% premium is 4.4x by 2120).
export const REAL_FUEL_ESCALATION_YEARLY = 0;

// Authored nominal-price trend for the reference game future, not an economic prediction: the
// projected economy's long-run inflation plus the real escalation above, so fuel, interties and
// future-era retail rates move with the same money as capital costs and the market's rate. It is
// exposed alongside 0.5% and 4.5% price-only sensitivities in Insights. Historical observations
// remain unchanged.
export const TREND_ESCALATION_YEARLY =
  BASE_INFLATION + REAL_FUEL_ESCALATION_YEARLY;

// How much of last month's departure from that trend carries into this month's, and how far it is
// allowed to sit from the trend. Both are measured off the record rather than written down here;
// these are the bounds that keep a pathological series (one that never moves, or one the linear
// fit describes badly) from producing a persistence of 1 -- which is the unbounded random walk
// this replaced -- or of 0, which would be white noise pinned to the trend.
const MIN_PERSISTENCE = 0.9;
const MAX_PERSISTENCE = 0.9995;
// Nothing may sit more than this many standard deviations from its trend. The departure is a
// normal draw, so it has no natural ceiling, and one draw in a few thousand is worth clamping
// when the run is two centuries long and the result is multiplied by the anchor.
const MAX_DEPARTURE_SDS = 3;

/**
 * What one fuel's recorded prices say about how it behaves: where its trend starts, how far from
 * that trend it wanders, and how long it takes to come back.
 *
 * Derived from the CSV at load rather than written per fuel, for the same reason the weather's
 * climatology is derived from each location's own forty years -- coal is a slow, smooth series
 * that sits within 20% of its trend for decades, while oil swings by a factor of two and mean
 * reverts within about four years, and nothing here has to know which is which.
 */
interface DepartureType {
  persistence: number; // Fraction of last month's log departure kept, 0 - 1
  departureSd: number; // Log space, the spread the record actually shows around its own trend
  shockSd: number; // Log space, the monthly draw that sustains exactly that spread
}
interface FuelTrendType extends DepartureType {
  baseline: number; // $/MBTU the trend passes through, in the anchor month
}

// The CSV's columns, as the text they are written as. Everything is coerced with unary + on the
// way into the table below, so the reader is left with no opinion about which columns are numbers.
type RawFuelPricesType = {
  month: string;
  year: string;
  biomass?: string;
  naturalgas: string;
  coal: string;
  uranium: string;
  oil: string;
};

type PriceYears = Record<number, Record<number, FuelPricesType>>;
const fuelPrices: PriceYears = {};
const projections = new SeedProjections<PriceYears>(() => ({}));

/**
 * Whether any prices have been loaded yet. The game screens all run after the loading screen has
 * read the CSV, but the new game screens don't - and asking for a price there is a question with
 * no answer rather than the programming error getFuelPricesPerMBTU otherwise throws over.
 */
export function hasFuelPrices(): boolean {
  return Object.keys(fuelPrices).length > 0;
}

// One entry per fuel, rebuilt from the record on each load, and the absolute month its baseline
// is quoted at. Empty until a CSV has been read, which is also when the projection is first asked
// for anything.
const fuelTrends: Partial<Record<PricedFuelNameType, FuelTrendType>> = {};
let anchorMonth = 0;

// A contiguous month index, so that December of one year and January of the next are one apart.
// Both the anchor and the projection walk in this space.
function absoluteMonth(year: number, month: number): number {
  return year * 12 + month;
}

// Emptied in place rather than reassigned so that the closure in projectYear keeps referring to
// a const, which no-loop-func requires
function resetFuelPrices() {
  projections.clear();
  Object.keys(fuelPrices).forEach((year: string) => {
    delete fuelPrices[+year];
  });
  FUEL_KEYS.forEach((fuel) => {
    delete fuelTrends[fuel];
  });
  anchorMonth = 0;
}

/** Every recorded month for one fuel, oldest first. Only ever run over real rows. */
function recordedPrices(fuel: PricedFuelNameType, years: number[]): number[] {
  const prices: number[] = [];
  years.forEach((year: number) => {
    for (let month = 1; month <= 12; month++) {
      const price = fuelPrices[year][month]?.[fuel];
      if (price !== undefined && price > 0) {
        prices.push(price);
      }
    }
  });
  return prices;
}

// A fuel whose record gives the projection nothing to wander with: it rides its trend exactly.
// Not the same as having no trend at all -- the escalation applies to every fuel that was ever
// recorded, and only the departure from it is measured.
const NO_DEPARTURE = { persistence: 0, departureSd: 0, shockSd: 0 };

/**
 * Reduces one fuel's record to the three numbers that describe how it departs from its own trend.
 *
 * Everything is done on logs, because a fuel price is a multiplicative thing: $9 oil moving to
 * $18 and $2 gas moving to $4 are the same event, and only in log space does one set of constants
 * describe both. A straight line is fitted through those logs -- the fuel's own trend -- and what
 * is left over is the departure the projection has to reproduce: how wide it sits (its standard
 * deviation) and how quickly it closes (recovered from the size of a typical month to month step,
 * since for this process a step's variance is 2(1 - persistence) times the departure's).
 */
function measureDeparture(prices: number[]): DepartureType {
  const n = prices.length;
  if (n < 24) {
    return NO_DEPARTURE; // Too little to fit a trend through, let alone measure a spread around one
  }
  const logs = prices.map(log);
  const meanIndex = (n - 1) / 2;
  const meanLog = logs.reduce((a, b) => a + b, 0) / n;
  let covariance = 0;
  let variance = 0;
  for (let i = 0; i < n; i++) {
    covariance += (i - meanIndex) * (logs[i] - meanLog);
    variance += pow(i - meanIndex, 2);
  }
  const slope = covariance / variance;

  let departureSquares = 0;
  for (let i = 0; i < n; i++) {
    departureSquares += pow(logs[i] - (meanLog + slope * (i - meanIndex)), 2);
  }
  const departureSd = Math.sqrt(departureSquares / n);

  // The month to month step, with the trend's own slope taken out of it
  let stepSquares = 0;
  for (let i = 1; i < n; i++) {
    stepSquares += pow(logs[i] - logs[i - 1] - slope, 2);
  }
  const stepSd = Math.sqrt(stepSquares / (n - 1));
  if (departureSd <= 0 || stepSd <= 0) {
    return NO_DEPARTURE; // A series that never moves has no spread to reproduce
  }

  const persistence = Math.min(
    MAX_PERSISTENCE,
    Math.max(MIN_PERSISTENCE, 1 - pow(stepSd, 2) / (2 * pow(departureSd, 2))),
  );
  return {
    persistence,
    departureSd,
    // Sized so the departure settles at exactly the spread the record shows rather than growing
    // with the horizon -- the same relationship the weather's anomaly walk uses
    shockSd: departureSd * Math.sqrt(1 - pow(persistence, 2)),
  };
}

/**
 * Builds the per fuel trends from whatever was just loaded. Has to run before anything is
 * projected, and while fuelPrices still holds only real rows.
 */
function buildFuelTrends() {
  const years = Object.keys(fuelPrices)
    .map(Number)
    .sort((a, b) => a - b);
  if (years.length === 0) {
    return;
  }
  const latestYear = years[years.length - 1];
  anchorMonth = absoluteMonth(latestYear, 12);

  FUEL_KEYS.forEach((fuel) => {
    const prices = recordedPrices(fuel, years);
    if (prices.length === 0) {
      return; // A fuel the CSV never carried. Nothing to escalate, nothing to project.
    }
    // The trend passes through the last recorded year's average price rather than through its
    // December, so a single volatile month doesn't set the level for the next two centuries
    const lastYear = recordedPrices(fuel, [latestYear]);
    fuelTrends[fuel] = {
      baseline:
        lastYear.length > 0
          ? lastYear.reduce((a, b) => a + b, 0) / lastYear.length
          : prices[prices.length - 1],
      ...measureDeparture(prices),
    };
  });
}

/**
 * How much dearer fuel is in a given year than at the end of the record, on the trend alone.
 *
 * Fuel is the one price in the game quoted in the year's own money: build costs and O&M are
 * anchored on whatever year a game starts in, so they open at exactly what the tables say, but a
 * game starting in 2080 opens against fuel that has escalated for sixty years. The retail rate it
 * is played at has to be quoted in that same money, or the run is bankrupt in its first quarter -
 * which is what inEraMoney below does for the cash, rate and fee a run opens with.
 */
export function getFuelEscalation(year: number): number {
  return pow(1 + TREND_ESCALATION_YEARLY, Math.max(0, year - LATEST_DATA_YEAR));
}

// Custom-game option amounts are written in this era.
export const MONEY_BASE_YEAR = 2020;

/**
 * Re-quote money between starting eras using the projected fuel trend. Historical years share
 * the base era: their recorded fuel prices are not a projection to inflate or undo. Retail rates
 * are the exception and use inEraRate, which follows the recorded retail price instead. Authored
 * scenarios supply their own starting year; custom-game options default to the base era.
 * Preserve exact amounts when the eras agree, otherwise round to two significant figures.
 */
export function inEraMoney(
  base: number,
  startingYear: number,
  sourceYear = MONEY_BASE_YEAR,
): number {
  const targetEra = Math.max(startingYear, MONEY_BASE_YEAR);
  const sourceEra = Math.max(sourceYear, MONEY_BASE_YEAR);
  if (targetEra === sourceEra) {
    return base;
  }
  const factor = getFuelEscalation(targetEra) / getFuelEscalation(sourceEra);
  return Number((base * factor).toPrecision(2));
}

/** What a fuel costs on its trend in a given month, before any departure from it. */
function anchorPrice(trend: FuelTrendType, month: number): number {
  return (
    trend.baseline *
    pow(1 + TREND_ESCALATION_YEARLY, (month - anchorMonth) / 12)
  );
}

function collectFuelPriceRow(data: RawFuelPricesType) {
  // A column left empty by a hand edit. Reading it as year 0 would file the row under a date no
  // game can reach, and buildFuelTrends would then average the record against a month of zeroes.
  if (!data.year || !data.month) {
    return;
  }
  fuelPrices[+data.year] = fuelPrices[+data.year] || {};
  // Frozen because getFuelPricesPerMBTU hands the cached object straight to its callers rather
  // than copying it per tick, and a caller that wrote to one would be rewriting the record
  fuelPrices[+data.year][+data.month] = Object.freeze({
    Biomass:
      data.biomass !== undefined && data.biomass !== ""
        ? +data.biomass
        : BIOMASS_PRICES_PER_MBTU[+data.year] ||
          BIOMASS_PRICES_PER_MBTU[LATEST_DATA_YEAR],
    "Natural Gas": +data.naturalgas,
    Coal: +data.coal,
    Uranium: +data.uranium,
    Oil: +data.oil,
  });
}

/**
 * Downloads the record, for the browser.
 *
 * @param callback - Called once, with the reason if the record could not be loaded. A caller that
 *   starts the game regardless would be starting one whose first tick throws: there is no price to
 *   fall back on, which is what getFuelPricesPerMBTU refuses to invent.
 */
export function initFuelPrices(callback?: (failure?: string) => void) {
  resetFuelPrices();
  const done = (failure?: string) => {
    if (callback) {
      callback(failure);
    }
  };
  fetchCsv<RawFuelPricesType>(`/data/FuelPricesRaw.csv`)
    .then((rows: RawFuelPricesType[]) => {
      rows.forEach(collectFuelPriceRow);
      // Has to run before anything is projected, and while the table holds only real rows
      buildFuelTrends();
      done();
    })
    .catch((e: Error) => {
      done(`Could not load the fuel price record: ${e.message}`);
    });
}

/**
 * Synchronous counterpart to initFuelPrices, for callers that already have the CSV contents
 * (the headless simulator reads them off disk; the browser has to download them).
 * Note that getFuelPricesPerMBTU throws if no prices are ever loaded, so any non-browser entry
 * point into the simulation has to call this first.
 */
export function initFuelPricesFromCsv(csv: string) {
  resetFuelPrices();
  parseCsv<RawFuelPricesType>(csv).forEach(collectFuelPriceRow);
  buildFuelTrends();
}

/**
 * Extrapolates one year of prices from the previous December, walking each fuel forward month by
 * month. Each fuel draws from its own slot in the year's slice of the fuel stream, so a year comes
 * out the same whenever it is generated and however many years were generated before it.
 *
 * Each fuel is tied to a trend rising at TREND_ESCALATION_YEARLY and wanders around it: last
 * month's departure is kept in part, shed in part, and shocked. What that buys is a spread that
 * settles rather than grows. The multiplicative random walk this replaced had no anchor at all,
 * so its spread widened with the square root of the horizon -- tolerable across the twenty years
 * a game used to be able to cover, and nonsense across two hundred, where it put natural gas at
 * three cents per MBTU and left the fuel free.
 *
 * The departure is read back off the previous month's price rather than carried alongside it, so
 * this stays what it always was: a pure function of the seed and the December it starts from.
 */
function projectYear(
  seed: number,
  year: number,
  startingPrices: FuelPricesType,
  projected: PriceYears,
) {
  projected[year] = {};
  let previous = startingPrices;
  for (let month = 1; month <= 12; month++) {
    const prices = { ...previous };
    const thisMonth = absoluteMonth(year, month);
    const draw = thisMonth * FUEL_KEYS.length;
    FUEL_KEYS.forEach((fuel, fuelIndex) => {
      const trend = fuelTrends[fuel];
      if (prices[fuel] === undefined || !trend) {
        return; // A fuel the CSV never carried, or one with no measurable trend, is held flat
      }
      // A fuel the record shows sitting still has nothing to carry and nothing to shock, so it
      // rides the trend exactly rather than being frozen at its last recorded price
      const previousDeparture = trend.departureSd
        ? log(prices[fuel] / anchorPrice(trend, thisMonth - 1))
        : 0;
      const departure =
        trend.persistence * previousDeparture +
        trend.shockSd *
          normalAt(seed, RANDOM_STREAM.fuelPrices, draw + fuelIndex);
      const limit = MAX_DEPARTURE_SDS * trend.departureSd;
      prices[fuel] =
        anchorPrice(trend, thisMonth) *
        exp(Math.min(limit, Math.max(-limit, departure)));
    });
    projected[year][month] = Object.freeze(prices);
    previous = prices;
  }
}

export function getFuelPricesPerMBTU(
  date: DateType,
  seed: number,
  location?: LocationType,
): FuelPricesType {
  if (date.year < EARLIEST_DATA_YEAR) {
    // Load readiness remains mandatory. An early quote must not silently invent its seam.
    const reference = fuelPrices[EARLIEST_DATA_YEAR]?.[1];
    if (!reference)
      throw new Error(
        `No fuel prices loaded for the early campaign baseline. Call initFuelPrices first.`,
      );
    return regionalizeFuelPrices(
      legacyFuelPrices(date.year, date.monthNumber, reference),
      location,
    );
  }
  const recorded = fuelPrices[date.year];
  if (recorded)
    return regionalizeFuelPrices(recorded[date.monthNumber], location);
  const projected = projections.forSeed(seed);
  if (projected[date.year] === undefined) {
    // Prices only run from EARLIEST_DATA_YEAR, so anything before that means nothing was
    // loaded. Without the floor this walks backwards forever and hangs whatever called it.
    let referenceYear = date.year - 1;
    while (!(projected[referenceYear] || fuelPrices[referenceYear])) {
      referenceYear--;
      if (referenceYear < EARLIEST_DATA_YEAR) {
        throw new Error(
          `No fuel prices loaded, so none can be projected for ${date.year}. ` +
            "Call initFuelPrices (browser) or initFuelPricesFromCsv (headless) first.",
        );
      }
    }
    // Every intervening year gets projected, rather than jumping straight to the one asked for.
    // Prices compound, so skipping the chain lands somewhere entirely different -- which is what
    // a game loaded years past the end of the data used to do.
    for (let year = referenceYear + 1; year <= date.year; year++) {
      projectYear(
        seed,
        year,
        (projected[year - 1] || fuelPrices[year - 1])[12],
        projected,
      );
    }
  }
  return regionalizeFuelPrices(
    projected[date.year][date.monthNumber],
    location,
  );
}
