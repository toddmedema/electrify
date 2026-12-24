/** Prices and rates for the years before the recorded series. They follow the calendar alone,
 * so any scenario reaching back that far reads them. */
import type { FuelPricesType } from "../Types";

/**
 * Simulation assumptions, not a reconstructed nineteenth-century price index. Before the BLS
 * series begins in 1913 we hold its opening level flat. Later anchors are annual CPI-U (BLS,
 * 1982–84=100); intervening years are interpolated. No recorded 1975+ economy row is replaced.
 * https://www.bls.gov/regions/mid-atlantic/data/ConsumerPriceIndexAnnualandSemiAnnual_Table.htm
 */
const EARLY_CPI: readonly (readonly [number, number])[] = [
  [1882, 9.9],
  [1913, 9.9],
  [1917, 12.8],
  [1920, 20],
  [1922, 16.8],
  [1929, 17.1],
  [1933, 13],
  [1940, 14],
  [1942, 16.3],
  [1945, 18],
  [1950, 24.1],
  [1955, 26.8],
  [1960, 29.6],
  [1962, 30.2],
  [1965, 31.5],
  [1970, 38.8],
  [1973, 44.4],
  [1974, 49.3],
  [1975, 53.8],
];

function interpolate(
  anchors: readonly (readonly [number, number])[],
  year: number,
): number {
  if (year <= anchors[0][0]) return anchors[0][1];
  for (let i = 1; i < anchors.length; i++) {
    const [end, value] = anchors[i];
    if (year <= end) {
      const [start, previous] = anchors[i - 1];
      return previous + ((year - start) / (end - start)) * (value - previous);
    }
  }
  return anchors[anchors.length - 1][1];
}

export function legacyCpi(year: number): number {
  return interpolate(EARLY_CPI, year);
}

/** Modeled annual rates: a fixed 6% borrowing benchmark, with CPI-anchor price changes. */
export function legacyEconomy(year: number): {
  prime: number;
  inflation: number;
} {
  return {
    prime: 0.06,
    inflation: legacyCpi(year + 1) / legacyCpi(year) - 1,
  };
}

/**
 * Pre-receipts fuel proxy: carry the first loaded 1975 nominal quote back with the modeled CPI.
 * Oil's 1973–74 transition is a deliberately authored shock, not recovered monthly receipts.
 * The 1979 and 2000–01 rises remain solely in the unchanged recorded series.
 */
export function legacyFuelPrices(
  year: number,
  month: number,
  reference: FuelPricesType,
): FuelPricesType {
  const scale = legacyCpi(year) / legacyCpi(1975);
  const oilTransition =
    year < 1973 ? 0.45 : year === 1973 ? (month < 10 ? 0.45 : 0.75) : 1;
  return Object.freeze({
    Coal: reference.Coal * scale,
    "Natural Gas": reference["Natural Gas"] * scale,
    Oil: reference.Oil * scale * oilTransition,
    Uranium: reference.Uranium * scale,
    Biomass: reference.Biomass * scale,
  });
}
