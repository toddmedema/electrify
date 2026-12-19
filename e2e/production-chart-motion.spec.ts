import path from "node:path";
import type { MapCanvas } from "../src/components/base/territory-3d/Types";
import { TICK_MINUTES, TICK_MS } from "../src/Constants";
import {
  expect,
  type Locator,
  type Page,
  test,
  enableMapFallback,
} from "./fixtures";
import { openFleet } from "./layout";
import { pauseBrowserClock } from "./browser-clock";

declare global {
  interface Window {
    __productionMotion?: {
      boundary: number;
      canvasDraws: number;
      stopSampling?: () => {
        samples: MotionSample[];
        canvasDraws: number;
        boundaryMoved: boolean;
      };
    };
    __reducedMotionChange?: Promise<void>;
  }
}
type MotionSample = { x: number; at: number; boundary: number };

function interpolates(samples: MotionSample[]) {
  return (
    samples
      .slice(1)
      .filter(
        (sample, i) =>
          sample.x > samples[i].x &&
          sample.at - samples[i].at > 0 &&
          sample.at - samples[i].at < 150,
      ).length >= 2
  );
}
async function openChart(page: Page, theme: string, interfaceScale: number) {
  await page.addInitScript(
    ({ mode, size }) => {
      localStorage.clear();
      localStorage.setItem("audioEnabled", "false");
      localStorage.setItem("theme", mode);
      localStorage.setItem("interfaceScale", String(size));
      Math.random = () => 0.25;
    },
    { mode: theme, size: interfaceScale },
  );
  await page.goto("/?scenario=103");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const pane = page.locator(".facilities:visible");
  await openFleet(page);
  await page.locator("#chartSupplyDemand .u-wrap > canvas").waitFor();
  await page.evaluate(() => document.fonts.ready);
  // Scenario 103's first forecast replaces its pending mission headline with an announced
  // event. The worker runs outside the test clock and can still change the mobile row height.
  await expect(
    page
      .getByRole("button", { name: "Events", exact: true })
      .getByText(/^(Upcoming|Next):/),
  ).toBeVisible();
  return pane;
}

async function start(
  page: Page,
  theme: string,
  interfaceScale = 1,
  readyMap?: Locator,
) {
  // Drive the real chart/tick timers on one clock. Shared-runner scheduling must not turn
  // a 100 ms midpoint into a >150 ms gap or move ticks outside the observation window.
  await page.clock.install();
  const pane = await openChart(page, theme, interfaceScale);
  await readyMap?.waitFor();
  await pauseBrowserClock(page);
  await page.evaluate(() => {
    const probe = {
      boundary: 0,
      canvasDraws: 0,
    };
    window.__productionMotion = probe;
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      if (this.canvas.matches("#chartSupplyDemand .u-wrap > canvas"))
        probe.canvasDraws++;
      return clear.apply(this, args);
    };
    const drawImage = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (
      ...args: [CanvasImageSource, number, number, ...number[]]
    ) {
      const [source, , sourceY, , , x, y, width] = args;
      if (
        args.length === 9 &&
        this.canvas.matches("#chartSupplyDemand .u-wrap > canvas") &&
        source instanceof HTMLCanvasElement &&
        sourceY === 0 &&
        y > 0 &&
        source.getContext("2d")!.getLineDash().length === 0
      ) {
        // The cached solid stroke is clipped at the historic/forecast boundary.
        probe.boundary = (x + width) / devicePixelRatio;
      }
      return Reflect.apply(drawImage, this, args);
    };
  });
  await page.mouse.move(0, 0);
  return pane;
}
async function setReducedMotion(
  page: Page,
  reducedMotion: "reduce" | "no-preference",
) {
  // The chart snaps from its own matchMedia change listener. This one is registered later, so
  // it resolves after the chart has reacted, before the next sample starts.
  await page.evaluate(() => {
    window.__reducedMotionChange = new Promise((resolve) =>
      window
        .matchMedia("(prefers-reduced-motion: reduce)")
        .addEventListener("change", () => resolve(), { once: true }),
    );
  });
  await page.emulateMedia({ reducedMotion });
  await page.evaluate(() => window.__reducedMotionChange);
}
async function sample(page: Page) {
  // Collect in the page while Playwright advances the clock. Each rendered
  // frame is observed without a separate browser call for each sample.
  await page.evaluate(() => {
    const probe = window.__productionMotion!;
    const initialBoundary = probe.boundary;
    const samples: MotionSample[] = [];
    let boundaryMoved = false;
    let frame: number;
    probe.canvasDraws = 0;
    const record = () => {
      const marker = document.querySelector<HTMLElement>(
        "#chartSupplyDemand [data-production-now]",
      );
      const boundary = probe.boundary;
      boundaryMoved ||= boundary !== initialBoundary;
      if (marker && getComputedStyle(marker).display !== "none") {
        const x =
          marker.getBoundingClientRect().x -
          marker.parentElement!.getBoundingClientRect().x;
        const previous = samples.at(-1);
        if (!previous || x !== previous.x || boundary !== previous.boundary)
          samples.push({ x, at: performance.now(), boundary });
      }
    };
    const recordFrame = () => {
      record();
      frame = requestAnimationFrame(recordFrame);
    };
    frame = requestAnimationFrame(recordFrame);
    probe.stopSampling = () => {
      cancelAnimationFrame(frame);
      record();
      probe.stopSampling = undefined;
      return { samples, canvasDraws: probe.canvasDraws, boundaryMoved };
    };
  });
  await page.clock.runFor(600);
  return page.evaluate(() => window.__productionMotion!.stopSampling!());
}

function readyMap(page: Page) {
  return page.locator('canvas.territory3DCanvas[data-renderer="ready"]');
}

async function warmUpChart(
  page: Page,
  appbar: Locator,
  map: Locator,
  warmupTicks: number,
) {
  const readMap = () =>
    map.evaluate((canvas: MapCanvas) => canvas.map3DDiagnostics!());
  const clock = appbar.locator("[data-game-minute]");
  await expect(clock).toHaveAttribute("data-game-minute", /^\d+$/);
  const minute = Number(await clock.getAttribute("data-game-minute"));
  await appbar.getByRole("button", { name: "slow speed", exact: true }).click();
  const initialMap = await readMap();
  // Warm up one simulation tick per step. During setup we only need the chart
  // to reach its settled position; runFor would also paint the High map between
  // those ticks. The 600 ms sample below still exercises every animation frame.
  for (let tick = 0; tick < warmupTicks; tick++)
    await page.clock.fastForward(TICK_MS.SLOW);
  const warmedMap = await readMap();
  await expect(clock).toHaveAttribute(
    "data-game-minute",
    String(minute + warmupTicks * TICK_MINUTES),
  );
  await test.step("chart warmup paints at most once per game tick", async () => {
    expect(warmedMap.graphicsQuality).toBe("high");
    expect(warmedMap.motionAllowed).toBe(true);
    const frames = warmedMap.frames - initialMap.frames;
    expect(frames).toBeGreaterThan(0);
    expect(frames).toBeLessThanOrEqual(warmupTicks);
    await test
      .info()
      .attach("repair-proof:chart warmup paints at most once per game tick", {
        body: "passed",
        contentType: "text/plain",
      });
  });
}

async function startMotion(page: Page, projectName: string, map?: Locator) {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  if (projectName === "desktop-chromium")
    await page.setViewportSize({ width: 1920, height: 1080 });
  const pane = await start(
    page,
    projectName.startsWith("mobile") ? "dark" : "light",
    1,
    map,
  );
  const appbar = page.locator("#appbar:visible").first();
  const chart = pane.getByRole("img", {
    name: /electricity supply and demand over the day/,
  });
  // The label stays clamped near the day's edges, then moves with the guide.
  if (map) await warmUpChart(page, appbar, map, 6);
  else {
    await appbar
      .getByRole("button", { name: "slow speed", exact: true })
      .click();
    await page.clock.runFor(1200);
  }
  return { chart, appbar };
}

test("1x advances the desktop chart and default High map together", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop-chromium");
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openChart(page, "light", 1);

  const canvas = page.locator("canvas.territory3DCanvas");
  await expect(canvas).toHaveAttribute("data-renderer", "ready");
  const readMap = () =>
    canvas.evaluate((map: MapCanvas) => map.map3DDiagnostics!());
  const appbar = page.locator("#appbar:visible").first();
  await appbar.getByRole("button", { name: "slow speed", exact: true }).click();
  const marker = page.locator("#chartSupplyDemand [data-production-now]");
  await expect(marker).toBeVisible();
  const clock = appbar.locator("[data-game-minute]");
  const minute = await clock.getAttribute("data-game-minute");
  expect(minute).toMatch(/^\d+$/);
  const initial = await readMap();
  expect(initial.graphicsQuality).toBe("high");
  expect(initial.motionAllowed).toBe(true);
  const position = () => marker.evaluate((el) => el.getBoundingClientRect().x);
  const x = await position();
  await expect.poll(position).not.toBe(x);
  await expect(clock).not.toHaveAttribute("data-game-minute", minute!);
  await expect
    .poll(async () => (await readMap()).frames)
    .toBeGreaterThan(initial.frames);
});

test("1x smoothly advances Now with stationary curves and snaps for inspection", async ({
  page,
}, info) => {
  const map =
    info.project.name === "desktop-chromium" ? readyMap(page) : undefined;
  const { chart } = await startMotion(page, info.project.name, map);
  const canvas = chart.locator(".u-wrap > canvas");
  // Starting playback can finish status/layout changes; anchor the stationary-curve
  // observation after their debounced chart rebuild, before sampling ongoing ticks.
  const bounds = await canvas.boundingBox();
  const motion = await sample(page);
  expect(interpolates(motion.samples)).toBe(true);
  expect(motion.samples.every(({ x, boundary }) => x >= boundary - 0.01)).toBe(
    true,
  );
  expect(motion.samples.some(({ x, boundary }) => x > boundary + 0.1)).toBe(
    true,
  );
  expect(
    motion.samples.some(({ x, boundary }) => Math.abs(x - boundary) < 0.01),
  ).toBe(true);
  expect(
    new Set(motion.samples.map(({ boundary }) => boundary)).size,
  ).toBeGreaterThan(1);
  expect(motion.canvasDraws).toBeGreaterThan(0);
  expect(motion.canvasDraws).toBeLessThanOrEqual(5);
  expect(await canvas.boundingBox()).toEqual(bounds);
  if (process.env.REVIEW_SCREENSHOT_DIR) {
    // Capture the midpoint so the guide visibly leads the historic boundary.
    await page.clock.runFor(100);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: path.join(
        process.env.REVIEW_SCREENSHOT_DIR,
        `chart-motion-${info.project.name}.png`,
      ),
    });
  }
  await chart.focus();
  await chart.press("Enter");
  await expect(chart.locator(".chartTooltip")).toContainText("Total supply");
  const inspected = await sample(page);
  expect(inspected.samples.length).toBeGreaterThan(0);
  expect(
    inspected.samples.every(({ x, boundary }) => Math.abs(x - boundary) < 0.01),
  ).toBe(true);
  expect(inspected.samples.length).toBeLessThanOrEqual(5);
  await chart.press("Escape");
  await expect(chart.locator(".chartTooltip")).toBeHidden();
});

test("Now responds to speed changes and stops at Pause after inspection", async ({
  page,
}, info) => {
  await enableMapFallback(page);
  const { chart, appbar } = await startMotion(page, info.project.name);
  await chart.focus();
  await chart.press("Enter");
  await expect(chart.locator(".chartTooltip")).toContainText("Total supply");
  await chart.press("Escape");
  await expect(chart.locator(".chartTooltip")).toBeHidden();
  await appbar
    .getByRole("button", { name: "normal speed", exact: true })
    .click();
  expect((await sample(page)).samples).toHaveLength(0);
  await appbar.getByRole("button", { name: "slow speed", exact: true }).click();
  expect(interpolates((await sample(page)).samples)).toBe(true);
  await expect(chart.locator(".chartTooltip")).toBeHidden();
  const pause = appbar.getByRole("button", { name: "pause", exact: true });
  await pause.click();
  await expect(pause).toHaveAttribute("aria-pressed", "true");
  const clock = appbar.locator("[data-game-minute]");
  const minute = await clock.getAttribute("data-game-minute");
  expect(minute).toMatch(/^\d+$/);
  const paused = await sample(page);
  expect(paused.samples).toHaveLength(0);
  expect(paused.boundaryMoved).toBe(false);
  await expect(clock).toHaveAttribute("data-game-minute", minute!);
});

test("reduced motion can change during 1x play without leaving interpolation active", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await start(page, "dark");
  await page
    .locator("#appbar:visible")
    .first()
    .getByRole("button", { name: "slow speed", exact: true })
    .click();
  await page.clock.runFor(1200);
  expect((await sample(page)).samples.length).toBeLessThanOrEqual(5);
  await setReducedMotion(page, "no-preference");
  expect(interpolates((await sample(page)).samples)).toBe(true);
  await setReducedMotion(page, "reduce");
  expect((await sample(page)).samples.length).toBeLessThanOrEqual(5);
});

test.describe("larger chart text at high pixel density", () => {
  test.use({ deviceScaleFactor: 2 });
  test("Now stays above the plot and inside its canvas", async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "desktop-chromium");
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const map = readyMap(page);
    await start(page, "dark", 1.25, map);
    await warmUpChart(page, page.locator("#appbar:visible").first(), map, 10);
    const marker = page.locator("#chartSupplyDemand [data-production-now]");
    await expect(marker).toBeVisible();
    const label = await marker.locator("span").boundingBox();
    const plot = await page.locator("#chartSupplyDemand .u-over").boundingBox();
    const canvas = await page
      .locator("#chartSupplyDemand .u-wrap > canvas")
      .boundingBox();
    expect(label!.y + label!.height).toBeLessThan(plot!.y);
    expect(label!.x).toBeGreaterThanOrEqual(canvas!.x);
    expect(label!.x + label!.width).toBeLessThanOrEqual(
      canvas!.x + canvas!.width,
    );
    await expect(marker.locator("span")).toHaveCount(1);
    const motion = await sample(page);
    expect(interpolates(motion.samples)).toBe(true);
    expect(motion.canvasDraws).toBeLessThanOrEqual(5);
  });
});
