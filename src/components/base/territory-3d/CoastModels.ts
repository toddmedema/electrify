import type { RegionalGroundClimate } from "../../../data/RegionalGeography";
import { portHalfWidth, WATERSHED_BANK_DEPTH } from "./WaterSurface";
import { MeshBuilder } from "./MeshBuilder";
import { scorchTerrainMesh } from "./TerrainWeatherMaterials";
import { GROUND_PALETTES, PALETTE } from "./Palette";
import { GROUND_HEX_CORNERS as HEX, GROUND_RADIUS } from "./Projection";
import type { MapModel, RGB, Vec3 } from "./Types";

/** A strand is a narrow beach without spits, beside wide facilities and sea cables. */
export type CoastStyle = "beach" | "strand";
type Point = readonly [number, number];

const SEGMENTS = 8;
const SIN_60 = Math.sqrt(3) / 2;
/** Above farm fields (0.0015) and below the projected shadow plane (0.003). */
const SAND_Y = 0.0025;
export const BEACH_WIDTH = 0.14;
const BEACH_JUT = 0.03;
/** Mid-edge width of the narrow beach beside wide facilities. */
const STRAND_WIDTH = 0.095;
/** Below the ocean surface, so every trim meets the water without a visible seam. */
const SUBMERGED_Y = -0.02;

const cache = new Map<string, MapModel>();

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

/** Give each sloped sand quad an upward-facing winding. Each triangle is wound
 * on its own: a bar tip collapses two corners, and a bank can twist. */
function facingUp(
  builder: MeshBuilder,
  [a, b, c, d]: readonly Vec3[],
  color: RGB,
) {
  for (const [p, q, r] of [
    [a, b, c],
    [a, c, d],
  ]) {
    const normalY =
      (q[2] - p[2]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[2] - p[2]);
    if (normalY < 0) builder.triangle(p, r, q, color);
    else builder.triangle(p, q, r, color);
  }
}

const lift = ([x, z]: Point, y: number): Vec3 => [x, y, z];
// Peaks in the middle of an edge and vanishes at the corners neighbours share.
const bump = (t: number) => 4 * t * (1 - t);

/** Rows of ground points across one edge, joined segment by segment into quads. */
function strip(
  builder: MeshBuilder,
  rows: (t: number, k: number) => Vec3[],
  colors: readonly RGB[],
) {
  let previous = rows(0, 0);
  for (let k = 1; k <= SEGMENTS; k++) {
    const current = rows(k / SEGMENTS, k);
    for (let row = 0; row < colors.length; row++)
      facingUp(
        builder,
        [previous[row], current[row], current[row + 1], previous[row + 1]],
        colors[row],
      );
    previous = current;
  }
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
  );
}

/** Two unequal spits sweep out from the beach. Their inner edges diverge,
 * leaving a broadening channel and a narrow tidal cut beside the outer bar. */
function deltaBanks(
  builder: MeshBuilder,
  water: MeshBuilder,
  edge: number,
  joins: number,
  duneGrass: RGB,
  narrow: boolean,
  variant: number,
  widths: number,
) {
  const frame = edgeFrame(edge, joins);
  const a = HEX[edge],
    b = HEX[(edge + 1) % 6];
  const outward = [a[0] + b[0], a[1] + b[1]];
  const at = (across: number, out: number, y: number): Vec3 => {
    const coord = (i: 0 | 1) =>
      outward[i] * (0.5 + out) + ((b[i] - a[i]) * across) / GROUND_RADIUS;
    return [coord(0), y, coord(1)];
  };
  const half = portHalfWidth(widths, edge);
  // Bridge the variable freshwater level and the fixed sea surface.
  water.quad(
    at(-half, -0.14, WATERSHED_BANK_DEPTH),
    at(half, -0.14, WATERSHED_BANK_DEPTH),
    at(half, 0, 0.0005),
    at(-half, 0, 0.0005),
    PALETTE.riverWater,
    PALETTE.riverWater,
    PALETTE.oceanShallow,
    PALETTE.oceanShallow,
  );
  // A shallow plume breaks the straight tile boundary into lobes.
  const drift = variant & 1 ? 1 : -1;
  let left = at(-half, 0, 0.0005),
    right = at(-half * 1.38, 0.08, 0.0005);
  for (let k = 1; k <= SEGMENTS; k++) {
    const t = k / SEGMENTS;
    const x = half * (2 * t - 1);
    const lip = at(x, 0, 0.0005);
    const outer = at(
      x * 1.38 + drift * 0.025 * t,
      0.08 + 0.16 * bump(t) * (0.6 + 0.4 * jitter(edge, k, 6 + variant)),
      0.0005,
    );
    water.quad(
      left,
      lip,
      outer,
      right,
      PALETTE.oceanShallow,
      PALETTE.oceanShallow,
      PALETTE.oceanMid,
      PALETTE.oceanMid,
    );
    left = lip;
    right = outer;
  }
  for (const side of [-1, 1]) {
    const reach =
      (narrow ? 0.065 : 0.107) + 0.073 * jitter(edge, side, 4 + variant);
    const corner = side === 1 ? 1 : 0;
    strip(
      builder,
      (t, k) => {
        // Follow the adjoining beach profile at the corner and fold back
        // to the dry bank at the port. Keep the centre of the channel clear.
        const jut =
          reach * bump(t) * t * (1.4 + 0.26 * jitter(edge, k, variant));
        const row = (f: number, y: number): Vec3 => {
          const start = frame(corner, -BEACH_WIDTH * f);
          const end = at(side * half, -0.037 * f, y);
          return [
            start[0] * (1 - t) + end[0] * t + outward[0] * jut * (1 - f),
            y,
            start[1] * (1 - t) + end[2] * t + outward[1] * jut * (1 - f),
          ];
        };
        return [
          row(1.1, SAND_Y),
          row(1, SAND_Y),
          row(0.3, SAND_Y),
          row(0, 0.0012),
        ];
      },
      [duneGrass, PALETTE.sand, PALETTE.wetSand],
    );
  }
  // The current divides around a low, offset bar and reunites beyond it.
  const bar = (
    side: number,
    start: number,
    length: number,
    width: number,
    hooked = false,
  ) => {
    strip(
      builder,
      (t, k) => {
        const center =
          side *
          (hooked
            ? 0.124 - 0.09 * bump(t) + 0.025 * t
            : 0.05 + 0.056 * t - 0.012 * bump(t));
        const radius =
          width *
          bump(t) *
          (1.14 - 0.56 * t + 0.32 * jitter(edge, k, 3 + variant));
        const row = (f: number, y: number) =>
          at(center + radius * f, start + t * length, y);
        return [
          row(-1, 0.001),
          row(-0.86, SAND_Y),
          row(-0.48 + 0.25 * t, 0.004),
          row(0.54 - 0.49 * t, 0.004),
          row(0.88, SAND_Y),
          row(1, 0.001),
        ];
      },
      [PALETTE.wetSand, PALETTE.sand, duneGrass, PALETTE.sand, PALETTE.wetSand],
    );
  };
  if (drift > 0) bar(drift, 0.018, 0.25, 0.056, true);
  else bar(drift, 0.028, 0.212 + 0.024 * variant, 0.059);
  if (!narrow && (variant === 0 || variant === 3))
    bar(-drift, 0.098, 0.138, 0.042);
}

/**
 * Trim for a land tile's sea-facing edges, shared by every tile with the same
 * edges. `open` marks untrimmed edges that also face open water (a river mouth
 * or the edge of the map), where a band mitres instead of meeting a neighbour.
 */
export function getCoastModel(
  style: CoastStyle,
  edges: number,
  open = 0,
  climate: RegionalGroundClimate = "temperate",
  delta = 0,
  variant = 0,
  widths = 0,
): MapModel {
  edges &= 63;
  const joins = (edges | open | delta) & 63;
  const openKey = joins === edges ? "" : `/${joins}`;
  const duneKey = climate === "temperate" ? "" : `:${climate}`;
  const key = `coast:${style}:${edges}${openKey}${duneKey}${delta ? `:delta:${delta}:${variant}:${widths}` : ""}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const builder = new MeshBuilder();
  const plume = delta ? new MeshBuilder() : undefined;
  const { duneGrass } = GROUND_PALETTES[climate];
  for (let edge = 0; edge < 6; edge++)
    if (plume && delta & (1 << edge))
      deltaBanks(
        builder,
        plume,
        edge,
        joins,
        duneGrass,
        style === "strand",
        variant,
        widths,
      );
    else if (edges & (1 << edge))
      beach(
        builder,
        edge,
        joins,
        style === "strand" ? STRAND_WIDTH : BEACH_WIDTH,
        style === "strand" ? 0 : BEACH_JUT,
        duneGrass,
      );
  const model: MapModel = {
    key,
    parts: [
      {
        mesh: builder.build(),
        castsShadow: false,
        receivesShadow: true,
        terrainRelief: true,
      },
      ...(plume
        ? [
            {
              mesh: plume.build(),
              material: "water" as const,
              castsShadow: false,
              receivesShadow: true,
            },
          ]
        : []),
    ],
    terminals: [],
    footprint: 1,
    height: delta ? 0.004 : SAND_Y,
  };
  cache.set(key, model);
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
    parts: model.parts.map((part) =>
      part.material === "water"
        ? part
        : {
            ...part,
            mesh: scorchTerrainMesh(part.mesh),
          },
    ),
  };
  scorched.set(model, tinted);
  return tinted;
}

/** Narrow the beach under wide facilities and where sea cables come ashore. */
export function coastStyle(footprint: number, cabled = false): CoastStyle {
  return footprint > 0.65 || cabled ? "strand" : "beach";
}
