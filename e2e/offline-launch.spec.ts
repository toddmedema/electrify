import { DATA_CENTER_CUSTOMERS_URL } from "../src/data/DataCenterCustomers";
import { emulateAnalyticsOrigin, expect, test } from "./fixtures";
import { openFleet, selectTerritoryMapTile } from "./layout";
import { readSavedGame, waitForSavedGame } from "./save-fixture";
import { currentTick } from "../src/helpers/GameSelectors";
import { regionalConnectionQuote } from "../src/helpers/RegionalConnections";
import { regionalMapViews } from "../src/helpers/RegionalMap";

test("one online visit stores everything a styled offline launch needs", async ({
  page,
  context,
}) => {
  const offlineKey = "electrify-test-offline";
  await page.addInitScript((key) => {
    // Chromium's emulated network state can update after cached startup scripts run.
    Object.defineProperty(navigator, "onLine", {
      get: () => sessionStorage.getItem(key) !== "true",
    });
  }, offlineKey);
  let offline = false;
  let tagRequests = 0;
  await emulateAnalyticsOrigin(page);
  await page.route("https://www.googletagmanager.com/**", (route) => {
    tagRequests++;
    if (offline) return route.abort();
    return route.fulfill({ contentType: "application/javascript", body: "" });
  });
  await page.goto("/");
  const play = page.getByRole("button", { name: "Play", exact: true });
  await expect(play).toBeVisible();
  // Activation follows install, which stores the build. A browser HTTP cache could otherwise
  // hide a missing file on this reload, so check the worker's own cache as well.
  await page.evaluate(() => navigator.serviceWorker.ready);
  const uncached = await page.evaluate(async () => {
    const manifest = await (await fetch("/asset-manifest.json")).json();
    const files = Object.values<string>(manifest.files).filter(
      (file) => file.startsWith("/static/") && !/\.(map|txt)$/.test(file),
    );
    const loaded = await Promise.all(
      files.map(async (file) => ((await caches.match(file)) ? "" : file)),
    );
    return loaded.filter(Boolean);
  });
  expect(uncached).toEqual([]);
  // During an update the water-only worker still controls open tabs. It must
  // decline the new build, but find the catalog once the waiting worker installs.
  const handoff = await page.evaluate(async () => {
    const manifest = await (await fetch("/asset-manifest.json")).json();
    const path = "/data/neighbor-cities-v1.json";
    const expected =
      manifest.regionalIntegrity ?? manifest.physicalWaterIntegrity;
    const catalog = await caches.match(path);
    const digest = catalog
      ? await crypto.subtle.digest("SHA-256", await catalog.arrayBuffer())
      : undefined;
    const integrity = digest
      ? "sha256-" + btoa(String.fromCharCode(...new Uint8Array(digest)))
      : undefined;
    return {
      waterOnlyManifest: Boolean(manifest.physicalWaterIntegrity),
      readableCatalog: Boolean(integrity && integrity === expected?.[path]),
    };
  });
  await test.step("offline catalog handoff", async () => {
    expect(handoff).toEqual({
      waterOnlyManifest: false,
      readableCatalog: true,
    });
    await test.info().attach("repair-proof:offline catalog handoff", {
      body: "passed",
      contentType: "text/plain",
    });
  });
  expect(
    await page.evaluate(async () =>
      Boolean(await caches.match("/analytics.js")),
    ),
  ).toBe(true);

  await expect.poll(() => tagRequests).toBe(1);
  const onlineRequests = tagRequests;
  offline = true;
  await page.evaluate((key) => sessionStorage.setItem(key, "true"), offlineKey);
  await context.setOffline(true);
  await page.reload();

  await expect(play).toBeVisible();
  // The stored fonts and stylesheet replace browser defaults; only app styles hide this heading.
  await expect(page.locator("body")).toHaveCSS(
    "font-family",
    /^"IBM Plex Sans"/,
  );
  const heading = await page.locator("h1").boundingBox();
  expect(heading!.width).toBeLessThanOrEqual(1);
  // The local runtime survives an offline launch, then initializes when connectivity returns.
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  expect(await page.evaluate(() => Boolean(window.electrifyAnalytics))).toBe(
    true,
  );
  const configCount = () =>
    page.evaluate(
      () =>
        Array.from(
          (window as typeof window & { dataLayer: ArrayLike<unknown>[] })
            .dataLayer || [],
          (command) => Array.from(command),
        ).filter(([name]) => name === "config").length,
    );
  expect(tagRequests).toBe(onlineRequests);
  expect(await configCount()).toBe(0);

  const tagResponse = page.waitForResponse(
    "https://www.googletagmanager.com/**",
  );
  offline = false;
  await context.setOffline(false);
  await page.evaluate((key) => {
    sessionStorage.removeItem(key);
    window.dispatchEvent(new Event("online"));
  }, offlineKey);
  expect((await tagResponse).ok()).toBe(true);
  await expect.poll(() => tagRequests).toBe(onlineRequests + 1);
  await expect.poll(configCount).toBe(1);
});

test("installed play preloads official weather and enables custom cities after selection", async ({
  page,
  context,
}, { project }) => {
  const offlineKey = "electrify-test-offline";
  await page.addInitScript((key) => {
    // Keep the emulated offline state through the guided setup's new document.
    Object.defineProperty(navigator, "onLine", {
      get: () => sessionStorage.getItem(key) !== "true",
    });
    Object.defineProperty(navigator, "standalone", { value: true });
    localStorage.setItem("audioEnabled", "false");
    localStorage.setItem(
      "plays",
      JSON.stringify({
        plays: [{ scenarioId: 0, timesPlayed: 1, date: new Date().toString() }],
      }),
    );
  }, offlineKey);
  await page.goto("/");
  const cachedWeather = (ids: string[]) =>
    page.evaluate(
      (locations) =>
        Promise.all(
          locations.map(async (id) =>
            Boolean(await caches.match(`/data/weather/${id}.bin`)),
          ),
        ),
      ids,
    );
  await expect
    .poll(() =>
      cachedWeather(["SF", "PIT", "AlleghenyUpper", "Zurich", "Tokyo"]),
    )
    .toEqual([true, true, true, false, false]);
  await expect
    .poll(() =>
      page.evaluate(
        async (url) => Boolean(await caches.match(url)),
        DATA_CENTER_CUSTOMERS_URL,
      ),
    )
    .toBe(true);

  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.getByRole("button", { name: "View Custom Game details" }).click();
  const weatherSearch = page.getByRole("combobox", {
    name: "Search playable cities",
  });
  await weatherSearch.fill("Zurich");
  await page
    .getByRole("option", { name: "Zurich, Switzerland", exact: true })
    .click();
  await expect.poll(() => cachedWeather(["Zurich"])).toEqual([true]);

  await page.evaluate((key) => sessionStorage.setItem(key, "true"), offlineKey);
  await context.setOffline(true);
  await weatherSearch.fill("Tokyo");
  const unavailable = page.getByRole("option", {
    name: "Tokyo, Japan",
    exact: true,
  });
  await expect(unavailable).toBeDisabled();
  await expect(unavailable).toHaveAccessibleDescription(
    "An internet connection is required to download location weather data.",
  );
  const reviewDir = process.env.REVIEW_SCREENSHOT_DIR;
  if (reviewDir) {
    await page.screenshot({
      path: `${reviewDir}/offline-custom-weather-${project.name}.png`,
    });
  }

  await weatherSearch.fill("Pittsburgh");
  await expect(
    page.getByRole("option", { name: "Pittsburgh, PA", exact: true }),
  ).toBeEnabled();
  await weatherSearch.fill("Zurich");
  const available = page.getByRole("option", {
    name: "Zurich, Switzerland",
    exact: true,
  });
  await expect(available).toBeEnabled();
  await available.click();
  await page
    .locator("#topbar")
    .getByRole("button", { name: "Start", exact: true })
    .click();
  const fleet = await openFleet(page);
  await expect(
    fleet.getByRole("list", { name: "Plants and storage" }),
  ).toBeVisible();

  await page.goto("/?dataCenters=1");
  // The direct-link screen can mount under the startup cover while the app is still inert.
  await expect(page.locator("#appStartup")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Explore data center growth" }),
  ).toBeVisible();
  const guidedSearch = page.getByRole("combobox", { name: "Select a city" });
  await guidedSearch.fill("Tokyo");
  await expect(
    page.getByRole("option", { name: "Tokyo, Japan", exact: true }),
  ).toBeDisabled();
  await guidedSearch.fill("Pittsburgh");
  await page
    .getByRole("option", { name: "Pittsburgh, PA", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Start exploring", exact: true }),
  ).toBeEnabled();
});

test("a cold offline launch restores a paid regional connection and rejects corrupt atlas bytes", async ({
  page,
  context,
}) => {
  await page.addInitScript(() => localStorage.setItem("audioEnabled", "false"));
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const pause = page.getByRole("button", { name: "pause", exact: true });
  await expect(pause).toBeVisible();
  if ((await pause.getAttribute("aria-pressed")) !== "true")
    await pause.click();
  const map = page.getByRole("region", { name: "Regional map workspace" });
  const before = (await readSavedGame(page))!;
  const site = regionalMapViews(before).find(
    ({ tile, route, owned }) =>
      // One tile keeps the purchase to a single receipt.
      route?.tileIds.length === 1 &&
      !owned &&
      !tile.city &&
      (regionalConnectionQuote(before, tile.id)?.price ?? Infinity) <=
        currentTick(before)!.cash,
  )!.tile;
  const connectionTarget = await selectTerritoryMapTile(page, site, map);
  await expect(connectionTarget).toHaveAttribute("data-owned", "false");
  const pickedId = site.id;
  const surface = page.locator(".tileWorkspaceSurface");
  const connect = surface.getByRole("button", { name: /^Connect \(/ });
  await expect(connect).toBeEnabled();
  await connect.click();
  const paid = (
    await waitForSavedGame(
      page,
      (game) =>
        game.regionalMapVersion === 5 && game.regionalConnections?.length === 1,
      "the v5 connection receipt is saved",
    )
  ).regionalConnections;
  const paidId = paid?.[0].tileId;
  if (!paidId) throw new Error("Expected a paid regional connection receipt");
  expect(paidId).toBe(pickedId);
  const ownedTile = map.locator(`[data-map-target="${paidId}"]`);
  await expect(ownedTile).toHaveAttribute("data-owned", "true");

  await expect
    .poll(async () =>
      page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
    )
    .toBe(true);
  await context.setOffline(true);
  await page.goto("/");
  const resume = page.getByRole("button", { name: "Continue", exact: true });
  await resume.click();
  await expect(map).toBeVisible();
  await expect(ownedTile).toHaveAttribute("data-owned", "true");
  const resumed = await waitForSavedGame(
    page,
    (game) => game.regionalConnections?.at(0)?.tileId === paid?.[0].tileId,
    "the cold offline game restores the same paid connection",
  );
  expect(resumed.regionalConnections).toEqual(paid);

  const replaced = await page.evaluate(async () => {
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      const atlas = (await cache.keys()).find(
        ({ url }) =>
          new URL(url).pathname === "/data/physical-solo-water-v5.json",
      );
      if (!atlas) continue;
      // This is valid atlas-shaped JSON with an incorrect build hash.
      await cache.put(
        atlas,
        Response.json({
          version: 1,
          radius: 19,
          regions: { SF: [37.8, -122.4, "1"] },
        }),
      );
      return true;
    }
    return false;
  });
  expect(replaced).toBe(true);
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText(
    "couldn't finish loading",
  );
  await expect(resume).toHaveCount(0);

  await context.setOffline(false);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(resume).toBeVisible();
});
