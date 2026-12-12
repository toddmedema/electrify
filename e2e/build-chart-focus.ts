import { expect, type Locator } from "@playwright/test";

/** The inner edge of the visible ring should clear both the caption and plot. */
export async function expectBuildChartFocusClearance(chart: Locator) {
  const clearance = await chart.evaluate((element: HTMLElement) => {
    const group = element.getBoundingClientRect();
    const scale = group.width / element.offsetWidth;
    const offset = parseFloat(getComputedStyle(element).outlineOffset) * scale;
    const bounds = [".buildOptionOutputCaption", "svg"].map((selector) =>
      element.querySelector(selector)!.getBoundingClientRect(),
    );
    return {
      top: Math.min(...bounds.map((box) => box.top)) - (group.top - offset),
      left: Math.min(...bounds.map((box) => box.left)) - (group.left - offset),
      bottom:
        group.bottom + offset - Math.max(...bounds.map((box) => box.bottom)),
      right: group.right + offset - Math.max(...bounds.map((box) => box.right)),
    };
  });
  for (const [edge, gap] of Object.entries(clearance)) {
    expect(
      gap,
      `chart highlight clearance at the ${edge}`,
    ).toBeGreaterThanOrEqual(3);
  }
}
