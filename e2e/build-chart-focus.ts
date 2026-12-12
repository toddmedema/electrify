import { expect, type Locator } from "@playwright/test";

/** The inner edge of the visible ring should clear both the caption and plot. */
export async function expectBuildChartFocusClearance(chart: Locator) {
  const clearance = await chart.evaluate((element: HTMLElement) => {
    const group = element.getBoundingClientRect();
    const scale = group.width / element.offsetWidth;
    const style = getComputedStyle(element);
    const offset = parseFloat(style.outlineOffset) * scale;
    const width = parseFloat(style.outlineWidth) * scale;
    const caption = element.querySelector(".buildOptionOutputCaption")!;
    const text = document.createRange();
    text.selectNodeContents(caption);
    const bounds: DOMRectReadOnly[] = [
      caption.getBoundingClientRect(),
      text.getBoundingClientRect(),
      element.querySelector("svg")!.getBoundingClientRect(),
    ];
    // The selected-month circle paints beyond the SVG viewport at either endpoint.
    const marker = element.querySelector(".sparklineMarker");
    if (marker) {
      const { x, y, width, height } = marker.getBoundingClientRect();
      const stroke =
        (parseFloat(getComputedStyle(marker).strokeWidth) * scale) / 2;
      bounds.push(
        new DOMRectReadOnly(
          x - stroke,
          y - stroke,
          width + 2 * stroke,
          height + 2 * stroke,
        ),
      );
    }
    const inner = {
      top: group.top - offset,
      left: group.left - offset,
      bottom: group.bottom + offset,
      right: group.right + offset,
    };
    const clip = { top: 0, left: 0, bottom: innerHeight, right: innerWidth };
    for (
      let parent = element.parentElement;
      parent;
      parent = parent.parentElement
    ) {
      const size = parent.getBoundingClientRect();
      const parentStyle = getComputedStyle(parent);
      const top = size.top + parent.clientTop * scale;
      const left = size.left + parent.clientLeft * scale;
      if (parentStyle.overflowY !== "visible") {
        clip.top = Math.max(clip.top, top);
        clip.bottom = Math.min(clip.bottom, top + parent.clientHeight * scale);
      }
      if (parentStyle.overflowX !== "visible") {
        clip.left = Math.max(clip.left, left);
        clip.right = Math.min(clip.right, left + parent.clientWidth * scale);
      }
    }
    return {
      clearance: {
        top: Math.min(...bounds.map((box) => box.top)) - inner.top,
        left: Math.min(...bounds.map((box) => box.left)) - inner.left,
        bottom: inner.bottom - Math.max(...bounds.map((box) => box.bottom)),
        right: inner.right - Math.max(...bounds.map((box) => box.right)),
      },
      unclipped: {
        top: inner.top - width - clip.top,
        left: inner.left - width - clip.left,
        bottom: clip.bottom - inner.bottom - width,
        right: clip.right - inner.right - width,
      },
    };
  });
  for (const [edge, gap] of Object.entries(clearance.clearance)) {
    expect(
      gap,
      `chart highlight clearance at the ${edge}`,
    ).toBeGreaterThanOrEqual(3);
  }
  for (const [edge, gap] of Object.entries(clearance.unclipped)) {
    expect(
      gap,
      `chart highlight is not clipped at the ${edge}`,
    ).toBeGreaterThanOrEqual(0);
  }
}
