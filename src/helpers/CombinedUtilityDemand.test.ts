import { cityProfile } from "./CityProfiles";
import { ACROSS_THE_VALLEY_MARKET } from "../data/UtilityExpansion";
import { GameType, UtilityId } from "../Types";
import { combinedUtilityDemandProfile } from "./CombinedUtilityDemand";
import { marketUtility } from "./UtilityMarket";

const area = (id: UtilityId) => marketUtility(ACROSS_THE_VALLEY_MARKET, id)!;
const run = { seed: 188, scenarioId: 116 };

function ownership(
  ...targets: UtilityId[]
): Pick<GameType, "utilityExpansion" | "seed" | "scenarioId"> {
  return {
    ...run,
    utilityExpansion: {
      networkAssets: [],
      loans: [],
      acquisitions: targets.map((targetId, index) => ({
        targetId,
        minute: index * 1440,
        financed: true,
        transferredCustomers: area(targetId).customers,
      })),
    },
  };
}

it("uses the seeded Champlain profile before a purchase while retaining calibrated scale", () => {
  expect(combinedUtilityDemandProfile(run)).toEqual({
    demandScale: area("champlain").demandScale,
    demandShapeExponent: area("champlain").demandShapeExponent,
    energyShares: cityProfile(run, "champlain")!.energyShares,
  });
});

it("combines acquired package profiles into one customer-weighted composition", () => {
  const profile = combinedUtilityDemandProfile(ownership("valley-electric"));
  const home = cityProfile(run, "champlain")!,
    target = cityProfile(run, "valley-electric")!;
  expect(profile.demandScale).toBe(
    (home.customers * home.demandScale +
      target.customers * target.demandScale) /
      (home.customers + target.customers),
  );
  expect(profile.demandShapeExponent).toBe(
    (home.customers * home.demandShapeExponent +
      target.customers * target.demandShapeExponent) /
      (home.customers + target.customers),
  );
  expect(
    Object.values(profile.energyShares).reduce((sum, value) => sum + value, 0),
  ).toBeCloseTo(1, 14);
  expect(profile.energyShares.Residential).toBeGreaterThan(
    home.energyShares.Residential,
  );
});

it("derives composition from identities, independently of purchase order, dates or transferred counts", () => {
  const first = ownership("valley-electric", "ridge-electric");
  const reversed = ownership("ridge-electric", "valley-electric");
  reversed.utilityExpansion!.acquisitions[0].transferredCustomers *= 2;
  reversed.utilityExpansion!.acquisitions[1].minute += 5000;
  expect(combinedUtilityDemandProfile(first)).toEqual(
    combinedUtilityDemandProfile(reversed),
  );
  expect(
    combinedUtilityDemandProfile(ownership("ridge-electric", "ridge-electric")),
  ).toEqual(combinedUtilityDemandProfile(ownership("ridge-electric")));
});

it("lets Ridge's industrial composition make the merged mix steadier", () => {
  const profile = combinedUtilityDemandProfile(ownership("ridge-electric"));
  expect(profile.energyShares.Industrial).toBeGreaterThan(
    cityProfile(run, "champlain")!.energyShares.Industrial,
  );
});
