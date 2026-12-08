import { MeshBuilder } from "./MeshBuilder";
import { PALETTE } from "./Palette";
import { GROUND_HEX_CORNERS } from "./Projection";
import type { MapMesh, MapModel, RGB, Vec3 } from "./Types";
import {
  DAM_DOWNSTREAM_OFFSET,
  RESERVOIR_DAM_CUT,
  waterEdgeBlend,
} from "./WaterSurface";

const damTerrains = new WeakMap<MapModel, Map<number, MapModel>>();
const facingDams = new WeakMap<MapModel, Map<number, MapModel>>();
// Leave a dry margin at tile joins outside the original water mouths.
const FLOODPLAIN_LIMIT = 0.47;
const floodplainEdges = GROUND_HEX_CORNERS.map(([x, z], edge) => {
  const [nextX, nextZ] = GROUND_HEX_CORNERS[(edge + 1) % 6];
  return ([px, , pz]: Vec3) =>
    (x + nextX) * px + (z + nextZ) * pz - FLOODPLAIN_LIMIT;
});

export function damPosition([x, y, z]: Vec3, bearing: number): Vec3 {
  const angle = (bearing * Math.PI) / 6;
  return [
    x + Math.sin(angle) * DAM_DOWNSTREAM_OFFSET,
    y,
    z + Math.cos(angle) * DAM_DOWNSTREAM_OFFSET,
  ];
}

const rotateY = ([x, y, z]: Vec3, c: number, s: number): Vec3 => [
  c * x + s * z,
  y,
  -s * x + c * z,
];

export function facingDam(model: MapModel, bearing: number): MapModel {
  if (bearing === 0) return model;
  let variants = facingDams.get(model);
  if (!variants) {
    variants = new Map();
    facingDams.set(model, variants);
  }
  const cached = variants.get(bearing);
  if (cached) return cached;
  const angle = (bearing * Math.PI) / 6;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const rotated = {
    ...model,
    key: `${model.key}:flow:${bearing}`,
    parts: model.parts.map((part) => ({
      ...part,
      mesh: new MeshBuilder()
        .merge(part.mesh, [0, 0, 0], [0, angle, 0])
        .build(),
      ...(part.position && { position: rotateY(part.position, c, s) }),
      ...(part.flowAmplitude && {
        flowAmplitude: rotateY(part.flowAmplitude, c, s),
      }),
    })),
    terminals: model.terminals.map((point) => rotateY(point, c, s)),
  };
  variants.set(bearing, rotated);
  return rotated;
}

interface WaterVertex {
  point: Vec3;
  color: RGB;
}

function blend(a: Vec3, b: Vec3, t: number): Vec3 {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function interpolateVertex(
  a: WaterVertex,
  b: WaterVertex,
  t: number,
): WaterVertex {
  return {
    point: blend(a.point, b.point, t),
    color: blend(a.color, b.color, t),
  };
}

/** Clip a water triangle under the dam footprint without closing any mouths. */
function clip(
  polygon: readonly WaterVertex[],
  depth: (p: Vec3) => number,
  side: number,
) {
  const output: WaterVertex[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const da = depth(a.point);
    const db = depth(b.point);
    if (side * da >= 0) output.push(a);
    if (da * db < 0) output.push(interpolateVertex(a, b, da / (da - db)));
  }
  return output;
}

function waterTriangle(
  water: MeshBuilder,
  a: WaterVertex,
  b: WaterVertex,
  c: WaterVertex,
  subdivisions: number,
) {
  if (subdivisions === 0) {
    const tint = ({ point: [x, , z], color }: WaterVertex) =>
      blend(color, PALETTE.riverWater, waterEdgeBlend(x, z));
    water.triangle(a.point, b.point, c.point, tint(a), tint(b), tint(c));
    return;
  }
  // Keep shared sides subdivided alike. Extra interior samples let the water
  // taper back to ambient even across the broad triangles in a lake's center.
  const ab = interpolateVertex(a, b, 0.5);
  const bc = interpolateVertex(b, c, 0.5);
  const ca = interpolateVertex(c, a, 0.5);
  waterTriangle(water, a, ab, ca, subdivisions - 1);
  waterTriangle(water, ab, b, bc, subdivisions - 1);
  waterTriangle(water, ca, bc, c, subdivisions - 1);
  waterTriangle(water, ab, bc, ca, subdivisions - 1);
}

function waterFace(
  { positions, colors }: MapMesh,
  start: number,
  tint?: RGB,
): WaterVertex[] {
  return [start, start + 3, start + 6].map((i) => ({
    point: [positions[i], positions[i + 1], positions[i + 2]],
    color: tint ?? [colors[i], colors[i + 1], colors[i + 2]],
  }));
}

function addFloodplain(
  water: MeshBuilder,
  floor: MapMesh,
  depth: (point: Vec3) => number,
) {
  for (let i = 0; i < floor.positions.length; i += 9) {
    // Only the flat banks can be flooded. Below them, the original water
    // mesh still follows the channel and keeps its mouths at river level.
    if (
      floor.positions[i + 1] ||
      floor.positions[i + 4] ||
      floor.positions[i + 7]
    )
      continue;
    let face = clip(waterFace(floor, i, PALETTE.riverWater), depth, -1);
    for (const edge of floodplainEdges) face = clip(face, edge, -1);
    for (let j = 1; j < face.length - 1; j++)
      waterTriangle(water, face[0], face[j], face[j + 1], 2);
  }
}

export function hydroTerrain(model: MapModel, bearing: number): MapModel {
  let variants = damTerrains.get(model);
  if (!variants) {
    variants = new Map();
    damTerrains.set(model, variants);
  }
  const cached = variants.get(bearing);
  if (cached) return cached;
  const angle = (bearing * Math.PI) / 6;
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const depth = ([x, , z]: Vec3) => x * sin + z * cos - RESERVOIR_DAM_CUT;
  const floor = model.parts.find(
    ({ material }) => material === "freshwater-ground",
  )?.mesh;
  const split = {
    ...model,
    key: `${model.key}:hydro:${bearing}`,
    parts: model.parts.flatMap((part) => {
      if (
        part.material !== "river-water" &&
        part.material !== "watershed-water"
      )
        return [part];
      return (["reservoir-water", "river-water"] as const).flatMap(
        (material, index) => {
          const water = new MeshBuilder();
          for (let i = 0; i < part.mesh.positions.length; i += 9) {
            const area = clip(
              waterFace(part.mesh, i),
              depth,
              index === 0 ? -1 : 1,
            );
            for (let j = 1; j < area.length - 1; j++)
              waterTriangle(
                water,
                area[0],
                area[j],
                area[j + 1],
                index === 0 ? 2 : 0,
              );
          }
          if (index === 0 && floor) addFloodplain(water, floor, depth);
          const mesh = water.build();
          return mesh.positions.length
            ? [
                {
                  ...part,
                  mesh,
                  material,
                  ...(material === "reservoir-water" && {
                    reservoirBearing: angle,
                  }),
                },
              ]
            : [];
        },
      );
    }),
  };
  variants.set(bearing, split);
  return split;
}
