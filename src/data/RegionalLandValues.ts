import type { LocationType } from "../Types";
import { pow } from "../helpers/Pow";
import inputs from "./RegionalLandInputs.json";

interface LandMarket {
  nominalIncome: number;
  realIncome: readonly number[];
}

interface LandLocation {
  lat: number;
  long: number;
  economy: string;
  region: string;
}

const economies: Readonly<Record<string, LandMarket | undefined>> =
  inputs.economies;
const locations: Readonly<Record<string, LandLocation | undefined>> =
  inputs.locations;

// Rounded model prices in 2023 USD per acre of developable urban land.
// The underlying observations and their scope are in docs/regional-land-values.md.
const URBAN_MARKET_PRICES: Readonly<Record<string, number | undefined>> = {
  Auckland: 2_000_000,
  Austin: 325_000,
  Bangkok: 450_000,
  Beijing: 950_000,
  Bengaluru: 850_000,
  BurlingtonVT: 125_000,
  Busan: 1_650_000,
  Cebu: 500_000,
  Chennai: 800_000,
  Davao: 450_000,
  Delhi: 850_000,
  Hanoi: 425_000,
  HNL: 1_650_000,
  HoChiMinhCity: 600_000,
  HongKong: 4_000_000,
  Hyderabad: 700_000,
  Jakarta: 750_000,
  Johannesburg: 250_000,
  KualaLumpur: 800_000,
  Kyiv: 200_000,
  LA: 1_000_000,
  London: 4_250_000,
  Lusaka: 250_000,
  Madrid: 350_000,
  Manassas: 950_000,
  Manchester: 500_000,
  Manila: 700_000,
  Melbourne: 1_800_000,
  Mumbai: 900_000,
  NewYork: 3_000_000,
  Osaka: 2_000_000,
  Paris: 1_750_000,
  Perth: 1_000_000,
  PIT: 135_000,
  Seoul: 4_000_000,
  SF: 2_000_000,
  Shanghai: 850_000,
  Singapore: 3_000_000,
  SJU: 200_000,
  Sydney: 2_950_000,
  Taipei: 2_500_000,
  Tokyo: 3_000_000,
};

// Open land reflects a utility site outside the built-up area. These broad estimates sit
// between agricultural acreage and serviced industrial or generator parcels.
const OPEN_LAND_PRICE: Readonly<Record<string, number | undefined>> = {
  Africa: 3_000,
  Caucasus: 4_000,
  "Central Asia": 3_000,
  "East Asia": 8_000,
  Europe: 8_000,
  "Middle East": 5_000,
  "North America": 6_000,
  Oceania: 5_000,
  "South America": 4_000,
  "South Asia": 6_000,
  "Southeast Asia": 7_000,
};

function realIncomeRatio(year: number, income: readonly number[]): number {
  const upper = inputs.years.findIndex((anchorYear) => anchorYear >= year);
  if (upper < 0) return 1;
  if (upper === 0) return income[0];
  const from = inputs.years[upper - 1];
  const to = inputs.years[upper];
  const share = (year - from) / (to - from);
  return income[upper - 1] + (income[upper] - income[upper - 1]) * share;
}

/** Representative real land price. The caller applies monetary inflation once to the result. */
export function regionalLandPricePerAcre(
  location: Pick<LocationType, "id" | "lat" | "long">,
  year: number,
  urban: boolean,
): number {
  const entry = Object.hasOwn(locations, location.id)
    ? locations[location.id]
    : undefined;
  const match =
    entry &&
    Math.abs(entry.lat - location.lat) < 0.05 &&
    Math.abs(entry.long - location.long) < 0.05
      ? entry
      : undefined;
  const market = economies[match?.economy ?? "United States"]!;
  const region = match?.region;
  const anchoredUrbanPrice =
    match && Object.hasOwn(URBAN_MARKET_PRICES, location.id)
      ? URBAN_MARKET_PRICES[location.id]
      : undefined;
  const modeledUrbanPrice =
    25_000 +
    235_000 *
      pow(
        market.nominalIncome / inputs.economies["United States"].nominalIncome,
        0.45,
      );
  const modernPrice = urban
    ? (anchoredUrbanPrice ?? modeledUrbanPrice)
    : (region && OPEN_LAND_PRICE[region]) || 6_000;
  return modernPrice * pow(realIncomeRatio(year, market.realIncome), 0.5);
}
