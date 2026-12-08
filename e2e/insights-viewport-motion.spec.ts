import { enableMapFallback, expect, test } from "./fixtures";
import { openFleet, openPane } from "./layout";
import { pauseBrowserClock } from "./browser-clock";

declare global {
  interface Window {
    /** Per-frame observations of the supply-and-demand chart's own canvas. */
    __insightsViewport?: {
      /** Draw passes since the probe attached: every uPlot redraw clears the canvas once. */
      redraws: number;
      /** Text positions of the most recent completed draw, in device pixels. */
      labels: string;
    };
  }
}

// The Supply & Demand chart of the default overview layer.
const CHART_CANVAS = "#chartForecastSupplyDemand .u-wrap > canvas";

test("insights charts ease to the range a button requests", async ({
  page,
}) => {
  test.setTimeout(120_000);
  // Drive the chart's easing frames on a fake clock so the motion is observable,
  // and opt out of CI's default reduced-motion emulation where a motion contract lives.
  await page.clock.install();
  // The map keeps redrawing every faked frame; a shared machine spends real time in
  // WebGL while runFor advances, so measure the charts with the map on its fallback.
  await enableMapFallback(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem("audioEnabled", "false");
    localStorage.setItem("theme", "light");
    Math.random = () => 0.25;
  });
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const insights = page.locator(".insights:visible");
  await openFleet(page);
  await openPane(
    insights,
    page.getByRole("button", { name: "Insights", exact: true }),
  );
  await page.locator(CHART_CANVAS).first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  // Let the reduced-motion emulation settle, then freeze time for the observation.
  await page.clock.runFor(100);
  await pauseBrowserClock(page);

  // uPlot paints its axis labels as canvas text, so the DOM never shows them. Sample
  // what the chart actually draws: the buffer resets on every draw pass, and the
  // positions it collects only move when the chart's scale moves.
  await page.evaluate((selector) => {
    const probe = { redraws: 0, labels: "" };
    window.__insightsViewport = probe;
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function (
      ...args: [number, number, number, number]
    ) {
      if (this.canvas.matches(selector)) {
        probe.redraws++;
        probe.labels = "";
      }
      return clear.apply(this, args);
    };
    const fill = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (
      text: string,
      x: number,
      y: number,
      ...rest: unknown[]
    ) {
      if (this.canvas.matches(selector))
        probe.labels += `${Math.round(x)},${Math.round(y)}|`;
      return fill.apply(this, [text, x, y, ...rest] as Parameters<typeof fill>);
    };
  }, CHART_CANVAS);

  const range = () =>
    page.evaluate(() => {
      const root = document.querySelector("#chartForecastSupplyDemand");
      return [
        Number(root?.getAttribute("data-viewport-min")),
        Number(root?.getAttribute("data-viewport-max")),
      ] as const;
    });
  const drawing = () =>
    page.evaluate(() => ({
      redraws: window.__insightsViewport?.redraws ?? -1,
      labels: window.__insightsViewport?.labels ?? "",
    }));
  // A settled move stops drawing and keeps its final positions.
  const expectSettled = async (quietMs = 1000) => {
    const settled = await drawing();
    await page.clock.runFor(quietMs);
    const quiet = await drawing();
    expect(quiet.labels).toBe(settled.labels);
    expect(quiet.redraws).toBe(settled.redraws);
    return settled;
  };

  const [min0, max0] = await range();
  const initial = { min: min0, max: max0, span: max0 - min0 };
  expect(initial.min).toBe(0);
  const baseline = await drawing();
  const zoomIn = insights.getByRole("button", { name: "Zoom in", exact: true });

  // Zoom in twice: deep enough that the fit back is a visible travel, wide enough
  // that the chart keeps its monthly (not hourly) variant throughout.
  for (let zoom = 0; zoom < 2; zoom++) {
    await zoomIn.click();
    await page.clock.runFor(700);
  }
  const [minZ, maxZ] = await range();
  expect(maxZ - minZ).toBeCloseTo(initial.span / 4, -1);
  const settledZoom = await expectSettled();
  expect(settledZoom.labels).not.toBe(baseline.labels);

  // One zoom out is one step wider around the window's own center: the same
  // increment a zoom in uses, not a leap back to the scenario horizon.
  await insights.getByRole("button", { name: "Zoom out", exact: true }).click();
  const [minO, maxO] = await range();
  expect(maxO - minO).toBeCloseTo((maxZ - minZ) * 2, -1);
  expect(maxO - minO).not.toBeCloseTo(initial.span, -1);
  await page.clock.runFor(700);
  await expectSettled(500);

  // Panning slides the settled range over; its state lands at once.
  const beforePan = await range();
  await insights
    .getByRole("button", { name: "Pan later", exact: true })
    .click();
  const afterPan = await range();
  expect(afterPan[0] - beforePan[0]).toBeCloseTo(
    (afterPan[1] - afterPan[0]) * 0.25,
    -1,
  );
  expect(afterPan[1] - afterPan[0]).toBeCloseTo(
    beforePan[1] - beforePan[0],
    -1,
  );
  const beforePanDrawing = await drawing();
  await page.clock.runFor(150);
  const midPan = await drawing();
  expect(midPan.redraws).toBeGreaterThan(beforePanDrawing.redraws);
  expect(midPan.labels).not.toBe(beforePanDrawing.labels);
  await page.clock.runFor(500);
  const settledPan = await expectSettled();
  expect(settledPan.labels).not.toBe(beforePanDrawing.labels);

  // Fitting the full timeline eases the canvas the whole way back.
  const fit = insights.getByRole("button", { name: "Fit full timeline" });
  await fit.click();
  const [minF, maxF] = await range();
  expect(minF).toBe(initial.min);
  expect(maxF).toBe(initial.max);
  await expect(fit).toBeDisabled();
  const beforeFitDrawing = await drawing();
  await page.clock.runFor(250);
  const midFit = await drawing();
  expect(midFit.redraws).toBeGreaterThan(beforeFitDrawing.redraws);
  expect(midFit.labels).not.toBe(beforeFitDrawing.labels);
  await page.clock.runFor(500);
  const settledFit = await expectSettled();
  expect(settledFit.labels).not.toBe(beforeFitDrawing.labels);
});
