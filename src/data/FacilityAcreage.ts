import type { FacilityShoppingType, ModFacilityNameType } from "../Types";

type Footprint = {
  minimumAcres: number;
  acresPerUnit: number;
  basis?: "energy";
};

// Power is measured in MW. Storage is measured in MWh. See docs/facility-acreage.md.
const FOOTPRINTS = {
  Coal: { minimumAcres: 1, acresPerUnit: 0.62 },
  Nuclear: { minimumAcres: 2, acresPerUnit: 0.25 },
  "Natural Gas Peaker": { minimumAcres: 0.2, acresPerUnit: 0.1 },
  "Natural Gas Steam": { minimumAcres: 0.5, acresPerUnit: 0.07 },
  "Natural Gas CC": { minimumAcres: 0.5, acresPerUnit: 0.05 },
  Oil: { minimumAcres: 0.1, acresPerUnit: 0.16 },
  Biomass: { minimumAcres: 0.5, acresPerUnit: 0.25 },
  Wind: { minimumAcres: 0.25, acresPerUnit: 0.74 },
  "Offshore Wind": { minimumAcres: 0.25, acresPerUnit: 0.008 },
  "Airborne Wind": { minimumAcres: 0.1, acresPerUnit: 0.11 },
  Solar: { minimumAcres: 0.05, acresPerUnit: 6.5 },
  Hydro: { minimumAcres: 0.5, acresPerUnit: 0.25 },
  Geothermal: { minimumAcres: 1, acresPerUnit: 3.5 },
  "Enhanced Geothermal": { minimumAcres: 0.5, acresPerUnit: 0.35 },
  Battery: { minimumAcres: 0.1, acresPerUnit: 0.02, basis: "energy" },
  "Iron-Air Battery": {
    minimumAcres: 0.1,
    acresPerUnit: 0.004,
    basis: "energy",
  },
  "Pumped Hydro": { minimumAcres: 1, acresPerUnit: 0.08, basis: "energy" },
} satisfies Record<ModFacilityNameType, Footprint>;

const normalizeName = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, " ");

const footprintsByName = new Map<string, Footprint>([
  ...Object.entries(FOOTPRINTS).map(
    ([name, footprint]) => [normalizeName(name), footprint] as const,
  ),
  ["natural gas combined cycle", FOOTPRINTS["Natural Gas CC"]],
  ["onshore wind", FOOTPRINTS.Wind],
  ["lithium ion battery", FOOTPRINTS.Battery],
]);

/** Estimate land occupied for the life of the project. */
export function facilityAcreage(
  facility: Pick<FacilityShoppingType, "name" | "peakW" | "peakWh">,
  year: number,
): number | undefined {
  const name = normalizeName(facility.name);
  const footprint = footprintsByName.get(name);
  if (!footprint) return undefined;
  const size = footprint.basis === "energy" ? facility.peakWh : facility.peakW;
  if (size === undefined || !Number.isFinite(size) || size <= 0)
    return undefined;
  const acresPerUnit =
    name === "solar" && year < 2012 ? 8 : footprint.acresPerUnit;
  return Math.max(footprint.minimumAcres, (size / 1e6) * acresPerUnit);
}
