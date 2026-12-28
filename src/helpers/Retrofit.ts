import { getScenario } from "../data/Scenarios";
import {
  isStorageTechnology,
  storageTechnology,
} from "../data/FacilityCapacity";
import {
  FacilityOperatingType,
  FuelNameType,
  GameType,
  isStorage,
} from "../Types";
import { facilityAgeYears, facilityPermanentlyShutdown } from "./Financials";
import { replacementValue, RETROFIT_DOWNTIME_MINUTES } from "./Hazards";

// Estimated fraction of equipment replacement cost for a full service life of renewal.
// Use fuel and configuration because scenarios can replace the name with a local label.
const FULL_LIFE_SHARE: Record<FuelNameType, number> = {
  // CEA, Developing Market for Implementation of R&M in Thermal Power Stations, p.119:
  // ~50% for coal life extension. Use this as a proxy for other boilers and oil engines.
  Coal: 0.5,
  Biomass: 0.5,
  Oil: 0.5,
  "Natural Gas": 0.5, // Steam. Turbine cycles below.
  // IEA, Nuclear Power and Secure Energy Transitions: $500–1,100/kW per
  // extension. Assume 20 years per extension.
  // Two midpoint extensions against the catalogue's $7,861/kW for 40 years.
  Uranium: 0.2,
  // LBNL Land-Based Wind Energy Technology Update (2025), pp.52,55:
  // $1,180/kW partial repower vs $1,850/kW new. Proxy for offshore and airborne.
  Wind: 0.64,
  "Offshore Wind": 0.64,
  "Airborne Wind": 0.64,
  // Array and inverters, retaining the site and connection.
  // https://www.cbip.org/8t_%20R%26D_Conference_Feb_2024/Data/Power/PP6-%20%202.pdf#page=11
  Sun: 0.8,
  // Keep long-lived civil works, replace machinery (IEA Hydropower Special Market
  // Report, fig. 2.1, large-hydro proxy).
  Hydro: 0.3,
  // Both geothermal technologies assume reusable wells. Drilling represents
  // 30–57% of capital (IRENA, Renewable Power Generation Costs in 2024, p.160).
  Geothermal: 0.45,
};

function fullLifeShare(
  facility: FacilityOperatingType,
  inheritedName?: string,
) {
  if (isStorage(facility)) {
    const technology = inheritedName ?? storageTechnology(facility);
    if (technology === "Pumped Hydro") return FULL_LIFE_SHARE.Hydro;
    // Form Energy's installed cost includes discounted repowering (NY study, Table B1).
    // Estimate one 65% refit at year 20 discounted at 5%: 0.65 / (1 + 0.65 / 1.05^20).
    if (technology === "Iron-Air Battery") return 0.52;
    // Packs account for 56% of four-hour installed cost. Allow for fitting and
    // commissioning of new lithium-ion packs.
    // https://docs.nlr.gov/docs/fy21osti/78882.pdf#page=83
    return 0.65;
  }
  // Fichtner, Cost of Capacity for the Belgian CRM (2020), Table 20.
  if (facility.gasCycle === "simple") return 0.85;
  if (facility.gasCycle === "combined") return 0.7;
  return FULL_LIFE_SHARE[facility.fuel];
}

type QuoteContext = Pick<
  GameType,
  "date" | "startingYear" | "seed" | "scenarioId" | "customScenario"
> & {
  multiplayer?: Pick<
    NonNullable<GameType["multiplayer"]>,
    "buildingStartingGrid"
  >;
};

function inheritedStorage(facility: FacilityOperatingType, game: QuoteContext) {
  if (!isStorage(facility) || facility.startingAssetId === undefined) return;
  return getScenario(game.scenarioId, game.customScenario)?.facilities.find(
    (asset) => asset?.assetId === facility.startingAssetId,
  );
}

/** Quote in current dollars, before checking available cash. */
export function retrofitCost(
  facility: FacilityOperatingType,
  game: QuoteContext,
) {
  // An inherited plant's local label can itself be another catalog name.
  return quote(facility, game, inheritedStorage(facility, game)?.name);
}

/** Earlier schema 52 renewals used the display label. Only restore an exact
 * prior quote for that authored label. Receipts still have to match the debit. */
export function validPaidRenewalCost(
  facility: FacilityOperatingType,
  game: QuoteContext,
  cost: number,
): boolean {
  const asset = inheritedStorage(facility, game);
  if (quote(facility, game, asset?.name) === cost) return true;
  return (
    typeof asset?.label === "string" &&
    asset.label.length > 0 &&
    asset.label === facility.name &&
    isStorageTechnology(asset.name) &&
    isStorage(facility) &&
    storageTechnology(facility) !== asset.name &&
    quote(facility, game) === cost
  );
}

function quote(
  facility: FacilityOperatingType,
  game: QuoteContext,
  inheritedName?: string,
): number | undefined {
  const minute = game.date.minute;
  if (
    game.multiplayer?.buildingStartingGrid ||
    facility.yearsToBuildLeft > 0 ||
    facility.upgradeInProgress ||
    facility.expansionInProgress ||
    facilityPermanentlyShutdown(facility, minute + RETROFIT_DOWNTIME_MINUTES)
  )
    return undefined;
  const years = facilityAgeYears(facility, minute);
  if (years <= facility.lifespanYears / 2 || !Number.isFinite(years))
    return undefined;
  // Eligibility is immediate. Quote completed service months so a co-op
  // purchase doesn't go stale on every host tick.
  const age = Math.floor(years * 12) / (12 * facility.lifespanYears);
  const full = fullLifeShare(facility, inheritedName);
  // Scale the work to years restored. Beyond design life, progressively less
  // hardware is reusable, approaching (but never exceeding) full replacement.
  const share = age <= 1 ? full * age : 1 - (1 - full) / age;
  // The asset's actual capital already reflects MW (storage MWh), economies
  // of scale and expansions. Exclude land and escalate from purchase dollars.
  const cost = Math.round(share * replacementValue(facility, game));
  return Number.isFinite(cost) && cost > 0 ? cost : undefined;
}
