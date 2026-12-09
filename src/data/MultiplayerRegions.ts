import { LOCATIONS } from "../Constants";
import type {
  LocationType,
  ScenarioFacilityType,
  ScenarioType,
} from "../Types";
import { getScenarioLocation } from "../helpers/Locations";
import { cos } from "../helpers/Libm";
import { isConventionalHydro } from "./HydroSites";
import { hexRadius, type HexCoordinate } from "./RegionalGeography";

/** Version 4 openings. Keep the city order and location metadata stable for saved matches. */
export const REGIONAL_MULTIPLAYER_VERSION = 4;

export function multiplayerOpeningSite(plant: ScenarioFacilityType) {
  if (isConventionalHydro(plant) || plant.name === "Hydro") return "hydro";
  if (plant.fuel === "Offshore Wind" || plant.name === "Offshore Wind")
    return "offshore";
  if (plant.name === "Geothermal") return "geothermal";
  return "land";
}

export type MultiplayerOpeningSite = ReturnType<typeof multiplayerOpeningSite>;
export interface RegionalOpeningPlot {
  kind: MultiplayerOpeningSite;
  hydroSiteId?: string;
}

// City coordinates and weather keys come from public/data/weather/index.json. A modelled
// region stays within one power market, currency and time zone.
const texas = {
  country: "United States",
  region: "North America",
  admin: "TX",
  timeZone: "America/Chicago",
};
const california = {
  ...texas,
  admin: "CA",
  timeZone: "America/Los_Angeles",
};
const regions: readonly (readonly LocationType[])[] = [
  [
    {
      ...texas,
      id: "Austin",
      name: "Austin, TX",
      lat: 30.2672,
      long: -97.7431,
      elevation: 157,
    },
    {
      ...texas,
      id: "Houston",
      name: "Houston, TX",
      lat: 29.7604,
      long: -95.3698,
      elevation: 20,
      offshore: true,
    },
    {
      ...texas,
      id: "SanAntonio",
      name: "San Antonio, TX",
      lat: 29.4241,
      long: -98.4936,
      elevation: 203,
    },
    {
      ...texas,
      id: "Dallas",
      name: "Dallas, TX",
      lat: 32.7767,
      long: -96.797,
      elevation: 137,
    },
  ],
  [
    LOCATIONS.SF,
    {
      ...california,
      id: "Sacramento",
      name: "Sacramento, CA",
      lat: 38.5816,
      long: -121.4944,
      elevation: 22,
    },
    {
      ...california,
      id: "Fresno",
      name: "Fresno, CA",
      lat: 36.7378,
      long: -119.7871,
      elevation: 91,
    },
    LOCATIONS.LA,
  ],
];

/** The selected city always belongs to the first company. Region order fills the other seats. */
export function regionalMultiplayerLocations(
  scenario: ScenarioType | undefined,
): readonly LocationType[] | undefined {
  const location = getScenarioLocation(scenario);
  if (
    !location ||
    !scenario ||
    !Array.isArray(scenario.facilities) ||
    scenario.startingInterties?.length ||
    (scenario.startingFleetSource !== "regional" &&
      scenario.facilities.some(
        (plant) =>
          !plant ||
          multiplayerOpeningSite(plant) !== "land" ||
          plant.name === "Pumped Hydro",
      ))
  )
    return undefined;

  const region = regions.find((cities) =>
    cities.some(
      (city) =>
        city.id === location.id &&
        city.lat === location.lat &&
        city.long === location.long,
    ),
  );
  return region && [location, ...region.filter(({ id }) => id !== location.id)];
}

/** Project city bearings onto a bounded board with room for expansion and trade. */
export function regionalMultiplayerAnchors(
  cities: readonly LocationType[],
  distance: number,
): HexCoordinate[] {
  const center = cities.reduce(
    ({ lat, long }, city) => ({
      lat: lat + city.lat / cities.length,
      long: long + city.long / cities.length,
    }),
    { lat: 0, long: 0 },
  );
  const longitudeScale = cos((center.lat * Math.PI) / 180);
  const offsets = cities.map((city) => {
    const r = ((center.lat - city.lat) * 2) / Math.sqrt(3);
    return { q: (city.long - center.long) * longitudeScale - r / 2, r };
  });
  const scale = distance / Math.max(...offsets.map(hexRadius));
  return offsets.map(({ q, r }) => ({ q: q * scale, r: r * scale }));
}
