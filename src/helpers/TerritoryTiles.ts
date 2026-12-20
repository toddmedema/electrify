import {
  isStorage,
  type FacilityOperatingType,
  type FacilityShoppingType,
  type TerrainType,
} from "../Types";
import type { TerritorySiteKind } from "../data/Territories";
import type { TerritoryTileDefinition } from "../data/TerritoryTiles";
import { isConventionalHydro } from "../data/HydroSites";
import { terrainBuildingPowerLimit } from "./TerritoryCapacity";
import { isCityRiver } from "./CityTerrain";
import { requiredTerrain, terrainSuitsTechnology } from "./TechnologySiting";

/**
 * Tile siting rules shared by the co-op board: which technology a tile suits and how much power
 * one tile can host. The single-player regional board places projects through `RegionalMap`.
 */
type SiteTechnology = Pick<FacilityShoppingType, "fuel" | "peakWh"> &
  Partial<Pick<FacilityShoppingType, "name">>;

export function territorySiteKind(
  facility: SiteTechnology,
): Exclude<TerritorySiteKind, "general"> {
  if (isStorage(facility)) return "open-land";
  if (facility.fuel === "Hydro") return "hydro";
  if (facility.fuel === "Geothermal" && facility.name !== "Enhanced Geothermal")
    return "geothermal";
  if (
    facility.fuel === "Wind" ||
    facility.fuel === "Offshore Wind" ||
    facility.fuel === "Airborne Wind"
  )
    return "wind";
  return facility.fuel === "Sun" ? "open-land" : "industrial";
}
const water = (terrain: TerrainType) =>
  terrain === "river" || terrain === "lake" || terrain === "ocean";
/** Legacy industrial/wind/open-land labels describe ordinary land, not exclusive technologies. */
export function isGeneralBuildingLand(tile: TerritoryTileDefinition): boolean {
  return (
    !tile.city &&
    tile.landmark !== "protected" &&
    (isCityRiver(tile) ||
      (!water(tile.terrain) &&
        tile.siteKind !== "hydro" &&
        tile.siteKind !== "geothermal"))
  );
}
/** Catalogue compatibility ignores size, ownership, occupancy and affordability. */
export function tileSupportsFacilityTechnology(
  tile: TerritoryTileDefinition,
  facility: SiteTechnology,
): boolean {
  if (tile.city || tile.landmark === "protected") return false;
  // A dam goes back where it stood, as the inherited one did, whatever the ground.
  if (tile.inheritedDam && isConventionalHydro(facility)) return true;
  // The physical resource comes first: a named or general site label never overrides terrain.
  if (!terrainSuitsTechnology(tile.terrain, facility)) return false;
  if (isCityRiver(tile) && requiredTerrain(facility) === undefined) return true;
  if (tile.terrain === "ocean")
    return (
      !isStorage(facility) &&
      facility.fuel === "Offshore Wind" &&
      tile.siteKind === "wind"
    );
  if (facility.fuel === "Offshore Wind") return false;
  const kind = territorySiteKind(facility);
  if (water(tile.terrain)) return kind === "hydro" && tile.siteKind === "hydro";
  return (
    tile.siteKind === kind ||
    (isGeneralBuildingLand(tile) && kind !== "hydro" && kind !== "geothermal")
  );
}
/** Technology-specific siting allowance; omitted technology reports physical inventory. */
export function territoryTilePowerLimit(
  tile: TerritoryTileDefinition,
  facility?: Pick<FacilityShoppingType, "fuel" | "peakWh">,
): number {
  if (tile.city || tile.landmark === "protected") return 0;
  const river = isCityRiver(tile);
  const limit =
    isGeneralBuildingLand(tile) &&
    (!river || !facility || !isConventionalHydro(facility))
      ? terrainBuildingPowerLimit(river ? "city" : tile.terrain, facility)
      : tile.maxPeakW;
  const dam = facility && isConventionalHydro(facility) && tile.inheritedDam;
  if (!dam) return limit;
  // A plot with a named dam site of its own keeps that allowance too.
  return tile.hydroSiteId ? Math.max(limit, dam.maxPeakW) : dam.maxPeakW;
}
/**
 * A dam using a different site from the tile's named reservoir is limited to its inherited plot.
 */
export function inheritedDamReplacementLimit(
  tile: TerritoryTileDefinition,
  facility: Pick<FacilityOperatingType, "fuel" | "peakWh" | "hydroSiteId">,
): number | undefined {
  const dam = tile.inheritedDam;
  if (
    dam &&
    isConventionalHydro(facility) &&
    facility.hydroSiteId === dam.hydroSiteId &&
    dam.hydroSiteId !== tile.hydroSiteId
  )
    return dam.maxPeakW;
}

/** Technology eligibility and one-site power limits are separate from ownership/occupancy. */
export function tileFitsFacility(
  tile: TerritoryTileDefinition,
  facility: SiteTechnology & Pick<FacilityShoppingType, "peakW">,
): boolean {
  return (
    Number.isFinite(facility.peakW) &&
    facility.peakW > 0 &&
    (facility.peakWh === undefined ||
      (Number.isFinite(facility.peakWh) && facility.peakWh > 0)) &&
    facility.peakW <= territoryTilePowerLimit(tile, facility) &&
    tileSupportsFacilityTechnology(tile, facility)
  );
}
export const territoryHexDistance = (
  a: { q: number; r: number },
  b: { q: number; r: number },
) =>
  Math.max(
    Math.abs(a.q - b.q),
    Math.abs(a.r - b.r),
    Math.abs(a.q + a.r - b.q - b.r),
  );
