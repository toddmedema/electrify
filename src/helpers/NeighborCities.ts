import catalog from "../data/NeighborCities.json";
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

const regions = new Map<
  string,
  { lat: number; long: number; cities: NeighborCity[] }
>();
export function neighborCities(
  location: Pick<LocationType, "id" | "lat" | "long">,
): readonly NeighborCity[] {
  if (!Object.hasOwn(catalog, location.id)) return [];
  let region = regions.get(location.id);
  if (!region) {
    const [lat, long, rows] = catalog[location.id as keyof typeof catalog] as [
      number,
      number,
      [number, string, number, number, number, number, number, number][],
    ];
    region = {
      lat,
      long,
      cities: rows.map(
        ([uid, town, lat, long, population, q, r, separated]) => ({
          id: `mun-${uid}`,
          town,
          lat,
          long,
          population,
          q,
          r,
          acrossWater: !!separated,
        }),
      ),
    };
    regions.set(location.id, region);
  }
  return Math.abs(region.lat - location.lat) < 0.05 &&
    Math.abs(region.long - location.long) < 0.05
    ? region.cities
    : [];
}
