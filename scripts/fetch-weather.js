#!/usr/bin/env node
/**
 * Downloads a city's weather record from the Open-Meteo ERA5 archive and writes it as the packed
 * binary the game loads. See scripts/cities.json for the catalogue this reads, and
 * src/data/WeatherBinary.tsx for the decoder that has to agree with encodeWeather below.
 *
 * The game only simulates DAYS_PER_MONTH = 1, so a location's entire record is twelve days a year
 * from 1980 through 2025: 13,248 hourly readings, 65KB packed, or 78KB with offshore wind. That is also
 * why this fetches one day per month rather than the whole forty years - the archive API is billed
 * by location-days, and the days that are never simulated would cost thirty times as much as the
 * ones that are.
 *
 * Rate limits are the binding constraint, not bandwidth. Open-Meteo's free tier allows roughly
 * 600 location-days a minute, 5,000 an hour and 10,000 a day. A 1980-2025 city costs 552
 * location-days, or 1,104 when its offshore point is fetched too, so a run gets through roughly
 * nine onshore cities or four offshore cities an hour before the API starts refusing. Everything
 * here is built around that: cities are written out as each small batch finishes, an already
 * written city is skipped, and a run that gets cut off by the daily limit stops cleanly and
 * leaves the rest for the next one. Filling all of scripts/cities.json takes a couple of weeks
 * of daily runs, or one run against a key with a higher limit.
 *
 *   node scripts/fetch-weather.js                 # every city that has no data yet
 *   node scripts/fetch-weather.js Tokyo Nairobi   # just these
 *   node scripts/fetch-weather.js --limit 10      # at most ten cities this run
 *   node scripts/fetch-weather.js --force PIT     # refetch one that already has data
 *   node scripts/fetch-weather.js --list          # what is fetched, what is missing
 *   node scripts/fetch-weather.js --reindex       # rewrite index.json from the catalogue and disk
 *   node scripts/update-weather.js                 # extend existing files through last year
 *   node scripts/update-weather.js --through 2030  # extend through a fixed complete year
 */
const fs = require("fs");
const path = require("path");
const { isDeepStrictEqual } = require("node:util");
const { writeWeatherFile } = require("./write-weather-file");
const {
  MAGIC,
  HEADER_BYTES,
  BASE_BYTES_PER_ROW,
  OFFSHORE_BYTES_PER_ROW,
  FLAG_OFFSHORE_WIND,
  parseWeatherHeader,
} = require("../src/data/WeatherFileHeader.ts");

const CATALOGUE = require("./cities.json");
const OUT_DIR = path.resolve(__dirname, "..", "public", "data", "weather");
const INDEX_FILE = path.join(OUT_DIR, "index.json");
const API = "https://archive-api.open-meteo.com/v1/archive";

// The record every location is expected to have. STARTING_YEAR has to match WEATHER_STARTING_YEAR
// in src/data/Weather.tsx: the game turns a date into a row offset by counting years from it.
const STARTING_YEAR = 1980;
const ENDING_YEAR = 2025;
const MONTHS_PER_YEAR = 12;
const HOURS_PER_DAY = 24;
// Which day of each month stands in for the month. Mid-month is unbiased within the month, and
// no country has ever moved its clocks on the 15th - a day that gains or loses an hour would come
// back with 23 or 25 readings instead of 24.
const SAMPLE_DAY = 15;

// The binary layout, version 2. The scales are written into the header rather than agreed with
// the decoder in a comment, so this file and src/data/WeatherBinary.tsx cannot drift apart.
const VERSION = 2;
const TEMP_SCALE = 10; // int16 tenths of a degree C
const WIND_SCALE = 2; // uint8 half kph, so up to 127.5kph
const PRECIP_SCALE = 5; // uint8 fifths of a mm, so up to 51mm in an hour

// Locations per request. Purely an efficiency knob: the API charges per location-day either way,
// but twenty locations in one request is twenty times fewer round trips.
const LOCATIONS_PER_REQUEST = 20;
// Cities fetched together and written out together. A batch cut off part way through - which is
// how most runs end, since the daily limit lands wherever it lands - loses whatever it had
// fetched for every city in it, so this is deliberately small. It costs nothing to keep it that
// way: the API bills per location-day whatever the batch size, and even at two locations a
// request the round trips are far below what the rate limit allows to be spent.
const CITIES_PER_BATCH = 2;

// Self-imposed ceilings, a little under what the free tier actually allows, counted in
// location-days. Staying under them is much faster than being told to go away and retry.
const BUDGETS = [
  { windowMs: 60 * 1000, limit: 550 },
  { windowMs: 60 * 60 * 1000, limit: 4800 },
  { windowMs: 24 * 60 * 60 * 1000, limit: 9500 },
];
const RETRY_LIMIT = 5;
// A request that has not answered in this long is treated as lost and made again. Without it a
// socket that dies quietly - a laptop suspending mid-run is the usual way - hangs the whole run
// on a promise that will never settle, several hours from where anyone is watching.
const REQUEST_TIMEOUT_MS = 60 * 1000;

function usage() {
  process.stdout.write(
    fs
      .readFileSync(__filename, "utf8")
      .split("\n")
      .filter((line) => line.startsWith(" *   node"))
      .map((line) => line.replace(" *  ", ""))
      .join("\n") + "\n",
  );
}

const args = require.main === module ? process.argv.slice(2) : [];
const options = {
  force: false,
  list: false,
  limit: Infinity,
  ids: [],
  update: false,
  reindex: false,
  through: ENDING_YEAR,
};
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--help" || arg === "-h") {
    usage();
    process.exit(0);
  } else if (arg === "--force") {
    options.force = true;
  } else if (arg === "--list") {
    options.list = true;
  } else if (arg === "--reindex") {
    options.reindex = true;
  } else if (arg === "--update") {
    options.update = true;
  } else if (arg === "--through") {
    options.through = Number(args[++i]);
    if (!Number.isInteger(options.through) || options.through < STARTING_YEAR) {
      fail(`--through needs a year no earlier than ${STARTING_YEAR}`);
    }
  } else if (arg === "--limit") {
    options.limit = Number(args[++i]);
    if (!Number.isFinite(options.limit) || options.limit < 1) {
      fail("--limit needs a positive number");
    }
  } else if (arg.startsWith("-")) {
    fail(`Unknown flag ${arg}`);
  } else {
    options.ids.push(arg);
  }
}
if (options.update && options.through >= new Date().getFullYear()) {
  fail("--through must name a fully completed calendar year");
}

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function log(message) {
  process.stdout.write(`${message}\n`);
}

/**
 * The name the game shows. State for the United States and Canada, where the city alone is
 * ambiguous and the state is what everyone says anyway, and the country everywhere else.
 */
function displayName(city) {
  return `${city.city}, ${city.admin || city.country}`;
}

function binaryPath(id) {
  return path.join(OUT_DIR, `${id}.bin`);
}

// Missing or damaged downloads are eligible for a fresh fetch. File access failures must
// surface instead of silently dropping a readable city from the index.
function availableWeather(city) {
  let file;
  try {
    file = fs.readFileSync(binaryPath(city.id));
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
  try {
    return inspectPackedWeather(city, file);
  } catch {
    return undefined;
  }
}

function readIndex() {
  try {
    return JSON.parse(fs.readFileSync(INDEX_FILE, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return { cities: {} };
    throw error;
  }
}

/**
 * Rewrites the index from what is actually on disk.
 *
 * Built by listing the directory rather than by appending to whatever was there before, so a
 * hand-deleted .bin drops out of the picker instead of turning into a 404 on the loading screen.
 */
function writeIndex(fetched) {
  const previous = readIndex();
  const cities = {};
  CATALOGUE.cities.forEach((city) => {
    if (city.hidden) {
      return; // Watershed-only records ship beside cities but are not playable locations.
    }
    const entry = fetched[city.id] || previous.cities[city.id];
    if (!entry) return;
    const record = availableWeather(city);
    if (!record) return;
    cities[city.id] = {
      id: city.id,
      name: displayName(city),
      ...(city.aliases?.length ? { aliases: city.aliases } : {}),
      region: city.region,
      country: city.country,
      ...(city.admin ? { admin: city.admin } : {}),
      lat: city.lat,
      long: city.long,
      timeZone: entry.timeZone,
      ...(entry.elevation === undefined ? {} : { elevation: entry.elevation }),
      ...(city.offshore && record.offshore ? { offshore: true } : {}),
      ...(city.weatherSource ? { source: city.weatherSource } : {}),
      startingYear: STARTING_YEAR,
      endingYear: record.endingYear,
    };
  });
  const index = {
    comment:
      "Generated by scripts/fetch-weather.js - every city the game can actually be played in, being exactly the ones with a .bin beside this file. Do not edit by hand.",
    source:
      "ERA5 reanalysis via Open-Meteo unless a city entry identifies an override",
    updated: previous.updated,
    cities,
  };
  if (!isDeepStrictEqual(index, previous)) {
    index.updated = new Date().toISOString().slice(0, 10);
    writeWeatherFile(INDEX_FILE, JSON.stringify(index, null, 2) + "\n");
  }
  return Object.keys(cities).length;
}

// Rolling record of when location-days were spent, so a request can wait rather than be refused
const spent = [];

function budgetWaitMs() {
  const now = Date.now();
  let wait = 0;
  BUDGETS.forEach((budget) => {
    const since = now - budget.windowMs;
    const inWindow = spent.filter((entry) => entry.at > since);
    const used = inWindow.reduce((total, entry) => total + entry.cost, 0);
    if (used >= budget.limit && inWindow.length > 0) {
      wait = Math.max(wait, inWindow[0].at + budget.windowMs - now + 1000);
    }
  });
  return wait;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * How long to wait out a refusal, by which limit was hit. The daily one is not worth waiting for
 * inside a run, so it ends the run instead and the next one picks up the remaining cities.
 */
function backoffMs(reason) {
  if (/daily/i.test(reason)) {
    return null;
  }
  if (/hourly/i.test(reason)) {
    return 10 * 60 * 1000;
  }
  return 65 * 1000;
}

class DailyLimitReached extends Error {}

/**
 * One day of hourly readings for a batch of locations, retried through the API's refusals.
 *
 * Onshore requests resolve the city's timezone. Offshore requests reuse it so row 18 still means
 * six in the evening for the player even when the sampling point crosses a timezone boundary.
 * Selecting sea cells explicitly also prevents the API's default land preference from quietly
 * substituting a coastal land cell for an offshore coordinate.
 */
async function fetchDay(batch, year, month, timeZones = null) {
  const date = `${year}-${String(month).padStart(2, "0")}-${SAMPLE_DAY}`;
  const offshore = batch.every((point) => point.offshore);
  if (!offshore && batch.some((point) => point.offshore)) {
    throw new Error("Onshore and offshore points must be fetched separately");
  }
  const hourly = offshore
    ? "wind_speed_10m"
    : "temperature_2m,wind_speed_10m,cloud_cover,precipitation";
  const timeZone = encodeURIComponent(timeZones?.join(",") || "auto");
  const url =
    `${API}?latitude=${batch.map((c) => c.lat).join(",")}` +
    `&longitude=${batch.map((c) => c.long).join(",")}` +
    `&start_date=${date}&end_date=${date}` +
    `&hourly=${hourly}&wind_speed_unit=kmh&timezone=${timeZone}` +
    `&models=era5&cell_selection=${offshore ? "sea" : "land"}`;

  for (let attempt = 0; ; attempt++) {
    const wait = budgetWaitMs();
    if (wait > 0) {
      await sleep(wait);
    }
    spent.push({ at: Date.now(), cost: batch.length });
    let response;
    try {
      response = await fetch(url, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (e) {
      if (attempt >= RETRY_LIMIT) {
        throw e;
      }
      await sleep(5000 * (attempt + 1));
      continue;
    }
    const body = await response.text();
    if (response.ok) {
      const parsed = JSON.parse(body);
      // A single location comes back as an object rather than a one-element array
      return Array.isArray(parsed) ? parsed : [parsed];
    }
    if (response.status === 429) {
      const pause = backoffMs(body);
      if (pause === null) {
        throw new DailyLimitReached(
          "Open-Meteo's daily limit is spent; run again tomorrow to continue",
        );
      }
      log(`  rate limited, waiting ${Math.round(pause / 1000)}s`);
      await sleep(pause);
      continue;
    }
    throw new Error(`${response.status} from the archive API: ${body}`);
  }
}

/**
 * Straightens one location's day into exactly 24 readings per field.
 *
 * Two things can be wrong with what comes back. A gap - ERA5 has a few - arrives as null, and is
 * filled from the neighbouring hour rather than being allowed to become a zero, because a zero
 * degree hour in July is a worse lie than a repeated one. And although the 15th never gains or
 * loses an hour to daylight saving, a zone that changed its standard offset on that date
 * historically could still come back short or long, so the day is trimmed or padded to 24.
 */
function readField(hourly, field, cityId, date) {
  const raw = hourly[field];
  if (!raw) {
    throw new Error(`${cityId} ${date}: the API returned no ${field}`);
  }
  const values = [];
  for (let hour = 0; hour < HOURS_PER_DAY; hour++) {
    let value = raw[Math.min(hour, raw.length - 1)];
    if (value === null || value === undefined) {
      value = values.length > 0 ? values[values.length - 1] : null;
    }
    values.push(value);
  }
  // A leading gap can only be filled backwards, once the rest of the day is known
  const firstReal = values.findIndex((v) => v !== null);
  if (firstReal === -1) {
    throw new Error(`${cityId} ${date}: every ${field} reading is missing`);
  }
  for (let hour = 0; hour < firstReal; hour++) {
    values[hour] = values[firstReal];
  }
  return values;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Packs the rows into the file the game downloads: a 16 byte header describing the layout, then
 * one 5 or 6 byte row per hour, oldest first.
 *
 * The scales are the whole trick. Temperature keeps a tenth of a degree in an int16 because the
 * demand curve reads it directly; cloud cover is already a percentage; wind lands in half kph
 * steps and precipitation in fifths of a millimetre, both far finer than anything the simulation
 * can tell apart. 57-69KB a location, against 265KB of CSV, and no parser on the loading screen.
 */
function encodeWeather(city, rows, endingYear = ENDING_YEAR) {
  // The catalogue determines whether this location can use offshore wind. Ignore any stale
  // offshore readings when a location no longer has an offshore sampling point.
  const offshore = Boolean(city.offshore);
  if (offshore && !rows.every((row) => Number.isFinite(row.windOffshoreKph))) {
    throw new Error(city.id + ": offshore wind is missing or invalid");
  }
  const bytesPerRow = offshore ? OFFSHORE_BYTES_PER_ROW : BASE_BYTES_PER_ROW;
  const buffer = Buffer.alloc(HEADER_BYTES + rows.length * bytesPerRow);
  buffer.write(MAGIC, 0, "ascii");
  buffer.writeUInt8(VERSION, 4);
  buffer.writeUInt8(MONTHS_PER_YEAR, 5); // days per year, one per month
  buffer.writeUInt8(HOURS_PER_DAY, 6);
  buffer.writeUInt8(bytesPerRow, 7);
  buffer.writeUInt16LE(STARTING_YEAR, 8);
  buffer.writeUInt16LE(endingYear - STARTING_YEAR + 1, 10);
  buffer.writeUInt8(TEMP_SCALE, 12);
  buffer.writeUInt8(WIND_SCALE, 13);
  buffer.writeUInt8(PRECIP_SCALE, 14);
  buffer.writeUInt8(offshore ? FLAG_OFFSHORE_WIND : 0, 15);

  rows.forEach((row, index) => {
    const at = HEADER_BYTES + index * bytesPerRow;
    buffer.writeInt16LE(
      clamp(Math.round(row.tempC * TEMP_SCALE), -32768, 32767),
      at,
    );
    buffer.writeUInt8(clamp(Math.round(row.cloudPct), 0, 100), at + 2);
    buffer.writeUInt8(
      clamp(Math.round(row.windKph * WIND_SCALE), 0, 255),
      at + 3,
    );
    buffer.writeUInt8(
      clamp(Math.round(row.precipMm * PRECIP_SCALE), 0, 255),
      at + 4,
    );
    if (offshore) {
      // Half-kph uint8 clips at 127.5kph. That is already well beyond the turbine's cut-out
      // speed at hub height, so a clipped storm and the true storm both produce zero.
      buffer.writeUInt8(
        clamp(Math.round(row.windOffshoreKph * WIND_SCALE), 0, 255),
        at + 5,
      );
    }
  });
  return buffer;
}

function cityMetadata(city, observation) {
  if (!observation?.timezone) {
    throw new Error(`${city.id}: archive returned incomplete city metadata`);
  }
  return {
    timeZone: observation.timezone,
    ...(Number.isFinite(observation.elevation)
      ? { elevation: observation.elevation }
      : {}),
  };
}

/**
 * Fetches one batch of cities together, a day at a time across all of them.
 *
 * Batching this way rather than city by city is what keeps the request count down: one request
 * carries the same calendar day for every city in the batch.
 */
async function fetchBatch(
  batch,
  firstYear = STARTING_YEAR,
  lastYear = ENDING_YEAR,
  offshoreOnly = false,
) {
  const rows = new Map(batch.map((city) => [city.id, []]));
  const meta = new Map();
  const indexedCities = offshoreOnly ? readIndex().cities : {};
  const points = batch.flatMap((city) =>
    offshoreOnly
      ? [
          {
            city,
            id: `${city.id} offshore`,
            lat: city.offshore.lat,
            long: city.offshore.long,
            offshore: true,
          },
        ]
      : [
          {
            city,
            id: city.id,
            lat: city.lat,
            long: city.long,
            offshore: false,
          },
          ...(city.offshore
            ? [
                {
                  city,
                  id: `${city.id} offshore`,
                  lat: city.offshore.lat,
                  long: city.offshore.long,
                  offshore: true,
                },
              ]
            : []),
        ],
  );

  const pointGroups = [
    points.filter((point) => !point.offshore),
    points.filter((point) => point.offshore),
  ].filter((group) => group.length > 0);

  for (let year = firstYear; year <= lastYear; year++) {
    for (let month = 1; month <= MONTHS_PER_YEAR; month++) {
      const daily = new Map();
      for (const group of pointGroups) {
        for (let at = 0; at < group.length; at += LOCATIONS_PER_REQUEST) {
          const slice = group.slice(at, at + LOCATIONS_PER_REQUEST);
          const timeZones = slice[0].offshore
            ? slice.map((point) => {
                const timeZone =
                  meta.get(point.city.id)?.timeZone ||
                  indexedCities[point.city.id]?.timeZone;
                if (!timeZone) {
                  throw new Error(
                    `${point.city.id}: no city timezone for offshore weather`,
                  );
                }
                return timeZone;
              })
            : null;
          const results = await fetchDay(slice, year, month, timeZones);
          if (results.length !== slice.length) {
            throw new Error(
              `Asked for ${slice.length} locations and got ${results.length} back`,
            );
          }
          slice.forEach((point, index) => {
            const result = results[index];
            const date = `${year}-${month}`;
            if (point.offshore) {
              const windOffshore = readField(
                result.hourly,
                "wind_speed_10m",
                point.id,
                date,
              );
              daily.set(point.city.id, {
                ...daily.get(point.city.id),
                windOffshore,
              });
              return;
            }
            const temp = readField(
              result.hourly,
              "temperature_2m",
              point.id,
              date,
            );
            const wind = readField(
              result.hourly,
              "wind_speed_10m",
              point.id,
              date,
            );
            const cloud = readField(
              result.hourly,
              "cloud_cover",
              point.id,
              date,
            );
            const precip = readField(
              result.hourly,
              "precipitation",
              point.id,
              date,
            );
            daily.set(point.city.id, {
              ...daily.get(point.city.id),
              temp,
              wind,
              cloud,
              precip,
            });
            if (!meta.has(point.city.id)) {
              meta.set(point.city.id, cityMetadata(point.city, result));
            }
          });
        }
      }
      batch.forEach((city) => {
        const reading = daily.get(city.id);
        if (offshoreOnly) {
          if (!reading?.windOffshore) {
            throw new Error(
              `${city.id} ${year}-${month}: incomplete offshore weather response`,
            );
          }
          for (let hour = 0; hour < HOURS_PER_DAY; hour++) {
            rows.get(city.id).push({
              windOffshoreKph: reading.windOffshore[hour],
            });
          }
          return;
        }
        if (
          !reading ||
          !reading.temp ||
          (city.offshore && !reading.windOffshore)
        ) {
          throw new Error(
            `${city.id} ${year}-${month}: incomplete weather response`,
          );
        }
        for (let hour = 0; hour < HOURS_PER_DAY; hour++) {
          rows.get(city.id).push({
            tempC: reading.temp[hour],
            windKph: reading.wind[hour],
            windOffshoreKph: reading.windOffshore?.[hour],
            cloudPct: reading.cloud[hour],
            precipMm: reading.precip[hour],
          });
        }
      });
    }
    if ((year - firstYear + 1) % 10 === 0 || year === lastYear) {
      log(`  through ${year}`);
    }
  }
  return { rows, meta };
}

function inspectPackedWeather(city, file) {
  const header = parseWeatherHeader(
    new DataView(file.buffer, file.byteOffset, file.byteLength),
  );
  if (
    header.daysPerYear !== MONTHS_PER_YEAR ||
    header.hoursPerDay !== HOURS_PER_DAY ||
    header.startingYear !== STARTING_YEAR
  ) {
    throw new Error(`${city.id}: incompatible weather calendar`);
  }
  return {
    file,
    bytesPerRow: file.readUInt8(7),
    offshore: header.offshore,
    endingYear: header.startingYear + header.yearCount - 1,
  };
}

// An extension or offshore upgrade reuses existing bytes, so the encoder must agree with
// their scales. Other nonzero scales are perfectly playable and can still be indexed.
function hasEncoderScales(file) {
  return (
    file[12] === TEMP_SCALE &&
    file[13] === WIND_SCALE &&
    file[14] === PRECIP_SCALE
  );
}

function publishPackedWeather(city, file) {
  inspectPackedWeather(city, file);
  writeWeatherFile(binaryPath(city.id), file);
}

/**
 * Adds an offshore byte to each row of an existing onshore-only file without changing any of its
 * established readings. This is both cheaper than refetching the city and keeps seeded historical
 * simulations byte-for-byte stable when offshore wind is enabled for a shipped location later.
 */
function addOffshoreWeather(entry, offshoreRows) {
  const rowCount = (entry.file.length - HEADER_BYTES) / BASE_BYTES_PER_ROW;
  if (
    entry.bytesPerRow !== BASE_BYTES_PER_ROW ||
    offshoreRows.length !== rowCount ||
    !offshoreRows.every((row) => Number.isFinite(row.windOffshoreKph))
  ) {
    throw new Error("Offshore weather does not match the existing file");
  }

  const upgraded = Buffer.alloc(
    HEADER_BYTES + rowCount * OFFSHORE_BYTES_PER_ROW,
  );
  entry.file.copy(upgraded, 0, 0, HEADER_BYTES);
  upgraded.writeUInt8(VERSION, 4);
  upgraded.writeUInt8(OFFSHORE_BYTES_PER_ROW, 7);
  upgraded.writeUInt8(FLAG_OFFSHORE_WIND, 15);
  offshoreRows.forEach((row, index) => {
    const oldAt = HEADER_BYTES + index * BASE_BYTES_PER_ROW;
    const newAt = HEADER_BYTES + index * OFFSHORE_BYTES_PER_ROW;
    entry.file.copy(upgraded, newAt, oldAt, oldAt + BASE_BYTES_PER_ROW);
    upgraded.writeUInt8(
      clamp(Math.round(row.windOffshoreKph * WIND_SCALE), 0, 255),
      newAt + BASE_BYTES_PER_ROW,
    );
  });
  return upgraded;
}

function extendPackedWeather(entry, newRows, endingYear) {
  const encoded = encodeWeather(
    { ...entry.city, offshore: entry.bytesPerRow === OFFSHORE_BYTES_PER_ROW },
    newRows,
    endingYear,
  );
  if (encoded.readUInt8(7) !== entry.bytesPerRow) {
    throw new Error("Fetched weather layout does not match the existing file");
  }
  const extended = Buffer.concat([entry.file, encoded.subarray(HEADER_BYTES)]);
  extended.writeUInt16LE(endingYear - STARTING_YEAR + 1, 10);
  return extended;
}

async function updateExisting(catalogue) {
  const existing = catalogue
    .filter((city) => fs.existsSync(binaryPath(city.id)))
    .filter((city) => options.ids.length === 0 || options.ids.includes(city.id))
    .map((city) => ({
      city,
      ...inspectPackedWeather(city, fs.readFileSync(binaryPath(city.id))),
    }))
    .filter((entry) => entry.endingYear < options.through)
    .slice(0, options.limit);

  if (existing.length === 0) {
    writeIndex({}); // A previous run may have committed the binary just before interruption.
    log(
      `Nothing to update: requested weather files already run through ${options.through}`,
    );
    return;
  }

  const groups = new Map();
  existing.forEach((entry) => {
    const firstYear = entry.endingYear + 1;
    if (!groups.has(firstYear)) groups.set(firstYear, []);
    groups.get(firstYear).push(entry);
  });
  const locationDays = existing.reduce(
    (total, entry) =>
      total +
      (options.through - entry.endingYear) *
        MONTHS_PER_YEAR *
        (entry.offshore ? 2 : 1),
    0,
  );
  log(
    `Updating ${existing.length} existing cities through ${options.through} ` +
      `(${locationDays} location-days).`,
  );

  const fetched = {};
  let done = 0;
  try {
    for (const [firstYear, entries] of groups) {
      for (let at = 0; at < entries.length; at += CITIES_PER_BATCH) {
        const batch = entries.slice(at, at + CITIES_PER_BATCH);
        // Extend the layout already on disk. A city can gain offshore capability in the
        // catalogue after its original onshore-only file was fetched; upgrading all historical
        // rows is a separate fetch operation, while appending years must remain safe on its own.
        const cities = batch.map((entry) => {
          if (!hasEncoderScales(entry.file)) {
            throw new Error(
              `${entry.city.id}: existing weather scales are incompatible with this updater`,
            );
          }
          if (entry.offshore && !entry.city.offshore) {
            throw new Error(
              `${entry.city.id}: existing offshore rows need an offshore location to extend`,
            );
          }
          return {
            ...entry.city,
            offshore: entry.offshore && entry.city.offshore,
          };
        });
        log(
          `\n${cities.map((city) => city.id).join(", ")} (${firstYear}-${options.through})`,
        );
        const { rows, meta } = await fetchBatch(
          cities,
          firstYear,
          options.through,
        );
        for (const entry of batch) {
          const cityRows = rows.get(entry.city.id);
          publishPackedWeather(
            entry.city,
            extendPackedWeather(entry, cityRows, options.through),
          );
          fetched[entry.city.id] = meta.get(entry.city.id);
          done++;
          log(
            `  ${entry.city.id}: added ${summarise(entry.city.id, cityRows)}`,
          );
        }
        writeIndex(fetched);
      }
    }
  } catch (e) {
    writeIndex(fetched);
    if (e instanceof DailyLimitReached) {
      log(`\n${e.message}`);
    } else {
      process.stderr.write(`\n${e.stack || e.message}\n`);
      process.exitCode = 1;
    }
  }
  log(`\nUpdated ${done} cities through ${options.through}`);
}

async function upgradeOffshoreWeather(entries, endingYear) {
  log(
    `Upgrading ${entries.length} existing cities with offshore wind ` +
      `(${entries.length * (endingYear - STARTING_YEAR + 1) * MONTHS_PER_YEAR} location-days).`,
  );
  let done = 0;
  for (let at = 0; at < entries.length; at += CITIES_PER_BATCH) {
    const batch = entries.slice(at, at + CITIES_PER_BATCH);
    const cities = batch.map((entry) => entry.city);
    log(`\n${cities.map((city) => `${city.id} offshore`).join(", ")}`);
    const { rows } = await fetchBatch(cities, STARTING_YEAR, endingYear, true);
    batch.forEach((entry) => {
      const cityRows = rows.get(entry.city.id);
      publishPackedWeather(entry.city, addOffshoreWeather(entry, cityRows));
      const meanWind =
        cityRows.reduce((total, row) => total + row.windOffshoreKph, 0) /
        cityRows.length;
      log(
        `  ${entry.city.id}: added ${cityRows.length} offshore rows, ` +
          `${meanWind.toFixed(1)}kph mean wind`,
      );
    });
    done += batch.length;
    writeIndex({});
  }
  return done;
}

/**
 * A quick look at what came back, printed per city, because a silently wrong location is the
 * failure that would survive every check here: coordinates a degree out still return a perfectly
 * well formed forty years of somewhere else.
 */
function summarise(id, rows) {
  const mean = (field) =>
    rows.reduce((total, row) => total + row[field], 0) / rows.length;
  const januaries = rows.filter(
    (_row, index) => Math.floor(index / HOURS_PER_DAY) % MONTHS_PER_YEAR === 0,
  );
  const julies = rows.filter(
    (_row, index) => Math.floor(index / HOURS_PER_DAY) % MONTHS_PER_YEAR === 6,
  );
  const janMean = januaries.reduce((t, r) => t + r.tempC, 0) / januaries.length;
  const julMean = julies.reduce((t, r) => t + r.tempC, 0) / julies.length;
  return (
    `${rows.length} rows, ${mean("tempC").toFixed(1)}C ` +
    `(Jan ${janMean.toFixed(1)}, Jul ${julMean.toFixed(1)}), ` +
    `${mean("windKph").toFixed(1)}kph onshore` +
    (rows[0].windOffshoreKph === undefined
      ? ", "
      : `, ${mean("windOffshoreKph").toFixed(1)}kph offshore, `) +
    `${mean("cloudPct").toFixed(0)}% cloud, ` +
    `${(mean("precipMm") * 24 * 365).toFixed(0)}mm/yr`
  );
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const catalogue = CATALOGUE.cities;
  const byId = new Map(catalogue.map((city) => [city.id, city]));

  options.ids.forEach((id) => {
    if (!byId.has(id)) {
      fail(`"${id}" is not in scripts/cities.json`);
    }
  });

  if (options.update) {
    await updateExisting(catalogue);
    return;
  }

  if (options.reindex) {
    // The catalogue can change without any weather changing - a city moving region, or losing an
    // offshore point it can no longer justify - and the index has to be able to catch up without
    // spending a day's API budget refetching everything.
    log(`Weather index: ${writeIndex({})} playable cities`);
    return;
  }

  const indexed = readIndex().cities;
  const have = new Set(
    catalogue
      .filter((city) => {
        const record = availableWeather(city);
        // A first download interrupted between the binary and its metadata still needs a fetch.
        return (
          record &&
          (city.hidden || indexed[city.id]) &&
          (!city.offshore || record.offshore)
        );
      })
      .map((city) => city.id),
  );

  if (options.list) {
    log(`${have.size} of ${catalogue.length} cities have weather data`);
    catalogue.forEach((city) => {
      log(
        `  ${have.has(city.id) ? "x" : " "} ${city.id} - ${displayName(city)}`,
      );
    });
    return;
  }

  const wanted = (
    options.ids.length > 0 ? options.ids.map((id) => byId.get(id)) : catalogue
  )
    .filter((city) => options.force || !have.has(city.id))
    .slice(0, options.limit);

  if (wanted.length === 0) {
    writeIndex({});
    log(
      `Nothing to fetch: all ${have.size} requested cities already have data (--force to refetch)`,
    );
    return;
  }

  const metadata = [];
  const offshoreUpgrades = [];
  const fullFetches = [];
  for (const city of wanted) {
    const record = !options.force && availableWeather(city);
    if (!record) {
      fullFetches.push(city);
      continue;
    }
    if (city.offshore && !record.offshore) {
      if (!hasEncoderScales(record.file) || city.hidden) {
        fullFetches.push(city);
        continue;
      }
      offshoreUpgrades.push({ city, ...record });
    }
    if (!indexed[city.id] && !city.hidden) metadata.push(city);
  }

  const perCity = (ENDING_YEAR - STARTING_YEAR + 1) * MONTHS_PER_YEAR;
  const locationDays = fullFetches.reduce(
    (total, city) => total + perCity * (city.offshore ? 2 : 1),
    offshoreUpgrades.reduce(
      (total, { endingYear }) =>
        total + (endingYear - STARTING_YEAR + 1) * MONTHS_PER_YEAR,
      metadata.length,
    ),
  );
  log(
    `Fetching ${wanted.length} cities (${locationDays} location-days; ` +
      `${perCity} per onshore city, ${perCity * 2} with offshore wind).`,
  );

  const fetched = {};
  let done = 0;
  try {
    // Only the index stores the resolved timezone and elevation. One archive day recovers
    // them after an interruption without overwriting a complete city's recorded history.
    for (const city of metadata) {
      const [observation] = await fetchDay(
        [{ ...city, offshore: false }],
        STARTING_YEAR,
        1,
      );
      fetched[city.id] = cityMetadata(city, observation);
      writeIndex(fetched);
    }
    for (const [endingYear, entries] of Map.groupBy(
      offshoreUpgrades,
      (entry) => entry.endingYear,
    )) {
      done += await upgradeOffshoreWeather(entries, endingYear);
    }
    for (let at = 0; at < fullFetches.length; at += CITIES_PER_BATCH) {
      const batch = fullFetches.slice(at, at + CITIES_PER_BATCH);
      log(`\n${batch.map((c) => c.id).join(", ")}`);
      const { rows, meta } = await fetchBatch(batch);
      for (const city of batch) {
        const cityRows = rows.get(city.id);
        publishPackedWeather(city, encodeWeather(city, cityRows));
        fetched[city.id] = meta.get(city.id);
        done++;
        log(
          `  ${city.id} (${meta.get(city.id).timeZone}): ${summarise(city.id, cityRows)}`,
        );
      }
      writeIndex(fetched);
    }
  } catch (e) {
    writeIndex(fetched);
    if (e instanceof DailyLimitReached) {
      log(`\n${e.message}`);
    } else {
      process.stderr.write(`\n${e.stack || e.message}\n`);
      process.exitCode = 1;
    }
  }

  const total = writeIndex(fetched);
  log(`\nWrote ${done} cities; ${total} of ${catalogue.length} now playable`);
}

if (require.main === module) {
  main();
}

module.exports = { encodeWeather, extendPackedWeather };
