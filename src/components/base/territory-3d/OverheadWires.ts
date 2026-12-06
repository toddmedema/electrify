import { clipSurfaceFace, surfaceHeight } from "./SurfaceHeight";
import type { MapInstance, Vec3 } from "./Types";

const SEGMENTS = 12;
export const OVERHEAD_WIRE_RADIUS = 0.006;
const CLEARANCE = 0.034;
const POLE_HEIGHT = 0.105;
const EDGE_EPSILON = 1e-7;

interface Elevation {
  fraction: number;
  height: number;
}

type GroundSpan = readonly [Elevation, Elevation];

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function elevationAt([a, b]: GroundSpan, fraction: number) {
  return lerp(
    a.height,
    b.height,
    (fraction - a.fraction) / (b.fraction - a.fraction),
  );
}

/** Project ground beneath the whole conductor width, including ridges offset from its center. */
function groundSpans(terrain: MapInstance, a: Vec3, b: Vec3): GroundSpan[] {
  const dx = b[0] - a[0],
    dz = b[2] - a[2];
  const length = Math.hypot(dx, dz);
  if (length < EDGE_EPSILON) return [];
  const alongX = dx / (length * length),
    alongZ = dz / (length * length);
  const acrossX = -dz / length,
    acrossZ = dx / length;
  const bounds = [
    [2, -OVERHEAD_WIRE_RADIUS, -1],
    [2, OVERHEAD_WIRE_RADIUS, 1],
    [0, 0, -1],
    [0, 1, 1],
  ] as const;
  const result: GroundSpan[] = [];
  for (const part of terrain.model.parts) {
    const { positions, normals } = part.mesh;
    const [offsetX, offsetY, offsetZ] = part.position ?? [0, 0, 0];
    const originX = terrain.position[0] + offsetX - a[0];
    const originY = terrain.position[1] + offsetY;
    const originZ = terrain.position[2] + offsetZ - a[2];
    for (let i = 0; i < positions.length; i += 9) {
      if (normals[i + 1] <= 0.001) continue;
      let face: Vec3[] = [];
      for (let v = i; v < i + 9; v += 3) {
        const x = positions[v] + originX;
        const z = positions[v + 2] + originZ;
        face.push([
          x * alongX + z * alongZ,
          positions[v + 1] + originY,
          x * acrossX + z * acrossZ,
        ]);
      }
      for (const [axis, boundary, sign] of bounds) {
        face = clipSurfaceFace(face, axis, boundary, sign);
        if (!face.length) break;
      }
      // A planar face reaches its maximum against each straight wire segment at a polygon edge.
      for (let index = 0; index < face.length; index++) {
        const [aFraction, aY] = face[index];
        const [bFraction, bY] = face[(index + 1) % face.length];
        if (Math.abs(aFraction - bFraction) <= EDGE_EPSILON) continue;
        const left = { fraction: aFraction, height: aY };
        const right = { fraction: bFraction, height: bY };
        result.push(aFraction < bFraction ? [left, right] : [right, left]);
      }
    }
  }
  return result;
}

function sagFactor(t: number) {
  return 4 * t * (1 - t);
}

/** Height lost to sag in the emitted straight beam segments. */
function segmentSag(t: number) {
  const step = t * SEGMENTS;
  const left = Math.floor(step);
  return lerp(
    sagFactor(left / SEGMENTS),
    sagFactor((left + 1) / SEGMENTS),
    step - left,
  );
}

function fitSpan([from, to]: GroundSpan, ground: readonly GroundSpan[]) {
  const length = to.fraction - from.fraction;
  let sag = Math.min(
    0.12,
    Math.max(0.003, Math.min(from.height, to.height) * 0.35),
  );
  let obstruction: Elevation | undefined;
  let worst = 0;
  const check = (face: GroundSpan, fraction: number) => {
    const t = (fraction - from.fraction) / length;
    if (t <= EDGE_EPSILON || t >= 1 - EDGE_EPSILON) return;
    const height = elevationAt(face, fraction);
    const room = lerp(from.height, to.height, t) - height - CLEARANCE;
    if (room < worst) {
      worst = room;
      obstruction = { fraction, height };
    }
    sag = Math.min(sag, room / segmentSag(t));
  };
  for (const face of ground) {
    const first = Math.max(from.fraction, face[0].fraction);
    const last = Math.min(to.fraction, face[1].fraction);
    if (first > last) continue;
    check(face, first);
    // Both the wire and triangle are linear between these breakpoints.
    for (let step = 1; step < SEGMENTS; step++) {
      const fraction = lerp(from.fraction, to.fraction, step / SEGMENTS);
      if (fraction > first && fraction < last) check(face, fraction);
    }
    check(face, last);
  }
  return { sag, obstruction };
}

/** Tension a clear span before adding a pole for a ridge that blocks the straight chord. */
export function overheadWire(
  a: Vec3,
  b: Vec3,
  terrain: readonly MapInstance[],
) {
  const ground = terrain.flatMap((tile) => groundSpans(tile, a, b));
  const anchors: Elevation[] = [
    { fraction: 0, height: a[1] },
    { fraction: 1, height: b[1] },
  ];
  const poles: { base: Vec3; tip: Vec3 }[] = [];
  const spans: Vec3[][] = [];
  let midY = 0;
  const point = (fraction: number, height: number): Vec3 => [
    lerp(a[0], b[0], fraction),
    height,
    lerp(a[2], b[2], fraction),
  ];

  for (let index = 0; index < anchors.length - 1;) {
    const from = anchors[index],
      to = anchors[index + 1];
    const length = to.fraction - from.fraction;
    const { sag, obstruction } = fitSpan([from, to], ground);
    if (obstruction) {
      const { fraction, height } = obstruction;
      const tip = height + POLE_HEIGHT;
      anchors.splice(index + 1, 0, { fraction, height: tip });
      const [x, , z] = point(fraction, tip);
      const foot = Math.max(
        ...terrain.map(
          ({ position, model }) =>
            position[1] +
            surfaceHeight(model, x - position[0], z - position[2]),
        ),
      );
      poles.push({
        base: [x, foot - 0.025, z],
        tip: [x, tip, z],
      });
      continue;
    }
    const elevation = (t: number) =>
      lerp(from.height, to.height, t) - sag * sagFactor(t);
    spans.push(
      Array.from({ length: SEGMENTS + 1 }, (_, step) => {
        const t = step / SEGMENTS;
        return point(lerp(from.fraction, to.fraction, t), elevation(t));
      }),
    );
    if (from.fraction <= 0.5 && to.fraction >= 0.5) {
      const t = (0.5 - from.fraction) / length;
      midY = lerp(from.height, to.height, t) - sag * segmentSag(t);
    }
    index++;
  }
  return { spans, poles, midY };
}
