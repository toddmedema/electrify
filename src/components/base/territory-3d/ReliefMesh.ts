import { GROUND_HEX_CORNERS } from "./Projection";
import type { Vec3 } from "./Types";

export const RELIEF_EDGE_STEPS = 6;

type Surface = (x: number, z: number) => number;
type ReliefFace = (a: Vec3, b: Vec3, c: Vec3) => void;

/** Triangulate each sector on the same ground lattice, including shared edges. */
export function reliefGrid(height: Surface, face: ReliefFace) {
  const steps = RELIEF_EDGE_STEPS;
  for (const [edge, [ax, az]] of GROUND_HEX_CORNERS.entries()) {
    const [bx, bz] = GROUND_HEX_CORNERS[(edge + 1) % GROUND_HEX_CORNERS.length];
    const rows = Array.from({ length: steps + 1 }, (_, row) =>
      Array.from({ length: row + 1 }, (_, col): Vec3 => {
        const x = (ax * row + (bx - ax) * col) / steps;
        const z = (az * row + (bz - az) * col) / steps;
        return [x, height(x, z), z];
      }),
    );
    for (let row = 1; row <= steps; row++) {
      const inner = rows[row - 1];
      const outer = rows[row];
      for (let col = 0; col < row; col++) {
        face(outer[col], inner[col], outer[col + 1]);
        if (col < row - 1) face(outer[col + 1], inner[col], inner[col + 1]);
      }
    }
  }
}

export function reliefNormal(height: Surface) {
  return (x: number, z: number): Vec3 => {
    const step = 0.002;
    const dx = (height(x + step, z) - height(x - step, z)) / (2 * step);
    const dz = (height(x, z + step) - height(x, z - step)) / (2 * step);
    const length = Math.hypot(dx, 1, dz);
    return [-dx / length, 1 / length, -dz / length];
  };
}
