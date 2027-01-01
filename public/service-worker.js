const CACHE_VERSION = "electrify-v2";
const WEATHER_INDEX = "/data/weather/index.json";
const DATA_CENTER_CUSTOMERS = "/data/data-center-customers.json?v=2";
const NEIGHBOR_CITIES = "/data/neighbor-cities-v1.json";
const REGIONAL_ASSETS = [
  "/data/physical-solo-water-v5.json",
  "/data/physical-shared-water-v6.json",
  NEIGHBOR_CITIES,
];
const SHA256_INTEGRITY = /^sha256-[A-Za-z0-9+/]{43}=$/;
// Generated from public/images at build time (scripts/generate-icon-manifest.js).
const ICON_MANIFEST = "/icons.json";
// Audio paths are not content-hashed and cached tracks are never revalidated. Replacing an
// audio file at the same path requires a CACHE_VERSION bump so existing installs get new bytes.
const AUDIO_FILES = [
  "/audio/menu/quiet-current.wav",
  "/audio/intro/intro.mp3",
  "/audio/menu/select.wav",
  "/audio/menu/confirm.wav",
  "/audio/menu/back.wav",
  "/audio/basic/low.mp3",
  "/audio/basic/medium.mp3",
  "/audio/basic/high.mp3",
];
const MARKET_DATA = ["/data/FuelPricesRaw.csv", "/data/EconomyRaw.csv"];
// Create React App's list of the current build's hashed bundles.
const ASSET_MANIFEST = "/asset-manifest.json";
// A missing face can use the system font and refill on the next online request.
const OPTIONAL_ASSETS = [
  "/analytics.js",
  "/fonts/plex/plex.css",
  "/fonts/plex/cyrillic-ext-italic.a2d42695.woff2",
  "/fonts/plex/cyrillic-ext.7d0037a1.woff2",
  "/fonts/plex/cyrillic-italic.e71db60f.woff2",
  "/fonts/plex/cyrillic.9409ee21.woff2",
  "/fonts/plex/greek-italic.f1fae68d.woff2",
  "/fonts/plex/greek.f598dd07.woff2",
  "/fonts/plex/latin-ext-italic.bf44b77c.woff2",
  "/fonts/plex/latin-ext.d160e209.woff2",
  "/fonts/plex/latin-italic.4363757d.woff2",
  "/fonts/plex/latin.e2291e84.woff2",
  "/fonts/plex/vietnamese-italic.7077db90.woff2",
  "/fonts/plex/vietnamese.73e7f7b1.woff2",
];
// "/" is not listed: cacheBuild() stores it once the bundles it references are safely cached.
const APP_SHELL = [
  "/manifest.json",
  "/images/logo.svg",
  "/images/logo-dark.svg",
  "/images/logo-home.svg",
  "/images/logo-home-dark.svg",
  "/images/icon/192x192.png",
  "/images/icon/512x512.png",
  WEATHER_INDEX,
  ...MARKET_DATA,
];
const LOCATION_ID = /^[A-Za-z0-9_-]{1,32}$/;
const inFlightFetches = new Map();

function absoluteUrl(request) {
  return new URL(
    typeof request === "string" ? request : request.url,
    self.location.origin,
  ).href;
}

function regionalRequests(integrities) {
  return REGIONAL_ASSETS.flatMap((path) => {
    const integrity = integrities?.[path];
    return typeof integrity === "string" && SHA256_INTEGRITY.test(integrity)
      ? [new Request(absoluteUrl(path), { integrity })]
      : [];
  });
}

function cacheKey(request) {
  if (typeof request !== "string" && request.integrity) {
    const url = new URL(request.url);
    if (REGIONAL_ASSETS.includes(url.pathname)) {
      // A partial deploy must leave the last page and its matching atlas playable.
      url.searchParams.set("integrity", request.integrity);
      return url.href;
    }
  }
  return request;
}

async function matchesIntegrity(response, integrity) {
  if (!integrity) return true;
  const hashes = integrity
    .trim()
    .split(/\s+/)
    .map((entry) => entry.split("-"));
  const algorithm = ["sha512", "sha384", "sha256"].find((name) =>
    hashes.some(([candidate]) => candidate === name),
  );
  if (!algorithm) return false;
  const digest = await crypto.subtle.digest(
    algorithm.replace("sha", "SHA-"),
    await response.clone().arrayBuffer(),
  );
  const encoded = btoa(String.fromCharCode(...new Uint8Array(digest)));
  return hashes.some(
    ([name, expected]) => name === algorithm && expected === encoded,
  );
}

async function notifyWeatherCached(url) {
  const path = new URL(absoluteUrl(url)).pathname;
  if (!/^\/data\/weather\/[A-Za-z0-9_-]{1,32}\.bin$/.test(path)) return;
  try {
    const clients = await self.clients.matchAll({
      type: "window",
      includeUncontrolled: true,
    });
    for (const client of clients)
      client.postMessage({ type: "OFFLINE_WEATHER_CACHED" });
  } catch {
    // A closed page or unavailable channel cannot invalidate a successful cache write.
  }
}

async function fetchAndCache(
  cache,
  url,
  durable = false,
  retainWrite,
  repair = false,
) {
  const integrity = typeof url === "string" ? "" : url.integrity || "";
  // Neither prefetches nor a different build may lend unchecked bytes to an SRI request.
  const prefix = `${absoluteUrl(url)}|`;
  const key = `${prefix}${integrity}|${durable}`;
  let pending = inFlightFetches.get(key);
  if (!pending || repair) {
    pending = (async () => {
      if (repair) {
        // Capture earlier writes (including durable build downloads) before
        // publishing this replacement. They must not overwrite repaired bytes.
        const writes = [];
        for (const [otherKey, download] of inFlightFetches) {
          if (otherKey.startsWith(prefix))
            writes.push(download.then(({ stored }) => stored));
        }
        await Promise.allSettled(writes);
      }
      const response = await fetch(url, { cache: "no-cache" });
      if (!response.ok) {
        throw new Error(`${response.status} fetching ${key}`);
      }
      if (!(await matchesIntegrity(response, integrity)))
        throw new Error(`Integrity mismatch fetching ${absoluteUrl(url)}`);
      const stored = (async () => {
        try {
          await cache.put(cacheKey(url), response.clone());
          await notifyWeatherCached(url);
        } catch {
          if (durable) throw new Error(`Could not cache ${absoluteUrl(url)}`);
          // Optional persistence must not turn a good download into a failed game load.
        }
      })();
      return { response, stored };
    })();
    inFlightFetches.set(key, pending);
    // Coalesce until persistence finishes, including when the foreground already has its bytes.
    pending
      .then(({ stored }) => stored)
      .catch(() => undefined)
      .finally(() => {
        if (inFlightFetches.get(key) === pending) inFlightFetches.delete(key);
      });
  }

  const { response, stored } = await pending;
  if (retainWrite) retainWrite(stored);
  else await stored; // Offline sync still requires durable completion before advancing its revision.
  return response.clone();
}

/**
 * Store every bundle of the deployed build before advancing the cached page, so an offline launch
 * always gets HTML whose scripts, styles and lazy screens are all available. This file does not
 * change with each deploy, so the page also requests this on launch; hashed names mean only what
 * is missing is downloaded. Once "/" moves on, bundles from earlier builds are unreachable.
 */
async function cacheBuild() {
  const cache = await caches.open(CACHE_VERSION);
  const manifestResponse = await fetch(ASSET_MANIFEST, { cache: "no-cache" });
  if (!manifestResponse.ok) {
    throw new Error(`${manifestResponse.status} fetching ${ASSET_MANIFEST}`);
  }
  const { files, entrypoints, regionalIntegrity } =
    await manifestResponse.json();
  const atlases = regionalRequests(regionalIntegrity);
  if (atlases.length !== REGIONAL_ASSETS.length)
    throw new Error("The build is missing regional water integrity");
  const assets = Object.values(files).filter(
    (file) => file.startsWith("/static/") && !/\.(map|txt)$/.test(file),
  );
  const missing = (
    await Promise.all(
      assets.map(async (url) => ({ url, cached: await cache.match(url) })),
    )
  )
    .filter(({ cached }) => !cached)
    .map(({ url }) => url);
  const responses = await Promise.all([
    ...atlases.map((atlas) => cacheWhenNeeded(cache, atlas)),
    ...missing.map((url) => fetchAndCache(cache, url, true)),
  ]);

  const page = await fetch("/", { cache: "no-cache" });
  const html = await page.clone().text();
  // A deploy in progress can pair this manifest with HTML from a different build.
  if (!page.ok || !entrypoints.every((file) => html.includes(file))) {
    throw new Error("The deployed page does not match its asset manifest");
  }
  // While this worker waits, the active water-only worker checks the catalog's
  // plain URL with SRI. Keep the versioned copy for current and future builds.
  await cache.put(
    NEIGHBOR_CITIES,
    responses[REGIONAL_ASSETS.indexOf(NEIGHBOR_CITIES)],
  );
  await cache.put("/", page);

  const current = new Set(assets);
  const stale = (await cache.keys()).filter((request) => {
    const { pathname } = new URL(request.url);
    return pathname.startsWith("/static/") && !current.has(pathname);
  });
  await Promise.all(stale.map((request) => cache.delete(request)));
}

function weatherRequests(weather) {
  return Array.isArray(weather)
    ? weather
        .filter(
          (entry) =>
            entry &&
            typeof entry.id === "string" &&
            LOCATION_ID.test(entry.id) &&
            typeof entry.integrity === "string" &&
            SHA256_INTEGRITY.test(entry.integrity),
        )
        .map(
          ({ id, integrity }) =>
            new Request(absoluteUrl(`/data/weather/${id}.bin`), { integrity }),
        )
    : [];
}

async function cacheWhenNeeded(cache, request) {
  const cached = await cache.match(cacheKey(request));
  const integrity = typeof request === "string" ? "" : request.integrity;
  if (!cached?.ok || !(await matchesIntegrity(cached, integrity)))
    return fetchAndCache(cache, request, true);
  return cached;
}

/** Fill holes and replace old bytes for a selected location and its watershed. */
async function cacheScenarioData({
  locationIds,
  weather,
  physicalWaterIntegrity,
}) {
  const requests = Array.isArray(weather)
    ? weatherRequests(weather)
    : Array.isArray(locationIds)
      ? [...new Set(locationIds)]
          .filter((id) => typeof id === "string" && LOCATION_ID.test(id))
          .map((id) => `/data/weather/${id}.bin`)
      : [];
  const cache = await caches.open(CACHE_VERSION);
  requests.push(...regionalRequests(physicalWaterIntegrity));
  await Promise.allSettled(
    [...MARKET_DATA, ...requests].map((request) =>
      cacheWhenNeeded(cache, request),
    ),
  );
}

/**
 * Download every icon in the background so offline play works before any screen has been
 * visited. The manifest is fetched network-first so a deploy that adds icons is picked up on the
 * next load; an offline load falls back to the last cached copy. Only what is missing is
 * downloaded, so repeat calls are cheap.
 */
async function cacheIcons() {
  const cache = await caches.open(CACHE_VERSION);
  let manifestResponse;
  try {
    manifestResponse = await fetchAndCache(cache, ICON_MANIFEST);
  } catch {
    // Offline: the last cached manifest still lists every icon we have seen.
    manifestResponse = await cache.match(ICON_MANIFEST);
  }
  if (!manifestResponse) {
    return;
  }

  let manifest;
  try {
    manifest = await manifestResponse.json();
  } catch {
    return;
  }
  const urls = Array.isArray(manifest)
    ? [
        ...new Set(
          manifest.filter(
            (url) => typeof url === "string" && url.startsWith("/images/"),
          ),
        ),
      ]
    : [];
  const missing = (
    await Promise.all(
      urls.map(async (url) => ({ url, cached: await cache.match(url) })),
    )
  )
    .filter(({ cached }) => !cached)
    .map(({ url }) => url);

  await Promise.allSettled(missing.map((url) => fetchAndCache(cache, url)));
}

/** Warm the shipped missions' weather without downloading or evicting custom locations. */
async function syncOfflineData(weather) {
  const cache = await caches.open(CACHE_VERSION);
  await Promise.allSettled([
    ...[WEATHER_INDEX, DATA_CENTER_CUSTOMERS, ...MARKET_DATA].map((url) =>
      fetchAndCache(cache, url, true),
    ),
    ...[...AUDIO_FILES, ...weatherRequests(weather)].map((request) =>
      cacheWhenNeeded(cache, request),
    ),
  ]);
}

// Give optional downloads and cache writes a head start without delaying first
// control indefinitely. The shell and build still have to finish successfully.
const OPTIONAL_WARMUP_MS = 3000;
async function warmOptionalAssets() {
  let timer;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(resolve, OPTIONAL_WARMUP_MS);
  });
  const warming = caches
    .open(CACHE_VERSION)
    .then((cache) =>
      Promise.allSettled(
        OPTIONAL_ASSETS.map((url) => fetchAndCache(cache, url)),
      ),
    );
  try {
    await Promise.race([warming, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(warmOptionalAssets().catch(() => undefined));
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(cacheBuild),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_VERSION)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SYNC_OFFICIAL_OFFLINE_DATA") {
    event.waitUntil(syncOfflineData(event.data.weather));
  } else if (event.data?.type === "CACHE_SCENARIO_DATA") {
    event.waitUntil(cacheScenarioData(event.data));
  } else if (event.data?.type === "CACHE_ICONS") {
    event.waitUntil(cacheIcons());
  } else if (event.data?.type === "CACHE_BUILD") {
    // Offline launches and partial deploys simply keep the last complete build.
    event.waitUntil(cacheBuild().catch(() => undefined));
  }
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") {
    return;
  }
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }
  // The multiplayer update check needs the live release, even with an offline build cached.
  if (url.pathname === "/package.json") return;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match("/")));
    return;
  }

  // Normal page loads can also set request.cache to "reload". Only the
  // renderer knows when the prewarmed survey failed to decode.
  const survey = /^\/static\/media\/RiverWidths\.[a-f0-9]+\.bin$/.test(
    url.pathname,
  );
  if (
    request.integrity ||
    /\/data\/weather\/.*\.bin$/.test(url.pathname) ||
    survey
  ) {
    const repair =
      survey && request.headers.get("X-Repair-River-Survey") === "1";
    let storage = Promise.resolve();
    const verified = caches.match(cacheKey(request)).then(async (cached) => {
      if (
        cached &&
        !repair &&
        (await matchesIntegrity(cached, request.integrity))
      )
        return cached;
      const cache = await caches.open(CACHE_VERSION);
      return fetchAndCache(
        cache,
        request,
        false,
        (write) => {
          storage = write;
        },
        repair,
      );
    });
    // Register the lifetime synchronously, but don't make play wait for disk persistence.
    // Integrity verification remains on the response path; only the cache write is deferred.
    event.waitUntil(
      verified.then(
        () => storage,
        () => undefined,
      ),
    );
    event.respondWith(verified);
    return;
  }

  if (url.pathname.startsWith("/audio/")) {
    // Large tracks are cache-first; replacing them follows the CACHE_VERSION rule above.
    const result = caches.match(request).then(async (cached) => {
      if (cached) return cached;
      return fetchAndCache(await caches.open(CACHE_VERSION), request);
    });
    event.waitUntil(result.catch(() => undefined));
    event.respondWith(result);
    return;
  }

  if (url.pathname + url.search === DATA_CENTER_CUSTOMERS) {
    const network = fetch(request, { cache: "no-cache" });
    event.waitUntil(cacheNetworkResponse(network, request));
    event.respondWith(
      network.then(
        async (response) =>
          response.ok ? response : (await caches.match(request)) || response,
        async (error) => {
          const cached = await caches.match(request);
          if (!cached) throw error;
          return cached;
        },
      ),
    );
    return;
  }

  const network = fetch(request);
  event.waitUntil(cacheNetworkResponse(network, request));
  event.respondWith(caches.match(request).then((cached) => cached || network));
});

// Register this work during the fetch event so refreshes can finish after a cached response is
// returned. Offline refreshes and storage failures are expected and must not reject in the
// background or prevent a successful network response from reaching the page.
async function cacheNetworkResponse(network, key) {
  try {
    const response = await network;
    if (response.ok) {
      const copy = response.clone();
      const cache = await caches.open(CACHE_VERSION);
      await cache.put(key, copy);
    }
  } catch {
    // Best-effort cache refresh.
  }
}
