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

// Compare the quantities players see. The ungrouped decimal returned by
// formatWattsInUnit can carry across a unit boundary (1000MW and 1GW).
function wattLabel(
  value: number,
  unit = getWattUnit(value),
  digits: 2 | 3 = 3,
  decimals = 1,
) {
  const text = formatWattsInUnit(value, unit, decimals, digits);
  const number = text.slice(0, -unit.suffix.length - 1);
  return { text, number, watts: Number(number) * unit.divisor, unit };
}

/** All three numbers in a derated row must use the same precision. */
export function formatLimitedOutput(
  current: number,
  rated: number,
  limit: number,
) {
  const amount = Math.abs(current);
  const labels = (digits: 2 | 3) => {
    const unitFor = digits === 3 ? getWattUnit : getSummaryWattUnit;
    const unit = unitFor(rated);
    return {
      output: wattLabel(
        amount,
        amount === 0 ? unit : unitFor(amount),
        digits,
        3,
      ),
      nameplate: wattLabel(rated, unit, digits, 3),
      available: wattLabel(limit, unit, digits, 3),
    };
  };
  const summary = labels(2);
  const { output, nameplate, available } =
    summary.nameplate.watts === summary.available.watts ||
    (amount !== limit && summary.output.watts === summary.available.watts)
      ? labels(3)
      : summary;
  const derated = limit < rated && available.watts === nameplate.watts;
  const qualifier =
    amount !== limit && output.watts === available.watts
      ? amount < limit
        ? "<"
        : ">"
      : derated && amount < rated && output.watts === nameplate.watts
        ? "<"
        : "";
  return {
    output:
      qualifier +
      (output.unit.divisor === nameplate.unit.divisor
        ? output.number
        : output.text),
    nameplate: nameplate.number,
    available: (derated ? "<" : "") + available.text,
  };
}

/** Use extra precision only when rounding would turn a partial reading into a full one.
 * Even the detailed formatter rounds whole MW, so keep the direction of any remaining gap. */
export function formatPeakReading(current: number, peak: number) {
  const amount = Math.abs(current);
  let value = wattLabel(roundToSignificantDigits(amount, 2));
  let limit = wattLabel(roundToSignificantDigits(peak, 2));
  if (amount !== peak && value.watts === limit.watts) {
    value = wattLabel(amount);
    limit = wattLabel(peak);
    if (value.watts === limit.watts) {
      const below = amount < peak;
      const maximum = formatSummaryWatts(peak);
      return {
        reading: `${below ? "<" : ">"}100% of ${maximum}`,
        spoken: `${below ? "less" : "more"} than 100% of ${maximum}`,
        qualified: true,
      };
    }
  }
  const shared = amount === 0 || value.unit.divisor === limit.unit.divisor;
  return {
    reading: `${shared ? value.number : value.text}/${limit.text}`,
    spoken: `${value.text} of ${limit.text}`,
    qualified: false,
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
