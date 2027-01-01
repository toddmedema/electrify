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
  formatWattHoursOfPeak as wattHoursOfPeak,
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

/** Round display values first so the shared formatter selects the right unit at 995 MW. */
export function formatWattsOfPeak(current: number, peak: number): string {
  return wattsOfPeak(
    roundToSignificantDigits(current, 2),
    roundToSignificantDigits(peak, 2),
  );
}

export function formatWattHoursOfPeak(current: number, peak: number): string {
  return wattHoursOfPeak(
    roundToSignificantDigits(current, 2),
    roundToSignificantDigits(peak, 2),
  );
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
