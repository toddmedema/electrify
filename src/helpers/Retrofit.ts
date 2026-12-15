import { storagePowerW } from "../data/FacilityCapacity";
import {
  FacilityOperatingType,
  FuelNameType,
  GameType,
  isStorage,
} from "../Types";
import { facilityAgeYears, facilityPermanentlyShutdown } from "./Financials";
import { replacementValue } from "./Hazards";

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
  // Report, fig. 2.2).
  Hydro: 0.3,
  // Assume well reuse with workovers for both types. Drilling can account
  // for half or more of capital (NREL, 2022 GETEM Geothermal Drilling Cost).
  Geothermal: 0.45,
};

function fullLifeShare(facility: FacilityOperatingType) {
  if (isStorage(facility)) {
    if (facility.peakW === storagePowerW("Pumped Hydro", facility.peakWh))
      return FULL_LIFE_SHARE.Hydro;
    // Packs account for 56% of four-hour installed cost. Allow for fitting and
    // commissioning, using the same estimate for iron-air pending operating data.
    // https://docs.nlr.gov/docs/fy21osti/78882.pdf#page=83
    return 0.65;
  }
  // Fichtner, Cost of Capacity for the Belgian CRM (2020), Table 20.
  if (facility.gasCycle === "simple") return 0.85;
  if (facility.gasCycle === "combined") return 0.7;
  return FULL_LIFE_SHARE[facility.fuel];
}

/** Quote in current dollars, before checking available cash. */
export function retrofitCost(
  facility: FacilityOperatingType,
  game: GameType,
): number | undefined {
  const minute = game.date.minute;
  if (
    game.multiplayer?.buildingStartingGrid ||
    facility.yearsToBuildLeft > 0 ||
    facility.upgradeInProgress ||
    facility.expansionInProgress ||
    facilityPermanentlyShutdown(facility, minute)
  )
    return undefined;
  const age = facilityAgeYears(facility, minute) / facility.lifespanYears;
  if (age <= 0.5 || !Number.isFinite(age)) return undefined;
  const full = fullLifeShare(facility);
  // Scale the work to years restored. Beyond design life, progressively less
  // hardware is reusable, approaching (but never exceeding) full replacement.
  const share = age <= 1 ? full * age : 1 - (1 - full) / age;
  // The asset's actual capital already reflects MW (storage MWh), economies
  // of scale and expansions. Exclude land and escalate from purchase dollars.
  const cost = Math.round(share * replacementValue(facility, game));
  return Number.isFinite(cost) && cost > 0 ? cost : undefined;
}
