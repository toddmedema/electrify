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
  return powerLabel(number, unit);
}

function powerLabel(number: string, unit: ReturnType<typeof getWattUnit>) {
  // Shift the decimal before parsing: 0.597 MW and 597 kW are the same label.
  const exponent = String(unit.divisor).length - 1;
  return {
    text: number + unit.suffix + "W",
    number,
    watts: exponent ? Number(number + "e" + exponent) : Number(number),
    unit,
  };
}

// Fleet can share a unit after the struck rating. First choose independently
// rounded readings, then share only if the displayed quantity is unchanged.
function powerLimits(
  current: number,
  rated: number,
  limit: number,
  shared: boolean,
) {
  const amount = Math.abs(current);
  const labels = (precision: 2 | 3 | "fractional") => {
    const unitFor = precision === 2 ? getSummaryWattUnit : getWattUnit;
    const label = (value: number, unit = unitFor(value)) => {
      const result =
        precision === "fractional"
          ? powerLabel(
              formatDecimalNumber(value / unit.divisor, {
                digits: 3,
                trim: true,
                group: false,
              }),
              unit,
            )
          : wattLabel(value, unit, precision, 3);
      // At the smallest unit there is no smaller suffix to fall back to.
      return unit.divisor === 1 && value > 0 && result.watts === 0
        ? powerLabel(String(value), unit)
        : result;
    };
    const output = label(amount);
    const nameplate = label(rated);
    const natural = label(limit);
    const candidate = shared ? label(limit, nameplate.unit) : natural;
    const canShare = shared && candidate.watts === natural.watts;
    const available = canShare ? candidate : natural;
    return { output, nameplate, available, canShare };
  };

  // With a precise reference we can qualify a tie (195.9 becomes <196).
  // A rounded reference such as 196.588 cannot justify calling 196.7 ">197".
  const needsDetail = (
    { output, available, nameplate }: ReturnType<typeof labels>,
    allowQualifier: boolean,
  ) => {
    const changed = (a: number, b: number, shown: number, bound: number) =>
      Math.sign(a - b) !== Math.sign(shown - bound) &&
      !(allowQualifier && b === bound && shown === bound);
    return (
      changed(amount, limit, output.watts, available.watts) ||
      changed(limit, rated, available.watts, nameplate.watts) ||
      changed(amount, rated, output.watts, nameplate.watts)
    );
  };
  let readings = labels(2);
  if ((shared && !readings.canShare) || needsDetail(readings, false)) {
    readings = labels(3);
    if (needsDetail(readings, true)) readings = labels("fractional");
  }

  const { output, available, nameplate, canShare } = readings;
  const short = (label: typeof output) =>
    canShare && (label.unit === nameplate.unit || label.watts === 0)
      ? label.number
      : label.text;
  // Only qualify a number when the reference really is that number. When
  // both limits round together, name the reference instead of saying <200 twice.
  const relative = (
    a: number,
    b: number,
    bound: typeof output,
    text: string,
    reference: string,
  ) =>
    b === bound.watts
      ? (a < b ? "<" : ">") + text
      : (a < b ? "Below " : "Above ") + reference;
  const capped = limit !== rated && available.watts === nameplate.watts;
  const capacity = capped
    ? relative(limit, rated, nameplate, nameplate.text, "rated")
    : available.text;
  let reading = short(output);
  if (amount === limit && capped) reading = capacity;
  else if (amount !== limit && output.watts === available.watts)
    reading = relative(amount, limit, available, short(available), "limit");
  else if (amount !== rated && output.watts === nameplate.watts)
    reading = relative(amount, rated, nameplate, short(nameplate), "rated");
  return {
    output: reading,
    nameplate:
      canShare && (!capped || rated === nameplate.watts)
        ? nameplate.number
        : nameplate.text,
    available: capacity,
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

// Compare every flow with the same displayed capacity. If summary rounding
// hides a difference, show the whole group at three significant digits.
function capacityReadings(capacity: number, ...flows: number[]) {
  const labels = (digits: 2 | 3) => {
    const label = (watts: number) =>
      digits === 2
        ? wattLabel(roundToSignificantDigits(watts, 2))
        : wattLabel(watts, getWattUnit(watts), 3, 3);
    const limit = label(capacity);
    const readings = flows.map((flow) => {
      const value = label(flow);
      const ambiguous =
        Math.sign(flow - capacity) !== Math.sign(value.watts - limit.watts);
      const relation = ambiguous
        ? flow < capacity
          ? "Below capacity"
          : "Above capacity"
        : undefined;
      return { value, relation };
    });
    return { limit, readings };
  };
  const summary = labels(2);
  return summary.readings.some(({ relation }) => relation)
    ? labels(3)
    : summary;
}

export function formatExchangeReadings(
  imported: number,
  exported: number,
  capacity: number,
) {
  const { limit, readings } = capacityReadings(capacity, imported, exported);
  const [imports, exports] = readings.map(
    ({ value, relation }) => relation ?? value.text,
  );
  return { imports, exports, capacity: limit.text };
}

export function formatPeakReading(current: number, peak: number) {
  const amount = Math.abs(current);
  const {
    limit,
    readings: [{ value, relation }],
  } = capacityReadings(peak, amount);
  if (relation) {
    // An inequality can cite the displayed capacity only when it is exact.
    if (limit.watts !== peak || peak === 0)
      return {
        reading: relation,
        spoken: relation.toLowerCase(),
        qualified: true,
      };
    const below = amount < peak;
    return {
      reading: `${below ? "<" : ">"}100% of ${limit.text}`,
      spoken: `${below ? "less" : "more"} than 100% of ${limit.text}`,
      qualified: true,
    };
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
