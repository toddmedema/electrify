import fs from "fs";
import path from "path";
import { LOCATIONS } from "../Constants";
import { loadSimulationData } from "./SimulationData";
import { getRecordedWeatherRows, hasWeather } from "./Weather";

it("shares in-flight city and basin downloads and retries only the missing record after a late failure", async () => {
  const city = { ...LOCATIONS.PIT, watershedId: undefined };
  const upstream = { ...city, watershedId: "AlleghenyUpper" };
  const dataDir = path.join(process.cwd(), "public");
  const original = global.fetch;
  let rejectBasin!: (reason: Error) => void;
  let offline = true;
  const fetchRecord = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (offline && url.endsWith("/AlleghenyUpper.bin"))
      return new Promise<Response>((_, reject) => {
        rejectBasin = reject;
      });
    const bytes = fs.readFileSync(path.join(dataDir, url));
    return {
      ok: true,
      text: async () => bytes.toString("utf8"),
      arrayBuffer: async () =>
        bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ),
    } as Response;
  });
  global.fetch = fetchRecord;
  try {
    const first = loadSimulationData(upstream);
    await loadSimulationData(city);
    const observed = getRecordedWeatherRows(city.id);
    rejectBasin(new Error("offline"));
    await expect(first).rejects.toThrow(/offline/);
    expect(hasWeather(city)).toBe(true);
    expect(hasWeather(upstream)).toBe(false);
    offline = false;
    await Promise.all([loadSimulationData(city), loadSimulationData(upstream)]);
    expect(getRecordedWeatherRows(city.id)).toBe(observed);
    expect(hasWeather(upstream)).toBe(true);
    const urls = fetchRecord.mock.calls.map(([url]) => url);
    expect(urls.sort()).toEqual([
      "/data/EconomyRaw.csv",
      "/data/FuelPricesRaw.csv",
      "/data/weather/AlleghenyUpper.bin",
      "/data/weather/AlleghenyUpper.bin",
      "/data/weather/PIT.bin",
    ]);
  } finally {
    global.fetch = original;
  }
});
