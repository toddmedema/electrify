import type { TerritoryTileView } from "../../../helpers/TerritoryMapState";
import { territoryOwnerColor } from "../TerritoryMapLayout";
import { HEX_NEIGHBORS } from "../TerritoryHexGeometry";
import { MeshBuilder } from "./MeshBuilder";
import { rgb } from "./Palette";
import {
  GROUND_HEX_CORNERS,
  GROUND_RADIUS,
  tilePosition3D,
} from "./Projection";
import type { MapInstance, MapMesh, RGB, Vec3 } from "./Types";

type BorderTile = Pick<TerritoryTileView, "tile" | "ownerKey">;
const ORIGIN: Vec3 = [0, 0, 0];
const OWNERSHIP_Y = 0.005;
const OWNER_LINE_WIDTH = 0.027;
const OWNER_GLOW_REACH = 0.135;
const SELECTION_Y = 0.012;
const DASHES = [
  [0.05, 0.42],
  [0.58, 0.95],
] as const;
// Hex vertices lie on an integer lattice in half-width and half-radius units.
// This gives both tiles at a corner exactly the same key and ground position.
const CORNER_Z_STEP = GROUND_RADIUS / 2;
const CORNERS = GROUND_HEX_CORNERS.map(
  ([x, z]) => [Math.round(x * 2), Math.round(z / CORNER_Z_STEP)] as const,
);
const INWARD_NORMALS = GROUND_HEX_CORNERS.map(([x, z], edge) => {
  const [nextX, nextZ] = GROUND_HEX_CORNERS[(edge + 1) % CORNERS.length];
  return [(z - nextZ) / GROUND_RADIUS, (nextX - x) / GROUND_RADIUS] as const;
});

interface BoundaryCorner {
  x: number;
  z: number;
  nx: number;
  nz: number;
}

function insetCorner({ x, z, nx, nz }: BoundaryCorner, offset: number): Vec3 {
  // The summed normals bisect the corner. Scale the offset so its projection
  // onto both edge normals gives the same width, at inward and outward turns.
  const miter = (2 * offset) / (nx * nx + nz * nz);
  return [x / 2 + nx * miter, OWNERSHIP_Y, z * CORNER_Z_STEP + nz * miter];
}

function selectionRibbon(
  builder: MeshBuilder,
  edge: number,
  ends: readonly [number, number],
  width: number,
  y: number,
  color: RGB,
) {
  const [x, z] = GROUND_HEX_CORNERS[edge];
  const [nextX, nextZ] = GROUND_HEX_CORNERS[(edge + 1) % 6];
  const dx = nextX - x;
  const dz = nextZ - z;
  const [nx, nz] = INWARD_NORMALS[edge];
  const outside = -width / 2;
  const inside = width / 2;
  const point = (along: number, inward: number): Vec3 => [
    x + dx * along + nx * inward,
    y,
    z + dz * along + nz * inward,
  ];
  builder.quad(
    point(ends[0], outside),
    point(ends[0], inside),
    point(ends[1], inside),
    point(ends[1], outside),
    color,
  );
}

function borderInstance(
  id: string,
  parts: MapInstance["model"]["parts"],
  footprint: number,
): MapInstance {
  return {
    id,
    position: ORIGIN,
    active: false,
    fog: 0,
    model: {
      key: id,
      parts,
      footprint,
      height: SELECTION_Y + 0.001,
      terminals: [],
    },
  };
}

/** Joined ownership outlines and their white, inward feather. */
export function buildOwnershipBorder(
  tiles: readonly BorderTile[],
  palette: Readonly<Record<string, string>>,
  peerColors: Readonly<Record<string, string>>,
  competitorIds?: readonly string[],
): MapInstance | undefined {
  const owners = new Map(
    tiles.map(({ tile, ownerKey }) => [`${tile.q},${tile.r}`, ownerKey]),
  );
  const corners = new Map<string, BoundaryCorner>();
  const edges: { start: BoundaryCorner; end: BoundaryCorner; color: RGB }[] =
    [];
  const cornerAt = (
    ownerKey: string,
    x: number,
    z: number,
    [nx, nz]: readonly [number, number],
  ) => {
    const key = `${ownerKey}:${x},${z}`;
    const corner = corners.get(key);
    if (corner) {
      corner.nx += nx;
      corner.nz += nz;
      return corner;
    }
    const next = { x, z, nx, nz };
    corners.set(key, next);
    return next;
  };
  let footprint = 0;
  for (const { tile, ownerKey } of tiles) {
    if (!ownerKey) continue;
    const { q, r } = tile;
    const variable = territoryOwnerColor(
      ownerKey,
      peerColors,
      competitorIds,
    ).slice(4, -1);
    const color = rgb(
      palette[variable] ?? palette["--territory-owner-municipal"],
    );
    for (const [edge, [dq, dr]] of HEX_NEIGHBORS.entries()) {
      const neighbor = owners.get(`${q + dq},${r + dr}`);
      if (neighbor === ownerKey) continue;
      const [x, z] = CORNERS[edge];
      const [nextX, nextZ] = CORNERS[(edge + 1) % CORNERS.length];
      const normal = INWARD_NORMALS[edge];
      edges.push({
        start: cornerAt(ownerKey, 2 * q + r + x, 3 * r + z, normal),
        end: cornerAt(ownerKey, 2 * q + r + nextX, 3 * r + nextZ, normal),
        color,
      });
    }
    const [x, , z] = tilePosition3D(tile);
    footprint = Math.max(footprint, Math.abs(x) + 1, Math.abs(z) + 1);
  }
  if (!edges.length) return undefined;

  const line = new MeshBuilder();
  const glowPositions: number[] = [];
  const glowNormals: number[] = [];
  const glowColors: number[] = [];
  for (const { start, end, color } of edges) {
    const lineStart = insetCorner(start, OWNER_LINE_WIDTH);
    const lineEnd = insetCorner(end, OWNER_LINE_WIDTH);
    line.quad(
      insetCorner(start, 0),
      lineStart,
      lineEnd,
      insetCorner(end, 0),
      color,
    );
    const glowStart = insetCorner(start, OWNER_GLOW_REACH);
    const glowEnd = insetCorner(end, OWNER_GLOW_REACH);
    for (const [point, distance] of [
      [lineStart, 0],
      [glowStart, 1],
      [glowEnd, 1],
      [lineStart, 0],
      [glowEnd, 1],
      [lineEnd, 0],
    ] as const) {
      glowPositions.push(...point);
      glowNormals.push(0, 1, 0);
      // The glow material interpolates red as distance across the band.
      glowColors.push(distance, 0, 0);
    }
  }
  const glow: MapMesh = {
    positions: new Float32Array(glowPositions),
    normals: new Float32Array(glowNormals),
    colors: new Float32Array(glowColors),
  };
  return borderInstance(
    "border:ownership",
    [
      { mesh: line.build(), material: "map-border" },
      { mesh: glow, material: "map-border-glow" },
    ],
    footprint,
  );
}

const selectionBorder = (() => {
  const mesh = new MeshBuilder();
  const backing = rgb("#17252c");
  const color = rgb("#fff8e1");
  for (let edge = 0; edge < GROUND_HEX_CORNERS.length; edge++) {
    for (const ends of DASHES) {
      selectionRibbon(mesh, edge, ends, 0.044, SELECTION_Y, backing);
      selectionRibbon(mesh, edge, ends, 0.02, SELECTION_Y + 0.001, color);
    }
  }
  return borderInstance(
    "border:selection",
    [{ mesh: mesh.build(), material: "map-border" }],
    1.2,
  );
})();

/** Move the same dashed ring without rebuilding either border mesh. */
export function buildSelectionBorder(
  tile: BorderTile["tile"],
  id = "border:selection",
): MapInstance {
  return { ...selectionBorder, id, position: tilePosition3D(tile) };
}
