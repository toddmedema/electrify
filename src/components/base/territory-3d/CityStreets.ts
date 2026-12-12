import { MeshBuilder } from "./MeshBuilder";
import { rgb } from "./Palette";
import {
  GROUND_HEX_CORNERS,
  GROUND_RADIUS,
  tilePosition3D,
} from "./Projection";
import type { MapModel, RGB, Vec3 } from "./Types";

type Point = readonly [x: number, z: number];
type Bounds = { west: number; east: number; north: number; south: number };

export interface CityStreetSite {
  q: number;
  r: number;
  /** City neighbors in HEX_NEIGHBORS order. */
  adjacentEdges: number;
}

const blockWidth = 0.25;
const blockDepth = tilePosition3D({ q: 0, r: 1 })[2] / 4;
const columns = [-2, -1, 0, 1, 2] as const;
const rows = [-3, -2, -1, 0, 1, 2, 3] as const;
const outerSetback = 0.063;
const avenueInterval = 5;
const asphalt = rgb("#666a6c");
const avenue = rgb("#777b7d");
const sidewalk = rgb("#88857a");

const tileBounds: Bounds = {
  west: -0.5,
  east: 0.5,
  north: -GROUND_RADIUS,
  south: GROUND_RADIUS,
};

const planes = GROUND_HEX_CORNERS.map(([ax, az], edge) => {
  const [bx, bz] = GROUND_HEX_CORNERS[(edge + 1) % 6];
  const x = bz - az;
  const z = ax - bx;
  return { x, z, distance: x * ax + z * az };
});

const edgeDistance = (edge: number, adjacentEdges: number): number =>
  planes[edge].distance -
  (adjacentEdges & (1 << edge) ? 0 : outerSetback * GROUND_RADIUS);

function clipToCity(bounds: Bounds, adjacentEdges: number): Point[] {
  let polygon: Point[] = [
    [bounds.west, bounds.north],
    [bounds.west, bounds.south],
    [bounds.east, bounds.south],
    [bounds.east, bounds.north],
  ];
  for (const [edge, plane] of planes.entries()) {
    if (!polygon.length) break;
    const limit = edgeDistance(edge, adjacentEdges);
    const distance = ([x, z]: Point) => plane.x * x + plane.z * z - limit;
    const clipped: Point[] = [];
    let a = polygon[polygon.length - 1];
    let da = distance(a);
    for (const b of polygon) {
      const db = distance(b);
      if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
        const t = da / (da - db);
        clipped.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
      if (db <= 0) clipped.push(b);
      a = b;
      da = db;
    }
    polygon = clipped;
  }
  return polygon;
}

/** Low streets and buildings can sit beneath moving blades, but the site's fixed yard stays clear. */
export function cityProjectBounds(occupant: MapModel): Bounds {
  let west = Infinity;
  let east = -Infinity;
  let north = Infinity;
  let south = -Infinity;
  for (const part of occupant.parts) {
    if (part.motion || part.castsShadow === false) continue;
    const [px, py, pz] = part.position ?? [0, 0, 0];
    const { positions } = part.mesh;
    for (let i = 0; i < positions.length; i += 3) {
      if (positions[i + 1] + py > 0.15) continue;
      const x = positions[i] + px;
      const z = positions[i + 2] + pz;
      west = Math.min(west, x);
      east = Math.max(east, x);
      north = Math.min(north, z);
      south = Math.max(south, z);
    }
  }
  return { west, east, north, south };
}

function streetPainter(
  mesh: MeshBuilder,
  adjacentEdges: number,
  occupant?: MapModel,
) {
  const footprint = occupant && cityProjectBounds(occupant);
  const margin = 0.018;
  const pad =
    footprint && footprint.west < footprint.east
      ? {
          west: footprint.west - margin,
          east: footprint.east + margin,
          north: footprint.north - margin,
          south: footprint.south + margin,
        }
      : undefined;

  return (bounds: Bounds, height: number, color: RGB) => {
    const paint = (part: Bounds) => {
      if (part.west >= part.east || part.north >= part.south) return;
      const polygon = clipToCity(part, adjacentEdges);
      const lift = ([x, z]: Point): Vec3 => [x, height, z];
      for (let i = 1; i < polygon.length - 1; i++)
        mesh.triangle(
          lift(polygon[0]),
          lift(polygon[i]),
          lift(polygon[i + 1]),
          color,
        );
    };
    if (
      !pad ||
      bounds.west >= pad.east ||
      bounds.east <= pad.west ||
      bounds.north >= pad.south ||
      bounds.south <= pad.north
    ) {
      paint(bounds);
      return;
    }
    // Four disjoint rectangles keep streets out of the facility yard.
    const west = Math.max(bounds.west, pad.west);
    const east = Math.min(bounds.east, pad.east);
    paint({ ...bounds, east: west });
    paint({ ...bounds, west: east });
    paint({ ...bounds, west, east, south: Math.min(bounds.south, pad.north) });
    paint({ ...bounds, west, east, north: Math.max(bounds.north, pad.south) });
  };
}

/** The two sides of a block cut by a hex edge can each hold a small lot. */
export const cityStreetLots: readonly Point[] = columns.flatMap((column) =>
  rows
    .slice(1, -1)
    .map(
      (row) =>
        [
          column * blockWidth -
            (Math.abs(column) === 2 ? Math.sign(column) * 0.073 : 0),
          row * blockDepth,
        ] as const,
    ),
);

export function cityLotFits(
  x: number,
  z: number,
  halfWidth: number,
  halfDepth: number,
  adjacentEdges: number,
): boolean {
  return planes.every(
    (plane, edge) =>
      plane.x * x +
        plane.z * z +
        Math.abs(plane.x) * halfWidth +
        Math.abs(plane.z) * halfDepth <
      edgeDistance(edge, adjacentEdges),
  );
}

const streetModels = new Map<number, MapModel>();
const occupiedStreetModels = new WeakMap<MapModel, Map<number, MapModel>>();
const phase = (index: number) =>
  ((index % avenueInterval) + avenueInterval) % avenueInterval;

/** The lattice repeats in board space. Only zoning at the outer urban edges clips it early. */
export function getCityStreetModel(
  { q, r, adjacentEdges }: CityStreetSite,
  occupant?: MapModel,
): MapModel {
  // Axial centers advance in whole block intervals along both of the board axes.
  const xPhase = phase(4 * q + 2 * r);
  const zPhase = phase(4 * r);
  const key =
    adjacentEdges * avenueInterval * avenueInterval +
    xPhase * avenueInterval +
    zPhase;
  const models = occupant
    ? (occupiedStreetModels.get(occupant) ?? new Map<number, MapModel>())
    : streetModels;
  if (occupant) occupiedStreetModels.set(occupant, models);
  const cached = models.get(key);
  if (cached) return cached;

  const mesh = new MeshBuilder();
  const avenues = new MeshBuilder();
  const paint = streetPainter(mesh, adjacentEdges, occupant);
  const paintAvenue = streetPainter(avenues, adjacentEdges, occupant);
  for (const column of columns) {
    for (const row of rows) {
      const x = column * blockWidth;
      const z = row * blockDepth;
      // Extend paving under the asphalt to avoid a bright turf strip between them.
      const marginX = blockWidth / 2 - 0.012;
      const marginZ = blockDepth / 2 - 0.012;
      paint(
        {
          west: x - marginX,
          east: x + marginX,
          north: z - marginZ,
          south: z + marginZ,
        },
        0.0019,
        sidewalk,
      );
    }
  }
  for (const i of columns.slice(0, -1)) {
    const major = phase(i + xPhase) === 0;
    const x = (i + 0.5) * blockWidth;
    const half = major ? 0.027 : 0.013;
    (major ? paintAvenue : paint)(
      { ...tileBounds, west: x - half, east: x + half },
      0.004,
      major ? avenue : asphalt,
    );
  }
  for (const i of rows.slice(0, -1)) {
    const major = phase(i + zPhase) === 0;
    const z = (i + 0.5) * blockDepth;
    const half = major ? 0.027 : 0.013;
    (major ? paintAvenue : paint)(
      { ...tileBounds, north: z - half, south: z + half },
      0.0044,
      major ? avenue : asphalt,
    );
  }

  const avenueMesh = avenues.build();
  const model: MapModel = {
    key: `city-streets:${key}:${occupant?.key ?? "open"}`,
    parts: [
      { mesh: mesh.build(), receivesShadow: true, castsShadow: false },
      ...(avenueMesh.positions.length
        ? [
            {
              mesh: avenueMesh,
              material: "city-avenue" as const,
              receivesShadow: true,
              castsShadow: false,
            },
          ]
        : []),
    ],
    terminals: [],
    footprint: 1,
    height: 0.0044,
  };
  models.set(key, model);
  return model;
}
