import { generatorMaxPeakW, storageMaxPeakWh } from "../data/FacilityCapacity";
import { getHydroSite } from "../data/HydroSites";
import type { TerritoryTileDefinition } from "../data/TerritoryTiles";
import type { FuelNameType, GameType, TerrainType } from "../Types";
import {
  floorToTwoSignificantDigits,
  formatWattHours,
  formatWatts,
} from "./Format";
import { isCityRiver } from "./CityTerrain";
import { terrainBuildingPowerLimit } from "./TerritoryCapacity";
import {
  isGeneralBuildingLand,
  territoryTilePowerLimit,
  tileSupportsFacilityTechnology,
} from "./TerritoryTiles";

type CapacityGame = Pick<
  GameType,
  "date" | "scenarioId" | "customScenario" | "utilityExpansion"
>;

/** A build project reduced to the fields a size phrase needs. */
export type SizedProject = {
  name: string;
  fuel?: FuelNameType;
  peakW: number;
  peakWh?: number;
};

/** Where the allowance sits, in the same words on the card, the map, and the upgrade. */
export function terrainSizePhrase(terrain: TerrainType): string {
  switch (terrain) {
    case "city":
      return "in this city";
    case "plains":
      return "on these plains";
    case "forest":
      return "in this forest";
    case "hills":
      return "on these hills";
    case "mountain":
      return "on this mountain";
    case "ocean":
      return "at this offshore site";
    case "river":
      return "on this river";
    case "lake":
      return "on this lake";
  }
}

/** Watt caps for every tile that can host this technology, including land not yet connected. */
export function catalogueLimitWatts(
  tiles: readonly TerritoryTileDefinition[],
  facility: Parameters<typeof tileSupportsFacilityTechnology>[1],
): number[] {
  return tiles.flatMap((tile) => {
    if (!tileSupportsFacilityTechnology(tile, facility)) return [];
    const limit = territoryTilePowerLimit(tile, facility);
    return limit > 0 ? [limit] : [];
  });
}

/** Solar, wind, and everything else, for a menu that is not tied to one technology. */
export function ordinarySiteLimitList(
  terrain: TerrainType,
): string | undefined {
  if (terrain === "river" || terrain === "lake" || terrain === "ocean")
    return undefined;
  const solar = terrainBuildingPowerLimit(terrain, { fuel: "Sun" });
  const wind = terrainBuildingPowerLimit(terrain, { fuel: "Wind" });
  const other = terrainBuildingPowerLimit(terrain, { fuel: "Coal" });
  if (!(solar > 0 || wind > 0 || other > 0)) return undefined;
  return `solar ${formatWatts(solar)}, wind ${formatWatts(wind)}, other plants and storage ${formatWatts(other)}`;
}

function namedSiteLabel(tile: TerritoryTileDefinition): string {
  if (tile.siteKind === "hydro") return "hydro";
  if (tile.siteKind === "geothermal") return "geothermal";
  if (tile.terrain === "ocean") return "offshore wind";
  return "plant";
}

/** One line for an empty tile. Ordinary land lists the three classes; a named site lists its own cap. */
export function tileSiteLimitLabel(
  tile: TerritoryTileDefinition,
): string | undefined {
  if (tile.city) return undefined;
  const inlandWater = tile.terrain === "river" || tile.terrain === "lake";
  if (inlandWater && tile.siteKind === "hydro") {
    if (!(tile.maxPeakW > 0)) return undefined;
    const name = tile.hydroSiteId && getHydroSite(tile.hydroSiteId)?.name;
    if (!name) return undefined;
    return `${name} · ${formatWatts(territoryTilePowerLimit(tile))} max`;
  }
  if (inlandWater && !(tile.siteKind === "general" && isCityRiver(tile)))
    return undefined;
  if (isGeneralBuildingLand(tile)) {
    const limits = ordinarySiteLimitList(
      isCityRiver(tile) ? "city" : tile.terrain,
    );
    return limits ? `Site limit · ${limits}` : undefined;
  }
  const limit = territoryTilePowerLimit(tile);
  if (!(limit > 0)) return undefined;
  return `Site limit · ${formatWatts(limit)} ${namedSiteLabel(tile)}`;
}

/**
 * The short line under a technology's name.
 * `shown` is the floored number the card will actually offer.
 * A selected tile names that land when it is the tighter cap, and the technology otherwise.
 * With no tile, the line names a technology cap, one shared site cap, or a range.
 */
export function sizeContextLine(input: {
  shown: number;
  technologyLimit: number;
  siteLimits: readonly number[];
  terrain?: TerrainType;
  siteLimit?: number;
  format: (value: number) => string;
}): string | undefined {
  const { shown, technologyLimit, format } = input;
  if (!(shown > 0) || !Number.isFinite(shown)) return undefined;
  const text = format(shown);
  if (input.terrain && input.siteLimit !== undefined) {
    if (!(input.siteLimit > 0)) return undefined;
    return input.siteLimit <= technologyLimit
      ? `${text} ${terrainSizePhrase(input.terrain)}`
      : `${text} technology limit`;
  }
  const limits = input.siteLimits.filter(
    (limit) => limit > 0 && Number.isFinite(limit),
  );
  if (!limits.length) return undefined;
  const best = Math.max(...limits);
  const tightest = Math.min(...limits);
  if (technologyLimit <= tightest) return `${text} technology limit`;
  // Compare with the offered size. Flooring can make a mountain site fit the number shown.
  if (tightest < shown) {
    return best <= technologyLimit
      ? `Up to ${text} · depends on site`
      : `${text} technology limit · smaller on some sites`;
  }
  if (shown < best) return `${text} technology limit`;
  return `${text} site limit`;
}

/** "the 25MW limit on this mountain" or "Solar's 2GW limit", whichever stops the plant. */
export function sizeCeilingLabel(input: {
  name: string;
  technologyLimit: number;
  siteLimit?: number;
  terrain?: TerrainType;
  format: (value: number) => string;
}): string {
  const { name, technologyLimit, siteLimit, terrain, format } = input;
  if (
    siteLimit !== undefined &&
    terrain &&
    siteLimit > 0 &&
    siteLimit <= technologyLimit
  )
    return `the ${format(siteLimit)} limit ${terrainSizePhrase(terrain)}`;
  return `${name}'s ${format(technologyLimit)} limit`;
}

export function reachedCapacityReason(
  input: Parameters<typeof sizeCeilingLabel>[0],
): string {
  return `Already at ${sizeCeilingLabel(input)}.`;
}

function technologyLimit(project: SizedProject, game: CapacityGame): number {
  if (project.peakWh !== undefined)
    return storageMaxPeakWh(project.name, game.date.year);
  // Hydro's ceiling is whichever named site the player is on, so the map compares sites.
  if (project.name === "Hydro") return Number.POSITIVE_INFINITY;
  return generatorMaxPeakW(game, project.name);
}

function limitInUnit(watts: number, project: SizedProject): number {
  if (project.peakWh === undefined || !(project.peakW > 0)) return watts;
  return (watts * project.peakWh) / project.peakW;
}

export function projectSiteSizeIssue(
  tile: TerritoryTileDefinition,
  project: SizedProject,
): string | undefined {
  if (!tileSupportsFacilityTechnology(tile, project)) return undefined;
  const watts = territoryTilePowerLimit(tile, project);
  if (!(watts > 0 && project.peakW > watts)) return undefined;
  const format = project.peakWh === undefined ? formatWatts : formatWattHours;
  const limit = format(
    floorToTwoSignificantDigits(limitInUnit(watts, project)),
  );
  return `${project.name} is too large for this site. Up to ${limit} here.`;
}

/** The map review and the purchase dialog name the site the same way. */
export function hydroSitePurchaseNote(
  name: string,
  capW: number,
  plantW: number,
): string {
  return `${name} · ${formatWatts(capW, 6)} max. This ${formatWatts(plantW, 6)} plant uses the whole site. Cancel before it opens to free the site.`;
}

/** Across the Valley, before the hydro parcel is bought. */
export const NEW_VALLEY_DAM_REASON = "A new dam needs a Valley development.";

/** The roomiest supporting tile, after the technology ceiling, in the project's size unit. */
export function supportingSizeLimit(
  tiles: readonly TerritoryTileDefinition[],
  project: SizedProject,
  game: CapacityGame,
): number {
  const technology = technologyLimit(project, game);
  let best = 0;
  for (const tile of tiles) {
    if (!tileSupportsFacilityTechnology(tile, project)) continue;
    const limit = limitInUnit(territoryTilePowerLimit(tile, project), project);
    if (limit > best) best = limit;
  }
  return Math.min(technology, best);
}

/** A placement hover names this tile only when it is tighter than the catalogue number. */
export function projectPlacementNote(
  tile: TerritoryTileDefinition,
  project: SizedProject,
  catalogueLimit: number,
): string | undefined {
  const site = limitInUnit(territoryTilePowerLimit(tile, project), project);
  if (!(site > 0) || !(catalogueLimit > 0) || site >= catalogueLimit)
    return undefined;
  const format = project.peakWh !== undefined ? formatWattHours : formatWatts;
  return `${format(floorToTwoSignificantDigits(site))} limit ${terrainSizePhrase(tile.terrain)}`;
}
