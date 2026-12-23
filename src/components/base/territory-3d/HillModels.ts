import type { TerrainType } from "../../../Types";
import { HEX_NEIGHBORS } from "../TerritoryHexGeometry";
import { BEACH_WIDTH } from "./CoastModels";
import {
  GROUND_HEX_CORNERS,
  GROUND_RADIUS,
  tilePosition3D,
} from "./Projection";
import { RELIEF_EDGE_STEPS, reliefGrid, reliefNormal } from "./ReliefMesh";
import type { HillSite, Vec3 } from "./Types";

// The middle ring of the six-step relief grid gives a level hexagon with
// three more rows available to blend back into the unmodified hillside.
export const HILL_GRID_PAD_WIDTH = 0.5;
export const FOOTHILL_RIM_ELEVATION = 0.222;
const FOOTHILL_CORNER_ELEVATION = 0.155;
const APPROACH_WIDTH = 0.72;
const APRON_WIDTH = 0.28;
export const FOOTHILL_APPROACH_SLOPE = 0.27;
// Relief stays flat past the beach's deeper reaches (and the relief grid's
// second row), then regains its height. The two together stay under half a
// tile, so tile centers and far edges keep their elevation.
const SHORE_FLAT = BEACH_WIDTH + 0.03;
const SHORE_RISE = 0.23;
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

/** Distance from a ground point to one tile edge (length GROUND_RADIUS). */
function edgeDistance({ ax, az, dx, dz }: GroundEdge, x: number, z: number) {
  const px = x - ax;
  const pz = z - az;
  const t = Math.max(0, Math.min(1, 3 * (px * dx + pz * dz)));
  return Math.hypot(px - dx * t, pz - dz * t);
}

/** Share of its natural height that relief keeps beside sea-facing edges: none
 * across the beach, all of it inland. Both sides of a shared edge agree. */
export function shoreGrade(
  shores: readonly GroundEdge[],
  x: number,
  z: number,
) {
  return shores.reduce(
    (grade, shore) =>
      grade * smooth((edgeDistance(shore, x, z) - SHORE_FLAT) / SHORE_RISE),
    1,
  );
}
type FoothillEdge = GroundEdge & {
  nx: number;
  nz: number;
  start: number;
  end: number;
};

/** Both meshes use the same normal at the shared rim, facing toward the mountain.
 * Taper the slope into the corner so an adjoining grade can share it too. */
export function foothillEdgeNormal(
  edges: readonly FoothillEdge[],
  x: number,
  z: number,
): Vec3 | undefined {
  for (const { ax, az, dx, dz, nx, nz, start, end } of edges) {
    const px = x - ax;
    const pz = z - az;
    if (Math.abs(px * nx + pz * nz) > 1e-7) continue;
    const t = (px * dx + pz * dz) / (GROUND_RADIUS * GROUND_RADIUS);
    if (t < -1e-7 || t > 1 + 1e-7) continue;
    if (t < 1e-7 || t > 1 - 1e-7) return [0, 1, 0];
    const weight = smooth(Math.min(t, 1 - t) / 0.23);
    const blend = smooth((t - 0.36) / 0.28);
    const left = FOOTHILL_RIM_ELEVATION - start;
    const right = end - FOOTHILL_RIM_ELEVATION;
    const along =
      ((left * (1 - blend) + right * blend) * 2 * weight) / GROUND_RADIUS;
    const approach = FOOTHILL_APPROACH_SLOPE * weight;
    const length = Math.hypot(along, 1, approach);
    return [
      (nz * along - nx * approach) / length,
      1 / length,
      (-nx * along - nz * approach) / length,
    ];
  }
  return undefined;
}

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
  const shores: GroundEdge[] = [];
  const foothills: FoothillEdge[] = [];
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
      const { ax, az, dx, dz, nx, nz } = EDGES[index];
      const edge = { ax: x + ax, az: z + az, dx, dz };
      if (neighbor === "mountain") {
        foothills.push({
          ...edge,
          nx,
          nz,
          start: foothillCorner(index, reliefEdges, mountainEdges),
          end: foothillCorner((index + 1) % 6, reliefEdges, mountainEdges),
        });
      } else if (
        neighbor !== "hills" &&
        Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr)) <= 1
      ) {
        grades.push({ ...edge, width: gradeWidth(neighbor) });
        if (neighbor === "ocean") shores.push(edge);
      }
    }
  }

  const inlandHeight = (x: number, z: number) => {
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
    for (const { width, ...edge } of grades) {
      const distance = edgeDistance(edge, x, z);
      flatDistance = Math.min(flatDistance, distance);
      grade *= smooth(distance / (width * (0.94 + 0.12 * bend)));
    }
    if (flatDistance < 1e-8) return 0;
    const turf = rolling * grade;
    let turfShare = 1;
    let sum = 0;
    let totalWeight = 0;
    for (const { ax, az, dx, dz, nx, nz, start, end } of foothills) {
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
      // The lighting sample just beyond the join should continue uphill.
      const beyond = px * nx + pz * nz;
      if (distance < 0.003 && t > 0 && t < 1 && beyond > 0)
        return rim + FOOTHILL_APPROACH_SLOPE * beyond;
      const proximity =
        1 - smooth((distance - APRON_WIDTH) / (APPROACH_WIDTH - APRON_WIDTH));
      // Give the near apron a continuous climb, while tapering to grade
      // where this slope also meets flat land or a shore.
      const shore = smooth(flatDistance / Math.min(0.24, 0.7 * distance));
      const weight = proximity / (distance * distance);
      turfShare *= 1 - proximity * shore;
      sum += Math.max(0, rim - FOOTHILL_APPROACH_SLOPE * distance) * weight;
      totalWeight += weight;
    }
    return totalWeight
      ? turf * turfShare + (sum / totalWeight) * (1 - turfShare)
      : turf;
  };
  const height = (x: number, z: number) =>
    inlandHeight(x, z) * shoreGrade(shores, x, z);
  return { height, foothills };
}

/** Use the same lattice on both sides of a shared edge, including its corners. */
export function buildHillRelief(
  face: (vertices: readonly Vec3[], supportY: number) => void,
  site: HillSite | undefined,
  variant: number,
  hexPad: number,
  squarePad: number,
) {
  const { height: naturalHeight, foothills } = hillSurface(site, variant);
  // Keep the site's original elevation, cutting uphill and filling downhill.
  const radius = squarePad || hexPad;
  const wideTerrace = hexPad > HILL_GRID_PAD_WIDTH / 2;
  const supportY = radius ? naturalHeight(0, 0) : 0;
  const height = (x: number, z: number) => {
    if (!radius || wideTerrace) return naturalHeight(x, z);
    const inset = 0.5 - Math.max(...EDGES.map(({ nx, nz }) => x * nx + z * nz));
    const distance = hexPad
      ? 0.5 - inset - hexPad
      : Math.hypot(
          Math.max(0, Math.abs(x) - squarePad),
          Math.max(0, Math.abs(z) - squarePad),
        );
    if (distance <= 0) return supportY;
    // Measure the whole bank from foundation to rim. Using only the remaining
    // inset makes the blend accelerate sharply as it approaches the edge.
    const runout = Math.min(radius * 1.5, distance + Math.max(0, inset));
    return (
      supportY + (naturalHeight(x, z) - supportY) * smooth(distance / runout)
    );
  };
  if (!wideTerrace) {
    reliefGrid(height, (a, b, c) => face([a, c, b], supportY));
  } else {
    const steps = RELIEF_EDGE_STEPS;
    for (const { ax, az, dx, dz } of EDGES) {
      for (let col = 0; col < steps; col++) {
        const x = ax + dx * (col / steps);
        const z = az + dz * (col / steps);
        const bx = ax + dx * ((col + 1) / steps);
        const bz = az + dz * ((col + 1) / steps);
        const a: Vec3 = [x, height(x, z), z];
        const b: Vec3 = [bx, height(bx, bz), bz];
        const pad = 2 * hexPad;
        const c: Vec3 = [x * pad, supportY, z * pad];
        const d: Vec3 = [bx * pad, supportY, bz * pad];
        face([a, b, c], supportY);
        face([b, d, c], supportY);
        face([c, d, [0, supportY, 0]], supportY);
      }
    }
  }
  const normal = reliefNormal(height);
  return {
    supportY,
    normal: (x: number, z: number) =>
      foothillEdgeNormal(foothills, x, z) ??
      (wideTerrace ? undefined : normal(x, z)),
  };
}
