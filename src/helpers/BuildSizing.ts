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

/** The inverse of sliderTickToW, rounding up to the tick at or above the size. */
export function wToSliderTickCeil(w: number): number {
  if (w <= 0) return 0;
  const tick = wToSliderTick(w);
  // A size exactly on a step stays there; between steps it rounds up to the next one.
  return sliderTickToW(tick) >= w * (1 - 1e-9) ? tick : tick + 1;
}

export interface BuildSliderBounds {
  minTick: number;
  maxTick: number;
}

/**
 * Narrows a construction catalog's size range to what its menu can actually build. The top
 * uses either the shared limit or the largest available option, rounded down one step if needed. The
 * floor becomes 1% of the current demand, rounded up, so the slider neither offers a size no
 * technology in the menu can reach nor one the grid would not meaningfully use. An option
 * constrains the top while it can still be built at some size: a site-limited option counts
 * while any site remains (its "available" flag only describes the quote at the current slider
 * size), an uncapped one counts while its era, region, or board offers it, and a zero
 * maximum counts for nothing. The era's own bounds (when it has them) still win the wider
 * ends; if the two limits ever cross, the slider collapses to the largest buildable size.
 */
export function buildSliderBounds(
  bounds: BuildSliderBounds,
  demandW: number | undefined,
  options: readonly {
    /** True when a plant of the current slider size could be built. */
    available: boolean;
    /** The largest plant this option supports; zero when it supports none. */
    maxSize: number;
    /** Unbuilt sites for a site-limited option; undefined when geography doesn't cap it. */
    viableLocationsRemaining?: number;
  }[],
  ceiling: "shared" | "largest" = "shared",
): BuildSliderBounds {
  let minTick = bounds.minTick;
  let limit: number | undefined;
  const combine = ceiling === "largest" ? Math.max : Math.min;
  if (demandW && demandW > 0)
    minTick = Math.max(minTick, wToSliderTickCeil(demandW * 0.01));
  for (const option of options) {
    const buildable =
      option.viableLocationsRemaining === undefined
        ? option.available
        : option.viableLocationsRemaining > 0;
    if (!buildable || option.maxSize <= 0) continue;
    limit =
      limit === undefined ? option.maxSize : combine(limit, option.maxSize);
  }
  const maxTick =
    limit === undefined
      ? bounds.maxTick
      : Math.min(bounds.maxTick, wToSliderTick(limit));
  if (minTick > maxTick) minTick = maxTick;
  return { minTick, maxTick };
}

/**
 * Slider sizes up to the limit, plus the exact limit itself when it sits between steps.
 * The exact limit is offered even above the slider's top step: the shortcut may resize a
 * technology past the catalog's shared maximum, where only that option's size moves.
 */
export function buildSizeOptions(
  minTick: number,
  maxTick: number,
  limit: number,
): number[] {
  const sizes = Array.from({ length: maxTick - minTick + 1 }, (_, index) =>
    sliderTickToW(minTick + index),
  ).filter((size) => size <= limit);
  if (sizes.length && sizes[sizes.length - 1] !== limit) sizes.push(limit);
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
