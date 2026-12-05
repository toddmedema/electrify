import type { TerrainType } from "../../../Types";
import { HEX_NEIGHBORS } from "../TerritoryHexGeometry";
import { GROUND_HEX_CORNERS, tilePosition3D } from "./Projection";
import type { HillSite, Vec3 } from "./Types";

export const FOOTHILL_RIM_ELEVATION = 0.222;
const FOOTHILL_CORNER_ELEVATION = 0.155;
const APPROACH_WIDTH = 0.72;
const APRON_WIDTH = 0.28;
const APRON_SLOPE = 0.27;
const STEPS = 6;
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

/** Lift a mixed hill/mountain corner when all three tiles carry relief. */
export function foothillCorner(
  edge: number,
  reliefEdges: number,
  otherEdges: number,
) {
  const acrossCorner = (1 << edge) | (1 << ((edge + 5) % 6));
  return (reliefEdges & acrossCorner) === acrossCorner &&
    (otherEdges & acrossCorner) !== 0
    ? FOOTHILL_CORNER_ELEVATION
    : 0;
}

type GroundEdge = { ax: number; az: number; dx: number; dz: number };

// A mountain approach can reach past the first ring of neighboring hills.
const AXIAL_OFFSETS = [-2, -1, 0, 1, 2];
const HILL_NEIGHBORHOOD = AXIAL_OFFSETS.flatMap((q) =>
  AXIAL_OFFSETS.filter((r) => Math.abs(q + r) <= 2).map((r) => [q, r] as const),
);

function gradeWidth(neighbor: TerrainType | undefined) {
  if (neighbor === "ocean") return 0.28;
  return neighbor === "river" || neighbor === "lake" ? 0.45 : 0.42;
}

/** Sample one surface across the board. Nearby contacts contribute from either
 * side of a hill join, even when their tiles are outside the current view. */
function hillSurface(site: HillSite | undefined, variant: number) {
  const q = site?.q ?? 0;
  const r = site?.r ?? 0;
  const [worldX, , worldZ] = tilePosition3D({ q, r });
  const grades: (GroundEdge & { width: number })[] = [];
  const foothills: (GroundEdge & { start: number; end: number })[] = [];
  for (const [dq, dr] of HILL_NEIGHBORHOOD) {
    if ((dq || dr) && site?.terrainAt.get(`${q + dq},${r + dr}`) !== "hills")
      continue;
    const [x, , z] = tilePosition3D({ q: dq, r: dr });
    const neighbors = HEX_NEIGHBORS.map(([eq, er]) =>
      site?.terrainAt.get(`${q + dq + eq},${r + dr + er}`),
    );
    let mountainEdges = 0;
    let reliefEdges = 0;
    for (const [index, neighbor] of neighbors.entries()) {
      if (neighbor === "mountain") mountainEdges |= 1 << index;
      if (neighbor === "hills" || neighbor === "mountain")
        reliefEdges |= 1 << index;
    }
    for (const [index, neighbor] of neighbors.entries()) {
      const { ax, az, dx, dz } = EDGES[index];
      const edge = { ax: x + ax, az: z + az, dx, dz };
      if (neighbor === "mountain") {
        foothills.push({
          ...edge,
          start: foothillCorner(index, reliefEdges, mountainEdges),
          end: foothillCorner((index + 1) % 6, reliefEdges, mountainEdges),
        });
      } else if (
        neighbor !== "hills" &&
        Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr)) <= 1
      ) {
        grades.push({ ...edge, width: gradeWidth(neighbor) });
      }
    }
  }

  return (x: number, z: number) => {
    const wx = x + worldX + variant * 1.27;
    const wz = z + worldZ;
    // A broad wandering ridge carries smaller cross-slopes and shallow swales.
    const bend = Math.sin(2.1 * wz - 0.8 * wx);
    const ridge = Math.sin(4.7 * wx + 1.6 * wz + 1.05 * bend);
    const crossSlope = Math.sin(6.3 * wz - 2.6 * wx + ridge * 0.7);
    const rolling =
      0.134 +
      0.052 * ridge +
      0.035 * crossSlope +
      0.016 * Math.sin(9.5 * wx + 6.9 * wz + bend);
    let grade = 1;
    let flatDistance = Infinity;
    for (const { ax, az, dx, dz, width } of grades) {
      const px = x - ax;
      const pz = z - az;
      const t = Math.max(0, Math.min(1, 3 * (px * dx + pz * dz)));
      const distance = Math.hypot(px - dx * t, pz - dz * t);
      flatDistance = Math.min(flatDistance, distance);
      grade *= smooth(distance / (width * (0.94 + 0.12 * bend)));
    }
    if (flatDistance < 1e-8) return 0;
    const turf = rolling * grade;
    let turfShare = 1;
    let sum = 0;
    let totalWeight = 0;
    for (const { ax, az, dx, dz, start, end } of foothills) {
      const px = x - ax;
      const pz = z - az;
      const t = Math.max(0, Math.min(1, 3 * (px * dx + pz * dz)));
      const distance = Math.hypot(px - dx * t, pz - dz * t);
      if (distance >= APPROACH_WIDTH) continue;
      // Match the mountain's two straight rim segments at the join, then
      // round their peak into a broad shoulder as the apron runs downhill.
      const along = 2 * t - 1;
      const offset = Math.abs(along);
      const round = Math.min(0.55, 2.5 * distance);
      const roundedOffset =
        offset < round ? (round + (offset * offset) / round) / 2 : offset;
      const rim =
        FOOTHILL_RIM_ELEVATION +
        ((end - start) / 2) * along -
        (FOOTHILL_RIM_ELEVATION - (start + end) / 2) * roundedOffset;
      if (distance < 1e-8) return rim;
      const proximity =
        1 - smooth((distance - APRON_WIDTH) / (APPROACH_WIDTH - APRON_WIDTH));
      // Give the near apron a continuous climb, while tapering to grade
      // where this slope also meets flat land or a shore.
      const shore = smooth(flatDistance / Math.min(0.24, 0.7 * distance));
      const weight = proximity / (distance * distance);
      turfShare *= 1 - proximity * shore;
      sum += Math.max(0, rim - APRON_SLOPE * distance) * weight;
      totalWeight += weight;
    }
    return totalWeight
      ? turf * turfShare + (sum / totalWeight) * (1 - turfShare)
      : turf;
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
