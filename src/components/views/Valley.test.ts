import { createValleyFrame, solarTilt, valleyForeground } from "./Valley";

test("solar racks face east at dawn, level at noon, then face west and stow overnight", () => {
  const dawn = solarTilt(0);
  expect(dawn).toBeLessThan(0);
  expect(solarTilt(Math.PI / 4)).toBeGreaterThan(dawn);
  expect(solarTilt(Math.PI / 2)).toBeCloseTo(0);
  expect(solarTilt(Math.PI)).toBeCloseTo(-dawn);
  expect(solarTilt(1.5 * Math.PI)).toBeCloseTo(0);
  expect(solarTilt(2 * Math.PI)).toBeCloseTo(dawn);
});

test.each([60, 63, 120])(
  "the valley paints 60 times per second at %i Hz",
  (hz) => {
    const paint = jest.fn();
    const frame = createValleyFrame(paint);
    for (let i = 0; i < hz; i++) frame((i * 1000) / hz);
    paint.mockClear();
    for (let i = hz; i < 2 * hz; i++) frame((i * 1000) / hz);
    expect(paint).toHaveBeenCalledTimes(60);
  },
);

test("the valley skips missed frames and paints the current scene time", () => {
  const paint = jest.fn();
  const frame = createValleyFrame(paint);
  frame(0);
  frame(7500);
  frame(7501);
  expect(paint.mock.calls).toEqual([[0], [7.5]]);
});

// The canvas crops the 1280-unit landscape from the right on taller screens.
const widths = [
  360 / Math.fround(944 / 760), // 360 × 944 with the canvas transform rounded to float32.
  244,
  323,
  365,
  513,
  645,
  759,
  760,
  761,
  845,
  878,
  1024,
  1188,
  1280,
];

test.each(widths)(
  "solar racks stand on the right bank at scene width %i",
  (right) => {
    const { center, span, racks } = valleyForeground(right);
    expect(racks.length).toBeGreaterThan(0);
    for (const { x, scale } of racks) {
      // Project the outer glass and backing corners through the tracker sweep.
      for (const phase of [0, Math.PI / 2, Math.PI]) {
        const tilt = solarTilt(phase);
        const left = x - scale * (49 * Math.cos(tilt) + 24 * 0.32);
        const edge = x + scale * (49 * Math.cos(tilt) + 20 * 0.32);
        expect(left).toBeGreaterThan(center + span / 2);
        expect(edge).toBeLessThan(right);
      }
    }
  },
);

test.each(widths)(
  "rack feet are on visible ground at scene width %i",
  (right) => {
    const { narrow, racks, bankTop } = valleyForeground(right);
    for (const { footY } of racks) {
      expect(footY).toBeGreaterThan(bankTop);
      expect(footY - (narrow ? 72 : 0)).toBeLessThan(720);
    }
  },
);

test.each([
  [723, 641, 0],
  [769, 742, 0],
  [989, 730, 1],
  [1280, 800, 2],
])(
  "front row clears centered home links at %i × %i",
  (width, height, count) => {
    const right = Math.min(1280, (width * 760) / height);
    const { racks } = valleyForeground(right, width);
    const front = racks.filter((rack) => rack.footY > 650);
    expect(front).toHaveLength(count);
    for (const { x, scale } of front) {
      expect(((x - 57 * scale) * width) / right).toBeGreaterThan(
        width / 2 + 340,
      );
    }
  },
);
