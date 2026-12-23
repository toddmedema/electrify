import { HEX_NEIGHBORS } from "../TerritoryHexGeometry";
import {
  foothillCorner,
  foothillEdgeNormal,
  FOOTHILL_APPROACH_SLOPE,
  FOOTHILL_RIM_ELEVATION,
  shoreGrade,
} from "./HillModels";
import type { MeshBuilder } from "./MeshBuilder";
import { rgb } from "./Palette";
import { GROUND_HEX_CORNERS, tilePosition3D } from "./Projection";
import { RELIEF_EDGE_STEPS, reliefGrid, reliefNormal } from "./ReliefMesh";
import type { RGB, Vec3 } from "./Types";

const SADDLE_ELEVATION = 0.34;
const RIDGE_CORNER_ELEVATION = 0.28;
// Cut terraces leave level space for the occupant and preserve the shared rim.
const MOUNTAIN_PROFILES = [
  { pad: 0, elevation: 0 },
  { pad: 0.26, elevation: 0.384 },
  { pad: 0.68, elevation: 0.276 },
  { pad: 0.96, elevation: 0.228 },
] as const;
const LOWER_ROCK = rgb("#849492");
const UPPER_ROCK = rgb("#b0b8be");
const CREST_SHIFT = [-0.105, 0.1, -0.045, 0.07] as const;
const EDGES = GROUND_HEX_CORNERS.map(([ax, az], edge) => {
  const [bx, bz] = GROUND_HEX_CORNERS[(edge + 1) % 6];
  const [q, r] = HEX_NEIGHBORS[edge];
  const [nx, , nz] = tilePosition3D({ q, r });
  return { ax, az, dx: bx - ax, dz: bz - az, nx, nz };
});

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const smooth = (value: number) => {
  const t = clamp(value);
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const blend = (a: RGB, b: RGB, t: number): RGB => [
  mix(a[0], b[0], t),
  mix(a[1], b[1], t),
  mix(a[2], b[2], t),
];

export function mountainProfile(footprint: number) {
  if (footprint <= 0) return 0;
  if (footprint <= MOUNTAIN_PROFILES[1].pad) return 1;
  return footprint <= MOUNTAIN_PROFILES[2].pad ? 2 : 3;
}

/** Turn the crest toward adjoining saddles. A tile's artwork breaks ties. */
function ridgeTurn(edges: number, variant: number) {
  let best = variant % 3,
    score = -1;
  for (let i = 0; i < 3; i++) {
    const turn = (variant + i) % 3;
    const end = (turn + 1) % 6;
    const connected = ((edges >> end) & 1) + ((edges >> ((end + 3) % 6)) & 1);
    if (connected > score) {
      best = turn;
      score = connected;
    }
  }
  return best;
}

function mountainRim(mountainEdges: number, foothillEdges: number) {
  const corners = EDGES.map((_, i) => {
    const mask = (1 << i) | (1 << ((i + 5) % 6));
    const rocky = (mountainEdges & mask) === mask;
    return {
      height: rocky
        ? RIDGE_CORNER_ELEVATION
        : foothillCorner(i, mountainEdges | foothillEdges, foothillEdges),
      rock: rocky ? 1 : 0,
    };
  });
  const edges = EDGES.map((edge, i) => {
    const mountain = (mountainEdges & (1 << i)) !== 0;
    const foothill = (foothillEdges & (1 << i)) !== 0;
    return {
      ...edge,
      start: corners[i],
      end: corners[(i + 1) % 6],
      height: mountain
        ? SADDLE_ELEVATION
        : foothill
          ? FOOTHILL_RIM_ELEVATION
          : 0,
      rock: mountain ? 1 : 0,
      approach: foothill ? FOOTHILL_APPROACH_SLOPE : 0,
    };
  });
  const sample = (x: number, z: number) => {
    let radius = 0;
    let edge = edges[0];
    for (const candidate of edges) {
      const projection = 2 * (x * candidate.nx + z * candidate.nz);
      if (projection > radius) {
        radius = projection;
        edge = candidate;
      }
    }
    const { ax, az, dx, dz, start, end } = edge;
    const radial = radius
      ? clamp(3 * ((x / radius - ax) * dx + (z / radius - az) * dz))
      : 0.5;
    const parallel = clamp(3 * ((x - ax) * dx + (z - az) * dz));
    // Near a shared edge, keep its height constant along the outward normal.
    // Fade back to the radial profile before the sectors diverge inland.
    const edgeWeight = smooth((1 - radius) / 0.15);
    const cornerWeight = smooth(Math.min(radial, 1 - radial) / 0.15);
    const t = mix(radial, parallel, (1 - edgeWeight) * cornerWeight);
    const tip = t < 0.5 ? start : end;
    const across = 1 - Math.abs(2 * t - 1);
    return {
      radius,
      height: mix(tip.height, edge.height, across),
      rock: mix(tip.rock, edge.rock, across),
      approach: edge.approach * smooth(across / 0.55),
    };
  };
  // The hill sees the opposite edge. Use its traversal direction and endpoints.
  const foothills = edges.flatMap(
    ({ ax, az, dx, dz, nx, nz, start, end, approach }) =>
      approach
        ? [
            {
              ax: ax + dx,
              az: az + dz,
              dx: -dx,
              dz: -dz,
              nx: -nx,
              nz: -nz,
              start: end.height,
              end: start.height,
            },
          ]
        : [],
  );
  return { sample, foothills };
}

function mountainCrest(adjacentEdges: number, variant: number) {
  const turn = (ridgeTurn(adjacentEdges, variant) * Math.PI) / 3;
  const sin = Math.sin(turn);
  const cos = Math.cos(turn);
  const phase = variant * 1.63;
  return (x: number, z: number) => {
    const along = x * cos + z * sin - CREST_SHIFT[variant];
    const across = z * cos - x * sin;
    const spine =
      0.065 * Math.sin(along * 7 + phase) + 0.02 * Math.sin(along * 14 - phase);
    const flank = across - spine;
    // An offset spine with unequal summits and smaller ribs on its flanks.
    const lift =
      0.326 +
      0.078 * Math.cos(along * 13 - phase) +
      0.035 * Math.sin(along * 20 + phase);
    const mass = Math.exp(-3.6 * along * along - 15 * flank * flank);
    const ribs =
      Math.sin(12 * along + 12 * Math.abs(flank) + phase) *
      smooth(Math.abs(flank) / 0.19);
    return 0.337 + lift * mass + 0.038 * ribs;
  };
}

/** Mesh the apron and the level terrace on the same edge lattice as natural slopes. */
function gradeTerrace(
  pad: number,
  height: (x: number, z: number) => number,
  face: (a: Vec3, b: Vec3, c: Vec3) => void,
) {
  const run = 1 - pad;
  const points = EDGES.flatMap(({ ax, az, dx, dz }) =>
    Array.from(
      { length: RELIEF_EDGE_STEPS },
      (_, i) =>
        [
          ax + (dx * i) / RELIEF_EDGE_STEPS,
          az + (dz * i) / RELIEF_EDGE_STEPS,
        ] as const,
    ),
  );
  const rings = [pad, pad + run / 3, 1 - run / 3, 1].map((radius) =>
    points.map(([x, z]): Vec3 => [
      x * radius,
      height(x * radius, z * radius),
      z * radius,
    ]),
  );
  const center: Vec3 = [0, height(0, 0), 0];
  for (let i = 0; i < points.length; i++) {
    const next = (i + 1) % points.length;
    face(rings[0][i], center, rings[0][next]);
    for (let ring = 1; ring < rings.length; ring++) {
      const inner = rings[ring - 1];
      const outer = rings[ring];
      face(outer[i], inner[i], outer[next]);
      face(outer[next], inner[i], inner[next]);
    }
  }
}

export function buildMountainRelief(
  builder: MeshBuilder,
  profile: number,
  adjacentEdges: number,
  variant: number,
  foothillEdges: number,
  turf: RGB,
  shoreEdges = 0,
) {
  const { pad, elevation } = MOUNTAIN_PROFILES[profile];
  const { sample: rim, foothills } = mountainRim(adjacentEdges, foothillEdges);
  const crest = mountainCrest(adjacentEdges || foothillEdges, variant);
  const shores = EDGES.filter((_, i) => shoreEdges & (1 << i));
  const height = (x: number, z: number) => {
    const edge = rim(x, z);
    const blend = smooth((1 - edge.radius) / (pad ? 1 - pad : 0.66));
    const apron =
      edge.height + (pad ? 0 : (edge.approach * (1 - edge.radius)) / 2);
    // Make room for the beach, but keep the building terrace level.
    const shore = shoreGrade(shores, x, z);
    return (
      mix(apron, pad ? elevation : crest(x, z), blend) *
      (pad ? mix(shore, 1, blend) : shore)
    );
  };
  const color = ([x, y, z]: Vec3): RGB => {
    const edge = rim(x, z);
    // Local rock striations fade to the shared edge color.
    const strata =
      0.22 *
      Math.sin(17 * x - 9 * z + 20 * y) *
      smooth((1 - edge.radius) / 0.25);
    const rock = blend(LOWER_ROCK, UPPER_ROCK, clamp(0.13 + y + strata));
    const exposure = mix(edge.rock, 1, smooth((1 - edge.radius) / 0.46));
    return blend(turf, rock, exposure);
  };
  const face = (a: Vec3, b: Vec3, c: Vec3) => {
    if (Math.max(a[1], b[1], c[1]) > 1e-9)
      builder.triangle(a, b, c, color(a), color(b), color(c));
  };
  if (pad) gradeTerrace(pad, height, face);
  else reliefGrid(height, face);
  const normal = reliefNormal(height);
  return {
    supportY: elevation,
    normal: (x: number, z: number) =>
      foothillEdgeNormal(foothills, x, z) ?? normal(x, z),
  };
}
