import type { MapInstance, Vec3 } from "./Types";

const SEGMENTS = 12;
const CLEARANCE = 0.024;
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

/** Project the wire onto each rendered face, retaining every slope break along its path. */
function groundSpans(terrain: MapInstance, a: Vec3, b: Vec3): GroundSpan[] {
  const result: GroundSpan[] = [];
  for (const part of terrain.model.parts) {
    const { positions, normals } = part.mesh;
    const origin = terrain.position;
    const offset = part.position ?? [0, 0, 0];
    const ax = a[0] - origin[0] - offset[0];
    const az = a[2] - origin[2] - offset[2];
    const bx = b[0] - origin[0] - offset[0];
    const bz = b[2] - origin[2] - offset[2];
    for (let i = 0; i < positions.length; i += 9) {
      if (normals[i + 1] <= 0.001) continue;
      const [x0, y0, z0, x1, y1, z1, x2, y2, z2] = positions.subarray(i, i + 9);
      const area = (z1 - z2) * (x0 - x2) + (x2 - x1) * (z0 - z2);
      if (Math.abs(area) < 1e-8) continue;
      const weights = (px: number, pz: number) => {
        const first = ((z1 - z2) * (px - x2) + (x2 - x1) * (pz - z2)) / area;
        const second = ((z2 - z0) * (px - x2) + (x0 - x2) * (pz - z2)) / area;
        return [first, second, 1 - first - second];
      };
      const start = weights(ax, az);
      const end = weights(bx, bz);
      let first = 0;
      let last = 1;
      // Inside each edge means its barycentric coordinate is nonnegative.
      for (let edge = 0; edge < 3; edge++) {
        const from = start[edge];
        const to = end[edge];
        if (from < -EDGE_EPSILON && to < -EDGE_EPSILON) {
          last = -1;
          break;
        }
        if (from < -EDGE_EPSILON) first = Math.max(first, from / (from - to));
        else if (to < -EDGE_EPSILON) last = Math.min(last, from / (from - to));
      }
      if (last - first <= EDGE_EPSILON) continue;
      const yStart = start[0] * y0 + start[1] * y1 + start[2] * y2;
      const yEnd = end[0] * y0 + end[1] * y1 + end[2] * y2;
      const at = (fraction: number): Elevation => ({
        fraction,
        height: origin[1] + offset[1] + lerp(yStart, yEnd, fraction),
      });
      result.push([at(first), at(last)]);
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
      poles.push({
        base: point(fraction, height - 0.035),
        tip: point(fraction, tip),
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
