import type {
  LocationType,
  ScenarioFacilityType,
  ScenarioType,
} from "../Types";
import { isValidLocation } from "../helpers/Locations";
import { cos } from "../helpers/Libm";
import { isConventionalHydro } from "./HydroSites";
import { hexRadius, type HexCoordinate } from "./RegionalGeography";
import { WORLD_LAND_PATHS } from "./WorldLand";

export const LEGACY_REGIONAL_MULTIPLAYER_VERSION = 4;
export const PUBLISHED_SHARED_MULTIPLAYER_VERSION = 5;
export const REGIONAL_MULTIPLAYER_VERSION = 6;
export type TerritorialMapVersion = 1 | 2 | 3 | 4 | 5 | 6;

export function isRegionalMultiplayerVersion(
  version: unknown,
): version is 4 | 5 | 6 {
  return (
    version === LEGACY_REGIONAL_MULTIPLAYER_VERSION ||
    version === PUBLISHED_SHARED_MULTIPLAYER_VERSION ||
    version === REGIONAL_MULTIPLAYER_VERSION
  );
}

export function isTerritorialMapVersion(
  version: unknown,
): version is TerritorialMapVersion {
  return (
    version === 1 ||
    version === 2 ||
    version === 3 ||
    isRegionalMultiplayerVersion(version)
  );
}

export function multiplayerOpeningSite(plant: ScenarioFacilityType) {
  if (isConventionalHydro(plant) || plant.name === "Hydro") return "hydro";
  if (plant.fuel === "Offshore Wind" || plant.name === "Offshore Wind")
    return "offshore";
  if (plant.name === "Geothermal") return "geothermal";
  if (plant.name === "Pumped Hydro") return "pumpedHydro";
  return "land";
}

export type MultiplayerOpeningSite = ReturnType<typeof multiplayerOpeningSite>;
export interface RegionalOpeningPlot {
  kind: MultiplayerOpeningSite;
  hydroSiteId?: string;
  label?: string;
}

export function regionalFleetsForPeers(
  scenario: ScenarioType,
  siteForPlant = multiplayerOpeningSite,
) {
  return (
    scenario.startingFleetSource === "regional" ||
    scenario.facilities.some((plant) => siteForPlant(plant) !== "land")
  );
}

// Model nearby overland lines and short subsea crossings on the same land outline
// the city picker shows. These are game distances, independent of national borders.
const MAX_INTERTIE_KM = 1300;
const MAX_WATER_CROSSING_KM = 250;
const COAST_SAMPLE_KM = 20;
const COAST_SNAP_KM = 55;
const KM_PER_DEGREE = 111.195;

function longitudeDelta(a: number, b: number) {
  return ((a - b + 540) % 360) - 180;
}

type Coordinates = Pick<LocationType, "lat" | "long">;
function distanceKm(a: Coordinates, b: Coordinates) {
  const x =
    longitudeDelta(b.long, a.long) * cos(((a.lat + b.lat) * Math.PI) / 360);
  const y = b.lat - a.lat;
  return Math.sqrt(x * x + y * y) * KM_PER_DEGREE;
}

type Point = { x: number; y: number };
let land: ReturnType<typeof landPolygons> | undefined;
function landPolygons() {
  return WORLD_LAND_PATHS.map((path) => {
    const [coast, ...holes] = path
      .split(/[MZ]/)
      .filter(Boolean)
      .map((ring) =>
        ring.split("L").map((coordinate): Point => {
          const [x, y] = coordinate.split(" ").map(Number);
          return { x, y };
        }),
      );
    return {
      coast,
      holes,
      landings: coast.map(({ x, y }) => ({
        long: (x * 360) / 1000 - 180,
        lat: 90 - (y * 180) / 500,
      })),
      minX: Math.min(...coast.map(({ x }) => x)),
      maxX: Math.max(...coast.map(({ x }) => x)),
      minY: Math.min(...coast.map(({ y }) => y)),
      maxY: Math.max(...coast.map(({ y }) => y)),
    };
  });
}

/** A nearby strait can provide a crossing even when the direct line runs out to sea. */
function canRouteViaCoasts(a: Coordinates, b: Coordinates) {
  const from = coastalLandmass(a);
  const to = coastalLandmass(b);
  if (from < 0 || to < 0) return false;
  const landings = (
    city: Coordinates,
    other: Coordinates,
    coast: Coordinates[],
  ) =>
    coast
      .map((point) => ({ point, km: distanceKm(city, point) }))
      .filter(
        ({ point, km }) =>
          km + distanceKm(point, other) <= MAX_INTERTIE_KM &&
          shortWaterCrossing(city, point, km),
      );
  const departure = landings(a, b, land![from].landings);
  const arrival = landings(b, a, land![to].landings);
  return departure.some((start) =>
    arrival.some((end) => {
      const crossingKm = distanceKm(start.point, end.point);
      return (
        start.km + crossingKm + end.km <= MAX_INTERTIE_KM &&
        shortWaterCrossing(start.point, end.point, crossingKm)
      );
    }),
  );
}

function ringContains(points: Point[], x: number, y: number) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i],
      b = points[j];
    const startsAbove = a.y > y;
    const endsAbove = b.y > y;
    if (
      startsAbove !== endsAbove &&
      x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x
    )
      inside = !inside;
  }
  return inside;
}

export function worldLandmass(lat: number, longitude: number) {
  const x = ((longitudeDelta(longitude, 0) + 180) * 1000) / 360;
  const y = ((90 - lat) * 500) / 180;
  land ??= landPolygons();
  return land.findIndex(
    ({ coast, holes, minX, maxX, minY, maxY }) =>
      x >= minX &&
      x <= maxX &&
      y >= minY &&
      y <= maxY &&
      ringContains(coast, x, y) &&
      !holes.some((hole) => ringContains(hole, x, y)),
  );
}

function coastalLandmass(city: Coordinates) {
  const actual = worldLandmass(city.lat, city.long);
  if (actual >= 0) return actual;
  // The published coastline is coarse enough to put some coastal city centers at sea.
  let nearest = -1;
  let range = COAST_SNAP_KM;
  land!.forEach(({ landings }, index) => {
    for (const point of landings) {
      const km = distanceKm(city, point);
      if (km < range) {
        range = km;
        nearest = index;
      }
    }
  });
  return nearest;
}

function shortWaterCrossing(a: Coordinates, b: Coordinates, km: number) {
  if (km <= MAX_WATER_CROSSING_KM) return true;
  const intervals = Math.ceil(km / COAST_SAMPLE_KM);
  const east = longitudeDelta(b.long, a.long);
  const north = b.lat - a.lat;
  let water = 0;
  for (let i = 0; i < intervals; i++) {
    const fraction = (i + 0.5) / intervals;
    water =
      worldLandmass(a.lat + north * fraction, a.long + east * fraction) >= 0
        ? 0
        : water + km / intervals;
    if (water > MAX_WATER_CROSSING_KM) return false;
  }
  return true;
}

function canConnect(a: LocationType, b: LocationType, km: number) {
  return (
    km > 0 &&
    km <= MAX_INTERTIE_KM &&
    (shortWaterCrossing(a, b, km) || canRouteViaCoasts(a, b))
  );
}

/** Fill seats by the shortest available connection to a city already in the region. */
export function regionalMultiplayerLocations(
  host: LocationType | undefined,
  seatCount: number,
  catalogue: readonly LocationType[],
): LocationType[] | undefined {
  if (!host || seatCount < 2 || seatCount > 4) return undefined;
  const result = [host];
  const assigned = new Set([host.id]);
  while (result.length < seatCount) {
    let closest: LocationType | undefined;
    let closestKm = Infinity;
    for (const city of catalogue) {
      // Echo Summit's shipped weather represents a watershed rather than a customer grid.
      if (assigned.has(city.id) || city.id === "CAMountains") continue;
      for (const linked of result) {
        const km = distanceKm(linked, city);
        if (
          (km < closestKm ||
            (km === closestKm && closest && city.id < closest.id)) &&
          canConnect(linked, city, km)
        ) {
          closest = city;
          closestKm = km;
        }
      }
    }
    if (!closest) return undefined;
    assigned.add(closest.id);
    result.push(closest);
  }
  return result;
}

/** Check the saved roster's links without consulting an index that may have gained cities. */
export function validRegionalMultiplayerLocations(
  cities: readonly LocationType[] | undefined,
  host: LocationType,
): cities is readonly LocationType[] {
  return (
    Array.isArray(cities) &&
    cities.length >= 2 &&
    cities.length <= 4 &&
    cities.every(isValidLocation) &&
    JSON.stringify(cities[0]) === JSON.stringify(host) &&
    new Set(cities.map(({ id }) => id)).size === cities.length &&
    cities.every(
      (city, index) =>
        index === 0 ||
        cities
          .slice(0, index)
          .some((linked) => canConnect(linked, city, distanceKm(linked, city))),
    )
  );
}

/** Project city bearings onto a bounded board with room for expansion and trade. */
export function regionalMultiplayerAnchors(
  cities: readonly LocationType[],
  distance: number,
): HexCoordinate[] {
  const origin = cities[0].long;
  const center = cities.reduce(
    ({ lat, east }, city) => ({
      lat: lat + city.lat / cities.length,
      east: east + longitudeDelta(city.long, origin) / cities.length,
    }),
    { lat: 0, east: 0 },
  );
  const longitudeScale = cos((center.lat * Math.PI) / 180);
  const offsets = cities.map((city) => {
    const r = ((center.lat - city.lat) * 2) / Math.sqrt(3);
    const east = longitudeDelta(city.long, origin) - center.east;
    return { q: east * longitudeScale - r / 2, r };
  });
  const scale = distance / Math.max(...offsets.map(hexRadius));
  return offsets.map(({ q, r }) => ({ q: q * scale, r: r * scale }));
}
