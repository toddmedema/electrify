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

// Fleet shares the rated unit after the struck nameplate. The exchange shows
// three independent readings, each of which needs its own unit.
function powerLimits(
  current: number,
  rated: number,
  limit: number,
  shared: boolean,
) {
  const amount = Math.abs(current);
  const labels = (digits: 2 | 3) => {
    const unitFor = digits === 3 ? getWattUnit : getSummaryWattUnit;
    const unit = unitFor(rated);
    const available = wattLabel(
      limit,
      shared ? unit : unitFor(limit),
      digits,
      3,
    );
    return {
      output: wattLabel(
        amount,
        shared && amount === 0 ? unit : unitFor(amount),
        digits,
        3,
      ),
      nameplate: wattLabel(rated, unit, digits, 3),
      available,
    };
  };
  let { output, nameplate, available } = labels(2);
  const hitsLimit = () => amount !== limit && output.watts === available.watts;
  const hitsRating = () =>
    limit !== rated && available.watts === nameplate.watts;
  if (hitsLimit() || hitsRating() || (limit > 0 && !available.watts)) {
    ({ output, nameplate, available } = labels(3));
  }
  if (limit > 0 && !available.watts)
    available = wattLabel(limit, getWattUnit(limit), 3, 3);

  // A raw 196.7 exceeds a 196.588 limit, but neither is above 197.
  // If the bound itself rounded, expose the fractional amounts first.
  if (
    (hitsLimit() && limit !== available.watts) ||
    (hitsRating() && rated !== nameplate.watts)
  ) {
    const precise = (value: number, { unit }: ReturnType<typeof wattLabel>) => {
      const number = formatDecimalNumber(value / unit.divisor, {
        digits: 3,
        trim: true,
        group: false,
      });
      return {
        number,
        text: number + unit.suffix + "W",
        unit,
        watts: Number(number) * unit.divisor,
      };
    };
    output = precise(amount, output);
    nameplate = precise(rated, nameplate);
    available = precise(limit, available);
  }
  const qualifier = (value: number, displayed: number) =>
    value < displayed ? "<" : value > displayed ? ">" : "";
  const cap =
    hitsRating() || (limit > 0 && !available.watts)
      ? qualifier(limit, available.watts)
      : "";
  const flow =
    hitsLimit() || (cap && output.watts === nameplate.watts)
      ? qualifier(amount, output.watts)
      : "";
  const sameUnit = available.unit.divisor === nameplate.unit.divisor;
  return {
    output:
      flow +
      (shared && sameUnit && output.unit.divisor === nameplate.unit.divisor
        ? output.number
        : output.text),
    nameplate: shared && sameUnit ? nameplate.number : nameplate.text,
    available: cap + available.text,
  };
}

export function formatLimitedOutput(
  current: number,
  rated: number,
  limit: number,
) {
  return powerLimits(current, rated, limit, true);
}

export function formatExchangePower(
  flow: number,
  available: number,
  nameplate: number,
) {
  return powerLimits(flow, nameplate, available, false);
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
