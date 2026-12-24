import fs from "fs";
import path from "path";
import { LOCATIONS } from "../Constants";
import {
  PHYSICAL_SHARED_WATER_PATH,
  PHYSICAL_SOLO_WATER_PATH,
} from "./PhysicalSoloWaterAsset";
import { REGIONAL_ASSET_PATHS, NEIGHBOR_CITIES_PATH } from "./RegionalAssets";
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

const soloV5 = {
  version: 1,
  radius: 19,
  regions: { SF: [37.8, -122.4, "112", [0, 1]] },
};
const sharedV6 = { version: 1, scale: 500, buckets: { "0,0": "Ag==" } };
const atlasResponses: Record<string, unknown> = {
  [PHYSICAL_SOLO_WATER_PATH]: soloV5,
  [PHYSICAL_SHARED_WATER_PATH]: sharedV6,
  [NEIGHBOR_CITIES_PATH]: { SF: [37.8, -122.4, []] },
};
const response = (value: unknown) =>
  ({
    ok: true,
    json: async () => value,
  }) as Response;

it("coalesces current atlas downloads and retries only the failed one", async () => {
  const original = global.fetch;
  const invalid = {
    ...soloV5,
    regions: { ...soloV5.regions, LA: [34, -118, "2", [0]] },
  };
  let failed = true;
  const fetchAtlas = jest.fn(async (url: RequestInfo | URL) =>
    response(
      failed && url === PHYSICAL_SOLO_WATER_PATH
        ? invalid
        : atlasResponses[String(url)],
    ),
  );
  global.fetch = fetchAtlas;
  try {
    let load!: typeof import("./SimulationData");
    let data!: typeof import("./PhysicalSoloWaterAsset");
    jest.isolateModules(() => {
      load = require("./SimulationData");
      data = require("./PhysicalSoloWaterAsset");
    });
    const results = await Promise.allSettled([
      load.loadRegionalAssets(),
      load.loadRegionalAssets(),
    ]);
    expect(results.map(({ status }) => status)).toEqual([
      "rejected",
      "rejected",
    ]);
    expect(fetchAtlas.mock.calls.map(([url]) => url)).toEqual(
      REGIONAL_ASSET_PATHS,
    );
    expect(data.physicalSharedWater().buckets).toEqual(sharedV6.buckets);
    expect(() => data.physicalSoloWaterRegions()).toThrow("has not loaded");

    failed = false;
    await load.loadRegionalAssets();
    await load.loadRegionalAssets();
    expect(
      fetchAtlas.mock.calls.filter(
        ([url]) => url === PHYSICAL_SHARED_WATER_PATH,
      ),
    ).toHaveLength(1);
    expect(fetchAtlas).toHaveBeenCalledTimes(4);
    expect(fetchAtlas).toHaveBeenLastCalledWith(PHYSICAL_SOLO_WATER_PATH, {
      integrity: expect.stringMatching(/^sha256-/),
      mode: "same-origin",
      cache: "no-cache",
    });
    expect(data.physicalSoloWaterRegions().SF).toEqual(soloV5.regions.SF);
    expect(Object.isFrozen(data.physicalSoloWaterRegions().SF?.[3])).toBe(true);
  } finally {
    global.fetch = original;
  }
});

it("rejects noncanonical shared bucket keys and accepts a corrected atlas", () => {
  jest.isolateModules(() => {
    const data: typeof import("./PhysicalSoloWaterAsset") = require("./PhysicalSoloWaterAsset");
    const install = (buckets: Record<string, string>) =>
      data.initPhysicalWaterAsset(PHYSICAL_SHARED_WATER_PATH, {
        ...sharedV6,
        buckets,
      });
    for (const key of ["01,0", "0,-01", "-0,1", "1,-0"]) {
      expect(() => install({ [key]: "Ag==" })).toThrow(
        /shared regional water/i,
      );
      expect(data.hasPhysicalWaterAsset(PHYSICAL_SHARED_WATER_PATH)).toBe(
        false,
      );
    }
    const canonical = { "1,0": "Ag==", "-1,0": "Ag==", "0,-1": "Ag==" };
    install(canonical);
    expect(data.physicalSharedWater().buckets).toEqual(canonical);
  });
});

it("leaves a truncated shared atlas retryable without reloading the solo atlas", async () => {
  const original = global.fetch;
  let packed = "gICA"; // Unterminated land header.
  const fetchAtlas = jest.fn(async (url: RequestInfo | URL) =>
    response(
      url === PHYSICAL_SHARED_WATER_PATH
        ? { ...sharedV6, buckets: { "0,0": packed } }
        : atlasResponses[String(url)],
    ),
  );
  global.fetch = fetchAtlas;
  try {
    let load!: typeof import("./SimulationData");
    let data!: typeof import("./PhysicalSoloWaterAsset");
    jest.isolateModules(() => {
      load = require("./SimulationData");
      data = require("./PhysicalSoloWaterAsset");
    });
    await expect(load.loadRegionalAssets()).rejects.toThrow(
      /shared regional water/i,
    );
    expect(data.hasPhysicalWaterAsset(PHYSICAL_SHARED_WATER_PATH)).toBe(false);
    expect(data.physicalSoloWaterRegions().SF).toEqual(soloV5.regions.SF);

    // Complete header, then a lake whose last coordinate is missing.
    packed = Buffer.from([2, 1, 1, 0, 3, 0, 0, 2, 0, 0]).toString("base64");
    await expect(load.loadRegionalAssets()).rejects.toThrow(
      /shared regional water/i,
    );
    expect(data.hasPhysicalWaterAsset(PHYSICAL_SHARED_WATER_PATH)).toBe(false);

    packed = sharedV6.buckets["0,0"];
    await load.loadRegionalAssets();
    expect(data.physicalSharedWater().buckets).toEqual(sharedV6.buckets);
    expect(fetchAtlas.mock.calls.map(([url]) => url)).toEqual([
      ...REGIONAL_ASSET_PATHS,
      PHYSICAL_SHARED_WATER_PATH,
      PHYSICAL_SHARED_WATER_PATH,
    ]);
  } finally {
    global.fetch = original;
  }
});

it("revalidates a same-URL HTTP cache entry when retrying stale atlas bytes", async () => {
  const original = global.fetch;
  const stale = new TypeError("Subresource integrity mismatch");
  const stalePath = PHYSICAL_SOLO_WATER_PATH;
  let first = true;
  const fetchAtlas = jest.fn(
    async (url: RequestInfo | URL, options?: RequestInit) => {
      // The origin now has the expected version, but only a revalidation can pick it up.
      if (url === stalePath && (first || options?.cache !== "no-cache")) {
        first = false;
        throw stale;
      }
      return response(atlasResponses[String(url)]);
    },
  );
  global.fetch = fetchAtlas;
  try {
    let load!: typeof import("./SimulationData");
    jest.isolateModules(() => {
      load = require("./SimulationData");
    });
    await expect(load.loadRegionalAssets()).rejects.toBe(stale);
    await expect(load.loadRegionalAssets()).resolves.toBeUndefined();
    expect(
      fetchAtlas.mock.calls.filter(([url]) => url === stalePath),
    ).toHaveLength(2);
  } finally {
    global.fetch = original;
  }
});

it("does not publish a partial city catalog and retries only its verified download", async () => {
  const original = global.fetch;
  let broken = true;
  const fetchAtlas = jest.fn(async (url: RequestInfo | URL) =>
    response(
      broken && url === NEIGHBOR_CITIES_PATH
        ? { SF: [37.8, -122.4, []], Delhi: [28.6, 77.2, [[1271951]]] }
        : atlasResponses[String(url)],
    ),
  );
  global.fetch = fetchAtlas;
  try {
    let load!: typeof import("./SimulationData");
    let cities!: typeof import("../helpers/NeighborCities");
    jest.isolateModules(() => {
      load = require("./SimulationData");
      cities = require("../helpers/NeighborCities");
    });
    await expect(load.loadRegionalAssets()).rejects.toThrow(
      "Invalid neighbor city",
    );
    expect(cities.hasNeighborCities()).toBe(false);
    broken = false;
    await load.loadRegionalAssets();
    expect(cities.hasNeighborCities()).toBe(true);
    expect(fetchAtlas.mock.calls.map(([url]) => url)).toEqual([
      ...REGIONAL_ASSET_PATHS,
      NEIGHBOR_CITIES_PATH,
    ]);
    expect(fetchAtlas).toHaveBeenLastCalledWith(NEIGHBOR_CITIES_PATH, {
      integrity: expect.stringMatching(/^sha256-/),
      mode: "same-origin",
      cache: "no-cache",
    });
  } finally {
    global.fetch = original;
  }
});
