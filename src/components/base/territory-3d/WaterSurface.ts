/** The surrounding banks grade down to the basin floor underneath both extremes. */
export const WATERSHED_LEVEL_OFFSETS = [-0.077, -0.009] as const;
export const WATERSHED_BANK_DEPTH = -0.083;
export const DAM_WATER_CUT = 0.06;
export const RESERVOIR_FULL_HEIGHT = -0.001;
export const RESERVOIR_EDGE_BLEND = 0.24;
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
  );
  return edgeBlend(edge, 0.5 - RESERVOIR_EDGE_BLEND, 0.5);
}

export function reservoirLift(
  x: number,
  z: number,
  level: number,
  angle: number,
) {
  const acrossWall = Math.abs(x * Math.cos(angle) - z * Math.sin(angle));
  return (
    level *
    waterEdgeBlend(x, z) *
    edgeBlend(acrossWall, ...RESERVOIR_WALL_BLEND)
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
