import { GROUND_HEX_CORNERS } from "./Projection";
import type { Vec3 } from "./Types";

const HILL_SADDLE_ELEVATION = 0.087;
export const FOOTHILL_SADDLE_ELEVATION = 0.162;

// Different bearings and heights keep the long shoulder and short face from repeating.
const CRESTS: readonly Vec3[] = [
  [-0.12, 0.227, 0.06],
  [0.14, 0.205, -0.07],
  [0.02, 0.252, -0.17],
  [0.06, 0.235, 0.12],
];
const SPURS = [
  0.84, 0.99, 0.76, 0.9, 0.83, 0.67, 0.87, 1, 0.81, 0.94, 0.7, 0.92,
];

const RIM = GROUND_HEX_CORNERS.flatMap(([x, z], edge): Vec3[] => {
  const [nextX, nextZ] =
    GROUND_HEX_CORNERS[(edge + 1) % GROUND_HEX_CORNERS.length];
  return [
    [x, 0, z],
    [(x + nextX) / 2, 0, (z + nextZ) / 2],
  ];
});

/** Loft broad turf shoulders over the shared saddles. Corners stay at grade so any
 * mixture of flat, wet, and elevated tiles can meet at a hex vertex. */
export function buildHillRelief(
  face: (vertices: readonly Vec3[]) => void,
  hillEdges: number,
  mountainEdges: number,
  variant: number,
  padHalfWidth = 0,
) {
  const rim = RIM.map(([x, , z], i): Vec3 => {
    const edge = i % 2 ? 1 << ((i - 1) / 2) : 0;
    const y =
      mountainEdges & edge
        ? FOOTHILL_SADDLE_ELEVATION
        : hillEdges & edge
          ? HILL_SADDLE_ELEVATION
          : 0;
    return [x, y, z];
  });
  const [crestX, crestHeight, crestZ] = CRESTS[variant];
  let leanX = 0;
  let leanZ = 0;
  for (const [x, y, z] of rim) {
    leanX += x * y;
    leanZ += z * y;
  }
  const crest: Vec3 = [crestX + leanX, crestHeight, crestZ + leanZ];
  const ring = (shoulder: boolean) =>
    rim.map(([x, y, z], i): Vec3 => {
      const spur = SPURS[(i + variant * 5) % SPURS.length];
      const reach = shoulder ? 0.72 + spur * 0.1 : 0.29 + spur * 0.14;
      const height = shoulder ? crestHeight * spur * 0.56 : crestHeight * spur;
      return [
        crest[0] + (x - crest[0]) * reach,
        height + y * (shoulder ? 0.68 : 0.23),
        crest[2] + (z - crest[2]) * reach,
      ];
    });
  const shoulder = ring(true);
  const brow = ring(false);
  // Wide facilities use a circular clearance envelope. An inscribed hex
  // leaves room for slopes to meet the shared rim outside that envelope.
  const pad = padHalfWidth
    ? rim.map(([x, , z]): Vec3 => [
        x * padHalfWidth * 2,
        0,
        z * padHalfWidth * 2,
      ])
    : undefined;
  for (let i = 0; i < rim.length; i++) {
    const next = (i + 1) % rim.length;
    if (pad) {
      face([rim[i], pad[i], rim[next]]);
      face([rim[next], pad[i], pad[next]]);
      continue;
    }
    face([rim[i], shoulder[i], rim[next]]);
    face([rim[next], shoulder[i], shoulder[next]]);
    face([shoulder[i], brow[i], shoulder[next]]);
    face([shoulder[next], brow[i], brow[next]]);
    face([brow[i], crest, brow[next]]);
  }
}
