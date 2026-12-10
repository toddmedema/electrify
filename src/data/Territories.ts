import type { FrontierTerritoryId } from "../Types";

/** Legacy site labels on a tile; regional and co-op tiles use only general, hydro and wind. */
export type TerritorySiteKind =
  "industrial" | "wind" | "open-land" | "general" | "hydro" | "geothermal";
/** Enough headroom for neighboring axial arithmetic, without a fixed board boundary. */
export const MAX_TERRITORY_COORDINATE = Math.floor(Number.MAX_SAFE_INTEGER / 4);
export function frontierCoordinates(
  value: unknown,
): { q: number; r: number } | undefined {
  if (typeof value !== "string") return undefined;
  const match = /^frontier:(0|-?[1-9]\d*):(0|-?[1-9]\d*)$/.exec(value);
  if (!match) return undefined;
  const q = Number(match[1]),
    r = Number(match[2]);
  return Number.isSafeInteger(q) &&
    Number.isSafeInteger(r) &&
    Math.abs(q) <= MAX_TERRITORY_COORDINATE &&
    Math.abs(r) <= MAX_TERRITORY_COORDINATE
    ? { q, r }
    : undefined;
}
export function frontierTerritoryId(
  q: number,
  r: number,
): FrontierTerritoryId | undefined {
  const id: FrontierTerritoryId = `frontier:${q}:${r}`;
  return frontierCoordinates(id) ? id : undefined;
}
/** Versioned, integer-only geography shared by every company, independent of weather streams. */
export function territoryCoordinateHash(
  q: number,
  r: number,
  salt = "tile-world-v1",
): number {
  let hash = 2166136261;
  for (const character of `${salt}:${q}:${r}`)
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return hash >>> 0;
}
