import { addContactPatch, contactShadowPart } from "./ContactShadows";
import {
  cityLotFits,
  cityProjectBounds,
  cityStreetLots,
  LANDMARK_INFILL_X,
} from "./CityStreets";
import { FacadeBuilder, MeshBuilder } from "./MeshBuilder";
import { rgb } from "./Palette";
import { GROUND_HEX_CORNERS } from "./Projection";
import { STRUCTURE_FINISH } from "./StructureFinishes";
import { gable, model } from "./StructureMesh";
import type {
  GraphicsQuality,
  MapLightPool,
  MapModel,
  RGB,
  Vec3,
} from "./Types";

const pavement = rgb("#8d8981");
const roofColors = [
  rgb("#9b7664"),
  rgb("#8a857d"),
  rgb("#75878e"),
  rgb("#b8aca0"),
];
const wallColors = [rgb("#d3c4ab"), rgb("#b9a38d"), rgb("#cccac0")];
const warehouseRoof = rgb("#a6a59d");
const warehouseWalls = rgb("#bcb4a4");
const courtyardGrass = rgb("#687956");
const courtyardPath = rgb("#888779");
const courtyardTrees = rgb("#4e6245");

const edgeLots = GROUND_HEX_CORNERS.map(([x, z]) => [x * 0.87, z * 0.87]);

const vacantModels = new Map<string, MapModel>();
const occupiedModels = new WeakMap<MapModel, Map<string, MapModel>>();

/** Share a few street layouts. Fixed roadside lots give large projects a separate silhouette. */
export function getCityBuildingsModel(
  {
    variant,
    adjacentEdges,
    sharedBlock,
    hasTower,
    landmark,
    river,
  }: {
    variant: number;
    adjacentEdges: number;
    sharedBlock?: "west" | "east";
    hasTower: boolean;
    landmark?: MapModel;
    river?: MapModel;
  },
  quality: GraphicsQuality = "standard",
  occupant?: MapModel,
): MapModel {
  const high = quality === "high";
  const urbanCore = adjacentEdges === 0b111111;
  const sharedVariant =
    sharedBlock === "east" ? 2 : Number(sharedBlock === "west");
  const layoutVariant = sharedVariant * 2 + Number(hasTower);
  const key = `${variant}:${quality}:${adjacentEdges}:${layoutVariant}:${river?.key ?? "land"}`;
  // Reserve landmark foundations while keeping normal city lots around them.
  const project = landmark ?? occupant;
  const models = project
    ? (occupiedModels.get(project) ?? new Map<string, MapModel>())
    : vacantModels;
  if (project) occupiedModels.set(project, models);
  const cached = models.get(key);
  if (cached) return cached;

  const builder = () =>
    high ? new MeshBuilder("open-bottom") : new FacadeBuilder();
  const body = builder();
  const paving = builder();
  const windows = new MeshBuilder();
  const contacts = new MeshBuilder();
  const lights: MapLightPool[] = [];
  const bounds = project && cityProjectBounds(project);
  const lots = occupant ? edgeLots : cityStreetLots;

  const addWalls = (
    center: Vec3,
    size: Vec3,
    color: RGB,
    flatRoof?: { y: number; size: Vec3; color: RGB },
  ) => {
    if (body instanceof FacadeBuilder) {
      const [width, thickness, depth] = flatRoof?.size ?? size;
      body.facade(
        center,
        size,
        color,
        flatRoof && [width, flatRoof.y + thickness / 2, depth],
      );
    } else
      body.withFinish(STRUCTURE_FINISH.masonry, (mesh) =>
        mesh.box(center, size, color),
      );
    if (flatRoof)
      body.box(
        [center[0], flatRoof.y, center[2]],
        flatRoof.size,
        flatRoof.color,
      );
  };

  if (sharedBlock === "east") {
    // A shallow industrial parcel occupies the center of the block on both sides.
    const x = 0.5;
    paving.box([x, 0.004, 0], [0.188, 0.008, 0.132], pavement);
    addWalls([x, 0.034, 0], [0.176, 0.052, 0.103], warehouseWalls, {
      y: 0.063,
      size: [0.18, 0.009, 0.109],
      color: warehouseRoof,
    });
    for (const offset of [-0.052, 0, 0.052]) {
      body.box([x + offset, 0.069, 0], [0.019, 0.006, 0.061], roofColors[1]);
      body.box(
        [x + offset, 0.025, 0.052],
        [0.029, 0.026, 0.003],
        roofColors[2],
      );
    }
  }

  const addBuilding = (
    x: number,
    z: number,
    index: number,
    style: number,
    width: number,
    depth: number,
    height: number,
    floors: number,
  ) => {
    const roof = roofColors[(index + 2 * variant) % roofColors.length];
    const wall = wallColors[(index + variant) % wallColors.length];
    paving.box([x, 0.003, z], [width + 0.014, 0.006, depth + 0.014], pavement);
    addWalls(
      [x, height / 2 + 0.006, z],
      [width, height, depth],
      wall,
      style === 0
        ? undefined
        : {
            y: height + 0.008,
            size: [width + 0.006, 0.008, depth + 0.006],
            color: roof,
          },
    );
    if (style === 0) {
      gable(
        body,
        [x, height + 0.006, z],
        [width + 0.006, occupant ? 0.012 : 0.034, depth + 0.006],
        roof,
      );
    } else {
      if (style === 1 && !occupant && floors > 1)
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

    const front = z + depth / 2 + 0.001;
    for (let floor = 0; floor < floors; floor++) {
      const y = ((floor + 0.58) * height) / floors;
      const pane = width * 0.13;
      const threshold = (((floor + index * 3 + variant) % 7) + 1) / 8;
      // The shader uses green to tone down small buildings and vary their lit windows.
      const dim =
        (floors === 1 ? 0.4 : 0.19) +
        ((index * 5 + floor * 3 + variant) % 4) * 0.055;
      const color = [threshold, dim, 0] as const;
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
      if (floors > 1) lights.push([[x, 0.009, front], width, depth / 2, 0.32]);
    }
  };

  // Give full-width buildings priority. Shifted outer lots share a block
  // with the inner column and only fit where its building was omitted.
  const occupiedRows = new Set<string>();
  const buildLot = ([lotX, z]: readonly number[], index: number) => {
    const infill = landmark && Math.abs(lotX) > 0.4;
    const x = infill ? Math.sign(lotX) * LANDMARK_INFILL_X : lotX;
    if (hasTower && x === 0 && z === 0) return;
    // Reserve higher silhouettes for a few blocks and leave small greens between them.
    const districtCenter =
      !occupant &&
      (urbanCore ? variant !== 0 : variant === 3) &&
      index === (variant % 2 ? 8 : 13);
    const tower = urbanCore && !occupant && variant === 3 && index === 18;
    const courtyard =
      !bounds &&
      ((variant === 0 && adjacentEdges !== 0 && index === 6) ||
        (variant === 2 && urbanCore && index === 18)) &&
      cityLotFits(x, z, 0.085, 0.071, adjacentEdges, river);
    if (!occupant) {
      if (
        z === 0 &&
        ((x < -0.4 && sharedBlock === "west") ||
          (x > 0.4 && sharedBlock === "east"))
      )
        return;
      if (
        !landmark &&
        !urbanCore &&
        (index + variant) % 4 === 0 &&
        !districtCenter &&
        !courtyard
      )
        return;
    }
    if (courtyard) {
      paving.box([x, 0.003, z], [0.16, 0.006, 0.132], courtyardGrass);
      paving.box([x, 0.006, z], [0.016, 0.002, 0.132], courtyardPath);
      for (const [dx, dz] of [
        [-0.051, -0.019],
        [0.038, 0.029],
      ])
        body.box(
          [x + dx, 0.014, z + dz],
          [0.037, 0.018, 0.035],
          courtyardTrees,
        );
      return;
    }
    const style = (index * 2 + variant) % 3;
    const paired =
      !project &&
      !districtCenter &&
      !tower &&
      !river &&
      style === 0 &&
      Math.abs(x) < 0.4 &&
      (index + variant) % 2 === 0;
    const buildingStyle = districtCenter || tower ? 1 : style;
    const width =
      occupant || infill
        ? 0.047
        : paired
          ? 0.058
          : [0.082, 0.118, 0.106][buildingStyle];
    const depth = occupant ? 0.049 : [0.095, 0.114, 0.118][buildingStyle];
    const lotScale = river ? 0.8 : 1;
    const height = occupant
      ? [0.022, 0.03, 0.027][buildingStyle]
      : tower
        ? 0.164
        : districtCenter
          ? 0.12
          : [0.044, 0.064, 0.068][buildingStyle] +
            ((index + variant) % 3) * 0.006;
    const halfWidth = (width * lotScale) / 2 + (paired ? 0.043 : 0);
    if (
      (!occupant || river) &&
      !cityLotFits(
        x,
        z,
        halfWidth + 0.01,
        (depth * lotScale) / 2 + 0.01,
        adjacentEdges,
        river,
      )
    )
      return;
    const gap = 0.018;
    if (
      bounds &&
      x + halfWidth + gap > bounds.west &&
      x - halfWidth - gap < bounds.east &&
      z + depth / 2 + gap > bounds.north &&
      z - depth / 2 - gap < bounds.south
    )
      return;

    if (landmark) {
      const block = Math.sign(x) + ":" + z;
      if (infill && occupiedRows.has(block)) return;
      if (x !== 0) occupiedRows.add(block);
    }
    const floors = tower ? 4 : districtCenter ? 2 : 1;
    if (paired) {
      addBuilding(
        x - 0.043,
        z,
        index,
        buildingStyle,
        width,
        depth,
        height,
        floors,
      );
      addBuilding(
        x + 0.043,
        z + 0.009,
        index + 1,
        buildingStyle,
        width,
        depth - 0.013,
        height - 0.009,
        floors,
      );
    } else {
      addBuilding(
        x,
        z,
        index,
        buildingStyle,
        width * lotScale,
        depth * lotScale,
        height,
        floors,
      );
    }
  };
  lots.forEach((lot, index) => {
    if (!landmark || Math.abs(lot[0]) <= 0.4) buildLot(lot, index);
  });
  if (landmark)
    lots.forEach((lot, index) => {
      if (Math.abs(lot[0]) > 0.4) buildLot(lot, index);
    });

  const shadow = high ? contactShadowPart(contacts) : undefined;
  const lotsMesh = paving.build();
  const result = model(
    `city-buildings:${key}:${project?.key ?? "open"}`,
    body,
    [],
    [
      ...(lotsMesh.positions.length
        ? [{ mesh: lotsMesh, castsShadow: false }]
        : []),
      { mesh: windows.build(), material: "city-window", castsShadow: false },
      ...(shadow ? [shadow] : []),
    ],
  );
  if (lights.length) result.nightLights = { source: "city", pools: lights };
  models.set(key, result);
  return result;
}
