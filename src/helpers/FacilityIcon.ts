import type { FacilityOperatingType } from "../Types";

export function facilityIconSrc(facility: FacilityOperatingType): string {
  // Named landmarks still use their technology's icon in the fleet.
  const name =
    facility.fuel === "Uranium"
      ? "nuclear"
      : facility.fuel === "Natural Gas" && facility.gasCycle
        ? "natural gas " +
          (facility.gasCycle === "combined"
            ? "cc"
            : facility.gasCycle === "steam"
              ? "steam"
              : "peaker")
        : facility.fuel === "Wind" ||
            facility.fuel === "Hydro" ||
            facility.fuel === "Biomass" ||
            facility.fuel === "Coal" ||
            facility.fuel === "Oil"
          ? facility.fuel.toLowerCase()
          : facility.name.toLowerCase();
  return `/images/${name}.svg`;
}
