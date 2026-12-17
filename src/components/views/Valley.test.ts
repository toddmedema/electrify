import { createValleyFrame, solarTilt } from "./Valley";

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
