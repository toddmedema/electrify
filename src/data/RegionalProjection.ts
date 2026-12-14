import type { LocationType } from "../Types";
import type { HexCoordinate } from "./RegionalGeography";
import { cos } from "../helpers/Libm";
import surveyedCenters from "./RegionalMapCenters.json";

export type GeographicPoint = Pick<LocationType, "lat" | "long">;

const mapCenters: Readonly<
  Partial<Record<string, { sampled: GeographicPoint; center: GeographicPoint }>>
> = surveyedCenters;

/** A mod reusing a surveyed ID must match the original weather sample
 * before it can use the relocated atlas row. */
export function regionalAtlasCenter(
  location: Pick<LocationType, "id" | "lat" | "long">,
): GeographicPoint | undefined {
  const entry = Object.hasOwn(mapCenters, location.id)
    ? mapCenters[location.id]
    : undefined;
  if (!entry) return location;
  return Math.abs(entry.sampled.lat - location.lat) < 0.05 &&
    Math.abs(entry.sampled.long - location.long) < 0.05
    ? entry.center
    : undefined;
}

export function regionalMapCenter(
  location: Pick<LocationType, "id" | "lat" | "long">,
): GeographicPoint {
  return regionalAtlasCenter(location) ?? location;
}

const KM_PER_DEGREE = 111.195;
const HEX_ROW_HEIGHT = Math.sqrt(3) / 2;
const MIN_TILE_KM = 10;

export const wrapLongitude = (longitude: number) =>
  ((((longitude + 180) % 360) + 360) % 360) - 180;

export interface RegionalProjection {
  tileKm: number;
  project(point: GeographicPoint): HexCoordinate;
  coordinates(cell: HexCoordinate): GeographicPoint;
}

export function regionalProjection(
  center: GeographicPoint,
  tileKm = MIN_TILE_KM,
): RegionalProjection {
  const longitudeKm = Math.max(
    1,
    KM_PER_DEGREE * cos((center.lat * Math.PI) / 180),
  );
  return {
    tileKm,
    project({ lat, long }) {
      const r =
        ((center.lat - lat) * KM_PER_DEGREE) / (tileKm * HEX_ROW_HEIGHT);
      return {
        q: (wrapLongitude(long - center.long) * longitudeKm) / tileKm - r / 2,
        r,
      };
    },
    coordinates({ q, r }) {
      return {
        lat: center.lat - (r * tileKm * HEX_ROW_HEIGHT) / KM_PER_DEGREE,
        long: wrapLongitude(center.long + ((q + r / 2) * tileKm) / longitudeKm),
      };
    },
  };
}

export function nearestRegionalHex({ q, r }: HexCoordinate): HexCoordinate {
  const s = -q - r;
  const roundedQ = Math.round(q);
  const roundedR = Math.round(r);
  const roundedS = Math.round(s);
  const dq = Math.abs(roundedQ - q);
  const dr = Math.abs(roundedR - r);
  const ds = Math.abs(roundedS - s);
  if (dq >= dr && dq >= ds) return { q: -roundedR - roundedS, r: roundedR };
  if (dr >= ds) return { q: roundedQ, r: -roundedQ - roundedS };
  return { q: roundedQ, r: roundedR };
}

export function sharedRegionalProjection(
  locations: readonly GeographicPoint[],
  anchorRadius: number,
) {
  const first = locations[0];
  const latitudes = locations.map(({ lat }) => lat);
  const longitudes = locations.map(({ long }) =>
    wrapLongitude(long - first.long),
  );
  const center = {
    lat: (Math.min(...latitudes) + Math.max(...latitudes)) / 2,
    long: wrapLongitude(
      first.long + (Math.min(...longitudes) + Math.max(...longitudes)) / 2,
    ),
  };
  const unit = regionalProjection(center, 1);
  const extent = Math.max(
    ...locations.map((location) => {
      const { q, r } = unit.project(location);
      return Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
    }),
  );
  return regionalProjection(
    center,
    Math.max(MIN_TILE_KM, extent / anchorRadius),
  );
}
