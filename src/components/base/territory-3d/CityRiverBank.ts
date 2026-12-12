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

export function clipToRiverBanks(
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

export function isDryRiverLot(bounds: GroundBounds, river: MapModel): boolean {
  const lot = groundRectangle(bounds);
  const area = (bounds.east - bounds.west) * (bounds.south - bounds.north);
  let dryArea = 0;
  for (const patch of clipToRiverBanks(lot, bounds, river)) {
    for (let i = 1; i < patch.length - 1; i++) {
      const [[x, z], [a, b], [c, d]] = [patch[0], patch[i], patch[i + 1]];
      dryArea += Math.abs((a - x) * (d - z) - (c - x) * (b - z)) / 2;
    }
  }
  return dryArea >= area - 1e-7;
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

/** Fit the whole project and its construction stages to the same dry yard. */
export function riverProjectPlacement(
  river: MapModel,
  footprint: GroundBounds,
): ((model: MapModel) => MapModel) | undefined {
  const plot = projectPlot(river);
  if (!plot || !Number.isFinite(footprint.west)) return undefined;
  const width = footprint.east - footprint.west;
  const depth = footprint.south - footprint.north;
  const scale = Math.min(
    1,
    (plot.east - plot.west - 0.012) / Math.max(width, depth),
  );
  const x =
    (plot.west + plot.east - (footprint.west + footprint.east) * scale) / 2;
  const z =
    (plot.north + plot.south - (footprint.north + footprint.south) * scale) / 2;
  const at = ([px, py, pz]: Vec3): Vec3 => [
    x + px * scale,
    py * scale,
    z + pz * scale,
  ];
  const models = new WeakMap<MapModel, MapModel>();
  return (model) => {
    const cached = models.get(model);
    if (cached) return cached;
    const fitted: MapModel = {
      ...model,
      key: `${model.key}:riverbank:${x}:${z}:${scale}`,
      footprint: model.footprint * scale + Math.max(Math.abs(x), Math.abs(z)),
      height: model.height * scale,
      parts: model.parts.map((part) => ({
        ...part,
        mesh: {
          ...part.mesh,
          positions: part.mesh.positions.map((value) => value * scale),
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
      const [centerX, , centerZ] = at([contact.x, 0, contact.z]);
      fitted.contactFootprint = {
        x: centerX,
        z: centerZ,
        halfWidth: contact.halfWidth * scale,
        halfDepth: contact.halfDepth * scale,
      };
    }
    models.set(model, fitted);
    return fitted;
  };
}
