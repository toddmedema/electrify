import { RawWeatherType } from "../Types";
import {
  BASE_BYTES_PER_ROW,
  HEADER_BYTES,
  OFFSHORE_BYTES_PER_ROW,
  parseWeatherHeader,
  type WeatherFileHeaderType,
} from "./WeatherFileHeader";
export type { WeatherFileHeaderType } from "./WeatherFileHeader";

/**
 * Reader for the packed weather files in public/data/weather, written by scripts/fetch-weather.js.
 *
 * A location's whole record is twelve days a year across multiple decades, and
 * as CSV that was 265KB of text to download and parse before the first frame of a game. Packed it
 * is 57KB (69KB with offshore wind) and a single pass over a DataView, which is what makes
 * shipping hundreds of cities affordable rather than a megabyte apiece.
 *
 * The layout is deliberately self-describing: the header carries the scale each field was
 * quantised with, so this file and the fetch script cannot quietly disagree about whether wind is
 * in whole kph or half kph. Anything that doesn't parse throws rather than returning a plausible
 * looking array of zeroes, because decades of 0C is a game that runs and is simply wrong.
 */

/**
 * Unpacks a downloaded weather file into the rows the game reads.
 *
 * The year and month each row belongs to are its position rather than anything stored: rows run
 * oldest first, one day per calendar month, twenty-four rows to the day. Filling them in here
 * keeps every reader of RawWeatherType working the way it did when this was a CSV with YEAR and
 * MONTH columns of its own.
 */
export function decodeWeather(buffer: ArrayBuffer): RawWeatherType[] {
  const view = new DataView(buffer);
  const header = parseWeatherHeader(view);
  const tempScale = view.getUint8(12);
  const windScale = view.getUint8(13);
  const precipScale = view.getUint8(14);

  const rowsPerYear = header.daysPerYear * header.hoursPerDay;
  const bytesPerRow = header.offshore
    ? OFFSHORE_BYTES_PER_ROW
    : BASE_BYTES_PER_ROW;
  const rows: RawWeatherType[] = new Array(header.rowCount);
  for (let row = 0; row < header.rowCount; row++) {
    const at = HEADER_BYTES + row * bytesPerRow;
    const decoded: RawWeatherType = {
      YEAR: header.startingYear + Math.floor(row / rowsPerYear),
      MONTH: Math.floor((row % rowsPerYear) / header.hoursPerDay) + 1,
      TEMP_C: view.getInt16(at, true) / tempScale,
      CLOUD_PCT: view.getUint8(at + 2),
      WIND_KPH: view.getUint8(at + 3) / windScale,
      PRECIP_MM: view.getUint8(at + 4) / precipScale,
    };
    if (header.offshore) {
      decoded.WIND_OFFSHORE_KPH = view.getUint8(at + 5) / windScale;
    }
    rows[row] = decoded;
  }
  return rows;
}

/**
 * The header alone, for callers that want to know what a file covers without unpacking it.
 */
export function readWeatherHeader(buffer: ArrayBuffer): WeatherFileHeaderType {
  return parseWeatherHeader(new DataView(buffer));
}
