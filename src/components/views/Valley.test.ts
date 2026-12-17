import { solarTilt } from "./Valley";

test("solar racks face east at dawn, level at noon, then face west and stow overnight", () => {
  const dawn = solarTilt(0);
  expect(dawn).toBeLessThan(0);
  expect(solarTilt(Math.PI / 4)).toBeGreaterThan(dawn);
  expect(solarTilt(Math.PI / 2)).toBeCloseTo(0);
  expect(solarTilt(Math.PI)).toBeCloseTo(-dawn);
  expect(solarTilt(1.5 * Math.PI)).toBeCloseTo(0);
  expect(solarTilt(2 * Math.PI)).toBeCloseTo(dawn);
});
