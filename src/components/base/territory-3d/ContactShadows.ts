import { MeshBuilder } from "./MeshBuilder";
import { clipSurfaceFace, surfaceHeight } from "./SurfaceHeight";
import type { ContactFootprint, MapModel, ModelPart, RGB, Vec3 } from "./Types";

const LIFT = 0.0035;
const HEX_FLANK = Math.sqrt(3) / 2;
const FLAT_GROUND = () => 0;

interface Patch {
  x: number;
  z: number;
  width: number;
  depth: number;
  opacity: number;
  skew?: number;
}

export function contactShadowPart(builder: MeshBuilder): ModelPart | undefined {
  const mesh = builder.build();
  return mesh.positions.length
    ? { mesh, material: "contact-shadow" }
    : undefined;
}

export function addContactPatch(
  builder: MeshBuilder,
  patch: Patch,
  relief?: MapModel,
) {
  const { x, z, opacity, skew = 0 } = patch;
  const flank = Math.max(
    Math.abs(x),
    0.5 * Math.abs(x) + HEX_FLANK * Math.abs(z),
  );
  // Keep the penumbra inside its receiver tile so coastlines and ownership
  // outlines can continue to use the original geometry.
  const reach = patch.width + Math.abs(skew) * patch.depth;
  const extent = Math.max(reach, 0.5 * reach + HEX_FLANK * patch.depth);
  const scale = Math.min(1, (0.498 - flank) / extent);
  if (scale <= 0.12) return;
  const width = patch.width * scale,
    depth = patch.depth * scale;
  const bounds = [
    [0, x - width - Math.abs(skew) * depth, -1],
    [0, x + width + Math.abs(skew) * depth, 1],
    [2, z - depth, -1],
    [2, z + depth, 1],
  ] as const;
  const emit = (polygon: readonly Vec3[]) => {
    const uv = ([px, , pz]: Vec3): RGB => [
      (px - x - skew * (pz - z)) / width,
      (pz - z) / depth,
      opacity,
    ];
    const lift = ([px, py, pz]: Vec3): Vec3 => [px, py + LIFT, pz];
    for (let i = 1; i + 1 < polygon.length; i++) {
      const a = polygon[0],
        b = polygon[i],
        c = polygon[i + 1];
      builder.triangle(lift(a), lift(b), lift(c), uv(a), uv(b), uv(c));
    }
  };
  if (!relief) {
    emit([
      [x - width, 0, z - depth],
      [x - width, 0, z + depth],
      [x + width, 0, z + depth],
      [x + width, 0, z - depth],
    ]);
    return;
  }
  const emitClipped = (face: readonly Vec3[]) => {
    let polygon = face;
    for (const [axis, boundary, sign] of bounds) {
      polygon = clipSurfaceFace(polygon, axis, boundary, sign);
      if (polygon.length < 3) return;
    }
    emit(polygon);
  };
  // Copy each original face inside the decal. Sampling just the four corners
  // can bridge a ridge or sink into a slope.
  for (const { mesh } of relief.parts) {
    const { positions, normals } = mesh;
    for (let face = 0; face < positions.length; face += 9) {
      if (normals[face + 1] <= 0.05) continue;
      emitClipped(
        [0, 3, 6].map((offset): Vec3 => {
          const i = face + offset;
          return [positions[i], positions[i + 1], positions[i + 2]];
        }),
      );
    }
  }
}

const flatContacts = new WeakMap<MapModel, MapModel | undefined>();
const reliefContacts = new WeakMap<
  MapModel,
  WeakMap<MapModel, MapModel | undefined>
>();

export function facilityContactModel(
  structure: MapModel,
  terrain?: MapModel,
): MapModel | undefined {
  let cache = flatContacts;
  if (terrain) {
    const terrainCache = reliefContacts.get(terrain) ?? new WeakMap();
    reliefContacts.set(terrain, terrainCache);
    cache = terrainCache;
  }
  if (cache.has(structure)) return cache.get(structure);
  const raised = terrain?.parts.filter((part) => part.terrainRelief);
  const relief =
    terrain && raised?.length ? { ...terrain, parts: raised } : undefined;
  const footing =
    structure.contactFootprint ?? inferredFootprint(structure, terrain, relief);
  if (!footing) {
    cache.set(structure, undefined);
    return undefined;
  }
  const builder = new MeshBuilder();
  for (const x of footing.rowCenters ?? [footing.x])
    addContactPatch(
      builder,
      {
        x,
        z: footing.z,
        skew: footing.skew,
        width: footing.halfWidth,
        depth: footing.halfDepth,
        opacity: 0.44,
      },
      relief,
    );
  const part = contactShadowPart(builder);
  const model = part
    ? {
        key: `contact:${structure.key}`,
        parts: [part],
        terminals: [],
        footprint: structure.footprint,
        height: terrain?.height ?? 0,
      }
    : undefined;
  cache.set(structure, model);
  return model;
}

function inferredFootprint(
  structure: MapModel,
  terrain?: MapModel,
  relief?: MapModel,
): ContactFootprint | undefined {
  const sampled = new Map<string, number>();
  const ground = relief
    ? (x: number, z: number) => {
        const key = `${x.toFixed(2)},${z.toFixed(2)}`;
        const cached = sampled.get(key);
        if (cached !== undefined) return cached;
        const height = surfaceHeight(relief, x, z);
        sampled.set(key, height);
        return height;
      }
    : FLAT_GROUND;
  let west = Infinity,
    north = Infinity,
    east = -Infinity,
    south = -Infinity;
  for (const part of structure.parts) {
    if (part.motion || part.castsShadow === false) continue;
    const [ox, oy, oz] = part.position ?? [0, 0, 0];
    const { positions } = part.mesh;
    for (let i = 0; i < positions.length; i += 3) {
      const x = ox + positions[i],
        z = oz + positions[i + 2];
      const y = oy + positions[i + 1] + (terrain?.supportY ?? 0);
      if (
        y > (terrain?.height ?? 0) + 0.045 ||
        Math.abs(y - ground(x, z)) > 0.045
      )
        continue;
      west = Math.min(west, x);
      north = Math.min(north, z);
      east = Math.max(east, x);
      south = Math.max(south, z);
    }
  }
  if (west === Infinity) return undefined;
  return {
    x: (west + east) / 2,
    z: (north + south) / 2,
    halfWidth: (east - west) * 0.6 + 0.042,
    halfDepth: (south - north) * 0.6 + 0.042,
  };
}
