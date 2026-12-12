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

it("shares a cold atlas fetch and retries without exposing a partially accepted board", async () => {
  const original = global.fetch;
  const region = [37.8, -122.4, "112", [0, 1]] as const;
  const atlas = { version: 1, radius: 19, regions: { SF: region } };
  const invalid = {
    ...atlas,
    regions: { SF: region, LA: [34, -118, "2", [0]] },
  };
  const response = (value: unknown) => ({ ok: true, json: async () => value });
  const fetchAtlas = jest
    .fn()
    .mockResolvedValueOnce(response(invalid))
    .mockResolvedValueOnce(response(atlas));
  global.fetch = fetchAtlas;
  try {
    let load!: typeof import("./SimulationData");
    let data!: typeof import("./PhysicalSoloWaterAsset");
    jest.isolateModules(() => {
      load = require("./SimulationData");
      data = require("./PhysicalSoloWaterAsset");
    });
    const results = await Promise.allSettled([
      load.loadPhysicalSoloWater(),
      load.loadPhysicalSoloWater(),
    ]);
    expect(results.map(({ status }) => status)).toEqual([
      "rejected",
      "rejected",
    ]);
    expect(fetchAtlas).toHaveBeenCalledTimes(1);
    expect(() => data.physicalSoloWaterRegions()).toThrow("has not loaded");

    await load.loadPhysicalSoloWater();
    await load.loadPhysicalSoloWater();
    expect(fetchAtlas).toHaveBeenCalledTimes(2);
    expect(fetchAtlas).toHaveBeenLastCalledWith(data.PHYSICAL_SOLO_WATER_PATH, {
      integrity: expect.stringMatching(/^sha256-/),
      mode: "same-origin",
      cache: "no-cache",
    });
    expect(data.physicalSoloWaterRegions().SF).toEqual(region);
    expect(Object.isFrozen(data.physicalSoloWaterRegions().SF?.[3])).toBe(true);
  } finally {
    global.fetch = original;
  }
});

it("revalidates a same-URL HTTP cache entry when retrying stale atlas bytes", async () => {
  const original = global.fetch;
  const atlas = {
    version: 1,
    radius: 19,
    regions: { SF: [37.8, -122.4, "1"] },
  };
  const stale = new TypeError("Subresource integrity mismatch");
  const fetchAtlas = jest
    .fn(async (_url: RequestInfo | URL, options?: RequestInit) => {
      // A fresh HTTP cache entry still has a previous build's bytes. The origin
      // now has the expected version, but only a revalidation can pick it up.
      if (options?.cache !== "no-cache") throw stale;
      return { ok: true, json: async () => atlas } as Response;
    })
    .mockRejectedValueOnce(stale);
  global.fetch = fetchAtlas;
  try {
    let load!: typeof import("./SimulationData");
    jest.isolateModules(() => {
      load = require("./SimulationData");
    });
    await expect(load.loadPhysicalSoloWater()).rejects.toBe(stale);
    await expect(load.loadPhysicalSoloWater()).resolves.toBeUndefined();
    expect(fetchAtlas.mock.calls[0][0]).toBe(fetchAtlas.mock.calls[1][0]);
  } finally {
    global.fetch = original;
  }
});
