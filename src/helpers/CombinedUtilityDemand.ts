import { cityProfile, type CityProfile } from "./CityProfiles";
import type { GameType, UtilityEnergySharesType } from "../Types";
import { acquisitionMarketFor, utilityMarketFor } from "./UtilityMarket";

export interface CombinedUtilityDemandProfile {
  demandScale: number;
  demandShapeExponent: number;
  energyShares: UtilityEnergySharesType;
}

type DemandGame = Pick<
  GameType,
  "utilityExpansion" | "seed" | "scenarioId" | "customScenario"
> &
  Partial<Pick<GameType, "date">>;

/** The home utility and every seller acquired by `minute`, as seeded city profiles. */
export function ownedUtilityProfiles(
  game: DemandGame,
  minute = Infinity,
): CityProfile[] {
  if (!game.utilityExpansion && !utilityMarketFor(game)) return [];
  const market = acquisitionMarketFor(game);
  if (!market) return [];
  const owned = new Set(
    game.utilityExpansion?.acquisitions
      .filter((receipt) => receipt.minute <= minute)
      .map(({ targetId }) => targetId),
  );
  return [market.home, ...market.competitors]
    .filter(({ id }) => id === market.home.id || owned.has(id))
    .flatMap(({ id }) => {
      const profile = cityProfile(game, id);
      return profile ? [profile] : [];
    });
}

/**
 * One company's demand composition, derived from the run seed and acquired city identities.
 * Customer counts weight the authored per-account scale and shape exponent; sector shares use
 * customer × scale weights so a higher-load package contributes its share of electricity use.
 * The single evolving customer count and home weather are applied by the demand owner.
 */
export function combinedUtilityDemandProfile(
  game: DemandGame,
): CombinedUtilityDemandProfile {
  const definitions = ownedUtilityProfiles(game);
  if (definitions.length === 1) {
    const { demandScale, demandShapeExponent, energyShares } = definitions[0];
    return { demandScale, demandShapeExponent, energyShares };
  }
  const customers = definitions.reduce((sum, area) => sum + area.customers, 0);
  const loadWeight = definitions.reduce(
    (sum, area) => sum + area.customers * area.demandScale,
    0,
  );
  const sector = (name: keyof UtilityEnergySharesType) =>
    definitions.reduce(
      (sum, area) =>
        sum + area.customers * area.demandScale * area.energyShares[name],
      0,
    ) / loadWeight;
  return {
    demandScale: loadWeight / customers,
    demandShapeExponent:
      definitions.reduce(
        (sum, area) => sum + area.customers * area.demandShapeExponent,
        0,
      ) / customers,
    energyShares: {
      Residential: sector("Residential"),
      Commercial: sector("Commercial"),
      Industrial: sector("Industrial"),
    },
  };
}

/** Allocate actual sector demand to one owned city by its customer and load weights. */
export function ownedCityDemandByType<T extends Record<string, number>>(
  game: DemandGame,
  demandByType: T,
  minute: number,
  id: string,
): T {
  const areas = ownedUtilityProfiles(game, minute);
  // Without a market the company serves one city: its own.
  if (!areas.length) return demandByType;
  const area = areas.find((entry) => entry.id === id);
  return Object.fromEntries(
    Object.entries(demandByType).map(([sector, load]) => {
      const key =
        sector === "Residential" ||
        sector === "Commercial" ||
        sector === "Industrial"
          ? sector
          : undefined;
      const weight = (entry: CityProfile) =>
        entry.customers *
        entry.demandScale *
        (key ? entry.energyShares[key] : 1);
      const total = areas.reduce((sum, entry) => sum + weight(entry), 0);
      return [
        sector,
        area && total > 0 ? (Math.max(0, load) * weight(area)) / total : 0,
      ];
    }),
  ) as T;
}
