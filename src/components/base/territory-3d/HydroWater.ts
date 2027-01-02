import { damChannel } from "./TerrainModels";
import { MeshBuilder } from "./MeshBuilder";
import { GROUND_PALETTES, PALETTE } from "./Palette";
import type { RegionalGroundClimate } from "../../../data/RegionalGeography";
import { GROUND_HEX_CORNERS } from "./Projection";
import type { MapMesh, MapModel, ModelPart, RGB, Vec3 } from "./Types";
import {
  DAM_DOWNSTREAM_OFFSET,
  MAP_DAM_SCALE,
  MAP_DAM_HEIGHT_SCALE,
  RESERVOIR_DAM_CUT,
  RESERVOIR_FULL_HEIGHT,
  WATERSHED_BANK_DEPTH,
  WATERSHED_LEVEL_OFFSETS,
  reservoirLift,
  waterEdgeBlend,
} from "./WaterSurface";

const damTerrains = new WeakMap<MapModel, Map<string, MapModel>>();
const lakeReservoirs = new WeakMap<MapModel, MapModel>();
const damScale: Vec3 = [MAP_DAM_SCALE, MAP_DAM_HEIGHT_SCALE, MAP_DAM_SCALE];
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
    y + WATERSHED_BANK_DEPTH * (1 - MAP_DAM_HEIGHT_SCALE),
    z + Math.cos(angle) * DAM_DOWNSTREAM_OFFSET,
  ];
}

const fitDamPoint = ([x, y, z]: Vec3, c: number, s: number): Vec3 => [
  MAP_DAM_SCALE * (c * x + s * z),
  MAP_DAM_HEIGHT_SCALE * y,
  MAP_DAM_SCALE * (-s * x + c * z),
];

export function facingDam(model: MapModel, bearing: number): MapModel {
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
    footprint: model.footprint * MAP_DAM_SCALE,
    height: model.height * MAP_DAM_HEIGHT_SCALE,
    parts: model.parts.map((part) => ({
      ...part,
      mesh: new MeshBuilder()
        .merge(part.mesh, [0, 0, 0], [0, angle, 0], damScale)
        .build(),
      ...(part.material === "spillway-water" && { spillwayBearing: angle }),
      ...(part.position && { position: fitDamPoint(part.position, c, s) }),
      ...(part.flowAmplitude && {
        flowAmplitude: fitDamPoint(part.flowAmplitude, c, s),
      }),
    })),
    terminals: model.terminals.map((point) => fitDamPoint(point, c, s)),
  };
  variants.set(bearing, rotated);
  return rotated;
}

interface Vertex {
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

function interpolateVertex(a: Vertex, b: Vertex, t: number): Vertex {
  return {
    point: blend(a.point, b.point, t),
    color: blend(a.color, b.color, t),
  };
}

function clip(
  polygon: readonly Vertex[],
  depth: (p: Vec3) => number,
  side: number,
) {
  const output: Vertex[] = [];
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

function subdivide(
  emit: (a: Vertex, b: Vertex, c: Vertex) => void,
  a: Vertex,
  b: Vertex,
  c: Vertex,
  subdivisions: number,
) {
  if (subdivisions === 0) {
    emit(a, b, c);
    return;
  }
  const ab = interpolateVertex(a, b, 0.5);
  const bc = interpolateVertex(b, c, 0.5);
  const ca = interpolateVertex(c, a, 0.5);
  subdivide(emit, a, ab, ca, subdivisions - 1);
  subdivide(emit, ab, b, bc, subdivisions - 1);
  subdivide(emit, ca, bc, c, subdivisions - 1);
  subdivide(emit, ab, bc, ca, subdivisions - 1);
}

function faceVertices(
  { positions, colors }: MapMesh,
  start: number,
  tint?: RGB,
): Vertex[] {
  return [start, start + 3, start + 6].map((i) => ({
    point: [positions[i], positions[i + 1], positions[i + 2]],
    color: tint ?? [colors[i], colors[i + 1], colors[i + 2]],
  }));
}

function waterEmitter(mesh: MeshBuilder) {
  const tint = ({ point: [x, , z], color }: Vertex) =>
    blend(color, PALETTE.riverWater, waterEdgeBlend(x, z));
  return (a: Vertex, b: Vertex, c: Vertex) =>
    mesh.triangle(a.point, b.point, c.point, tint(a), tint(b), tint(c));
}

function smoothstep(start: number, end: number, value: number) {
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

/** Grade the upstream ground into the high-water footprint at every storage level. */
function carveReservoir(
  floor: MapMesh,
  angle: number,
  depth: (point: Vec3) => number,
) {
  const ground = new MeshBuilder();
  const carve = ({ point, color }: Vertex): Vertex => {
    const [x, y, z] = point;
    const upstream = smoothstep(0, 0.065, -depth(point));
    const shore = reservoirLift(x, z, 1, angle);
    const grade = smoothstep(0.16, 0.92, shore);
    const bed = Math.min(y, WATERSHED_BANK_DEPTH * grade * grade);
    const sediment = blend(PALETTE.lakeSilt, PALETTE.lakeMud, grade);
    return {
      point: [x, y + (bed - y) * upstream, z],
      color: blend(color, sediment, upstream * grade),
    };
  };
  const emit = (a: Vertex, b: Vertex, c: Vertex) => {
    const [aa, bb, cc] = [carve(a), carve(b), carve(c)];
    ground.triangle(aa.point, bb.point, cc.point, aa.color, bb.color, cc.color);
  };
  for (let i = 0; i < floor.positions.length; i += 9) {
    const [a, b, c] = faceVertices(floor, i);
    // Keep the base and boundary of the tile, and leave the tailwater untouched.
    if (
      floor.normals[i + 1] <= 0 ||
      [a, b, c].every(({ point }) => depth(point) >= 0)
    ) {
      ground.triangle(a.point, b.point, c.point, a.color, b.color, c.color);
    } else {
      subdivide(emit, a, b, c, 2);
    }
  }
  return ground.build();
}

function addFloodplain(
  emit: (a: Vertex, b: Vertex, c: Vertex) => void,
  floor: MapMesh,
  depth: (point: Vec3) => number,
) {
  for (let i = 0; i < floor.positions.length; i += 9) {
    // Fill over the original banks as well as the original channel. The
    // carved ground clips the water to the new shoreline as it rises.
    if (
      floor.positions[i + 1] ||
      floor.positions[i + 4] ||
      floor.positions[i + 7]
    )
      continue;
    let face = clip(faceVertices(floor, i, PALETTE.riverWater), depth, -1);
    for (const edge of floodplainEdges) face = clip(face, edge, -1);
    for (let j = 1; j < face.length - 1; j++)
      subdivide(emit, face[0], face[j], face[j + 1], 2);
  }
}

function isFreshWaterSurface(part: ModelPart) {
  return part.material === "river-water" || part.material === "watershed-water";
}

function sharedWaterSurface(part: ModelPart): ModelPart {
  return {
    ...part,
    material: "watershed-water",
    waterLevelRange: WATERSHED_LEVEL_OFFSETS,
  };
}

export function lakeReservoirTerrain(model: MapModel): MapModel {
  const cached = lakeReservoirs.get(model);
  if (cached) return cached;
  const reservoir = {
    ...model,
    key: `${model.key}:reservoir`,
    parts: model.parts.map((part) =>
      isFreshWaterSurface(part) ? sharedWaterSurface(part) : part,
    ),
  };
  lakeReservoirs.set(model, reservoir);
  return reservoir;
}

interface DamBanks {
  lakeEdges: number;
  waterMask: number;
  widths?: number;
  bankMask?: number;
  climate?: RegionalGroundClimate;
}

/** Fill from each abutment out to its bank edge. A retained tributary opens
 * at mid-edge, so its bank connects to the dry shoulder beyond the mouth. */
function damBanks(
  bearing: number,
  sharedReservoir: boolean,
  banks: DamBanks,
): ModelPart {
  const mesh = new MeshBuilder();
  const turf = GROUND_PALETTES[banks.climate ?? "temperate"].turf;
  const angle = (bearing * Math.PI) / 6;
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const outlet = ((5 - bearing) / 2 + 6) % 6;
  const cut = RESERVOIR_DAM_CUT;
  const height = sharedReservoir ? 0.013 : RESERVOIR_FULL_HEIGHT + 0.01;
  const channelHalfWidth = 0.16;
  const downstream = ([x, , z]: Vec3) => x * sin + z * cos;
  const edgePoint = ([x, z]: readonly [number, number]): Vec3 => [x, 0.002, z];
  const rim = (across: number, along: number): Vec3 => [
    cos * across + sin * along,
    height,
    -sin * across + cos * along,
  ];
  const top = (a: Vec3, b: Vec3, c: Vec3) => {
    const upward =
      (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    mesh.triangle(a, upward > 0 ? b : c, upward > 0 ? c : b, turf);
  };
  const bankMask =
    banks.bankMask ?? (1 << ((outlet + 5) % 6)) | (1 << ((outlet + 1) % 6));
  for (const [edge] of GROUND_HEX_CORNERS.entries()) {
    if (!(bankMask & (1 << edge))) continue;
    const corners = [
      edgePoint(GROUND_HEX_CORNERS[edge]),
      edgePoint(GROUND_HEX_CORNERS[(edge + 1) % 6]),
    ].sort((a, b) => downstream(a) - downstream(b));
    const [back, front] = corners;
    const anchor =
      banks.waterMask & (1 << edge) ? blend(back, front, 0.9) : back;
    const side = Math.sign(front[0] * cos - front[2] * sin);
    const innerBack = rim(side * channelHalfWidth, cut - 0.09);
    const innerFront = rim(side * channelHalfWidth, cut + 0.065);
    top(anchor, front, innerFront);
    top(anchor, innerFront, innerBack);
    const lower = ([x, , z]: Vec3): Vec3 => [x, WATERSHED_BANK_DEPTH, z];
    // The cut under the wall has solid banks all the way to the channel bed.
    const [a, b] = side > 0 ? [innerBack, innerFront] : [innerFront, innerBack];
    mesh.quad(a, b, lower(b), lower(a), PALETTE.lakeSilt);
    mesh.quad(
      anchor,
      innerBack,
      lower(innerBack),
      lower(anchor),
      PALETTE.lakeSilt,
    );
    mesh.quad(
      innerFront,
      front,
      lower(front),
      lower(innerFront),
      PALETTE.lakeSilt,
    );
  }
  return {
    mesh: mesh.build(),
    material: "freshwater-ground",
    receivesShadow: true,
  };
}

export function hydroTerrain(
  model: MapModel,
  bearing: number,
  sharedReservoir = false,
  banks?: DamBanks,
): MapModel {
  let variants = damTerrains.get(model);
  if (!variants) {
    variants = new Map();
    damTerrains.set(model, variants);
  }
  const bankKey = banks
    ? `:banks:${banks.widths ?? 0}:${banks.bankMask}:${banks.lakeEdges}:${banks.waterMask}:${banks.climate ?? "temperate"}`
    : "";
  const key = `${model.key}:hydro:${bearing}${sharedReservoir ? ":lake" : ""}${bankKey}`;
  const cached = variants.get(key);
  if (cached) return cached;
  const angle = (bearing * Math.PI) / 6;
  const outlet = ((5 - bearing) / 2 + 6) % 6;
  if (banks?.waterMask) {
    const { ground, pool, tail } = damChannel(
      GROUND_PALETTES[banks.climate ?? "temperate"].turf,
      banks.waterMask,
      banks.lakeEdges,
      outlet,
      sharedReservoir,
      banks.widths,
    );
    const water = new MeshBuilder();
    if (!sharedReservoir) {
      const emit = waterEmitter(water);
      for (let i = 0; i < pool.positions.length; i += 9) {
        const [a, b, c] = faceVertices(pool, i);
        subdivide(emit, a, b, c, 2);
      }
    }
    const surface = { castsShadow: false, receivesShadow: true };
    const channel: MapModel = {
      ...model,
      key,
      parts: [
        { ...surface, mesh: ground, material: "freshwater-ground" },
        sharedReservoir
          ? sharedWaterSurface({ ...surface, mesh: pool })
          : {
              ...surface,
              mesh: water.build(),
              material: "reservoir-water",
              reservoirBearing: angle,
            },
        {
          ...surface,
          mesh: tail,
          material: "river-water",
          spillwayBearing: angle,
        },
      ],
    };
    variants.set(key, channel);
    return channel;
  }
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const depth = ([x, , z]: Vec3) => x * sin + z * cos - RESERVOIR_DAM_CUT;
  const floor = model.parts.find(
    ({ material }) => material === "freshwater-ground",
  )?.mesh;
  const split = {
    ...model,
    key,
    parts: model.parts.flatMap((part) => {
      if (
        !sharedReservoir &&
        (part.material === "freshwater-ground" || part.terrainRelief)
      )
        return [{ ...part, mesh: carveReservoir(part.mesh, angle, depth) }];
      if (!isFreshWaterSurface(part)) return [part];
      return (["reservoir-water", "river-water"] as const).flatMap(
        (material, index) => {
          const water = new MeshBuilder();
          const plane = sharedReservoir && index === 0;
          // Preserve the lake palette on both sides of the split. Only the
          // upstream vertices move to the reservoir's flat water plane.
          const point = ({ point }: Vertex): Vec3 =>
            plane ? [point[0], 0, point[2]] : point;
          const emit = sharedReservoir
            ? (a: Vertex, b: Vertex, c: Vertex) =>
                water.triangle(
                  point(a),
                  point(b),
                  point(c),
                  a.color,
                  b.color,
                  c.color,
                )
            : waterEmitter(water);
          for (let i = 0; i < part.mesh.positions.length; i += 9) {
            const area = clip(
              faceVertices(part.mesh, i),
              depth,
              index === 0 ? -1 : 1,
            );
            for (let j = 1; j < area.length - 1; j++)
              subdivide(
                emit,
                area[0],
                area[j],
                area[j + 1],
                index === 0 && !plane ? 2 : 0,
              );
          }
          if (index === 0 && !plane && floor) addFloodplain(emit, floor, depth);
          const mesh = water.build();
          if (!mesh.positions.length) return [];
          return plane
            ? [sharedWaterSurface({ ...part, mesh })]
            : [
                {
                  ...part,
                  mesh,
                  material,
                  ...(material === "reservoir-water"
                    ? { reservoirBearing: angle }
                    : { spillwayBearing: angle }),
                },
              ];
        },
      );
    }),
  };
  if (banks) split.parts.push(damBanks(bearing, sharedReservoir, banks));
  variants.set(key, split);
  return split;
}
