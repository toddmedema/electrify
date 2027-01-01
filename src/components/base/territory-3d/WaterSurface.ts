export const RIVER_PORT_HALF_WIDTH = 0.145;
// Two bits per face. Zero keeps the original broad channel for authored maps.
const HALF_WIDTHS = [RIVER_PORT_HALF_WIDTH, 0.035, 0.061, 0.096];
export const portHalfWidth = (widths: number, edge: number) =>
  HALF_WIDTHS[(widths >> (edge * 2)) & 3];
/** The surrounding banks grade down to the basin floor underneath both extremes. */
export const WATERSHED_LEVEL_OFFSETS = [-0.077, -0.009] as const;
export const WATERSHED_BANK_DEPTH = -0.083;
export const DAM_WATER_CUT = 0.06;
/** Fit both the foundation and the projected silhouette inside the map hex. */
export const MAP_DAM_SCALE = 0.66;
export const MAP_DAM_HEIGHT_SCALE = 0.76;
export const DAM_DOWNSTREAM_OFFSET = 0.18 + DAM_WATER_CUT * (1 - MAP_DAM_SCALE);
export const RESERVOIR_DAM_CUT =
  DAM_WATER_CUT * MAP_DAM_SCALE + DAM_DOWNSTREAM_OFFSET;
export const RESERVOIR_FULL_HEIGHT = 0.042;
export const RESERVOIR_EDGE_BLEND = 0.13;
export const RESERVOIR_CORNER_ROUNDING = 0.96;
export const RESERVOIR_WALL_REACH = 0.2;
/** Raised water fades around the smallest wall's abutments on a wide lake. */
export const RESERVOIR_WALL_BLEND = [0.24, 0.34] as const;
export const HEX_FLANK_X = 0.5;
export const HEX_FLANK_Z = Math.sqrt(3) / 2;

function edgeBlend(value: number, inner: number, outer: number) {
  const blend = Math.max(0, Math.min(1, (outer - value) / (outer - inner)));
  return blend * blend * (3 - 2 * blend);
}

export function waterEdgeBlend(x: number, z: number) {
  const edge = Math.max(
    Math.abs(x),
    Math.abs(x) * HEX_FLANK_X + Math.abs(z) * HEX_FLANK_Z,
    Math.hypot(x, z) * RESERVOIR_CORNER_ROUNDING,
  );
  return edgeBlend(edge, 0.5 - RESERVOIR_EDGE_BLEND, 0.5);
}

export function reservoirLift(
  x: number,
  z: number,
  level: number,
  angle: number,
) {
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const acrossWall = Math.abs(x * cos - z * sin);
  const downstream = x * sin + z * cos;
  const atWall = edgeBlend(acrossWall, ...RESERVOIR_WALL_BLEND);
  const fartherUpstream = edgeBlend(
    downstream,
    RESERVOIR_DAM_CUT - RESERVOIR_WALL_REACH,
    RESERVOIR_DAM_CUT,
  );
  return (
    level * waterEdgeBlend(x, z) * (atWall + (1 - atWall) * fartherUpstream)
  );
}

export function waterLevelOffset(
  [empty, full]: readonly [number, number],
  level?: number,
): number {
  const fraction =
    level !== undefined && Number.isFinite(level)
      ? Math.min(1, Math.max(0, level))
      : 0.5;
  return empty + (full - empty) * fraction;
}
