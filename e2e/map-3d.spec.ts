import type { Locator, Page, TestInfo } from "@playwright/test";
import { expect, test } from "./fixtures";
import { pauseBrowserClock } from "./browser-clock";
import type { MapCanvas, RGB } from "../src/components/base/territory-3d/Types";
import { PALETTE } from "../src/components/base/territory-3d/Palette";
import { readCanopyResponse } from "./map-canopy-shader";
import type { GameType, TerrainType, TerritoryTileId } from "../src/Types";
import {
  closeTileSurface,
  openFacilityInspectorDetails,
  openFleet,
  readTerritoryMapCamera,
  openMapProjectCatalogue,
  returnToTerritoryMap,
  selectRegionalMapFacility,
  setMapProjectCapacity,
  showMapFacilityStatus,
} from "./layout";
import { reviewScreenshot } from "./review-screenshot";
import { getBuildFacilityQuote } from "../src/data/Facilities";
import gameReducer, { buildFacility } from "../src/reducers/Game";
import {
  HEX_HEIGHT,
  HEX_NEIGHBORS,
  tileFootprintMask,
} from "../src/components/base/TerritoryHexGeometry";
import { SceneBuilder } from "../src/components/base/territory-3d/SceneBuilder";
import { getStructureModel } from "../src/components/base/territory-3d/StructureModels";
import {
  regionalMapViews,
  regionalProjectSites,
} from "../src/helpers/RegionalMap";
import { TERRAIN_LABELS } from "../src/data/TerrainLabels";
import { getTerrainModel } from "../src/components/base/territory-3d/TerrainModels";
import { swapOilForGasCombinedCycle } from "./gas-fixture";
import { editSavedGame, readSavedGame } from "./save-fixture";
import { YEARS_PER_TICK } from "../src/Constants";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../src/helpers/DateTime";
import { reservoirCapacityAt } from "../src/helpers/Hydro";
import { currentTick } from "../src/helpers/GameSelectors";
import { COLD_DEFINITION_ID, HAIL_DEFINITION_ID } from "../src/helpers/Hazards";
import { loadSimData } from "../src/testing/SimData";
import {
  projectCatalogue,
  projectSiteQuote,
  selectProject,
} from "../src/helpers/ProjectBuild";
import { formatPurchasePrice } from "../src/helpers/Format";
import {
  projectPoint,
  tilePosition3D,
} from "../src/components/base/territory-3d/Projection";

/** Burlington stands at the origin of the regional board, whatever the run's seed. */
const HOME_CITY = "frontier:0:0" as TerritoryTileId;

/** Every browser run pins the seed: the regional board places towns and plants from it. */
const pinSeed = () => {
  Math.random = () => 0.25;
};

const hexDistance = (
  a: { q: number; r: number },
  b: { q: number; r: number },
) =>
  Math.max(
    Math.abs(a.q - b.q),
    Math.abs(a.r - b.r),
    Math.abs(a.q + a.r - b.q - b.r),
  );

/** Vacant land Burlington has already wired, where a regional Wind or Solar project can stand. */
const connectedSites = (game: GameType, name: "Wind" | "Solar" = "Wind") =>
  regionalProjectSites(regionalMapViews(game), {
    name,
    fuel: name === "Solar" ? "Sun" : name,
  });

/** The board tile an opening-fleet plant stands on: the board places it, the save does not. */
const plantTile = (game: GameType, facilityId: number) =>
  regionalMapViews(game).find(
    ({ operatingFacility }) => operatingFacility?.id === facilityId,
  )!.tile;

test("hydro details omit the site name in Fleet and on the map", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?scenario=108");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const fleet = await openFleet(page);
  const hydro = fleet.locator(".facilityRow").filter({ hasText: "Hydro" });
  await hydro.locator(".facilityDisclosure").click();
  const fleetDetails = hydro.locator(".facilityDetails");
  await expect(
    fleetDetails.getByRole("region", { name: "Operation" }),
  ).toBeVisible();
  await expect(fleetDetails).not.toContainText(/Site:|AZUTAN 2/i);

  await page.getByRole("button", { name: "Close Fleet", exact: true }).click();
  const map = page.getByRole("region", { name: "Regional map workspace" });
  await selectRegionalMapFacility(map, "Hydro");
  const inspector = page.getByRole("dialog", { name: "Hydro", exact: true });
  await openFacilityInspectorDetails(inspector);
  const mapDetails = inspector.locator(".facilityDetails");
  await expect(
    mapDetails.getByRole("region", { name: "Operation" }),
  ).toBeVisible();
  await expect(mapDetails).not.toContainText(/Site:|AZUTAN 2/i);
  await reviewScreenshot(inspector, {
    path: info.outputPath("hydro-map-details.png"),
    animations: "disabled",
    scale: "css",
  });
});

async function startPausedMap(
  page: Page,
  theme?: "light" | "dark",
  renderer: "ready" | "unavailable" | "loading" = "ready",
  scenarioId = 116,
) {
  await page.addInitScript(pinSeed);
  if (theme)
    await page.addInitScript((mode) => {
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
  await page.goto(`/?scenario=${scenarioId}`);
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const pause = page.getByRole("button", { name: "pause", exact: true });
  await expect(pause).toBeVisible();
  if ((await pause.getAttribute("aria-pressed")) !== "true")
    await pause.click();
  const map = await returnToTerritoryMap(page);
  const canvas = map.locator("canvas.territory3DCanvas");
  await expect(
    renderer === "loading" ? map.locator(".territoryMap") : canvas,
  ).toHaveAttribute("data-renderer", renderer);
  return { map, canvas };
}

async function readyDiagnostics(canvas: Locator, scene = false) {
  const read = () =>
    canvas.evaluate(
      (element: MapCanvas, includeScene) =>
        element.map3DDiagnostics?.(includeScene),
      scene,
    );
  let diagnostics: Awaited<ReturnType<typeof read>>;
  await expect
    .poll(async () => {
      diagnostics = await read();
      return diagnostics?.drawCalls ?? 0;
    })
    .toBeGreaterThan(5);
  return diagnostics!;
}

async function ohioWidth(canvas: Locator) {
  const { scene } = await readyDiagnostics(canvas, true);
  const key = scene?.find(({ id }) => id === "terrain:frontier:0:0")?.modelKey;
  const widths = key?.match(/:widths:(\d+)/);
  return widths && Number(widths[1]) & 3;
}

test("Pittsburgh repairs a corrupt cached survey and reuses it on reload", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  const survey = await page.evaluate(async () => {
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      const file = (await cache.keys()).find(({ url }) =>
        /\/RiverWidths\.[a-f0-9]+\.bin$/.test(url),
      );
      if (!file) continue;
      const size = (await (await cache.match(file))!.arrayBuffer()).byteLength;
      await cache.put(file, new Response(null, { status: 200 }));
      return { url: file.url, size };
    }
    throw new Error("Missing prewarmed survey");
  });
  expect(survey.size).toBeGreaterThan(0);
  let transfers = 0;
  context.on("request", (request) => {
    if (request.serviceWorker() && request.url() === survey.url) transfers++;
  });
  const { canvas } = await startPausedMap(page, "dark", "ready", 103);
  expect(
    await page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
  ).toBe(true);
  await test.step("Ohio recovers its surveyed width", async () => {
    await expect.poll(() => ohioWidth(canvas)).toBe(3);
    await test.info().attach("repair-proof:Ohio recovers its surveyed width", {
      body: "passed",
      contentType: "text/plain",
    });
  });
  await expect
    .poll(() =>
      page.evaluate(
        async (url) =>
          (await (await caches.match(url))!.arrayBuffer()).byteLength,
        survey.url,
      ),
    )
    .toBe(survey.size);
  expect(transfers).toBe(1);
  await page.reload();
  expect(
    await page.evaluate(
      async (url) => (await (await fetch(url)).arrayBuffer()).byteLength,
      survey.url,
    ),
  ).toBe(survey.size);
  expect(transfers).toBe(1);
});

test("Pittsburgh recovers the Ohio on the mounted map after a failed survey fetch", async ({
  page,
}) => {
  // Intercept the page fetch even when the service worker prewarmed the asset.
  await page.addInitScript(() => {
    const original = window.fetch;
    let requests = 0;
    const restored = new Promise<void>((resolve) =>
      window.addEventListener("restore-survey", () => resolve(), {
        once: true,
      }),
    );
    window.fetch = async (input, init) => {
      if (String(input).includes("RiverWidths")) {
        document.documentElement.dataset.surveyRequests = String(++requests);
        if (requests === 1) return new Response(null, { status: 503 });
        await restored;
      }
      return original(input, init);
    };
  });
  const { canvas } = await startPausedMap(page, "dark", "ready", 103);
  const ohio = () => ohioWidth(canvas);
  await expect.poll(ohio).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event("restore-survey")));
  await expect.poll(ohio, { timeout: 10000 }).toBe(3);
  await expect(page.locator("html")).toHaveAttribute(
    "data-survey-requests",
    "2",
  );
});

test("Lake Champlain follows its Hydro reservoir across tile joins after resume", async ({
  page,
}) => {
  await startPausedMap(page, "light");
  const lakeTiles = ["-1:0", "0:0", "-1:1", "-2:2"].map(
    (coordinate) => `terrain:frontier:${coordinate}`,
  );
  const damTile = "terrain:frontier:0:-1";

  async function resumeAtFill(fraction: number) {
    await editSavedGame(page, ({ game }) => {
      const hydro = game.facilities.find(
        (facility) => facility.fuel === "Hydro",
      );
      if (!hydro?.reservoirCapacityWh)
        throw new Error("Expected Burlington's reservoir");
      hydro.reservoirWh =
        reservoirCapacityAt(hydro, game.date.minute) * fraction;
      game.speed = "PAUSED";
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const map = await returnToTerritoryMap(page);
    const canvas = map.locator("canvas.territory3DCanvas");
    await expect(canvas).toHaveAttribute("data-renderer", "ready");
    const { scene } = await readyDiagnostics(canvas, true);
    const waterHeights = (id: string) =>
      scene!.find((item) => item.id === id)?.waterSurfaceY;
    const height = waterHeights(lakeTiles[0])?.[0];
    expect(height).toBeDefined();
    for (const lake of lakeTiles) expect(waterHeights(lake)).toEqual([height]);
    expect(waterHeights(damTile)).toContain(height);
    return height!;
  }

  const dry = await resumeAtFill(0.05);
  const full = await resumeAtFill(0.95);
  expect(full - dry).toBeGreaterThan(0.05);
});

test("high quality graphics changes the live map and restores the saved choice", async ({
  page,
  isMobile,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    Math.random = () => 0.25;
    if (localStorage.getItem("highQualityGraphics") === null)
      localStorage.setItem("highQualityGraphics", "false");
  });
  const { map, canvas } = await startPausedMap(page);
  const viewport = map.locator(".territoryMapViewport");
  const openingCamera = await readTerritoryMapCamera(viewport);
  if (!isMobile) {
    const bounds = (await viewport.boundingBox())!;
    await page.mouse.move(
      bounds.x + bounds.width / 2 + 90,
      bounds.y + bounds.height / 2 + 60,
    );
    // Zoom around a point away from center to change the zoom and world position.
    await page.mouse.wheel(0, -180);
    await expect
      .poll(async () => (await readTerritoryMapCamera(viewport)).scale)
      .toBeGreaterThan(openingCamera.scale);
  }
  const camera = await readTerritoryMapCamera(viewport);
  const standard = await readyDiagnostics(canvas, true);
  expect(standard.graphicsQuality).toBe("standard");
  const samples = () =>
    canvas.evaluate((element: HTMLCanvasElement) => {
      const gl = element.getContext("webgl2")!;
      return gl.getParameter(gl.SAMPLES) as number;
    });
  expect(await samples()).toBe(0);
  // High smooths edges on a GPU. A software rasterizer, as on hosted CI, skips
  // multisampling because it costs more than the rest of the frame.
  const software = await canvas.evaluate((element: HTMLCanvasElement) => {
    const gl = element.getContext("webgl2")!;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    return (
      !!info &&
      /swiftshader|llvmpipe|softpipe|lavapipe|microsoft basic render/i.test(
        String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)),
      )
    );
  });
  const expectHighSmoothing = async () =>
    expect((await samples()) > 0).toBe(!software);
  // A town on dry ground. Burlington's lake bank moves its wire ends a hair with shore detail.
  const standardCity = standard.scene!.find(
    ({ modelKey }) =>
      modelKey.startsWith("structure:city-") &&
      !modelKey.includes(":riverbank:"),
  )!;
  expect(standardCity).toBeDefined();
  const cityId = standardCity.id;

  const openGraphics = async () => {
    const menu = page.locator("#appbar:visible").getByRole("button", {
      name: "menu",
      exact: true,
    });
    await menu.click();
    await page
      .getByRole("dialog", { name: "Game menu" })
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    return page.getByRole("group", { name: "Graphics quality" });
  };
  const back = () =>
    page.getByRole("button", { name: "Back", exact: true }).click();

  const graphics = await openGraphics();
  const low = graphics.getByRole("button", { name: "Fast", exact: true });
  const highButton = graphics.getByRole("button", {
    name: "Beautiful",
    exact: true,
  });
  await expect(low).toHaveAttribute("aria-pressed", "true");
  await highButton.click();
  await expect(highButton).toHaveAttribute("aria-pressed", "true");
  await back();
  await expect
    .poll(async () => (await readyDiagnostics(canvas)).graphicsQuality)
    .toBe("high");
  expect(await readTerritoryMapCamera(viewport)).toEqual(camera);
  const high = await readyDiagnostics(canvas, true);
  await expectHighSmoothing();
  expect(high.motionAllowed).toBe(false);
  const detailedCity = high.scene!.find(({ id }) => id === cityId)!;
  expect(detailedCity.triangles).toBeGreaterThan(standardCity.triangles);
  expect(detailedCity.terminals).toEqual(standardCity.terminals);

  await openGraphics();
  await back();
  await readyDiagnostics(canvas);
  expect(await readTerritoryMapCamera(viewport)).toEqual(camera);

  await page.goto("/");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await returnToTerritoryMap(page);
  await expect
    .poll(async () => (await readyDiagnostics(canvas)).graphicsQuality)
    .toBe("high");
  await expectHighSmoothing();

  const savedGraphics = await openGraphics();
  await expect(
    savedGraphics.getByRole("button", { name: "Beautiful", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await savedGraphics
    .getByRole("button", { name: "Fast", exact: true })
    .click();
  await back();
  await expect
    .poll(async () => (await readyDiagnostics(canvas)).graphicsQuality)
    .toBe("standard");
  const restored = await readyDiagnostics(canvas, true);
  expect(await samples()).toBe(0);
  expect(restored.scene!.find(({ id }) => id === cityId)).toEqual(standardCity);
});

test("high quality drought changes the needles and preserves the bark", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() =>
    localStorage.setItem("highQualityGraphics", "true"),
  );
  const { canvas } = await startPausedMap(page);
  expect((await readyDiagnostics(canvas)).graphicsQuality).toBe("high");

  const canopy = getTerrainModel("forest", {
    graphicsQuality: "high",
  }).parts.find(({ material }) => material === "forest-canopy")!;
  const bark = PALETTE.timber.map(Math.fround).join(",");
  const needles = new Map<string, RGB>();
  const colors = canopy.mesh.colors;
  for (let index = 0; index < colors.length; index += 3) {
    const rgb: RGB = [colors[index], colors[index + 1], colors[index + 2]];
    const key = rgb.join(",");
    if (key !== bark) needles.set(key, rgb);
  }
  expect(needles.size).toBeGreaterThanOrEqual(3);

  const {
    center,
    translated,
    baked,
    drought: [barkDelta, ...needleDeltas],
  } = await readCanopyResponse(canvas, [PALETTE.timber, ...needles.values()]);
  expect(center).toBe(0);
  expect(baked).toBeGreaterThan(center);
  expect(translated).toBeCloseTo(baked, 5);
  expect(barkDelta).toBeLessThan(0.001);
  expect(Math.min(...needleDeltas)).toBeGreaterThan(0.05);
});

test("high quality mountain shadows soften where the terrain reaches grade", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() =>
    localStorage.setItem("highQualityGraphics", "true"),
  );
  const { canvas } = await startPausedMap(page);
  expect((await readyDiagnostics(canvas)).graphicsQuality).toBe("high");

  const { shadows, soil } = await canvas.evaluate((element: MapCanvas) => {
    const map = element.getContext("webgl2")!;
    const painted = map.getParameter(map.CURRENT_PROGRAM) as WebGLProgram;
    const fragment = map
      .getAttachedShaders(painted)
      ?.find(
        (shader) =>
          map.getShaderParameter(shader, map.SHADER_TYPE) ===
          map.FRAGMENT_SHADER,
      );
    const source = fragment && map.getShaderSource(fragment);
    if (!source) throw new Error("Cannot read the painted map shader");

    // Sample the live fragment shader at fixed surface coordinates in
    // a separate context, independent of the map camera and rasterization.
    const gl = new OffscreenCanvas(1, 1).getContext("webgl2", {
      antialias: false,
    })!;
    const program = gl.createProgram()!;
    const vertex = gl.createShader(gl.VERTEX_SHADER)!;
    const shader = gl.createShader(gl.FRAGMENT_SHADER)!;
    gl.shaderSource(
      vertex,
      `#version 300 es
        uniform vec4 uSample;
        out vec3 vNormal, vColor, vSurfacePosition;
        out vec4 vStyle;
        flat out vec4 vMaterial;
        out vec2 vLocal, vTailwater;
        void main() {
          gl_Position = vec4(0.0, 0.0, 0.0, 1.0);
          gl_PointSize = 1.0;
          vNormal = vec3(0.0, 1.0, 0.0);
          vColor = vec3(0.72, 0.85, 0.76);
          vSurfacePosition = vec3(uSample.z, uSample.x, uSample.w);
          vStyle = vec4(0.0, 1.0, 0.0, 1.0);
          vMaterial = vec4(0.0, 1.0, uSample.y, 0.0);
          vLocal = vec2(0.0);
          vTailwater = vec2(0.0);
        }`,
    );
    gl.shaderSource(shader, source);
    try {
      for (const part of [vertex, shader]) {
        gl.compileShader(part);
        if (!gl.getShaderParameter(part, gl.COMPILE_STATUS))
          throw new Error(
            gl.getShaderInfoLog(part) || "Map probe shader rejected",
          );
        gl.attachShader(program, part);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS))
        throw new Error(
          gl.getProgramInfoLog(program) || "Map probe link failed",
        );
      gl.useProgram(program);
      const shadow = gl.getUniformLocation(program, "uShadow");
      gl.uniform1i(shadow, 1);
      gl.uniform1f(gl.getUniformLocation(program, "uAmbient"), 0.53);
      gl.uniform3f(gl.getUniformLocation(program, "uLight"), 0, 1, 0);
      gl.uniform3f(gl.getUniformLocation(program, "uLightColor"), 1, 1, 1);
      gl.uniform1f(gl.getUniformLocation(program, "uShadowAlpha"), 0.25);
      const surface = gl.getUniformLocation(program, "uSample");
      const pixel = new Uint8Array(4);
      const shade = (height: number, material: number, x = 0, z = 0) => {
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform4f(surface, height, material, x, z);
        gl.drawArrays(gl.POINTS, 0, 1);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        if (gl.getError() !== gl.NO_ERROR)
          throw new Error("Could not sample the painted terrain");
        return Array.from(pixel);
      };
      const shadows = [
        shade(0.003, 3),
        shade(0.032, 3),
        shade(0.3, 3),
        shade(0.003, 15),
      ].map((rgba) => rgba[3]);
      gl.uniform1i(shadow, 0);
      const soil = [0.13, 0.61, 1.02].map((x) =>
        [14, 13, 10].map((material) => shade(0, material, x, 0.82)),
      );
      return { shadows, soil };
    } finally {
      gl.deleteProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(shader);
    }
  });
  const [apron, slope, peak, facility] = shadows;
  expect(apron).toBe(0);
  expect(slope).toBeGreaterThan(apron);
  expect(slope).toBeLessThan(peak);
  expect(peak).toBeGreaterThan(55);
  expect(facility).toBe(peak);
  for (const [meadow, waterBank, hill] of soil) {
    expect(waterBank, "the same ground grain reaches the water bank").toEqual(
      meadow,
    );
    expect(hill, "the same ground grain continues uphill").toEqual(meadow);
  }
  expect(
    new Set(soil.map(([meadow]) => meadow.join(","))).size,
  ).toBeGreaterThan(1);
});

test.describe(() => {
  async function startCity(city: Page, scenarioId: number) {
    await city.emulateMedia({ reducedMotion: "reduce" });
    await city.addInitScript(() => {
      // The initial scenario only creates a paused save. Every sampled
      // Continue load starts at the root and renders in high quality.
      const creatingSave = new URLSearchParams(location.search).has("scenario");
      localStorage.setItem(
        "highQualityGraphics",
        creatingSave ? "false" : "true",
      );
    });
    await startPausedMap(city, "dark", "ready", scenarioId);
  }

  async function resumeAt(
    page: Page,
    info: TestInfo,
    minute: number,
    served: number,
  ) {
    // Project the edited board against the resumed scene. Reading it back
    // would trigger another pagehide save after every Continue.
    const board = await editSavedGame(page, ({ game }) => {
      game.date = getDateFromMinute(minute, game.startingYear);
      game.speed = "PAUSED";
      const tick = currentTick(game)!;
      tick.supplyW = tick.demandW * served;
      // Keep Valley's forecast warning visible by declining optional spot purchases.
      if (game.scenarioId === 116) game.transmission!.buyingRule = "NONE";
      return game;
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const map = await returnToTerritoryMap(page);
    const canvas = map.locator("canvas.territory3DCanvas");
    await expect(canvas).toHaveAttribute("data-renderer", "ready");
    // The seeded Valley forecast changes the header height after first paint.
    // Measure all three service states with the same map height.
    if (board.scenarioId === 116) {
      await expect(page.locator("#appbar .gridStatusFuture")).toBeVisible();
    }
    const { scene, graphicsQuality } = await readyDiagnostics(canvas, true);
    expect(graphicsQuality).toBe("high");
    const { width, height } = (await canvas.boundingBox())!;
    const camera = await readTerritoryMapCamera(
      map.locator(".territoryMapViewport"),
    );
    const frame = {
      width,
      height,
      cameraX: camera.x,
      cameraY: camera.y,
      scale: camera.scale,
    };
    const views = regionalMapViews(board);
    const home = views.find(({ owned, tile }) => owned && tile.city)!.tile;
    // The nearest competitor town keeps its own lights, whatever the home city's service.
    const rival = views
      .filter(
        ({ owned, tile, acquisitionId }) =>
          !owned && tile.city && acquisitionId,
      )
      .sort(
        (a, b) => hexDistance(a.tile, home) - hexDistance(b.tile, home),
      )[0]?.tile;
    const cities = [home, rival ?? home].map(({ id: city }) => {
      const { min, max } = scene!.find(({ id }) => id === `structure:${city}`)!;
      const topLeft = projectPoint([min[0], max[1], min[2]], frame);
      const bottomRight = projectPoint([max[0], min[1], max[2]], frame);
      return {
        left: Math.max(0, Math.floor(topLeft.x)),
        top: Math.max(0, Math.floor(topLeft.y)),
        right: Math.min(width, Math.ceil(bottomRight.x)),
        bottom: Math.min(height, Math.ceil(bottomRight.y)),
      };
    });
    // Sample city lights before the illustrated weather is composited over
    // the WebGL scene. Keep the paused animations at their current phase.
    const capture = () =>
      canvas.screenshot({
        scale: "css",
        animations: "allow",
        style: ".territoryMapWeather { visibility: hidden; }",
      });
    const screenshot =
      served === 0
        ? await test.step("map capture preserves the paused cloud layer", async () => {
            const readCloudTransform = () =>
              map
                .locator(".mapWeatherClouds")
                .evaluate((layer) => getComputedStyle(layer).transform);
            const before = await readCloudTransform();
            const png = await capture();
            expect(await readCloudTransform()).toBe(before);
            await info.attach(
              "repair-proof:map capture preserves the paused cloud layer",
              { body: "passed", contentType: "text/plain" },
            );
            return png;
          })
        : await capture();
    return canvas.evaluate(
      async (element: HTMLCanvasElement, { base64, cities }) => {
        const png = Uint8Array.from(atob(base64), (byte) => byte.charCodeAt(0));
        const bitmap = await createImageBitmap(
          new Blob([png], { type: "image/png" }),
        );
        const { width, height } = bitmap;
        const context = new OffscreenCanvas(width, height).getContext("2d")!;
        context.drawImage(bitmap, 0, 0);
        bitmap.close();
        const pixels = context.getImageData(0, 0, width, height).data;
        let brightness = 0;
        for (let i = 0; i < pixels.length; i += 4)
          brightness += (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
        const [owned, neighbor] = cities.map(({ left, top, right, bottom }) => {
          let warm = 0;
          let sumY = 0;
          for (let y = top; y < bottom; y++) {
            for (let x = left; x < right; x++) {
              const i = (y * width + x) * 4;
              const r = pixels[i],
                g = pixels[i + 1],
                b = pixels[i + 2];
              // Bright amber panes remain distinct even through the neighbor's fog.
              if (r > 120 && r - g > 12 && g - b > 25) {
                warm++;
                sumY += y;
              }
            }
          }
          return { warm, sumY };
        });
        // Read the WebGL backdrop separately from the overlaid weather illustration.
        const gl = element.getContext("webgl2")!;
        const [red, green, blue] = gl.getParameter(
          gl.COLOR_CLEAR_VALUE,
        ) as Float32Array;
        const backdrop = red + green + blue;
        return {
          owned: owned.warm,
          ownedMeanY: owned.warm ? owned.sumY / owned.warm : 0,
          neighbor: neighbor.warm,
          backdrop,
          brightness: brightness / (width * height),
        };
      },
      { base64: screenshot.toString("base64"), cities },
    );
  }

  test("city windows fill from the bottom as service returns at night in dark", async ({
    page,
  }, info) => {
    // San Francisco has space to show the home city's floors on dry ground.
    await startCity(page, 100);
    const daytime = await resumeAt(page, info, 720, 1);
    const dark = await resumeAt(page, info, 0, 0);
    const partial = await resumeAt(page, info, 0, 0.5);
    await reviewScreenshot(page, {
      path: info.outputPath("partial-service.png"),
      animations: "disabled",
    });
    const restored = await resumeAt(page, info, 0, 1);
    await reviewScreenshot(page, {
      path: info.outputPath("full-service.png"),
      animations: "disabled",
    });

    expect(dark.brightness).toBeLessThan(daytime.brightness * 0.65);
    expect(dark.backdrop).toBeLessThan(daytime.backdrop);
    expect(restored.owned).toBeGreaterThan(dark.owned + 12);
    const proportion =
      (partial.owned - dark.owned) / (restored.owned - dark.owned);
    expect(proportion).toBeGreaterThan(0.25);
    expect(proportion).toBeLessThan(0.75);
    // Higher floors light up on recovery, pulling the center of the glow up.
    expect(partial.ownedMeanY).toBeGreaterThan(restored.ownedMeanY);
  });

  test("neighboring city windows stay lit as home service returns at night in dark", async ({
    page,
  }, info) => {
    await startCity(page, 116);
    const rivalDark = await resumeAt(page, info, 0, 0);
    const rivalPartial = await resumeAt(page, info, 0, 0.5);
    const rivalRestored = await resumeAt(page, info, 0, 1);

    expect(rivalDark.neighbor).toBeGreaterThan(0);
    expect(rivalPartial.neighbor).toBe(rivalDark.neighbor);
    expect(rivalRestored.neighbor).toBe(rivalDark.neighbor);
  });
});

test("Valley town growth survives resume and adds buildings to the map", async ({
  page,
}, info) => {
  const capitalId = HOME_CITY;
  await startPausedMap(page, "light");
  // The board draws Burlington at the size its customers give it.
  const { size } = regionalMapViews((await readSavedGame(page))!).find(
    ({ tile }) => tile.id === capitalId,
  )!.tile.city!;
  async function resumeTown(years: number) {
    await editSavedGame(page, (save) => {
      const game = save.game;
      // Advance the presentation year while keeping the same local time and accounting month.
      game.date = {
        ...getDateFromMinute(720, game.startingYear),
        year: game.startingYear + years,
      };
      game.speed = "PAUSED";
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const map = await returnToTerritoryMap(page);
    const canvas = map.locator("canvas.territory3DCanvas");
    await expect(canvas).toHaveAttribute("data-renderer", "ready");
    const capital = map.locator(`[data-map-target="${capitalId}"]`);
    const diagnostics = await readyDiagnostics(canvas, true);
    const city = diagnostics.scene!.find(
      ({ id }) => id === `structure:${capitalId}`,
    );
    return { map, city, capital };
  }

  const opening = await resumeTown(0);
  // Burlington sits on a lake bank, which fits the same city model to the dry ground.
  expect(opening.city?.modelKey).toMatch(
    new RegExp(`^structure:city-${size}(:riverbank:|$)`),
  );
  await expect(opening.capital).not.toHaveAccessibleDescription(
    /New buildings/,
  );
  await reviewScreenshot(opening.map.locator(".territoryMapViewport"), {
    path: info.outputPath("burlington-opening.png"),
  });

  const grown = await resumeTown(19);
  expect(grown.city?.modelKey).toMatch(
    new RegExp(`^structure:city-${size}:residential-commercial`),
  );
  expect(grown.city?.triangles).toBeGreaterThan(opening.city!.triangles);
  await expect(grown.capital).toHaveAccessibleDescription(
    /New buildings: homes, shops/,
  );
  await reviewScreenshot(grown.map.locator(".territoryMapViewport"), {
    path: info.outputPath("burlington-grown.png"),
  });
});

test("mobile map tools leave even gutters around the live terrain", async ({
  page,
}, info) => {
  test.skip(!info.project.use.hasTouch, "Requires the compact touch map");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { canvas } = await startPausedMap(page);
  const dock = page.locator("#navfooter");
  const stage = page.locator(".gameStage");

  for (const name of ["Insights", "Events", "Programs"]) {
    await (name === "Events" ? page.locator("#appbar") : dock)
      .getByRole("button", { name, exact: true })
      .click();
    const panel = page.getByRole("region", { name, exact: true });
    await expect(panel).toBeVisible();
    await expect(canvas).toHaveAttribute("data-renderer", "ready");
    const [tool, terrain, actions] = await Promise.all([
      panel.boundingBox(),
      stage.boundingBox(),
      dock.boundingBox(),
    ]);
    const left = tool!.x - terrain!.x;
    const right = terrain!.x + terrain!.width - (tool!.x + tool!.width);
    expect(left).toBeCloseTo(right);
    expect(left).toBeGreaterThanOrEqual(4);
    expect(left).toBeLessThanOrEqual(12);
    expect(tool!.y - terrain!.y).toBeGreaterThanOrEqual(4);
    expect(actions!.y - (tool!.y + tool!.height)).toBeGreaterThanOrEqual(4);
  }
});

test("mobile map tools slide in and out and share the Build header", async ({
  page,
}, info) => {
  test.skip(!info.project.use.hasTouch, "Requires the compact touch map");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await startPausedMap(page);
  const dock = page.locator("#navfooter");
  const programs = dock.getByRole("button", { name: "Programs", exact: true });
  const panel = page.getByRole("region", { name: "Programs", exact: true });
  // Capture the browser's keyframes before a busy renderer can skip the slide's
  // frames and clear the animation before transitionstart is delivered.
  const slides = await page.locator(".gameToolTray").evaluateHandle((tray) => {
    const offsets: { from: number; to: number }[] = [];
    const recorded = new WeakSet<Animation>();
    const yOffset = (translate: unknown) => {
      if (translate === "none") return 0;
      if (typeof translate !== "string") return Number.NaN;
      const [, y = "0"] = translate.split(" ");
      return Number.parseFloat(y);
    };
    const observer = new MutationObserver(() => {
      const wrapper = tray.querySelector("#tool-PROGRAMS")?.parentElement;
      const slide = wrapper
        ?.getAnimations()
        .find(
          (animation) =>
            animation instanceof CSSTransition &&
            animation.transitionProperty === "translate",
        );
      if (!(slide?.effect instanceof KeyframeEffect) || recorded.has(slide))
        return;
      const [first, last] = slide.effect.getKeyframes();
      recorded.add(slide);
      offsets.push({
        from: yOffset(first.translate),
        to: yOffset(last.translate),
      });
    });
    observer.observe(tray, {
      subtree: true,
      attributeFilter: ["class"],
    });
    return offsets;
  });
  await programs.click();
  await expect.poll(async () => (await slides.jsonValue()).length).toBe(1);
  const [entry] = await slides.jsonValue();
  expect(entry.from).toBeGreaterThan(0);
  expect(entry.to).toBe(0);
  await expect(panel.locator("..")).toHaveCSS("translate", "none");
  await expect(panel.locator("..")).toHaveCSS("transform", "none");
  const programsHeader = panel.locator(":scope > header");
  const headerStyle = (header: Locator) =>
    header.evaluate((element) => {
      const style = getComputedStyle(element);
      return [
        element.className,
        style.height,
        style.backgroundColor,
        style.padding,
      ];
    });
  const expectedHeader = await headerStyle(programsHeader);
  await programs.click();
  await expect(panel).toHaveCount(0);
  await expect(programs).toBeFocused();
  await expect.poll(async () => (await slides.jsonValue()).length).toBe(2);
  const [, exit] = await slides.jsonValue();
  expect(exit.from).toBe(0);
  expect(exit.to).toBeGreaterThan(0);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await programs.click();
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Close Programs" }).click();
  await expect(page.locator("#tool-PROGRAMS")).toHaveCount(0);
  expect(await slides.jsonValue()).toHaveLength(2);
  await slides.dispose();

  const build = await openMapProjectCatalogue(page);
  await expect(
    build.getByRole("tab", { name: "Generators", exact: true }),
  ).toBeVisible();
  expect(await headerStyle(build.locator(":scope > header"))).toEqual(
    expectedHeader,
  );

  await page.emulateMedia({ reducedMotion: "no-preference" });
  const buildTrigger = dock.getByRole("button", { name: "Build", exact: true });
  // Reopen as soon as the browser creates the exit transition, while the same
  // panel is still mounted and its controls are inert.
  const reopen = await buildTrigger.evaluateHandle((button) => {
    if (!(button instanceof HTMLButtonElement))
      throw new Error("Expected the Build dock button");
    const project = document.getElementById("tool-BUILD_GENERATORS")!;
    const wrapper = project.parentElement!;
    const result = { project, reopened: false };
    const observer = new MutationObserver(() => {
      const sliding = wrapper
        .getAnimations()
        .some(
          (animation) =>
            animation instanceof CSSTransition &&
            animation.transitionProperty === "translate",
        );
      if (!wrapper.inert || !sliding) return;
      observer.disconnect();
      button.click();
      result.reopened = true;
    });
    observer.observe(wrapper, { attributeFilter: ["class", "inert"] });
    button.click();
    return result;
  });
  await expect
    .poll(() => reopen.evaluate(({ reopened }) => reopened))
    .toBe(true);
  await expect(
    build.getByRole("heading", { name: "Build", exact: true }),
  ).toBeFocused();
  expect(
    await reopen.evaluate(
      ({ project }) => document.getElementById(project.id) === project,
    ),
  ).toBe(true);
  await reopen.dispose();
});

for (const theme of ["dark"] as const) {
  test(`renders real 3D and recovers a lost context · ${theme}`, async ({
    page,
  }, info) => {
    const { map, canvas } = await startPausedMap(page, theme);
    const before = await readyDiagnostics(canvas, true);
    expect(before.triangles).toBeGreaterThan(100);
    expect(before.instanceCount).toBeGreaterThan(10);
    const border = before.scene?.find(({ id }) => id === "border:ownership");
    expect(border?.triangles).toBeGreaterThan(0);
    await expect(
      map.getByRole("button", { name: "Build", exact: true }),
    ).toHaveCount(0);
    const capital = map.locator(`[data-map-target="${HOME_CITY}"]`);
    await expect(
      capital.getByText("Burlington", { exact: true }),
    ).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".gridStatusButton:visible")).toContainText(
      /Supply.*Demand.*\d[kMGT]?W (reserve|short)/,
    );
    await reviewScreenshot(map, {
      path: info.outputPath(`map-3d-${theme}.png`),
    });
    const contextLoss = await canvas.evaluateHandle((element: MapCanvas) => {
      const gl = element.getContext("webgl2")!;
      const loss = gl.getExtension("WEBGL_lose_context");
      if (!loss)
        throw new Error("Context-loss extension unavailable in test browser");
      loss.loseContext();
      return loss;
    });
    await expect(canvas).toHaveAttribute("data-renderer", "lost");
    const graphicsStatus = map.getByText("3D graphics disconnected.", {
      exact: false,
    });
    await expect(graphicsStatus).toBeVisible();
    await capital.focus();
    await expect(capital).toHaveAttribute("aria-pressed", "true");
    const viewport = map.getByRole("region", {
      name: "Regional map",
      exact: true,
    });
    await expect(
      viewport.locator(".territoryTileTarget").first(),
    ).toBeAttached();
    const noticeBounds = (await graphicsStatus.boundingBox())!;
    const viewportBounds = (await viewport.boundingBox())!;
    expect(noticeBounds.y + noticeBounds.height).toBeLessThanOrEqual(
      viewportBounds.y,
    );
    await contextLoss.evaluate((loss) => loss.restoreContext());
    await expect(canvas).toHaveAttribute("data-renderer", "ready");
    await expect(graphicsStatus).toHaveCount(0);
    await expect(capital.locator(".territoryTileHitArea")).toHaveCSS(
      "pointer-events",
      "auto",
    );
    const after = await readyDiagnostics(canvas);
    expect(after.frames).toBeGreaterThan(before.frames);
    expect(after.light).toEqual(before.light);
    await expect(capital).toHaveAttribute("aria-pressed", "true");
  });
}

test("resizing keeps the painted terrain and map labels centered at the same zoom", async ({
  page,
}) => {
  const original = page.viewportSize()!;
  await page.clock.install();
  const { map, canvas } = await startPausedMap(page);
  await showMapFacilityStatus(map);
  await readyDiagnostics(canvas);
  const viewport = map.locator(".territoryMapViewport");
  const scale = (await viewport.getAttribute("data-camera-scale"))!;
  await pauseBrowserClock(page);

  const geometry = () =>
    viewport.evaluate((element) => {
      const view = element.getBoundingClientRect();
      const paint = element.querySelector("canvas")!.getBoundingClientRect();
      const stage = element
        .querySelector(".territoryMapStage")!
        .getBoundingClientRect();
      const markers = element
        .querySelector<SVGGElement>(".territoryFacilityStatusLayer > g")!
        .getScreenCTM()!;
      const centerX = view.left + view.width / 2;
      const centerY = view.top + view.height / 2;
      return {
        viewSize: [view.width, view.height],
        paintSize: [paint.width, paint.height],
        paintDrift: Math.hypot(
          paint.left + paint.width / 2 - centerX,
          paint.top + paint.height / 2 - centerY,
        ),
        markerScale: [markers.a, markers.d],
        labelX: stage.left - centerX,
        labelY: stage.top - centerY,
      };
    });
  const initial = await geometry();
  let painted = initial;
  for (const size of [
    { width: 1147, height: 790 },
    { width: 580, height: 670 },
    { width: 630, height: 720 },
    original,
  ]) {
    await page.setViewportSize(size);
    await expect
      .poll(async () => (await geometry()).viewSize)
      .not.toEqual(painted.viewSize);
    const frozen = await geometry();
    expect(
      frozen.paintSize,
      "resizing never stretches the previous frame",
    ).toEqual(painted.paintSize);
    expect(frozen.paintDrift).toBeLessThan(1);
    expect(frozen.markerScale).toEqual(initial.markerScale);
    expect(
      Math.hypot(
        frozen.labelX - initial.labelX,
        frozen.labelY - initial.labelY,
      ),
    ).toBeLessThan(1);
    await expect
      .poll(async () => {
        await page.clock.runFor(32);
        const current = await geometry();
        return Math.hypot(
          current.viewSize[0] - current.paintSize[0],
          current.viewSize[1] - current.paintSize[1],
        );
      })
      .toBeLessThan(1);
    await expect(viewport).toHaveAttribute("data-camera-scale", scale);
    painted = await geometry();
  }
});

for (const theme of ["light"] as const) {
  test(`hovers and pans the rendered map on desktop · ${theme}`, async ({
    page,
  }) => {
    test.skip(
      (page.viewportSize()?.width ?? 900) < 900,
      "Desktop pointer controls",
    );
    const { map, canvas } = await startPausedMap(page, theme);
    await readyDiagnostics(canvas);
    const viewport = map.locator(".territoryMapViewport");
    const capital = viewport.locator(`[data-map-target="${HOME_CITY}"]`);
    const hitArea = capital.locator(".territoryTileHitArea");
    const cameraX = (await readTerritoryMapCamera(viewport)).x;
    await hitArea.hover();
    await expect(capital).toHaveAttribute("data-model-hovered", "true");
    await expect(hitArea).toHaveCSS("background-image", /radial-gradient/);
    await expect(map.getByRole("tooltip")).toContainText("Burlington");
    const bounds = (await hitArea.boundingBox())!;
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;
    await page.mouse.down({ button: "middle" });
    await page.mouse.move(x + 40, y + 20, { steps: 4 });
    await page.mouse.up({ button: "middle" });
    await expect
      .poll(async () => (await readTerritoryMapCamera(viewport)).x)
      .not.toBe(cameraX);
    await expect(page.locator(".tileWorkspaceSurface")).toHaveCount(0);
  });
}

test("desktop wheel zoom keeps the pointer anchored in every rendered frame", async ({
  page,
}) => {
  test.skip(
    (page.viewportSize()?.width ?? 900) < 900,
    "Desktop pointer controls",
  );
  type ProjectionCapture = Window & { mapZoomProjections?: number[][] };
  await page.addInitScript(() => {
    const projections: number[][] = [];
    (window as ProjectionCapture).mapZoomProjections = projections;
    const submit = WebGL2RenderingContext.prototype.uniformMatrix4fv;
    WebGL2RenderingContext.prototype.uniformMatrix4fv = function (...args) {
      if (
        this.canvas instanceof HTMLCanvasElement &&
        this.canvas.classList.contains("territory3DCanvas")
      )
        projections.push(Array.from(args[2]));
      submit.apply(this, args);
    };
  });
  const { map, canvas } = await startPausedMap(page, "light");
  await readyDiagnostics(canvas);
  // The header's event notice waits for the forecast worker, then makes the
  // header taller and the map shorter. Measure only after it has arrived.
  await expect(page.getByLabel("Mission progress")).toContainText("Upcoming:");
  const viewport = map.locator(".territoryMapViewport");
  const initial = (await canvas.boundingBox())!;
  const zoomX = Math.round(initial.x + initial.width / 2) + 180;
  const zoomY = Math.round(initial.y + initial.height / 2) + 105;
  await page.mouse.move(zoomX, zoomY);
  const readProjections = () =>
    page.evaluate(() => (window as ProjectionCapture).mapZoomProjections!);
  // The map can resize before the first wheel event. Pair the last projection
  // with its own CSS bounds once the canvas catches up.
  const readFrame = () =>
    viewport.evaluate((element) => {
      const view = element.getBoundingClientRect();
      const { x, y, width, height } = element
        .querySelector(".territory3DCanvas")!
        .getBoundingClientRect();
      const projections = (window as ProjectionCapture).mapZoomProjections!;
      return {
        paint: { x, y, width, height },
        sizeDelta: Math.hypot(view.width - width, view.height - height),
        baseline: projections.at(-1)!,
        start: projections.length,
        scale: Number(element.getAttribute("data-camera-scale")),
      };
    });
  let frame!: Awaited<ReturnType<typeof readFrame>>;
  await expect
    .poll(async () => {
      frame = await readFrame();
      return frame.sizeDelta;
    })
    .toBeLessThan(1);
  const { paint, baseline, start, scale } = frame;

  for (const [delta, zoom] of [
    [-180, Math.exp(0.3)],
    [180, 1],
    [-2000, 2],
    [2000, 44 / HEX_HEIGHT / scale],
  ]) {
    await page.mouse.wheel(0, delta);
    await expect
      .poll(async () => (await readProjections()).at(-1)![0] / baseline[0])
      .toBeCloseTo(zoom, 5);
    await expect
      .poll(async () =>
        Number(await viewport.getAttribute("data-camera-scale")),
      )
      .toBeCloseTo(scale * zoom, 8);
  }

  // A resize moves the ground under a still cursor, which is not zoom drift.
  expect((await readFrame()).paint, "the map kept its size").toEqual(paint);

  // Unproject the cursor onto the ground (world Y = 0) in the initial
  // frame, then follow that same point through each WebGL projection.
  const clipX = (2 * (zoomX - paint.x)) / paint.width - 1;
  const clipY = 1 - (2 * (zoomY - paint.y)) / paint.height;
  const worldX = (clipX - baseline[12]) / baseline[0];
  const worldZ = (clipY - baseline[13]) / baseline[9];
  for (const matrix of (await readProjections()).slice(start)) {
    const driftX =
      ((worldX * matrix[0] + matrix[12] - clipX) * paint.width) / 2;
    const driftY =
      ((worldZ * matrix[9] + matrix[13] - clipY) * paint.height) / 2;
    expect(
      Math.hypot(driftX, driftY),
      "terrain drift in CSS pixels",
    ).toBeLessThan(1);
  }
});

test("clear Low weather skips painting and wakes without cutting a fade short", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    localStorage.setItem("audioEnabled", "false");
    localStorage.setItem("highQualityGraphics", "false");
    // Pause at Carbon Fee's all-clear opening weather (game seed 19).
    Math.random = () => 19 / 2 ** 32;
  });
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const map = await returnToTerritoryMap(page);
  await expect(map.locator("canvas.territory3DCanvas")).toHaveAttribute(
    "data-renderer",
    "ready",
  );
  const weather = map.locator(".territoryMapWeather");
  await expect(weather.locator(".mapWeatherClouds")).toHaveCount(0);
  await expect(weather.locator('[data-weather-visible="false"]')).toHaveCount(
    3,
  );
  await expect(weather).toHaveCSS("content-visibility", "hidden");

  // The owning component test covers which weather enables the attribute;
  // drive it here to verify the real browser's discrete transition timing.
  const sample = await weather.evaluate((el) => {
    const visibility = () => getComputedStyle(el).contentVisibility;
    el.removeAttribute("data-weather-clear");
    const wakes = visibility();
    el.setAttribute("data-weather-clear", "");
    const fadeStart = visibility();
    const fade = el
      .getAnimations()
      .find(
        (animation): animation is CSSTransition =>
          "transitionProperty" in animation &&
          animation.transitionProperty === "content-visibility",
      );
    if (!fade) throw new Error("Clear atmosphere did not wait for its fade");
    fade.pause();
    fade.currentTime = Number(fade.effect!.getTiming().duration) / 2;
    const fadeMidpoint = visibility();
    el.removeAttribute("data-weather-clear");
    const restarts = visibility();
    return { wakes, fadeStart, fadeMidpoint, restarts };
  });
  expect(sample).toEqual({
    wakes: "visible",
    fadeStart: "visible",
    fadeMidpoint: "visible",
    restarts: "visible",
  });
  await expect(weather).toHaveCSS("content-visibility", "visible");
});

test("weather fades inside the seven-tile footprint without filling the notch", async ({
  page,
}) => {
  const mask = tileFootprintMask(
    [{ q: 0, r: 0 }, ...HEX_NEIGHBORS.map(([q, r]) => ({ q, r }))],
    { left: -200, top: -200, right: 200, bottom: 200 },
  );
  const samples = await page.evaluate(
    async (url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      // Check the SVG fallback and the camera's one-third resolution at world scale.
      return [400, Math.ceil(400 / 3)].map((size) => {
        const bitmap = document.createElement("canvas");
        bitmap.width = bitmap.height = size;
        bitmap.getContext("2d")!.drawImage(image, 0, 0, size, size);
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 400;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(bitmap, 0, 0, 400, 400);
        const alpha = (x: number, y: number) =>
          ctx.getImageData(x + 200, y + 200, 1, 1).data[3];
        return {
          notch: alpha(130, 48),
          center: alpha(0, 0),
          edge: alpha(180, 0),
        };
      });
    },
    mask.slice('url("'.length, -2),
  );
  for (const { notch, center, edge } of samples) {
    expect(notch).toBe(0);
    expect(center).toBe(255);
    expect(edge).toBeGreaterThan(0);
    expect(edge).toBeLessThan(255);
  }
});

test("cloud repeats fade at their edges and leave the space outside SF unpainted", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() =>
    localStorage.setItem("highQualityGraphics", "true"),
  );
  const { map } = await startPausedMap(page, "dark", "ready", 100);
  const weather = map.locator(".territoryMapWeather");
  await expect(weather).toHaveAttribute("data-weather-quality", "high");
  await expect(weather).toHaveCSS("content-visibility", "visible");
  // A live filtered SVG repeats erosion and blur on each camera repaint.
  const mask = () =>
    weather
      .locator(".mapWeatherWorld")
      .evaluate((el) => getComputedStyle(el).maskImage);
  await test.step("weather paints a prefiltered bitmap", async () => {
    await expect
      .poll(async () => (await mask()).startsWith('url("data:image/png'))
      .toBe(true);
    await test
      .info()
      .attach("repair-proof:weather paints a prefiltered bitmap", {
        body: "passed",
        contentType: "text/plain",
      });
  });
  const footprint = await mask();
  // Isolate a stationary cloud cell over black. Its edges cross the board center.
  await page.addStyleTag({
    content: `
    .territoryMapWeather {
      z-index: 999; background: black; width: 240px; height: 180px;
      --map-weather-scale: 1; --map-weather-offset-x: 0px; --map-weather-offset-y: 0px;
    }
    .mapWeatherRain, .mapWeatherSnow { display: none }
    /* Exercise the edges of every cloud texture, regardless of opening weather. */
    .mapWeatherClouds > span { opacity: 1 !important; }
    .mapWeatherClouds {
      animation: none !important; visibility: visible !important; opacity: 1 !important;
      background-size: 120px 90px !important;
      background-position: calc(50% + 60px) calc(50% + 45px) !important;
    }`,
  });
  const capture = () => weather.screenshot({ scale: "css" });
  const painted = await capture();
  await weather.evaluate((el) =>
    el.style.setProperty("--map-weather-offset-x", "10000px"),
  );
  const outside = await capture();
  expect(await mask()).toBe(footprint);
  await weather
    .locator(".mapWeatherClouds")
    .evaluate((el) => (el.style.display = "none"));
  const black = await capture();
  expect(painted.equals(black)).toBe(false);
  expect
    .soft(outside.equals(black), "no cloud glow beyond the board")
    .toBe(true);
  const repeatEdgeBlue = await page.evaluate(async (base64) => {
    const image = new Image();
    image.src = "data:image/png;base64," + base64;
    await image.decode();
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.canvas.height = image.height;
    ctx.drawImage(image, 0, 0);
    const strip = (x: number, y: number, w: number, h: number) =>
      ctx.getImageData(x, y, w, h).data.filter((_, i) => i % 4 === 2);
    return Math.max(...strip(119, 0, 2, 180), ...strip(0, 89, 240, 2));
  }, painted.toString("base64"));
  expect(repeatEdgeBlue).toBe(0);
});

test("weather textures stay anchored to the terrain through zoom and pan", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() =>
    localStorage.setItem("highQualityGraphics", "true"),
  );
  // Across the Valley opens under Burlington's recorded January cloud cover.
  const { map } = await startPausedMap(
    page,
    info.project.use.hasTouch ? "dark" : "light",
  );
  const viewport = map.locator(".territoryMapViewport");
  const clouds = viewport.locator(".mapWeatherClouds");
  await expect(clouds).toBeVisible();
  await expect(map.locator("canvas.territory3DCanvas")).toHaveAttribute(
    "data-renderer",
    "ready",
  );

  // A live filtered SVG repeats erosion and blur on every camera repaint.
  const mask = () =>
    viewport
      .locator(".mapWeatherWorld")
      .evaluate((el) => getComputedStyle(el).maskImage);
  await test.step("weather paints a prefiltered bitmap", async () => {
    await expect
      .poll(async () => (await mask()).startsWith('url("data:image/png'))
      .toBe(true);
    await info.attach("repair-proof:weather paints a prefiltered bitmap", {
      body: "passed",
      contentType: "text/plain",
    });
  });
  const footprint = await mask();

  // Project a point of the painted cloud pattern back through the tile overlay's
  // camera. Disabled weather motion makes it the same point between gestures.
  const readPatternPoint = () =>
    viewport.evaluate((element) => {
      const layer = element.querySelector(".mapWeatherClouds")!;
      const stage = element.querySelector<HTMLElement>(".territoryMapStage")!;
      const scale = Number(element.getAttribute("data-camera-scale"));
      const { e, f } = new DOMMatrix(stage.style.transform);
      const viewport = element.getBoundingClientRect();
      const background = getComputedStyle(layer);
      const mark = document.createElement("span");
      Object.assign(mark.style, {
        position: "absolute",
        left: background.backgroundPositionX.split(",")[0],
        top: background.backgroundPositionY.split(",")[0],
      });
      // CSS positions the centered repeat cell by applying the percentage to
      // the free space around it. A zero-sized mark lands at the cell center.
      layer.appendChild(mark);
      const { x, y } = mark.getBoundingClientRect();
      mark.remove();
      return {
        x: (x - viewport.left - viewport.width / 2 - e) / scale,
        y: (y - viewport.top - viewport.height / 2 - f) / scale,
        scale,
      };
    });

  const opening = await readPatternPoint();
  const expectSamePoint = async () => {
    expect(await mask()).toBe(footprint);
    const point = await readPatternPoint();
    expect(
      Math.hypot(point.x - opening.x, point.y - opening.y) * point.scale,
      "weather drift in CSS pixels",
    ).toBeLessThan(1);
  };
  const frame = (await viewport.boundingBox())!;
  const x = Math.round(frame.x + frame.width / 2) - 44;
  const y = Math.round(frame.y + frame.height / 2) + 32;
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -240);
  await expect
    .poll(async () => (await readTerritoryMapCamera(viewport)).scale)
    .toBeGreaterThan(opening.scale);
  await expectSamePoint();

  const camera = await readTerritoryMapCamera(viewport);
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, 72);
  await page.keyboard.up("Shift");
  await expect
    .poll(async () => (await readTerritoryMapCamera(viewport)).x)
    .not.toBe(camera.x);
  await expectSamePoint();

  await page.mouse.wheel(0, 190);
  await expect
    .poll(async () => (await readTerritoryMapCamera(viewport)).scale)
    .toBeLessThan(camera.scale);
  await expectSamePoint();
  await reviewScreenshot(map, {
    path: info.outputPath("terrain-anchored-weather.png"),
    animations: "disabled",
  });
});

test("minimum zoom keeps clicks aligned to the painted hex boundary", async ({
  page,
  isMobile,
}) => {
  const { map, canvas } = await startPausedMap(page);
  await readyDiagnostics(canvas);
  const viewport = map.getByRole("region", { name: "Regional map" });
  const before = await readTerritoryMapCamera(viewport);
  const city = viewport.locator(`[data-map-target="${HOME_CITY}"]`);
  // Burlington's upper neighbor shares a slanted edge with the city.
  const neighbor = viewport.locator('[data-map-target="frontier:0:-1"]');
  await city.locator(".territoryTileHitArea").hover();
  await page.mouse.wheel(0, 2000);
  await expect
    .poll(async () => (await readTerritoryMapCamera(viewport)).scale)
    .toBeLessThan(before.scale * 0.7);

  // Neighboring center points meet halfway across their shared slanted edge.
  const a = (await city.boundingBox())!;
  const b = (await neighbor.boundingBox())!;
  const edge = {
    x: (a.x + a.width / 2 + b.x + b.width / 2) / 2,
    y: (a.y + a.height / 2 + b.y + b.height / 2) / 2,
  };
  const neighborPoint = { x: edge.x, y: edge.y - 1 };
  const cityPoint = { x: edge.x, y: edge.y + 1 };
  const hits = await page.evaluate(
    (points) =>
      points.map(({ x, y }) =>
        document
          .elementFromPoint(x, y)
          ?.closest("[data-map-target]")
          ?.getAttribute("data-map-target"),
      ),
    [neighborPoint, cityPoint],
  );
  expect(hits).toEqual(["frontier:0:-1", HOME_CITY]);

  if (isMobile) await page.touchscreen.tap(neighborPoint.x, neighborPoint.y);
  else await page.mouse.click(neighborPoint.x, neighborPoint.y);
  await expect(neighbor).toHaveAttribute("aria-pressed", "true");
  await expect(city).toHaveAttribute("aria-pressed", "false");
});

test("pinch zooms the 3D map without magnifying the page", async ({
  page,
  isMobile,
}) => {
  const input = await page.context().newCDPSession(page);
  if (isMobile) {
    await input.send("Emulation.setDeviceMetricsOverride", {
      ...page.viewportSize()!,
      deviceScaleFactor: 2.75,
      mobile: true,
    });
    await page.addInitScript(() =>
      localStorage.setItem("highQualityGraphics", "false"),
    );
  }
  const { map, canvas } = await startPausedMap(page, "light");
  await readyDiagnostics(canvas);
  if (isMobile) {
    await expect
      .poll(() =>
        canvas.evaluate((element: HTMLCanvasElement) => ({
          deviceDpr: window.devicePixelRatio,
          dimensionsMatch:
            element.width === element.clientWidth &&
            element.height === element.clientHeight,
        })),
      )
      .toEqual({ deviceDpr: 2.75, dimensionsMatch: true });
  }
  const viewport = map.locator(".territoryMapViewport");
  const baseline = await readTerritoryMapCamera(viewport);
  const pageScale = await page.evaluate(() => window.visualViewport!.scale);
  const center = await viewport.evaluate((element) => {
    const { left, top } = element.getBoundingClientRect();
    return {
      x: left + element.clientWidth / 2,
      y: top + element.clientHeight / 2,
    };
  });
  const x = Math.round(center.x) - 56;
  const y = Math.round(center.y) + 40;
  const groundAtPinch = ({
    x: cameraX,
    y: cameraY,
    scale,
  }: typeof baseline) => ({
    x: cameraX + (x - center.x) / scale,
    y: cameraY + (y - center.y) / scale,
  });

  if (isMobile) {
    await input.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [
        { x: x - 24, y, id: 1 },
        { x: x + 24, y, id: 2 },
      ],
    });
    await input.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        { x: x - 42, y, id: 1 },
        { x: x + 42, y, id: 2 },
      ],
    });
    await input.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  } else {
    // Chromium exposes trackpad pinches as cancelable control-wheel events.
    await input.send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x,
      y,
      modifiers: 2,
      deltaX: 0,
      deltaY: -120,
    });
  }

  await expect
    .poll(async () => (await readTerritoryMapCamera(viewport)).scale)
    .toBeGreaterThan(baseline.scale);
  expect(await page.evaluate(() => window.visualViewport!.scale)).toBe(
    pageScale,
  );
  await expect(page.locator(".tileWorkspaceInspector")).toHaveCount(0);

  const camera = await readTerritoryMapCamera(viewport);
  const beforePinch = groundAtPinch(baseline);
  const afterPinch = groundAtPinch(camera);
  const drift = Math.hypot(
    afterPinch.x - beforePinch.x,
    afterPinch.y - beforePinch.y,
  );
  // Allow one CSS pixel for input-coordinate rounding.
  expect(drift * camera.scale).toBeLessThan(1);

  if (isMobile) {
    await input.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y, id: 3 }],
    });
    await input.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: x + 40, y: y + 16, id: 3 }],
    });
    await input.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await expect
      .poll(async () => (await readTerritoryMapCamera(viewport)).x)
      .toBeLessThan(camera.x);
  }
});

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  const animate = reducedMotion === "no-preference";
  test(
    animate
      ? "tapping a tile shifts the phone camera"
      : "reduced motion recenters the phone camera immediately",
    async ({ page }, info) => {
      const phone = page.viewportSize()!.width <= 740;
      test.skip(!phone && !animate, "Desktop does not recenter");
      await page.emulateMedia({ reducedMotion });
      await page.clock.install();
      await page.goto("/?scenario=116");
      await page
        .getByRole("button", { name: "Start game", exact: true })
        .click();
      const pause = page.getByRole("button", { name: "pause", exact: true });
      if ((await pause.getAttribute("aria-pressed")) !== "true")
        await pause.click();
      const map = await returnToTerritoryMap(page);
      await expect(map.locator("canvas.territory3DCanvas")).toHaveAttribute(
        "data-renderer",
        "ready",
      );
      const viewport = map.getByRole("region", { name: "Regional map" });
      const capital = map.locator(`[data-map-target="${HOME_CITY}"]`);
      const label = capital.getByText("Burlington", { exact: true });
      await expect(label).toBeInViewport({ ratio: 1 });
      if (phone && animate)
        await reviewScreenshot(map, {
          path: info.outputPath("before-tap.png"),
        });

      // Shared-runner frame gaps can skip the whole shift. Drive the real camera
      // through intermediate frames before checking its destination.
      await pauseBrowserClock(page);
      const positions = await viewport.evaluateHandle((element) => {
        const stage = element.querySelector<HTMLElement>(".territoryMapStage")!;
        // Distance travelled from the first frame: Burlington sits at the board's origin, so a
        // phone's recentering is vertical and has no horizontal part.
        const x: number[] = [];
        let origin: DOMMatrix | undefined;
        const sample = () => {
          const matrix = new DOMMatrix(stage.style.transform);
          origin ??= matrix;
          x.push(Math.hypot(matrix.e - origin.e, matrix.f - origin.f));
        };
        sample();
        const observer = new MutationObserver(sample);
        observer.observe(stage, { attributeFilter: ["style"] });
        return {
          finish() {
            observer.disconnect();
            return x;
          },
        };
      });
      if (info.project.use.hasTouch) await label.tap();
      else await label.click();
      await page.clock.runFor(64);
      await page.clock.runFor(200);
      const inspector = page.getByRole("dialog", {
        name: "Burlington",
        exact: true,
      });
      await expect(inspector).toBeVisible();
      const close = inspector.getByRole("button", {
        name: "Close tile",
        exact: true,
      });
      await expect(close).toBeInViewport({ ratio: 1 });
      const closeBox = (await close.boundingBox())!;
      const inspectorBox = (await inspector.boundingBox())!;
      expect(closeBox.x + closeBox.width).toBeLessThanOrEqual(
        inspectorBox.x + inspectorBox.width,
      );
      expect(closeBox.y).toBeGreaterThanOrEqual(inspectorBox.y);
      if (phone) expect(closeBox.height).toBeGreaterThanOrEqual(44);

      if (phone) {
        const corner = await inspector.evaluate((element) => {
          const box = element.getBoundingClientRect();
          const map = element.parentElement!.getBoundingClientRect();
          return { top: box.top - map.top, right: map.right - box.right };
        });
        expect(corner).toEqual({ top: 8, right: 8 });
        const tileOffset = await capital.evaluate((element) => {
          const tile = element.getBoundingClientRect();
          const map = element
            .closest(".territoryMapViewport")!
            .getBoundingClientRect();
          return Math.abs(tile.x + tile.width / 2 - map.x - map.width / 2);
        });
        expect(tileOffset).toBeLessThan(1);
        // The enlarged city card should never intercept a tap on its selected marker.
        const labelBounds = (await label.boundingBox())!;
        expect(inspectorBox.y + inspectorBox.height).toBeLessThanOrEqual(
          labelBounds.y,
        );
        const [start, ...movement] = await positions.evaluate((p) =>
          p.finish(),
        );
        const end = movement.at(-1)!;
        expect(Math.abs(end - start)).toBeGreaterThan(20);
        const intermediate = movement.filter(
          (x) => x > Math.min(start, end) + 1 && x < Math.max(start, end) - 1,
        );
        if (animate) {
          expect(intermediate.length).toBeGreaterThan(0);
          await reviewScreenshot(map, {
            path: info.outputPath("after-tap.png"),
          });
        } else {
          expect(intermediate).toHaveLength(0);
        }
      } else {
        expect(new Set(await positions.evaluate((p) => p.finish())).size).toBe(
          1,
        );
      }
      if (info.project.use.hasTouch) await label.tap();
      else await label.click();
      await expect(inspector).toHaveCount(0);
      await expect(capital).toHaveAttribute("aria-pressed", "false");
    },
  );
}

async function nearestUnownedMountain(page: Page, map: Locator) {
  const mountainId = await map
    .locator('[data-map-target][data-terrain="mountain"]:not([data-owner])')
    .evaluateAll((elements) => {
      const viewport = elements[0]
        .closest(".territoryMapViewport")!
        .getBoundingClientRect();
      return elements
        .map((element) => {
          const box = element.getBoundingClientRect();
          return {
            id: element.getAttribute("data-map-target")!,
            distance: Math.hypot(
              box.x + box.width / 2 - viewport.x - viewport.width / 2,
              box.y + box.height / 2 - viewport.y - viewport.height / 2,
            ),
          };
        })
        .sort((a, b) => a.distance - b.distance)[0].id;
    });
  const mountain = map.locator(`[data-map-target="${mountainId}"]`);
  const { tile } = regionalMapViews((await readSavedGame(page))!).find(
    (view) => view.tile.id === mountainId,
  )!;
  return { mountain, tile };
}

test("keyboard selection draws a centered 3D mountain outline and Escape clears it", async ({
  page,
}, info) => {
  const { map, canvas } = await startPausedMap(page);
  const { mountain, tile } = await nearestUnownedMountain(page, map);
  // Enter keyboard navigation before focusing a tile that is outside the tab order.
  await page.keyboard.press("Tab");
  await mountain.focus();
  await expect(mountain).toBeFocused();
  await expect(mountain).toHaveAttribute("aria-pressed", "true");
  if (!info.project.use.hasTouch)
    await expect(mountain.locator(".territoryTileHitArea")).toHaveCSS(
      "background-image",
      /^radial-gradient/,
    );
  await expect(mountain).toHaveCSS("outline-style", "none");
  await expect(mountain.locator(".territoryTileHitArea")).toHaveCSS(
    "outline-style",
    "none",
  );
  const renderedSelection = () =>
    canvas.evaluate((element: MapCanvas) =>
      element
        .map3DDiagnostics?.(true)
        .scene?.find(({ id }) => id === "border:selection"),
    );
  let selection: Awaited<ReturnType<typeof renderedSelection>>;
  // Six edges with two backed dashes each. Each dash has two triangles per layer.
  await expect
    .poll(
      async () => {
        selection = await renderedSelection();
        return selection?.triangles;
      },
      {
        message: "The 3D scene submits a complete six-edge selection outline",
      },
    )
    .toBe(48);
  const origin = tilePosition3D(tile);
  for (const axis of [0, 2] as const)
    expect((selection!.min[axis] + selection!.max[axis]) / 2).toBeCloseTo(
      origin[axis],
    );
  await mountain.press("Escape");
  await expect(mountain).toHaveAttribute("aria-pressed", "false");
  await expect.poll(renderedSelection).toBeUndefined();
  await expect(
    map.getByRole("button", { name: "Map layers", exact: true }),
  ).toBeFocused();
});

test("clicking projected mountain relief follows the hex under the pointer", async ({
  page,
}) => {
  const { map, canvas } = await startPausedMap(page);
  const views = regionalMapViews((await readSavedGame(page))!);
  // The unowned mountain south of Burlington's Biomass plant; its relief rises over the
  // plant's hex in the row above.
  const site = views.find((v) => v.tile.id === "frontier:0:4")!;
  const tile = site.tile;
  const mountain = map.locator(`[data-map-target="${tile.id}"]`);
  const groundId = "frontier:0:3";
  const ground = map.locator(`[data-map-target="${groundId}"]`);
  await expect(mountain).toHaveAttribute("data-owned", "false");
  // Reveal the same tile on compact viewports before testing pointer picking.
  await mountain.focus();
  await mountain.press("Escape");
  await expect(mountain).toHaveAttribute("aria-pressed", "false");
  const origin = tilePosition3D(tile);
  const viewport = map.locator(".territoryMapViewport");
  const {
    x: cameraX,
    y: cameraY,
    scale,
  } = await readTerritoryMapCamera(viewport);
  const { width, height } = await viewport.evaluate((element) => ({
    width: element.clientWidth,
    height: element.clientHeight,
  }));
  const frame = { width, height, cameraX, cameraY, scale };
  // Take a point inside the actual highest relief triangle, close to its peak.
  const [terrain] = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  }).build(
    [site],
    views.map((v) => v.tile),
    [],
    0,
    "run",
  );
  const diagnostics = await readyDiagnostics(canvas, true);
  const rendered = diagnostics.scene?.find(({ id }) => id === terrain.id);
  expect(rendered?.modelKey).toBe(terrain.model.key);
  expect(rendered?.max[1]).toBeGreaterThan(0);
  const mesh = terrain.model.parts[1].mesh.positions;
  let peak = [0, -Infinity, 0];
  for (let i = 0; i < mesh.length; i += 9) {
    const vertices = [0, 3, 6].map((offset) =>
      Array.from(mesh.slice(i + offset, i + offset + 3)),
    );
    vertices.sort((a, b) => b[1] - a[1]);
    if (vertices[0][1] <= peak[1]) continue;
    peak = vertices[0].map(
      (value, axis) =>
        value * 0.9 + (vertices[1][axis] + vertices[2][axis]) * 0.05,
    );
  }
  const point = projectPoint(
    [origin[0] + peak[0], peak[1], origin[2] + peak[2]],
    frame,
  );
  const bounds = (await viewport.boundingBox())!;
  const click = { x: bounds.x + point.x, y: bounds.y + point.y };
  // This peak projects into the hit area of its neighbor in the next row.
  const groundAtPeak = await page.evaluate(
    ({ x, y }) =>
      document
        .elementFromPoint(x, y)
        ?.closest(".territoryTileHitArea")
        ?.closest<HTMLElement>("[data-map-target]")?.dataset.mapTarget,
    click,
  );
  expect(point.x).toBeGreaterThan(0);
  expect(point.x).toBeLessThan(width);
  expect(point.y).toBeGreaterThan(0);
  expect(point.y).toBeLessThan(height);
  expect(groundAtPeak).toBe(groundId);
  await page.mouse.click(click.x, click.y);
  await expect(ground).toHaveAttribute("aria-pressed", "true");
  await expect(mountain).toHaveAttribute("aria-pressed", "false");
  const surface = page.locator(".tileWorkspaceSurface");
  await closeTileSurface(surface);
  await expect(surface).toBeHidden();
  const hitArea = mountain.locator(".territoryTileHitArea");
  // The neighboring utility label can cover the center of this hex.
  const position = await hitArea.evaluate(({ clientWidth, clientHeight }) => ({
    x: clientWidth / 2,
    y: clientHeight * 0.8,
  }));
  await hitArea.click({ position });
  await expect(mountain).toHaveAttribute("aria-pressed", "true");
  await expect(ground).toHaveAttribute("aria-pressed", "false");
  await expect(surface).toBeVisible();
});

for (const theme of ["light"] as const) {
  test(`connected project site markers fit inside their tiles · ${theme}`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(pinSeed);
    await page.addInitScript(
      (mode) => localStorage.setItem("theme", mode),
      theme,
    );
    await page.goto("/?scenario=116");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    const pause = page.getByRole("button", { name: "pause", exact: true });
    await expect(pause).toBeVisible();
    if ((await pause.getAttribute("aria-pressed")) !== "true")
      await pause.click();
    const map = await returnToTerritoryMap(page);
    const catalogue = await openMapProjectCatalogue(page);
    await setMapProjectCapacity(catalogue, false, "10");
    const surface = page.locator(".tileWorkspaceSurface");
    await catalogue
      .getByRole("button", { name: /^(Choose sites|Select site) for Wind$/ })
      .click();
    await expect(
      surface.getByText("Choose a highlighted site.", { exact: true }),
    ).toBeVisible();
    const markers = map.locator(
      '[data-project-site="owned"] .territoryTilePrice',
    );
    await expect(markers.first()).toBeVisible();
    const sizes = await markers.evaluateAll((elements) =>
      elements.map((element) => {
        const label = element.querySelector("b")!;
        const range = document.createRange();
        range.selectNodeContents(label);
        const box = element.getBoundingClientRect();
        const tile = element
          .closest("[data-map-target]")!
          .getBoundingClientRect();
        return {
          lines: range.getClientRects().length,
          textWidth: range.getBoundingClientRect().width,
          width: box.width,
          height: box.height,
          tileWidth: tile.width,
          tileHeight: tile.height,
        };
      }),
    );
    for (const size of sizes) {
      expect(size.lines).toBe(1);
      expect(size.textWidth).toBeLessThanOrEqual(size.width);
      expect(size.width).toBeLessThanOrEqual(size.tileWidth);
      expect(size.height).toBeLessThanOrEqual(size.tileHeight * 0.75);
    }
    const game = (await readSavedGame(page))!;
    loadSimData(game.location);
    const project = selectProject(
      projectCatalogue(game, 20e6, false).find(({ name }) => name === "Wind")!,
    );
    const id = (await map
      .locator('[data-project-site="owned"]')
      .first()
      .getAttribute("data-map-target")) as TerritoryTileId;
    // Focusing can recenter the camera and change which sites are mounted first.
    const owned = map.locator(`[data-map-target="${id}"]`);
    const ownedMarker = owned.locator(".territoryTilePrice");
    const quote = projectSiteQuote(game, project, id);
    expect(quote.facility).toBeDefined();
    if (!quote.facility) throw new Error("Owned project site has no quote");
    const total = formatPurchasePrice(quote.facility.buildCost);
    await expect(ownedMarker.locator("b")).toHaveText(total);
    await expect(owned).toHaveAccessibleName(
      /Total project cost .*Available site/,
    );
    await owned.focus();
    await expect(map.getByRole("tooltip")).toContainText(
      `Total project cost ${total} · Available site`,
    );
    await map.getByRole("button", { name: "Map layers", exact: true }).focus();
    await expect(map.getByRole("tooltip")).toHaveCount(0);
    await owned.focus();
    await owned.press("Enter");
    await expect(owned).toHaveAttribute("aria-pressed", "true");
    await ownedMarker.hover();
    await expect(map.getByRole("tooltip")).toContainText(
      `Total project cost ${total} · Available site`,
    );
    await page.mouse.move(0, 0);
    await reviewScreenshot(map, {
      path: info.outputPath(`project-markers-${theme}.png`),
    });
  });
}

test("explains when WebGL2 cannot start and keeps the tile controls usable", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const mobile = info.project.name.startsWith("mobile-");
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      contextId: string,
      options?: unknown,
    ) {
      if (contextId === "webgl2") return null;
      return getContext.call(this, contextId, options);
    } as typeof getContext;
  });
  const { map } = await startPausedMap(
    page,
    mobile ? "dark" : "light",
    "unavailable",
  );
  const notice = map.getByRole("status", { name: "3D map" });
  await expect(notice).toHaveText(
    "The 3D map is unavailable. WebGL2 is required.",
  );
  const capital = map.getByRole("button", {
    name: "Inspect Burlington on map",
  });
  await expect(map.getByRole("button", { name: "Reload page" })).toHaveCount(0);
  // The tile two rings north of Burlington, which its city label does not cover. The inspector
  // is named for its terrain, whatever the regional board draws there.
  const tile = map.locator('[data-map-target="frontier:0:-2"]');
  const terrain = (await tile.getAttribute("data-terrain")) as TerrainType;
  const hitArea = tile.locator(".territoryTileHitArea");
  await expect(tile.locator("strong, .territoryTilePrice")).toHaveCount(0);
  if (mobile) await hitArea.tap({ timeout: 5_000 });
  else await hitArea.click({ timeout: 5_000 });
  const inspector = page.locator(".tileWorkspaceSurface");
  await expect(inspector).toHaveAccessibleName(TERRAIN_LABELS[terrain]);
  await closeTileSurface(inspector);

  await capital.press("Enter");
  await expect(inspector).toHaveAccessibleName("Burlington");
  const label = capital.getByText("Burlington", { exact: true });
  if (mobile) {
    const labelBounds = (await label.boundingBox())!;
    const inspectorBounds = (await inspector.boundingBox())!;
    const noticeBounds = (await notice.boundingBox())!;
    expect(noticeBounds.y + noticeBounds.height).toBeLessThanOrEqual(
      inspectorBounds.y,
    );
    expect(inspectorBounds.y + inspectorBounds.height).toBeLessThanOrEqual(
      labelBounds.y,
    );
  }
  await reviewScreenshot(map, {
    path: info.outputPath("map-webgl2-unavailable.png"),
  });
  if (mobile) {
    await label.tap();
    await expect(inspector).toHaveCount(0);
  }
});

test.describe("scene delivery", () => {
  test.use({ serviceWorkers: "block" });

  test("reloads a failed scene while a tile inspector is open", async ({
    page,
  }, info) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const sceneChunk = "**/static/js/territory-scene.*.js";
    let releaseScene!: () => void;
    const pendingScene = new Promise<void>((resolve) => {
      releaseScene = resolve;
    });
    await page.route(sceneChunk, async (route) => {
      await pendingScene;
      await route.abort();
    });
    const { map } = await startPausedMap(page, "dark", "loading");
    const notice = map.getByRole("status", { name: "3D map" });
    await expect(notice).toHaveText("Loading 3D map…");
    await map.locator(`[data-map-target="${HOME_CITY}"]`).press("Enter");
    const inspector = page.getByRole("dialog", { name: "Burlington" });
    await expect(inspector).toBeVisible();
    releaseScene();

    await expect(notice).toHaveText("The 3D map couldn’t load.");
    const reload = map.getByRole("button", { name: "Reload page" });
    await expect(reload).toBeVisible();
    // ResizeObserver moves the inspector after the status row grows. Read both
    // bounds together as that layout settles.
    await expect
      .poll(() =>
        inspector.evaluate((panel) => {
          const button = panel
            .closest(".gameStage")
            ?.querySelector(".territoryRendererMessage button");
          return button
            ? panel.getBoundingClientRect().top -
                button.getBoundingClientRect().bottom
            : -Infinity;
        }),
      )
      .toBeGreaterThanOrEqual(0);
    await reviewScreenshot(map, {
      path: info.outputPath("map-scene-reload.png"),
    });

    await expect(
      page.locator("#appbar:visible [data-save-state]").first(),
    ).toHaveAttribute("data-save-state", "saved");
    await page.unroute(sceneChunk);
    const navigated = page.waitForEvent("framenavigated", {
      predicate: (frame) => frame === page.mainFrame(),
    });
    if (info.project.use.hasTouch) await reload.tap();
    else await reload.click();
    await navigated;
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const restored = await returnToTerritoryMap(page);
    await expect(restored.locator("canvas.territory3DCanvas")).toHaveAttribute(
      "data-renderer",
      "ready",
    );
  });
});

async function dragWindow(page: Page, target: Locator, dx: number, dy: number) {
  const { x, y, width, height } = (await target.boundingBox())!;
  const startX = x + width / 2;
  const startY = y + height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + dx, startY + dy, { steps: 5 });
  await page.mouse.up();
}

test("map windows move, resize, stack and remember their bounds", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(pinSeed);
  await page.addInitScript(() => {
    localStorage.setItem("theme", "dark");
    localStorage.setItem("audioEnabled", "false");
  });
  const startMap = async () => {
    await page.goto("/?scenario=116");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    const map = await returnToTerritoryMap(page);
    await expect(map.locator("canvas.territory3DCanvas")).toHaveAttribute(
      "data-renderer",
      "ready",
    );
    const pause = page.getByRole("button", { name: "pause", exact: true });
    if ((await pause.getAttribute("aria-pressed")) !== "true")
      await pause.click();
    return map;
  };
  const map = await startMap();
  const fleet = page.getByRole("region", { name: "Fleet", exact: true });
  const agreements = page.getByRole("region", {
    name: "Trade",
    exact: true,
  });
  const fleetAction = page.getByRole("button", { name: "Fleet", exact: true });
  const agreementsAction = page.getByRole("button", {
    name: "Trade",
    exact: true,
  });
  await fleetAction.click();
  await expect(fleet).toBeVisible();

  const viewport = page.viewportSize()!;
  if (viewport.width < 900) {
    await expect(fleet.locator(".mapWindowResizeEdge")).toHaveCount(0);
    await agreementsAction.click();
    await expect(agreements).toBeVisible();
    await expect(fleet).toHaveCount(0);
    await expect(map).toBeVisible();
    return;
  }

  const title = fleet.getByRole("heading", { name: "Fleet", exact: true });
  const edge = (direction: string) =>
    fleet.locator(`.mapWindowResizeEdge[data-edge="${direction}"]`);
  const resize = edge("se");
  for (const [direction, cursor] of Object.entries({
    n: "ns-resize",
    s: "ns-resize",
    e: "ew-resize",
    w: "ew-resize",
    ne: "nesw-resize",
    sw: "nesw-resize",
    nw: "nwse-resize",
    se: "nwse-resize",
  })) {
    await expect(edge(direction)).toHaveCSS("cursor", cursor);
  }
  const initial = (await fleet.boundingBox())!;
  const camera = await readTerritoryMapCamera(
    map.locator(".territoryMapViewport"),
  );
  await dragWindow(page, title, -144, 48);
  const moved = { ...initial, x: initial.x - 144, y: initial.y + 48 };
  await expect.poll(() => fleet.boundingBox()).toEqual(moved);

  await dragWindow(page, edge("w"), -16, 0);
  await expect
    .poll(() => fleet.boundingBox())
    .toEqual({
      ...moved,
      x: moved.x - 16,
      width: moved.width + 16,
    });
  await dragWindow(page, edge("w"), 16, 0);
  await expect.poll(() => fleet.boundingBox()).toEqual(moved);

  await dragWindow(page, edge("n"), 0, -16);
  await expect
    .poll(() => fleet.boundingBox())
    .toEqual({
      ...moved,
      y: moved.y - 16,
      height: moved.height + 16,
    });
  await dragWindow(page, edge("n"), 0, 16);
  await expect.poll(() => fleet.boundingBox()).toEqual(moved);
  await dragWindow(page, resize, 64, 48);
  const saved = {
    x: initial.x - 144,
    y: initial.y + 48,
    width: initial.width + 64,
    height: initial.height + 48,
  };
  await expect.poll(() => fleet.boundingBox()).toEqual(saved);
  expect(
    await readTerritoryMapCamera(map.locator(".territoryMapViewport")),
  ).toEqual(camera);

  await fleet.getByRole("button", { name: "Pin Fleet" }).click();
  await agreementsAction.click();
  await expect(page.locator("#facilitiesPane")).toHaveCount(1);
  await expect(page.locator("#agreementsPane")).toHaveCount(1);
  const second = (await agreements.boundingBox())!;
  const overlap = { x: second.x + 60, y: saved.y + 84 };
  const atOverlap = () =>
    page.evaluate(
      ({ x, y }) =>
        document
          .elementFromPoint(x, y)
          ?.closest(".gameToolPanel")
          ?.getAttribute("aria-label"),
      overlap,
    );
  await expect.poll(atOverlap).toBe("Trade");
  await reviewScreenshot(page.locator(".gameStage"), {
    path: info.outputPath("stacked-map-windows.png"),
    animations: "disabled",
    scale: "css",
  });
  await page.mouse.click(saved.x + 16, saved.y + saved.height - 20);
  await expect.poll(atOverlap).toBe("Fleet");
  await expect(agreementsAction).toHaveAttribute("aria-expanded", "true");

  await page.keyboard.press("Escape");
  await expect(fleet).toHaveCount(0);
  await expect(agreements).toBeVisible();
  await expect(fleetAction).toBeFocused();
  await agreements.getByRole("button", { name: "Pin Trade" }).click();
  await fleetAction.click();
  await expect.poll(() => fleet.boundingBox()).toEqual(saved);
  await agreementsAction.click();
  await expect(agreements).toHaveAttribute("data-map-window-front", "true");
  await agreementsAction.click();
  await expect(agreements).toHaveCount(0);
  await expect(fleet).toBeVisible();

  await page.setViewportSize({ width: 1060, height: 580 });
  await expect(
    fleet.getByRole("button", { name: "Close Fleet" }),
  ).toBeInViewport();
  await expect(resize).toBeInViewport();
  await title.press("Shift+ArrowRight");
  await page.setViewportSize(viewport);
  await expect.poll(() => fleet.boundingBox()).toEqual(saved);

  await startMap();
  await fleetAction.click();
  await expect.poll(() => fleet.boundingBox()).toEqual(saved);
  await title.press("ArrowLeft");
  await title.press("Shift+ArrowLeft");
  await expect
    .poll(() => fleet.boundingBox())
    .toEqual({
      ...saved,
      x: saved.x - 16,
      width: saved.width - 16,
    });

  await page.setViewportSize({ width: 1060, height: 580 });
  await expect(resize).toBeInViewport();
  // Wait for the workspace observer to fit the window to the smaller tray.
  await expect
    .poll(() =>
      fleet.evaluate((element: HTMLElement) => {
        const tray = element.offsetParent;
        if (!(tray instanceof HTMLElement))
          throw new Error(
            "Expected a containing layout box for the Fleet window",
          );
        return {
          rightGap: tray.clientWidth - element.offsetLeft - element.offsetWidth,
          bottomGap:
            tray.clientHeight - element.offsetTop - element.offsetHeight,
        };
      }),
    )
    .toEqual({ rightGap: 0, bottomGap: 0 });
  const horizontalBounds = () =>
    fleet.evaluate((element: HTMLElement) => ({
      left: element.offsetLeft,
      width: element.offsetWidth,
    }));
  const clamped = await horizontalBounds();
  await dragWindow(page, resize, -32, 0);
  await expect.poll(horizontalBounds).toEqual({
    left: clamped.left,
    width: clamped.width - 32,
  });
});

test("shows extreme cold on the 3D map and explains the plant derate", async ({
  page,
}, info) => {
  const desktop = info.project.name === "desktop-chromium";
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(pinSeed);
  await page.addInitScript(
    (theme) => {
      localStorage.setItem("theme", theme);
      localStorage.setItem("audioEnabled", "false");
    },
    desktop ? "light" : "dark",
  );
  await page.goto("/?scenario=116");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const pause = page.getByRole("button", { name: "pause", exact: true });
  await expect(pause).toBeVisible();
  if ((await pause.getAttribute("aria-pressed")) !== "true")
    await pause.click();
  await expect
    .poll(async () => (await readSavedGame(page))?.scenarioId)
    .toBe(116);

  const gasTile = await editSavedGame(page, ({ game }) => {
    const gas = swapOilForGasCombinedCycle(game);
    game.date = getDateFromMinute(12 * 60, game.startingYear);
    game.speed = "PAUSED";
    game.worldEvents.active = [
      {
        key: "review-extreme-cold",
        definitionId: COLD_DEFINITION_ID,
        startsMinute: 0,
        endsMinute: MINUTES_PER_MONTH,
        attributes: { hazard: "EXTREME_COLD", regional: true, minTempC: -24 },
        effects: { facilityOutputMultipliersById: { [gas.id]: 0.7 } },
      },
    ];
    return plantTile(game, gas.id).id;
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const map = await returnToTerritoryMap(page);
  const viewport = map.locator(".territoryMapViewport");
  const canvas = map.locator("canvas.territory3DCanvas");
  await expect(canvas).toHaveAttribute("data-renderer", "ready");
  const gas = map.locator(`[data-map-target="${gasTile}"]`);
  await gas.focus();
  await expect(gas).toBeInViewport({ ratio: 0.75 });
  await expect(gas).toHaveAccessibleDescription(/Extreme cold.*70% available/);
  await gas.blur();
  await reviewScreenshot(viewport, {
    path: info.outputPath("frost-webgl-map.png"),
  });

  await gas.press("Enter");
  const inspector = page.locator(".tileWorkspaceSurface");
  await expect(
    inspector.getByText("Extreme cold", { exact: true }).first(),
  ).toBeVisible();
  await openFacilityInspectorDetails(inspector);
  await expect(inspector.getByText("70% available")).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  if (desktop) {
    await reviewScreenshot(page, {
      path: info.outputPath("frost-webgl-inspector.png"),
      clip: { x: 210, y: 104, width: 1068, height: 610 },
    });
  }
  await closeTileSurface(inspector);
});

test("solar assembly resumes at its saved stage and adds panels as the clock advances", async ({
  page,
}, info) => {
  // Nothing here measures motion, and full motion keeps even a paused map redrawing,
  // which starves every later step on a software renderer.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await startPausedMap(page, info.project.use.hasTouch ? "dark" : "light");
  const activeSave = page.locator("#appbar [data-active-save-id]");
  await expect(activeSave).toHaveAttribute("data-save-state", "saved");
  const saveId = await activeSave.getAttribute("data-active-save-id");
  if (!saveId)
    throw new Error("Expected the active solar scenario to have a save ID.");

  // Prepare the fixture after unloading the full-motion map.
  await page.goto("/");
  const resume = page.getByRole("button", { name: "Continue", exact: true });
  await expect(resume).toBeVisible();
  const site = await editSavedGame(
    page,
    (save) => {
      expect(save.game.scenarioId).toBe(116);
      loadSimData(save.game.location);
      // Burlington's farthest connected, vacant land.
      const [{ id: site }] = connectedSites(save.game, "Solar");
      const facility = getBuildFacilityQuote(
        save.game,
        { name: "Solar", peakW: 6e6 },
        undefined,
        site,
      )!;
      save.game = structuredClone(
        gameReducer(
          save.game,
          buildFacility({ facility, financed: false, tileId: site }),
        ),
      );
      const solar = save.game.facilities.find(({ tileId }) => tileId === site)!;
      solar.yearsToBuildLeft = solar.yearsToBuild / 2 + YEARS_PER_TICK / 2;
      save.game.speed = "PAUSED";
      return site;
    },
    saveId,
  );

  await page.goto("/");
  await resume.click();
  const map = await returnToTerritoryMap(page);
  const canvas = map.locator("canvas.territory3DCanvas");
  await expect(canvas).toHaveAttribute("data-renderer", "ready");
  const target = map.locator(`[data-map-target="${site}"]`);
  await target.focus();
  await expect(target).toHaveAccessibleDescription(/Under construction/);
  await expect(target).toBeInViewport({ ratio: 0.75 });
  const readPlant = () =>
    canvas.evaluate(
      (element: MapCanvas, id) =>
        element.map3DDiagnostics?.(true).scene?.find((item) => item.id === id),
      `structure:${site}`,
    );
  const rails = await readPlant();
  // A plant on a slope adds the terrain it is fitted to after its stage.
  expect(rails).toMatchObject({
    modelKey: expect.stringMatching(
      /^structure:solar:small:construction:1(:on:|$)/,
    ),
    active: false,
  });
  await target.blur();
  const viewport = map.locator(".territoryMapViewport");
  if (process.env.REVIEW_SCREENSHOT_DIR && !info.project.use.hasTouch) {
    const { x, y, width, height } = (await target.boundingBox())!;
    const { scale } = await readTerritoryMapCamera(viewport);
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.wheel(0, -1200);
    await expect
      .poll(async () => (await readTerritoryMapCamera(viewport)).scale)
      .toBeGreaterThan(scale * 1.8);
    await page.getByRole("button", { name: "pause", exact: true }).hover();
  }
  await reviewScreenshot(viewport, {
    path: info.outputPath("solar-racks.png"),
  });

  await page.getByRole("button", { name: "slow speed", exact: true }).click();
  let panels: Awaited<ReturnType<typeof readPlant>>;
  await expect
    .poll(async () => {
      panels = await readPlant();
      return panels?.modelKey;
    })
    .toMatch(/^structure:solar:small:construction:2(:on:|$)/);
  await page.getByRole("button", { name: "pause", exact: true }).click();
  expect(panels).toMatchObject({ active: false, producing: false });
  expect(panels!.triangles).toBeGreaterThan(rails!.triangles);
  await expect(target).toHaveAccessibleDescription(/Under construction/);
  await reviewScreenshot(viewport, {
    path: info.outputPath("solar-installation.png"),
  });
  await expect(activeSave).toHaveAttribute("data-active-save-id", saveId);
});

test("hail falls on the struck solar site and leaves visibly broken panels during repairs", async ({
  page,
}, info) => {
  const desktop = info.project.name === "desktop-chromium";
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(pinSeed);
  await page.addInitScript(
    (theme) => {
      localStorage.setItem("theme", theme);
      localStorage.setItem("audioEnabled", "false");
    },
    desktop ? "light" : "dark",
  );
  await page.goto("/?scenario=116");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const pause = page.getByRole("button", { name: "pause", exact: true });
  await expect(pause).toBeVisible();
  if ((await pause.getAttribute("aria-pressed")) !== "true")
    await pause.click();
  await expect
    .poll(async () => (await readSavedGame(page))?.scenarioId)
    .toBe(116);

  // Two solar plants on the two vacant sites Burlington has connected.
  const [struck, repairing] = await editSavedGame(page, (save) => {
    loadSimData(save.game.location);
    const tiles = connectedSites(save.game, "Solar")
      .slice(0, 2)
      .map(({ id }) => id);
    expect(tiles).toHaveLength(2);
    for (const tileId of tiles) {
      const facility = getBuildFacilityQuote(
        save.game,
        { name: "Solar", peakW: 6e6 },
        undefined,
        tileId,
      )!;
      expect(facility?.fuel).toBe("Sun");
      save.game = structuredClone(
        gameReducer(
          save.game,
          buildFacility({ facility, financed: false, tileId }),
        ),
      );
      const built = save.game.facilities.find(
        (entry) => entry.tileId === tileId,
      )!;
      expect(built?.fuel).toBe("Sun");
      built.yearsToBuildLeft = 0;
      built.minuteOperational = save.game.date.minute;
    }

    const game = save.game;
    game.date = getDateFromMinute(720, game.startingYear);
    game.speed = "PAUSED";
    game.worldEvents.active = tiles.map((tileId, index) => {
      const facility = game.facilities.find(
        (entry) => entry.tileId === tileId,
      )!;
      return {
        key: `review-hail:${facility.id}`,
        definitionId: HAIL_DEFINITION_ID,
        startsMinute: game.date.minute - (index ? 90 : 15),
        endsMinute: game.date.minute + 180,
        attributes: { hazard: "HAIL", facilityId: facility.id },
        effects: {
          facilityOutputMultipliersById: { [facility.id]: index ? 0.65 : 0.75 },
        },
      };
    });
    return tiles;
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const map = await returnToTerritoryMap(page);
  const canvas = map.locator("canvas.territory3DCanvas");
  await expect(canvas).toHaveAttribute("data-renderer", "ready");
  const fresh = map.locator(`[data-map-target="${struck}"]`);
  await fresh.focus();
  await expect(fresh).toHaveAccessibleDescription(/Hail strike.*75% available/);
  await expect(fresh).toBeInViewport({ ratio: 0.75 });
  await expect(
    map.locator(`[data-map-target="${repairing}"]`),
  ).toHaveAccessibleDescription(/Hail repairs in progress.*65% available/);

  const readRender = (includeScene = false) =>
    canvas.evaluate(
      (element: MapCanvas, inspect) => element.map3DDiagnostics!(inspect),
      includeScene,
    );
  const initial = await readRender(true);
  const hail = initial.scene!.filter(({ id }) => id.startsWith("hail:"));
  expect(hail.map(({ id }) => id)).toEqual([`hail:${struck}`]);
  expect(hail[0].triangles).toBe(12 * 8);
  for (const tileId of [struck, repairing])
    expect(
      initial.scene!.find(({ id }) => id === `structure:${tileId}`)?.modelKey,
    ).toMatch(/^structure:solar-hail-damaged:small(:on:|$)/);
  await fresh.blur();
  await reviewScreenshot(map.locator(".territoryMapViewport"), {
    path: info.outputPath("hail-webgl-map.png"),
  });

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect
    .poll(async () => (await readRender()).phases[`hail:${struck}`])
    .toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(async () => (await readRender()).motionAllowed).toBe(false);
  const held = (await readRender()).phases[`hail:${struck}`];
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  expect((await readRender()).phases[`hail:${struck}`]).toBe(held);
});

test("tile inspection shares the desktop window stack", async ({
  page,
}, info) => {
  test.skip(page.viewportSize()!.width < 900, "The compact map uses one panel");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(pinSeed);
  await page.addInitScript(() => {
    localStorage.setItem("theme", "dark");
    localStorage.setItem("audioEnabled", "false");
  });
  await page.goto("/?scenario=116");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const map = await returnToTerritoryMap(page);
  await expect(map.locator("canvas.territory3DCanvas")).toHaveAttribute(
    "data-renderer",
    "ready",
  );
  const capital = map.locator(`[data-map-target="${HOME_CITY}"]`);
  const fleet = page.getByRole("region", { name: "Fleet", exact: true });
  const agreements = page.getByRole("region", {
    name: "Trade",
    exact: true,
  });
  await page.getByRole("button", { name: "Fleet", exact: true }).click();
  // Keep Burlington accessible between Fleet on the left and Trade on the right.
  const initial = (await fleet.boundingBox())!;
  await dragWindow(
    page,
    fleet.getByRole("heading", { name: "Fleet", exact: true }),
    -initial.x,
    0,
  );
  await fleet.getByRole("button", { name: "Pin Fleet" }).click();
  await page.getByRole("button", { name: "Trade", exact: true }).click();
  const fleetBounds = await fleet.boundingBox();
  const agreementsBounds = await agreements.boundingBox();

  await capital.click();
  const inspector = page.getByRole("dialog", {
    name: "Burlington",
    exact: true,
  });
  await expect(inspector).toBeVisible();
  await expect(fleet).toBeVisible();
  await expect(agreements).toBeVisible();
  await expect(inspector).toHaveAttribute("data-map-window-front", "true");
  const heading = inspector.getByRole("heading", {
    name: "Burlington",
    exact: true,
  });
  await expect(heading).toBeFocused();
  await expect(
    inspector.getByRole("button", { name: "Close tile", exact: true }),
  ).toBeInViewport({ ratio: 1 });
  await expect(inspector.locator(".mapWindowResizeEdge")).toHaveCount(0);
  const placement = await inspector.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const tray = element.parentElement!.getBoundingClientRect();
    return {
      right: tray.right - box.right,
      top: box.top - tray.top,
      width: box.width,
      height: box.height,
      availableWidth: tray.width,
      availableHeight: tray.height,
    };
  });
  expect(placement.right).toBe(0);
  expect(placement.top).toBe(0);
  expect(placement.width).toBeLessThanOrEqual(placement.availableWidth);
  expect(placement.height).toBeLessThanOrEqual(placement.availableHeight);
  await expect
    .poll(() =>
      inspector
        .locator(".tileWorkspaceBody")
        .evaluate((body) => body.scrollHeight - body.clientHeight),
    )
    .toBeLessThanOrEqual(1);
  expect(await fleet.boundingBox()).toEqual(fleetBounds);
  expect(await agreements.boundingBox()).toEqual(agreementsBounds);
  await expect(capital).toHaveAttribute("aria-pressed", "true");
  await capital.click({ trial: true });
  await reviewScreenshot(page.locator(".gameStage"), {
    path: info.outputPath("tile-window-stack.png"),
    animations: "disabled",
    scale: "css",
  });

  const fixedBounds = await inspector.boundingBox();
  await dragWindow(page, heading, -64, 40);
  expect(await inspector.boundingBox()).toEqual(fixedBounds);
  const sameWindow = await inspector.elementHandle();
  // The tile north of Burlington's upper neighbor; its inspector is named for its terrain.
  const nextTile = map.locator('[data-map-target="frontier:0:-2"]');
  const nextTerrain = (await nextTile.getAttribute(
    "data-terrain",
  )) as TerrainType;
  await nextTile.press("Enter");
  await expect(inspector).toHaveCount(0);
  await expect(nextTile).toHaveAttribute("aria-pressed", "true");
  expect(
    await sameWindow!.evaluate(
      (element) => document.querySelector("#tool-TILE") === element,
    ),
  ).toBe(true);
  const emptyInspector = page.getByRole("dialog", {
    name: TERRAIN_LABELS[nextTerrain],
    exact: true,
  });
  await expect(emptyInspector).toBeVisible();
  await expect
    .poll(() =>
      emptyInspector.evaluate(
        (element, width) => width / element.getBoundingClientRect().width,
        placement.width,
      ),
    )
    .toBeCloseTo(1.3, 1);
  await capital.click();
  await expect(inspector).toHaveAttribute("data-map-window-front", "true");

  const tradeTrigger = page.getByRole("button", {
    name: "Trade",
    exact: true,
  });
  await tradeTrigger.click();
  await expect(agreements).toHaveAttribute("data-map-window-front", "true");
  await page.keyboard.press("Escape");
  await expect(agreements).toHaveCount(0);
  await expect(tradeTrigger).toBeFocused();
  await expect(tradeTrigger).toHaveCSS("outline-style", "solid");
  await expect(inspector).toHaveAttribute("data-map-window-front", "true");
  await page.keyboard.press("Escape");
  await expect(inspector).toHaveCount(0);
  await expect(capital).toHaveAttribute("aria-pressed", "false");
  await expect(capital).toBeFocused();
  await expect(capital).toHaveCSS("outline-style", "none");
  await expect(capital.locator("strong")).toHaveCSS("outline-style", "none");
  await expect(fleet).toBeVisible();

  await capital.press("Enter");
  await expect(inspector).toBeVisible();
  await fleet.getByRole("button", { name: "Close Fleet", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(fleet).toHaveCount(0);
  await expect(inspector).toBeVisible();
  await expect(inspector).toHaveAttribute("data-map-window-front", "true");
  await map.getByRole("region", { name: "Regional map", exact: true }).click({
    position: { x: 4, y: 4 },
  });
  await expect(inspector).toHaveCount(0);
});

test("Fleet stays reachable when Build opens beside pinned windows", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop-chromium", "Floating map windows");
  await page.setViewportSize({ width: 1130, height: 900 });
  await startPausedMap(page, "dark");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const fleet = page.getByRole("region", { name: "Fleet", exact: true });
  const rail = page.getByRole("complementary", { name: "Build facilities" });
  const edge = (side: string) =>
    fleet.locator(`.mapWindowResizeEdge[data-edge="${side}"]`);
  const checkHandles = async () => {
    for (const side of ["nw", "w"]) {
      expect(
        await edge(side).evaluate((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return (
            document.elementFromPoint(x + width / 2, y + height / 2) === el
          );
        }),
        side,
      ).toBe(true);
    }
    await rail.getByRole("button").first().click({ trial: true });
  };
  await button("Fleet").click();
  await button("Pin Fleet").click();
  await button("Insights").click();
  await button("Build").click();
  await expect(page.getByRole("tab", { name: "Generators" })).toBeVisible();
  await expect(button("Pin Build")).toHaveAttribute("aria-pressed", "false");
  await button("Fleet").click();
  await expect(fleet).toHaveAttribute("data-map-window-front", "true");
  await test.step("Fleet receives pointer input beside the rail", async () => {
    await checkHandles();
    await info.attach(
      "repair-proof:Fleet receives pointer input beside the rail",
      { body: "passed", contentType: "text/plain" },
    );
  });
  const header = (await fleet.locator(".gameToolHeader").boundingBox())!;
  await page.mouse.move(header.x + 40, header.y + 20);
  await page.mouse.down();
  await page.mouse.move(0, header.y + 20);
  await page.mouse.up();
  await checkHandles();
  const before = (await fleet.boundingBox())!;
  const west = (await edge("w").boundingBox())!;
  await page.mouse.move(west.x + 4, west.y + west.height / 2);
  await page.mouse.down();
  await page.mouse.move(west.x + 28, west.y + west.height / 2);
  await page.mouse.up();
  const resized = (await fleet.boundingBox())!;
  expect(resized.x).toBe(before.x + 24);
  expect(resized.x + resized.width).toBe(before.x + before.width);
  await button("Build").click();
  await button("Pin Build").click();
  await expect(button("Pin Build")).toHaveAttribute("aria-pressed", "true");
  await page.goto("/");
  await button("Continue").click();
  await button("Fleet").click();
  await expect(rail).toBeVisible();
  await expect.poll(() => fleet.boundingBox()).toEqual(resized);
  await checkHandles();
});
