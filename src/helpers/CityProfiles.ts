import type {
  CitySizeType,
  GameType,
  UtilityEnergySharesType,
  UtilityId,
} from "../Types";
import { randomAt, RANDOM_STREAM } from "./Math";
import { marketUtility, acquisitionMarketFor } from "./UtilityMarket";

export interface CityProfile {
  id: UtilityId;
  size: CitySizeType;
  customers: number;
  demandScale: number;
  demandShapeExponent: number;
  energyShares: UtilityEnergySharesType;
}

type ProfileGame = Pick<GameType, "seed" | "scenarioId" | "customScenario">;

/** Account counts are retained economic identities, including historical purchase receipts. */
export function cityCustomerCount(game: ProfileGame, id: UtilityId): number {
  return marketUtility(acquisitionMarketFor(game), id)?.customers ?? 0;
}
export function citySizeForCustomers(customers: number): CitySizeType {
  return customers < 8000 ? "small" : customers < 50000 ? "medium" : "large";
}

/** One address per city, independent of discovery, purchase order and the weather streams. */
function cityMixIndex(id: UtilityId): number {
  let hash = 2166136261;
  for (const character of `city-mix-v1:${id}`)
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return hash >>> 0;
}

function mixedEnergyShares(
  seed: number,
  id: UtilityId,
  base: UtilityEnergySharesType,
  variation: number,
): UtilityEnergySharesType {
  const index = cityMixIndex(id);
  const weight = (value: number, offset: number) =>
    value *
    (1 -
      variation +
      2 * variation * randomAt(seed, RANDOM_STREAM.cityMix, index + offset));
  const residential = weight(base.Residential, 0);
  const commercial = weight(base.Commercial, 1);
  const industrial = weight(base.Industrial, 2);
  const total = residential + commercial + industrial;
  const Residential = residential / total;
  const Commercial = commercial / total;
  return { Residential, Commercial, Industrial: 1 - Residential - Commercial };
}

/** Shared by public inspection and the company demand owner. Utilities retain calibrated totals,
 * with a seeded sector mix for each city.
 */
export function cityProfile(
  game: ProfileGame,
  id: UtilityId,
): CityProfile | undefined {
  const utility = marketUtility(acquisitionMarketFor(game), id);
  if (!utility) return undefined;
  const { customers, demandScale, demandShapeExponent, energyShares } = utility;
  return {
    id,
    size: citySizeForCustomers(customers),
    customers,
    demandScale,
    demandShapeExponent,
    energyShares: mixedEnergyShares(
      game.seed,
      id,
      energyShares,
      utility.energyMixVariation ?? 0.1,
    ),
  };
}
