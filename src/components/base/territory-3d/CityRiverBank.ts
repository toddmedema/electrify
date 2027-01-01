import type { MapModel, Vec3 } from "./Types";

export type GroundPoint = readonly [x: number, z: number];
export type GroundBounds = {
  west: number;
  east: number;
  north: number;
  south: number;
};

export type GroundPlane = { x: number; z: number; distance: number };

export function groundPlane(
  [ax, az]: GroundPoint,
  [bx, bz]: GroundPoint,
): GroundPlane {
  const x = bz - az;
  const z = ax - bx;
  return { x, z, distance: x * ax + z * az };
}

export function groundRectangle({
  west,
  east,
  north,
  south,
}: GroundBounds): GroundPoint[] {
  return [
    [west, north],
    [west, south],
    [east, south],
    [east, north],
  ];
}

/** Keep the portion of a polygon inside every outward plane. */
export function clipGroundPolygon(
  polygon: readonly GroundPoint[],
  planes: readonly GroundPlane[],
) {
  let region = polygon;
  for (const plane of planes) {
    if (region.length === 0) break;
    const distance = ([x, z]: GroundPoint) =>
      plane.x * x + plane.z * z - plane.distance;
    const clipped: GroundPoint[] = [];
    let a = region[region.length - 1];
    let da = distance(a);
    for (const b of region) {
      const db = distance(b);
      if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
        const t = da / (da - db);
        clipped.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
      if (db <= 0) clipped.push(b);
      a = b;
      da = db;
    }
    region = clipped;
  }
  return region;
}

type BankFace = GroundBounds & { planes: GroundPlane[] };
const riverBanks = new WeakMap<MapModel, BankFace[]>();

/** Reuse the flat faces of the rendered riverbanks as the exact dry footprint. */
function riverBankFaces(model: MapModel): readonly BankFace[] {
  const cached = riverBanks.get(model);
  if (cached) return cached;
  const mesh = model.parts.find(
    ({ material }) => material === "freshwater-ground",
  )?.mesh;
  const faces: BankFace[] = [];
  if (mesh) {
    const { positions, normals } = mesh;
    for (let i = 0; i < positions.length; i += 9) {
      if (
        normals[i + 1] < 0.99 ||
        positions[i + 1] !== 0 ||
        positions[i + 4] !== 0 ||
        positions[i + 7] !== 0
      )
        continue;
      const a = [positions[i], positions[i + 2]] as const;
      const b = [positions[i + 3], positions[i + 5]] as const;
      const c = [positions[i + 6], positions[i + 8]] as const;
      faces.push({
        west: Math.min(a[0], b[0], c[0]),
        east: Math.max(a[0], b[0], c[0]),
        north: Math.min(a[1], b[1], c[1]),
        south: Math.max(a[1], b[1], c[1]),
        planes: [groundPlane(b, a), groundPlane(c, b), groundPlane(a, c)],
      });
    }
  }
  riverBanks.set(model, faces);
  return faces;
}

function clipToRiverBanks(
  polygon: readonly GroundPoint[],
  bounds: GroundBounds,
  river: MapModel,
): (readonly GroundPoint[])[] {
  return riverBankFaces(river).flatMap(
    ({ west, east, north, south, planes }) => {
      if (
        bounds.west >= east ||
        bounds.east <= west ||
        bounds.north >= south ||
        bounds.south <= north
      )
        return [];
      const dry = clipGroundPolygon(polygon, planes);
      return dry.length >= 3 ? [dry] : [];
    },
  );
}

function areaOf(patches: readonly (readonly GroundPoint[])[]) {
  let area = 0;
  for (const patch of patches) {
    for (let i = 1; i < patch.length - 1; i++) {
      const [[x, z], [a, b], [c, d]] = [patch[0], patch[i], patch[i + 1]];
      area += Math.abs((a - x) * (d - z) - (c - x) * (b - z)) / 2;
    }
  }
  return area;
}

/** A fully dry street needs no internal cuts along terrain triangles. */
export function streetPatches(
  polygon: readonly GroundPoint[],
  bounds: GroundBounds,
  river: MapModel,
) {
  const patches = clipToRiverBanks(polygon, bounds, river);
  return patches.length > 1 &&
    Math.abs(areaOf(patches) - areaOf([polygon])) < 1e-12
    ? [polygon]
    : patches;
}

/** Whether the rendered banks cover the whole of a convex shape. */
function isDry(
  shape: readonly GroundPoint[],
  bounds: GroundBounds,
  area: number,
  river: MapModel,
): boolean {
  return areaOf(clipToRiverBanks(shape, bounds, river)) >= area - 1e-7;
}

export function isDryRiverLot(bounds: GroundBounds, river: MapModel): boolean {
  return isDry(
    groundRectangle(bounds),
    bounds,
    (bounds.east - bounds.west) * (bounds.south - bounds.north),
    river,
  );
}

const bankPlots = new WeakMap<MapModel, GroundBounds | undefined>();

function projectPlot(river: MapModel): GroundBounds | undefined {
  if (bankPlots.has(river)) return bankPlots.get(river);
  const grid = [0, -0.1, 0.1, -0.2, 0.2, -0.3, 0.3, -0.4, 0.4];
  const denseGrid = Array.from({ length: 19 }, (_, index) => (index - 9) / 20);
  for (const half of [0.17, 0.14, 0.11, 0.08, 0.06, 0.045, 0.03]) {
    // Junctions with several channels can leave dry land only between the main grid points.
    const offsets = half >= 0.08 ? grid : denseGrid;
    for (const x of offsets) {
      for (const z of offsets) {
        const lot = {
          west: x - half,
          east: x + half,
          north: z - half,
          south: z + half,
        };
        if (isDryRiverLot(lot, river)) {
          bankPlots.set(river, lot);
          return lot;
        }
      }
    }
  }
  bankPlots.set(river, undefined);
  return undefined;
}

const YARD_MARGIN = 0.012;
/** Yard centers to try, nearest the middle of the tile first. */
const YARD_CENTERS: readonly GroundPoint[] = Array.from(
  { length: 441 },
  (_, index): GroundPoint => [
    ((index % 21) - 10) / 25,
    (Math.floor(index / 21) - 10) / 25,
  ],
).sort(([a, b], [c, d]) => Math.hypot(a, b) - Math.hypot(c, d));
/** Turns that keep a project's front toward the camera, square first. */
const YARD_TURNS = [0, 1, -1, 2, -2].map((step) => (step * Math.PI) / 6);

type Yard = { x: number; z: number; turn: number; scale: number };
const shapedYards = new WeakMap<MapModel, Map<string, Yard | undefined>>();

/** The largest dry yard with the project's own proportions, turned to suit the shore. */
function shapedYard(
  ground: MapModel,
  width: number,
  depth: number,
): Yard | undefined {
  let yards = shapedYards.get(ground);
  if (!yards) {
    yards = new Map();
    shapedYards.set(ground, yards);
  }
  const key = `${width}:${depth}`;
  if (yards.has(key)) return yards.get(key);
  const faces = riverBankFaces(ground);
  const dry = ([x, z]: GroundPoint) =>
    faces.some(({ planes }) =>
      planes.every((p) => p.x * x + p.z * z - p.distance <= 1e-9),
    );
  const isDryYard = ({ x, z, turn, scale }: Yard) => {
    const halfWidth = (width * scale + YARD_MARGIN) / 2;
    const halfDepth = (depth * scale + YARD_MARGIN) / 2;
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    const corners = (
      [
        [-halfWidth, -halfDepth],
        [-halfWidth, halfDepth],
        [halfWidth, halfDepth],
        [halfWidth, -halfDepth],
      ] as const
    ).map(([a, b]): GroundPoint => [
      x + a * cos - b * sin,
      z + a * sin + b * cos,
    ]);
    // Most candidates have a corner in the water; skip them before measuring area.
    if (!corners.every(dry)) return false;
    const xs = corners.map(([a]) => a);
    const zs = corners.map(([, b]) => b);
    return isDry(
      corners,
      {
        west: Math.min(...xs),
        east: Math.max(...xs),
        north: Math.min(...zs),
        south: Math.max(...zs),
      },
      4 * halfWidth * halfDepth,
      ground,
    );
  };
  let found: Yard | undefined;
  for (let scale = 1; !found && scale > 0.1; scale *= 0.92) {
    for (const turn of YARD_TURNS) {
      const center = YARD_CENTERS.find(([x, z]) =>
        isDryYard({ x, z, turn, scale }),
      );
      if (!center) continue;
      found = { x: center[0], z: center[1], turn, scale };
      break;
    }
  }
  yards.set(key, found);
  return found;
}

/** Fit the whole project and its construction stages to the same dry yard. */
export function riverProjectPlacement(
  river: MapModel,
  footprint: GroundBounds,
  { turnToFit = false }: { turnToFit?: boolean } = {},
): ((model: MapModel) => MapModel) | undefined {
  if (!Number.isFinite(footprint.west)) return undefined;
  const width = footprint.east - footprint.west;
  const depth = footprint.south - footprint.north;
  let yard: Yard | undefined;
  if (turnToFit) yard = shapedYard(river, width, depth);
  else {
    const plot = projectPlot(river);
    if (plot)
      yard = {
        x: (plot.west + plot.east) / 2,
        z: (plot.north + plot.south) / 2,
        turn: 0,
        scale: Math.min(
          1,
          (plot.east - plot.west - YARD_MARGIN) / Math.max(width, depth),
        ),
      };
  }
  if (!yard) return undefined;
  const { turn, scale } = yard;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const turned = ([px, py, pz]: Vec3): Vec3 => [
    px * cos - pz * sin,
    py,
    px * sin + pz * cos,
  ];
  const [centerX, , centerZ] = turned([
    (footprint.west + footprint.east) / 2,
    0,
    (footprint.north + footprint.south) / 2,
  ]);
  const x = yard.x - centerX * scale;
  const z = yard.z - centerZ * scale;
  const at = (point: Vec3): Vec3 => {
    const [px, py, pz] = turned(point);
    return [x + px * scale, py * scale, z + pz * scale];
  };
  /** Turn and scale a mesh's triples about its own origin. */
  const spin = (values: Float32Array, size: number) => {
    const result = new Float32Array(values.length);
    for (let i = 0; i < values.length; i += 3) {
      const [a, b, c] = turned([values[i], values[i + 1], values[i + 2]]);
      result.set([a * size, b * size, c * size], i);
    }
    return result;
  };
  const models = new WeakMap<MapModel, MapModel>();
  return (model) => {
    const cached = models.get(model);
    if (cached) return cached;
    const fitted: MapModel = {
      ...model,
      key: `${model.key}:riverbank:${x}:${z}:${scale}:${turn}`,
      footprint: model.footprint * scale + Math.max(Math.abs(x), Math.abs(z)),
      height: model.height * scale,
      parts: model.parts.map((part) => ({
        ...part,
        mesh: {
          ...part.mesh,
          positions: turn
            ? spin(part.mesh.positions, scale)
            : part.mesh.positions.map((value) => value * scale),
          ...(turn ? { normals: spin(part.mesh.normals, 1) } : {}),
        },
        position: at(part.position ?? [0, 0, 0]),
        ...(part.flowAmplitude && {
          flowAmplitude: [
            part.flowAmplitude[0] * scale,
            part.flowAmplitude[1] * scale,
            part.flowAmplitude[2] * scale,
          ],
        }),
      })),
      terminals: model.terminals.map(at),
    };
    if (model.nightLights)
      fitted.nightLights = {
        ...model.nightLights,
        pools: model.nightLights.pools.map(
          ([position, radiusX, radiusZ, strength]) => [
            at(position),
            radiusX * scale,
            radiusZ * scale,
            strength,
          ],
        ),
      };
    if (model.contactFootprint) {
      const contact = model.contactFootprint;
      const [contactX, , contactZ] = at([contact.x, 0, contact.z]);
      fitted.contactFootprint = {
        x: contactX,
        z: contactZ,
        halfWidth:
          (contact.halfWidth * Math.abs(cos) +
            contact.halfDepth * Math.abs(sin)) *
          scale,
        halfDepth:
          (contact.halfWidth * Math.abs(sin) +
            contact.halfDepth * Math.abs(cos)) *
          scale,
      };
    }
    models.set(model, fitted);
    return fitted;
  };
}
