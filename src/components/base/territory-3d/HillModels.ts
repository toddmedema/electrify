import type { TerrainType } from "../../../Types";
import { HEX_NEIGHBORS } from "../TerritoryHexGeometry";
import { GROUND_HEX_CORNERS, tilePosition3D } from "./Projection";
import type { HillSite, Vec3 } from "./Types";

export const FOOTHILL_SADDLE_ELEVATION = 0.162;

const STEPS = 4;
const EDGES = GROUND_HEX_CORNERS.map(([ax, az], edge) => {
  const [bx, bz] = GROUND_HEX_CORNERS[(edge + 1) % HEX_NEIGHBORS.length];
  const [q, r] = HEX_NEIGHBORS[edge];
  const [nx, , nz] = tilePosition3D({ q, r });
  return { ax, az, dx: bx - ax, dz: bz - az, nx, nz };
});

const smooth = (t: number) => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};

function gradeWidth(neighbor: TerrainType | undefined) {
  switch (neighbor) {
    case "mountain":
    case "ocean":
      return 0.26;
    case "river":
    case "lake":
      return 0.45;
    default:
      return 0.42;
  }
}

/** Sample one rolling surface in board coordinates. Only exposed edges within
 * the tile and its first ring can be closer than the width of a grade. */
function hillSurface(site: HillSite | undefined, variant: number) {
  const q = site?.q ?? 0;
  const r = site?.r ?? 0;
  const terrain = (x: number, z: number) => site?.terrainAt.get(`${x},${z}`);
  const [worldX, , worldZ] = tilePosition3D({ q, r });
  const grades: {
    ax: number;
    az: number;
    dx: number;
    dz: number;
    width: number;
  }[] = [];
  const foothills: (typeof EDGES)[number][] = [];
  for (const [dq, dr] of [[0, 0], ...HEX_NEIGHBORS]) {
    if ((dq || dr) && terrain(q + dq, r + dr) !== "hills") continue;
    const [x, , z] = tilePosition3D({ q: dq, r: dr });
    for (const [index, [eq, er]] of HEX_NEIGHBORS.entries()) {
      const neighbor = terrain(q + dq + eq, r + dr + er);
      if (neighbor === "hills") continue;
      const edge = EDGES[index];
      grades.push({
        ...edge,
        ax: x + edge.ax,
        az: z + edge.az,
        width: gradeWidth(neighbor),
      });
      if (!dq && !dr && neighbor === "mountain") foothills.push(edge);
    }
  }

  return (x: number, z: number) => {
    const wx = x + worldX + variant * 1.27;
    const wz = z + worldZ;
    // Modulate a long, bending ridge with cross-slopes at a different scale.
    const bend = Math.sin(1.6 * wz - 0.6 * wx);
    const crest = Math.sin(3.1 * wx + 1.2 * wz + 1.4 * bend);
    const rolling =
      0.164 + 0.073 * crest + 0.04 * Math.sin(3.4 * wz - 1.7 * wx);
    let grade = 1;
    for (const { ax, az, dx, dz, width } of grades) {
      const px = x - ax;
      const pz = z - az;
      const t = Math.max(0, Math.min(1, 3 * (px * dx + pz * dz)));
      const distance = Math.hypot(px - dx * t, pz - dz * t);
      // Overlapping grades round corners. A varying runout softens the outline
      // where the foot of a ridge meets flat terrain.
      grade *=
        distance < 1e-8 ? 0 : smooth(distance / (width * (0.94 + 0.12 * bend)));
    }
    let apron = 0;
    for (const { ax, az, dx, dz, nx, nz } of foothills) {
      const inset = 0.5 - x * nx - z * nz;
      // At the rim this tent matches the mountain's two straight edge segments.
      // Round off the sides inland so the apron doesn't crease neighboring hills.
      const along = 3 * ((x - ax) * dx + (z - az) * dz) - 0.5;
      const tent = Math.max(0, 1 - 2 * inset - 2 * Math.abs(along));
      const eased = tent * smooth(tent / Math.max(1e-8, inset * 3));
      apron = Math.max(apron, FOOTHILL_SADDLE_ELEVATION * eased);
    }
    return rolling * smooth(grade < 1e-8 ? 0 : grade) + apron;
  };
}

/** Use the same lattice on both sides of a shared edge, including its corners. */
export function buildHillRelief(
  face: (vertices: readonly Vec3[]) => void,
  site: HillSite | undefined,
  variant: number,
  hexPad: number,
  squarePad: number,
) {
  const naturalHeight = hillSurface(site, variant);
  const height = (x: number, z: number) => {
    if (!squarePad) return naturalHeight(x, z);
    const distance = Math.max(Math.abs(x), Math.abs(z)) - squarePad;
    if (distance <= 0) return 0;
    const inset = 0.5 - Math.max(...EDGES.map(({ nx, nz }) => x * nx + z * nz));
    const runout = Math.min(0.19, Math.max(1e-8, inset * 1.15));
    return naturalHeight(x, z) * smooth(distance / runout);
  };
  for (const { ax, az, dx, dz } of EDGES) {
    if (hexPad) {
      for (let col = 0; col < STEPS; col++) {
        const x = ax + dx * (col / STEPS);
        const z = az + dz * (col / STEPS);
        const bx = ax + dx * ((col + 1) / STEPS);
        const bz = az + dz * ((col + 1) / STEPS);
        const a: Vec3 = [x, height(x, z), z];
        const b: Vec3 = [bx, height(bx, bz), bz];
        const pad = 2 * hexPad;
        const c: Vec3 = [x * pad, 0, z * pad];
        const d: Vec3 = [bx * pad, 0, bz * pad];
        face([a, b, c]);
        face([b, d, c]);
      }
      continue;
    }
    const rows = Array.from({ length: STEPS + 1 }, (_, row) =>
      Array.from({ length: row + 1 }, (_, col): Vec3 => {
        const x = (ax * row + dx * col) / STEPS;
        const z = (az * row + dz * col) / STEPS;
        return [x, height(x, z), z];
      }),
    );
    for (let row = 1; row <= STEPS; row++) {
      const inner = rows[row - 1];
      const outer = rows[row];
      for (let col = 0; col < row; col++) {
        face([outer[col], outer[col + 1], inner[col]]);
        if (col < row - 1) face([outer[col + 1], inner[col + 1], inner[col]]);
      }
    }
  }
  return (x: number, z: number): Vec3 => {
    const step = 0.002;
    const dx = (height(x + step, z) - height(x - step, z)) / (2 * step);
    const dz = (height(x, z + step) - height(x, z - step)) / (2 * step);
    const length = Math.hypot(dx, 1, dz);
    return [-dx / length, 1 / length, -dz / length];
  };
}
