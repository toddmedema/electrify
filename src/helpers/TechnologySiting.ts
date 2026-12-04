import type { FacilityShoppingType, TerrainType } from "../Types";

/** The identity a siting rule reads: the fuel, whether it stores energy, and Pumped Hydro's name. */
export type SitedTechnology = Pick<FacilityShoppingType, "fuel" | "peakWh"> &
  Partial<Pick<FacilityShoppingType, "name">>;

export const FRESHWATER_TERRAIN: readonly TerrainType[] = ["river", "lake"];
/** Relief supplies head: hillsides and ridges, never a valley floor, forest floor or plain. */
export const RELIEF_TERRAIN: readonly TerrainType[] = ["hills", "mountain"];
export const OCEAN_TERRAIN: readonly TerrainType[] = ["ocean"];

/**
 * The only terrain a technology can physically use, or undefined for ordinary building land.
 * Every map (the Valley board, regional maps and multiplayer boards) reads this one rule, so a
 * technology that needs a physical resource can never be offered on a tile that lacks it.
 *
 * - Conventional Hydro needs a river or lake; its named site is checked separately.
 * - Pumped Hydro is modeled as closed-loop storage, which needs elevation separation for two
 *   reservoirs rather than a waterway (docs/facilities-economics.md, "Finite project locations").
 * - Conventional Geothermal needs the tectonic relief its named sites sit on. Enhanced Geothermal
 *   exists to open resources that hydrothermal geography cannot, so it uses ordinary land.
 * - Offshore Wind needs the ocean.
 */
export function requiredTerrain(
  facility: SitedTechnology,
): readonly TerrainType[] | undefined {
  if (facility.name === "Pumped Hydro") return RELIEF_TERRAIN;
  // Other storage is ordinary building land. Generators declare no stored energy.
  if (facility.peakWh !== undefined) return undefined;
  switch (facility.fuel) {
    case "Hydro":
      return FRESHWATER_TERRAIN;
    case "Offshore Wind":
      return OCEAN_TERRAIN;
    case "Geothermal":
      return facility.name === "Enhanced Geothermal"
        ? undefined
        : RELIEF_TERRAIN;
    default:
      return undefined;
  }
}

/** True when the terrain imposes no physical objection. Ownership, size and occupancy are separate. */
export function terrainSuitsTechnology(
  terrain: TerrainType,
  facility: SitedTechnology,
): boolean {
  return requiredTerrain(facility)?.includes(terrain) ?? true;
}
