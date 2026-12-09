import { FacilityOperatingType, isStorage } from "../Types";
import { pow } from "./Pow";
import { log10 } from "./Libm";
import { purchaseTerms } from "./Financials";

/** The size the catalog opens at when nothing of that kind has been built yet */
export const DEFAULT_BUILD_SIZE = 500000000;

/**
 * Each tick increments the leading digit and then its magnitude. Tick zero is 1 MW;
 * negative ticks use the same sequence for historical plants smaller than a megawatt.
 */
export function sliderTickToW(tick: number): number {
  const exponent = Math.floor(tick / 9) + 6;
  const frontNumber = (((tick % 9) + 9) % 9) + 1;
  return frontNumber * pow(10, exponent);
}

/** The inverse of sliderTickToW, rounding down to the tick at or below the size */
export function wToSliderTick(w: number): number {
  const exponent = Math.floor(log10(w)) - 6;
  const frontNumber = +w.toString().charAt(0);
  return frontNumber + exponent * 9 - 1;
}

/** Slider sizes plus the exact technology/site limit used by the catalog's resize shortcut. */
export function buildSizeOptions(
  minTick: number,
  maxTick: number,
  limit: number,
): number[] {
  const sizes = Array.from({ length: maxTick - minTick + 1 }, (_, index) =>
    sliderTickToW(minTick + index),
  ).filter((size) => size <= limit);
  if (
    sizes.length &&
    limit < sliderTickToW(maxTick) &&
    sizes[sizes.length - 1] !== limit
  )
    sizes.push(limit);
  return sizes;
}

/**
 * The sizes a capacity upgrade offers: each build-slider step above the current size, then the
 * exact technology or site limit. Empty when there is no room to grow.
 */
export function expansionSizeOptions(
  currentSize: number,
  maximum: number,
): number[] {
  // Float noise must not offer a step the plant already fills.
  const tolerance = currentSize * 1e-9;
  if (!(maximum - currentSize > tolerance)) return [];
  const sizes: number[] = [];
  // A decade early, in case log10 rounds a size just under a power of ten up to it.
  for (
    let tick = wToSliderTick(currentSize) - 9;
    sliderTickToW(tick) < maximum - tolerance;
    tick++
  ) {
    const size = sliderTickToW(tick);
    if (size > currentSize + tolerance) sizes.push(size);
  }
  sizes.push(maximum);
  return sizes;
}

/** Find the largest offered size whose upfront cost fits the player's cash. Quotes own costs. */
export function largestAffordableBuildSize(
  sizes: readonly number[],
  cash: number,
  buildCost: (size: number) => number,
  cashOnly = false,
): number | undefined {
  let low = 0;
  let high = sizes.length - 1;
  let affordable: number | undefined;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (
      purchaseTerms(buildCost(sizes[middle]), !cashOnly, 0).amountDue <= cash
    ) {
      affordable = sizes[middle];
      low = middle + 1;
    } else high = middle - 1;
  }
  return affordable;
}

/** Average installed capacity of this kind; the workspace remembers later slider choices. */
export function averageBuildSize(
  facilities: readonly FacilityOperatingType[],
  storage: boolean,
): number {
  const sizes = facilities
    .filter((facility) => isStorage(facility) === storage)
    .map((facility) => (isStorage(facility) ? facility.peakWh : facility.peakW))
    .filter((size) => Number.isFinite(size) && size > 0);
  if (sizes.length)
    return sizes.reduce((sum, size) => sum + size, 0) / sizes.length;
  // A first storage project holds four hours of an average generator's output, like a battery.
  if (storage && facilities.some((facility) => !isStorage(facility)))
    return averageBuildSize(facilities, false) * 4;
  return DEFAULT_BUILD_SIZE;
}
