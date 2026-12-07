export const MAGIC = "EWX1";
const SUPPORTED_VERSIONS = [1, 2];
export const HEADER_BYTES = 16;
export const BASE_BYTES_PER_ROW = 5;
export const OFFSHORE_BYTES_PER_ROW = 6;
export const FLAG_OFFSHORE_WIND = 1;
// decodeWeather works out which month a row belongs to from its position -- one recorded day per
// calendar month -- so a file claiming more days than a year has months would number rows MONTH
// 13 and up, which is not a month and which every reader of RawWeatherType would go on to
// believe. The decoder is otherwise happy at any smaller shape, which is what its tests use.
const MAX_DAYS_PER_YEAR = 12;

export interface WeatherFileHeaderType {
  version: number;
  daysPerYear: number;
  hoursPerDay: number;
  startingYear: number;
  yearCount: number;
  rowCount: number;
  offshore: boolean;
}

export function parseWeatherHeader(view: DataView): WeatherFileHeaderType {
  const { byteLength } = view;
  if (byteLength < HEADER_BYTES) {
    throw new Error(`Weather file is ${byteLength} bytes, too short to be one`);
  }
  const magic = String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3),
  );
  if (magic !== MAGIC) {
    throw new Error(`Weather file does not start with ${MAGIC}`);
  }
  const version = view.getUint8(4);
  if (!SUPPORTED_VERSIONS.includes(version)) {
    throw new Error(
      `Weather file is version ${version}, and this build reads versions ${SUPPORTED_VERSIONS.join(" and ")}`,
    );
  }
  const bytesPerRow = view.getUint8(7);
  const flags = version >= 2 ? view.getUint8(15) : 0;
  const offshore = (flags & FLAG_OFFSHORE_WIND) !== 0;
  const expectedBytesPerRow = offshore
    ? OFFSHORE_BYTES_PER_ROW
    : BASE_BYTES_PER_ROW;
  if (bytesPerRow !== expectedBytesPerRow) {
    throw new Error(
      `Weather file has ${bytesPerRow} byte rows, but its header describes ${expectedBytesPerRow}`,
    );
  }
  const header = {
    version,
    daysPerYear: view.getUint8(5),
    hoursPerDay: view.getUint8(6),
    startingYear: view.getUint16(8, true),
    yearCount: view.getUint16(10, true),
    rowCount: Math.floor((byteLength - HEADER_BYTES) / bytesPerRow),
    offshore,
  };
  if (header.daysPerYear < 1 || header.daysPerYear > MAX_DAYS_PER_YEAR) {
    throw new Error(
      `Weather file holds ${header.daysPerYear} days a year, and a day has to be a month of the ${MAX_DAYS_PER_YEAR} in one`,
    );
  }
  if (header.hoursPerDay < 1) {
    throw new Error("Weather file holds no hours a day");
  }
  if (header.yearCount < 1) throw new Error("Weather file holds no years");
  if (!view.getUint8(12) || !view.getUint8(13) || !view.getUint8(14)) {
    throw new Error("Weather file header has a zero scale factor");
  }
  const bodyBytes = byteLength - HEADER_BYTES;
  if (bodyBytes % bytesPerRow !== 0) {
    throw new Error(
      `Weather file has ${bodyBytes % bytesPerRow} bytes left over after its ${header.rowCount} rows`,
    );
  }
  const expected = header.daysPerYear * header.hoursPerDay * header.yearCount;
  if (header.rowCount !== expected) {
    throw new Error(
      `Weather file holds ${header.rowCount} rows, and its header describes ${expected}`,
    );
  }
  return header;
}
