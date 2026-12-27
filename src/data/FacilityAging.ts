import type { FuelNameType } from "../Types";
import { HYDRO_TURBINE_DEGRADATION } from "../helpers/Hydro";

// Annual changes in remaining capability. The thermal fleet shares a game
// assumption for machinery wear, including boilers and all gas cycles.
export const THERMAL_WEAR = 0.002;
export const LITHIUM_FADE = 0.015;

/** Rounded vintage cohorts from LBNL's U.S. wind-plant performance study. */
export function windAnnualOutputDegradation(commissioningYear: number): number {
  return commissioningYear < 2008 ? 0.005 : 0.002;
}

export const OUTPUT_WEAR: Record<
  Exclude<FuelNameType, "Wind">,
  number | undefined
> = {
  Coal: THERMAL_WEAR,
  Oil: THERMAL_WEAR,
  Biomass: THERMAL_WEAR,
  "Natural Gas": THERMAL_WEAR,
  Uranium: undefined,
  // Modern wind proxy, including speculative airborne systems.
  "Offshore Wind": 0.002,
  "Airborne Wind": 0.002,
  // Both geothermal technologies include equipment and well rehabilitation.
  Geothermal: 0.005,
  // NREL 2024 ATB moderate improvement case (baseline 0.7%, advanced 0.2%).
  Sun: 0.005,
  Hydro: HYDRO_TURBINE_DEGRADATION,
};
