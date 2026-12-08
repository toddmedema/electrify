import { MeshBuilder } from "./MeshBuilder";
import { PALETTE } from "./Palette";
import type { MapModel, RGB, Vec3 } from "./Types";
import { DAM_WATER_CUT, waterEdgeBlend } from "./WaterSurface";

const damTerrains = new WeakMap<MapModel, Map<number, MapModel>>();
const facingDams = new WeakMap<MapModel, Map<number, MapModel>>();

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
  const depth = ([x, , z]: Vec3) => x * sin + z * cos - DAM_WATER_CUT;
  const split = {
    ...model,
    key: `${model.key}:hydro:${bearing}`,
    parts: model.parts.flatMap((part) => {
      if (
        part.material !== "river-water" &&
        part.material !== "watershed-water"
      )
        return [part];
      const { positions, colors } = part.mesh;
      return (["reservoir-water", "river-water"] as const).flatMap(
        (material, index) => {
          const water = new MeshBuilder();
          for (let i = 0; i < positions.length; i += 9) {
            const face = [i, i + 3, i + 6].map((v): WaterVertex => ({
              point: [positions[v], positions[v + 1], positions[v + 2]],
              color: [colors[v], colors[v + 1], colors[v + 2]],
            }));
            const area = clip(face, depth, index === 0 ? -1 : 1);
            for (let j = 1; j < area.length - 1; j++)
              waterTriangle(
                water,
                area[0],
                area[j],
                area[j + 1],
                index === 0 ? 2 : 0,
              );
          }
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
