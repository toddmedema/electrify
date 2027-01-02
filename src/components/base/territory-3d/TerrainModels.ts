import { scorchTerrainMesh } from "./TerrainWeatherMaterials";
import type { RegionalGroundClimate } from "../../../data/RegionalGeography";
import type { TerrainType } from "../../../Types";
import { contactShadowPart } from "./ContactShadows";
import { buildFarms } from "./FarmModels";
import { getForestModel } from "./ForestModels";
import { buildHillRelief, HILL_GRID_PAD_WIDTH } from "./HillModels";
import { MeshBuilder } from "./MeshBuilder";
import { buildMountainRelief, mountainProfile } from "./MountainModels";
import { GROUND_PALETTES, PALETTE, rgb } from "./Palette";
import { GROUND_HEX_CORNERS as HEX, GROUND_RADIUS } from "./Projection";
import { RIVER_BENDS } from "./RiverCurrent";
import type {
  HillSite,
  MapMesh,
  MapModel,
  ModelPart,
  RGB,
  TerrainModelOptions,
  Vec3,
} from "./Types";
import {
  RIVER_PORT_HALF_WIDTH,
  portHalfWidth,
  RESERVOIR_DAM_CUT,
  RESERVOIR_FULL_HEIGHT,
  waterEdgeBlend,
  WATERSHED_BANK_DEPTH,
} from "./WaterSurface";

type GroundPoint = readonly [number, number];

const CLEAR_WIDTHS = [0.55, 0.65, 0.8, 1.2] as const;
const HILL_CLEAR_WIDTHS = [0.2, 0.4, HILL_GRID_PAD_WIDTH, ...CLEAR_WIDTHS];
const FARM_CLEAR_WIDTHS = [0, 0.26, ...CLEAR_WIDTHS];
const DEPTH = 0.055;
const RIVER_BANK_INSET = 0.21;
const OPPOSITE_RIVER_PORTS = [0b001001, 0b010010, 0b100100];
interface TerrainCache {
  models: Record<Exclude<TerrainType, "forest">, (MapModel | undefined)[]>;
  landFloor?: MapMesh;
}
const terrainCaches = new Map<RegionalGroundClimate, TerrainCache>();

function terrainCache(climate: RegionalGroundClimate): TerrainCache {
  const cached = terrainCaches.get(climate);
  if (cached) return cached;
  const cache: TerrainCache = {
    models: {
      plains: [],
      city: [],
      hills: [],
      mountain: [],
      river: [],
      lake: [],
      ocean: [],
    },
  };
  terrainCaches.set(climate, cache);
  return cache;
}

class GroundBuilder extends MeshBuilder {
  constructor(
    readonly turf: RGB,
    boxes: "closed" | "open-bottom" = "closed",
    readonly impounded = false,
  ) {
    super(boxes);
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
const LAKE_SIDE_STEPS = 6;
/** Where a lake city's shore may lie, deepest first, as a share of the way to
 * each landward side. A tight pond can't take the deeper ones. */
const WATERFRONT_SHORES = [0.15, 0.3, 0.44] as const;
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
  bottom = -DEPTH,
  widths = 0,
) {
  const side = water ? PALETTE.oceanFloor : PALETTE.earthShade;
  for (let i = 0; i < 6; i++) {
    const a = HEX[i],
      b = HEX[(i + 1) % 6];
    const edge: Vec3[] = [];
    if (ports & (1 << i)) {
      const [left, right] = waterMouth(i, lakeEdges, widths);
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
        [end[0], bottom, end[2]],
        [start[0], bottom, start[2]],
        side,
      );
    }
    builder.triangle([0, bottom, 0], point(a, bottom), point(b, bottom), side);
  }
}

function ground(builder: MeshBuilder, color: RGB) {
  // Anchor each sector at the tile's own fog level. A perimeter fan
  // would interpolate only between the neighbors' shared corner samples.
  for (const [i, corner] of HEX.entries())
    builder.triangle(
      [0, 0, 0],
      point(HEX[(i + 1) % HEX.length]),
      point(corner),
      color,
    );
}

function landFloor(cache: TerrainCache, turf: RGB): MapMesh {
  if (!cache.landFloor) {
    const floor = new GroundBuilder(turf);
    substrate(floor, false, 0);
    ground(floor, turf);
    cache.landFloor = floor.build();
  }
  return cache.landFloor;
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

/** Clip a convex face at one edge of the building pad. */
function clip(
  polygon: readonly Vec3[],
  axis: 0 | 2,
  boundary: number,
  sign: number,
  keepOutside: boolean,
): Vec3[] {
  const output: Vec3[] = [];
  const distance = (p: Vec3) => (p[axis] - boundary) * sign;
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
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
      ]);
    }
  }
  return output;
}

/** Grade only the square itself. Keep the original heights on the extensions
 * of its cut lines so they don't cut four visible gullies through the slopes. */
function hillFace(
  builder: GroundBuilder,
  face: readonly Vec3[],
  clear: number,
  supportY: number,
) {
  if (!face.some((point) => point[1] > 1e-9)) return;
  if (!clear) {
    surface(builder, face, builder.turf);
    return;
  }
  const strips = (poly: readonly Vec3[], axis: 0 | 2) => [
    clip(poly, axis, -clear, -1, true),
    clip(clip(poly, axis, -clear, -1, false), axis, clear, 1, false),
    clip(poly, axis, clear, 1, true),
  ];
  strips(face, 0).forEach((column) => {
    if (column.length < 3) return;
    strips(column, 2).forEach((strip) => {
      const graded = strip.map(([px, y, pz]): Vec3 => [
        px,
        Math.max(Math.abs(px), Math.abs(pz)) <= clear + 1e-9 ? supportY : y,
        pz,
      ]);
      if (graded.some((p) => p[1] > 0)) surface(builder, graded, builder.turf);
    });
  });
}

/** A shallow submerged shelf exposes shoreline as the surface drops. */
function riverShelfProfile(rim: GroundPoint, bed: GroundPoint) {
  return [
    point(rim),
    point(lerp(rim, bed, 0.55), -0.024),
    point(bed, WATERSHED_BANK_DEPTH),
  ] as const;
}

function riverShelf(
  floor: GroundBuilder,
  a: GroundPoint,
  b: GroundPoint,
  lowA: GroundPoint,
  lowB: GroundPoint,
) {
  if (floor.impounded) {
    const colors = lakeBankColors(floor.turf, 0, 1);
    lakeShelf(
      floor,
      { rim: a, bed: lowA, ...colors },
      { rim: b, bed: lowB, ...colors },
    );
    return;
  }
  const [rimA, shallowA, bedA] = riverShelfProfile(a, lowA);
  const [rimB, shallowB, bedB] = riverShelfProfile(b, lowB);
  const silt = mixColor(PALETTE.riverShelf, PALETTE.riverShallows, 0.38);
  surface(floor, [rimA, rimB, shallowB, shallowA], (i) =>
    i < 2 ? PALETTE.riverShelf : silt,
  );
  surface(floor, [shallowA, shallowB, bedB, bedA], (i) =>
    i < 2 ? silt : PALETTE.riverShallows,
  );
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
  width = RIVER_PORT_HALF_WIDTH,
): [GroundPoint, GroundPoint] {
  // A shared basin has only a narrow shore at the corners of its join.
  const half = sharedLake ? 0.425 : width / GROUND_RADIUS;
  return [lerp(a, b, 0.5 - half), lerp(a, b, 0.5 + half)];
}

/** Carry water all the way to corners enclosed by three lake tiles. Both tiles
 * sharing an edge see the same third lake at its end. */
function waterMouth(
  edge: number,
  lakeEdges: number,
  widths = 0,
): [GroundPoint, GroundPoint] {
  const a = HEX[edge];
  const b = HEX[(edge + 1) % HEX.length];
  const sharedLake = !!(lakeEdges & (1 << edge));
  const [left, right] = riverPort(
    a,
    b,
    sharedLake,
    portHalfWidth(widths, edge),
  );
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
  {
    toBed,
    fromBed,
    startColor = PALETTE.riverWater,
    endColor = PALETTE.riverWater,
  }: {
    toBed?: readonly [GroundPoint, GroundPoint];
    fromBed?: readonly [GroundPoint, GroundPoint];
    startColor?: RGB;
    endColor?: RGB;
  } = {},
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
    (i) => (i === 0 || i === 3 ? startColor : endColor),
  );
  if (a !== b || c !== d) {
    const [bedA, bedB] = fromBed ?? riverBed(a, b);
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
  dryWaterRiseAt: (x: number, halfWidth: number) => number,
  scale = 1,
) {
  let previous: RiverSection | undefined;
  for (const [x, center, halfWidth] of profile) {
    const land = GROUND_RADIUS * (1 - Math.abs(x));
    const section = channelSection(
      along,
      x,
      center * scale,
      halfWidth * scale,
      -land,
      land,
      dryWaterRiseAt(x, halfWidth),
    );
    if (previous) riverStrip(floor, water, previous, section);
    previous = section;
  }
}

type FeederProfile = readonly [
  distance: number,
  ...channels: (readonly [center: number, halfWidth: number])[],
];

// At low water the near bank hides roughly 0.10 tile of horizontal channel.
// Raise narrower reaches as they taper. The shader fades this out at high water.
const streamRise = (halfWidth: number) => Math.max(0, 0.09 - halfWidth);

/** Narrow feeder water remains visible at low runoff and grades down before the tile edge. */
function headwaterRise(x: number, floor: GroundBuilder, scale: number) {
  const rise = streamRise(RIVER_PORT_HALF_WIDTH * scale);
  if (floor.impounded) return rise;
  const t = Math.min(1, Math.max(0, (x - 0.14) / 0.31));
  return Math.max(rise, 0.04 * (1 - t * t * (3 - 2 * t)));
}

function feederReach(
  floor: GroundBuilder,
  water: MeshBuilder,
  along: ReturnType<typeof riverAxis>,
  profile: readonly FeederProfile[],
  joiningBank: number,
  scale: number,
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
        center * scale,
        width * scale,
        left ? ((left[0] + left[1] + center - width) * scale) / 2 : -land,
        right ? ((right[0] - right[1] + center + width) * scale) / 2 : land,
        headwaterRise(x, floor, scale),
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
      riverStrip(floor, water, from, to, { toBed: bed });
    });
    previous = sections;
  }
}

function headwaters(
  floor: GroundBuilder,
  water: MeshBuilder,
  axis: number,
  variant: number,
  scale: number,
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
    scale,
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
    scale,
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
    (x) => headwaterRise(x, floor, scale),
    scale,
  );
}

/** The widest bends sit inside the hex. Both banks straighten as they meet
 * neighboring tiles, so variation never changes a shared crossing. */
function throughRiver(
  floor: GroundBuilder,
  water: MeshBuilder,
  axis: number,
  variant: number,
  widths: number,
) {
  const [bend, skew, spread] = RIVER_BENDS[variant];
  const profile = Array.from({ length: 9 }, (_, step): ChannelProfile => {
    const x = step / 8 - 0.5;
    const envelope = (1 - 4 * x * x) * (1 - 4 * x * x);
    const half =
      portHalfWidth(widths, axis) * (0.5 + x) +
      portHalfWidth(widths, axis + 3) * (0.5 - x);
    return [
      x,
      envelope * (bend + skew * 3 * x),
      half * (1 + (envelope * spread) / RIVER_PORT_HALF_WIDTH),
    ];
  });
  riverAlongAxis(floor, water, riverAxis(axis), profile, (_, half) =>
    streamRise(half),
  );
}

const isHeadwater = (ports: number) =>
  ports !== 0 && (ports & (ports - 1)) === 0;

// A reach can enter the same hex twice. Two arcs about different corners
// preserve those passes and leave a dry strip between them. Their maximum
// outer radius is 0.434, below half the separation of nonadjacent corners.
function separateBends(
  floor: GroundBuilder,
  water: MeshBuilder,
  bends: readonly number[],
  widths: number,
) {
  const land: GroundPoint[] = [];
  const rises = new Map<GroundPoint, number>();
  for (let e = 0; e < 6; e++) {
    if (!bends.includes((e + 5) % 6)) land.push(HEX[e]);
    if (!bends.includes(e)) continue;
    const next = (e + 1) % 6;
    const corner = HEX[next];
    const inner: GroundPoint[] = [],
      outer: GroundPoint[] = [];
    let lastBed: ReturnType<typeof riverBed> | undefined;
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const half =
        (1 - t) * portHalfWidth(widths, e) + t * portHalfWidth(widths, next);
      const angle = ((e - 2 * t) * Math.PI) / 3;
      const at = (radius: number): GroundPoint => [
        corner[0] - radius * Math.cos(angle + Math.PI / 6),
        corner[1] - radius * Math.sin(angle + Math.PI / 6),
      ];
      const a = at(GROUND_RADIUS / 2 + half),
        b = at(GROUND_RADIUS / 2 - half);
      const bed = riverBed(a, b);
      if (lastBed) {
        riverShelf(floor, outer[i - 1], a, lastBed[0], bed[0]);
        riverShelf(floor, b, inner[i - 1], bed[1], lastBed[1]);
      }
      rises.set(a, streamRise(half)).set(b, streamRise(half));
      outer.push(a);
      inner.push(b);
      lastBed = bed;
    }
    land.push(...outer);
    shorelineSurface(floor, [corner, ...inner.slice().reverse()], floor.turf);
    shorelineSurface(
      water,
      [...inner, ...outer.reverse()],
      PALETTE.riverWater,
      rises,
    );
  }
  shorelineSurface(floor, land, floor.turf);
}

function river(
  floor: GroundBuilder,
  water: MeshBuilder,
  ports: number,
  variant: number,
  widths: number,
) {
  const axis = OPPOSITE_RIVER_PORTS.indexOf(ports);
  if (axis !== -1) {
    throughRiver(floor, water, axis, variant, widths);
    return;
  }

  if (isHeadwater(ports)) {
    headwaters(
      floor,
      water,
      Math.log2(ports),
      variant,
      portHalfWidth(widths, Math.log2(ports)) / RIVER_PORT_HALF_WIDTH,
    );
    return;
  }
  if (ports) {
    curvedRiver(floor, water, ports, variant, widths);
    return;
  }
  const pool = HEX.map((corner) => scaled(corner, 0.2));
  surface(
    water,
    pool.map((p) => point(p)),
    PALETTE.riverWater,
  );
  for (let i = 0; i < HEX.length; i++) {
    const j = (i + 1) % HEX.length;
    const a = pool[i];
    const b = pool[j];
    surface(
      floor,
      [point(a), point(HEX[i]), point(HEX[j]), point(b)],
      floor.turf,
    );
    riverShelf(floor, a, b, scaled(a, 0.8), scaled(b, 0.8));
  }
}

const turn = (a: GroundPoint, b: GroundPoint, c: GroundPoint) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** A shoreline and its piece of dry land can both be concave. Cut off convex
 * triangles whose diagonals lie inside the outline. */
function shorelineSurface(
  builder: MeshBuilder,
  outline: readonly GroundPoint[],
  color: RGB | ((p: GroundPoint) => RGB),
  rises?: ReadonlyMap<GroundPoint, number>,
) {
  const shade = typeof color === "function" ? color : () => color;
  const add = (a: GroundPoint, b: GroundPoint, c: GroundPoint) =>
    builder.triangle(
      point(a, rises?.get(a)),
      point(c, rises?.get(c)),
      point(b, rises?.get(b)),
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
  widths: number,
) {
  const edges = HEX.flatMap((_, edge) => (ports & (1 << edge) ? [edge] : []));
  const outline: GroundPoint[] = [];
  const rises = new Map<GroundPoint, number>();
  for (const [index, first] of edges.entries()) {
    const last = edges[(index + 1) % edges.length];
    const bank = curvedBank(first, last, BANK_SKEW[variant]);
    if (widths) {
      // A bend has two opposite banks. Shrink each toward the same
      // centerline, preserving both the meander and the submerged shelf.
      const opposite =
        edges.length === 2
          ? curvedBank(last, first, BANK_SKEW[variant]).reverse()
          : undefined;
      const start = portHalfWidth(widths, first);
      const end = portHalfWidth(widths, last);
      bank.forEach((sample, i) => {
        const t = i / (bank.length - 1);
        const half = start * (1 - t) + end * t;
        const scale = half / RIVER_PORT_HALF_WIDTH;
        // At junctions each bank faces a different branch. Pull it toward
        // the two radial axes, rounding the turn near the center.
        const axis = (edge: number) =>
          lerp(HEX[edge], HEX[(edge + 1) % 6], 0.5);
        // Three adjacent mouths leave one long outside bank. Join its
        // radial segments with a tangent-matched quadratic at the turn.
        const u = 3 * t - 1;
        const center = opposite
          ? lerp(sample.rim, opposite[i].rim, 0.5)
          : edges.length === 3 && (last + 6 - first) % 6 === 4 && u > 0 && u < 1
            ? lerp(
                scaled(axis(first), (1 - u) / 3),
                scaled(axis(last), u / 3),
                u,
              )
            : t < 0.5
              ? scaled(axis(first), 1 - 2 * t)
              : scaled(axis(last), 2 * t - 1);
        sample.rim = lerp(center, sample.rim, scale);
        sample.bed = lerp(center, sample.bed, scale);
        rises.set(sample.rim, streamRise(half));
      });
    }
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
  shorelineSurface(water, outline, PALETTE.riverWater, rises);
}

const mixColor = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

const LAKE_WATER = mixColor(PALETTE.deepWater, PALETTE.riverWater, 0.26);
const LAKE_SHALLOWS = mixColor(LAKE_WATER, rgb("#82C6AE"), 0.82);

function lakeBankColors(turf: RGB, beach: number, river = 0) {
  return {
    shelf: mixColor(
      mixColor(turf, PALETTE.lakeSilt, 0.22 + beach * 0.39),
      PALETTE.riverShelf,
      river,
    ),
    sediment: mixColor(
      mixColor(PALETTE.lakeMud, turf, beach * 0.22),
      PALETTE.riverShallows,
      river,
    ),
    water: mixColor(LAKE_SHALLOWS, PALETTE.riverWater, river),
    deep: mixColor(LAKE_WATER, PALETTE.riverWater, river),
  };
}

/** The dry sides that reach into a lake city's tile, and how far. */
type Waterfront = { sides: ReadonlySet<number>; shore: number };

type LakeBankSample = ReturnType<typeof lakeBankColors> & {
  rim: GroundPoint;
  bed: GroundPoint;
  shallow: GroundPoint;
};

function lakeBankStrip(
  floor: GroundBuilder,
  water: MeshBuilder,
  a: LakeBankSample,
  b: LakeBankSample,
) {
  lakeShelf(floor, a, b);
  const shallows = [a.water, b.water, b.deep, a.deep];
  surface(
    water,
    [a.rim, b.rim, b.shallow, a.shallow].map((p) => point(p)),
    (i) => shallows[i],
  );
}
function lakeShelf(
  floor: GroundBuilder,
  a: Omit<LakeBankSample, "shallow">,
  b: Omit<LakeBankSample, "shallow">,
) {
  const [rimA, shelfA, bedA] = riverShelfProfile(a.rim, a.bed);
  const [rimB, shelfB, bedB] = riverShelfProfile(b.rim, b.bed);
  const beach = [floor.turf, floor.turf, b.shelf, a.shelf];
  const sediment = [a.shelf, b.shelf, b.sediment, a.sediment];
  surface(floor, [rimA, rimB, shelfB, shelfA], (i) => beach[i]);
  surface(floor, [shelfA, shelfB, bedB, bedA], (i) => sediment[i]);
}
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
  landward: Waterfront,
) {
  const [firstLeft, start] = waterMouth(first, lakeEdges);
  const [end, lastRight] = waterMouth(last, lakeEdges);
  if (start === end) return [];
  const sides = (last + 6 - first) % 6 || 6;
  const guides = [start];
  for (let step = 1; step < sides; step++) {
    const side = (first + step) % 6;
    const mid = lerp(HEX[side], HEX[(side + 1) % 6], 0.5);
    guides.push(
      scaled(
        mid,
        landward.sides.has(side)
          ? landward.shore
          : LAKE_CORNERS[variant][side] + 0.04,
      ),
    );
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
  const samples: LakeBankSample[] = [];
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
      const seamBlend = Math.min(1, Math.min(fromStart, fromEnd) * 2);
      const beach = seamBlend * (1 - 0.65 * swell);
      samples.push({
        rim,
        bed,
        shallow,
        ...lakeBankColors(turf, beach, river),
      });
    }
  }
  return samples;
}

/**
 * The dry sides of a lake city that reach into the tile. They are the ones turned
 * away from open water on a single bank, so a river still has room to pass it:
 * the longest such bank, and the northern one of a pair, which the camera sees
 * across the water. */
function landwardSides(
  edges: readonly number[],
  lakeEdges: number,
): ReadonlySet<number> {
  const facing = (side: number): GroundPoint =>
    // Side midpoints sit half a tile out.
    scaled(lerp(HEX[side], HEX[(side + 1) % 6], 0.5), 2);
  const sum = (sides: readonly number[]) =>
    sides.reduce<GroundPoint>(
      ([x, z], side) => [x + facing(side)[0], z + facing(side)[1]],
      [0, 0],
    );
  const water = sum(
    HEX.flatMap((_, side) => (lakeEdges & (1 << side) ? [side] : [])),
  );
  const open = Math.hypot(...water) < 0.5 ? sum(edges) : water;
  const length = Math.hypot(...open);
  const awayFromWater = (side: number) => {
    const [x, z] = facing(side);
    return length < 0.5 || (x * open[0] + z * open[1]) / length < -0.25;
  };
  const banks = edges.map((first, index) => {
    const last = edges[(index + 1) % edges.length];
    const sides: number[] = [];
    for (let side = (first + 1) % 6; side !== last; side = (side + 1) % 6)
      sides.push(side);
    return sides.filter(awayFromWater);
  });
  const [city] = banks.sort(
    (a, b) => b.length - a.length || sum(a)[1] - sum(b)[1],
  );
  return new Set(city);
}

/** No side of the outline crosses another. */
function isSimple(outline: readonly GroundPoint[]) {
  const end = (i: number) => outline[(i + 1) % outline.length];
  return outline.every((a, i) =>
    outline.every((c, j) => {
      if (j <= i + 1 || (i === 0 && j === outline.length - 1)) return true;
      const b = end(i),
        d = end(j);
      return (
        turn(a, b, c) * turn(a, b, d) >= 0 || turn(c, d, a) * turn(c, d, b) >= 0
      );
    }),
  );
}

/** Each bank of a connected lake, and the outline of the water between them. */
function lakeOutline(
  edges: readonly number[],
  lakeEdges: number,
  variant: number,
  turf: RGB,
  landward: Waterfront,
) {
  const basin: GroundPoint[] = [];
  const colors = new Map<GroundPoint, RGB>();
  const banks: { patch: GroundPoint[]; bank: LakeBankSample[] }[] = [];
  for (const [index, first] of edges.entries()) {
    const last = edges[(index + 1) % edges.length];
    const bank = lakeBank(first, last, lakeEdges, variant, turf, landward);
    if (!bank.length) {
      // Three lake tiles share this submerged corner. There is no bank here.
      basin.push(HEX[(first + 1) % 6]);
      continue;
    }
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
    banks.push({ patch, bank });
    for (const a of bank) {
      basin.push(a.shallow);
      colors.set(a.shallow, a.deep);
    }
  }
  return { banks, basin, colors };
}

function connectedLake(
  floor: GroundBuilder,
  water: MeshBuilder,
  ports: number,
  lakeEdges: number,
  variant: number,
  waterfront: boolean,
) {
  const edges = HEX.flatMap((_, edge) => (ports & (1 << edge) ? [edge] : []));
  const outline = (landward: Waterfront) =>
    lakeOutline(edges, lakeEdges, variant, floor.turf, landward);
  let shape: ReturnType<typeof lakeOutline> | undefined;
  if (waterfront) {
    const sides = landwardSides(edges, lakeEdges);
    for (const shore of WATERFRONT_SHORES) {
      const candidate = outline({ sides, shore });
      if (
        isSimple(candidate.basin) &&
        candidate.banks.every(({ patch }) => isSimple(patch))
      ) {
        shape = candidate;
        break;
      }
    }
  }
  const { banks, basin, colors } =
    shape ?? outline({ sides: new Set(), shore: 0 });
  for (const { patch, bank } of banks) {
    shorelineSurface(floor, patch, floor.turf);
    for (let i = 1; i < bank.length; i++)
      lakeBankStrip(floor, water, bank[i - 1], bank[i]);
  }
  shorelineSurface(water, basin, (p) => colors.get(p) ?? LAKE_WATER);
}

function lake(
  floor: GroundBuilder,
  water: MeshBuilder,
  ports: number,
  variant: number,
  lakeEdges: number,
  waterfront: boolean,
) {
  if (ports) {
    connectedLake(floor, water, ports, lakeEdges, variant, waterfront);
    return;
  }
  const corners = LAKE_CORNERS[variant];
  const bulges = LAKE_BULGES[variant];
  const samples: LakeBankSample[] = [];
  for (let side = 0; side < HEX.length; side++) {
    const next = (side + 1) % HEX.length;
    for (let step = 0; step < LAKE_SIDE_STEPS; step++) {
      const t = step / LAKE_SIDE_STEPS;
      const smooth = t * t * (3 - 2 * t);
      const swell = bulges[side] + (bulges[next] - bulges[side]) * smooth;
      const beach = (0.055 - swell) / 0.03;
      const angle = ((side + t) * 2 * Math.PI) / HEX.length - Math.PI / 2;
      const direction: GroundPoint = [Math.cos(angle), Math.sin(angle)];
      // Wide coves expose more sediment than the steeper headlands.
      const radius =
        (GROUND_RADIUS *
          (corners[side] + (corners[next] - corners[side]) * smooth) +
          bulges[side] * Math.sin(Math.PI * t) ** 2) *
        // A pond under a city gives up its northern half.
        (waterfront ? 0.78 + 0.22 * direction[1] : 1);
      const rim = scaled(direction, radius);
      const bed = scaled(direction, radius - (0.09 + 0.095 * beach));
      samples.push({
        rim,
        bed,
        shallow: bed,
        ...lakeBankColors(floor.turf, beach),
      });
    }
  }
  // Each outer edge uses the same two corners as the adjoining dry terrain.
  for (let side = 0; side < HEX.length; side++) {
    const start = side * LAKE_SIDE_STEPS;
    const end = start + LAKE_SIDE_STEPS;
    const shore = samples
      .slice(start, end)
      .map(({ rim }) => rim)
      .reverse();
    const next = (side + 1) % HEX.length;
    shorelineSurface(
      floor,
      [HEX[side], HEX[next], samples[end % samples.length].rim, ...shore],
      floor.turf,
    );
  }
  for (const [i, a] of samples.entries()) {
    const b = samples[(i + 1) % samples.length];
    lakeBankStrip(floor, water, a, b);
    surface(water, [point(a.bed), point(b.bed), [0, 0, 0]], LAKE_WATER);
  }
}

/** Blend the bank normals across the dry ground, shelf and sediment. */
function smoothLakeBanks({ positions, normals }: MapMesh) {
  const samples = new Map<string, [number, number, number]>();
  const bankVertices: [number, [number, number, number]][] = [];
  for (let i = 0; i < positions.length; i += 3) {
    // The side walls and underside keep their own face normals.
    if (normals[i + 1] <= 0.01 || normals[i + 1] === 1) continue;
    if (positions[i + 1] === 0) {
      normals.set([0, 1, 0], i);
      continue;
    }
    const key = `${positions[i]},${positions[i + 1]},${positions[i + 2]}`;
    const sum = samples.get(key) ?? [0, 0, 0];
    sum[0] += normals[i];
    sum[1] += normals[i + 1];
    sum[2] += normals[i + 2];
    samples.set(key, sum);
    bankVertices.push([i, sum]);
  }
  for (const [i, [x, y, z]] of bankVertices) {
    const length = Math.hypot(x, y, z);
    normals.set([x / length, y / length, z / length], i);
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
  foothillEdges = 0,
  hillSite?: HillSite,
  farmStyle?: "flat" | "detailed",
  waterfront = false,
  impounded = false,
  shoreEdges = 0,
  widths = 0,
  course?: TerrainModelOptions["riverCourse"],
): MapModel {
  const detailedFarms = farmStyle === "detailed";
  const clear =
    ((terrain === "plains" ? FARM_CLEAR_WIDTHS : CLEAR_WIDTHS)[bucket] ?? 0) /
    2;
  const { turf, fieldMargin } = GROUND_PALETTES[climate];
  const floor = new GroundBuilder(turf, "closed", impounded);
  const relief = new GroundBuilder(
    turf,
    detailedFarms ? "open-bottom" : "closed",
  );
  const water = new MeshBuilder();
  const contacts = detailedFarms ? new MeshBuilder() : undefined;
  let supportY: number | undefined;
  let slopeNormal: ((x: number, z: number) => Vec3 | undefined) | undefined;
  const sharedFloor =
    terrain === "mountain" || terrain === "hills" || terrain === "city"
      ? landFloor(cache, turf)
      : undefined;
  if (!sharedFloor)
    substrate(
      floor,
      terrain === "ocean",
      terrain === "river" || terrain === "lake" ? mask : 0,
      lakeEdges,
      terrain === "river" || terrain === "lake"
        ? WATERSHED_BANK_DEPTH - 0.006
        : undefined,
      widths,
    );
  switch (terrain) {
    case "river":
      if (course === "source" || course === "return") {
        const edge = Math.log2(mask);
        const bend = variant ? 0.04 : -0.04;
        const scale = portHalfWidth(widths, edge) / RIVER_PORT_HALF_WIDTH;
        riverAlongAxis(
          floor,
          water,
          riverAxis(edge),
          [
            [-0.5, 0, 0],
            ...(course === "return"
              ? ([
                  [0, 0, 0],
                  [0.33, 0, 0],
                  [0.344, 0, 0.061],
                  [0.38, 0, 0.111],
                  [0.435, 0, 0.14],
                ] as const)
              : ([
                  [-0.055, bend, 0],
                  [-0.041, bend, 0.059],
                  [0, bend * 0.85, 0.103],
                  [0.085, 0, 0.127],
                  [0.2, -bend, 0.134],
                  [0.31, -bend * 0.7, 0.139],
                  [0.42, 0, RIVER_PORT_HALF_WIDTH],
                ] as const)),
            [0.5, 0, RIVER_PORT_HALF_WIDTH],
          ],
          (x) => headwaterRise(x, floor, scale),
          scale,
        );
      } else if (course) separateBends(floor, water, course, widths);
      else river(floor, water, mask, variant, widths);
      break;
    case "lake":
      lake(floor, water, mask, variant, lakeEdges, waterfront);
      break;
    case "ocean":
      // The ocean shader derives depth, texture and foam from nearby land.
      ground(water, PALETTE.oceanDeep);
      break;
    case "mountain": {
      const mountain = buildMountainRelief(
        relief,
        bucket,
        mask,
        variant,
        foothillEdges,
        turf,
        shoreEdges,
      );
      supportY = mountain.supportY;
      slopeNormal = mountain.normal;
      break;
    }
    case "hills": {
      const radius = (HILL_CLEAR_WIDTHS[bucket] ?? 0) / 2;
      // Follow the grid where the pad lines up with a ring. Wide squares
      // would cross the diagonal tile boundaries, so terrace those too.
      const hexPad =
        radius === HILL_GRID_PAD_WIDTH / 2 || radius > 0.325
          ? Math.min(radius, 0.46)
          : 0;
      const squarePad = hexPad ? 0 : radius;
      const hill = buildHillRelief(
        (face, elevation) => hillFace(relief, face, squarePad, elevation),
        hillSite,
        variant,
        hexPad,
        squarePad,
      );
      slopeNormal = hill.normal;
      supportY = hill.supportY;
      break;
    }
    case "city":
      break;
    case "plains":
      if (climate === "arid") desertGround(floor, variant);
      else {
        ground(floor, turf);
        buildFarms(
          floor,
          farmStyle === "flat" ? undefined : relief,
          variant,
          clear,
          detailedFarms ? fieldMargin : undefined,
          contacts,
        );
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
        if (normal) normals.set(key, normal);
      }
      if (normal) raised.normals.set(normal, i);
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
  if (terrain === "lake" || impounded) smoothLakeBanks(floorMesh);
  const groundKey = climate === "temperate" ? "" : `:${climate}`;
  const contact = contacts && contactShadowPart(contacts);
  return {
    key: `terrain:${terrain}:${bucket}:${mask}${hillSite ? `:${hillSite.q},${hillSite.r}` : ""}${variant ? `:${variant}` : ""}${lakeEdges ? `:lake:${lakeEdges}` : ""}${waterfront ? ":waterfront" : ""}${impounded ? ":impounded" : ""}${foothillEdges ? `:foothills:${foothillEdges}` : ""}${shoreEdges ? `:shore:${shoreEdges}` : ""}${widths ? `:widths:${widths}` : ""}${course === "return" ? ":return" : course ? ":course" : ""}${groundKey}${detailedFarms ? ":high" : farmStyle === "flat" ? ":flat" : ""}`,
    parts: [
      {
        mesh: floorMesh,
        ...(terrain === "river" || terrain === "lake"
          ? { material: "freshwater-ground" as const }
          : {}),
        castsShadow: false,
        receivesShadow: true,
      },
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
              castsShadow: terrain !== "hills" && terrain !== "lake",
              receivesShadow: false,
            },
          ]
        : []),
      ...(surfaceWater.positions.length ? [waterPart] : []),
      ...(contact ? [contact] : []),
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
    terrain === "ocean" ? "temperate" : (options?.groundClimate ?? "temperate");
  const cache = terrainCache(climate);
  if (terrain === "forest")
    return getForestModel(
      options,
      landFloor(cache, GROUND_PALETTES[climate].turf),
    );
  if (terrain === "city")
    return (cache.models.city[0] ??= build(climate, cache, "city", 0, 0));
  const requested = options?.footprint ?? 0;
  const scorched = options?.weather === "scorched";
  const variant = (options?.variant ?? 0) & 3;
  const bucket =
    requested > 0.8 ? 3 : requested > 0.65 ? 2 : requested > 0.55 ? 1 : 0;
  if (terrain === "hills") {
    const profile =
      requested > 0
        ? HILL_CLEAR_WIDTHS.findIndex(
            (width, i) =>
              requested <= width || i === HILL_CLEAR_WIDTHS.length - 1,
          )
        : -1;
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
        build(climate, cache, "hills", profile, 0, 0, 0, 0, site);
      models.set(key, model);
    } else {
      model = cache.models.hills[
        variant * (HILL_CLEAR_WIDTHS.length + 1) + profile + 1
      ] ??= build(climate, cache, "hills", profile, 0, variant);
    }
    return scorched ? scorchedRelief(model) : model;
  }
  if (terrain === "mountain") {
    const edges = (options?.adjacentEdges ?? 0) & 63;
    const foothills = (options?.foothillEdges ?? 0) & 63 & ~edges;
    const profile = mountainProfile(requested);
    const art = profile ? 0 : variant;
    const shores = (options?.shoreEdges ?? 0) & 63 & ~edges & ~foothills;
    const index =
      (((art * 4 + profile) * 64 + foothills) * 64 + edges) * 64 + shores;
    const model = (cache.models.mountain[index] ??= build(
      climate,
      cache,
      terrain,
      profile,
      edges,
      art,
      0,
      foothills,
      undefined,
      undefined,
      false,
      false,
      shores,
    ));
    return scorched ? scorchedRelief(model) : model;
  }
  if (terrain === "plains") {
    const match = FARM_CLEAR_WIDTHS.findIndex((width) => requested <= width);
    const clearing =
      climate === "arid" ? 0 : match < 0 ? FARM_CLEAR_WIDTHS.length - 1 : match;
    const style =
      climate === "arid"
        ? undefined
        : options?.graphicsQuality === "high"
          ? "detailed"
          : options?.graphicsQuality === "standard"
            ? "flat"
            : undefined;
    const index =
      (clearing * 4 + variant) * 3 +
      (style === "detailed" ? 1 : style === "flat" ? 2 : 0);
    return (cache.models.plains[index] ??= build(
      climate,
      cache,
      terrain,
      clearing,
      0,
      variant,
      0,
      0,
      undefined,
      style,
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
      : terrain === "lake"
        ? variant
        : 0;
  const waterfront = terrain === "lake" && !!options?.waterfront;
  const impounded = terrain === "river" && !!options?.impounded;
  const widths = options?.riverWidths ?? 0;
  const course = terrain === "river" ? options?.riverCourse : undefined;
  const shape =
    (course === "return" ? 8192 : course ? 4096 : 0) * 512 +
    widths * 512 +
    lakeEdges * 4 +
    modelVariant +
    (waterfront || impounded ? 256 : 0);
  const index = (shape * CLEAR_WIDTHS.length + bucket) * 64 + ports;
  return (cache.models[terrain][index] ??= build(
    climate,
    cache,
    terrain,
    bucket,
    ports,
    modelVariant,
    lakeEdges,
    0,
    undefined,
    undefined,
    waterfront,
    impounded,
    0,
    widths,
    course,
  ));
}

/** Raise the inner bank above high water before computing its normals,
 * fading to the ordinary shelf profile at every tile boundary. */
class DamGround extends GroundBuilder {
  constructor(
    turf: RGB,
    shared: boolean,
    private readonly direction: GroundPoint,
  ) {
    super(turf, "closed", shared);
  }

  override triangle(
    a: Vec3,
    b: Vec3,
    c: Vec3,
    color: RGB,
    colorB = color,
    colorC = color,
  ): this {
    const raise = (p: Vec3): Vec3 => {
      if (p[1] !== 0) return p;
      const [x, , z] = p;
      // Shared pools sit below grade. Only the wall needs raised shoulders.
      if (
        this.impounded &&
        (x * this.direction[0] + z * this.direction[1] <
          RESERVOIR_DAM_CUT - 1e-6 ||
          Math.abs(x * this.direction[1] - z * this.direction[0]) > 0.2)
      )
        return p;
      const height = this.impounded ? 0.013 : RESERVOIR_FULL_HEIGHT + 0.01;
      return [x, height * waterEdgeBlend(x, z), z];
    };
    return super.triangle(raise(a), raise(b), raise(c), color, colorB, colorC);
  }
}

/** Build the channel and its banks together. Each mouth has its own sector
 * leading into the pool, so even an inlet next to the outlet joins upstream
 * of the wall. Only the outlet sector carries water past the spillway. */
export function damChannel(
  turf: RGB,
  mask: number,
  lakeEdges: number,
  outlet: number,
  shared: boolean,
  widths = 0,
) {
  const next = (edge: number) => (edge + 1) % 6;
  const a = HEX[outlet],
    b = HEX[next(outlet)];
  const floor = new DamGround(turf, shared, [a[0] + b[0], a[1] + b[1]]);
  const deep = shared ? LAKE_WATER : PALETTE.riverWater;
  // The sloping inlet banks and curved lake shore must meet at the same
  // submerged points, including when a drawdown reveals the entire shelf.
  const poolBed = (rim: GroundPoint) => scaled(rim, shared ? 0.64 : 0.78);
  const poolJoin = (left: GroundPoint, right: GroundPoint) => ({
    startColor: deep,
    fromBed: [poolBed(left), poolBed(right)] as const,
  });
  const pool = new MeshBuilder();
  const tail = new MeshBuilder();
  substrate(
    floor,
    false,
    mask,
    lakeEdges,
    WATERSHED_BANK_DEPTH - 0.006,
    widths,
  );

  const section = (along: number, half: number): RiverSection => {
    const at = (across: number): GroundPoint => [
      (a[0] + b[0]) * along + ((b[0] - a[0]) * across) / GROUND_RADIUS,
      (a[1] + b[1]) * along + ((b[1] - a[1]) * across) / GROUND_RADIUS,
    ];
    const width = 0.24 + ((along - 0.1) / 0.4) * (GROUND_RADIUS / 2 - 0.24);
    return [at(-width), at(-half), at(half), at(width)];
  };
  const start = section(0.1, 0.24);
  const inner = HEX.map((p, i) =>
    i === outlet ? start[0] : i === next(outlet) ? start[3] : scaled(p, 0.55),
  );
  for (let edge = 0; edge < 6; edge++) {
    const i = next(edge);
    const [left, right] = [inner[edge], inner[i]];
    const open = mask & (1 << edge);
    if (!open && edge !== outlet) {
      // Curve around the pool instead of tracing the underlying hex.
      let previous = left;
      for (let step = 1; step <= 6; step++) {
        const t = step / 6;
        const rim = scaled(lerp(left, right, t), 1 + 0.58 * t * (1 - t));
        const bedA = poolBed(previous),
          bedB = poolBed(rim);
        if (shared) {
          const colors = lakeBankColors(turf, 0.4);
          lakeBankStrip(
            floor,
            pool,
            { rim: previous, bed: bedA, shallow: bedA, ...colors },
            { rim, bed: bedB, shallow: bedB, ...colors },
          );
        } else riverShelf(floor, previous, rim, bedA, bedB);
        surface(
          pool,
          [
            [0, 0, 0],
            point(shared ? bedA : previous),
            point(shared ? bedB : rim),
          ],
          deep,
        );
        surface(
          floor,
          [
            previous,
            lerp(HEX[edge], HEX[i], (step - 1) / 6),
            lerp(HEX[edge], HEX[i], t),
            rim,
          ].map((p) => point(p)),
          turf,
        );
        previous = rim;
      }
      continue;
    }
    surface(pool, [[0, 0, 0], point(left), point(right)], deep);
    const [l, r] = waterMouth(edge, lakeEdges, widths);
    const mouth: RiverSection = [
      HEX[edge],
      l,
      r,
      HEX[i],
      streamRise(portHalfWidth(widths, edge)),
    ];
    if (edge === outlet) {
      const wall = section(RESERVOIR_DAM_CUT, 0.15);
      riverStrip(floor, pool, start, wall, poolJoin(left, right));
      if (open) riverStrip(floor, tail, wall, mouth);
      else {
        // Inland drain with no receiving tile. Round off the plunge pool
        // inside the shoreline instead of inventing a port into dry land.
        const lip = section(0.35, 0.116);
        const bend = section(0.397, 0.078);
        const end = section(0.418, 0);
        riverStrip(floor, tail, wall, lip);
        riverStrip(floor, tail, lip, bend);
        // The rim tapers to a point. End the bed just inside it so the
        // last two bank faces meet instead of collapsing into a vertical slit.
        const tip = lerp(lerp(bend[1], bend[2], 0.5), end[1], 0.5);
        riverStrip(floor, tail, bend, end, { toBed: [tip, tip] });
        surface(
          floor,
          [end[0], a, b, end[3]].map((p) => point(p)),
          turf,
        );
      }
    } else {
      riverStrip(floor, pool, [left, left, right, right], mouth, {
        ...poolJoin(left, right),
        endColor: lakeEdges & (1 << edge) ? deep : PALETTE.riverWater,
      });
    }
  }
  const ground = floor.build();
  if (shared) smoothLakeBanks(ground);
  return { ground, pool: pool.build(), tail: tail.build() };
}
