import {
  DATA_CENTER_CUSTOMERS_URL,
  getDataCenterCustomerProfile,
  parseDataCenterCustomerSources,
} from "./data/DataCenterCustomers";
import { LOCATIONS } from "./Constants";
import { readFileSync, readdirSync } from "fs";
import { resolve, sep } from "path";
import { runInNewContext } from "vm";
import { createHash, webcrypto } from "crypto";

const workerSource = readFileSync(
  resolve(process.cwd(), "public/service-worker.js"),
  "utf8",
);

function response(ok = true, body = "") {
  return {
    ok,
    clone: () => response(ok, body),
    text: async () => body,
    json: async () => JSON.parse(body),
    arrayBuffer: async () => Uint8Array.from(Buffer.from(body)).buffer,
  };
}

function jsonResponse(payload: unknown) {
  return response(true, JSON.stringify(payload));
}

type WorkerResponse = ReturnType<typeof response>;
type FetchRequest =
  | string
  | {
      url: string;
      method: string;
      mode: string;
      integrity?: string;
      headers?: Headers;
    };
type FetchEvent = {
  request: Exclude<FetchRequest, string>;
  respondWith: (result: Promise<WorkerResponse>) => void;
  waitUntil: (work: Promise<unknown>) => void;
};
type MessageEvent = {
  data: unknown;
  waitUntil: (work: Promise<unknown>) => void;
};
type WorkerEvent = FetchEvent | MessageEvent;

function worker() {
  const handlers = new Map<string, (event: WorkerEvent) => void>();
  const fetch = jest.fn<
    Promise<WorkerResponse>,
    [FetchRequest, { cache?: string }?]
  >();
  const put = jest.fn().mockResolvedValue(undefined);
  const postMessage = jest.fn();
  const match = jest
    .fn<Promise<WorkerResponse | undefined>, [FetchRequest]>()
    .mockResolvedValue(undefined);
  const cacheMatch = jest
    .fn<Promise<WorkerResponse | undefined>, [string]>()
    .mockResolvedValue(undefined);
  const addAll = jest.fn().mockResolvedValue(undefined);
  const open = jest.fn().mockResolvedValue({ put, match: cacheMatch });
  runInNewContext(workerSource, {
    URL,
    setTimeout,
    clearTimeout,
    crypto: webcrypto,
    btoa: (value: string) => Buffer.from(value, "binary").toString("base64"),
    Request: function (url: string, { integrity }: { integrity: string }) {
      return { url, integrity, method: "GET", mode: "cors" };
    },
    Response: function (body: string) {
      return response(true, body);
    },
    fetch,
    caches: { match, open },
    self: {
      location: { origin: "https://electrify.test" },
      clients: { matchAll: async () => [{ postMessage }] },
      addEventListener: (name: string, handler: (event: WorkerEvent) => void) =>
        handlers.set(name, handler),
    },
  });
  return {
    fetch,
    put,
    postMessage,
    addAll,
    match,
    cacheMatch,
    open,
    request(
      mode = "cors",
      path = "/static/main.js",
      integrity?: string,
      headers = new Headers(),
    ) {
      let result: Promise<WorkerResponse> | undefined;
      const work: Promise<unknown>[] = [];
      handlers.get("fetch")!({
        request: {
          url: `https://electrify.test${path}`,
          method: "GET",
          mode,
          headers,
          integrity,
        },
        respondWith: (promise) => {
          result = promise;
        },
        waitUntil: (promise) => work.push(promise),
      });
      return { result: result!, work };
    },
    install() {
      const work: Promise<unknown>[] = [];
      handlers.get("install")!({
        data: undefined,
        waitUntil: (promise: Promise<unknown>) => work.push(promise),
      });
      return work;
    },
    message(data: unknown) {
      const work: Promise<unknown>[] = [];
      handlers.get("message")!({
        data,
        waitUntil: (promise: Promise<unknown>) => work.push(promise),
      });
      return work;
    },
  };
}

it("serves cached assets offline and handles the background refresh failure", async () => {
  const sw = worker();
  const cached = response();
  sw.match.mockResolvedValue(cached);
  sw.fetch.mockRejectedValue(new Error("offline"));
  const event = sw.request();

  expect(await event.result).toBe(cached);
  expect(event.work).toHaveLength(1);
  await expect(Promise.all(event.work)).resolves.toEqual([undefined]);
});

it("leaves the published multiplayer version to the network", () => {
  const sw = worker();
  const event = sw.request("cors", "/package.json");
  expect(event.result).toBeUndefined();
  expect(event.work).toHaveLength(0);
  expect(sw.match).not.toHaveBeenCalled();
});

it("keeps cache writes alive without delaying the response", async () => {
  const sw = worker();
  const fresh = response();
  sw.fetch.mockResolvedValue(fresh);
  let finishWrite!: () => void;
  let startWrite!: () => void;
  const startedWrite = new Promise<void>((resolve) => {
    startWrite = resolve;
  });
  sw.put.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finishWrite = resolve;
        startWrite();
      }),
  );
  const event = sw.request();
  expect(await event.result).toBe(fresh);
  expect(event.work).toHaveLength(1);
  let finished = false;
  const lifetime = Promise.all(event.work).then(() => {
    finished = true;
  });
  await startedWrite;
  expect(sw.put).toHaveBeenCalledTimes(1);
  expect(finished).toBe(false);
  finishWrite();
  await lifetime;
  expect(finished).toBe(true);
});

it("returns network responses when cache writes fail", async () => {
  const sw = worker();
  const fresh = response();
  sw.fetch.mockResolvedValue(fresh);
  sw.put.mockRejectedValue(new Error("quota exceeded"));
  const event = sw.request();
  expect(await event.result).toBe(fresh);
  await expect(Promise.all(event.work)).resolves.toEqual([undefined]);
});

it.each([
  ["a server error", false, "/"],
  ["the deployed page", true, "/"],
  ["a static page", true, "/privacy.html"],
])(
  "leaves the cached app shell alone when navigation returns %s",
  async (_, ok, path) => {
    const sw = worker();
    const network = response(ok);
    sw.fetch.mockResolvedValue(network);
    const event = sw.request("navigate", path);
    expect(await event.result).toBe(network);
    await Promise.all(event.work);
    expect(sw.put).not.toHaveBeenCalled();
  },
);

it("falls back to the app shell for offline navigation", async () => {
  const sw = worker();
  const cached = response();
  sw.match.mockResolvedValue(cached);
  sw.fetch.mockRejectedValue(new Error("offline"));
  const event = sw.request("navigate");
  expect(await event.result).toBe(cached);
  expect(sw.match).toHaveBeenCalledWith("/");
  await Promise.all(event.work);
});

it("still reports a failed request when no cached asset exists", async () => {
  const sw = worker();
  sw.fetch.mockRejectedValue(new Error("offline"));
  const event = sw.request();
  await expect(event.result).rejects.toThrow("offline");
  await Promise.all(event.work);
});

const integrityFor = (body: string) =>
  `sha256-${createHash("sha256").update(body).digest("base64")}`;

/** A persistent cache shared by consecutive events, as in the real worker. */
function dataWorker() {
  const sw = worker();
  const entries = new Map<string, WorkerResponse>();
  const url = (request: FetchRequest) =>
    new URL(
      typeof request === "string" ? request : request.url,
      "https://electrify.test",
    );
  const path = (request: FetchRequest) => url(request).pathname;
  const cacheKey = (request: FetchRequest) =>
    url(request).pathname + url(request).search;
  sw.match.mockImplementation(async (request) =>
    entries.get(cacheKey(request))?.clone(),
  );
  sw.cacheMatch.mockImplementation(async (request) =>
    entries.get(cacheKey(request))?.clone(),
  );
  sw.put.mockImplementation(
    async (request: FetchRequest, value: WorkerResponse) => {
      entries.set(cacheKey(request), value.clone());
    },
  );
  sw.open.mockResolvedValue({
    put: sw.put,
    match: sw.cacheMatch,
    addAll: sw.addAll,
    delete: async (request: FetchRequest) => entries.delete(cacheKey(request)),
    keys: async () =>
      [...entries.keys()].map((key) => ({
        url: `https://electrify.test${key}`,
        method: "GET",
        mode: "cors",
      })),
  });
  return { ...sw, entries, path };
}

describe("customer catalog upgrades", () => {
  const oldUrl = "/data/data-center-customers.json";
  const current = JSON.parse(
    readFileSync(resolve(process.cwd(), "public" + oldUrl), "utf8"),
  );
  const old = JSON.parse(JSON.stringify(current));
  delete old.sources.Tijuana.national;
  const customers = async (result: Promise<WorkerResponse>) =>
    getDataCenterCustomerProfile(
      { ...LOCATIONS.PIT, id: "Tijuana", region: "North America" },
      parseDataCenterCustomerSources(await (await result).json()),
    ).customers;

  it("misses the unflagged catalog even under a previous cache-first worker", async () => {
    const sw = dataWorker();
    sw.entries.set(oldUrl, jsonResponse(old));
    const cached = await sw.match(DATA_CENTER_CUSTOMERS_URL);
    expect(
      await customers(Promise.resolve(cached ?? jsonResponse(current))),
    ).toBe(615768);
    sw.fetch.mockRejectedValue(new Error("offline"));
    await expect(
      sw.request("cors", DATA_CENTER_CUSTOMERS_URL).result,
    ).rejects.toThrow("offline");
  });

  it("opens with fresh customers and retains them offline", async () => {
    const sw = dataWorker();
    sw.entries.set(DATA_CENTER_CUSTOMERS_URL, jsonResponse(old));
    sw.fetch.mockResolvedValue(jsonResponse(current));
    const online = sw.request("cors", DATA_CENTER_CUSTOMERS_URL);
    expect(await customers(online.result)).toBe(615768);
    await Promise.all(online.work);
    sw.fetch.mockRejectedValue(new Error("offline"));
    expect(
      await customers(sw.request("cors", DATA_CENTER_CUSTOMERS_URL).result),
    ).toBe(615768);
  });
});

describe("simulation data integrity", () => {
  const url = "/data/weather/PIT.bin";
  it.each([url, "/data/FuelPricesRaw.csv"])(
    "replaces obsolete %s bytes, then serves the current build offline",
    async (url) => {
      const sw = dataWorker();
      sw.entries.set(url, response(true, "old"));
      sw.fetch.mockResolvedValue(response(true, "fresh"));
      expect(
        await (
          await sw.request("cors", url, integrityFor("fresh")).result
        ).text(),
      ).toBe("fresh");
      expect(await sw.entries.get(url)!.text()).toBe("fresh");
      expect(sw.fetch).toHaveBeenCalledWith(
        expect.objectContaining({ integrity: integrityFor("fresh") }),
        { cache: "no-cache" },
      );
      sw.fetch.mockRejectedValue(new Error("offline"));
      expect(
        await (
          await sw.request("cors", url, integrityFor("fresh")).result
        ).text(),
      ).toBe("fresh");
      expect(sw.fetch).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["offline", "wrong bytes"])(
    "rejects stale cache when the network gives %s",
    async (failure) => {
      const sw = dataWorker();
      sw.entries.set(url, response(true, "old"));
      if (failure === "offline")
        sw.fetch.mockRejectedValue(new Error("offline"));
      else sw.fetch.mockResolvedValue(response(true, "wrong"));
      await expect(
        sw.request("cors", url, integrityFor("fresh")).result,
      ).rejects.toThrow();
      expect(await sw.entries.get(url)!.text()).toBe("old");
    },
  );

  it("serves verified mission data while its optional cache write is still pending", async () => {
    const sw = dataWorker();
    sw.fetch.mockResolvedValue(response(true, "fresh"));
    let finishWrite!: () => void;
    let started!: () => void;
    const writing = new Promise<void>((resolve) => {
      started = resolve;
    });
    sw.put.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishWrite = resolve;
          started();
        }),
    );
    const event = sw.request("cors", url, integrityFor("fresh"));
    try {
      await writing;
      let ready = false;
      const received = event.result.then(() => {
        ready = true;
      });
      // Flush promise continuations while the storage operation remains explicitly held.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(ready).toBe(true);
      expect(event.work).toHaveLength(1);
      let persisted = false;
      const lifetime = Promise.all(event.work).then(() => {
        persisted = true;
      });
      await received;
      expect(persisted).toBe(false);
      expect(sw.postMessage).not.toHaveBeenCalled();
      finishWrite();
      await lifetime;
      expect(persisted).toBe(true);
      expect(sw.postMessage).toHaveBeenCalledWith({
        type: "OFFLINE_WEATHER_CACHED",
      });
    } finally {
      finishWrite?.();
      await event.result;
    }
  });

  it("returns verified network data even if its cache write fails", async () => {
    const sw = dataWorker();
    sw.put.mockRejectedValue(new Error("quota"));
    sw.fetch.mockResolvedValue(response(true, "fresh"));
    expect(
      await (
        await sw.request("cors", url, integrityFor("fresh")).result
      ).text(),
    ).toBe("fresh");
  });

  it("refreshes only the stale part of a selected location's weather", async () => {
    const sw = dataWorker();
    const watershed = "/data/weather/AlleghenyUpper.bin";
    sw.entries.set(url, response(true, "fresh"));
    sw.entries.set(watershed, response(true, "stale"));
    sw.fetch.mockImplementation(async (request) =>
      response(true, sw.path(request) === watershed ? "fresh watershed" : ""),
    );

    await Promise.all(
      sw.message({
        type: "CACHE_SCENARIO_DATA",
        locationIds: ["PIT", "AlleghenyUpper"],
        weather: [
          { id: "PIT", integrity: integrityFor("fresh") },
          { id: "AlleghenyUpper", integrity: integrityFor("fresh watershed") },
        ],
      }),
    );

    expect(await sw.entries.get(watershed)!.text()).toBe("fresh watershed");
    expect(
      sw.fetch.mock.calls.find(
        ([request]) => sw.path(request) === watershed,
      )?.[0],
    ).toEqual(
      expect.objectContaining({ integrity: integrityFor("fresh watershed") }),
    );
    expect(
      sw.fetch.mock.calls.map(([request]) => sw.path(request)),
    ).not.toContain(url);
  });

  it("never coalesces integrity-free prefetches or different build hashes", async () => {
    const sw = dataWorker();
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    sw.fetch.mockImplementation(async (request) => {
      if (sw.path(request) !== url) return response();
      await waiting;
      const integrity =
        typeof request === "string" ? undefined : request.integrity;
      return response(
        true,
        integrity === integrityFor("fresh") ? "fresh" : "old",
      );
    });
    const prefetch = sw.message({
      type: "CACHE_SCENARIO_DATA",
      locationIds: ["PIT"],
    });
    const current = sw.request("cors", url, integrityFor("fresh")).result;
    const older = sw.request("cors", url, integrityFor("old")).result;
    release();
    expect(await (await current).text()).toBe("fresh");
    expect(await (await older).text()).toBe("old");
    await Promise.all(prefetch);
    expect(
      sw.fetch.mock.calls.filter(([request]) => sw.path(request) === url),
    ).toHaveLength(3);
  });
});

describe("SYNC_OFFICIAL_OFFLINE_DATA", () => {
  const weather = [
    { id: "PIT", integrity: integrityFor("fresh") },
    { id: "AlleghenyUpper", integrity: integrityFor("watershed") },
  ];
  const sync = (sw: ReturnType<typeof dataWorker>) =>
    Promise.all(sw.message({ type: "SYNC_OFFICIAL_OFFLINE_DATA", weather }));

  it("caches official weather outside the city catalog and preserves selected custom weather", async () => {
    const sw = dataWorker();
    sw.entries.set("/data/weather/Paris.bin", response(true, "custom"));
    sw.fetch.mockImplementation(async (request) => {
      const path = sw.path(request);
      if (path === "/data/weather/index.json")
        return jsonResponse({ cities: { PIT: {}, Paris: {}, Tokyo: {} } });
      return response(
        true,
        path === "/data/weather/AlleghenyUpper.bin" ? "watershed" : "fresh",
      );
    });
    await sync(sw);
    expect(await sw.entries.get("/data/weather/PIT.bin")?.text()).toBe("fresh");
    expect(
      await sw.entries.get("/data/weather/AlleghenyUpper.bin")?.text(),
    ).toBe("watershed");
    expect(await sw.entries.get("/data/weather/Paris.bin")?.text()).toBe(
      "custom",
    );
    expect(sw.entries.has("/data/weather/Tokyo.bin")).toBe(false);
    expect(sw.entries.has(DATA_CENTER_CUSTOMERS_URL)).toBe(true);
    expect(
      sw.fetch.mock.calls.map(([request]) => sw.path(request)),
    ).not.toContain("/data/weather/Paris.bin");
  });

  it.each(["network", "cache", "integrity"])(
    "retries a failed %s refresh and reuses matching offline copies",
    async (failure) => {
      const sw = dataWorker();
      const pit = "/data/weather/PIT.bin";
      sw.entries.set(pit, response(true, "old"));
      sw.entries.set(
        "/data/weather/AlleghenyUpper.bin",
        response(true, "watershed"),
      );
      let failing = true;
      sw.fetch.mockImplementation(async (request) => {
        if (sw.path(request) !== pit) return response();
        if (failing && failure === "network") throw new Error("offline");
        return response(
          true,
          failing && failure === "integrity" ? "wrong" : "fresh",
        );
      });
      const durablePut = sw.put.getMockImplementation()!;
      sw.put.mockImplementation(
        async (request: FetchRequest, value: WorkerResponse) => {
          if (failing && failure === "cache" && sw.path(request) === pit)
            throw new Error("quota");
          return durablePut(request, value);
        },
      );
      await sync(sw);
      expect(await sw.entries.get(pit)!.text()).toBe("old");
      failing = false;
      await sync(sw);
      expect(await sw.entries.get(pit)!.text()).toBe("fresh");
      await sync(sw);
      expect(
        sw.fetch.mock.calls
          .map(([request]) => sw.path(request))
          .filter((path) => path.endsWith(".bin")),
      ).toEqual([pit, pit]);
    },
  );
});

const surveyUrl = "/static/media/RiverWidths.0123456789abcdefabcd.bin";
const repairHeaders = new Headers({ "X-Repair-River-Survey": "1" });

describe("cacheBuild", () => {
  const css = "/static/css/main.new.css";
  const js = "/static/js/main.new.js";
  const chunk = "/static/js/menu.new.chunk.js";
  const atlas = "/data/physical-solo-water-v5.json";
  const atlasBody =
    '{"version":1,"radius":19,"regions":{"SF":[37.8,-122.4,"1"]}}';
  const atlases = [
    atlas,
    "/data/physical-shared-water-v6.json",
    "/data/neighbor-cities-v1.json",
  ];
  const integrity = Object.fromEntries(
    atlases.map((path) => [
      path,
      integrityFor(path === atlas ? atlasBody : path),
    ]),
  );
  const atlasIntegrity = integrity[atlas];
  const atlasKey = atlas + "?integrity=" + encodeURIComponent(atlasIntegrity);
  const manifest = {
    regionalIntegrity: integrity,
    files: {
      "main.css": css,
      "main.js": js,
      "menu.js": chunk,
      "index.html": "/index.html",
      "main.js.map": `${js}.map`,
      "license.txt": `${js}.LICENSE.txt`,
    },
    entrypoints: ["static/css/main.new.css", "static/js/main.new.js"],
  };
  const newPage = `<link href="/${manifest.entrypoints[0]}"><script src="/${manifest.entrypoints[1]}">`;

  function buildWorker({
    page = newPage,
    missing = "",
    atlasBytes = atlasBody,
  }: { page?: string; missing?: string; atlasBytes?: string } = {}) {
    const sw = dataWorker();
    sw.entries.set("/", response(true, "old page"));
    sw.entries.set("/static/css/main.old.css", response(true, "old css"));
    sw.fetch.mockImplementation(async (request) => {
      const path = sw.path(request);
      if (path === "/asset-manifest.json") return jsonResponse(manifest);
      if (path === "/") return response(true, page);
      if (path === missing) throw new Error("offline");
      if (path === atlas) return response(true, atlasBytes);
      return response(true, path);
    });
    return sw;
  }
  const fetched = (sw: ReturnType<typeof buildWorker>) =>
    sw.fetch.mock.calls.map(([request]) => sw.path(request));

  for (const source of [
    "foreground",
    "failed foreground",
    "prewarm",
    "failed prewarm",
    "marked",
  ]) {
    it(`repairs rejected survey bytes during a pending ${source} write`, async () => {
      const sw = buildWorker();
      const prewarm = source.includes("prewarm");
      const fetchAsset = sw.fetch.getMockImplementation()!;
      const put = sw.put.getMockImplementation()!;
      let transfers = 0;
      let signalWrite!: () => void;
      const started = new Promise<void>((resolve) => {
        signalWrite = resolve;
      });
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      sw.fetch.mockImplementation(async (request) => {
        const path = sw.path(request);
        if (path === "/asset-manifest.json")
          return jsonResponse({
            ...manifest,
            files: { ...manifest.files, survey: surveyUrl },
          });
        if (path !== surveyUrl) return fetchAsset(request);
        return response(true, ++transfers === 1 ? "" : "fresh");
      });
      sw.put.mockImplementation(
        async (request: FetchRequest, value: WorkerResponse) => {
          if (
            sw.path(request) === surveyUrl &&
            (await value.clone().text()) === ""
          ) {
            signalWrite();
            await held;
            if (source.startsWith("failed")) throw new Error("quota");
          }
          return put(request, value);
        },
      );

      const read = (headers?: Headers) =>
        sw.request("cors", surveyUrl, undefined, headers);
      const original = prewarm
        ? undefined
        : read(source === "marked" ? repairHeaders : undefined);
      const work = original?.work ?? sw.message({ type: "CACHE_BUILD" });
      const repair = async () => {
        try {
          await started;
          const bodies = [];
          if (original) {
            bodies.push(await (await original.result).text());
            const overlap = read();
            work.push(...overlap.work);
            bodies.push(await (await overlap.result).text());
          }
          expect(bodies).toEqual(prewarm ? [] : ["", ""]);
          const retry = read(repairHeaders);
          work.push(...retry.work);
          let delivered = false;
          const result = retry.result.then((response) => {
            delivered = true;
            return response.text();
          });
          // Drain continuations while the original write is still held.
          await new Promise((resolve) => setTimeout(resolve, 0));
          return { result, delivered, transfers };
        } finally {
          release();
        }
      };
      const pending = await repair();
      expect(await pending.result).toBe("fresh");
      expect(pending.delivered).toBe(false);
      expect(pending.transfers).toBe(1);
      await Promise.all(work);
      expect(await sw.entries.get("/")!.text()).toBe(
        source === "prewarm" ? newPage : "old page",
      );
      const warm = read();
      expect(await (await warm.result).text()).toBe("fresh");
      await Promise.all(warm.work);
      expect(transfers).toBe(2);
      const [retry] = sw.fetch.mock.calls.filter(
        ([req]) => sw.path(req) === surveyUrl,
      )[1];
      expect(
        typeof retry !== "string" &&
          retry.headers?.get("X-Repair-River-Survey"),
      ).toBe("1");
    });
  }

  it.each([
    ["install", (sw: ReturnType<typeof buildWorker>) => sw.install()],
    [
      "launch",
      (sw: ReturnType<typeof buildWorker>) =>
        sw.message({ type: "CACHE_BUILD" }),
    ],
  ])(
    "stores the whole build on %s, then replaces the page and older bundles",
    async (_, run) => {
      const sw = buildWorker();
      await Promise.all(run(sw));

      expect(
        fetched(sw).filter((path) =>
          /^\/data\/(physical-|neighbor-cities-)/.test(path),
        ),
      ).toEqual(atlases);
      expect(sw.entries.has(css) && sw.entries.has(js)).toBe(true);
      expect(sw.entries.has(chunk)).toBe(true);
      expect(await sw.entries.get("/")!.text()).toBe(newPage);
      expect(sw.entries.has("/static/css/main.old.css")).toBe(false);
      expect(fetched(sw).filter((path) => /map|txt|index/.test(path))).toEqual(
        [],
      );
    },
  );

  it("verifies and caches the build's atlas before allowing an offline launch", async () => {
    const sw = buildWorker();
    await Promise.all(sw.install());

    for (const path of atlases) {
      const key = path + "?integrity=" + encodeURIComponent(integrity[path]);
      expect(await sw.entries.get(key)?.text()).toBe(
        path === atlas ? atlasBody : path,
      );
    }
    sw.fetch.mockRejectedValue(new Error("offline"));
    expect(
      await (await sw.request("cors", atlas, atlasIntegrity).result).text(),
    ).toBe(atlasBody);

    // A cache entry with the current build's key can still contain tampered bytes.
    sw.entries.set(atlasKey, response(true, "tampered"));
    await expect(
      sw.request("cors", atlas, atlasIntegrity).result,
    ).rejects.toThrow("offline");
  });

  it("keeps the previous page if the active worker cannot read the new catalog", async () => {
    const sw = buildWorker();
    const catalog = "/data/neighbor-cities-v1.json";
    const put = sw.put.getMockImplementation()!;
    sw.put.mockImplementation(
      async (request: FetchRequest, value: WorkerResponse) => {
        if (request === catalog) throw new Error("quota");
        return put(request, value);
      },
    );
    await Promise.all(sw.message({ type: "CACHE_BUILD" }));
    expect(await sw.entries.get("/")?.text()).toBe("old page");
    expect(sw.entries.has("/static/css/main.old.css")).toBe(true);
    sw.put.mockImplementation(put);
    await Promise.all(sw.message({ type: "CACHE_BUILD" }));
    expect(await sw.entries.get("/")?.text()).toBe(newPage);
    expect(await sw.entries.get(catalog)?.text()).toBe(catalog);
    expect(fetched(sw).filter((path) => path === catalog)).toHaveLength(1);
  });

  it("retains the last complete build when the new supposedly shipped atlas differs", async () => {
    const sw = buildWorker({ atlasBytes: "bytes from a different deployment" });
    await Promise.all(sw.message({ type: "CACHE_BUILD" }));

    expect(await sw.entries.get("/")?.text()).toBe("old page");
    expect(sw.entries.has(atlasKey)).toBe(false);
  });

  it("retains the last complete build when any versioned atlas is unavailable", async () => {
    for (const missing of atlases) {
      const sw = buildWorker({ missing });
      await Promise.all(sw.message({ type: "CACHE_BUILD" }));
      expect(await sw.entries.get("/")?.text()).toBe("old page");
    }
  });

  it.each(["fetch", "write"])(
    "finishes installation while an optional Plex %s is pending",
    async (stage) => {
      const realTimeout = setTimeout;
      const nextTurn = () =>
        new Promise<void>((resolve) => realTimeout(resolve, 0));
      jest.useFakeTimers();
      const sw = buildWorker();
      sw.entries.clear();
      const path = "/fonts/plex/greek.f598dd07.woff2";
      let fail!: () => void;
      const stalled = new Promise<never>((_, reject) => {
        fail = () => reject(new Error("late font failure"));
      });
      let pageCached!: () => void;
      const ready = new Promise<void>((resolve) => {
        pageCached = resolve;
      });
      const fetch = sw.fetch.getMockImplementation()!;
      const put = sw.put.getMockImplementation()!;
      sw.fetch.mockImplementation((request, options) =>
        stage === "fetch" && sw.path(request) === path
          ? stalled
          : fetch(request, options),
      );
      sw.put.mockImplementation(
        async (request: FetchRequest, value: WorkerResponse) => {
          if (stage === "write" && sw.path(request) === path) return stalled;
          await put(request, value);
          if (sw.path(request) === "/") pageCached();
        },
      );

      let installed = false;
      const installation = Promise.all(sw.install()).then(() => {
        installed = true;
      });
      try {
        await ready;
        await nextTurn();
        expect(fetched(sw)).toContain(path);
        expect(
          sw.put.mock.calls.some(([request]) => sw.path(request) === path),
        ).toBe(stage === "write");
        expect(sw.entries.has(path)).toBe(false);
        expect([css, js, chunk].every((file) => sw.entries.has(file))).toBe(
          true,
        );
        jest.advanceTimersByTime(3000);
        await nextTurn();
        expect(installed).toBe(true);
        sw.fetch.mockRejectedValueOnce(new Error("offline"));
        const navigation = sw.request("navigate", "/");
        expect(await (await navigation.result).text()).toBe(newPage);
      } finally {
        fail();
        jest.useRealTimers();
        await installation;
      }
    },
  );

  it("installs a fresh offline build when one Plex subset is unavailable", async () => {
    const missing = "/fonts/plex/greek.f598dd07.woff2";
    const sw = buildWorker({ missing });
    sw.entries.clear();
    // The real Cache.addAll rejects the whole batch when one request fails.
    sw.addAll.mockImplementation(async (urls: string[]) => {
      if (urls.includes(missing)) throw new Error("Greek font unavailable");
    });

    await expect(Promise.all(sw.install())).resolves.toBeDefined();
    expect(await sw.entries.get("/")?.text()).toBe(newPage);
    expect([css, js, chunk].every((path) => sw.entries.has(path))).toBe(true);
    expect(sw.entries.has("/fonts/plex/latin.e2291e84.woff2")).toBe(true);
    expect(sw.entries.has(missing)).toBe(false);

    sw.fetch.mockRejectedValueOnce(new Error("offline"));
    const navigation = sw.request("navigate", "/");
    expect(await (await navigation.result).text()).toBe(newPage);

    sw.fetch.mockResolvedValueOnce(response(true, "Greek font"));
    const retry = sw.request("cors", missing);
    await Promise.all(retry.work);
    expect(await sw.entries.get(missing)?.text()).toBe("Greek font");
  });

  it("adds the local analytics runtime, fonts and logos on install", async () => {
    const sw = buildWorker();
    await Promise.all(sw.install());
    const shell = sw.addAll.mock.calls[0][0];
    for (const path of [
      "/fonts/plex/plex.css",
      ...readdirSync(resolve(process.cwd(), "public/fonts/plex"))
        .filter((file) => file.endsWith(".woff2"))
        .map((file) => `/fonts/plex/${file}`),
    ]) {
      expect(shell).not.toContain(path);
      expect(await sw.entries.get(path)?.text()).toBe(path);
    }
    expect(shell).toEqual(
      expect.arrayContaining([
        "/images/logo-home.svg",
        "/images/logo-home-dark.svg",
      ]),
    );
    expect(shell).not.toContain("/analytics.js");
    expect(shell).not.toContain("/");
    expect(shell.every((url: string) => url.startsWith("/"))).toBe(true);
    expect(await sw.entries.get("/analytics.js")!.text()).toBe("/analytics.js");
  });

  it.each(["network", "HTTP", "cache write"])(
    "keeps analytics failures from blocking installation: %s",
    async (failure) => {
      const sw = buildWorker();
      const fetch = sw.fetch.getMockImplementation()!;
      const put = sw.put.getMockImplementation()!;
      sw.fetch.mockImplementation(async (request, options) => {
        if (sw.path(request) === "/analytics.js") {
          if (failure === "network") throw new Error("analytics unavailable");
          if (failure === "HTTP") return response(false);
        }
        return fetch(request, options);
      });
      sw.put.mockImplementation(
        async (request: FetchRequest, value: WorkerResponse) => {
          if (sw.path(request) === "/analytics.js" && failure === "cache write")
            throw new Error("analytics cache write failed");
          return put(request, value);
        },
      );
      // Cache.addAll rejects atomically when any included asset cannot be cached.
      sw.addAll.mockImplementation(async (urls: string[]) => {
        if (urls.includes("/analytics.js"))
          throw new Error("required asset unavailable");
      });

      await Promise.all(sw.install());

      expect(await sw.entries.get("/")!.text()).toBe(newPage);
      expect([css, js, chunk].every((path) => sw.entries.has(path))).toBe(true);
      expect(sw.entries.has("/analytics.js")).toBe(false);
    },
  );

  it("downloads only bundles it does not already have", async () => {
    const sw = buildWorker();
    sw.entries.set(css, response(true, "kept"));
    await Promise.all(sw.message({ type: "CACHE_BUILD" }));
    expect(fetched(sw)).not.toContain(css);
    expect(await sw.entries.get(css)!.text()).toBe("kept");
  });

  it.each([
    ["a bundle fails to download", { missing: css }],
    ["the page is from another build", { page: "<script src=/other.js>" }],
  ])("keeps the last complete page and bundles when %s", async (_, options) => {
    const sw = buildWorker(options);
    await expect(
      Promise.all(sw.message({ type: "CACHE_BUILD" })),
    ).resolves.toEqual([undefined]);
    expect(await sw.entries.get("/")!.text()).toBe("old page");
    expect(sw.entries.has("/static/css/main.old.css")).toBe(true);
  });

  it("fails installation rather than activating without a complete build", async () => {
    const sw = buildWorker({ missing: js });
    await expect(Promise.all(sw.install())).rejects.toThrow("offline");
  });

  it("ignores launches with no manifest to read", async () => {
    const sw = buildWorker();
    sw.fetch.mockRejectedValue(new Error("offline"));
    await Promise.all(sw.message({ type: "CACHE_BUILD" }));
    sw.fetch.mockResolvedValue(response(false));
    await Promise.all(sw.message({ type: "CACHE_BUILD" }));
    expect(await sw.entries.get("/")!.text()).toBe("old page");
  });
});

describe("CACHE_ICONS", () => {
  const manifest = ["/images/transmission.svg", "/images/solar.svg"];

  function iconWorker() {
    const sw = worker();
    sw.fetch.mockImplementation(async (url) => {
      if (typeof url === "string" && url === "/icons.json") {
        return jsonResponse(manifest);
      }
      return response();
    });
    return sw;
  }

  it("downloads every icon from the manifest and caches the manifest itself", async () => {
    const sw = iconWorker();

    await Promise.all(sw.message({ type: "CACHE_ICONS" }));

    expect(sw.fetch).toHaveBeenCalledWith("/icons.json", { cache: "no-cache" });
    expect(sw.fetch).toHaveBeenCalledWith("/images/transmission.svg", {
      cache: "no-cache",
    });
    expect(sw.fetch).toHaveBeenCalledWith("/images/solar.svg", {
      cache: "no-cache",
    });
    expect(sw.put).toHaveBeenCalledWith("/icons.json", expect.anything());
    expect(sw.put).toHaveBeenCalledWith(
      "/images/transmission.svg",
      expect.anything(),
    );
  });

  it("skips icons that are already cached", async () => {
    const sw = iconWorker();
    sw.cacheMatch.mockImplementation(async (url) =>
      url === "/images/solar.svg" ? response() : undefined,
    );

    await Promise.all(sw.message({ type: "CACHE_ICONS" }));

    expect(sw.fetch).not.toHaveBeenCalledWith("/images/solar.svg", {
      cache: "no-cache",
    });
    expect(sw.fetch).toHaveBeenCalledWith("/images/transmission.svg", {
      cache: "no-cache",
    });
  });

  it("falls back to the cached manifest when offline and still attempts every icon", async () => {
    const sw = worker();
    sw.fetch.mockRejectedValue(new Error("offline"));
    sw.cacheMatch.mockImplementation(async (url) =>
      url === "/icons.json" ? jsonResponse(manifest) : undefined,
    );

    // Offline icon downloads fail, but the background work must settle rather than reject.
    await expect(
      Promise.all(sw.message({ type: "CACHE_ICONS" })),
    ).resolves.toEqual([undefined]);

    expect(sw.fetch).toHaveBeenCalledWith("/images/transmission.svg", {
      cache: "no-cache",
    });
    expect(sw.fetch).toHaveBeenCalledWith("/images/solar.svg", {
      cache: "no-cache",
    });
  });

  it("ignores manifest entries that are not same-origin image paths", async () => {
    const sw = worker();
    sw.fetch.mockImplementation(async (url) => {
      if (typeof url === "string" && url === "/icons.json") {
        return jsonResponse([
          "/data/FuelPricesRaw.csv",
          "https://example.com/images/evil.svg",
          42,
          "/images/transmission.svg",
        ]);
      }
      return response();
    });

    await Promise.all(sw.message({ type: "CACHE_ICONS" }));

    // Only the manifest and the one valid image path are fetched.
    expect(sw.fetch).toHaveBeenCalledTimes(2);
    expect(sw.fetch).toHaveBeenCalledWith("/icons.json", { cache: "no-cache" });
    expect(sw.fetch).toHaveBeenCalledWith("/images/transmission.svg", {
      cache: "no-cache",
    });
    expect(sw.fetch).not.toHaveBeenCalledWith("/data/FuelPricesRaw.csv", {
      cache: "no-cache",
    });
  });

  it("ignores a malformed manifest", async () => {
    const sw = worker();
    sw.fetch.mockImplementation(async (url) => {
      if (typeof url === "string" && url === "/icons.json") {
        return jsonResponse({ icons: manifest });
      }
      return response();
    });

    await Promise.all(sw.message({ type: "CACHE_ICONS" }));

    expect(sw.fetch).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the manifest is missing and offline", async () => {
    const sw = worker();
    sw.fetch.mockRejectedValue(new Error("offline"));

    await expect(
      Promise.all(sw.message({ type: "CACHE_ICONS" })),
    ).resolves.toEqual([undefined]);

    expect(sw.fetch).toHaveBeenCalledTimes(1);
  });
  function workerWithManifest(entries: unknown) {
    const sw = worker();
    sw.fetch.mockImplementation(async (url) =>
      url === "/icons.json" ? jsonResponse(entries) : response(),
    );
    return sw;
  }

  function fetchedUrls(sw: ReturnType<typeof worker>) {
    return sw.fetch.mock.calls.map(([url]) => url);
  }

  it("fetches and caches percent-encoded names under the key the page requests", async () => {
    const sw = workerWithManifest(["/images/natural%20gas.svg"]);

    await Promise.all(sw.message({ type: "CACHE_ICONS" }));

    expect(sw.cacheMatch).toHaveBeenCalledWith("/images/natural%20gas.svg");
    expect(sw.put).toHaveBeenCalledWith(
      "/images/natural%20gas.svg",
      expect.anything(),
    );
  });

  it("downloads a duplicated manifest entry once", async () => {
    const sw = workerWithManifest(["/images/solar.svg", "/images/solar.svg"]);

    await Promise.all(sw.message({ type: "CACHE_ICONS" }));

    expect(fetchedUrls(sw)).toEqual(["/icons.json", "/images/solar.svg"]);
  });

  it("keeps downloading the rest when one icon fails", async () => {
    const sw = worker();
    sw.fetch.mockImplementation(async (url) => {
      if (url === "/icons.json") {
        return jsonResponse(manifest);
      }
      if (url === "/images/transmission.svg") {
        return response(false);
      }
      return response();
    });

    await expect(
      Promise.all(sw.message({ type: "CACHE_ICONS" })),
    ).resolves.toEqual([undefined]);

    expect(sw.put).not.toHaveBeenCalledWith(
      "/images/transmission.svg",
      expect.anything(),
    );
    expect(sw.put).toHaveBeenCalledWith("/images/solar.svg", expect.anything());
  });

  it("falls back to the cached manifest when the server returns an error", async () => {
    const sw = worker();
    sw.fetch.mockImplementation(async (url) =>
      url === "/icons.json" ? response(false) : response(),
    );
    sw.cacheMatch.mockImplementation(async (url) =>
      url === "/icons.json" ? jsonResponse(manifest) : undefined,
    );

    await Promise.all(sw.message({ type: "CACHE_ICONS" }));

    // A failed manifest response must never replace the good cached copy.
    expect(sw.put).not.toHaveBeenCalledWith("/icons.json", expect.anything());
    expect(fetchedUrls(sw)).toEqual([
      "/icons.json",
      "/images/transmission.svg",
      "/images/solar.svg",
    ]);
  });

  it("ignores a manifest that is not JSON", async () => {
    const sw = worker();
    sw.fetch.mockResolvedValue({
      ok: true,
      clone() {
        return this;
      },
      json: async () => {
        throw new SyntaxError("Unexpected token <");
      },
    } as unknown as WorkerResponse);

    await expect(
      Promise.all(sw.message({ type: "CACHE_ICONS" })),
    ).resolves.toEqual([undefined]);
    expect(fetchedUrls(sw)).toEqual(["/icons.json"]);
  });

  it("still downloads every icon when the cache refuses writes", async () => {
    const sw = iconWorker();
    sw.put.mockRejectedValue(new Error("QuotaExceededError"));

    await expect(
      Promise.all(sw.message({ type: "CACHE_ICONS" })),
    ).resolves.toEqual([undefined]);
    expect(fetchedUrls(sw)).toEqual([
      "/icons.json",
      "/images/transmission.svg",
      "/images/solar.svg",
    ]);
  });

  it("shares downloads between overlapping requests", async () => {
    const sw = iconWorker();

    // The launch timer and a reconnect can both ask before either finishes.
    await Promise.all([
      ...sw.message({ type: "CACHE_ICONS" }),
      ...sw.message({ type: "CACHE_ICONS" }),
    ]);

    expect(fetchedUrls(sw).sort()).toEqual([
      "/icons.json",
      "/images/solar.svg",
      "/images/transmission.svg",
    ]);
  });
});

it("prepares every shipped audio file for offline play even before sound has been enabled", async () => {
  const sw = dataWorker();
  sw.fetch.mockImplementation(async (request) =>
    sw.path(request) === "/data/weather/index.json"
      ? jsonResponse({ cities: {} })
      : response(),
  );
  await Promise.all(sw.message({ type: "SYNC_OFFICIAL_OFFLINE_DATA" }));
  const audio = readdirSync(resolve(process.cwd(), "public/audio"), {
    recursive: true,
  }) as string[];
  const files = audio
    .filter((file) => /\.(mp3|wav)$/.test(file))
    .map((file) => `/audio/${file.split(sep).join("/")}`);
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) expect(sw.entries.has(file)).toBe(true);
});

it("serves cached audio without a background re-download", async () => {
  const sw = dataWorker();
  sw.entries.set("/audio/basic/low.mp3", response(true, "music"));
  const event = sw.request("cors", "/audio/basic/low.mp3");
  expect(await (await event.result).text()).toBe("music");
  await Promise.all(event.work);
  expect(sw.fetch).not.toHaveBeenCalled();
});

it("retries an incomplete offline audio cache and does not re-download stored tracks", async () => {
  const sw = dataWorker();
  const missing = "/audio/basic/low.mp3";
  sw.fetch.mockImplementation(async (request) => {
    if (sw.path(request) === "/data/weather/index.json")
      return jsonResponse({ cities: {} });
    if (sw.path(request) === missing) throw new Error("offline");
    return response();
  });
  await Promise.all(sw.message({ type: "SYNC_OFFICIAL_OFFLINE_DATA" }));
  expect(sw.entries.has(missing)).toBe(false);
  expect(sw.entries.has("/audio/basic/high.mp3")).toBe(true);
  sw.fetch.mockImplementation(async (request) =>
    sw.path(request) === "/data/weather/index.json"
      ? jsonResponse({ cities: {} })
      : response(),
  );
  await Promise.all(sw.message({ type: "SYNC_OFFICIAL_OFFLINE_DATA" }));
  expect(sw.entries.has(missing)).toBe(true);
  expect(
    sw.fetch.mock.calls.filter(
      ([request]) => sw.path(request) === "/audio/basic/high.mp3",
    ),
  ).toHaveLength(1);
});

it("reuses the prewarmed hashed river survey without a background transfer", async () => {
  const sw = dataWorker();
  const url = surveyUrl;
  sw.entries.set(url, response(true, "survey"));
  sw.fetch.mockResolvedValue(response(true, "duplicate"));
  const event = sw.request("cors", url);
  expect(await (await event.result).text()).toBe("survey");
  await Promise.all(event.work);
  expect(sw.fetch).not.toHaveBeenCalled();
});

it("ignores the survey repair header on cached weather", async () => {
  const sw = dataWorker();
  const url = "/data/weather/PIT.bin";
  sw.entries.set(url, response(true, "weather"));
  const event = sw.request("cors", url, undefined, repairHeaders);
  expect(await (await event.result).text()).toBe("weather");
  await Promise.all(event.work);
  expect(sw.fetch).not.toHaveBeenCalled();
});
