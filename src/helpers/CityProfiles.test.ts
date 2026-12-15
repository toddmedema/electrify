import { ACROSS_THE_VALLEY_MARKET } from "../data/UtilityExpansion";
import type { UtilityId } from "../Types";
import { cityCustomerCount, cityProfile } from "./CityProfiles";
import { marketUtilities } from "./UtilityMarket";

/** A Valley run: profiles come from the scenario's utility market and the run seed. */
const valley = (seed: number) => ({ seed, scenarioId: 116 });

const cityIds: UtilityId[] = [
  "champlain",
  "valley-electric",
  "ridge-electric",
  "vergennes-electric",
  "waterbury-light-power",
];
it.each(cityIds)(
  "derives a mixed city %s reproducibly from seed and identity",
  (id) => {
    const profile = cityProfile(valley(188), id)!;
    // Calling other cities and seeds must never advance a hidden random stream.
    cityProfile(valley(789), "middlebury-municipal-light");
    expect(cityProfile(valley(188), id)).toEqual(profile);
    expect(cityProfile(valley(189), id)!.energyShares).not.toEqual(
      profile.energyShares,
    );
    expect(
      Object.values(profile.energyShares).every((share) => share > 0),
    ).toBe(true);
    expect(
      Object.values(profile.energyShares).reduce(
        (sum, share) => sum + share,
        0,
      ),
    ).toBeCloseTo(1, 14);
    expect(profile.customers).toBe(cityCustomerCount(valley(188), id));
  },
);
it("varies nearby mixed cities independently, including equal-sized cities", () => {
  expect(
    cityProfile(valley(188), "vergennes-electric")!.energyShares,
  ).not.toEqual(cityProfile(valley(188), "bristol-power")!.energyShares);
  expect(
    cityProfile(valley(188), "waterbury-light-power")!.energyShares,
  ).not.toEqual(
    cityProfile(valley(188), "middlebury-municipal-light")!.energyShares,
  );
});
it("gives the three visible size tiers increasing account counts and aggregate load", () => {
  const profiles = [
    "waterbury-light-power",
    "vergennes-electric",
    "ridge-electric",
  ].map((id) => cityProfile(valley(188), id)!);
  expect(profiles.map(({ size }) => size)).toEqual([
    "small",
    "medium",
    "large",
  ]);
  for (let index = 1; index < profiles.length; index++) {
    const before = profiles[index - 1],
      after = profiles[index];
    expect(after.customers).toBeGreaterThan(before.customers);
    expect(after.customers * after.demandScale).toBeGreaterThan(
      before.customers * before.demandScale,
    );
  }
  expect(profiles.map(({ customers }) => customers)).toEqual([
    400, 16000, 50000,
  ]);
});
it.each(
  marketUtilities(ACROSS_THE_VALLEY_MARKET).filter(({ entitlements }) =>
    Boolean(entitlements.length),
  ),
)("retains $id customer and aggregate demand calibration", (area) => {
  expect(["champlain", "valley-electric", "ridge-electric"]).toContain(area.id);
  const profile = cityProfile(valley(188), area.id)!;
  expect(profile.customers).toBe(area.customers);
  expect(profile.demandScale).toBe(area.demandScale);
  expect(profile.demandShapeExponent).toBe(area.demandShapeExponent);
  for (const sector of ["Residential", "Commercial", "Industrial"] as const) {
    expect(profile.energyShares[sector]).toBeGreaterThan(
      area.energyShares[sector] * 0.8,
    );
    expect(profile.energyShares[sector]).toBeLessThan(
      area.energyShares[sector] * 1.25,
    );
  }
});
it("has no profile for places outside the scenario's market", () => {
  expect(cityProfile(valley(188), "green-uplands")).toBeUndefined();
  expect(cityProfile({ seed: 188, scenarioId: 100 }, "champlain")).toBe(
    undefined,
  );
});
