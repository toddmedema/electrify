import type {
  GameType,
  FuelNameType,
  ScenarioFacilityType,
  UtilityMarketType,
} from "../Types";
import { getDataCenterPowerMix } from "../data/DataCenterPowerMix";
import { generatorMaxPeakW } from "../data/FacilityCapacity";
import { getStartingFacilityAge } from "../data/StartingFacilityAges";
import { isLegacyEraGame } from "../data/LegacyEra";
import { getDateFromMinute } from "./DateTime";
import { randomAt, RANDOM_STREAM, roundToSignificantDigits } from "./Math";
import {
  LEGACY_CAMPAIGN_ID,
  isLegacyCampaignScenario,
} from "../data/LegacyCampaign";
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
      | "seed"
      | "municipalUtilities"
      | "utilityExpansion"
      | "startingYear"
      | "startingDemandScale"
      | "demandShapeExponent"
      | "campaign"
    >
  >;

const markets = new WeakMap<
  GameType["location"],
  { key: string; market: UtilityMarketType; available: UtilityMarketType }
>();

/** Compact representative fleets use the same regional capacity mix and technology
 * size limits as opening fleets. They are modeled assets, not claims about real ownership.
 * Avoid allocating a city's shared named water resources to every neighboring seller.
 */
function municipalFleet(
  game: MarketGame,
  location: NonNullable<MarketGame["location"]>,
  startingYear: number,
  id: string,
  accounts: number,
  demandScale: number,
): ScenarioFacilityType[] {
  const context = {
    scenarioId: game.scenarioId,
    customScenario: undefined,
    date: getDateFromMinute(0, startingYear),
    utilityExpansion: undefined,
  };
  const legacy = isLegacyEraGame(context);
  const capacity = accounts * demandScale * 900;
  const shares = getDataCenterPowerMix(location, startingYear).shares;
  type Choice = { name: string; fuel: FuelNameType; firstYear: number };
  const choices: Choice[] = [
    { name: "Coal", fuel: "Coal", firstYear: 1882 },
    {
      name:
        startingYear >= 1990 && capacity >= 20e6
          ? "Natural Gas CC"
          : "Natural Gas Peaker",
      fuel: "Natural Gas",
      firstYear:
        startingYear >= 1990 && capacity >= 20e6 ? 1990 : legacy ? 1950 : 1941,
    },
    { name: "Oil", fuel: "Oil", firstYear: legacy ? 1942 : 1882 },
    { name: "Biomass", fuel: "Biomass", firstYear: legacy ? 1982 : 1882 },
    { name: "Wind", fuel: "Wind", firstYear: legacy ? 1982 : 1942 },
    { name: "Solar", fuel: "Sun", firstYear: 1983 },
  ];
  const viable = choices.filter(
    ({ name, firstYear }) =>
      startingYear >= firstYear &&
      !(name === "Coal" && legacy && startingYear >= 1942) &&
      !(name === "Coal" && startingYear >= 1942 && capacity < 50e6) &&
      !(name === "Biomass" && capacity < 10e6),
  );
  const address = Number(id.slice(4));
  const pick = (pool: Choice[], slot: number) => {
    const weight = (candidate: Choice) => shares[candidate.fuel] ?? 0;
    const total = pool.reduce((sum, candidate) => sum + weight(candidate), 0);
    let draw =
      randomAt(
        game.seed ?? 0,
        RANDOM_STREAM.municipalFleet,
        address * 4 + slot,
      ) * total;
    return (
      pool.find((candidate) => {
        draw -= weight(candidate);
        return draw < 0;
      }) ?? pool[0]
    );
  };
  const dispatchable = viable.filter(
    ({ fuel }) => fuel !== "Sun" && fuel !== "Wind",
  );
  // Prefer a representative dispatchable source; a renewable-heavy region
  // without observed thermal resources should not inherit a fabricated coal fleet.
  const lead = dispatchable.some(({ fuel }) => (shares[fuel] ?? 0) > 0)
    ? pick(dispatchable, 0)
    : viable.some(({ fuel }) => (shares[fuel] ?? 0) > 0)
      ? pick(viable, 0)
      : (viable.find(({ fuel }) => fuel === "Wind" || fuel === "Sun") ??
        pick(dispatchable, 0));
  if (!lead) return [];
  const alternate = viable.filter(
    ({ fuel }) => fuel !== lead.fuel && (shares[fuel] ?? 0) >= 0.05,
  );
  const second =
    capacity >= 50e6 && alternate.length ? pick(alternate, 1) : undefined;
  return [lead, ...(second ? [second] : [])].map(
    ({ name, fuel, firstYear }, slot) => {
      const requested = capacity * (second ? (slot ? 0.3 : 0.7) : 1);
      const max = generatorMaxPeakW(context, name);
      const peakW = Math.min(
        max,
        Math.max(1, roundToSignificantDigits(requested, 2)),
      );
      // Bound the representative age by the technology's arrival in this era.
      const age = Math.floor(
        Math.min(
          startingYear - firstYear,
          getStartingFacilityAge(location, fuel, startingYear, name).ageYears,
        ),
      );
      return {
        name,
        fuel,
        peakW,
        assetId: `${id}-plant-${slot}`,
        initialAgeYears: age,
      };
    },
  );
}

/** Municipal utilities share the scenario market's acquisition model and network accounting.
 * No fictional firm contracts or import rights transfer. */
export function municipalMarket(
  game: MarketGame,
): UtilityMarketType | undefined {
  return municipalSurvey(game)?.available;
}

/** Reserve future towns and their plants before the player can build on them. */
export function surveyedMunicipalMarket(game: MarketGame) {
  return municipalSurvey(game)?.market;
}

function municipalSurvey(game: MarketGame) {
  const { location, startingYear, municipalUtilities } = game;
  if (!municipalUtilities || !location || !startingYear) return;
  const scenario = game.campaign
    ? getScenario(LEGACY_CAMPAIGN_ID)
    : (game.customScenario ?? getScenario(game.scenarioId));
  const customers =
    scenario?.startingCustomers ?? getStartingCustomers(location);
  const demandScale = game.startingDemandScale ?? 1;
  const demandShapeExponent = game.demandShapeExponent ?? 1;
  // Save validation can ask for the market before checking acquisition shape.
  const acquired = Array.isArray(game.utilityExpansion?.acquisitions)
    ? game.utilityExpansion.acquisitions.map((a) => a?.targetId)
    : [];
  const key = [
    startingYear,
    customers,
    demandScale,
    demandShapeExponent,
    game.scenarioId,
    game.seed,
    municipalUtilities.excludedTownIds.join(","),
    acquired.join(","),
  ].join(":");
  const cached = markets.get(location);
  if (cached?.key === key) return cached;
  const cities = neighborCities(location).filter(
    (city) => !municipalUtilities.excludedTownIds.includes(city.id),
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
        equityPriceExcludesFleet: true,
        assumedDebt: accounts * 800,
        fee: accounts * 20,
        annualNetworkOM: accounts * 160,
        facilities: municipalFleet(
          game,
          location,
          startingYear,
          id,
          accounts,
          demandScale,
        ),
      };
    }),
  };
  let available = market;
  if (isLegacyCampaignScenario(game.scenarioId) && !game.customScenario) {
    // Add a neighbor alongside each new downtown parcel, then two when the
    // seven-tile city is full. The peninsula offers a land route at opening.
    const term = game.scenarioId - LEGACY_CAMPAIGN_ID;
    const count = 1 + term + Math.max(0, term - 6);
    const order = (city: (typeof cities)[number]) =>
      city.town === "Sunnyvale"
        ? 0
        : Math.max(
            Math.abs(city.q),
            Math.abs(city.r),
            Math.abs(city.q + city.r),
          );
    const active = new Set(
      cities
        .sort((a, b) => order(a) - order(b))
        .slice(0, count)
        .map((c) => c.id),
    );
    // Previously all towns were for sale from day one. Preserve purchases.
    for (const id of acquired) active.add(id);
    available = {
      ...market,
      competitors: market.competitors.filter((c) => active.has(c.id)),
    };
  }
  const survey = { key, market, available };
  markets.set(location, survey);
  return survey;
}
