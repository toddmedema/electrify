import { OCEAN_FRAGMENT, OCEAN_SPRAY_SHIFT, surfShore } from "./OceanShader";
import { SHORE_RING_POSITIONS } from "./Shoreline";

const HEX_EDGE = { x: -0.866025404, y: 0.5, z: 0.577350269 };

/** The shader's hex-edge distance, so a test can run one shore bit. */
function hexEdgeDistance(x: number, z: number) {
  let px = Math.abs(z);
  let py = Math.abs(x);
  const toward = Math.min(HEX_EDGE.x * px + HEX_EDGE.y * py, 0);
  px -= 2 * toward * HEX_EDGE.x;
  py -= 2 * toward * HEX_EDGE.y;
  const limit = HEX_EDGE.z * 0.5;
  px -= Math.min(limit, Math.max(px, -limit));
  py -= 0.5;
  return Math.hypot(px, py) * Math.sign(py);
}

/** Run the shader's own bit tests. An inverted comparison selects the other bits. */
function shaderShoreDistance(x: number, z: number, mask: number) {
  const body = OCEAN_FRAGMENT.slice(
    OCEAN_FRAGMENT.indexOf("float shoreDistance"),
    OCEAN_FRAGMENT.indexOf("float causticWeb"),
  );
  const terms = [
    ...body.matchAll(
      /if \(\(mask & \(1u << (\d+)u\)\) (!=|==) 0u\) closest = min\(closest, hexEdgeDistance\(local - vec2\(([-\d.]+), ([-\d.]+)\)\)\);/g,
    ),
  ];
  if (terms.length !== SHORE_RING_POSITIONS.length)
    throw new Error(`shore shader has ${terms.length} bit tests`);
  if (/\bmask == 0u\b/.test(body) && mask === 0) return 9;
  let closest = 9;
  for (const [, bitText, comparison, sx, sz] of terms) {
    const present = (mask & (1 << Number(bitText))) !== 0;
    const selected = comparison === "!=" ? present : !present;
    if (!selected) continue;
    closest = Math.min(
      closest,
      hexEdgeDistance(x - Number(sx), z - Number(sz)),
    );
  }
  return closest;
}

it("shades a single shore bit from that bit's ring position", () => {
  expect(shaderShoreDistance(0, 0, 0)).toBe(9);
  const inside = hexEdgeDistance(0, 0);
  for (const bit of SHORE_RING_POSITIONS.keys()) {
    const [x, z] = SHORE_RING_POSITIONS[bit];
    const next = (bit + 1) % SHORE_RING_POSITIONS.length;
    const selected = shaderShoreDistance(x, z, 1 << bit);
    const swapped = shaderShoreDistance(x, z, 1 << next);
    expect(selected).toBeCloseTo(inside, 5);
    expect(swapped).toBeGreaterThan(selected + 0.25);
  }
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
