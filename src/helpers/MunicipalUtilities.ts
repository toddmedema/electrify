import type { GameType, UtilityMarketType } from "../Types";
import { LEGACY_CAMPAIGN_ID } from "../data/LegacyCampaign";
import { getStartingCustomers } from "../data/LocationProfiles";
import { getScenario } from "../data/Scenarios";
import { CUSTOMER_MARKET_MULTIPLIER } from "./Customers";
import { neighborCities } from "./NeighborCities";

// Rounded residents per service account, using household size as a proxy.
// UN DESA, Household Size and Composition Around the World 2019, section II.
// https://www.un.org/development/desa/pd/sites/www.un.org.development.desa.pd/files/files/documents/2020/Jan/un_2019_household_size_and_composition.pdf
const residentsPerAccount: Record<string, number> = {
  "North America": 2.5,
  Europe: 2.5,
  Oceania: 2.5,
  "South America": 3.5,
  "East Asia": 3,
  "Southeast Asia": 4,
  "South Asia": 4.5,
  "Central Asia": 4.5,
  Caucasus: 3.5,
  "Middle East": 4.5,
  Africa: 5,
};

type MarketGame = Pick<GameType, "scenarioId" | "customScenario"> &
  Partial<
    Pick<
      GameType,
      | "location"
      | "municipalUtilities"
      | "startingYear"
      | "startingDemandScale"
      | "demandShapeExponent"
      | "campaign"
    >
  >;

const markets = new WeakMap<
  GameType["location"],
  { key: string; market: UtilityMarketType }
>();

/**
 * Distribution-only utilities. The company buys the network and has to supply
 * the new accounts itself. Listing prices and upkeep are game assumptions in
 * opening dollars, scaled down from the integrated Across the Valley utilities.
 */
export function municipalMarket(
  game: MarketGame,
): UtilityMarketType | undefined {
  const { location, startingYear, municipalUtilities } = game;
  if (!municipalUtilities || !location || !startingYear) return;
  const scenario = game.campaign
    ? getScenario(LEGACY_CAMPAIGN_ID)
    : (game.customScenario ?? getScenario(game.scenarioId));
  const customers =
    scenario?.startingCustomers ?? getStartingCustomers(location);
  const demandScale = game.startingDemandScale ?? 1;
  const demandShapeExponent = game.demandShapeExponent ?? 1;
  const key = [
    startingYear,
    customers,
    demandScale,
    demandShapeExponent,
    municipalUtilities,
  ].join(":");
  const cached = markets.get(location);
  if (cached?.key === key) return cached.market;
  const cities = neighborCities(location).filter(
    (city) =>
      municipalUtilities === true || !municipalUtilities.includes(city.id),
  );
  if (!cities.length) return;

  const home = {
    id: "municipal-home",
    name: location.name,
    customers,
    addressablePool: customers * CUSTOMER_MARKET_MULTIPLIER,
    energyShares: { Residential: 0.35, Commercial: 0.4, Industrial: 0.25 },
    demandScale,
    demandShapeExponent,
    annualNetworkOM: 0,
    sourceInterfaceW: 0,
    corridorId: "",
    entitlements: [],
  };
  const residents = residentsPerAccount[location.region ?? ""] ?? 3.5;
  const market: UtilityMarketType = {
    priceYear: startingYear,
    contractEndYear: startingYear,
    marketId: "",
    home,
    agreementBlocks: [],
    competitors: cities.map(({ id, town, lat, long, population }) => {
      const accounts = Math.max(1, Math.round(population / residents));
      return {
        ...home,
        id,
        town,
        lat,
        long,
        name: town + " Municipal Electric",
        customers: accounts,
        addressablePool: accounts * CUSTOMER_MARKET_MULTIPLIER,
        equityPrice: accounts * 1600,
        assumedDebt: accounts * 800,
        fee: accounts * 20,
        annualNetworkOM: accounts * 160,
        facilities: [],
      };
    }),
  };
  markets.set(location, { key, market });
  return market;
}
