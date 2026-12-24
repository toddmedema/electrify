import {
  DEFAULT_BUILD_SIZE,
  averageBuildSize,
  buildSliderBounds,
  sliderTickToW,
  wToSliderTick,
  wToSliderTickCeil,
  forecastOrderTick,
  buildSizeOptions,
  expansionSizeOptions,
  largestAffordableBuildSize,
} from "./BuildSizing";
import { FacilityOperatingType } from "../Types";
import { purchaseTerms } from "./Financials";

describe("size slider", () => {
  it("uses the smallest legal step covering forecast demand, capped by technology", () => {
    const order = (peakMW: number, minW = 1e6, maxW = 8e9) =>
      sliderTickToW(
        forecastOrderTick(
          { campaign: { peakMW }, timeline: [] },
          { minW, maxW },
        ),
      );
    expect(order(0.02, 50000, 500000)).toBe(50000);
    expect(order(0.072, 50000, 500000)).toBe(80000);
    expect(order(7, 50000, 5000000)).toBe(5000000);
    expect(order(1.2)).toBe(2000000);
    expect(order(2.1)).toBe(3000000);
    expect(order(7)).toBe(7000000);
    expect(order(8001)).toBe(8000000000);
    expect(order(NaN)).toBe(1000000);
  });
  it("includes exact caps and respects the minimum size", () => {
    expect(buildSizeOptions(0, 34, 4.5e6)).toEqual([1e6, 2e6, 3e6, 4e6, 4.5e6]);
    expect(buildSizeOptions(4, 37, 4e6)).toEqual([]);
  });

  it("offers positive historical sizes and an exact small hydro site limit", () => {
    expect(buildSizeOptions(-14, -5, 500000)).toEqual([
      50000, 60000, 70000, 80000, 90000, 100000, 200000, 300000, 400000, 500000,
    ]);
    expect(buildSizeOptions(-14, -2, 750000).at(-1)).toBe(750000);
  });

  it("handles downpayment boundaries, fixed costs and unaffordable minimums", () => {
    const sizes = buildSizeOptions(0, 4, 5e6);
    const quote = (size: number) => 2e6 + size;
    const cash = purchaseTerms(quote(3e6), true, 0).downpayment;
    expect(largestAffordableBuildSize(sizes, cash, quote)).toBe(3e6);
    expect(largestAffordableBuildSize(sizes, cash - 1, quote)).toBe(2e6);
    expect(largestAffordableBuildSize(sizes, 0, quote)).toBeUndefined();
    expect(largestAffordableBuildSize([], cash, quote)).toBeUndefined();
  });
  it("steps the leading digit and then the magnitude", () => {
    expect(sliderTickToW(0)).toBe(1e6);
    expect(sliderTickToW(8)).toBe(9e6);
    expect(sliderTickToW(9)).toBe(10e6);
    expect(sliderTickToW(10)).toBe(20e6);
  });

  it("round-trips every tick", () => {
    for (let tick = -14; tick <= 37; tick++) {
      expect(wToSliderTick(sliderTickToW(tick))).toBe(tick);
    }
  });

  it("rounds an exact size down to its tick", () => {
    expect(wToSliderTick(450e6)).toBe(wToSliderTick(400e6));
  });

  it("rounds up to the step at or above a size", () => {
    expect(wToSliderTickCeil(4e6)).toBe(3);
    expect(wToSliderTickCeil(4.5e6)).toBe(4);
    expect(wToSliderTickCeil(4.0001e6)).toBe(4);
    expect(wToSliderTickCeil(9.5e7)).toBe(18);
    expect(wToSliderTickCeil(0)).toBe(0);
    expect(wToSliderTickCeil(-5e6)).toBe(0);
  });
});

describe("buildSliderBounds", () => {
  const option = (available: boolean, maxSize: number, sites?: number) => ({
    available,
    maxSize,
    viableLocationsRemaining: sites,
  });

  it("reaches the largest technology while retaining the common shortcut threshold", () => {
    const bounds = buildSliderBounds({ minTick: 0, maxTick: 34 }, 0, [
      option(true, 6000e6),
      option(true, 8000e6),
      option(true, 50e6),
      option(true, 400e6, 50),
    ]);
    expect(bounds).toMatchObject({
      minTick: 0,
      maxTick: 34,
      sharedMaxTick: 13,
    });
  });

  it("counts a site-limited option while sites remain, even if the quote is too large", () => {
    const bounds = buildSliderBounds({ minTick: 0, maxTick: 34 }, 0, [
      option(false, 50e6, 13),
      option(true, 20e6),
    ]);
    expect(bounds).toMatchObject({
      minTick: 0,
      maxTick: 13,
      sharedMaxTick: 10,
    });
  });

  it("ignores exhausted site-limited options and options its era or board withholds", () => {
    const bounds = buildSliderBounds({ minTick: 0, maxTick: 34 }, 0, [
      option(false, 50e6, 0),
      option(false, 80e6),
      option(false, 0, 0),
    ]);
    expect(bounds).toMatchObject({ minTick: 0, maxTick: 34 });
  });

  it("floors the bottom at 1% of the current demand, rounded up", () => {
    const bounds = buildSliderBounds({ minTick: 0, maxTick: 34 }, 357.1e6, [
      option(true, 50e6),
    ]);
    expect(bounds).toMatchObject({ minTick: 3, maxTick: 13 });
    expect(sliderTickToW(3)).toBeGreaterThanOrEqual(357.1e6 * 0.01);
  });

  it("skips the demand floor without a demand and keeps the era's wider ends", () => {
    expect(
      buildSliderBounds({ minTick: -14, maxTick: -5 }, 0, [
        option(true, 0.75e6, 1),
      ]),
    ).toMatchObject({ minTick: -14, maxTick: -5 });
    expect(
      buildSliderBounds({ minTick: -14, maxTick: -5 }, 0.05e6, [
        option(true, 0.75e6, 1),
        option(false, 800e6, 4),
      ]),
    ).toMatchObject({ minTick: -14, maxTick: -5 });
  });

  it("collapses to the largest buildable size when the floor crosses the ceiling", () => {
    // 1% of 100 GW is 1 GW (tick 27); the final step is exactly 15 MW.
    const bounds = buildSliderBounds({ minTick: 20, maxTick: 30 }, 1e11, [
      option(true, 15e6),
    ]);
    expect(bounds).toMatchObject({ minTick: 10, maxTick: 10 });
    expect(bounds.sizeAt(bounds.minTick)).toBe(15e6);
  });

  it("reaches pumped hydro above the battery limit", () => {
    const bounds = buildSliderBounds({ minTick: 4, maxTick: 37 }, 357.1e6, [
      option(true, 282.8e6),
      option(true, 20000e6, 51),
    ]);
    expect(bounds).toMatchObject({
      minTick: 4,
      maxTick: 37,
      sharedMaxTick: 19,
    });
  });
});

describe("expansionSizeOptions", () => {
  const megawatts = (current: number, maximum: number) =>
    expansionSizeOptions(current * 1e6, maximum * 1e6).map(
      (size) => size / 1e6,
    );

  it("starts one build-slider step above the current size", () => {
    expect(megawatts(60, 300)).toEqual([70, 80, 90, 100, 200, 300]);
    expect(megawatts(65, 90)).toEqual([70, 80, 90]);
    expect(megawatts(9, 30)).toEqual([10, 20, 30]);
    expect(megawatts(1000, 3000)).toEqual([2000, 3000]);
  });

  it("ends at the exact limit, even when it is the only size left", () => {
    expect(megawatts(150, 420)).toEqual([200, 300, 400, 420]);
    expect(megawatts(80, 85)).toEqual([85]);
    expect(expansionSizeOptions(50000, 75000)).toEqual([60000, 70000, 75000]);
  });

  it("offers nothing without room to grow", () => {
    expect(megawatts(80, 80)).toEqual([]);
    expect(megawatts(80, 70)).toEqual([]);
  });

  it("ignores float noise just under a step or a power of ten", () => {
    expect(expansionSizeOptions(70e6 - 1e-8, 90e6)).toEqual([80e6, 90e6]);
    expect(expansionSizeOptions(1e9 - 1e-7, 2e9)).toEqual([2e9]);
  });
});

describe("averageBuildSize", () => {
  const facility = (
    id: number,
    peakW: number,
    peakWh?: number,
  ): FacilityOperatingType =>
    ({ id, peakW, peakWh }) as unknown as FacilityOperatingType;

  it("averages all facilities of the requested kind", () => {
    const fleet = [
      facility(1, 100e6),
      facility(3, 50e6, 200e6),
      facility(2, 300e6),
      facility(4, 20e6, 80e6),
    ];
    expect(averageBuildSize(fleet, false)).toBe(200e6);
    expect(averageBuildSize(fleet, true)).toBe(140e6);
  });

  it("scales a first storage project to four hours of average generator output", () => {
    expect(averageBuildSize([facility(1, 100e6)], true)).toBe(400e6);
    expect(averageBuildSize([], false)).toBe(DEFAULT_BUILD_SIZE);
  });
});

it("ignores zero and invalid sizes in the starting average", () => {
  const facilities = [0, NaN, 200e6].map(
    (peakW, id) => ({ id, peakW }) as FacilityOperatingType,
  );
  expect(averageBuildSize(facilities, false)).toBe(200e6);
});
