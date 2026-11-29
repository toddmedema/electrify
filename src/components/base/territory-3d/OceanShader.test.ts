import { OCEAN_FRAGMENT, OCEAN_SPRAY_SHIFT, surfShore } from "./OceanShader";

it("drops spray displacement when the zoom detail fade reaches zero", () => {
  const shore = 0.05;
  const spray = 1;
  expect(surfShore(shore, spray, 0)).toBeCloseTo(shore);
  expect(surfShore(shore, spray, 1)).toBeCloseTo(
    shore + 0.5 * OCEAN_SPRAY_SHIFT,
  );
  expect(OCEAN_FRAGMENT).toContain(
    `(spray - 0.5) * ${OCEAN_SPRAY_SHIFT.toFixed(6)} * detail`,
  );
  expect(OCEAN_FRAGMENT).toContain(
    "float shelf = (1.0 - smoothstep(0.006, 0.02, abs(shore - 0.16 - (swell - 0.5) * 0.04)))",
  );
});
