import { createHash } from "node:crypto";
import fs from "fs";
import path from "path";
import { LOCATIONS } from "../Constants";
import {
  PHYSICAL_SHARED_WATER_PATHS,
  PHYSICAL_SOLO_WATER_PATHS,
  PHYSICAL_WATER_ASSET_PATHS,
} from "./PhysicalSoloWaterAsset";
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

const soloV4 = { version: 1, radius: 19, regions: { SF: [37.8, -122.4, "1"] } };
const soloV5 = {
  version: 1,
  radius: 19,
  regions: { SF: [37.8, -122.4, "112", [0, 1]] },
};
const sharedV5 = { version: 1, scale: 500, buckets: { "0,0": "AA==" } };
const sharedV6Path = "/data/physical-shared-water-v6.json";
const sharedV6 = { version: 1, scale: 500, buckets: { "0,0": "Ag==" } };
const atlasResponses: Record<string, unknown> = {
  [PHYSICAL_SOLO_WATER_PATHS[4]]: soloV4,
  [PHYSICAL_SOLO_WATER_PATHS[5]]: soloV5,
  [PHYSICAL_SHARED_WATER_PATHS[5]]: sharedV5,
  [sharedV6Path]: sharedV6,
};
const response = (value: unknown) =>
  ({
    ok: true,
    json: async () => value,
  }) as Response;

it("coalesces versioned atlas downloads and retries only the failed one", async () => {
  const original = global.fetch;
  const invalid = {
    ...soloV5,
    regions: { ...soloV5.regions, LA: [34, -118, "2", [0]] },
  };
  let failed = true;
  const fetchAtlas = jest.fn(async (url: RequestInfo | URL) =>
    response(
      failed && url === PHYSICAL_SOLO_WATER_PATHS[5]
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
      load.loadPhysicalWater(),
      load.loadPhysicalWater(),
    ]);
    expect(results.map(({ status }) => status)).toEqual([
      "rejected",
      "rejected",
    ]);
    expect(fetchAtlas.mock.calls.map(([url]) => url)).toEqual(
      PHYSICAL_WATER_ASSET_PATHS,
    );
    expect(data.physicalSoloWaterRegions(4).SF).toEqual(soloV4.regions.SF);
    expect(data.physicalSharedWater(5).buckets).toEqual(sharedV5.buckets);
    expect(data.physicalSharedWater().buckets).toEqual(sharedV6.buckets);
    expect(() => data.physicalSoloWaterRegions(5)).toThrow("has not loaded");

    failed = false;
    await load.loadPhysicalWater();
    await load.loadPhysicalWater();
    expect(
      fetchAtlas.mock.calls.filter(([url]) => url === sharedV6Path),
    ).toHaveLength(1);
    expect(fetchAtlas).toHaveBeenCalledTimes(5);
    expect(fetchAtlas).toHaveBeenLastCalledWith(PHYSICAL_SOLO_WATER_PATHS[5], {
      integrity: expect.stringMatching(/^sha256-/),
      mode: "same-origin",
      cache: "no-cache",
    });
    expect(data.physicalSoloWaterRegions(5).SF).toEqual(soloV5.regions.SF);
    expect(Object.isFrozen(data.physicalSoloWaterRegions(5).SF?.[3])).toBe(
      true,
    );
  } finally {
    global.fetch = original;
  }
});

it("revalidates a same-URL HTTP cache entry when retrying stale atlas bytes", async () => {
  const original = global.fetch;
  const stale = new TypeError("Subresource integrity mismatch");
  const stalePath = PHYSICAL_SOLO_WATER_PATHS[5];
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
    await expect(load.loadPhysicalWater()).rejects.toBe(stale);
    await expect(load.loadPhysicalWater()).resolves.toBeUndefined();
    expect(
      fetchAtlas.mock.calls.filter(([url]) => url === stalePath),
    ).toHaveLength(2);
  } finally {
    global.fetch = original;
  }
});

it.each([
  [
    "physical-solo-water-v4.json",
    "fdf15136c1cbacc00010d30145a1d3e424f67d8a5f2e72a798928b32948eb291",
  ],
  [
    "physical-shared-water-v5.json",
    "17a43d008fcef47b92bf7fd35c7f9603a67e2189b357ea6ce7d596d6c0b6977c",
  ],
])("ships the exact published bytes for %s", (asset, expected) => {
  const bytes = fs.readFileSync(path.join(process.cwd(), "public/data", asset));
  // Deployed by 69195a087. Existing boards and paid connection receipts use these bytes.
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(expected);
});
