import type { RegionalGroundClimate } from "../../../data/RegionalGeography";
import type { TerrainType } from "../../../Types";
import { MeshBuilder } from "./MeshBuilder";
import { scorchTerrainMesh } from "./TerrainWeatherMaterials";
import { GROUND_PALETTES, PALETTE } from "./Palette";
import { GROUND_HEX_CORNERS as HEX } from "./Projection";
import { surfaceHeight } from "./SurfaceHeight";
import type { MapMesh, MapModel, RGB, Vec3 } from "./Types";

/** A strand is a narrow beach without spits, beside wide facilities and sea cables. */
export type CoastStyle = "beach" | "strand" | "cliff";
type Point = readonly [number, number];
interface GradedCoast {
  relief?: MapModel;
}

const SEGMENTS = 8;
const SIN_60 = Math.sqrt(3) / 2;
/** Above farm fields (0.0015) and below the projected shadow plane (0.003). */
const SAND_Y = 0.0025;
const BEACH_WIDTH = 0.14;
const BEACH_JUT = 0.03;
/** Mid-edge width of the narrow beach beside wide facilities. */
const STRAND_WIDTH = 0.095;
const CLIFF_WIDTH = 0.17;
const CLIFF_HEIGHT = 0.1;
/** Tallest coast trim: the highest jittered cliff rim. */
export const COAST_TRIM_HEIGHT = CLIFF_HEIGHT * 1.3;
/** Rim height, as a share of CLIFF_HEIGHT, where the cliff meets a land edge. */
const CLIFF_GULLY = 0.2;
const CLIFF_JUT = 0.02;
/** Below the ocean surface, so every trim meets the water without a visible seam. */
const SUBMERGED_Y = -0.02;

const cache = new Map<string, MapModel>();
const reliefCache = new WeakMap<MapModel, Map<string, MapModel>>();

/** Integer hash in [0, 1): identical on every platform, unlike transcendental noise. */
function jitter(edge: number, segment: number, salt: number) {
  let h = Math.imul(
    edge * 73 + segment * 151 + salt * 199 + 0x9e37,
    0x85ebca6b,
  );
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Corners keep fixed ends. A band ending where the next edge also faces the sea
 * mitres along the corner's bisector. Otherwise it ends on the shared land edge,
 * where the neighbouring tile's band continues the shoreline at the same profile.
 */
function edgeFrame(edge: number, edges: number) {
  const a = HEX[edge],
    b = HEX[(edge + 1) % 6];
  const previous = HEX[(edge + 5) % 6],
    next = HEX[(edge + 2) % 6];
  const corner = ([x, z]: Point): Point => {
    const length = Math.hypot(x, z);
    return [x / length / SIN_60, z / length / SIN_60];
  };
  const along = (from: Point, to: Point): Point => {
    const length = Math.hypot(from[0] - to[0], from[1] - to[1]);
    return [
      (from[0] - to[0]) / length / SIN_60,
      (from[1] - to[1]) / length / SIN_60,
    ];
  };
  const startOffset =
    edges & (1 << ((edge + 5) % 6)) ? corner(a) : along(a, previous);
  const endOffset =
    edges & (1 << ((edge + 1) % 6)) ? corner(b) : along(b, next);
  /** Ground point at fraction t along the edge, `s` tile widths outward from it. */
  return (t: number, s: number): Point => [
    a[0] +
      (b[0] - a[0]) * t +
      (startOffset[0] + (endOffset[0] - startOffset[0]) * t) * s,
    a[1] +
      (b[1] - a[1]) * t +
      (startOffset[1] + (endOffset[1] - startOffset[1]) * t) * s,
  ];
}

/** Flat-shaded triangle whose normal faces `toward`, whatever the corner order. */
function facingTriangle(
  builder: MeshBuilder,
  [a, b, c]: readonly Vec3[],
  color: RGB,
  toward: Vec3,
) {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
    v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const normal = [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
  if (normal[0] * toward[0] + normal[1] * toward[1] + normal[2] * toward[2] < 0)
    builder.triangle(a, c, b, color);
  else builder.triangle(a, b, c, color);
}

/** Flat-shaded quad whose normal faces `toward`, whatever the corner order. */
function facing(
  builder: MeshBuilder,
  [a, b, c, d]: readonly Vec3[],
  color: RGB,
  toward: Vec3,
) {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
    v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const normal = [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
  const flipped =
    normal[0] * toward[0] + normal[1] * toward[1] + normal[2] * toward[2] < 0;
  if (flipped) builder.quad(a, d, c, b, color);
  else builder.quad(a, b, c, d, color);
}

const UP: Vec3 = [0, 1, 0];
const lift = ([x, z]: Point, y: number): Vec3 => [x, y, z];
// Peaks in the middle of an edge and vanishes at the corners neighbours share.
const bump = (t: number) => 4 * t * (1 - t);

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mixColor = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** Rows of ground points across one edge, joined segment by segment into quads. */
function strip(
  builder: MeshBuilder,
  rows: (t: number, k: number) => Vec3[],
  colors: readonly (RGB | ((segment: number) => RGB))[],
  normals: readonly Vec3[],
) {
  let previous = rows(0, 0);
  const first = previous;
  for (let k = 1; k <= SEGMENTS; k++) {
    const current = rows(k / SEGMENTS, k);
    for (let row = 0; row < colors.length; row++)
      facing(
        builder,
        [previous[row], current[row], current[row + 1], previous[row + 1]],
        typeof colors[row] === "function"
          ? (colors[row] as (segment: number) => RGB)(k)
          : (colors[row] as RGB),
        normals[row],
      );
    previous = current;
  }
  return [first, previous];
}

function beach(
  builder: MeshBuilder,
  edge: number,
  edges: number,
  width: number,
  reachOut: number,
  duneGrass: RGB,
) {
  const at = edgeFrame(edge, edges);
  strip(
    builder,
    (t, k) => {
      const swell = bump(t);
      const jut = reachOut * swell * (0.35 + 0.65 * jitter(edge, k, 1));
      // Two octaves keep the dune line from following the hex edge.
      // Every beach keeps the full width at corners, so neighbours always meet.
      const reach =
        (BEACH_WIDTH + (width - BEACH_WIDTH) * swell) *
        (1 +
          0.8 * swell * (jitter(edge, k, 2) - 0.5) +
          0.45 * swell * (jitter(edge, k >> 1, 7) - 0.5));
      const wet = 0.3 + 0.1 * swell * jitter(edge, k, 6);
      return [
        lift(at(t, -reach - 0.014), SAND_Y),
        lift(at(t, -reach), SAND_Y),
        lift(at(t, -reach * wet + jut * 0.6), SAND_Y),
        lift(at(t, jut), 0.0012),
        lift(at(t, jut + 0.008), 0.0004),
        lift(at(t, jut + 0.035), SUBMERGED_Y),
      ];
    },
    [duneGrass, PALETTE.sand, PALETTE.wetSand, PALETTE.surf, PALETTE.wetSand],
    [UP, UP, UP, UP, UP],
  );
}

function capCliff(builder: MeshBuilder, profile: readonly Vec3[], away: Vec3) {
  const base: Vec3 = [profile[0][0], SUBMERGED_Y, profile[0][2]];
  for (let i = 0; i < profile.length - 1; i++)
    facingTriangle(
      builder,
      [base, profile[i], profile[i + 1]],
      PALETTE.cliffFace,
      away,
    );
}

function cliff(
  builder: MeshBuilder,
  edge: number,
  joins: number,
  top: RGB,
  trimmed: number,
) {
  const at = edgeFrame(edge, joins);
  const [ax, az] = HEX[edge],
    [bx, bz] = HEX[(edge + 1) % 6];
  const outward: Vec3 = [(ax + bx) * 2, 0.35, (az + bz) * 2];
  const adjacent = (index: number) => 1 << ((edge + (index === 0 ? 5 : 1)) % 6);
  // Where the next edge is land the rim dips into a gully, so a neighbouring
  // cliff continues at the same height and a neighbouring beach meets a low cap.
  // Open water mitres the same way, including a map edge with no neighbour.
  const mitred = [0, 1].map((index) => (joins & adjacent(index)) !== 0);
  // Only another trimmed cliff closes this profile. An open-only edge does not.
  const exposed = [0, 1].map((index) => (trimmed & adjacent(index)) === 0);
  const [start, end] = strip(
    builder,
    (t, k) => {
      const corner = k === 0 ? 0 : k === SEGMENTS ? 1 : -1;
      // Ease the rim down toward a gully over the last 40% of the edge.
      const ease = (distance: number, open: boolean) => {
        if (open) return 1;
        const f = Math.min(1, distance / 0.4);
        return CLIFF_GULLY + (1 - CLIFF_GULLY) * f * f * (3 - 2 * f);
      };
      const envelope = ease(t, mitred[0]) * ease(1 - t, mitred[1]);
      const height =
        CLIFF_HEIGHT *
        envelope *
        (corner < 0 ? 0.8 + 0.5 * jitter(edge, k, 3) : 1);
      const jut = CLIFF_JUT * bump(t) * (0.3 + 0.7 * jitter(edge, k, 4));
      const ledge = corner < 0 ? 0.012 + 0.008 * jitter(edge, k, 5) : 0.016;
      return [
        lift(at(t, -CLIFF_WIDTH), 0),
        lift(at(t, -CLIFF_WIDTH * 0.25 + jut * 0.5), height * 0.82),
        lift(at(t, jut - 0.016), height),
        lift(at(t, jut + 0.004), height * 0.97),
        lift(at(t, jut + ledge), height * 0.46),
        lift(at(t, jut + 0.026), 0.004),
        lift(at(t, jut + 0.034), 0.0008),
        lift(at(t, jut + 0.042), SUBMERGED_Y),
      ];
    },
    [
      top,
      mixColor(top, PALETTE.sunlitTurf, 0.25),
      PALETTE.cliffLip,
      PALETTE.cliffFace,
      PALETTE.cliffFaceShade,
      PALETTE.cliffBase,
      // Broken surf where waves meet the cliff foot.
      (segment) =>
        jitter(edge, segment, 8) < 0.6 ? PALETTE.surf : PALETTE.cliffBase,
    ],
    [UP, UP, UP, outward, outward, outward, UP],
  );
  // Close an exposed end. Two cliff strips meet without a cap; an open map
  // edge has no strip beside it, so the full-height profile needs one.
  [start, end].forEach((profile, index) => {
    if (!exposed[index]) return;
    const away: Vec3 = index ? [bx - ax, 0, bz - az] : [ax - bx, 0, az - bz];
    capCliff(builder, profile, away);
  });
}

/** A low rocky shelf on flat land, or a steep face carried by the existing hill. */
function gradedCliff(
  builder: MeshBuilder,
  edge: number,
  joins: number,
  trimmed: number,
  top: RGB,
  duneGrass: RGB,
  relief?: MapModel,
) {
  const at = edgeFrame(edge, joins);
  const [ax, az] = HEX[edge];
  const [bx, bz] = HEX[(edge + 1) % 6];
  const outward: Vec3 = [ax + bx, 0.16, az + bz];
  const mountain = relief?.parts.some(
    ({ material }) => material === "mountain",
  );
  const apron = mountain ? mixColor(top, PALETTE.rockShade, 0.74) : top;
  const before = 1 << ((edge + 5) % 6);
  const after = 1 << ((edge + 1) % 6);
  const ease = (distance: number) => {
    const t = Math.min(1, distance / 0.35);
    return t * t * (3 - 2 * t);
  };
  // Match the beach cross-section at shared land edges. Mitred corners share
  // the same sampled terrain height on both sides.
  const strength = (t: number) =>
    (joins & before ? 1 : ease(t)) * (joins & after ? 1 : ease(1 - t));
  const tint = (sand: RGB, stone: RGB, segment: number) =>
    mixColor(sand, stone, strength((segment - 0.5) / SEGMENTS));
  const [start, end] = strip(
    builder,
    (t, segment) => {
      const taper = strength(t);
      const roughness = bump(t);
      const jut = roughness * (0.012 + 0.033 * jitter(edge, segment, 9));
      const inland = at(
        t,
        mix(-BEACH_WIDTH - 0.014, relief ? -0.31 : -0.116, taper),
      );
      const grade = relief ? surfaceHeight(relief, ...inland) * taper : 0;
      const rise = Math.max(0, grade - SAND_Y);
      const shoulder = at(
        t,
        mix(-BEACH_WIDTH, relief ? -0.193 : -0.064, taper),
      );
      const slope = relief ? surfaceHeight(relief, ...shoulder) * taper : 0;
      const pocket = roughness * jitter(edge, segment >> 1, 13);
      // Follow the original slope until close to the edge. Shelves spread out
      // between the more exposed faces, so the coast has an irregular toe.
      const shoulderHeight = Math.max(0, Math.min(rise * 0.86, slope - 0.005));
      const brow = Math.min(shoulderHeight, rise * (0.55 - 0.14 * pocket));
      const crest = lift(
        at(t, mix(-BEACH_WIDTH * 0.3, jut - 0.026, taper)),
        mix(SAND_Y, 0.0018 + brow, taper),
      );
      const toeWidth = (0.019 + jut + 0.033 * pocket) * taper;
      const toe = lift(at(t, toeWidth), 0.0012);
      const ledge: Vec3 = [
        mix(crest[0], toe[0], 0.38),
        mix(crest[1], toe[1], mix(0.38, 0.53, taper)),
        mix(crest[2], toe[2], 0.38),
      ];
      return [
        lift(inland, SAND_Y + rise - Math.min(0.001, rise)),
        lift(shoulder, mix(SAND_Y, 0.0022 + shoulderHeight, taper)),
        crest,
        ledge,
        toe,
        lift(at(t, toeWidth + 0.008), 0.0004),
        lift(at(t, toeWidth + 0.035), SUBMERGED_Y),
      ];
    },
    [
      (segment) => tint(duneGrass, apron, segment),
      (segment) =>
        tint(PALETTE.sand, mixColor(apron, PALETTE.cliffFace, 0.2), segment),
      (segment) =>
        tint(
          PALETTE.wetSand,
          mixColor(
            PALETTE.cliffFace,
            PALETTE.cliffFaceShade,
            0.25 + 0.45 * jitter(edge, segment, 10),
          ),
          segment,
        ),
      (segment) =>
        tint(
          PALETTE.wetSand,
          mixColor(
            PALETTE.cliffFaceShade,
            PALETTE.cliffBase,
            0.35 + 0.4 * jitter(edge, segment, 11),
          ),
          segment,
        ),
      (segment) => tint(PALETTE.surf, PALETTE.cliffBase, segment),
      (segment) =>
        tint(
          PALETTE.wetSand,
          jitter(edge, segment, 12) < 0.32
            ? mixColor(PALETTE.cliffBase, PALETTE.surf, 0.45)
            : PALETTE.cliffBase,
          segment,
        ),
    ],
    [UP, UP, outward, outward, UP, UP],
  );
  if (joins & before & ~trimmed && start[0][1] > SAND_Y)
    capCliff(builder, start, [ax - bx, 0, az - bz]);
  if (joins & after & ~trimmed && end[0][1] > SAND_Y)
    capCliff(builder, end, [bx - ax, 0, bz - az]);
}

/** Match the smooth land lighting at the join and keep steep rock faces crisp. */
function smoothCliffShoulders({ positions, normals }: MapMesh) {
  const joined = new Map<string, [number, number, number]>();
  const shoulder = [];
  for (let i = 0; i < normals.length; i += 3) {
    if (normals[i + 1] < 0.55) continue;
    const x = Math.round(1e5 * positions[i]);
    const y = Math.round(1e5 * positions[i + 1]);
    const z = Math.round(1e5 * positions[i + 2]);
    const key = `${x},${y},${z}`;
    const normal = joined.get(key) ?? [0, 0, 0];
    normal[0] += normals[i];
    normal[1] += normals[i + 1];
    normal[2] += normals[i + 2];
    joined.set(key, normal);
    shoulder.push({ index: i, normal });
  }
  for (const { index, normal } of shoulder) {
    const length = Math.hypot(...normal);
    normals[index] = normal[0] / length;
    normals[index + 1] = normal[1] / length;
    normals[index + 2] = normal[2] / length;
  }
}

/**
 * Trim for a land tile's sea-facing edges, shared by every tile with the same
 * edges. `open` marks untrimmed edges that also face open water (a river mouth
 * or the edge of the map), where a band mitres instead of meeting a neighbour.
 */
export function getCoastModel(
  style: CoastStyle,
  edges: number,
  top: RGB = PALETTE.grass,
  open = 0,
  climate: RegionalGroundClimate = "temperate",
  grade?: GradedCoast,
): MapModel {
  edges &= 63;
  const joins = (edges | open) & 63;
  const topKey =
    style === "cliff" && top !== PALETTE.grass ? `:${top.join(",")}` : "";
  const openKey = joins === edges ? "" : `/${joins}`;
  const duneKey =
    (style !== "cliff" || grade) && climate !== "temperate"
      ? `:${climate}`
      : "";
  const cliffGrade = style === "cliff" ? grade : undefined;
  const relief = cliffGrade?.relief;
  const key = `coast:${style}:${edges}${openKey}${topKey}${duneKey}${cliffGrade ? `:graded${relief ? `:${relief.key}` : ""}` : ""}`;
  let models = cache;
  if (relief) {
    const previous = reliefCache.get(relief);
    models = previous ?? new Map();
    if (!previous) reliefCache.set(relief, models);
  }
  const cached = models.get(key);
  if (cached) return cached;
  const builder = new MeshBuilder();
  const { duneGrass } = GROUND_PALETTES[climate];
  for (let edge = 0; edge < 6; edge++)
    if (edges & (1 << edge))
      if (cliffGrade)
        gradedCliff(builder, edge, joins, edges, top, duneGrass, relief);
      else if (style === "cliff") cliff(builder, edge, joins, top, edges);
      else if (style === "strand")
        beach(builder, edge, joins, STRAND_WIDTH, 0, duneGrass);
      else beach(builder, edge, joins, BEACH_WIDTH, BEACH_JUT, duneGrass);
  const mesh = builder.build();
  if (relief) smoothCliffShoulders(mesh);
  const model: MapModel = {
    key,
    parts: [
      {
        mesh,
        castsShadow: style === "cliff" && (!cliffGrade || !!relief),
        receivesShadow: style !== "cliff",
        terrainRelief: true,
      },
    ],
    terminals: [],
    footprint: 1,
    height: cliffGrade
      ? mesh.positions.reduce(
          (height, value, index) =>
            index % 3 === 1 ? Math.max(height, value) : height,
          SAND_Y,
        )
      : style === "cliff"
        ? COAST_TRIM_HEIGHT
        : SAND_Y,
  };
  models.set(key, model);
  return model;
}

const scorched = new WeakMap<MapModel, MapModel>();

/** Burnt turf and dune grass, matching the scorched terrain beside them. */
export function scorchedCoast(model: MapModel): MapModel {
  const cached = scorched.get(model);
  if (cached) return cached;
  const tinted = {
    ...model,
    key: `${model.key}:scorched`,
    parts: model.parts.map((part) => ({
      ...part,
      mesh: scorchTerrainMesh(part.mesh),
    })),
  };
  scorched.set(model, tinted);
  return tinted;
}

/** Highlands meet the sea with cliffs; low farmland and river mouths with sand. */
export function coastStyle(
  terrain: TerrainType,
  artHash: number,
  footprint: number,
  cabled = false,
): CoastStyle {
  // Wide facilities reach the shoreline, and sea cables come ashore there: a
  // narrow level strand keeps both clear.
  if (footprint > 0.65 || cabled) return "strand";
  switch (terrain) {
    case "mountain":
    case "hills":
      return "cliff";
    case "forest":
      return (artHash >>> 24) & 1 ? "cliff" : "beach";
    case "plains":
      return ((artHash >>> 24) & 3) === 0 ? "cliff" : "beach";
    default:
      return "beach";
  }
}

export function coastTop(
  terrain: TerrainType,
  climate: RegionalGroundClimate = "temperate",
): RGB {
  return terrain === "mountain" ? PALETTE.grass : GROUND_PALETTES[climate].turf;
}
