import type { RegionalGroundClimate } from "../../../data/RegionalGeography";
import { MeshBuilder } from "./MeshBuilder";
import { scorchTerrainMesh } from "./TerrainWeatherMaterials";
import { GROUND_PALETTES, PALETTE } from "./Palette";
import { GROUND_HEX_CORNERS as HEX } from "./Projection";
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

/** Give each sloped sand quad an upward-facing winding. */
function facingUp(
  builder: MeshBuilder,
  [a, b, c, d]: readonly Vec3[],
  color: RGB,
) {
  const normalY = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
  if (normalY < 0) builder.quad(a, d, c, b, color);
  else builder.quad(a, b, c, d, color);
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
): MapModel {
  edges &= 63;
  const joins = (edges | open) & 63;
  const openKey = joins === edges ? "" : `/${joins}`;
  const duneKey = climate === "temperate" ? "" : `:${climate}`;
  const key = `coast:${style}:${edges}${openKey}${duneKey}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const builder = new MeshBuilder();
  const { duneGrass } = GROUND_PALETTES[climate];
  for (let edge = 0; edge < 6; edge++)
    if (edges & (1 << edge))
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
    ],
    terminals: [],
    footprint: 1,
    height: SAND_Y,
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
    parts: model.parts.map((part) => ({
      ...part,
      mesh: scorchTerrainMesh(part.mesh),
    })),
  };
  scorched.set(model, tinted);
  return tinted;
}

/** Narrow the beach under wide facilities and where sea cables come ashore. */
export function coastStyle(footprint: number, cabled = false): CoastStyle {
  return footprint > 0.65 || cabled ? "strand" : "beach";
}
