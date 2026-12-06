import { scorchTerrainMesh } from "./TerrainWeatherMaterials";
import type { RegionalGroundClimate } from "../../../data/RegionalGeography";
import type { TerrainType } from "../../../Types";
import { HEX_NEIGHBORS } from "../TerritoryHexGeometry";
import { buildFarms } from "./FarmModels";
import { getForestModel } from "./ForestModels";
import { buildHillRelief } from "./HillModels";
import { MeshBuilder } from "./MeshBuilder";
import { buildMountainRelief, mountainProfile } from "./MountainModels";
import { GROUND_PALETTES, PALETTE, rgb } from "./Palette";
import { GROUND_HEX_CORNERS as HEX, GROUND_RADIUS } from "./Projection";
import type {
  HillSite,
  MapMesh,
  MapModel,
  ModelPart,
  RGB,
  TerrainModelOptions,
  Vec3,
} from "./Types";
import { WATERSHED_BANK_DEPTH } from "./WaterSurface";

type GroundPoint = readonly [number, number];
type RaisedPoint = readonly [number, number, number];

const CLEAR_WIDTHS = [0.55, 0.65, 0.8, 1.2] as const;
const FARM_CLEAR_WIDTHS = [0, 0.26, ...CLEAR_WIDTHS];
const DEPTH = 0.055;
const RIVER_PORT_HALF_WIDTH = 0.145;
const RIVER_BANK_INSET = 0.13;
const OPPOSITE_RIVER_PORTS = [0b001001, 0b010010, 0b100100];
interface TerrainCache {
  models: Record<Exclude<TerrainType, "forest">, (MapModel | undefined)[]>;
  /** Hydro shore lakes must not reuse a normal lake slot. */
  damShoreLakes: (MapModel | undefined)[];
  reliefFloor?: MapMesh;
  forestFloor?: MapMesh;
}
const terrainCaches = new Map<RegionalGroundClimate, TerrainCache>();

function terrainCache(climate: RegionalGroundClimate): TerrainCache {
  const cached = terrainCaches.get(climate);
  if (cached) return cached;
  const cache: TerrainCache = {
    models: {
      plains: [],
      hills: [],
      mountain: [],
      river: [],
      lake: [],
      ocean: [],
    },
    damShoreLakes: [],
  };
  terrainCaches.set(climate, cache);
  return cache;
}

class GroundBuilder extends MeshBuilder {
  constructor(readonly turf: RGB) {
    super();
  }
}
const hillModels = new WeakMap<HillSite["terrainAt"], Map<string, MapModel>>();
/** Shore radius at each corner, per closed-lake art variant. */
const LAKE_CORNERS = [
  [0.73, 0.76, 0.69, 0.75, 0.7, 0.74],
  [0.66, 0.78, 0.74, 0.68, 0.77, 0.71],
  [0.76, 0.68, 0.72, 0.79, 0.67, 0.73],
  [0.7, 0.74, 0.79, 0.66, 0.72, 0.77],
] as const;
/** Outward bulge of each closed-lake side, per art variant, in tile widths. */
const LAKE_BULGES = [
  [0.045, 0.025, 0.05, 0.035, 0.055, 0.03],
  [0.03, 0.055, 0.025, 0.05, 0.035, 0.045],
  [0.05, 0.04, 0.03, 0.055, 0.025, 0.04],
  [0.035, 0.05, 0.045, 0.025, 0.05, 0.035],
] as const;
const LAKE_SIDE_STEPS = 4;
const DESERT_SOIL: readonly (readonly [GroundPoint, RGB])[] = [
  [[-0.13, 0.06], rgb("#C3A477")],
  [[0.15, 0.15], rgb("#E3C596")],
  [[0.06, -0.16], rgb("#C9A277")],
  [[-0.19, -0.15], rgb("#DFC39D")],
];

const point = ([x, z]: GroundPoint, y = 0): Vec3 => [x, y, z];
const lerp = (a: GroundPoint, b: GroundPoint, t: number): GroundPoint => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
];
const scaled = (p: GroundPoint, scale: number): GroundPoint => [
  p[0] * scale,
  p[1] * scale,
];

/** The hydro wall sits forward of this line, so the lake can fill the tile behind it. */
const DAM_SHORE_Z = 0.1;

/** Keep one side of a convex ground polygon at the dam's shore line. */
function clipGroundZ(
  polygon: readonly GroundPoint[],
  keepPositive: boolean,
  shore = DAM_SHORE_Z,
): GroundPoint[] {
  const output: GroundPoint[] = [];
  const inside = (z: number) => (keepPositive ? z >= shore : z <= shore);
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const inA = inside(a[1]);
    const inB = inside(b[1]);
    if (inA) output.push(a);
    if (inA !== inB) {
      const t = (shore - a[1]) / (b[1] - a[1]);
      output.push([a[0] + (b[0] - a[0]) * t, shore]);
    }
  }
  return output;
}

/** Give each convex ground/relief face an upward flat normal, regardless of its perimeter order. */
function surface(
  builder: MeshBuilder,
  polygon: readonly Vec3[],
  color: RGB | ((index: number) => RGB),
) {
  const shade = typeof color === "function" ? color : () => color;
  for (let i = 1; i < polygon.length - 1; i++) {
    const a = polygon[0],
      b = polygon[i],
      c = polygon[i + 1];
    const area = (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-12) continue;
    const [second, third] = area > 0 ? [i + 1, i] : [i, i + 1];
    builder.triangle(
      a,
      polygon[second],
      polygon[third],
      shade(0),
      shade(second),
      shade(third),
    );
  }
}

function substrate(
  builder: MeshBuilder,
  water: boolean,
  ports: number,
  lakeEdges = 0,
) {
  const side = water ? PALETTE.oceanFloor : PALETTE.earthShade;
  for (let i = 0; i < 6; i++) {
    const a = HEX[i],
      b = HEX[(i + 1) % 6];
    const edge: Vec3[] = [];
    if (ports & (1 << i)) {
      const [left, right] = waterMouth(i, lakeEdges);
      const [bedLeft, bedRight] = riverBed(left, right);
      // The same shelf profile cuts the tile wall below the waterline.
      const [leftRim, leftShelf, leftBed] = riverShelfProfile(left, bedLeft);
      const [rightRim, rightShelf, rightBed] = riverShelfProfile(
        right,
        bedRight,
      );
      // A corner shared by three lake tiles is submerged on both edges.
      if (left === a) edge.push(point(a, WATERSHED_BANK_DEPTH));
      else edge.push(point(a), leftRim, leftShelf, leftBed);
      if (right === b) edge.push(point(b, WATERSHED_BANK_DEPTH));
      else edge.push(rightBed, rightShelf, rightRim, point(b));
    } else edge.push(point(a), point(b));
    for (let j = 1; j < edge.length; j++) {
      const start = edge[j - 1];
      const end = edge[j];
      builder.quad(
        start,
        end,
        [end[0], -DEPTH, end[2]],
        [start[0], -DEPTH, start[2]],
        side,
      );
    }
    builder.triangle([0, -DEPTH, 0], point(a, -DEPTH), point(b, -DEPTH), side);
  }
}

function ground(builder: MeshBuilder, color: RGB) {
  surface(
    builder,
    HEX.map((p) => point(p)),
    color,
  );
}

/** Keep the edge color shared with neighboring land while varying exposed soil. */
function desertGround(builder: GroundBuilder, variant: number) {
  const [center, soil] = DESERT_SOIL[variant];
  for (let edge = 0; edge < HEX.length; edge++) {
    const corners = [center, HEX[edge], HEX[(edge + 1) % HEX.length]];
    surface(
      builder,
      corners.map((p) => point(p)),
      (i) => (i === 0 ? soil : builder.turf),
    );
  }
}

/** Clip a convex raised face and grade its cut edge down to the level building pad. */
function clip(
  polygon: readonly RaisedPoint[],
  axis: 0 | 2,
  boundary: number,
  sign: number,
  keepOutside: boolean,
  cutToGrade = true,
): RaisedPoint[] {
  const output: RaisedPoint[] = [];
  const distance = (p: RaisedPoint) => (p[axis] - boundary) * sign;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i],
      b = polygon[(i + 1) % polygon.length];
    const da = distance(a),
      db = distance(b);
    const insideA = keepOutside ? da >= 0 : da <= 0;
    const insideB = keepOutside ? db >= 0 : db <= 0;
    if (insideA) output.push(a);
    if (insideA !== insideB) {
      const t = da / (da - db);
      output.push([
        a[0] + (b[0] - a[0]) * t,
        cutToGrade ? 0 : a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
      ]);
    }
  }
  return output;
}

function raisedFace(
  builder: MeshBuilder,
  polygon: readonly RaisedPoint[],
  clear: number,
  color: RGB,
) {
  if (!polygon.some((p) => p[1] > 0)) return;
  // Disjoint exterior regions avoid both overlapping relief and triangles spanning the pad.
  let remaining = polygon;
  for (const [axis, sign] of [
    [0, -1],
    [0, 1],
    [2, -1],
    [2, 1],
  ] as const) {
    const exterior = clip(remaining, axis, sign * clear, sign, true);
    if (exterior.some((p) => p[1] > 0)) surface(builder, exterior, color);
    remaining = clip(remaining, axis, sign * clear, sign, false);
  }
}

/** Grade only the square itself. Keep the original heights on the extensions
 * of its cut lines so they don't cut four visible gullies through the slopes. */
function hillFace(
  builder: GroundBuilder,
  face: readonly Vec3[],
  clear: number,
) {
  if (!face.some((point) => point[1] > 1e-9)) return;
  if (!clear) {
    surface(builder, face, builder.turf);
    return;
  }
  const strips = (poly: readonly Vec3[], axis: 0 | 2) => [
    clip(poly, axis, -clear, -1, true, false),
    clip(
      clip(poly, axis, -clear, -1, false, false),
      axis,
      clear,
      1,
      false,
      false,
    ),
    clip(poly, axis, clear, 1, true, false),
  ];
  strips(face, 0).forEach((column, x) => {
    if (column.length < 3) return;
    strips(column, 2).forEach((strip, z) => {
      if (x === 1 && z === 1) return;
      const graded = strip.map(([px, y, pz]): Vec3 => [
        px,
        Math.max(Math.abs(px), Math.abs(pz)) <= clear + 1e-9 ? 0 : y,
        pz,
      ]);
      if (graded.some((p) => p[1] > 0)) surface(builder, graded, builder.turf);
    });
  });
}

/** A low sandy berm between two shore points, pushed outward by each point's own offset. */
function bank(
  builder: GroundBuilder,
  a: GroundPoint,
  b: GroundPoint,
  outA: GroundPoint,
  outB: GroundPoint,
  clear: number,
) {
  const outer = (p: GroundPoint, out: GroundPoint, share = 1): GroundPoint => [
    p[0] + out[0] * share,
    p[1] + out[1] * share,
  ];
  const ridge = (p: GroundPoint, out: GroundPoint): Vec3 =>
    point(outer(p, out, 0.6), 0.022);
  raisedFace(
    builder,
    [point(a), point(b), ridge(b, outB), ridge(a, outA)],
    clear,
    PALETTE.sand,
  );
  raisedFace(
    builder,
    [
      ridge(a, outA),
      ridge(b, outB),
      point(outer(b, outB)),
      point(outer(a, outA)),
    ],
    clear,
    builder.turf,
  );
}

/** A shallow submerged shelf exposes shoreline as the surface drops. */
function waterBank(
  floor: MeshBuilder,
  a: GroundPoint,
  b: GroundPoint,
  lowA: GroundPoint,
  lowB: GroundPoint,
) {
  surface(
    floor,
    [
      point(a),
      point(b),
      point(lowB, WATERSHED_BANK_DEPTH),
      point(lowA, WATERSHED_BANK_DEPTH),
    ],
    PALETTE.lakeShore,
  );
}

function riverShelfProfile(rim: GroundPoint, bed: GroundPoint) {
  return [
    point(rim),
    point(lerp(rim, bed, 0.68), -0.018),
    point(bed, WATERSHED_BANK_DEPTH),
  ] as const;
}

function riverShelf(
  floor: MeshBuilder,
  a: GroundPoint,
  b: GroundPoint,
  lowA: GroundPoint,
  lowB: GroundPoint,
) {
  const [rimA, shallowA, bedA] = riverShelfProfile(a, lowA);
  const [rimB, shallowB, bedB] = riverShelfProfile(b, lowB);
  surface(floor, [rimA, rimB, shallowB, shallowA], PALETTE.riverShelf);
  surface(floor, [shallowA, shallowB, bedB, bedA], PALETTE.riverShallows);
}

type RiverSection = readonly [
  leftLand: GroundPoint,
  leftBank: GroundPoint,
  rightBank: GroundPoint,
  rightLand: GroundPoint,
  dryWaterRise?: number,
];

function riverPort(
  a: GroundPoint,
  b: GroundPoint,
  sharedLake = false,
): [GroundPoint, GroundPoint] {
  // A shared basin has only a narrow shore at the corners of its join.
  const half = sharedLake ? 0.425 : RIVER_PORT_HALF_WIDTH / GROUND_RADIUS;
  return [lerp(a, b, 0.5 - half), lerp(a, b, 0.5 + half)];
}

/** Carry water all the way to corners enclosed by three lake tiles. Both tiles
 * sharing an edge see the same third lake at its end. */
function waterMouth(
  edge: number,
  lakeEdges: number,
): [GroundPoint, GroundPoint] {
  const a = HEX[edge];
  const b = HEX[(edge + 1) % HEX.length];
  const sharedLake = !!(lakeEdges & (1 << edge));
  const [left, right] = riverPort(a, b, sharedLake);
  if (!sharedLake) return [left, right];
  return [
    lakeEdges & (1 << ((edge + HEX.length - 1) % HEX.length)) ? a : left,
    lakeEdges & (1 << ((edge + 1) % HEX.length)) ? b : right,
  ];
}

function riverBed(a: GroundPoint, b: GroundPoint): [GroundPoint, GroundPoint] {
  return [lerp(a, b, RIVER_BANK_INSET), lerp(b, a, RIVER_BANK_INSET)];
}

function riverStrip(
  floor: GroundBuilder,
  water: MeshBuilder,
  from: RiverSection,
  to: RiverSection,
  toBed?: readonly [GroundPoint, GroundPoint],
) {
  const [landA, a, b, landB, riseA] = from;
  const [landC, c, d, landD, riseB] = to;
  surface(
    floor,
    [landA, landC, c, a].map((p) => point(p)),
    floor.turf,
  );
  surface(
    floor,
    [b, d, landD, landB].map((p) => point(p)),
    floor.turf,
  );
  surface(
    water,
    [point(a, riseA), point(c, riseB), point(d, riseB), point(b, riseA)],
    PALETTE.riverWater,
  );
  if (a !== b || c !== d) {
    const [bedA, bedB] = riverBed(a, b);
    const [bedC, bedD] = toBed ?? riverBed(c, d);
    if (a !== landA || c !== landC) riverShelf(floor, a, c, bedA, bedC);
    if (b !== landB || d !== landD) riverShelf(floor, d, b, bedD, bedB);
  }
}

type ChannelProfile = readonly [
  distance: number,
  center: number,
  halfWidth: number,
];

function riverAxis(axis: number) {
  const [ax, az] = HEX[axis];
  const [bx, bz] = HEX[(axis + 1) % 6];
  const normalX = ax + bx;
  const normalZ = az + bz;
  return (x: number, z: number): GroundPoint => [
    x * normalX - z * normalZ,
    x * normalZ + z * normalX,
  ];
}

function channelSection(
  along: ReturnType<typeof riverAxis>,
  x: number,
  center: number,
  halfWidth: number,
  leftLand: number,
  rightLand: number,
  dryWaterRise?: number,
): RiverSection {
  const leftBank = along(x, center - halfWidth);
  return [
    along(x, leftLand),
    leftBank,
    halfWidth ? along(x, center + halfWidth) : leftBank,
    along(x, rightLand),
    dryWaterRise,
  ];
}

function riverAlongAxis(
  floor: GroundBuilder,
  water: MeshBuilder,
  along: ReturnType<typeof riverAxis>,
  profile: readonly ChannelProfile[],
  dryWaterRiseAt?: (x: number) => number,
) {
  let previous: RiverSection | undefined;
  for (const [x, center, halfWidth] of profile) {
    const land = GROUND_RADIUS * (1 - Math.abs(x));
    const section = channelSection(
      along,
      x,
      center,
      halfWidth,
      -land,
      land,
      dryWaterRiseAt?.(x),
    );
    if (previous) riverStrip(floor, water, previous, section);
    previous = section;
  }
}

type FeederProfile = readonly [
  distance: number,
  ...channels: (readonly [center: number, halfWidth: number])[],
];

/** Narrow feeder water remains visible at low runoff and grades down before the tile edge. */
function headwaterRise(x: number) {
  const t = Math.min(1, Math.max(0, (x - 0.14) / 0.31));
  return 0.04 * (1 - t * t * (3 - 2 * t));
}

function feederReach(
  floor: GroundBuilder,
  water: MeshBuilder,
  along: ReturnType<typeof riverAxis>,
  profile: readonly FeederProfile[],
  joiningBank: number,
) {
  let previous: RiverSection[] = [];
  for (const [row, [x, ...branches]] of profile.entries()) {
    const land = GROUND_RADIUS * (1 - Math.abs(x));
    const sections = branches.map(([center, width], index) => {
      const left = branches[index - 1];
      const right = branches[index + 1];
      return channelSection(
        along,
        x,
        center,
        width,
        left ? (left[0] + left[1] + center - width) / 2 : -land,
        right ? (right[0] - right[1] + center + width) / 2 : land,
        headwaterRise(x),
      );
    });
    previous.forEach((from, index) => {
      const to = sections[index];
      const bed = riverBed(to[1], to[2]);
      if (row === profile.length - 1) {
        // Both inner shelves taper away where the feeder joins the channel.
        if (index === joiningBank) bed[1] = to[2];
        if (index === joiningBank + 1) bed[0] = to[1];
      }
      riverStrip(floor, water, from, to, bed);
    });
    previous = sections;
  }
}

function headwaters(
  floor: GroundBuilder,
  water: MeshBuilder,
  axis: number,
  variant: number,
) {
  const rotate = riverAxis(axis);
  const along = (x: number, z: number) => rotate(x, variant ? -z : z);
  // Irregular source lengths and two staggered confluences give the main
  // stream a continuous course between the smaller, rounded feeder streams.
  feederReach(
    floor,
    water,
    along,
    [
      [-0.5, [-0.205, 0], [-0.041, 0], [0.243, 0]],
      [-0.465, [-0.205, 0], [-0.04, 0], [0.243, 0]],
      [-0.446, [-0.205, 0], [-0.037, 0.014], [0.243, 0]],
      [-0.408, [-0.226, 0], [-0.025, 0.023], [0.25, 0]],
      [-0.392, [-0.228, 0.01], [-0.014, 0.025], [0.255, 0]],
      [-0.372, [-0.224, 0.018], [0.007, 0.03], [0.26, 0]],
      [-0.328, [-0.195, 0.028], [0.04, 0.036], [0.275, 0]],
      [-0.31, [-0.18, 0.027], [0.049, 0.04], [0.276, 0.014]],
      [-0.278, [-0.174, 0.025], [0.057, 0.046], [0.274, 0.022]],
      [-0.236, [-0.185, 0.025], [0.045, 0.053], [0.252, 0.024]],
      [-0.191, [-0.191, 0.029], [0.021, 0.058], [0.217, 0.023]],
      [-0.147, [-0.176, 0.034], [-0.011, 0.063], [0.199, 0.026]],
      [-0.105, [-0.149, 0.035], [-0.028, 0.067], [0.203, 0.028]],
      [-0.07, [-0.12, 0.03], [-0.02, 0.07], [0.217, 0.025]],
    ],
    0,
  );
  feederReach(
    floor,
    water,
    along,
    [
      [-0.07, [-0.05, 0.1], [0.217, 0.025]],
      [-0.025, [-0.029, 0.101], [0.233, 0.025]],
      [0, [-0.017, 0.104], [0.235, 0.025]],
      [0.02, [-0.008, 0.106], [0.233, 0.025]],
      [0.06, [0.008, 0.107], [0.207, 0.027]],
      [0.09, [0.003, 0.106], [0.174, 0.028]],
      [0.121, [-0.014, 0.103], [0.136, 0.032]],
      [0.16, [-0.025, 0.1], [0.11, 0.035]],
    ],
    0,
  );
  riverAlongAxis(
    floor,
    water,
    along,
    [
      [0.16, 0.01, 0.135],
      [0.22, -0.012, 0.138],
      [0.3, -0.037, 0.147],
      [0.38, -0.026, 0.149],
      [0.45, -0.008, 0.147],
      [0.5, 0, RIVER_PORT_HALF_WIDTH],
    ],
    headwaterRise,
  );
}

/** The widest bends sit inside the hex. Both banks straighten as they meet
 * neighboring tiles, so variation never changes a shared crossing. */
function throughRiver(
  floor: GroundBuilder,
  water: MeshBuilder,
  axis: number,
  variant: number,
) {
  const [bend, skew, spread] = [
    [-0.18, 0.11, 0.043],
    [0.135, 0.12, 0.016],
    [0.19, -0.1, 0.035],
    [-0.11, -0.13, 0.024],
  ][variant];
  const profile = Array.from({ length: 9 }, (_, step): ChannelProfile => {
    const x = step / 8 - 0.5;
    const envelope = (1 - 4 * x * x) * (1 - 4 * x * x);
    return [
      x,
      envelope * (bend + skew * 3 * x),
      RIVER_PORT_HALF_WIDTH + envelope * spread,
    ];
  });
  riverAlongAxis(floor, water, riverAxis(axis), profile);
}

function edgeFraction(p: GroundPoint, a: GroundPoint, b: GroundPoint) {
  const x = b[0] - a[0];
  const z = b[1] - a[1];
  return ((p[0] - a[0]) * x + (p[1] - a[1]) * z) / (x * x + z * z);
}

const isHeadwater = (ports: number) =>
  ports !== 0 && (ports & (ports - 1)) === 0;

function river(
  floor: GroundBuilder,
  water: MeshBuilder,
  ports: number,
  variant: number,
) {
  const axis = OPPOSITE_RIVER_PORTS.indexOf(ports);
  if (axis !== -1) {
    throughRiver(floor, water, axis, variant);
    return;
  }

  if (isHeadwater(ports)) {
    headwaters(floor, water, Math.log2(ports), variant);
    return;
  }
  if (ports) {
    curvedRiver(floor, water, ports, variant);
    return;
  }
  riverBasin(
    floor,
    water,
    0,
    HEX.map((corner) => scaled(corner, 0.2)),
    [0, 0],
  );
}

const turn = (a: GroundPoint, b: GroundPoint, c: GroundPoint) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** A shoreline and its piece of dry land can both be concave. Cut off convex
 * triangles whose diagonals lie inside the outline. */
function shorelineSurface(
  builder: MeshBuilder,
  outline: readonly GroundPoint[],
  color: RGB | ((p: GroundPoint) => RGB),
) {
  const shade = typeof color === "function" ? color : () => color;
  const add = (a: GroundPoint, b: GroundPoint, c: GroundPoint) =>
    builder.triangle(
      point(a),
      point(c),
      point(b),
      shade(a),
      shade(c),
      shade(b),
    );
  const corners = [...outline];
  const tolerance = 1e-12;
  while (corners.length > 3) {
    const ear = corners.findIndex((b, i) => {
      const a = corners.at(i - 1)!;
      const c = corners[(i + 1) % corners.length];
      return (
        turn(a, b, c) > tolerance &&
        corners.every(
          (p) =>
            p === a ||
            p === b ||
            p === c ||
            turn(a, b, p) < -tolerance ||
            turn(b, c, p) < -tolerance ||
            turn(c, a, p) < -tolerance,
        )
      );
    });
    if (ear < 0) throw new Error("Shoreline must form a simple polygon");
    const [a, b, c] = [
      corners.at(ear - 1)!,
      corners[ear],
      corners[(ear + 1) % corners.length],
    ];
    add(a, b, c);
    corners.splice(ear, 1);
  }
  if (
    corners.length === 3 &&
    turn(corners[0], corners[1], corners[2]) > tolerance
  )
    add(corners[0], corners[1], corners[2]);
}

const BANK_REACH = [0, 0.14, 0.27, 0.4, 0.52, 0.64] as const;
const BANK_SKEW = [-0.06, 0.1, -0.14, 0.18] as const;

/** Both bank tangents meet the tile edge at right angles to preserve the
 * same water and submerged shelf cross-sections on every neighboring tile. */
function curvedBank(first: number, last: number, skew: number) {
  const a = HEX[first];
  const b = HEX[(first + 1) % 6];
  const c = HEX[last];
  const d = HEX[(last + 1) % 6];
  const [start, end] = [riverPort(a, b)[1], riverPort(c, d)[0]];
  const span = BANK_REACH[(last + 6 - first) % 6];
  const reach = (
    port: GroundPoint,
    v: GroundPoint,
    w: GroundPoint,
    depth: number,
  ): GroundPoint => [
    port[0] - (v[0] + w[0]) * depth,
    port[1] - (v[1] + w[1]) * depth,
  ];
  const from = reach(start, a, b, span * (1 + skew));
  const to = reach(end, c, d, span * (1 - skew));
  const inset = 2 * RIVER_PORT_HALF_WIDTH * RIVER_BANK_INSET;
  return Array.from({ length: 13 }, (_, step) => {
    const t = step / 12;
    const middle = lerp(from, to, t);
    const left = lerp(lerp(start, from, t), middle, t);
    const right = lerp(middle, lerp(to, end, t), t);
    const rim = lerp(left, right, t);
    const dx = right[0] - left[0];
    const dz = right[1] - left[1];
    const depth = inset / Math.hypot(dx, dz);
    const bed: GroundPoint = [rim[0] - dz * depth, rim[1] + dx * depth];
    return { rim, bed };
  });
}

function curvedRiver(
  floor: GroundBuilder,
  water: MeshBuilder,
  ports: number,
  variant: number,
) {
  const edges = HEX.flatMap((_, edge) => (ports & (1 << edge) ? [edge] : []));
  const outline: GroundPoint[] = [];
  for (const [index, first] of edges.entries()) {
    const last = edges[(index + 1) % edges.length];
    const bank = curvedBank(first, last, BANK_SKEW[variant]);
    const shore = bank.map(({ rim }) => rim);
    outline.push(...shore);

    // Each dry patch follows the hex's edge around the outside and the bank
    // curve back around the water. Adjacent patches meet only at river mouths.
    const land = [shore[0]];
    for (let edge = (first + 1) % 6; ; edge = (edge + 1) % 6) {
      land.push(HEX[edge]);
      if (edge === last) break;
    }
    land.push(...shore.slice(1).reverse());
    shorelineSurface(floor, land, floor.turf);

    for (let i = 1; i < bank.length; i++) {
      const a = bank[i - 1];
      const b = bank[i];
      riverShelf(floor, a.rim, b.rim, a.bed, b.bed);
    }
  }
  shorelineSurface(water, outline, PALETTE.riverWater);
}

const mixColor = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

const LAKE_WATER = mixColor(PALETTE.deepWater, PALETTE.riverWater, 0.26);
const LAKE_SHALLOWS = mixColor(PALETTE.oceanShallow, PALETTE.riverShelf, 0.42);
const distance = (a: GroundPoint, b: GroundPoint) =>
  Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Sample a bank from mouth to mouth. Perpendicular tangents keep the shore
 * smooth across tile seams. The intervening dry sides guide the headlands. */
function lakeBank(
  first: number,
  last: number,
  lakeEdges: number,
  variant: number,
  turf: RGB,
) {
  const [firstLeft, start] = waterMouth(first, lakeEdges);
  const [end, lastRight] = waterMouth(last, lakeEdges);
  if (start === end) return [];
  const sides = (last + 6 - first) % 6 || 6;
  const guides = [start];
  for (let step = 1; step < sides; step++) {
    const side = (first + step) % 6;
    const mid = lerp(HEX[side], HEX[(side + 1) % 6], 0.5);
    guides.push(scaled(mid, LAKE_CORNERS[variant][side] + 0.04));
  }
  guides.push(end);
  const directions = guides.map((_, i): GroundPoint => {
    if (i === 0) {
      const a = HEX[first],
        b = HEX[(first + 1) % 6];
      return [a[1] - b[1], b[0] - a[0]];
    }
    if (i === guides.length - 1) {
      const a = HEX[last],
        b = HEX[(last + 1) % 6];
      return [b[1] - a[1], a[0] - b[0]];
    }
    const a = guides[i - 1],
      b = guides[i + 1];
    return [b[0] - a[0], b[1] - a[1]];
  });
  const control = (i: number, sign: number): GroundPoint => {
    const p = guides[i];
    const [dx, dz] = directions[i];
    const spacing = Math.min(
      distance(p, guides[i - 1] ?? guides[i + 1]),
      distance(p, guides[i + 1] ?? guides[i - 1]),
    );
    const reach = (sign * spacing * 0.44) / Math.hypot(dx, dz);
    return [p[0] + dx * reach, p[1] + dz * reach];
  };
  const bedStart = riverBed(firstLeft, start)[1];
  const bedEnd = riverBed(end, lastRight)[0];
  const startsAtRiver = !(lakeEdges & (1 << first));
  const endsAtRiver = !(lakeEdges & (1 << last));
  const samples = [];
  const steps = 6;
  for (let i = 1; i < guides.length; i++) {
    const a = guides[i - 1],
      b = control(i - 1, 1);
    const c = control(i, -1),
      d = guides[i];
    for (let step = i === 1 ? 0 : 1; step <= steps; step++) {
      const t = step / steps;
      const left = lerp(lerp(a, b, t), lerp(b, c, t), t);
      const right = lerp(lerp(b, c, t), lerp(c, d, t), t);
      const rim = t === 0 ? a : t === 1 ? d : lerp(left, right, t);
      const dx = right[0] - left[0],
        dz = right[1] - left[1];
      const fromStart = i - 1 + t;
      const fromEnd = guides.length - i - t;
      const atStart = fromStart === 0,
        atEnd = fromEnd === 0;
      const river = Math.max(
        0,
        startsAtRiver ? 1 - fromStart : 0,
        endsAtRiver ? 1 - fromEnd : 0,
      );
      const widths = LAKE_BULGES[variant];
      const currentWidth = widths[(first + i - 1) % 6];
      const nextWidth = widths[(first + i) % 6];
      const swell = (currentWidth + (nextWidth - currentWidth) * t) / 0.055;
      const width = 0.068 + 0.065 * swell;
      const offset = (width * (1 - 0.65 * river)) / Math.hypot(dx, dz);
      const bed: GroundPoint = atStart
        ? bedStart
        : atEnd
          ? bedEnd
          : [rim[0] - dz * offset, rim[1] + dx * offset];
      const shallow =
        (atStart && startsAtRiver) || (atEnd && endsAtRiver) ? rim : bed;
      const sand = Math.min(1, Math.min(fromStart, fromEnd) * 2);
      const beach = 0.4 + 0.55 * (1 - swell);
      samples.push({
        rim,
        bed,
        shallow,
        land: mixColor(turf, PALETTE.lakeShore, sand * beach),
        wet: mixColor(
          mixColor(
            PALETTE.riverShelf,
            PALETTE.lakeShore,
            0.2 + sand * beach * 0.65,
          ),
          PALETTE.riverShelf,
          river,
        ),
        water: mixColor(LAKE_SHALLOWS, PALETTE.riverWater, river),
        deep: mixColor(LAKE_WATER, PALETTE.riverWater, river),
      });
    }
  }
  return samples;
}

function connectedLake(
  floor: GroundBuilder,
  water: MeshBuilder,
  ports: number,
  lakeEdges: number,
  variant: number,
) {
  const edges = HEX.flatMap((_, edge) => (ports & (1 << edge) ? [edge] : []));
  const basin: GroundPoint[] = [];
  const colors = new Map<GroundPoint, RGB>();
  for (const [index, first] of edges.entries()) {
    const last = edges[(index + 1) % edges.length];
    const bank = lakeBank(first, last, lakeEdges, variant, floor.turf);
    if (!bank.length) {
      // Three lake tiles share this submerged corner. There is no bank here.
      basin.push(HEX[(first + 1) % 6]);
      continue;
    }
    const land = new Map(bank.map(({ rim, land }) => [rim, land]));
    const patch: GroundPoint[] = [bank[0].rim];
    for (let edge = (first + 1) % 6; ; edge = (edge + 1) % 6) {
      patch.push(HEX[edge]);
      if (edge === last) break;
    }
    patch.push(
      ...bank
        .slice(1)
        .reverse()
        .map(({ rim }) => rim),
    );
    shorelineSurface(floor, patch, (p) => land.get(p) ?? floor.turf);

    for (const [i, a] of bank.entries()) {
      const b = bank[i + 1];
      basin.push(a.shallow);
      colors.set(a.shallow, a.deep);
      if (!b) continue;
      const [rimA, shelfA, bedA] = riverShelfProfile(a.rim, a.bed);
      const [rimB, shelfB, bedB] = riverShelfProfile(b.rim, b.bed);
      const beachColors = [a.land, b.land, b.wet, a.wet];
      const underwaterColors = [
        a.wet,
        b.wet,
        PALETTE.riverShallows,
        PALETTE.riverShallows,
      ];
      surface(floor, [rimA, rimB, shelfB, shelfA], (i) => beachColors[i]);
      surface(floor, [shelfA, shelfB, bedB, bedA], (i) => underwaterColors[i]);
      const waterColors = [a.water, b.water, b.deep, a.deep];
      surface(
        water,
        [a.rim, b.rim, b.shallow, a.shallow].map((p) => point(p)),
        (i) => waterColors[i],
      );
    }
  }
  shorelineSurface(water, basin, (p) => colors.get(p) ?? LAKE_WATER);
}

function riverBasin(
  floor: GroundBuilder,
  water: MeshBuilder,
  ports: number,
  inner: readonly GroundPoint[],
  center: GroundPoint,
  lakeEdges = 0,
  damShore = false,
) {
  const bed = (p: GroundPoint) => lerp(center, p, 0.8);
  const basin = damShore ? clipGroundZ(inner, false) : inner;
  surface(
    water,
    basin.map((p) => point(p)),
    PALETTE.riverWater,
  );
  if (damShore) {
    const cap = clipGroundZ(inner, true);
    if (cap.length >= 3)
      surface(
        floor,
        cap.map((p) => point(p)),
        floor.turf,
      );
    // The cut is a bank, so a low reservoir shows shore instead of a gap.
    for (let i = 0; i < basin.length; i++) {
      const a = basin[i];
      const b = basin[(i + 1) % basin.length];
      if (
        Math.abs(a[1] - DAM_SHORE_Z) > 1e-4 ||
        Math.abs(b[1] - DAM_SHORE_Z) > 1e-4
      )
        continue;
      riverShelf(floor, a, b, bed(a), bed(b));
    }
  }
  for (let i = 0; i < 6; i++) {
    const a = HEX[i],
      b = HEX[(i + 1) % 6],
      ia = inner[i],
      ib = inner[(i + 1) % 6];
    // A mouth whose whole outer edge is in front of the dam is dry shore.
    const frontMouth = damShore && a[1] > DAM_SHORE_Z && b[1] > DAM_SHORE_Z;
    if (ports & (1 << i) && !frontMouth) {
      const [wa, wb] = waterMouth(i, lakeEdges);
      const hold = (p: GroundPoint): GroundPoint =>
        !damShore || p[1] <= DAM_SHORE_Z
          ? p
          : [p[0] * (DAM_SHORE_Z / p[1]), DAM_SHORE_Z];
      const shoreA = hold(ia);
      const shoreB = hold(ib);
      const iwa = wa === a ? shoreA : hold(lerp(ia, ib, 0.06));
      const iwb = wb === b ? shoreB : hold(lerp(ia, ib, 0.94));
      // Ease the arm into the bend while keeping the same approach at the seam.
      let previous: RiverSection = [a, wa, wb, b];
      for (const [distance, taper] of [
        [0.32, 0.13],
        [0.67, 0.53],
      ]) {
        const landA = hold(lerp(a, ia, distance));
        const landB = hold(lerp(b, ib, distance));
        const midWa = hold(lerp(wa, iwa, taper));
        const midWb = hold(lerp(wb, iwb, taper));
        const section: RiverSection = [
          landA,
          wa === a
            ? landA
            : lerp(landA, landB, edgeFraction(midWa, landA, landB)),
          wb === b
            ? landB
            : lerp(landA, landB, edgeFraction(midWb, landA, landB)),
          landB,
        ];
        riverStrip(floor, water, previous, section);
        previous = section;
      }
      riverStrip(floor, water, previous, [shoreA, iwa, iwb, shoreB]);
      const [iwaBed, iwbBed] = riverBed(iwa, iwb);
      riverShelf(floor, shoreA, iwa, bed(shoreA), bed(iwa));
      riverShelf(floor, iwb, shoreB, bed(iwb), bed(shoreB));
      riverShelf(floor, iwa, iwa, bed(iwa), iwaBed);
      riverShelf(floor, iwb, iwb, bed(iwb), iwbBed);
    } else {
      surface(floor, [point(ia), point(a), point(b), point(ib)], floor.turf);
      riverShelf(floor, ia, ib, bed(ia), bed(ib));
    }
  }
}

function lake(
  floor: GroundBuilder,
  relief: GroundBuilder,
  water: MeshBuilder,
  clear: number,
  ports: number,
  variant: number,
  lakeEdges: number,
  damShore = false,
) {
  const shore = HEX.map((p, index) =>
    scaled(p, LAKE_CORNERS[variant & 3][index]),
  );
  if (ports) {
    if (damShore)
      riverBasin(floor, water, ports, shore, [0, 0], lakeEdges, true);
    else connectedLake(floor, water, ports, lakeEdges, variant);
    return;
  }
  // Bow each side outward between pinned corners, so a closed lake reads as a
  // natural basin rather than a hexagonal reservoir. The bulges keep it convex.
  const bulges = LAKE_BULGES[variant & 3];
  const curved: GroundPoint[] = [];
  const rim: GroundPoint[] = [];
  const berm: GroundPoint[] = [];
  for (let side = 0; side < 6; side++) {
    const a = shore[side],
      b = shore[(side + 1) % 6];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const normal: GroundPoint = [
      (b[1] - a[1]) / length,
      -(b[0] - a[0]) / length,
    ];
    const outwardSign = normal[0] * a[0] + normal[1] * a[1] > 0 ? 1 : -1;
    for (let step = 0; step < LAKE_SIDE_STEPS; step++) {
      const t = step / LAKE_SIDE_STEPS;
      const bow = bulges[side] * 4 * t * (1 - t) * outwardSign;
      const p = lerp(a, b, t);
      curved.push([p[0] + normal[0] * bow, p[1] + normal[1] * bow]);
      rim.push(lerp(HEX[side], HEX[(side + 1) % 6], t));
      // The berm widens and narrows around the shore.
      const width = 0.009 * (0.5 + ((side * 7 + step * 3 + variant) % 5) / 4);
      const radius = Math.hypot(...curved[curved.length - 1]);
      berm.push(scaled(curved[curved.length - 1], width / radius));
    }
  }
  // A dam holds the lake only on its far side. The near side stays dry shore.
  const basin = damShore ? clipGroundZ(curved, false) : curved;
  surface(
    water,
    basin.map((p) => point(p)),
    PALETTE.water,
  );
  if (damShore) {
    const cap = clipGroundZ(curved, true);
    if (cap.length >= 3)
      surface(
        floor,
        cap.map((p) => point(p)),
        floor.turf,
      );
  }
  for (let i = 0; i < curved.length; i++) {
    const next = (i + 1) % curved.length;
    const a = curved[i],
      b = curved[next];
    surface(
      floor,
      [point(a), point(rim[i]), point(rim[next]), point(b)],
      floor.turf,
    );
    waterBank(floor, a, b, scaled(a, 0.76), scaled(b, 0.76));
    bank(relief, a, b, berm[i], berm[next], clear);
  }
}

function build(
  climate: RegionalGroundClimate,
  cache: TerrainCache,
  terrain: Exclude<TerrainType, "forest">,
  bucket: number,
  mask: number,
  variant = 0,
  lakeEdges = 0,
  damShore = false,
  foothillEdges = 0,
  hillSite?: HillSite,
): MapModel {
  const clear =
    ((terrain === "plains" ? FARM_CLEAR_WIDTHS : CLEAR_WIDTHS)[bucket] ?? 0) /
    2;
  const { turf } = GROUND_PALETTES[climate];
  const floor = new GroundBuilder(turf);
  const relief = new GroundBuilder(turf);
  const water = new MeshBuilder();
  let supportY: number | undefined;
  let slopeNormal: ((x: number, z: number) => Vec3) | undefined;
  const sharedFloor =
    terrain === "mountain" || terrain === "hills"
      ? cache.reliefFloor
      : undefined;
  if (!sharedFloor)
    substrate(
      floor,
      terrain === "ocean",
      terrain === "river" || terrain === "lake" ? mask : 0,
      lakeEdges,
    );
  switch (terrain) {
    case "river":
      river(floor, water, mask, variant);
      break;
    case "lake":
      lake(floor, relief, water, clear, mask, variant, lakeEdges, damShore);
      break;
    case "ocean":
      // The ocean shader derives depth, texture and foam from nearby land.
      ground(water, PALETTE.oceanDeep);
      break;
    case "mountain": {
      if (!sharedFloor) ground(floor, PALETTE.grass);
      const mountain = buildMountainRelief(
        relief,
        bucket,
        mask,
        variant,
        foothillEdges,
      );
      supportY = mountain.supportY;
      slopeNormal = mountain.normal;
      break;
    }
    case "hills": {
      if (!sharedFloor) ground(floor, turf);
      supportY = 0;
      // The wider square cut intersects diagonal edges. A hexagonal pad
      // clears the structure radius and retains the neighboring slope.
      const joined =
        hillSite &&
        HEX_NEIGHBORS.some(([dq, dr]) => {
          const neighbor = hillSite.terrainAt.get(
            `${hillSite.q + dq},${hillSite.r + dr}`,
          );
          return neighbor === "hills" || neighbor === "mountain";
        });
      const hexPad = clear > 0.325 && joined ? Math.min(clear, 0.49) : 0;
      const normal = buildHillRelief(
        (face) => hillFace(relief, face, hexPad ? 0 : clear),
        hillSite,
        variant,
        hexPad,
        hexPad ? 0 : clear,
      );
      if (!hexPad) slopeNormal = normal;
      break;
    }
    case "plains":
      if (climate === "arid") desertGround(floor, variant);
      else {
        ground(floor, turf);
        buildFarms(floor, relief, variant, clear);
      }
      break;
  }
  const raised = relief.build();
  if (slopeNormal) {
    const normals = new Map<string, Vec3>();
    for (let i = 0; i < raised.positions.length; i += 3) {
      const x = raised.positions[i];
      const z = raised.positions[i + 2];
      const key = `${x},${z}`;
      let normal = normals.get(key);
      if (!normal) {
        normal = slopeNormal(x, z);
        normals.set(key, normal);
      }
      raised.normals.set(normal, i);
    }
  }
  const surfaceWater = water.build();
  const waterPart: ModelPart = {
    mesh: surfaceWater,
    material:
      terrain === "ocean"
        ? "ocean-water"
        : terrain === "river" || (terrain === "lake" && mask !== 0)
          ? "river-water"
          : "watershed-water",
    castsShadow: false,
    receivesShadow: true,
  };
  let height = 0;
  for (let i = 1; i < raised.positions.length; i += 3)
    height = Math.max(height, raised.positions[i]);
  const floorMesh = sharedFloor ?? floor.build();
  if (terrain === "mountain" || terrain === "hills")
    cache.reliefFloor = floorMesh;
  const groundKey = climate === "temperate" ? "" : `:${climate}`;
  return {
    key: `terrain:${terrain}:${bucket}:${mask}${hillSite ? `:${hillSite.q},${hillSite.r}` : ""}${variant ? `:${variant}` : ""}${lakeEdges ? `:lake:${lakeEdges}` : ""}${damShore ? ":dam-shore" : ""}${foothillEdges ? `:foothills:${foothillEdges}` : ""}${groundKey}`,
    parts: [
      { mesh: floorMesh, castsShadow: false, receivesShadow: true },
      ...(raised.positions.length
        ? [
            {
              mesh: raised,
              // Raised plains geometry is farm props drawn above map borders.
              ...(terrain !== "plains" && { terrainRelief: true as const }),
              ...(terrain === "mountain"
                ? { material: "mountain" as const }
                : terrain === "hills"
                  ? { material: "hill" as const }
                  : {}),
              // Dropping a shallow slope onto the flat receiver gives the
              // hillside a dark outline along the same edge it grades into.
              castsShadow: terrain !== "hills",
              receivesShadow: false,
            },
          ]
        : []),
      ...(surfaceWater.positions.length ? [waterPart] : []),
    ],
    terminals: [],
    footprint: 1,
    height,
    ...(supportY !== undefined && { supportY }),
  };
}

const scarredModels = new WeakMap<MapModel, MapModel>();

function scorchedRelief(model: MapModel): MapModel {
  const cached = scarredModels.get(model);
  if (cached) return cached;
  const scarred = {
    ...model,
    key: `${model.key}:scorched`,
    parts: model.parts.map((part) => ({
      ...part,
      mesh: scorchTerrainMesh(part.mesh),
    })),
  };
  scarredModels.set(model, scarred);
  return scarred;
}

/** Discrete clearing profiles and six edge bits bound the number of shared meshes. */
export function getTerrainModel(
  terrain: TerrainType,
  options?: TerrainModelOptions,
): MapModel {
  const climate =
    terrain === "mountain" || terrain === "ocean"
      ? "temperate"
      : (options?.groundClimate ?? "temperate");
  const cache = terrainCache(climate);
  if (terrain === "forest") {
    if (!cache.forestFloor) {
      const floor = new MeshBuilder();
      substrate(floor, false, 0);
      ground(floor, GROUND_PALETTES[climate].forestFloor);
      cache.forestFloor = floor.build();
    }
    return getForestModel(options, cache.forestFloor);
  }
  const requested = options?.footprint ?? 0;
  const scorched = options?.weather === "scorched";
  const variant = (options?.variant ?? 0) & 3;
  const bucket =
    requested > 0.8 ? 3 : requested > 0.65 ? 2 : requested > 0.55 ? 1 : 0;
  if (terrain === "hills") {
    const profile = requested > 0 ? bucket : -1;
    const site = options?.hillSite;
    let model: MapModel;
    if (site) {
      let models = hillModels.get(site.terrainAt);
      if (!models) {
        models = new Map();
        hillModels.set(site.terrainAt, models);
      }
      const key = `${site.q},${site.r}:${profile}:${climate}`;
      model =
        models.get(key) ??
        build(climate, cache, "hills", profile, 0, 0, 0, false, 0, site);
      models.set(key, model);
    } else {
      model = cache.models.hills[variant * 5 + profile + 1] ??= build(
        climate,
        cache,
        "hills",
        profile,
        0,
        variant,
      );
    }
    return scorched ? scorchedRelief(model) : model;
  }
  if (terrain === "mountain") {
    const edges = (options?.adjacentEdges ?? 0) & 63;
    const foothills = (options?.foothillEdges ?? 0) & 63 & ~edges;
    const profile = mountainProfile(requested);
    const art = profile ? 0 : variant;
    const index = ((art * 4 + profile) * 64 + foothills) * 64 + edges;
    const model = (cache.models.mountain[index] ??= build(
      climate,
      cache,
      terrain,
      profile,
      edges,
      art,
      0,
      false,
      foothills,
    ));
    return scorched ? scorchedRelief(model) : model;
  }
  if (terrain === "plains") {
    const match = FARM_CLEAR_WIDTHS.findIndex((width) => requested <= width);
    const clearing =
      climate === "arid" ? 0 : match < 0 ? FARM_CLEAR_WIDTHS.length - 1 : match;
    return (cache.models.plains[clearing * 4 + variant] ??= build(
      climate,
      cache,
      terrain,
      clearing,
      0,
      variant,
    ));
  }
  let ports = terrain === "river" && options?.ports === undefined ? 9 : 0;
  if ((terrain === "river" || terrain === "lake") && options?.ports)
    for (const port of options.ports)
      if (Number.isInteger(port) && port >= 0 && port < 6) ports |= 1 << port;
  const lakeEdges = terrain === "lake" ? (options?.adjacentEdges ?? 0) & 63 : 0;
  ports |= lakeEdges;
  const modelVariant =
    terrain === "river" && ports
      ? isHeadwater(ports)
        ? variant & 1
        : variant
      : terrain === "lake" && (!options?.damShore || ports === 0)
        ? variant
        : 0;
  const shape = lakeEdges * 4 + modelVariant;
  const index = (shape * CLEAR_WIDTHS.length + bucket) * 64 + ports;
  if (terrain === "lake" && options?.damShore)
    return (cache.damShoreLakes[index] ??= build(
      climate,
      cache,
      terrain,
      bucket,
      ports,
      modelVariant,
      lakeEdges,
      true,
    ));
  return (cache.models[terrain][index] ??= build(
    climate,
    cache,
    terrain,
    bucket,
    ports,
    modelVariant,
    lakeEdges,
  ));
}
