import { addContactPatch, contactShadowPart } from "./ContactShadows";
import { MeshBuilder } from "./MeshBuilder";
import { rgb } from "./Palette";
import { GROUND_HEX_CORNERS } from "./Projection";
import { STRUCTURE_FINISH } from "./StructureFinishes";
import { gable, model } from "./StructureMesh";
import type { GraphicsQuality, MapLightPool, MapModel } from "./Types";

const pavement = rgb("#8d8981");
const asphalt = rgb("#686c6d");
const roofColors = [rgb("#826c61"), rgb("#7b8a83"), rgb("#667981")];
const wallColors = [rgb("#d3c4ab"), rgb("#b9a38d"), rgb("#cccac0")];

const boulevardLots = [
  [-0.27, -0.17],
  [-0.13, -0.17],
  [0.13, -0.17],
  [0.27, -0.17],
  [-0.27, 0.16],
  [-0.13, 0.16],
  [0.13, 0.16],
  [0.27, 0.16],
] as const;

const courtyardLots = [
  [-0.28, -0.08],
  [-0.21, -0.25],
  [0.01, -0.23],
  [0.25, -0.19],
  [-0.2, 0.13],
  [-0.04, 0.25],
  [0.2, 0.1],
  [0.26, 0.24],
] as const;

const edgeLots = GROUND_HEX_CORNERS.map(([x, z]) => [x * 0.87, z * 0.87]);

// Low roadside buildings can sit beneath a turbine's moving blades. The yard,
// terminals and the rest of the fixed structure still need a clear pad.
function groundBounds(occupant: MapModel) {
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

const vacantModels = new Map<number, MapModel>();
const occupiedModels = new WeakMap<MapModel, Map<number, MapModel>>();

/** Share a few street layouts. Fixed roadside lots give large projects a separate silhouette. */
export function getCityBuildingsModel(
  variant: number,
  quality: GraphicsQuality = "standard",
  occupant?: MapModel,
  urbanCore = false,
): MapModel {
  const high = quality === "high";
  const key = variant * 4 + 2 * Number(high) + Number(urbanCore);
  const models = occupant
    ? (occupiedModels.get(occupant) ?? new Map<number, MapModel>())
    : vacantModels;
  if (occupant) occupiedModels.set(occupant, models);
  const cached = models.get(key);
  if (cached) return cached;

  const body = new MeshBuilder();
  const windows = new MeshBuilder();
  const contacts = new MeshBuilder();
  const lights: MapLightPool[] = [];
  const bounds = occupant && groundBounds(occupant);
  const boulevard = (variant & 1) === 0;
  const mirrored = (variant & 2) !== 0;
  const lots = occupant ? edgeLots : boulevard ? boulevardLots : courtyardLots;
  if (!occupant) {
    body.box([0, 0.002, 0], [0.69, 0.004, boulevard ? 0.058 : 0.039], asphalt);
    if (boulevard) body.box([0, 0.003, 0], [0.039, 0.006, 0.59], asphalt);
  }

  lots.forEach(([lotX, z], index) => {
    if (!occupant && !urbanCore && (index + variant) % 4 === 0) return;
    const x = !occupant && mirrored ? -lotX : lotX;
    const style = (index * 2 + variant) % 3;
    const width = occupant ? 0.047 : [0.082, 0.108, 0.095][style];
    const depth = occupant ? 0.049 : [0.085, 0.104, 0.112][style];
    const height = occupant
      ? [0.041, 0.06, 0.05][style]
      : urbanCore
        ? [0.077, 0.18 + (variant % 3) * 0.024, 0.122][style]
        : [0.058, 0.14, 0.087][style];
    const gap = 0.018;
    if (
      bounds &&
      x + width / 2 + gap > bounds.west &&
      x - width / 2 - gap < bounds.east &&
      z + depth / 2 + gap > bounds.north &&
      z - depth / 2 - gap < bounds.south
    )
      return;

    const roof = roofColors[(index + 2 * variant) % roofColors.length];
    const wall = wallColors[(index + variant) % wallColors.length];
    body.box([x, 0.003, z], [width + 0.014, 0.006, depth + 0.014], pavement);
    body.withFinish(high ? STRUCTURE_FINISH.masonry : undefined, (mesh) => {
      mesh.box([x, height / 2 + 0.006, z], [width, height, depth], wall);
    });
    if (style === 0) {
      gable(
        body,
        [x, height + 0.006, z],
        [width + 0.006, occupant ? 0.018 : 0.034, depth + 0.006],
        roof,
      );
    } else {
      body.box(
        [x, height + 0.008, z],
        [width + 0.006, 0.008, depth + 0.006],
        roof,
      );
      if (style === 1 && !occupant)
        body.box(
          [x, height + 0.026, z],
          [width * 0.62, 0.034, depth * 0.62],
          roof,
        );
      if (style === 2)
        body.box(
          [x, height * 0.52, z + depth / 2 + 0.002],
          [width, 0.009, 0.009],
          roof,
        );
    }

    const floors = occupant ? 1 : [1, urbanCore ? 4 : 2, 2][style];
    const front = z + depth / 2 + 0.001;
    for (let floor = 0; floor < floors; floor++) {
      const y = ((floor + 0.58) * height) / floors;
      const pane = width * 0.13;
      const threshold = (((floor + index * 3 + variant) % 7) + 1) / 8;
      const color = [threshold, 0, 0] as const;
      for (const offset of [-width / 4, width / 4]) {
        windows.quad(
          [x + offset - pane, y - pane, front],
          [x + offset + pane, y - pane, front],
          [x + offset + pane, y + pane, front],
          [x + offset - pane, y + pane, front],
          color,
        );
      }
    }
    if (high) {
      addContactPatch(contacts, {
        x,
        z,
        width: width / 2 + 0.01,
        depth: depth / 2 + 0.01,
        opacity: 0.32,
      });
      lights.push([[x, 0.009, front], width, depth / 2, occupant ? 0.25 : 0.4]);
    }
  });

  const shadow = high ? contactShadowPart(contacts) : undefined;
  const result = model(
    `city-buildings:${variant}:${quality}:${occupant?.key ?? (urbanCore ? "core" : "edge")}`,
    body,
    [],
    [
      { mesh: windows.build(), material: "city-window", castsShadow: false },
      ...(shadow ? [shadow] : []),
    ],
  );
  if (lights.length) result.nightLights = { source: "city", pools: lights };
  models.set(key, result);
  return result;
}
