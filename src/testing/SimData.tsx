import { weatherLocationIds } from "../helpers/WeatherLocations";
import * as fs from "fs";
import * as path from "path";
import { LOCATIONS } from "../Constants";
import type { CityType } from "../data/Cities";
import {
  DataCenterCustomerSources,
  parseDataCenterCustomerSources,
} from "../data/DataCenterCustomers";
import { initEconomyFromCsv } from "../data/Economy";
import { initFuelPricesFromCsv } from "../data/FuelPrices";
import { initWeatherFromBinary } from "../data/Weather";
import { loadPhysicalSoloWaterFromDisk } from "./PhysicalSoloWater";
import { getLocation, isValidLocationId } from "../helpers/Locations";
import { LocationIdType, LocationType } from "../Types";

// In the browser these files are downloaded from /data; headless we read the same ones off disk.
const DATA_DIR = path.resolve(__dirname, "..", "..", "public", "data");
const WEATHER_DIR = path.join(DATA_DIR, "weather");

let downloaded: { [id: string]: LocationType } | undefined;
let dataCenterCustomers: DataCenterCustomerSources | undefined;

/** The data-center setup's customer sources, read from the file the browser downloads. */
export function loadDataCenterCustomerSources(): DataCenterCustomerSources {
  if (!dataCenterCustomers) {
    dataCenterCustomers = parseDataCenterCustomerSources(
      JSON.parse(
        fs.readFileSync(
          path.join(DATA_DIR, "data-center-customers.json"),
          "utf8",
        ),
      ),
    );
  }
  return dataCenterCustomers;
}

/**
 * The cities whose weather has been downloaded, read from the same index the picker uses.
 *
 * The browser fetches it; here it is one file read, cached for the process. Without it `--location
 * Reykjavik` would be refused by a headless run for a city the game itself offers, since LOCATIONS
 * only holds the six that ship in the bundle.
 */
function downloadedLocations(): { [id: string]: LocationType } {
  if (!downloaded) {
    const file = path.join(WEATHER_DIR, "index.json");
    downloaded = fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file, "utf8")).cities || {}
      : {};
  }
  return downloaded as { [id: string]: LocationType };
}

/**
 * Where a headless run may be played: anywhere in the bundle or in the downloaded index.
 */
export function getSimLocation(id: LocationIdType): LocationType | undefined {
  return getLocation(id) || downloadedLocations()[id];
}

export function simLocationIds(): string[] {
  return Object.keys({ ...LOCATIONS, ...downloadedLocations() });
}

/** The same shipped city catalogue used by custom setup. */
export function simCities(): CityType[] {
  return Object.values({ ...LOCATIONS, ...downloadedLocations() })
    .map((city): LocationType => ({
      ...LOCATIONS[city.id],
      ...city,
      resources: city.resources ?? LOCATIONS[city.id]?.resources,
    }))
    .filter((city): city is CityType => !!city.region);
}

/** Whether the separately generated weather assets needed for a headless run are present. */
export function hasSimWeather(
  locationOrId: LocationIdType | LocationType,
): boolean {
  const id = typeof locationOrId === "string" ? locationOrId : locationOrId.id;
  if (!isValidLocationId(id)) {
    return false;
  }
  const location =
    typeof locationOrId === "string" ? getSimLocation(id) : locationOrId;
  return weatherLocationIds(location ?? id).every((weatherId) =>
    fs.existsSync(path.join(WEATHER_DIR, `${weatherId}.bin`)),
  );
}

/**
 * Loads this city and its watershed from disk alongside the shipped fuel and economic record.
 * Previously loaded cities remain available to other simulations in this process.
 */
export function loadSimData(locationOrId: LocationIdType | LocationType) {
  const locationId =
    typeof locationOrId === "string" ? locationOrId : locationOrId.id;
  // Now that a location id is any string rather than a checked union, it can't go into a path
  // unexamined -- and "no such file" thrown from deep inside readFileSync is a worse error than
  // this one anyway
  if (!isValidLocationId(locationId)) {
    throw new Error(`Invalid location id "${locationId}"`);
  }
  const location =
    typeof locationOrId === "string"
      ? getSimLocation(locationId)
      : locationOrId;
  loadPhysicalSoloWaterFromDisk();
  const weatherIds = weatherLocationIds(location ?? locationId);
  weatherIds.forEach((id) => {
    const file = path.join(DATA_DIR, "weather", `${id}.bin`);
    if (!fs.existsSync(file)) {
      throw new Error(
        `No weather data for "${id}" - run: node scripts/fetch-weather.js ${id}`,
      );
    }
    // Node hands back a Buffer that may be a window onto a larger pool, so the exact byte range
    // has to be sliced out rather than the whole underlying ArrayBuffer handed over
    const bytes = fs.readFileSync(file);
    initWeatherFromBinary(
      id,
      bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer,
      true,
    );
  });
  initFuelPricesFromCsv(
    fs.readFileSync(path.join(DATA_DIR, "FuelPricesRaw.csv"), "utf8"),
  );
  initEconomyFromCsv(
    fs.readFileSync(path.join(DATA_DIR, "EconomyRaw.csv"), "utf8"),
  );
}
