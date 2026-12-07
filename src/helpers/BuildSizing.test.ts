import {
  DEFAULT_BUILD_SIZE,
  averageBuildSize,
  sliderTickToW,
  wToSliderTick,
  buildSizeOptions,
  largestAffordableBuildSize,
} from "./BuildSizing";
import { FacilityOperatingType } from "../Types";
import { purchaseTerms } from "./Financials";

describe("size slider", () => {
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
