import type { ModFacilityNameType } from "../../Types";

// Keep rail previews short while the full catalogue explains each tradeoff.
export const buildPreviewDescriptions: Readonly<Record<string, string>> = {
  Coal: "Burns coal for steady power but releases a lot of CO₂.",
  Nuclear: "Produces steady power but takes hours to change output.",
  "Natural Gas Peaker": "Starts in minutes to cover sudden spikes in demand.",
  "Natural Gas Steam": "Takes hours to warm up, then delivers steady power.",
  "Natural Gas CC": "Reuses exhaust heat to save fuel but starts slowly.",
  Oil: "Burns costly fuel and releases CO₂ as it makes power.",
  Biomass: "Burns plant matter for power and releases a lot of CO₂.",
  Wind: "Pair with backup or storage for days with little wind.",
  "Offshore Wind": "Gives steadier power than onshore wind at higher cost.",
  "Airborne Wind": "Taps steadier winds aloft but needs frequent upkeep.",
  Solar: "Generates only in daylight and peaks around midday.",
  Hydro: "Save water in the reservoir for times of peak demand.",
  Geothermal: "Needs a site with enough heat below ground to run.",
  "Enhanced Geothermal": "Taps heat in more places than standard geothermal.",
  Battery: "Quick to build and nearly instant to respond to peaks.",
  "Iron-Air Battery": "Runs for 100 hours but returns under half the energy.",
  "Pumped Hydro": "Pumps water uphill to store energy for peak demand.",
} satisfies Record<ModFacilityNameType, string>;
