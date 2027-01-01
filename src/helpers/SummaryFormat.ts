/** Display-only adapters. Keep the reducer and the top bar on Format's existing defaults. */
import { CurrencyType, USD_CURRENCY } from "./Currency";
import {
  currencyFormatters,
  formatCount,
  formatCustomerCount as customerCount,
  formatDecimalNumber,
  formatForecastMoney,
  formatForecastWatts,
  formatForecastWattHours,
  formatNumber,
  getWattUnit,
  formatWattsOfPeak as wattsOfPeak,
  formatWatts,
  formatWattsInUnit,
} from "./Format";
import { roundToSignificantDigits } from "./Math";

export const formatSummaryWatts = formatForecastWatts;
export const formatSummaryWattHours = formatForecastWattHours;

/** Measured and estimated summaries share one display ceiling. */
export function formatSummaryNumber(
  value: number,
  options?: Intl.NumberFormatOptions,
): string {
  return formatNumber(value, { ...options, maximumSignificantDigits: 2 });
}

export const formatSummaryMoney = formatForecastMoney;

/** Per-unit values can be smaller than the smallest displayed coin. */
export function formatSummaryRate(
  value: number,
  currency: CurrencyType = USD_CURRENCY,
): string {
  if (!Number.isFinite(value)) return "—";
  const local = value * currency.unitsPerDollar;
  return (
    (local < 0 ? "-" : "") +
    currency.symbol +
    formatSummaryNumber(Math.abs(local))
  );
}

export function formatSummaryRetailRate(
  value: number,
  currency: CurrencyType = USD_CURRENCY,
): string {
  return currency.code === "USD" && Number.isFinite(value)
    ? formatSummaryNumber(value * 100) + "¢"
    : formatSummaryRate(value, currency);
}

export function summaryCurrencyFormatters(currency: CurrencyType) {
  return {
    ...currencyFormatters(currency),
    formatSummaryMoney: (value: number) => formatSummaryMoney(value, currency),
    formatSummaryRate: (value: number) => formatSummaryRate(value, currency),
    formatSummaryRetailRate: (value: number) =>
      formatSummaryRetailRate(value, currency),
  };
}

export function getSummaryWattUnit(value: number) {
  return getWattUnit(roundToSignificantDigits(value, 2));
}

/** All three numbers in a derated row must use the same precision. */
export function formatLimitedOutput(
  current: number,
  rated: number,
  limit: number,
) {
  const amount = Math.abs(current);
  const summaryLimit = formatSummaryWatts(limit);
  const digits =
    formatSummaryWatts(rated) === summaryLimit ||
    (amount !== limit && formatSummaryWatts(amount) === summaryLimit)
      ? 3
      : 2;
  const unitFor = digits === 3 ? getWattUnit : getSummaryWattUnit;
  const unit = unitFor(rated);
  const currentUnit = amount === 0 ? unit : unitFor(amount);
  const output = formatWattsInUnit(amount, currentUnit, 3, digits);
  return {
    output:
      currentUnit.divisor === unit.divisor
        ? output.replace(/[^0-9.,]/g, "")
        : output,
    nameplate: formatWattsInUnit(rated, unit, 3, digits).replace(
      /[^0-9.,]/g,
      "",
    ),
    available: formatWattsInUnit(limit, unit, 3, digits),
  };
}

/** Use extra precision only when rounding would turn a partial reading into a full one.
 * Even the detailed formatter rounds whole MW, so keep the direction of any remaining gap. */
export function formatPeakReading(current: number, peak: number) {
  const amount = Math.abs(current);
  let value = roundToSignificantDigits(amount, 2);
  let limit = roundToSignificantDigits(peak, 2);
  let displayed = formatWatts(value);
  let maximum = formatWatts(limit);
  if (amount !== peak && displayed === maximum) {
    value = amount;
    limit = peak;
    displayed = formatWatts(value);
    maximum = formatWatts(limit);
    if (displayed === maximum) {
      const below = amount < peak;
      return {
        reading: `${below ? "<" : ">"}100% of ${maximum}`,
        spoken: `${below ? "less" : "more"} than 100% of ${maximum}`,
      };
    }
  }
  return {
    reading: wattsOfPeak(value, limit),
    spoken: `${displayed} of ${maximum}`,
  };
}

export function formatWattsOfPeak(current: number, peak: number): string {
  return formatPeakReading(current, peak).reading;
}

export function formatWattHoursOfPeak(current: number, peak: number): string {
  return formatWattsOfPeak(current, peak).replace(/W/g, "Wh");
}

export function formatSummaryPercent(fraction: number): string {
  const text = formatSummaryNumber(fraction * 100) + "%";
  return fraction < 1 && text === "100%" ? "<100%" : text;
}

/** A facility's size: energy capacity for storage, rated output for a generator. */
export function formatFacilitySize(facility: {
  peakW: number;
  peakWh?: number;
}): string {
  return facility.peakWh !== undefined
    ? formatSummaryWattHours(facility.peakWh)
    : formatSummaryWatts(facility.peakW);
}

/** Preserve point differences when comparing ranked entries or a challenge target. */
export function formatRankedScore(score: number): string {
  return formatDecimalNumber(score);
}

/** A compact game score. Ranks and score comparisons use the underlying values. */
export function formatScore(score: number): string {
  return formatCount(score, 2);
}

export function formatCustomerCount(value: number): string {
  return customerCount(value, 2);
}
