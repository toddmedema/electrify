import { addContactPatch, contactShadowPart } from "./ContactShadows";
import { MeshBuilder } from "./MeshBuilder";
import { PALETTE, rgb } from "./Palette";
import { scorchTerrainMesh } from "./TerrainWeatherMaterials";
import { GROUND_RADIUS } from "./Projection";
import { terrainArtHash } from "./TerrainVariants";
import type {
  MapMesh,
  MapModel,
  ModelPart,
  TerrainModelOptions,
  Vec3,
} from "./Types";

const CLEAR_WIDTHS = [0, 0.55, 0.65, 0.8, 1.2] as const;
const EDGES = 6;
const EDGE_MASK = (1 << EDGES) - 1;
const EDGE_RADIUS = 0.059;
const EDGE_HEIGHT = 0.238;
// A finite set of seeded stands keeps forests eligible for instanced draws.
export const FOREST_LAYOUT_COUNT = 64;
const crownSizes = [
  [0.065, 0.26],
  [0.07, 0.3],
  [0.059, 0.27],
  [0.057, 0.285],
  [0.059, 0.291],
  [0.051, 0.215],
  [0.057, 0.225],
  [0.06, 0.26],
  [0.069, 0.295],
  [0.076, 0.332],
  [0.061, 0.271],
  [0.069, 0.31],
  [0.063, 0.257],
] as const;
const corners: readonly Vec3[] = [
  [0, 0, -GROUND_RADIUS],
  [0.5, 0, -GROUND_RADIUS / 2],
  [0.5, 0, GROUND_RADIUS / 2],
  [0, 0, GROUND_RADIUS],
  [-0.5, 0, GROUND_RADIUS / 2],
  [-0.5, 0, -GROUND_RADIUS / 2],
];

function stand(layout: number) {
  let seed = terrainArtHash(layout, 0);
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const trees: [x: number, z: number, radius: number, height: number][] = [];
  // The north and south tips extend beyond the widest viable square clearing.
  // Keep one of them planted, and choose a separate corner for the second tree.
  const tip = layout & 1 ? 3 : 0;
  const other = (tip + 1 + Math.floor(random() * (EDGES - 1))) % EDGES;
  for (const [index, corner] of [tip, other].entries()) {
    const [radius, height] = crownSizes[index];
    const angle = (corner * Math.PI) / 3;
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const x = (random() - 0.5) * 0.024;
    const z = -(0.48 + random() * 0.005);
    trees.push([x * cosine - z * sine, x * sine + z * cosine, radius, height]);
  }
  const angle = ((layout % 3) * Math.PI) / 3;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const [edgeRadius, edgeHeight] = crownSizes[2];
  const x = (layout & 1 ? -1 : 1) * (0.343 + random() * 0.008);
  const z = (random() - 0.5) * 0.22;
  trees.push([
    x * cosine - z * sine,
    x * sine + z * cosine,
    edgeRadius,
    edgeHeight,
  ]);
  for (const [radius, height] of crownSizes.slice(3)) {
    // Reserve a strip for shared-edge trees. Sample the inset hex by area
    // and favor open spots while preserving natural gaps and clusters.
    const inset = 1 - 2 * (radius + 0.1);
    let bestX = 0;
    let bestZ = 0;
    let bestClearance = -Infinity;
    for (let attempt = 0; attempt < 20; attempt++) {
      const edge = Math.floor(random() * EDGES);
      const a = corners[edge];
      const b = corners[(edge + 1) % EDGES];
      let u = random();
      let v = random();
      if (u + v > 1) {
        u = 1 - u;
        v = 1 - v;
      }
      const x = (a[0] * u + b[0] * v) * inset;
      const z = (a[2] * u + b[2] * v) * inset;
      let clearance = Infinity;
      for (const [tx, tz, size] of trees)
        clearance = Math.min(clearance, Math.hypot(x - tx, z - tz) - size);
      if (clearance > bestClearance) {
        bestX = x;
        bestZ = z;
        bestClearance = clearance;
      }
      if (clearance >= radius + 0.012) break;
    }
    trees.push([bestX, bestZ, radius, height]);
  }
  return trees;
}

const stands: (ReturnType<typeof stand> | undefined)[] = [];

function conifer(
  builder: MeshBuilder,
  x: number,
  z: number,
  radius: number,
  height: number,
  light: boolean,
) {
  const upper = height * 0.43;
  builder
    .cylinder([x, 0, z], 0.013, 0.009, 0.085, PALETTE.timber, 4)
    .cylinder([x, 0.051, z], radius, 0, height * 0.7 - 0.051, PALETTE.forest, 5)
    .cylinder(
      [x, upper, z],
      radius * 0.81,
      0,
      height - upper,
      light ? PALETTE.forestLight : PALETTE.forest,
      5,
    );
}

const crownProfiles = [
  // Slender spire and a broader, skirted crown.
  [
    [0.18, 0.74, 0],
    [0.36, 0.43, 0.13],
    [0.47, 0.47, -0.2],
  ],
  [
    [0.23, 0.98, 0],
    [0.46, 0.57, -0.18],
    [0.64, 0.88, 0.14],
  ],
] as const;
const shadedNeedles = rgb("#3e5444");
const firNeedles = rgb("#5d765c");
const spruceNeedles = rgb("#6a8367");

function detailedConifer(
  builder: MeshBuilder,
  x: number,
  z: number,
  radius: number,
  height: number,
  index: number,
) {
  const shape = index % crownProfiles.length;
  const angle = index * 2.399963; // Golden angle keeps neighboring crowns from lining up.
  const sides = 6;
  const [lower, waist, upper] = crownProfiles[shape].map(
    ([elevation, spread, twist], ring) =>
      Array.from({ length: sides }, (_, side): Vec3 => {
        const phase = angle + (side * Math.PI * 2) / sides + twist;
        const variation = ((side * 3 + index * 5 + ring * 7) % 11) / 10;
        const reach = radius * spread * (0.79 + variation * 0.21);
        const rise = (variation - 0.5) * (ring === 1 ? 0.032 : 0.093);
        return [
          x + Math.cos(phase) * reach,
          height * (elevation + rise),
          z + Math.sin(phase) * reach,
        ];
      }),
  );
  const base: Vec3 = [x, height * crownProfiles[shape][0][0], z];
  const leader: Vec3 = [
    x + Math.cos(angle) * radius * 0.18,
    height,
    z + Math.sin(angle) * radius * 0.18,
  ];
  const needles = shape === 0 ? spruceNeedles : firNeedles;
  builder.cylinder([x, 0, z], 0.01, 0.006, height * 0.3, PALETTE.timber, 3);
  for (let side = 0; side < sides; side++) {
    const next = (side + 1) % sides;
    builder
      .triangle(base, lower[side], lower[next], shadedNeedles)
      .triangle(
        lower[next],
        lower[side],
        waist[side],
        shadedNeedles,
        shadedNeedles,
        needles,
      )
      .triangle(
        lower[next],
        waist[side],
        waist[next],
        shadedNeedles,
        needles,
        needles,
      )
      .triangle(
        waist[next],
        waist[side],
        upper[side],
        needles,
        needles,
        shadedNeedles,
      )
      .triangle(
        waist[next],
        upper[side],
        upper[next],
        needles,
        shadedNeedles,
        shadedNeedles,
      )
      .triangle(
        upper[next],
        upper[side],
        leader,
        shadedNeedles,
        shadedNeedles,
        needles,
      );
  }
}

function clearsPad(x: number, z: number, radius: number, halfWidth: number) {
  return (
    Math.abs(x) - radius >= halfWidth ||
    Math.abs(z) - radius >= halfWidth ||
    halfWidth === 0
  );
}

const charredWood = rgb("#4a413d");
type ForestAppearance = "healthy" | "scorched" | "high";

function canopy(
  halfWidth: number,
  layout: number,
  appearance: ForestAppearance,
) {
  const builder = new MeshBuilder();
  const contacts = appearance === "high" ? new MeshBuilder() : undefined;
  let height = 0;
  const trees = (stands[layout] ??= stand(layout));
  for (const [index, [x, z, radius, top]] of trees.entries()) {
    if (!clearsPad(x, z, radius, halfWidth)) continue;
    if (appearance === "scorched") {
      if (index % 3 === 1) continue;
      const snagHeight = top * 0.68;
      builder.cylinder([x, 0, z], 0.018, 0.009, snagHeight, charredWood, 4);
      builder.beam(
        [x, snagHeight * 0.61, z],
        [x + (index % 2 ? 0.039 : -0.041), snagHeight * 0.82, z + 0.018],
        0.006,
        charredWood,
      );
      height = Math.max(height, snagHeight);
    } else {
      if (contacts) {
        const lowerCrown = crownProfiles[index % crownProfiles.length][0][1];
        const crownSize = Math.min(1, (radius * lowerCrown * top) / 0.024);
        addContactPatch(contacts, {
          x,
          z,
          // Broader crowns soften over more ground. Young spruce leave a
          // smaller, lighter mark centered on the same trunk.
          width: radius * (1.03 + crownSize * 0.79),
          depth: radius * (0.88 + crownSize * 0.7),
          opacity: 0.2 + crownSize * 0.23,
        });
      }
      if (appearance === "high")
        detailedConifer(builder, x, z, radius, top, index);
      else conifer(builder, x, z, radius, top, index % 3 !== 1);
      height = Math.max(height, top);
    }
  }
  return {
    mesh: builder.build(),
    height,
    contact: contacts && contactShadowPart(contacts),
  };
}

const edgeTree = new MeshBuilder();
conifer(edgeTree, 0, 0, EDGE_RADIUS, EDGE_HEIGHT, false);
const canopies: Record<
  ForestAppearance,
  (ReturnType<typeof canopy> | undefined)[]
> = {
  healthy: [],
  scorched: [],
  high: [],
};
function edgeCanopies(mesh: MapMesh) {
  return Array.from({ length: FOREST_LAYOUT_COUNT }, (_, layout) =>
    // Neighbors walk the shared edge in opposite directions. Keep crowns
    // clear of both stands and offset them on either side of the midpoint.
    corners.map((a, edge): ModelPart & { position: Vec3 } => {
      const b = corners[(edge + 1) % EDGES];
      const edgeOffset =
        0.31 + (terrainArtHash(layout, edge + 1) >>> 24) / 3400;
      return {
        mesh,
        material: "forest-canopy",
        position: [
          (a[0] + (b[0] - a[0]) * edgeOffset) * 0.94,
          0,
          (a[2] + (b[2] - a[2]) * edgeOffset) * 0.94,
        ],
        castsShadow: true,
        receivesShadow: false,
      };
    }),
  );
}

const standardEdgeCanopies = edgeCanopies(edgeTree.build());
let detailedEdgeCanopies: ReturnType<typeof edgeCanopies> | undefined;

function getDetailedEdgeCanopies() {
  if (!detailedEdgeCanopies) {
    const tree = new MeshBuilder();
    detailedConifer(tree, 0, 0, EDGE_RADIUS, EDGE_HEIGHT, 1);
    detailedEdgeCanopies = edgeCanopies(tree.build());
  }
  return detailedEdgeCanopies;
}
type ForestModels = Partial<Record<ForestAppearance, (MapModel | undefined)[]>>;
const models = new WeakMap<MapMesh, ForestModels>();

export function getForestModel(
  options: TerrainModelOptions | undefined,
  groundMesh: MapMesh,
): MapModel {
  const requested = options?.footprint ?? 0;
  const maxBucket = CLEAR_WIDTHS.length - 1;
  const match = CLEAR_WIDTHS.findIndex((width, bucket) =>
    bucket === 0 ? requested <= 0 : requested <= width,
  );
  const bucket = match < 0 ? maxBucket : match;
  const edges = (options?.adjacentEdges ?? 0) & EDGE_MASK;
  const layout = (options?.variant ?? 0) & (FOREST_LAYOUT_COUNT - 1);
  const canopyIndex = layout * CLEAR_WIDTHS.length + bucket;
  const index = canopyIndex * (1 << EDGES) + edges;
  const appearance =
    options?.weather ??
    (options?.graphicsQuality === "high" ? "high" : "healthy");
  const groundModels = models.get(groundMesh) ?? {};
  models.set(groundMesh, groundModels);
  const appearanceModels = (groundModels[appearance] ??= []);
  const cached = appearanceModels[index];
  if (cached) return cached;

  const burned = appearance === "scorched";
  const halfWidth = CLEAR_WIDTHS[bucket] / 2;
  // Seam masks share the same interior. Dryness shades the canopy in the renderer.
  const interiors = canopies[appearance];
  const interior = (interiors[canopyIndex] ??= canopy(
    halfWidth,
    layout,
    appearance,
  ));
  const edgeTrees =
    appearance === "high" && edges
      ? getDetailedEdgeCanopies()
      : standardEdgeCanopies;
  const border = (burned ? [] : edgeTrees[layout]).filter(
    ({ position }, edge) =>
      !!(edges & (1 << edge)) &&
      clearsPad(position[0], position[2], EDGE_RADIUS, halfWidth),
  );
  const canopyPart: ModelPart = {
    mesh: interior.mesh,
    material: burned ? undefined : "forest-canopy",
    castsShadow: true,
    receivesShadow: false,
  };
  const climate = options?.groundClimate ?? "temperate";
  const groundKey = climate === "temperate" ? "" : `:${climate}`;
  return (appearanceModels[index] = {
    key: `terrain:forest:${layout}:${bucket}:${edges}${groundKey}${appearance === "healthy" ? "" : `:${appearance}`}`,
    parts: [
      {
        mesh: burned ? scorchTerrainMesh(groundMesh) : groundMesh,
        castsShadow: false,
        receivesShadow: true,
      },
      ...(interior.mesh.positions.length ? [canopyPart] : []),
      ...border,
      ...(interior.contact ? [interior.contact] : []),
    ],
    terminals: [],
    footprint: 1,
    height: Math.max(interior.height, border.length ? EDGE_HEIGHT : 0),
  });
}
