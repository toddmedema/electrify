import {
  OCEAN_FRAGMENT,
  OCEAN_SPRAY_SHIFT,
  shoreRingTerms,
  surfShore,
} from "./OceanShader";
import { SHORE_RING_POSITIONS } from "./Shoreline";

it("reads each shore mask bit from that bit's own ring position", () => {
  const terms = shoreRingTerms();
  expect(terms).toHaveLength(SHORE_RING_POSITIONS.length);
  terms.forEach((term, bit) => {
    const [x, z] = SHORE_RING_POSITIONS[bit];
    const [nextX, nextZ] = SHORE_RING_POSITIONS[(bit + 1) % terms.length];
    expect(term.bit).toBe(bit);
    expect(term.x).toBeCloseTo(x, 6);
    expect(term.z).toBeCloseTo(z, 6);
    expect(term.glsl).toContain(`1u << ${bit}u`);
    expect(term.glsl).toContain(`vec2(${x.toFixed(6)}, ${z.toFixed(6)})`);
    expect(term.glsl).not.toContain(
      `vec2(${nextX.toFixed(6)}, ${nextZ.toFixed(6)})`,
    );
    expect(OCEAN_FRAGMENT).toContain(term.glsl);
  });
  for (const bit of [0, 6, 17])
    expect(terms[bit].glsl).toContain(
      `vec2(${SHORE_RING_POSITIONS[bit][0].toFixed(6)}, ${SHORE_RING_POSITIONS[bit][1].toFixed(6)})`,
    );
});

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
