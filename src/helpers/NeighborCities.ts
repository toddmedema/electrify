import type { LocationType } from "../Types";

export interface NeighborCity {
  id: string;
  town: string;
  lat: number;
  long: number;
  population: number;
  q: number;
  r: number;
  acrossWater: boolean;
}

type Region = { lat: number; long: number; cities: NeighborCity[] };
let regions: Map<string, Region> | undefined;

export const hasNeighborCities = () => regions !== undefined;

// Publish only after the complete, integrity-checked catalog has decoded.
export function initNeighborCities(value: unknown): void {
  if (regions) return;
  const decoded = new Map<string, Region>();
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid neighbor catalog");
  for (const [key, entry] of Object.entries(value)) {
    if (
      !Array.isArray(entry) ||
      entry.length !== 3 ||
      !Number.isFinite(entry[0]) ||
      !Number.isFinite(entry[1]) ||
      !Array.isArray(entry[2])
    )
      throw new Error("Invalid neighbor region");
    const [lat, long, rows] = entry;
    const cities = rows.map((row: unknown) => {
      if (!Array.isArray(row) || row.length !== 8)
        throw new Error("Invalid neighbor city");
      const [uid, town, lat, long, population, q, r, separated] = row;
      if (
        !Number.isSafeInteger(uid) ||
        typeof town !== "string" ||
        !town ||
        !Number.isFinite(lat) ||
        !Number.isFinite(long) ||
        !Number.isSafeInteger(population) ||
        population <= 0 ||
        !Number.isInteger(q) ||
        !Number.isInteger(r) ||
        (separated !== 0 && separated !== 1)
      )
        throw new Error("Invalid neighbor city");
      return {
        id: `mun-${uid}`,
        town,
        lat,
        long,
        population,
        q,
        r,
        acrossWater: !!separated,
      };
    });
    decoded.set(key, { lat, long, cities });
  }
  if (!decoded.size) throw new Error("Empty neighbor catalog");
  regions = decoded;
}

export function neighborCities(
  location: Pick<LocationType, "id" | "lat" | "long">,
): readonly NeighborCity[] {
  if (!regions) throw new Error("Neighbor catalog has not loaded");
  const region = regions.get(location.id);
  if (!region) return [];
  return Math.abs(region.lat - location.lat) < 0.05 &&
    Math.abs(region.long - location.long) < 0.05
    ? region.cities
    : [];
}
