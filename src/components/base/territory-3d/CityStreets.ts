import {
  clipGroundPolygon,
  clipToRiverBanks,
  groundPlane,
  groundRectangle,
  isDryRiverLot,
  type GroundBounds as Bounds,
  type GroundPoint as Point,
} from "./CityRiverBank";
import { MeshBuilder } from "./MeshBuilder";
import { rgb } from "./Palette";
import {
  GROUND_HEX_CORNERS,
  GROUND_RADIUS,
  tilePosition3D,
} from "./Projection";
import type { MapModel, RGB, Vec3 } from "./Types";

export interface CityStreetSite {
  q: number;
  r: number;
  /** City neighbors in HEX_NEIGHBORS order. */
  adjacentEdges: number;
  river?: MapModel;
}

const blockWidth = 0.25;
// Keep one block either side of center for the landmark. Narrow buildings
// fill the space before the outermost north-south street at 1.5 blocks.
export const LANDMARK_PARCEL_RADIUS = blockWidth;
export const LANDMARK_INFILL_X = blockWidth * 1.25;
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

const planes = GROUND_HEX_CORNERS.map((corner, edge) =>
  groundPlane(corner, GROUND_HEX_CORNERS[(edge + 1) % 6]),
);

function cityPlanes(adjacentEdges: number) {
  return planes.map((plane, edge) => ({
    ...plane,
    distance:
      plane.distance -
      (adjacentEdges & (1 << edge) ? 0 : outerSetback * GROUND_RADIUS),
  }));
}

/** Full blocks continue across shared edges. Along open land, leave a staggered row of
 * smaller paved lots set back from the diagonal boundary. */
function featheredPavement(
  x: number,
  z: number,
  halfWidth: number,
  halfDepth: number,
  adjacentEdges: number,
  variation: number,
): Bounds | undefined {
  let ratio = 1;
  let joinsNextBlock = false;
  for (const [edge, plane] of planes.entries()) {
    const halfSpan =
      Math.abs(plane.x) * halfWidth + Math.abs(plane.z) * halfDepth;
    const clearance = plane.distance - plane.x * x - plane.z * z;
    if (adjacentEdges & (1 << edge)) {
      if (clearance <= halfSpan + 1e-8) joinsNextBlock = true;
    } else {
      ratio = Math.min(ratio, (clearance - 0.095 * GROUND_RADIUS) / halfSpan);
    }
  }
  if (!joinsNextBlock && ratio < 1) {
    if (ratio < 0.34) return undefined;
    // Rectangles step down independently at different block frontages.
    halfWidth *= ratio * (0.82 + 0.03 * variation);
    halfDepth *= ratio * (0.9 + 0.02 * (4 - variation));
  }
  return {
    west: x - halfWidth,
    east: x + halfWidth,
    north: z - halfDepth,
    south: z + halfDepth,
  };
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
  river?: MapModel,
) {
  const edgePlanes = cityPlanes(adjacentEdges);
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
      const polygon = clipGroundPolygon(groundRectangle(part), edgePlanes);
      const patches = river
        ? clipToRiverBanks(polygon, part, river)
        : [polygon];
      const lift = ([x, z]: Point): Vec3 => [x, height, z];
      for (const patch of patches)
        for (let i = 1; i < patch.length - 1; i++)
          mesh.triangle(
            lift(patch[0]),
            lift(patch[i]),
            lift(patch[i + 1]),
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
  river?: MapModel,
): boolean {
  const fits = planes.every(
    (plane, edge) =>
      plane.x * x +
        plane.z * z +
        Math.abs(plane.x) * halfWidth +
        Math.abs(plane.z) * halfDepth <
      plane.distance -
        (adjacentEdges & (1 << edge) ? 0 : outerSetback * GROUND_RADIUS),
  );
  return (
    fits &&
    (!river ||
      isDryRiverLot(
        {
          west: x - halfWidth,
          east: x + halfWidth,
          north: z - halfDepth,
          south: z + halfDepth,
        },
        river,
      ))
  );
}

const streetModels = new Map<string, MapModel>();
const occupiedStreetModels = new WeakMap<MapModel, Map<string, MapModel>>();
const phase = (index: number) =>
  ((index % avenueInterval) + avenueInterval) % avenueInterval;

/** The lattice repeats in board space. Only zoning at the outer urban edges clips it early. */
export function getCityStreetModel(
  { q, r, adjacentEdges, river }: CityStreetSite,
  occupant?: MapModel,
): MapModel {
  // Axial centers advance in whole block intervals along both of the board axes.
  const xPhase = phase(4 * q + 2 * r);
  const zPhase = phase(4 * r);
  const key = `${adjacentEdges}:${xPhase}:${zPhase}:${river?.key ?? "land"}`;
  const models = occupant
    ? (occupiedStreetModels.get(occupant) ?? new Map<string, MapModel>())
    : streetModels;
  if (occupant) occupiedStreetModels.set(occupant, models);
  const cached = models.get(key);
  if (cached) return cached;

  const mesh = new MeshBuilder();
  const avenues = new MeshBuilder();
  const paint = streetPainter(mesh, adjacentEdges, occupant, river);
  const paintAvenue = streetPainter(avenues, adjacentEdges, occupant, river);
  for (const column of columns) {
    for (const row of rows) {
      const x = column * blockWidth;
      const z = row * blockDepth;
      // Extend paving under the asphalt to avoid a bright turf strip between them.
      const marginX = blockWidth / 2 - 0.012;
      const marginZ = blockDepth / 2 - 0.012;
      const lot = featheredPavement(
        x,
        z,
        marginX,
        marginZ,
        adjacentEdges,
        phase(column + row * 2 + xPhase + zPhase),
      );
      if (lot) paint(lot, 0.0019, sidewalk);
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
