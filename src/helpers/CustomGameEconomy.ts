import { LocationType, ScenarioType } from "../Types";
import {
  DataCenterCustomerSources,
  getDataCenterCustomerProfile,
} from "../data/DataCenterCustomers";
import { inEraMoney } from "../data/FuelPrices";
import { getStartingCustomers } from "../data/LocationProfiles";
import { DEFAULT_CUSTOM_SCENARIO } from "../data/Scenarios";

// Preserve the four original budgets at one million accounts. Quote each tier
// from its base year so changing the year or location repeatedly can't compound rounding.
const CASH_PER_ACCOUNT = [100, 200, 500, 1000];
export const customCashOptions = (customers: number, year: number) =>
  CASH_PER_ACCOUNT.map((amount) => inEraMoney(amount * customers, year));

export function customOpening(
  location: LocationType | undefined,
  year: number,
  sources: DataCenterCustomerSources | null,
  tier = 1,
) {
  const startingCustomers =
    location && sources
      ? getDataCenterCustomerProfile(location, sources).customers
      : getStartingCustomers(location);
  return {
    startingCustomers,
    cash: customCashOptions(startingCustomers, year)[tier],
  };
}

export function rememberedCashTier(scenario: ScenarioType) {
  const { cash, startingCustomers, startingYear } = scenario;
  const tier = startingCustomers
    ? customCashOptions(startingCustomers, startingYear).indexOf(cash)
    : -1;
  if (tier >= 0) return tier;
  // Older setups saved a flat amount independent of the customer slider.
  const legacy = customCashOptions(
    DEFAULT_CUSTOM_SCENARIO.startingCustomers!,
    startingYear,
  );
  const previous = legacy.indexOf(cash);
  return previous < 0 ? 1 : previous;
}
