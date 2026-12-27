import type { CitySizeType } from "../../../Types";
import type { CityGrowthSector } from "../../../helpers/CityDemand";
import {
  cottageDetails,
  exhaustDetails,
  facadeBand,
  roofEquipment,
  seamedRoof,
  solarModules,
  trackerGlassColor,
  transformerDetails,
  windNacelle,
  spillwayCoping,
} from "./HighQualityStructureDetails";
import {
  biomassConstruction,
  enhancedGeothermalConstruction,
  gasCombinedCycleConstruction,
} from "./IndustrialConstructionModels";
import { FacadeBuilder, MeshBuilder } from "./MeshBuilder";
import { PALETTE as P, rgb } from "./Palette";
import { STRUCTURE_FINISH, type StructureFinish } from "./StructureFinishes";
import {
  base,
  edgeTerminals,
  facilityModel,
  feederPosts,
  gable,
  model,
  windows,
  type FacilityStructureKind,
} from "./StructureMesh";
import { surfaceClearance, surfaceHeight } from "./SurfaceHeight";
import { DAM_WATER_CUT, WATERSHED_BANK_DEPTH } from "./WaterSurface";
import type {
  ContactFootprint,
  FacilityConstructionStage,
  FacilitySize,
  MapMesh,
  MapModel,
  ModelPart,
  RGB,
  StructureKind,
  Vec3,
} from "./Types";

const models = new Map<string, MapModel>();
const fittedModels = new WeakMap<MapModel, Map<string, MapModel>>();
const TAU = Math.PI * 2;
const steamMesh = new MeshBuilder()
  .cylinder([0, -0.016, 0], 0.024, 0.034, 0.035, P.smoke, 6)
  .cylinder([0.015, 0.006, -0.005], 0.025, 0.018, 0.03, P.smoke, 5)
  .build();

function steam(position: Vec3, phaseOffset = 0): ModelPart {
  return {
    mesh: steamMesh,
    position,
    motion: "steam",
    phaseOffset,
    hideWhenInactive: true,
    castsShadow: false,
  };
}

function effect(
  mesh: MapMesh,
  motion: "flow" | "pulse",
  position?: Vec3,
): ModelPart {
  return { mesh, position, motion, hideWhenInactive: true, castsShadow: false };
}

/** Posts on the finished yard edge. Construction copies those positions. */
function yardConnections(
  mesh: MeshBuilder,
  kind: FacilityStructureKind,
  size: FacilitySize,
  stage: FacilityConstructionStage | undefined,
  y = 0.036,
  bottom = 0,
): readonly Vec3[] {
  if (stage !== undefined && stage !== 3) return [];
  const terminals =
    stage === 3
      ? getStructureModel(kind, [], size).terminals
      : edgeTerminals(mesh, y);
  return feederPosts(mesh, terminals, bottom);
}

type CityPane = [Vec3, Vec3, Vec3, Vec3];
type AddCityWindow = (...corners: CityPane) => void;

function cityWindows(
  window: AddCityWindow,
  x: number,
  y: number,
  z: number,
  width: number,
  depth: number,
): void {
  const pane = width / 5,
    low = y - 0.014,
    high = y + 0.014,
    front = z + depth / 2 + 0.001,
    right = x + width / 2 + 0.001;
  for (const offset of [-width / 4, width / 4]) {
    const left = x + offset - pane / 2;
    window(
      [left, low, front],
      [left + pane, low, front],
      [left + pane, high, front],
      [left, high, front],
    );
  }
  for (const offset of [-depth / 4, depth / 4]) {
    const back = z + offset - pane / 2;
    window(
      [right, low, back + pane],
      [right, low, back],
      [right, high, back],
      [right, high, back + pane],
    );
  }
}

const cityMasonry = rgb("#cec2af");
const cityAsphalt = rgb("#656964");
const cityPavement = rgb("#62615c");
const cityCurb = rgb("#918a79");
const cityMarkings = rgb("#b3ac96");

function cityPaving(
  body: MeshBuilder,
  center: Vec3,
  size: Vec3,
  high: boolean,
) {
  if (!high) {
    body.box(center, size, P.steel);
    return;
  }
  const lot = new MeshBuilder().box(center, size, cityPavement).build();
  // The warm curb top uses the same box faces and dimensions as the original lot.
  for (let vertex = 0; vertex < lot.normals.length; vertex += 3)
    if (lot.normals[vertex + 1] === 1) lot.colors.set(cityCurb, vertex);
  body.merge(lot);
}

function townhouse(
  mesh: MeshBuilder,
  window: AddCityWindow,
  x: number,
  z: number,
  roof: RGB,
  high: boolean,
): void {
  mesh.withFinish(high ? STRUCTURE_FINISH.masonry : undefined, (wall) =>
    wall.box([x, 0.095, z], [0.1, 0.118, 0.11], high ? cityMasonry : P.cream),
  );
  const buildRoof = high ? seamedRoof : gable;
  buildRoof(mesh, [x, 0.154, z], [0.116, 0.045, 0.126], roof);
  cityWindows(window, x, 0.117, z, 0.1, 0.11);
  mesh.box([x, 0.065, z + 0.057], [0.022, 0.058, 0.004], P.timber);
  if (high) cottageDetails(mesh, x, z);
}

function cityBlock(
  mesh: MeshBuilder,
  window: AddCityWindow,
  x: number,
  z: number,
  width: number,
  depth: number,
  floors: number,
  roof: RGB,
  high: boolean,
  setback = false,
): void {
  const floorHeight = 0.056,
    bottom = 0.036,
    lowerFloors = setback ? floors - 2 : floors,
    lowerHeight = lowerFloors * floorHeight + 0.018;
  const wallFinish = high ? STRUCTURE_FINISH.masonry : undefined;
  mesh.withFinish(wallFinish, (wall) =>
    wall.box(
      [x, bottom + lowerHeight / 2, z],
      [width, lowerHeight, depth],
      high ? cityMasonry : P.cream,
    ),
  );
  mesh.box(
    [x, bottom + lowerHeight, z],
    [width + 0.012, 0.012, depth + 0.012],
    roof,
  );
  if (setback) {
    const upperHeight = 2 * floorHeight;
    mesh.withFinish(wallFinish, (wall) =>
      wall.box(
        [x, bottom + lowerHeight + upperHeight / 2, z],
        [width - 0.032, upperHeight, depth - 0.032],
        high ? cityMasonry : P.cream,
      ),
    );
    mesh.box(
      [x, bottom + lowerHeight + upperHeight, z],
      [width - 0.02, 0.012, depth - 0.02],
      roof,
    );
  }
  if (high) {
    const inset = setback ? 0.02 : -0.012;
    roofEquipment(
      mesh,
      [x, bottom + lowerHeight + (setback ? 2 * floorHeight : 0) + 0.006, z],
      width - inset,
      depth - inset,
    );
  }
  for (let floor = 0; floor < floors; floor++) {
    const inset = setback && floor >= lowerFloors ? 0.032 : 0;
    if (high && floor !== lowerFloors)
      facadeBand(
        mesh,
        [x, bottom + 0.016 + floor * floorHeight, z],
        width - inset,
        depth - inset,
      );
    cityWindows(
      window,
      x,
      bottom + 0.041 + floor * floorHeight,
      z,
      width - inset,
      depth - inset,
    );
  }
}

function workshop(
  mesh: MeshBuilder,
  window: AddCityWindow,
  x: number,
  z: number,
  high: boolean,
): void {
  cityPaving(mesh, [x, 0.018, z], [0.154, 0.036, 0.133], high);
  mesh
    .box([x, 0.079, z], [0.136, 0.086, 0.099], P.cream)
    .box([x + 0.025, 0.062, z + 0.05], [0.04, 0.052, 0.005], P.steelShade);
  // Two short roof bays and high windows give the workshop a different silhouette from housing.
  for (const offset of [-0.035, 0.035]) {
    const left = x + offset - 0.035;
    const right = left + 0.07;
    const back = z - 0.055;
    const front = z + 0.055;
    mesh
      .quad(
        [left, 0.122, back],
        [left, 0.122, front],
        [right, 0.163, front],
        [right, 0.163, back],
        P.steelShade,
      )
      .quad(
        [right, 0.122, back],
        [right, 0.163, back],
        [right, 0.163, front],
        [right, 0.122, front],
        P.steel,
      )
      .triangle(
        [left, 0.122, front],
        [right, 0.122, front],
        [right, 0.163, front],
        P.steel,
      )
      .triangle(
        [right, 0.122, back],
        [left, 0.122, back],
        [right, 0.163, back],
        P.steel,
      );
  }
  const front = z + 0.0515;
  window(
    [x - 0.0495, 0.094, front],
    [x - 0.0145, 0.094, front],
    [x - 0.0145, 0.108, front],
    [x - 0.0495, 0.108, front],
  );
}

function city(
  size: CitySizeType,
  growth: readonly CityGrowthSector[],
  key: string,
  high: boolean,
): MapModel {
  const body = new MeshBuilder(high ? "open-bottom" : "closed");
  const panes: CityPane[] = [];
  const window: AddCityWindow = (...corners) => {
    panes.push(corners);
  };
  // A shared street and pocket park tie the three skylines into one city family.
  cityPaving(body, [0, 0.018, 0], [0.64, 0.036, 0.46], high);
  // A wider front walk lets the light from the occupied facades reach the pavement.
  if (high) cityPaving(body, [0, 0.018, 0.25], [0.58, 0.036, 0.04], true);
  body
    .box(
      [0, 0.04, 0.045],
      [0.62, 0.008, 0.065],
      high ? cityAsphalt : P.steelShade,
    )
    .box(
      [0.115, 0.04, -0.09],
      [0.035, 0.008, 0.25],
      high ? cityAsphalt : P.steelShade,
    )
    .box([0.225, 0.041, -0.125], [0.165, 0.01, 0.155], P.grass);
  for (const x of [-0.24, -0.12, 0, 0.24])
    body.box(
      [x, 0.045, 0.045],
      [0.045, 0.002, 0.006],
      high ? cityMarkings : P.cream,
    );
  for (const [x, z] of [
    [0.19, -0.15],
    [0.265, -0.105],
  ])
    body
      .cylinder([x, 0.046, z], 0.006, 0.006, 0.04, P.timber, 5)
      .cylinder([x, 0.073, z], 0.032, 0.018, 0.048, P.forestLight, 5);

  if (size === "small") {
    townhouse(body, window, -0.225, -0.105, P.forest, high);
    townhouse(body, window, -0.075, -0.105, P.steelShade, high);
    townhouse(body, window, 0.035, -0.105, P.timber, high);
    townhouse(body, window, 0.205, 0.16, P.forest, high);
    cityBlock(body, window, -0.17, 0.155, 0.13, 0.11, 3, P.steelShade, high);
  } else if (size === "medium") {
    cityBlock(body, window, -0.215, -0.12, 0.13, 0.14, 4, P.forest, high);
    cityBlock(body, window, -0.035, -0.12, 0.15, 0.14, 5, P.steelShade, high);
    cityBlock(body, window, -0.025, 0.16, 0.15, 0.11, 3, P.steelShade, high);
    townhouse(body, window, -0.225, 0.16, P.timber, high);
    townhouse(body, window, 0.205, 0.16, P.forest, high);
  } else {
    cityBlock(body, window, -0.215, -0.125, 0.14, 0.15, 6, P.forest, high);
    cityBlock(
      body,
      window,
      -0.025,
      -0.125,
      0.16,
      0.16,
      9,
      P.steelShade,
      high,
      true,
    );
    cityBlock(body, window, -0.085, 0.16, 0.13, 0.11, 4, P.steelShade, high);
    cityBlock(body, window, 0.08, 0.16, 0.13, 0.11, 6, P.forest, high);
    townhouse(body, window, -0.24, 0.16, P.timber, high);
    townhouse(body, window, 0.24, 0.16, P.forest, high);
  }
  // Each sector has a separate lot. Adding a block never moves an existing building or terminal.
  if (growth.includes("Residential")) {
    // Keep the west feeder and its outgoing conductor in the gap beside the lot.
    const x = -0.371,
      z = -0.125;
    cityPaving(body, [x, 0.018, z], [0.136, 0.036, 0.147], high);
    townhouse(body, window, x, z, P.forest, high);
  }
  if (growth.includes("Commercial")) {
    const shopX = 0.356,
      shopZ = 0.091;
    cityPaving(body, [shopX, 0.018, shopZ], [0.134, 0.036, 0.134], high);
    cityBlock(body, window, shopX, shopZ, 0.094, 0.104, 2, P.timber, high);
    body.box([shopX, 0.104, shopZ + 0.057], [0.094, 0.025, 0.022], P.forest);
  }
  if (growth.includes("Industrial")) workshop(body, window, 0.198, 0.297, high);

  // Rank the actual panes across the skyline so lit windows fill from street level up.
  const glazing = new MeshBuilder();
  panes.sort(([a], [b]) => a[1] - b[1]);
  panes.forEach(([a, b, c, d], i) => {
    // The city-window shader reads the red channel as the pane's service threshold.
    glazing.quad(a, b, c, d, [(i + 0.5) / panes.length, 0, 0]);
  });
  // Growth adds lots without moving the conductors already landed on the opening edge.
  const terminals =
    growth.length || high
      ? getStructureModel(`city-${size}` as StructureKind).terminals
      : feederPosts(body, edgeTerminals(body));
  if (growth.length || high) feederPosts(body, terminals);
  const result = model(key, body, terminals, [
    { mesh: glazing.build(), material: "city-window", castsShadow: false },
  ]);
  if (high)
    result.nightLights = {
      source: "city",
      pools: [
        [[-0.177, 0.038, 0.22], 0.114, 0.05, 0.58],
        [[-0.021, 0.038, 0.222], 0.127, 0.048, 0.7],
        [[0.198, 0.038, 0.221], 0.092, 0.049, 0.56],
      ],
    };
  return result;
}

const towerConstructionStages = 16;

export function getTowerConstructionModel(progress: number): MapModel {
  const stage = Math.floor(
    Math.max(0, Math.min(1, progress)) * towerConstructionStages,
  );
  const key = `tower:construction:${stage}`;
  const cached = models.get(key);
  if (cached) return cached;
  const result = tower(stage / towerConstructionStages, key);
  models.set(key, result);
  return result;
}

function tower(progress = 1, key = "tower", flat = false): MapModel {
  const body = flat ? new FacadeBuilder() : new MeshBuilder("open-bottom");
  const brace = (a: Vec3, b: Vec3, radius: number, color: RGB) =>
    flat ? body.ribbon([a, b], radius, color) : body.beam(a, b, radius, color);
  const height = 0.29 * progress;
  const steel = P.steelShade;
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      body.box([x * 0.045, 0.008, z * 0.025], [0.024, 0.016, 0.024], P.rock);
      if (height > 0)
        brace(
          [x * 0.045, 0, z * 0.025],
          [
            x * (0.045 - progress * 0.028),
            height,
            z * (0.025 - progress * 0.013),
          ],
          0.006,
          steel,
        );
    }
  for (const y of [0.09, 0.18]) {
    if (height <= y) break;
    const width = 0.045 - y * 0.095;
    const ratio = Math.min(1, (height - y) / 0.075);
    for (const side of [-1, 1])
      brace(
        [side * width, y, 0.018],
        [
          side * width * (1 - 2 * ratio),
          y + 0.075 * ratio,
          0.018 - 0.004 * ratio,
        ],
        0.0035,
        steel,
      );
  }
  const terminals: Vec3[] = [];
  if (height >= 0.269) {
    body.box([0, 0.245, 0], [0.17, 0.012, 0.016], steel);
    for (const x of [-0.08, 0.08]) {
      body.cylinder([x, 0.251, 0], 0.009, 0.009, 0.018, P.steel, flat ? 3 : 6);
      terminals.push([x, 0.269, 0]);
    }
  }
  return model(key, body, terminals);
}

const shatteredBacking = rgb("#192b38");
const fracturedGlass = rgb("#8bbbd7");

function shatteredPanel(panel: MeshBuilder, center: number) {
  const a = center - 0.106;
  const b = center + 0.106;
  // Leave dark backing exposed between the broken, uneven glass edges.
  panel
    .box([center, 0.009, 0], [0.212, 0.004, 0.14], shatteredBacking)
    .triangle(
      [a, 0.014, -0.07],
      [center - 0.024, 0.021, 0.007],
      [center + 0.042, 0.014, -0.07],
      P.solar,
    )
    .triangle(
      [a, 0.014, -0.07],
      [a, 0.014, 0.048],
      [center - 0.024, 0.021, 0.007],
      fracturedGlass,
    )
    .triangle(
      [b, 0.014, -0.061],
      [center + 0.022, 0.019, 0.014],
      [b, 0.014, 0.07],
      P.solar,
    )
    .triangle(
      [b, 0.014, 0.07],
      [center + 0.022, 0.019, 0.014],
      [center - 0.048, 0.017, 0.07],
      fracturedGlass,
    )
    .triangle(
      [center - 0.072, 0.013, 0.059],
      [center - 0.03, 0.013, 0.052],
      [center - 0.047, 0.023, 0.014],
      P.steel,
    );
}

const solarLayouts = {
  small: {
    rows: [-0.09, 0.09],
    width: 0.41,
    height: 0.098,
    supportX: 0.15,
    feederX: 0.25,
    feederZ: 0.206,
  },
  medium: {
    rows: [-0.18, 0, 0.18],
    width: 0.6,
    height: 0.115,
    supportX: 0.23,
    feederX: 0.34,
    feederZ: 0.29,
  },
  large: {
    rows: [-0.25, -0.122, 0.122, 0.25],
    width: 0.66,
    height: 0.127,
    supportX: 0.25,
    feederX: 0.37,
    feederZ: 0.353,
  },
};

function solarContactFootprint(
  rows: readonly number[],
  supportX: number,
): ContactFootprint {
  // The foreground rack's legs are visible under the leading panel edge.
  return {
    x: 0,
    z: rows[rows.length - 1] - 0.008,
    halfWidth: supportX + 0.061,
    halfDepth: 0.069,
  };
}

function solarPanel(
  width: number,
  size: FacilitySize,
  index: number,
  broken: boolean,
  high: boolean,
) {
  const halfWidth = width / 2;
  const center = (halfWidth - 0.136) * (index === 1 ? -1 : 1);
  const panel = new MeshBuilder().box(
    [0, 0, 0],
    [width + 0.012, 0.014, 0.152],
    P.steel,
  );
  const intact = broken
    ? [
        [-halfWidth, center - 0.106],
        [center + 0.106, halfWidth],
      ]
    : [[-halfWidth, halfWidth]];
  for (const [left, right] of intact) {
    const mid = (left + right) / 2;
    if (high) solarModules(panel, left, right);
    else
      panel
        .box([mid, 0.009, 0], [right - left, 0.004, 0.14], P.solar)
        .box([mid, 0.012, 0], [right - left, 0.002, 0.003], P.steel);
  }
  if (!high)
    for (const x of [-width / 4, 0, width / 4])
      if (!broken || Math.abs(center - x) > 0.106)
        panel.box([x, 0.012, 0], [0.003, 0.002, 0.14], P.steel);
  if (broken) shatteredPanel(panel, center);
  if (size !== "medium")
    panel.box([0, 0.015, -0.071], [width + 0.012, 0.004, 0.01], P.steelShade);
  return panel;
}

const trackerRows = new Map<string, MapMesh>();

// North-south torque tubes let the panels turn across the map's east-west sun path.
// Share a single row mesh, even on uneven sites where each axle needs its own height.
function trackedSolar(
  size: FacilitySize,
  terrain: MapModel | undefined,
  damaged: boolean,
  high: boolean,
): MapModel {
  const { rows, width, height, supportX, feederX, feederZ } =
    solarLayouts[size];
  const body = new MeshBuilder();
  const parts: ModelPart[] = [];
  const rowMesh = (index: number, broken: boolean) =>
    new MeshBuilder()
      .merge(
        solarPanel(width, size, index, broken, high).build(),
        [0, 0, 0],
        [0, Math.PI / 2, 0],
        [1, 1, size === "large" ? 0.76 : 1],
      )
      .build();
  const rowKey = `${size}:${high}`;
  const intact = trackerRows.get(rowKey) ?? rowMesh(0, false);
  trackerRows.set(rowKey, intact);
  for (const [index, x] of rows.entries()) {
    const y = terrain
      ? surfaceClearance(terrain, x, 0, 0.08, width / 2 + 0.007) + 0.085
      : height;
    for (const z of [-supportX, supportX]) {
      const base = terrain ? surfaceHeight(terrain, x, z) - 0.009 : 0;
      body.box([x, (base + y) / 2, z], [0.016, y - base, 0.016], P.steelShade);
    }
    const position: Vec3 = [x, y, 0];
    if (damaged)
      body.merge(index % 2 ? rowMesh(index, true) : intact, position, [
        0,
        0,
        Math.PI / 3,
      ]);
    else
      parts.push({
        mesh: intact,
        position,
        motion: "tracker",
        castsShadow: true,
      });
  }
  const locations = [
    [-feederX, 0],
    [feederX, 0],
    [0, -feederZ],
    [0, feederZ],
  ] as const;
  const terminals = terrain
    ? slopeFeeders(body, terrain, locations, 0.049)
    : feederPosts(
        body,
        locations.map(([x, z]): Vec3 => [x, 0.036, z]),
        0,
      );
  return facilityModel(
    damaged ? "solar-hail-damaged" : "solar",
    body,
    terminals,
    parts,
    {
      x: 0,
      z: supportX,
      halfWidth: rows[rows.length - 1] + 0.045,
      halfDepth: 0.045,
    },
  );
}

function solar(
  damaged: boolean,
  size: FacilitySize,
  stage?: FacilityConstructionStage,
  high = false,
): MapModel {
  const body = new MeshBuilder(),
    glints = new MeshBuilder();
  const { rows, width, height, supportX, feederX, feederZ } =
    solarLayouts[size];
  const halfWidth = width / 2,
    tilt = 0.36;
  const panelRows =
    stage === 1 ? 0 : stage === 2 ? Math.ceil(rows.length / 2) : rows.length;
  for (const [index, z] of rows.entries()) {
    // Exposed footing forms surround the posts until installation is complete.
    if (stage !== undefined && stage < 3)
      for (const x of [-supportX, supportX])
        for (const dz of [-0.045, 0.045])
          body.box(
            [x, 0.012, z + dz * Math.cos(tilt)],
            [0.044, 0.024, 0.04],
            P.rock,
          );
    if (stage === 0) continue;
    const paneled = index < panelRows;
    const broken = damaged && (index === 1 || index === rows.length - 1);
    if (paneled) {
      const panel = solarPanel(width, size, index, broken, high);
      body.merge(panel.build(), [0, height, z], [tilt, 0, 0]);
    } else {
      const rack = new MeshBuilder();
      for (const dz of [-0.045, 0.045])
        rack.box([0, -0.005, dz], [width + 0.012, 0.018, 0.023], P.steel);
      for (const x of [-supportX, supportX])
        rack.box([x, -0.005, 0], [0.02, 0.016, 0.14], P.steelShade);
      body.merge(rack.build(), [0, height, z], [tilt, 0, 0]);
    }
    for (const x of [-supportX, supportX])
      for (const dz of [-0.045, 0.045]) {
        const top = height - 0.008 - Math.sin(tilt) * dz;
        body.box(
          [x, top / 2, z + dz * Math.cos(tilt)],
          [0.012, top, 0.012],
          P.steelShade,
        );
      }
    if (!broken && stage === undefined)
      glints.merge(
        new MeshBuilder()
          .box([0, 0.014, -0.037], [width - 0.02, 0.002, 0.01], P.solar)
          .build(),
        [0, height, z],
        [tilt, 0, 0],
      );
  }
  if (damaged) {
    const shardsX = halfWidth - (size === "large" ? 0.07 : 0.06),
      shardsZ = feederZ - 0.02;
    body
      .triangle(
        [shardsX, 0.004, shardsZ],
        [shardsX + 0.04, 0.006, shardsZ + 0.01],
        [shardsX + 0.02, 0.004, shardsZ + 0.04],
        fracturedGlass,
      )
      .triangle(
        [-shardsX - 0.02, 0.004, shardsZ + 0.02],
        [-shardsX - 0.05, 0.006, shardsZ + 0.01],
        [-shardsX - 0.007, 0.004, shardsZ - 0.002],
        P.solar,
      );
  }
  const footing = solarContactFootprint(rows, supportX);
  if (stage !== undefined && stage < 3)
    return facilityModel("solar", body, [], [], footing);

  // Bring the conductors out beside the racks via low feeders under the panels.
  const terminals: Vec3[] = [
    [-feederX, 0.036, 0],
    [feederX, 0.036, 0],
    [0, 0.036, -feederZ],
    [0, 0.036, feederZ],
  ];
  body.box([0, 0.023, 0], [0.13, 0.046, 0.1], P.steel);
  if (high) transformerDetails(body, [0, 0, 0], 0.13, 0.1);
  for (const terminal of terminals) {
    if (stage === 3 && terminal[2] === feederZ) {
      // The export link still has an open joint below its protective work stand.
      body
        .beam(
          [0, terminal[1], 0],
          [0, terminal[1], feederZ - 0.08],
          0.006,
          P.ink,
        )
        .box([0.045, 0.023, feederZ - 0.015], [0.045, 0.046, 0.048], P.timber)
        .box([0.045, 0.052, feederZ - 0.015], [0.055, 0.014, 0.053], P.earth);
    } else body.beam([0, terminal[1], 0], terminal, 0.006, P.ink);
    body
      .cylinder(
        [terminal[0], 0.015, terminal[2]],
        0.014,
        0.014,
        0.03,
        P.steelShade,
      )
      .cylinder([terminal[0], 0.03, terminal[2]], 0.01, 0.01, 0.006, P.cream);
  }
  return facilityModel(
    damaged ? "solar-hail-damaged" : "solar",
    body,
    terminals,
    stage === undefined ? [effect(glints.build(), "pulse")] : [],
    footing,
  );
}

function slopeFeeders(
  mesh: MeshBuilder,
  terrain: MapModel,
  locations: readonly (readonly [number, number])[],
  lowPostHeight: number,
): readonly Vec3[] {
  const mountain = terrain.parts.some(
    ({ material }) => material === "mountain",
  );
  return locations.map(([x, z]): Vec3 => {
    const ground = surfaceHeight(terrain, x, z);
    if (!mountain) {
      const terminal: Vec3 = [x, ground + lowPostHeight, z];
      feederPosts(mesh, [terminal], ground - 0.006);
      return terminal;
    }
    // Give mountain spans a legible take-off point above the rock around the pole.
    const shoulder = surfaceClearance(terrain, x, z, 0.025, 0.025);
    const cap = shoulder + 0.12;
    const foot = ground - 0.025;
    mesh
      .cylinder([x, foot, z], 0.022, 0.016, shoulder + 0.008 - foot, P.rock, 6)
      .cylinder(
        [x, shoulder + 0.008, z],
        0.013,
        0.009,
        cap - shoulder - 0.018,
        P.steelShade,
        6,
      )
      .box([x, cap - 0.016, z], [0.039, 0.008, 0.016], P.steel)
      .cylinder([x, cap - 0.01, z], 0.012, 0.01, 0.01, P.cream, 6);
    return [x, cap, z];
  });
}

const trackerCrossSlope = -0.32;

function trackerPoint([x, y, z]: Vec3, across: number, up = 0): Vec3 {
  return [x, y + across * trackerCrossSlope + up, z + across];
}

function trackerCenterlines(
  terrain: MapModel,
  rows: readonly number[],
  width: number,
  halfDepth: number,
): Vec3[][] {
  const moduleCount = 2 * Math.round(width / 0.116);
  const step = width / moduleCount;
  const clearance = 0.035;
  const ground = rows.map((z) =>
    Array.from({ length: moduleCount + 1 }, (_, index) =>
      surfaceClearance(
        terrain,
        index * step - width / 2,
        z,
        step / 8,
        halfDepth,
        0,
        trackerCrossSlope,
      ),
    ),
  );
  // Step the rows evenly up the site's cross grade. A steep forward rise would
  // stack their silhouettes in the map view.
  const mean = (samples: number[]) =>
    samples.reduce((sum, sample) => sum + sample, 0) / samples.length;
  const end = rows.length - 1;
  const crossGrade =
    (mean(ground[end]) - mean(ground[0])) / (rows[end] - rows[0]);
  const crossStep = Math.max(-0.65, Math.min(0.18, crossGrade));
  const offsets = rows.map((z) => z * crossStep);
  const heights = ground[0].map((_, station) =>
    Math.max(...ground.map((heights, row) => heights[station] - offsets[row])),
  );

  // Smooth the highest ground beneath the array into one curve shared by all rows.
  const weights = [1, 6, 15, 20, 15, 6, 1];
  const curve = heights.map(
    (_, index) =>
      weights.reduce(
        (sum, weight, offset) =>
          sum +
          weight *
            heights[Math.max(0, Math.min(moduleCount, index + offset - 3))],
        0,
      ) / 64,
  );

  // Clear any remaining crest while keeping the height changes identical across the rows.
  let lift = 0;
  for (const [row, z] of rows.entries()) {
    for (let index = 0; index < moduleCount; index++) {
      const start = curve[index];
      const end = curve[index + 1];
      const required = surfaceClearance(
        terrain,
        (index + 0.5) * step - width / 2,
        z,
        step / 2,
        halfDepth,
        (end - start) / step,
        trackerCrossSlope,
      );
      lift = Math.max(lift, required - offsets[row] - (start + end) / 2);
    }
  }
  return rows.map((z, row) =>
    curve.map((height, index) => [
      index * step - width / 2,
      height + offsets[row] + lift + clearance,
      z,
    ]),
  );
}

function addTrackerRow(
  body: MeshBuilder,
  glints: MeshBuilder,
  terrain: MapModel,
  line: readonly Vec3[],
  halfDepth: number,
  paneled: boolean,
  damaged: boolean,
  stage?: FacilityConstructionStage,
  high = false,
) {
  for (let index = 1; index < line.length - 1; index += 2) {
    const [x, y, z] = line[index];
    const ground = surfaceHeight(terrain, x, z) - 0.009;
    const top = y - 0.021;
    if (stage !== undefined && stage < 3)
      body.box([x, ground + 0.011, z], [0.021, 0.022, 0.023], P.rock);
    if (stage !== 0)
      body.box(
        [x, (top + ground) / 2, z],
        [0.011, top - ground, 0.011],
        P.steelShade,
      );
  }
  if (stage === 0) return;

  for (let index = 0; index < line.length - 1; index++) {
    const start = line[index];
    const end = line[index + 1];
    const strip = (
      half: number,
      top: number,
      bottom: number,
      color: RGB,
      finish?: StructureFinish,
    ) => {
      const a = trackerPoint(start, -half, top);
      const b = trackerPoint(start, half, top);
      const c = trackerPoint(end, half, top);
      const d = trackerPoint(end, -half, top);
      const e = trackerPoint(start, -half, bottom);
      const f = trackerPoint(start, half, bottom);
      const g = trackerPoint(end, half, bottom);
      const h = trackerPoint(end, -half, bottom);
      body
        .withFinish(finish, (surface) => surface.quad(a, b, c, d, color))
        .quad(f, e, h, g, P.steelShade)
        .quad(d, h, e, a, P.steel)
        .quad(b, f, g, c, P.steel);
      if (index === 0) body.quad(a, e, f, b, P.steelShade);
      if (index === line.length - 2) body.quad(c, g, h, d, P.steelShade);
    };
    // The spine bends at the same bearings as the glass and is visible before panel install.
    strip(0.007, -0.008, -0.022, P.steel);
    if (!paneled) continue;

    const cracked = damaged && index === Math.floor((line.length - 1) * 0.58);
    const glass = high ? trackerGlassColor(index) : P.solar;
    strip(
      halfDepth,
      0,
      -0.009,
      cracked ? shatteredBacking : glass,
      high && !cracked ? STRUCTURE_FINISH.glass : undefined,
    );
    if (high && !cracked)
      for (const edge of [-1, 1]) {
        const outer = edge * halfDepth;
        const inner = outer - edge * 0.003;
        const low = Math.min(inner, outer);
        const top = Math.max(inner, outer);
        body.quad(
          trackerPoint(start, low, 0.0015),
          trackerPoint(start, top, 0.0015),
          trackerPoint(end, top, 0.0015),
          trackerPoint(end, low, 0.0015),
          P.steel,
        );
      }
    if (cracked) {
      const center: Vec3 = [
        (start[0] + end[0]) / 2,
        (start[1] + end[1]) / 2,
        start[2],
      ];
      body
        .triangle(
          trackerPoint(start, -halfDepth * 0.82, 0.0015),
          trackerPoint(start, halfDepth * 0.65, 0.0015),
          trackerPoint(center, -halfDepth * 0.5, 0.0015),
          fracturedGlass,
        )
        .triangle(
          trackerPoint(center, halfDepth * 0.74, 0.0015),
          trackerPoint(end, halfDepth * 0.83, 0.0015),
          trackerPoint(end, -halfDepth * 0.42, 0.0015),
          P.steel,
        );
    } else if (stage === undefined) {
      glints.quad(
        trackerPoint(start, -halfDepth * 0.84, 0.001),
        trackerPoint(start, -halfDepth * 0.69, 0.001),
        trackerPoint(end, -halfDepth * 0.69, 0.001),
        trackerPoint(end, -halfDepth * 0.84, 0.001),
        P.solar,
      );
    }
    // A thin cell divider makes the panels distinct without opening a gap.
    const seam: Vec3 = [
      end[0] - (end[0] - start[0]) * 0.03,
      end[1] - (end[1] - start[1]) * 0.03,
      end[2],
    ];
    body.quad(
      trackerPoint(seam, -halfDepth, 0.0016),
      trackerPoint(seam, halfDepth, 0.0016),
      trackerPoint(end, halfDepth, 0.0016),
      trackerPoint(end, -halfDepth, 0.0016),
      P.steel,
    );
  }
}

function slopeSolar(
  terrain: MapModel,
  damaged: boolean,
  size: FacilitySize,
  stage?: FacilityConstructionStage,
  high = false,
): MapModel {
  const { rows, width, feederX, feederZ, supportX } = solarLayouts[size];
  const racks = new MeshBuilder();
  const glints = new MeshBuilder();
  const halfDepth = size === "small" ? 0.032 : 0.041;
  const centerlines = trackerCenterlines(
    terrain,
    rows,
    width + 0.036,
    halfDepth,
  );
  for (const [row, line] of centerlines.entries()) {
    const paneled =
      stage === undefined ||
      stage === 3 ||
      (stage === 2 && row < Math.ceil(rows.length / 2));
    addTrackerRow(
      racks,
      glints,
      terrain,
      line,
      halfDepth,
      paneled,
      damaged && row % 2 === 1,
      stage,
      high,
    );
  }
  const kind = damaged ? "solar-hail-damaged" : "solar";
  const footing = solarContactFootprint(rows, supportX);
  if (stage !== undefined && stage < 3)
    return facilityModel(kind, racks, [], [], footing);

  // The collectors run below ground between the array and its overhead feeder posts.
  const terminals = slopeFeeders(
    racks,
    terrain,
    [
      [-feederX, 0],
      [feederX, 0],
      [0, -feederZ],
      [0, feederZ],
    ],
    0.049,
  );
  const cabinetX = feederX + 0.012;
  const cabinetZ = 0.053;
  const cabinetY = surfaceClearance(terrain, cabinetX, cabinetZ, 0.024, 0.025);
  const cabinetBase = surfaceHeight(terrain, cabinetX, cabinetZ) - 0.013;
  racks
    .box(
      [cabinetX, (cabinetY + cabinetBase) / 2, cabinetZ],
      [0.048, cabinetY - cabinetBase, 0.05],
      P.rock,
    )
    .box([cabinetX, cabinetY + 0.021, cabinetZ], [0.048, 0.042, 0.05], P.steel);
  if (stage === 3) {
    const workZ = cabinetZ + 0.053;
    const workY = surfaceHeight(terrain, cabinetX, workZ);
    racks.box(
      [cabinetX, workY + 0.008, workZ],
      [0.034, 0.034, 0.049],
      P.timber,
    );
  }
  return facilityModel(
    kind,
    racks,
    terminals,
    stage === undefined ? [effect(glints.build(), "pulse")] : [],
    footing,
  );
}

const turbineWhite: RGB = [1, 1, 1];

/** A small solid loft: rounded +X leading edge, thin -X trailing edge. */
function windBlade(spanScale: number, chordScale: number): MapMesh {
  const mesh = new MeshBuilder();
  // Span, backward sweep, upwind prebend, chord, depth, pitch (radians).
  // Sweep changes the front silhouette; prebend independently clears the tower.
  const sections = [
    [0.02, 0, 0, 0.026, 0.022, 0.3],
    [0.06, -0.002, 0, 0.052, 0.016, 0.22],
    [0.12, -0.004, 0.001, 0.042, 0.011, 0.14],
    [0.2, -0.009, 0.003, 0.027, 0.006, 0.07],
    [0.255, -0.016, 0.005, 0.012, 0.003, 0.03],
    [0.28, -0.023, 0.006, 0.003, 0.0015, 0],
  ].map(([span, sweep, prebend, chord, depth, pitch]) => [
    span * spanScale,
    sweep * spanScale,
    prebend,
    chord * chordScale,
    depth * chordScale,
    pitch,
  ]);
  const profile = [
    [-0.5, -0.03],
    [-0.05, -0.5],
    [0.4, -0.36],
    [0.5, 0],
    [0.4, 0.36],
    [-0.05, 0.5],
    [-0.5, 0.03],
  ];
  const rings = sections.map(([span, sweep, prebend, chord, depth, pitch]) =>
    profile.map(([u, v]): Vec3 => [
      sweep + u * chord * Math.cos(pitch) - v * depth * Math.sin(pitch),
      span,
      prebend + u * chord * Math.sin(pitch) + v * depth * Math.cos(pitch),
    ]),
  );
  for (let span = 0; span < rings.length - 1; span++)
    for (let edge = 0; edge < profile.length; edge++) {
      const next = (edge + 1) % profile.length;
      mesh.quad(
        rings[span][edge],
        rings[span + 1][edge],
        rings[span + 1][next],
        rings[span][next],
        turbineWhite,
      );
    }
  for (let edge = 0; edge < profile.length; edge++) {
    const next = (edge + 1) % profile.length,
      tip = sections.length - 1;
    mesh.triangle(
      [sections[0][1], sections[0][0], sections[0][2]],
      rings[0][edge],
      rings[0][next],
      turbineWhite,
    );
    mesh.triangle(
      [sections[tip][1], sections[tip][0], sections[tip][2]],
      rings[tip][next],
      rings[tip][edge],
      turbineWhite,
    );
  }
  return mesh.build();
}

const onshoreWindPads = {
  small: [0.128, 0.118],
  medium: [0.16, 0.15],
  large: [0.335, 0.205],
} as const;

const windFoundationRadius = (size: FacilitySize) =>
  0.044 * windDesigns[size].tower;

function windContactFootprint(
  x: number,
  z: number,
  size: FacilitySize,
  fitted: boolean,
): ContactFootprint {
  const [width, depth] = onshoreWindPads[size];
  const radius = windFoundationRadius(size);
  return {
    x,
    z,
    halfWidth: (fitted ? radius : width / 2) + 0.045,
    halfDepth: (fitted ? radius : depth / 2) + 0.038,
  };
}

function windFoundation(
  body: MeshBuilder,
  terrain: MapModel,
  size: FacilitySize,
  stage?: FacilityConstructionStage,
): Vec3 {
  const radius = windFoundationRadius(size);
  // Pick a crest near the center while keeping the mast and rotor upright.
  let x = 0;
  let z = 0;
  let score = surfaceHeight(terrain, x, z);
  for (const sx of [-0.14, 0, 0.14]) {
    for (const sz of [-0.105, 0, 0.105]) {
      const candidate =
        surfaceHeight(terrain, sx, sz) - Math.hypot(sx, sz) * 0.1;
      if (candidate <= score) continue;
      x = sx;
      z = sz;
      score = candidate;
    }
  }
  const deck = surfaceClearance(terrain, x, z, radius, radius) + 0.015;
  let foot = surfaceHeight(terrain, x, z);
  for (let side = 0; side < 8; side++) {
    const angle = (side * TAU) / 8;
    foot = Math.min(
      foot,
      surfaceHeight(
        terrain,
        x + Math.cos(angle) * radius,
        z + Math.sin(angle) * radius,
      ),
    );
  }
  body.cylinder(
    [x, foot - 0.007, z],
    radius,
    radius * 0.89,
    deck - foot + 0.007,
    P.rock,
    8,
  );
  if (size === "large") {
    // Two service cabinets have small, independent pads downslope of the mast.
    for (const side of [-1, 1]) {
      const sx = side * 0.147;
      const sz = 0.133;
      const ground = surfaceHeight(terrain, sx, sz) - 0.016;
      const top = surfaceClearance(terrain, sx, sz, 0.031, 0.034) + 0.008;
      body.box(
        [sx, (ground + top) / 2, sz],
        [0.062, top - ground, 0.068],
        P.steelShade,
      );
      if (stage === undefined || stage >= 2)
        body.box([sx, top + 0.022, sz], [0.058, 0.044, 0.064], P.cream);
    }
  }
  return [x, deck, z];
}

function slopeWindTerminals(
  body: MeshBuilder,
  terrain: MapModel,
  size: FacilitySize,
): readonly Vec3[] {
  const span = size === "large" ? 0.25 : 0.21;
  return slopeFeeders(
    body,
    terrain,
    [
      [-span, 0],
      [span, 0],
      [0, -span],
      [0, span],
    ],
    0.055,
  );
}

function onshoreWindConstruction(
  size: FacilitySize,
  stage: FacilityConstructionStage,
  terrain?: MapModel,
): MapModel {
  const { mast, tower } = windDesigns[size],
    large = size === "large",
    [width, depth] = onshoreWindPads[size],
    baseRadius = 0.026 * tower,
    body = new MeshBuilder();
  const [x, deck, z] = terrain
    ? windFoundation(body, terrain, size, stage)
    : [0, large ? 0.045 : 0.035, 0];
  const footing = windContactFootprint(x, z, size, !!terrain);
  if (!terrain) body.box([0, deck / 2, 0], [width, deck, depth], P.steel);
  if (large && !terrain) {
    for (const x of [-0.117, 0.118])
      body.box([x, deck + 0.009, 0.027], [0.069, 0.018, 0.092], P.steelShade);
  }
  if (stage === 0) {
    body.cylinder(
      [x, deck, z],
      0.048 * tower,
      0.048 * tower,
      0.009,
      P.steelShade,
      8,
    );
    for (const dx of [-1, 1])
      for (const dz of [-1, 1])
        body.cylinder(
          [x + dx * 0.026 * tower, deck + 0.009, z + dz * 0.026 * tower],
          0.007 * tower,
          0.007 * tower,
          0.017 * tower,
          P.cream,
        );
    return facilityModel("wind", body, [], [], footing);
  }

  const partial = stage === 1,
    height = partial ? mast * 0.42 : mast,
    topRadius = (partial ? 0.0214 : 0.015) * tower;
  body.cylinder([x, deck, z], baseRadius, topRadius, height, turbineWhite, 8);
  if (partial) {
    body.cylinder(
      [x, deck + height, z],
      0.032 * tower,
      0.031 * tower,
      0.013 * tower,
      P.steelShade,
      8,
    );
    body.cylinder(
      [x, deck + height + 0.013 * tower, z],
      0.021 * tower,
      0.021 * tower,
      0.002,
      P.ink,
      8,
    );
    return facilityModel("wind", body, [], [], footing);
  }

  const nacelleY = deck + mast - 0.005;
  body.box(
    [x, nacelleY, z],
    [0.07 * tower, 0.045 * tower, 0.1 * tower],
    turbineWhite,
  );
  if (large && !terrain) {
    body.box([-0.117, 0.072, 0.027], [0.069, 0.054, 0.092], P.steelShade);
    body.box([-0.117, 0.101, 0.027], [0.073, 0.008, 0.097], P.cream);
    body.box([0.118, 0.064, 0.027], [0.064, 0.04, 0.092], P.steelShade);
  }
  if (stage === 2) {
    // The open drive face marks the next installation before the rotor goes up.
    body.box(
      [x, nacelleY, z + 0.058 * tower],
      [0.054 * tower, 0.037 * tower, 0.022 * tower],
      P.steelShade,
    );
    body.box(
      [x, nacelleY, z + 0.071 * tower],
      [0.02 * tower, 0.022 * tower, 0.012 * tower],
      P.timber,
    );
    return facilityModel("wind", body, [], [], footing);
  }

  // Park the exact completed rotor without starting its operating motion.
  const finished = getStructureModel("wind", [], size, undefined, terrain);
  const rotor = finished.parts.find((part) => part.motion === "rotor");
  if (rotor) body.merge(rotor.mesh, rotor.position, [0, 0, -Math.PI / 12]);
  // One edge post is still open while the rest of the yard is landed.
  const [, , , front] = finished.terminals;
  const standX = front[0] + 0.04;
  const standY = terrain ? surfaceHeight(terrain, standX, front[2]) : 0;
  body.box([standX, standY + 0.02, front[2]], [0.045, 0.04, 0.04], P.timber);
  const terminals = terrain
    ? slopeWindTerminals(body, terrain, size)
    : feederPosts(body, finished.terminals);
  return facilityModel("wind", body, terminals, [], footing);
}

const windDesigns = {
  small: { mast: 0.327, tower: 0.8, span: 0.71, chord: 0.84 },
  medium: { mast: 0.48, tower: 1, span: 1, chord: 1 },
  large: { mast: 0.59, tower: 1.24, span: 1.34, chord: 1.25 },
};

const offshoreDeckThickness = 0.025;
const offshoreDecks = {
  small: { height: 0.062, width: 0.23, depth: 0.175, legX: 0.076, legZ: 0.06 },
  medium: { height: 0.09, width: 0.3, depth: 0.25, legX: 0.1, legZ: 0.08 },
  large: { height: 0.107, width: 0.435, depth: 0.29, legX: 0.154, legZ: 0.1 },
};

const offshoreLanding = {
  center: [0, 0.045, 0.16],
  dimensions: [0.255, 0.06, 0.082],
} as const;

function offshoreServiceLanding(
  mesh: MeshBuilder,
  deck: number,
  legZ: number,
): void {
  const { center, dimensions } = offshoreLanding;
  for (const x of [-0.11, 0.11])
    mesh.beam(
      [x, deck, legZ],
      [x, center[1], center[2] + 0.01],
      0.012,
      P.steelShade,
    );
  mesh.box(center, dimensions, P.steelShade);
}

function offshoreConnections(
  mesh: MeshBuilder,
  size: FacilitySize,
): readonly Vec3[] {
  const { width, depth, height } = offshoreDecks[size];
  const deckTop = height + offshoreDeckThickness / 2;
  const inset = 0.016;
  const capHeight = 0.03;
  const sideX = width / 2 - inset;
  const deckZ = depth / 2 - inset;
  const terminals = feederPosts(
    mesh,
    [
      [-sideX, deckTop + capHeight, 0],
      [sideX, deckTop + capHeight, 0],
      [0, deckTop + capHeight, -deckZ],
    ],
    deckTop,
  );
  const landing = size === "large" ? offshoreLanding : undefined;
  const frontTop = landing
    ? landing.center[1] + landing.dimensions[1] / 2
    : deckTop;
  const frontZ = landing
    ? landing.center[2] + landing.dimensions[2] / 2 - inset
    : deckZ;
  return [
    ...terminals,
    ...feederPosts(mesh, [[0, frontTop + capHeight, frontZ]], frontTop),
  ];
}

function wind(
  kind: "wind" | "offshore-wind",
  size: FacilitySize,
  terrain?: MapModel,
  high = false,
): MapModel {
  const offshore = kind === "offshore-wind",
    body = new MeshBuilder();
  const { mast, tower, span, chord } = windDesigns[size],
    platform = offshoreDecks[size];
  const [x, deck, z] = terrain
    ? windFoundation(body, terrain, size)
    : [0, offshore ? platform.height : size === "large" ? 0.045 : 0.035, 0];
  if (offshore) {
    const { legX, legZ, width, depth } = platform;
    const legFootY = size === "large" ? 0.009 : 0.006;
    const braceFootY = size === "large" ? 0.009 : 0.005;
    for (const x of [-legX, legX])
      for (const z of [-legZ, legZ]) {
        body.beam(
          [x * 1.3, legFootY, z * 1.3],
          [x, deck, z],
          0.012 * tower,
          P.steelShade,
        );
        body.beam(
          [-x, braceFootY, z],
          [x, deck, z],
          0.006 * tower,
          P.steelShade,
        );
      }
    body.box([0, deck, 0], [width, offshoreDeckThickness, depth], P.steel);
    if (size === "large") {
      // The service deck carries a crane and has a separate landing for switchgear.
      offshoreServiceLanding(body, deck, legZ);
      body.box([-0.153, deck + 0.045, 0.057], [0.071, 0.064, 0.075], P.cream);
      body.box([0.151, deck + 0.028, 0.06], [0.085, 0.03, 0.067], P.timber);
      body.beam(
        [0.15, deck + 0.037, 0.06],
        [0.15, 0.228, 0.06],
        0.016,
        P.timber,
        4,
      );
      body.beam([0.15, 0.221, 0.06], [0.225, 0.254, 0.06], 0.012, P.timber, 4);
      body.beam(
        [0.225, 0.254, 0.06],
        [0.225, 0.209, 0.06],
        0.005,
        P.steelShade,
        4,
      );
    }
  } else if (!terrain && size === "large") {
    const [width, depth] = onshoreWindPads[size];
    body.box([0, deck / 2, 0], [width, deck, depth], P.steel);
    body.box([-0.117, 0.072, 0.027], [0.069, 0.054, 0.092], P.steelShade);
    body.box([-0.117, 0.101, 0.027], [0.073, 0.008, 0.097], P.cream);
    body.box([0.118, 0.064, 0.027], [0.064, 0.04, 0.092], P.steelShade);
  } else if (!terrain) {
    const [width, depth] = onshoreWindPads[size];
    body.box([0, deck / 2, 0], [width, deck, depth], P.steel);
  }

  body.cylinder(
    [x, deck, z],
    0.026 * tower,
    0.015 * tower,
    mast,
    turbineWhite,
    high ? 12 : 8,
  );
  const pivot: Vec3 = [x, deck + mast - 0.005, z + 0.045 * tower];
  if (high) windNacelle(body, [x, pivot[1], z], tower, turbineWhite);
  else
    body.box(
      [x, pivot[1], z],
      [0.07 * tower, 0.045 * tower, 0.1 * tower],
      turbineWhite,
    );
  const rotor = new MeshBuilder();
  const blade = windBlade(span, chord);
  for (let i = 0; i < 3; i++)
    rotor.merge(blade, [0, 0, 0], [0, 0, (i * TAU) / 3]);
  rotor.merge(
    new MeshBuilder()
      .cylinder(
        [0, 0, 0],
        0.025 * chord,
        0.018 * chord,
        0.028 * chord,
        turbineWhite,
        8,
      )
      .build(),
    [0, 0, 0.022],
    [Math.PI / 2, 0, 0],
  );
  const terminals = offshore
    ? offshoreConnections(body, size)
    : terrain
      ? slopeWindTerminals(body, terrain, size)
      : feederPosts(body, edgeTerminals(body, deck + 0.03));
  const footing = offshore
    ? undefined
    : windContactFootprint(x, z, size, !!terrain);
  return facilityModel(
    kind,
    body,
    terminals,
    [
      {
        mesh: rotor.build(),
        position: pivot,
        motion: "rotor",
        castsShadow: true,
      },
    ],
    footing,
  );
}

function offshoreWindConstruction(
  size: FacilitySize,
  stage: FacilityConstructionStage,
): MapModel {
  const body = new MeshBuilder();
  const { mast, tower } = windDesigns[size];
  const { height: deck, width, depth, legX, legZ } = offshoreDecks[size];
  const legFootY = size === "large" ? 0.009 : 0.006;
  const braceFootY = size === "large" ? 0.009 : 0.005;
  for (const x of [-legX, legX])
    for (const z of [-legZ, legZ]) {
      body.beam(
        [x * 1.3, legFootY, z * 1.3],
        [x, deck, z],
        0.012 * tower,
        P.steelShade,
      );
      body.beam([-x, braceFootY, z], [x, deck, z], 0.006 * tower, P.steelShade);
      if (stage === 0) {
        body.cylinder([x, deck - 0.008, z], 0.018, 0.018, 0.014, P.steel);
        body.cylinder([x, deck + 0.006, z], 0.012, 0.012, 0.006, P.ink);
      }
    }
  if (stage === 0) return facilityModel("offshore-wind", body, []);

  const deckTop = deck + offshoreDeckThickness / 2;
  body.box([0, deck, 0], [width, offshoreDeckThickness, depth], P.steel);
  if (size === "large") {
    // The lower service landing grows with the permanent platform.
    offshoreServiceLanding(body, deck, legZ);
    body.box([-0.153, deck + 0.045, 0.057], [0.071, 0.064, 0.075], P.cream);
  }
  const mastSection = stage === 1 ? mast * 0.36 : mast;
  body.cylinder(
    [0, deck, 0],
    0.026 * tower,
    (stage === 1 ? 0.022 : 0.015) * tower,
    mastSection,
    turbineWhite,
    8,
  );
  if (stage === 1) {
    body.cylinder(
      [0, deck + mastSection - 0.006, 0],
      0.028 * tower,
      0.028 * tower,
      0.012,
      P.steelShade,
      8,
    );
    return facilityModel("offshore-wind", body, []);
  }

  const hubY = deck + mast - 0.005;
  body.box(
    [0, hubY, 0],
    [0.07 * tower, 0.045 * tower, 0.1 * tower],
    turbineWhite,
  );
  if (stage === 2) {
    body.box(
      [0, hubY, 0.052 * tower],
      [0.041 * tower, 0.034 * tower, 0.009],
      P.steelShade,
    );
    return facilityModel("offshore-wind", body, []);
  }

  const finished = getStructureModel("offshore-wind", [], size);
  const installedRotor = finished.parts.find(
    (part) => part.motion === "rotor",
  )!;
  // Park the finished rotor as static construction geometry.
  body.merge(installedRotor.mesh, installedRotor.position, [0, 0, Math.PI / 8]);
  const landingZ =
    size === "small" ? depth / 2 - 0.03 : size === "large" ? 0.145 : 0.1;
  const terminals = offshoreConnections(body, size);
  const trayY = deckTop + 0.006;
  const trayX = Math.min(width * 0.34, 0.1);
  const trayStart = -depth * 0.4;
  const trayEnd = Math.min(landingZ, depth / 2);
  const gapStart = -depth * 0.18;
  const gapEnd = gapStart + 0.037;
  // Permanent external terminals sit above a deck cable that still has an open splice.
  body
    .box(
      [0, trayY, (trayStart - 0.022) / 2],
      [0.022, 0.012, -0.022 - trayStart],
      P.ink,
    )
    .box([trayX / 2, trayY, trayStart], [trayX, 0.012, 0.022], P.ink)
    .box(
      [trayX, trayY, (trayStart + gapStart) / 2],
      [0.022, 0.012, gapStart - trayStart],
      P.ink,
    )
    .box(
      [trayX, trayY, (gapEnd + trayEnd) / 2],
      [0.022, 0.012, trayEnd - gapEnd],
      P.ink,
    )
    .box([trayX, trayY + 0.008, gapStart], [0.029, 0.022, 0.016], P.timber);
  return facilityModel("offshore-wind", body, terminals);
}

const kiteDesigns = {
  small: {
    baseWidth: 0.242,
    baseDepth: 0.185,
    hallWidth: 0.17,
    hallDepth: 0.13,
    hallHeight: 0.067,
    wingHeight: 0.453,
    span: 0.72,
    chord: 0.78,
  },
  medium: {
    baseWidth: 0.3,
    baseDepth: 0.23,
    hallWidth: 0.23,
    hallDepth: 0.17,
    hallHeight: 0.085,
    wingHeight: 0.64,
    span: 1,
    chord: 1,
  },
  large: {
    baseWidth: 0.51,
    baseDepth: 0.37,
    hallWidth: 0.267,
    hallDepth: 0.22,
    hallHeight: 0.12,
    wingHeight: 0.665,
    span: 1.29,
    chord: 1.24,
  },
};

function airborne(
  size: FacilitySize,
  stage?: FacilityConstructionStage,
): MapModel {
  const body = new MeshBuilder();
  const {
    baseWidth,
    baseDepth,
    hallWidth,
    hallDepth,
    hallHeight,
    wingHeight,
    span,
    chord,
  } = kiteDesigns[size];
  base(body, baseWidth, baseDepth);
  const hallCenter = 0.0355 + hallHeight / 2;
  const winchSeats = size === "large" ? [-0.184, 0.184] : [0];
  const hallClosed = stage === undefined || stage >= 2;
  if (hallClosed) {
    body.box([0, hallCenter, 0], [hallWidth, hallHeight, hallDepth], P.cream);
  } else {
    body.box([0, 0.041, 0], [hallWidth, 0.01, hallDepth], P.rock);
  }
  if (stage === 0) {
    const width = size === "large" ? 0.095 : hallWidth * 0.64;
    for (const x of winchSeats) {
      body.box([x, 0.048, hallDepth * 0.36], [width, 0.024, 0.066], P.rock);
      for (const side of [-1, 1])
        body.box(
          [x + side * width * 0.32, 0.069, hallDepth * 0.36],
          [0.014, 0.018, 0.026],
          P.steel,
        );
    }
    return facilityModel("airborne-wind", body, []);
  }
  if (stage === 1) {
    const frameWidth = hallWidth / 2 - 0.014;
    const frameDepth = hallDepth / 2 - 0.014;
    for (const side of [-1, 1]) {
      body.box(
        [side * frameWidth, hallCenter, frameDepth],
        [0.027, hallHeight, 0.027],
        P.steel,
      );
      body.box(
        [side * frameWidth, hallCenter, -0.003],
        [0.027, hallHeight * 0.48, hallDepth - 0.022],
        P.cream,
      );
    }
    body.box(
      [0, hallCenter, -frameDepth],
      [hallWidth, hallHeight, 0.028],
      P.cream,
    );
    body.box(
      [0, 0.03 + hallHeight, frameDepth],
      [hallWidth, 0.018, 0.024],
      P.steel,
    );
  }
  const winchRadius = size === "small" ? 0.033 : 0.046;
  const launchDrum = new MeshBuilder()
    .cylinder(
      [0, 0, 0],
      winchRadius,
      winchRadius,
      size === "small" ? 0.086 : 0.13,
      P.steelShade,
      8,
    )
    .build();
  if (size === "large") {
    if (hallClosed) body.box([0, 0.162, 0], [0.285, 0.014, 0.238], P.steel);
    for (const x of winchSeats) {
      body.box([x, 0.052, 0.061], [0.095, 0.04, 0.132], P.steel);
      body.merge(launchDrum, [x, 0.093, 0.007], [Math.PI / 2, 0, 0]);
      if (stage === undefined)
        body.beam(
          [x, 0.13, 0.072],
          [0, wingHeight - 0.18, 0],
          0.005,
          P.steelShade,
        );
    }
    if (stage === undefined)
      body.beam(
        [0, wingHeight - 0.18, 0],
        [0, wingHeight, 0],
        0.005,
        P.steelShade,
      );
  } else {
    body.merge(
      launchDrum,
      size === "small" ? [-0.05, 0.075, 0.047] : [-0.065, 0.09, 0.065],
      [0, 0, -Math.PI / 2],
    );
    if (stage === undefined)
      body.beam(
        [0, size === "small" ? 0.101 : 0.12, 0],
        [0, wingHeight, 0],
        0.004,
        P.steelShade,
      );
  }
  if (stage === 1) return facilityModel("airborne-wind", body, []);

  let wingPosition: Vec3 = [0, wingHeight, 0];
  if (stage !== undefined) {
    const cradleDepth = hallDepth / 2 + 0.037;
    const cradleHeight = 0.082 + hallHeight;
    const wingY = stage === 2 ? cradleHeight + 0.02 : wingHeight * 0.63;
    wingPosition = [0, wingY, stage === 2 ? cradleDepth : 0.036];
    // Clear the two work trestles before the static tether test.
    if (stage === 2)
      for (const side of [-1, 1]) {
        const x = side * 0.19 * span;
        body.box(
          [x, cradleHeight + 0.005, cradleDepth],
          [0.07, 0.023, 0.042],
          P.earth,
        );
        for (const leg of [-1, 1])
          body.beam(
            [x + leg * 0.033, 0.028, cradleDepth + 0.017],
            [x + leg * 0.017, cradleHeight, cradleDepth],
            0.012,
            P.timber,
          );
      }
    if (size === "large") {
      const junction: Vec3 = [0, 0.18, cradleDepth + 0.031];
      for (const x of winchSeats)
        body.beam([x, 0.129, 0.11], junction, 0.005, P.steelShade);
      body.beam(junction, wingPosition, 0.006, P.steelShade);
    } else {
      const takeoff: Vec3 =
        size === "small" ? [0, 0.106, 0.047] : [0, 0.135, 0.065];
      body.beam(takeoff, wingPosition, 0.005, P.steelShade);
    }
  }
  const wing = new MeshBuilder();
  const outline: Vec3[] = [
    [-0.33, 0, 0.01],
    [-0.11, 0.025, -0.12],
    [0, 0.045, -0.075],
    [0.11, 0.025, -0.12],
    [0.33, 0, 0.01],
    [0.1, -0.015, 0.12],
    [0, -0.005, 0.075],
    [-0.1, -0.015, 0.12],
  ];
  const rim = outline.map(([x, y, z]): Vec3 => [x * span, y, z * chord]);
  for (let i = 0; i < rim.length; i++) {
    const a = rim[i],
      b = rim[(i + 1) % rim.length];
    wing.triangle([0, 0.045, 0], b, a, i % 2 ? P.mint : P.forestLight);
    wing.triangle([0, -0.018, 0], a, b, P.steel);
  }
  wing
    .beam(rim[0], [0, 0.045, 0], 0.004, P.steelShade)
    .beam([0, 0.045, 0], rim[4], 0.004, P.steelShade);
  return facilityModel(
    "airborne-wind",
    body,
    yardConnections(body, "airborne-wind", size, stage),
    [
      {
        mesh: wing.build(),
        position: wingPosition,
        ...(stage === undefined && { motion: "sway" }),
        castsShadow: true,
      },
      windows(body, 0, 0.08, hallDepth / 2 + 0.003, hallWidth - 0.09),
    ],
  );
}

function slopeAirborne(
  terrain: MapModel,
  size: FacilitySize,
  stage?: FacilityConstructionStage,
): MapModel {
  const { baseWidth, baseDepth } = kiteDesigns[size];
  const flat = getStructureModel("airborne-wind", [], size, stage);
  const [base, ...details] = flat.parts;
  const platform =
    surfaceClearance(terrain, 0, 0, baseWidth / 2, baseDepth / 2) + 0.011;
  const body = new MeshBuilder().merge(base.mesh, [0, platform, 0]);
  for (const x of [-baseWidth * 0.43, baseWidth * 0.43]) {
    for (const z of [-baseDepth * 0.39, baseDepth * 0.39]) {
      const bottom = surfaceHeight(terrain, x, z) - 0.012;
      body.box(
        [x, (platform + bottom) / 2, z],
        [0.026, platform - bottom, 0.026],
        P.steelShade,
      );
    }
  }
  const terminals = flat.terminals.map(([x, y, z]): Vec3 => [
    x,
    y + platform,
    z,
  ]);
  for (const [x, y, z] of terminals) {
    const bottom = surfaceHeight(terrain, x, z) - 0.006;
    body.cylinder(
      [x, bottom, z],
      0.014,
      0.01,
      Math.min(y - 0.016, platform + 0.008) - bottom,
      P.steelShade,
    );
  }
  return facilityModel(
    "airborne-wind",
    body,
    terminals,
    details.map((part) => {
      const [x, y, z] = part.position ?? [0, 0, 0];
      return { ...part, position: [x, y + platform, z] };
    }),
  );
}

const gasLayouts = {
  small: {
    vents: [0.132],
    ventZ: -0.1,
    ventHeight: 0.218,
    skids: [-0.146],
    skidY: 0.09,
    skidZ: -0.022,
    radius: 0.047,
    length: 0.155,
    pipeX: -0.194,
    pipeZ: 0.124,
  },
  medium: {
    vents: [0.03, 0.19],
    ventZ: -0.1,
    ventHeight: 0.3,
    skids: [-0.24],
    skidY: 0.105,
    skidZ: 0.12,
    radius: 0.066,
    length: 0.22,
    pipeX: -0.3,
    pipeZ: -0.15,
  },
  large: {
    vents: [-0.018, 0.14, 0.298],
    ventZ: -0.154,
    ventHeight: 0.37,
    skids: [-0.296, -0.183],
    skidY: 0.105,
    skidZ: -0.057,
    radius: 0.051,
    length: 0.25,
    pipeX: -0.337,
    pipeZ: 0.181,
  },
} as const;

function gasSkid(radius: number, length: number): MapMesh {
  return new MeshBuilder()
    .cylinder([0, 0, 0], radius, radius, length, P.steel, 8)
    .build();
}

function gasConstruction(
  size: FacilitySize,
  stage: FacilityConstructionStage,
): MapModel {
  const body = new MeshBuilder(),
    small = size === "small",
    large = size === "large";
  const {
    vents,
    ventZ,
    ventHeight,
    skids,
    skidY,
    skidZ,
    radius,
    length,
    pipeX,
    pipeZ,
  } = gasLayouts[size];
  const hallX = small ? 0.055 : large ? 0.105 : 0.075,
    hallZ = large ? -0.015 : 0.015,
    width = small ? 0.245 : large ? 0.47 : 0.4,
    depth = small ? 0.2 : large ? 0.33 : 0.28,
    eave = small ? 0.135 : large ? 0.228 : 0.18,
    roofRise = small ? 0.032 : large ? 0.055 : 0.045;
  const left = hallX - width / 2,
    right = hallX + width / 2,
    back = hallZ - depth / 2,
    front = hallZ + depth / 2;

  if (stage < 3)
    body.groundedBox([hallX, 0.054, hallZ], [width, depth], P.rock);

  const skid = stage ? gasSkid(radius, length) : undefined;
  for (const [i, x] of skids.entries()) {
    if (size === "medium")
      body.box(
        [x, 0.018, skidZ + length / 2],
        [radius * 2.15, 0.036, length],
        P.rock,
      );
    const bearingBottom = size === "medium" || stage === 0;
    for (const z of [skidZ + 0.035, skidZ + length - 0.035])
      body.groundedBox(
        [x, bearingBottom ? 0.079 : 0.065, z],
        [radius * (stage === 0 ? 1.65 : 1.2), 0.032],
        P.steel,
      );
    if (skid && (stage >= 2 || i === 0))
      body.merge(skid, [x, skidY, skidZ], [Math.PI / 2, 0, 0]);
  }

  for (const [i, x] of vents.entries()) {
    if (stage < 2) {
      body.cylinder([x, 0, ventZ], 0.034, 0.034, 0.067, P.steel, 8);
      continue;
    }
    const fullHeight = stage === 3;
    body.cylinder(
      [x, 0, ventZ],
      0.022,
      0.01804,
      0.03 + ventHeight * (fullHeight ? 1 : i === 0 ? 0.79 : 0.48),
      P.steelShade,
      8,
    );
    if (fullHeight)
      body.cylinder(
        [x, ventHeight - 0.005, ventZ],
        0.02266,
        0.02266,
        0.035,
        P.steel,
        8,
      );
  }

  if (stage === 1) {
    for (const z of [back, hallZ, front]) {
      body
        .box(
          [left, (eave + 0.05) / 2, z],
          [0.026, eave - 0.05, 0.026],
          P.steelShade,
        )
        .box(
          [right, (eave + 0.05) / 2, z],
          [0.026, eave - 0.05, 0.026],
          P.steelShade,
        )
        .beam([left, eave, z], [hallX, eave + roofRise, z], 0.012, P.steel)
        .beam([hallX, eave + roofRise, z], [right, eave, z], 0.012, P.steel);
    }
    body.beam(
      [hallX, eave + roofRise, back],
      [hallX, eave + roofRise, front],
      0.012,
      P.steelShade,
    );
  } else if (stage === 2) {
    const closedDepth = depth * 0.67;
    const closedCenter = back + closedDepth / 2;
    body.box(
      [hallX, (eave + 0.03) / 2, closedCenter],
      [width, eave - 0.03, closedDepth],
      P.cream,
    );
    gable(
      body,
      [hallX, eave, closedCenter],
      [width + 0.02, roofRise, closedDepth + 0.015],
      P.steel,
    );
    for (const x of [left, right])
      body
        .box(
          [x, (eave + 0.05) / 2, front],
          [0.026, eave - 0.05, 0.026],
          P.steelShade,
        )
        .beam([x, eave, back + closedDepth], [x, eave, front], 0.012, P.steel);
    body
      .beam(
        [left, eave, front],
        [hallX, eave + roofRise, front],
        0.012,
        P.steel,
      )
      .beam(
        [hallX, eave + roofRise, front],
        [right, eave, front],
        0.012,
        P.steel,
      );
  } else if (stage === 3) {
    body.groundedBox([hallX, eave, hallZ], [width, depth], P.cream);
    gable(
      body,
      [hallX, eave, hallZ],
      [width + 0.02, roofRise, depth + 0.02],
      P.steel,
    );

    // The capped fuel header stops at a test support before it reaches the hall.
    const capX = pipeX + (left - 0.015 - pipeX) * 0.35;
    body
      .beam([pipeX, 0.063, pipeZ], [capX, 0.063, pipeZ], 0.014, P.mint)
      .groundedBox([capX, 0.0695, pipeZ], [0.032, 0.035], P.earth);
    const glazing = windows(
      body,
      hallX + 0.005,
      small ? 0.082 : large ? 0.124 : 0.1,
      front + 0.004,
      small ? 0.17 : large ? 0.34 : 0.29,
    );
    return facilityModel(
      "gas",
      body,
      feederPosts(body, getStructureModel("gas", [], size).terminals),
      [glazing],
    );
  }

  return facilityModel("gas", body, []);
}

function thermal(
  kind: "gas" | "oil" | "coal" | "biomass",
  size: FacilitySize,
  high = false,
): MapModel {
  const body = new MeshBuilder(),
    moving: ModelPart[] = [];
  const small = size === "small",
    large = size === "large";
  const hallX = small ? 0.055 : large ? 0.105 : 0.075,
    hallZ = large ? -0.015 : 0.015,
    width = small ? 0.245 : large ? 0.47 : 0.4,
    depth = small ? 0.2 : large ? 0.33 : 0.28,
    eave = small ? 0.135 : large ? 0.228 : 0.18;
  body.withFinish(high ? STRUCTURE_FINISH.masonry : undefined, (wall) =>
    wall.box([hallX, eave / 2, hallZ], [width, eave, depth], P.cream),
  );
  const buildRoof = high ? seamedRoof : gable;
  buildRoof(
    body,
    [hallX, eave, hallZ],
    [width + 0.02, small ? 0.032 : large ? 0.055 : 0.045, depth + 0.02],
    kind === "biomass" ? P.forest : P.steel,
  );
  moving.push(
    windows(
      body,
      hallX + 0.005,
      small ? 0.082 : large ? 0.124 : 0.1,
      hallZ + depth / 2 + 0.004,
      small ? 0.17 : large ? 0.34 : 0.29,
    ),
  );
  const stack = (x: number, z: number, height: number, radius = 0.027) => {
    body.cylinder(
      [x, 0, z],
      radius,
      radius * 0.82,
      height + 0.03,
      P.steelShade,
      8,
    );
    body.cylinder(
      [x, height - 0.005, z],
      radius * 1.03,
      radius * 1.03,
      0.035,
      P.steel,
      8,
    );
    if (high) exhaustDetails(body, [x, 0, z], height, radius);
    moving.push(
      steam([x, height + 0.045, z]),
      steam([x, height + 0.045, z], 0.5),
    );
  };
  if (kind === "gas") {
    const {
      vents,
      ventZ,
      ventHeight,
      skids,
      skidY,
      skidZ,
      radius,
      length,
      pipeX,
      pipeZ,
    } = gasLayouts[size];
    for (const x of vents) stack(x, ventZ, ventHeight, 0.022);
    const skid = gasSkid(radius, length);
    for (const x of skids) {
      body.merge(skid, [x, skidY, skidZ], [Math.PI / 2, 0, 0]);
      for (const z of [skidZ + 0.035, skidZ + length - 0.035])
        body.groundedBox([x, 0.065, z], [radius * 1.2, 0.024], P.steelShade);
    }
    body.beam(
      [pipeX, 0.06, pipeZ],
      [hallX - width / 2 - 0.015, 0.06, pipeZ],
      0.014,
      P.mint,
    );
  } else if (kind === "oil") {
    const radius = small ? 0.061 : large ? 0.075 : 0.08,
      height = small ? 0.117 : large ? 0.178 : 0.15;
    const tanks = {
      small: [[-0.145, 0.028]],
      medium: [
        [-0.23, -0.1],
        [-0.23, 0.09],
      ],
      large: [
        [-0.275, -0.169],
        [-0.21, 0.002],
        [-0.31, 0.154],
      ],
    }[size];
    const tankShading = high ? "smooth" : "flat";
    for (const [tankX, z] of tanks) {
      body.withFinish(
        high ? STRUCTURE_FINISH.paintedMetal : undefined,
        (tank) =>
          tank
            .cylinder(
              [tankX, 0, z],
              radius,
              radius,
              height + 0.036,
              P.cream,
              8,
              tankShading,
            )
            .cylinder(
              [tankX, 0.036 + height, z],
              radius + 0.001,
              radius * 0.3125,
              0.035,
              P.steel,
              8,
              tankShading,
            ),
      );
      body.cylinder(
        [tankX, 0.085, z],
        radius + 0.001,
        radius + 0.001,
        0.013,
        P.steelShade,
        8,
      );
    }
    stack(
      small ? 0.132 : large ? 0.259 : 0.21,
      -0.11,
      small ? 0.266 : large ? 0.49 : 0.4,
    );
    if (large)
      body.beam(
        [-0.31, 0.075, 0.154],
        [-0.125, 0.075, 0.126],
        0.014,
        P.steelShade,
      );
  } else if (kind === "coal") {
    const {
      bunkerX,
      bunkerWidth,
      piles,
      pileLength,
      feed,
      discharge,
      chimneys,
    } = coalLayout(size);
    for (const z of piles) {
      body.groundedBox(
        [bunkerX, 0.115, z],
        [bunkerWidth, pileLength],
        P.steelShade,
      );
      gable(
        body,
        [bunkerX, 0.115, z],
        [bunkerWidth - 0.03, 0.07, pileLength - 0.04],
        P.ink,
      );
    }
    body.beam(feed, discharge, large ? 0.033 : 0.022, P.steelShade);
    for (const [x, z, height] of chimneys) stack(x, z, height, 0.031);
  } else {
    const radius = small ? 0.059 : large ? 0.077 : 0.082;
    const silos = {
      small: [[-0.143, -0.024, 0.144]],
      medium: [[-0.225, -0.02, 0.23]],
      large: [
        [-0.304, -0.119, 0.305],
        [-0.217, 0.064, 0.25],
      ],
    }[size];
    for (const [siloX, z, height] of silos) {
      body.cylinder([siloX, 0, z], radius, radius, height + 0.036, P.cream, 8);
      body.cylinder(
        [siloX, height + 0.036, z],
        radius + 0.005,
        0.02,
        small ? 0.048 : 0.06,
        P.forest,
        8,
      );
      for (const y of small ? [0.114] : [0.1, 0.21])
        body.cylinder(
          [siloX, y, z],
          radius + 0.002,
          radius + 0.002,
          0.01,
          P.steelShade,
          8,
        );
    }
    stack(
      small ? 0.138 : large ? 0.266 : 0.22,
      -0.11,
      small ? 0.246 : large ? 0.437 : 0.33,
    );
    body.groundedBox(
      [
        small ? -0.143 : large ? -0.243 : -0.19,
        large ? 0.09 : 0.0825,
        small ? 0.12 : large ? 0.183 : 0.155,
      ],
      [small ? 0.127 : large ? 0.224 : 0.19, large ? 0.07 : 0.055],
      P.timber,
    );
  }
  const terminals = high
    ? getStructureModel(kind, [], size).terminals
    : edgeTerminals(body);
  const result = facilityModel(
    kind,
    body,
    feederPosts(body, terminals),
    moving,
  );
  const apronZ = hallZ + depth / 2 + 0.029;
  if (high)
    result.nightLights = {
      source: "facility",
      pools: [
        [[hallX - width * 0.24, 0.006, apronZ], width * 0.34, 0.088, 0.69],
        [[hallX + width * 0.24, 0.006, apronZ], width * 0.32, 0.079, 0.6],
      ],
    };
  return result;
}

function oilConstruction(
  size: FacilitySize,
  stage: FacilityConstructionStage,
): MapModel {
  const body = new MeshBuilder();
  const small = size === "small",
    large = size === "large";
  if (stage === 3) {
    const finished = thermal("oil", size);
    body.merge(finished.parts[0].mesh);
    // A work stand still sits beside the front feeder while the joint is closed.
    const front = finished.terminals[3];
    body.box([front[0] + 0.04, 0.02, front[2]], [0.04, 0.04, 0.045], P.timber);
    return facilityModel(
      "oil",
      body,
      finished.terminals,
      finished.parts.filter(({ material }) => material === "facility-window"),
    );
  }
  const hallX = small ? 0.055 : large ? 0.105 : 0.075,
    hallZ = large ? -0.015 : 0.015,
    width = small ? 0.245 : large ? 0.47 : 0.4,
    depth = small ? 0.2 : large ? 0.33 : 0.28,
    eave = small ? 0.135 : large ? 0.228 : 0.18,
    stackX = small ? 0.132 : large ? 0.259 : 0.21,
    stackHeight = small ? 0.266 : large ? 0.49 : 0.4;
  const tanks = (
    {
      small: [[-0.145, 0.028]],
      medium: [
        [-0.23, -0.1],
        [-0.23, 0.09],
      ],
      large: [
        [-0.275, -0.169],
        [-0.21, 0.002],
        [-0.31, 0.154],
      ],
    } as const
  )[size];
  const radius = small ? 0.061 : large ? 0.075 : 0.08,
    tankHeight = small ? 0.117 : large ? 0.178 : 0.15;
  if (stage < 2) body.groundedBox([hallX, 0.06, hallZ], [width, depth], P.rock);
  for (const [x, z] of tanks) {
    if (stage < 2) {
      const footing = stage === 0 ? radius : radius - 0.014;
      body.cylinder([x, 0, z], footing, footing, 0.061, P.rock, 8);
    }
    if (stage === 1) {
      const outer = radius,
        inner = radius - 0.018,
        top = 0.036 + tankHeight * 0.73;
      const ring = (i: number, y: number, r: number): Vec3 => [
        x + r * Math.cos((i * TAU) / 8),
        y,
        z + r * Math.sin((i * TAU) / 8),
      ];
      for (let i = 0; i < 8; i++) {
        const j = i + 1;
        body
          .quad(
            ring(j, 0.036, outer),
            ring(i, 0.036, outer),
            ring(i, top, outer),
            ring(j, top, outer),
            P.cream,
          )
          .quad(
            ring(i, 0.061, inner),
            ring(j, 0.061, inner),
            ring(j, top, inner),
            ring(i, top, inner),
            P.steelShade,
          )
          .quad(
            ring(j, top, outer),
            ring(i, top, outer),
            ring(i, top, inner),
            ring(j, top, inner),
            P.steel,
          );
      }
    }
    if (stage === 2)
      body
        .cylinder([x, 0, z], radius, radius, 0.036 + tankHeight, P.cream, 8)
        .cylinder(
          [x, 0.036 + tankHeight, z],
          radius + 0.001,
          radius * 0.3125,
          0.035,
          P.steel,
          8,
        )
        .cylinder(
          [x, 0.085, z],
          radius + 0.001,
          radius + 0.001,
          0.013,
          P.steelShade,
          8,
        );
  }

  if (stage < 2)
    body.cylinder([stackX, 0, -0.11], 0.044, 0.044, 0.064, P.rockShade, 8);
  if (stage === 1) {
    const wall = eave * 0.79;
    body.box(
      [hallX, wall / 2 + 0.03, hallZ - depth / 2 + 0.014],
      [width, wall - 0.06, 0.028],
      P.cream,
    );
    for (const x of [
      hallX - width / 2 + 0.015,
      hallX,
      hallX + width / 2 - 0.015,
    ])
      for (const z of [hallZ - depth / 2 + 0.015, hallZ + depth / 2 - 0.015])
        body.box(
          [x, (wall + 0.06) / 2, z],
          [0.024, wall - 0.06, 0.024],
          P.steelShade,
        );
    body.box(
      [hallX, wall, hallZ + depth / 2 - 0.015],
      [width, 0.024, 0.024],
      P.steelShade,
    );
  }
  if (stage === 2) {
    body.groundedBox([hallX, eave, hallZ], [width, depth], P.cream);
    for (const z of [hallZ - depth * 0.38, hallZ, hallZ + depth * 0.38])
      body.box([hallX, eave, z], [width + 0.014, 0.024, 0.025], P.steelShade);
    body.cylinder(
      [stackX, 0, -0.11],
      0.027,
      0.023,
      0.03 + stackHeight * 0.74,
      P.steelShade,
      8,
    );

    const [tankX, tankZ] = tanks[tanks.length - 1];
    const hallInletX = large ? -0.125 : hallX - width / 4,
      hallInletZ = large ? 0.126 : hallZ + depth / 2 - 0.004;
    const pipePoint = (t: number): Vec3 => [
      tankX + (hallInletX - tankX) * t,
      0.075,
      tankZ + (hallInletZ - tankZ) * t,
    ];
    const outlet = pipePoint(0.52),
      inlet = pipePoint(0.76);
    body
      .beam(pipePoint(0), outlet, 0.014, P.steelShade)
      .beam(inlet, pipePoint(1), 0.014, P.steelShade);
    for (const [x, , z] of [outlet, inlet])
      body.groundedBox([x, 0.074, z], [0.022, 0.027], P.rockShade);
  }
  return facilityModel("oil", body, []);
}

function gasSteam(
  size: FacilitySize,
  stage?: FacilityConstructionStage,
): MapModel {
  const body = new MeshBuilder();
  const small = size === "small",
    large = size === "large";

  // The high boiler and its overhead steam pipe remain distinct from the lower turbine hall.
  const boilerX = small ? -0.111 : large ? -0.196 : -0.15,
    boilerZ = small ? -0.026 : large ? -0.052 : -0.04,
    boilerWidth = small ? 0.197 : large ? 0.315 : 0.25,
    boilerDepth = small ? 0.198 : large ? 0.337 : 0.25,
    boilerHeight = small ? 0.19 : large ? 0.349 : 0.266,
    boilerEave = 0.036 + boilerHeight;
  const hallX = small ? 0.112 : large ? 0.144 : 0.13,
    hallZ = large ? 0.03 : 0.023,
    hallWidth = small ? 0.216 : large ? 0.417 : 0.31,
    hallDepth = small ? 0.192 : large ? 0.326 : 0.26,
    hallHeight = small ? 0.093 : large ? 0.194 : 0.136,
    hallEave = 0.036 + hallHeight;

  if (stage === 0) {
    // Pour separate pads for the boiler and turbine hall.
    body
      .groundedBox(
        [boilerX, 0.066, boilerZ],
        [boilerWidth, boilerDepth],
        P.rock,
      )
      .groundedBox([hallX, 0.058, hallZ], [hallWidth, hallDepth], P.steel);
    for (const z of [-0.29, 0.29]) {
      body.box(
        [hallX, 0.07, hallZ + z * hallDepth],
        [hallWidth * 0.78, 0.024, 0.028],
        P.rock,
      );
    }
    return facilityModel("gas-steam", body, []);
  }

  body.groundedBox(
    [boilerX, boilerEave, boilerZ],
    [boilerWidth, boilerDepth],
    P.cream,
  );
  if (stage === 1) {
    const postSize = small ? 0.023 : 0.03;
    for (const side of [-1, 1]) {
      const x = hallX + (side * (hallWidth - postSize)) / 2;
      body.box(
        [x, hallEave - postSize / 2, hallZ],
        [postSize, postSize, hallDepth],
        P.steel,
      );
      for (const offset of [-1, 1]) {
        const z = hallZ + (offset * (hallDepth - postSize)) / 2;
        body.groundedBox([x, hallEave, z], [postSize, postSize], P.steelShade);
      }
    }
    for (const side of [-1, 1]) {
      body.box(
        [
          hallX,
          hallEave - postSize / 2,
          hallZ + (side * (hallDepth - postSize)) / 2,
        ],
        [hallWidth - 2 * postSize, postSize, postSize],
        P.steel,
      );
    }
    return facilityModel("gas-steam", body, []);
  }

  gable(
    body,
    [boilerX, boilerEave, boilerZ],
    [
      boilerWidth + 0.02,
      small ? 0.032 : large ? 0.053 : 0.041,
      boilerDepth + 0.02,
    ],
    P.steel,
  );
  body.groundedBox([hallX, hallEave, hallZ], [hallWidth, hallDepth], P.cream);
  gable(
    body,
    [hallX, hallEave, hallZ],
    [hallWidth + 0.02, small ? 0.027 : large ? 0.049 : 0.034, hallDepth + 0.02],
    P.steelShade,
  );
  const pipeZ = small ? -0.035 : large ? 0.052 : -0.07,
    pipeY = boilerEave - (small ? 0.036 : large ? 0.067 : 0.052),
    pipeX = hallX - 0.028,
    thickness = small ? 0.021 : large ? 0.037 : 0.027;
  const boilerOutlet = boilerX + boilerWidth / 2 - 0.001;
  const pipeGap = pipeX - boilerOutlet;
  body.beam(
    [boilerOutlet, pipeY, pipeZ],
    [stage === 2 ? boilerOutlet + pipeGap * 0.35 : pipeX, pipeY, pipeZ],
    thickness,
    P.steel,
    8,
  );
  body.beam(
    [pipeX, stage === 2 ? hallEave + (pipeY - hallEave) * 0.55 : pipeY, pipeZ],
    [pipeX, hallEave - 0.011, pipeZ],
    thickness,
    P.steel,
    8,
  );

  const doorY = small ? 0.072 : large ? 0.101 : 0.085,
    doorWidth = small ? 0.072 : large ? 0.129 : 0.098,
    doorHeight = small ? 0.072 : large ? 0.13 : 0.098,
    doorZ = boilerZ + boilerDepth / 2 + 0.007;
  if (stage === 3) {
    // Exposed busbars and the removed cover mark the remaining electrical work.
    body
      .box([boilerX, doorY, doorZ], [doorWidth, doorHeight, 0.016], P.ink)
      .groundedBox(
        [boilerX + doorWidth * 0.3, 0.052, doorZ + 0.049],
        [doorWidth, doorHeight * 0.65],
        P.steelShade,
      );
    for (const side of [-1, 1]) {
      body.box(
        [boilerX + side * doorWidth * 0.2, doorY, doorZ + 0.01],
        [0.014, doorHeight * 0.72, 0.008],
        P.timber,
      );
    }
  } else if (stage === undefined) {
    body.box(
      [boilerX, doorY, doorZ],
      [doorWidth, doorHeight, 0.016],
      P.steelShade,
    );
  }

  const moving: ModelPart[] = [];
  const chimney = (x: number, z: number, outletY: number, radius: number) => {
    if (stage === 2) {
      body.cylinder(
        [x, 0, z],
        radius,
        radius - 0.006,
        0.036 + (outletY - 0.036) * 0.65,
        P.steel,
        8,
      );
      return;
    }
    body
      .cylinder([x, 0, z], radius, radius - 0.01, outletY, P.steel, 8)
      .cylinder(
        [x, outletY - 0.03, z],
        radius - 0.003,
        radius - 0.003,
        0.03,
        P.steelShade,
        8,
      )
      .cylinder(
        [x, outletY, z],
        radius - 0.015,
        radius - 0.015,
        0.002,
        P.ink,
        8,
      );
    if (stage !== undefined) return;
    moving.push(
      steam([x, outletY + 0.012, z]),
      steam([x, outletY + 0.012, z], 0.5),
    );
  };
  chimney(
    small ? 0.193 : large ? 0.321 : 0.27,
    small ? 0.105 : 0.12,
    small ? 0.335 : large ? 0.55 : 0.473,
    small ? 0.032 : large ? 0.044 : 0.041,
  );
  if (large) chimney(0.26, -0.178, 0.483, 0.041);
  return facilityModel(
    "gas-steam",
    body,
    yardConnections(body, "gas-steam", size, stage),
    [
      windows(
        body,
        hallX,
        small ? 0.087 : large ? 0.135 : 0.113,
        hallZ + hallDepth / 2 + 0.004,
        small ? 0.152 : large ? 0.306 : 0.227,
      ),
      ...moving,
    ],
  );
}

function coalLayout(size: FacilitySize) {
  const small = size === "small",
    large = size === "large";
  const bunkerX = small ? -0.143 : large ? -0.25 : -0.225;
  const feed: Vec3 = [bunkerX + 0.005, 0.15, large ? 0.103 : 0.08],
    discharge: Vec3 = [
      small ? 0.02 : large ? 0.008 : -0.035,
      large ? 0.286 : small ? 0.159 : 0.22,
      0.02,
    ];
  const chimneys: Vec3[] = [
    [
      small ? 0.135 : large ? 0.29 : 0.21,
      -0.11,
      small ? 0.292 : large ? 0.55 : 0.43,
    ],
  ];
  if (large) chimneys.push([0.147, -0.145, 0.486]);
  return {
    bunkerX,
    bunkerWidth: small ? 0.105 : large ? 0.195 : 0.17,
    piles: small ? [0] : large ? [-0.123, 0.103] : [-0.025],
    pileLength: small ? 0.2 : large ? 0.195 : 0.29,
    feed,
    discharge,
    chimneys,
  };
}

function coalConstruction(
  size: FacilitySize,
  stage: FacilityConstructionStage,
): MapModel {
  const body = new MeshBuilder();
  const small = size === "small",
    large = size === "large";
  const { bunkerX, bunkerWidth, piles, pileLength, feed, discharge, chimneys } =
    coalLayout(size);
  const hallX = small ? 0.055 : large ? 0.105 : 0.075,
    hallZ = large ? -0.015 : 0.015,
    hallWidth = small ? 0.245 : large ? 0.47 : 0.4,
    hallDepth = small ? 0.2 : large ? 0.33 : 0.28,
    eave = small ? 0.135 : large ? 0.228 : 0.18;
  body.groundedBox([hallX, 0.056, hallZ], [hallWidth, hallDepth], P.rock);
  for (const [index, z] of piles.entries()) {
    body.groundedBox([bunkerX, 0.056, z], [bunkerWidth, pileLength], P.rock);
    if (stage === 0) continue;
    const wall = 0.018;
    for (const side of [-1, 1]) {
      body.box(
        [bunkerX + (side * (bunkerWidth - wall)) / 2, 0.085, z],
        [wall, 0.06, pileLength],
        P.steelShade,
      );
      body.box(
        [bunkerX, 0.085, z + (side * (pileLength - wall)) / 2],
        [bunkerWidth - 2 * wall, 0.06, wall],
        P.steelShade,
      );
    }
    if (stage === 3 || (stage === 2 && index === 0)) {
      const length = stage === 2 ? pileLength * 0.58 : pileLength - 0.04;
      const pileZ = z - (stage === 2 ? pileLength * 0.11 : 0);
      body.box(
        [bunkerX, 0.078, pileZ],
        [bunkerWidth - 0.038, 0.044, length],
        P.ink,
      );
      gable(
        body,
        [bunkerX, 0.1, pileZ],
        [bunkerWidth - 0.038, stage === 2 ? 0.061 : 0.085, length],
        P.ink,
      );
    }
  }

  const intermediate: Vec3 = [
    (feed[0] + discharge[0]) / 2,
    (feed[1] + discharge[1]) / 2,
    (feed[2] + discharge[2]) / 2,
  ];
  const trackHalfWidth = large ? 0.023 : 0.018;
  for (const [x, y, z] of [feed, intermediate, discharge]) {
    body.groundedBox([x, 0.06, z], [0.052, 0.05], P.rock);
    if (stage > 0) body.beam([x, 0.06, z], [x, y, z], 0.012, P.steelShade);
    if (stage === 1)
      body.beam(
        [x, y, z - trackHalfWidth],
        [x, y, z + trackHalfWidth],
        0.01,
        P.steelShade,
      );
  }
  if (stage === 1) {
    for (const side of [-1, 1]) {
      const offset = side * trackHalfWidth;
      body.beam(
        [feed[0], feed[1], feed[2] + offset],
        [discharge[0], discharge[1], discharge[2] + offset],
        0.009,
        P.steel,
      );
    }
  } else if (stage > 1) {
    body.beam(feed, discharge, large ? 0.033 : 0.022, P.steelShade);
    const top = stage === 2 ? eave * 0.72 : eave;
    body.box(
      [hallX, (top + 0.056) / 2, hallZ],
      [hallWidth, top - 0.056, hallDepth],
      P.cream,
    );
    if (stage === 3)
      gable(
        body,
        [hallX, eave, hallZ],
        [
          hallWidth + 0.02,
          small ? 0.032 : large ? 0.055 : 0.045,
          hallDepth + 0.02,
        ],
        P.steel,
      );
  }

  for (const [index, [x, z, height]] of chimneys.entries()) {
    body.cylinder([x, 0, z], 0.043, 0.04, 0.061, P.rock, 8);
    if (stage === 0) continue;
    const builtHeight =
      stage === 1
        ? height * 0.22
        : stage === 2
          ? height * (index ? 0.42 : 0.64)
          : height;
    body.cylinder(
      [x, stage === 3 ? 0.03 : 0.06, z],
      0.031,
      stage === 3 ? 0.031 * 0.82 : 0.03,
      builtHeight,
      P.steelShade,
      8,
    );
    if (stage === 3)
      body.cylinder(
        [x, height - 0.005, z],
        0.031 * 1.03,
        0.031 * 1.03,
        0.035,
        P.steel,
        8,
      );
  }

  if (stage !== 3) return facilityModel("coal", body, []);
  // The feeder cover is still on timber skids while the edge posts are landed.
  const coverX = small ? 0.184 : large ? 0.29 : 0.23,
    coverZ = small ? 0.148 : 0.181;
  for (const z of [coverZ - 0.014, coverZ + 0.014])
    body.groundedBox([coverX, 0.058, z], [0.074, 0.012], P.timber);
  body.box([coverX, 0.064, coverZ], [0.087, 0.012, 0.044], P.steel);
  const glazing = windows(
    body,
    hallX + 0.005,
    small ? 0.082 : large ? 0.124 : 0.1,
    hallZ + hallDepth / 2 + 0.004,
    small ? 0.17 : large ? 0.34 : 0.29,
  );
  return facilityModel(
    "coal",
    body,
    feederPosts(body, getStructureModel("coal", [], size).terminals),
    [glazing],
  );
}

function nuclear(
  size: FacilitySize,
  stage?: FacilityConstructionStage,
  high = false,
): MapModel {
  const body = new MeshBuilder();
  const site = {
    small: {
      pad: [0.46, 0.32],
      reactor: [0.114, -0.031],
      annex: [
        [0.074, 0.067, 0.093],
        [0.229, 0.081, 0.104],
      ],
      glazing: [0.075, 0.148, 0.145],
      switchgear: 0.172,
    },
    medium: {
      pad: [0.64, 0.4],
      reactor: [0.17, -0.04],
      annex: [
        [0.13, 0.075, 0.13],
        [0.32, 0.1, 0.13],
      ],
      glazing: [0.085, 0.198, 0.23],
      switchgear: 0.22,
    },
    large: {
      pad: [0.76, 0.46],
      reactor: [0.012, 0.048],
      annex: [
        [-0.104, 0.075, 0.158],
        [0.42, 0.1, 0.122],
      ],
      glazing: [0.085, 0.222, 0.3],
      switchgear: 0.246,
    },
  } as const;
  const layout = site[size];
  const shellSides = high ? 18 : 10;

  type ShellRing = readonly [height: number, radius: number];
  function openShell(
    x: number,
    z: number,
    profile: readonly ShellRing[],
    thickness: number,
    color: RGB,
  ): void {
    const point = (side: number, y: number, r: number): Vec3 => {
      const angle = (side * TAU) / 10;
      return [x + Math.cos(angle) * r, y, z + Math.sin(angle) * r];
    };
    for (let ring = 0; ring < profile.length - 1; ring++) {
      const [low, lr] = profile[ring],
        [high, hr] = profile[ring + 1];
      for (let a = 0; a < 10; a++) {
        const b = a + 1;
        body
          .quad(
            point(b, low, lr),
            point(a, low, lr),
            point(a, high, hr),
            point(b, high, hr),
            color,
          )
          .quad(
            point(a, low, lr - thickness),
            point(b, low, lr - thickness),
            point(b, high, hr - thickness),
            point(a, high, hr - thickness),
            P.steelShade,
          );
        if (ring === profile.length - 2)
          body.quad(
            point(a, high, hr),
            point(a, high, hr - thickness),
            point(b, high, hr - thickness),
            point(b, high, hr),
            P.steel,
          );
      }
    }
  }

  function coolingTower(
    x: number,
    z: number,
    profile: readonly ShellRing[],
    throatRadius: number,
    throatHeight: number,
    phase = 0,
  ): ModelPart[] {
    const [baseY, radius] = profile[0];
    body.cylinder([x, 0, z], radius, radius, baseY, P.rock, shellSides);
    if (stage === 0) {
      openShell(x, z, [profile[0], [baseY + 0.023, radius]], 0.025, P.rock);
      return [];
    }
    if (stage === 1 || stage === 2) {
      openShell(x, z, profile.slice(0, stage + 1), 0.017, P.cream);
      return [];
    }

    const [crest, rim] = profile[profile.length - 1];
    const ringPoint = (angle: number, y: number, radius: number): Vec3 => [
      x + Math.cos(angle) * radius,
      y,
      z + Math.sin(angle) * radius,
    ];
    for (let ring = 0; ring < profile.length - 1; ring++)
      for (let side = 0; side < shellSides; side++) {
        const a = (side * TAU) / shellSides,
          b = ((side + 1) * TAU) / shellSides;
        const [low, lr] = profile[ring],
          [high, hr] = profile[ring + 1];
        body.quad(
          ringPoint(b, low, lr),
          ringPoint(a, low, lr),
          ringPoint(a, high, hr),
          ringPoint(b, high, hr),
          P.cream,
        );
      }
    body.cylinder(
      [x, throatHeight, z],
      throatRadius,
      throatRadius,
      0.006,
      P.ink,
      shellSides,
    );
    for (let side = 0; side < shellSides; side++) {
      const a = (side * TAU) / shellSides,
        b = ((side + 1) * TAU) / shellSides;
      body.quad(
        ringPoint(a, crest, rim),
        ringPoint(a, crest, throatRadius),
        ringPoint(b, crest, throatRadius),
        ringPoint(b, crest, rim),
        P.steel,
      );
    }
    if (stage === 3) {
      if (phase === 0) {
        // An inspection bridge rests on the rim while the throat is tested.
        const bridgeZ = z + rim * 0.34;
        body.box(
          [x, crest + 0.006, bridgeZ],
          [rim * 1.88, 0.014, 0.034],
          P.timber,
        );
        const railZ = bridgeZ + 0.012;
        for (const side of [-1, 1])
          body.box(
            [x + side * rim * 0.77, crest + 0.026, railZ],
            [0.012, 0.04, 0.012],
            P.steelShade,
          );
        body.box(
          [x, crest + 0.044, railZ],
          [rim * 1.65, 0.012, 0.012],
          P.steelShade,
        );
      }
      return [];
    }
    return [
      steam([x, crest + 0.025, z], phase),
      steam([x, crest + 0.025, z], phase + 0.5),
    ];
  }

  const exhaust =
    size === "small"
      ? coolingTower(
          -0.112,
          -0.027,
          [
            [0.036, 0.097],
            [0.097, 0.071],
            [0.171, 0.052],
            [0.244, 0.076],
          ],
          0.06,
          0.221,
        )
      : size === "large"
        ? [
            ...coolingTower(
              -0.228,
              -0.081,
              [
                [0.036, 0.134],
                [0.142, 0.102],
                [0.291, 0.075],
                [0.432, 0.112],
              ],
              0.091,
              0.401,
            ),
            ...coolingTower(
              0.232,
              -0.087,
              [
                [0.036, 0.127],
                [0.131, 0.091],
                [0.249, 0.068],
                [0.386, 0.101],
              ],
              0.082,
              0.355,
              0.22,
            ),
          ]
        : coolingTower(
            -0.16,
            -0.035,
            [
              [0.036, 0.142],
              [0.125, 0.105],
              [0.24, 0.078],
              [0.365, 0.112],
            ],
            0.092,
            0.335,
          );

  // The containment roof stays visible between the cooling towers on the largest site.
  const [reactorX, reactorZ] = layout.reactor;
  const dome =
    size === "small"
      ? [
          [0.036, 0.082, 0.082, 0.085],
          [0.121, 0.082, 0.061, 0.047],
          [0.168, 0.061, 0.022, 0.024],
          [0.192, 0.022, 0, 0.008],
        ]
      : size === "large"
        ? [
            [0.036, 0.119, 0.119, 0.138],
            [0.174, 0.119, 0.092, 0.078],
            [0.252, 0.092, 0.035, 0.043],
            [0.295, 0.035, 0, 0.011],
          ]
        : [
            [0.036, 0.115, 0.115, 0.125],
            [0.161, 0.115, 0.089, 0.065],
            [0.226, 0.089, 0.035, 0.035],
            [0.261, 0.035, 0, 0.01],
          ];
  const [annexCenter, annexDimensions] = layout.annex;
  const [annexX, annexY, annexZ] = annexCenter;
  const [annexWidth, annexHeight, annexDepth] = annexDimensions;
  const [floor, wallRadius, , wallHeight] = dome[0];
  body.cylinder(
    [reactorX, 0, reactorZ],
    wallRadius,
    wallRadius,
    floor,
    P.rock,
    10,
  );
  if (stage === undefined || stage >= 2)
    body.groundedBox(
      [annexX, annexY + annexHeight / 2, annexZ],
      [annexWidth, annexDepth],
      P.cream,
    );
  if (stage === 0 || stage === 1 || stage === 2) {
    const profile: ShellRing[] = [
      [floor, wallRadius],
      [floor + (stage === 0 ? 0.023 : wallHeight), wallRadius],
    ];
    if (stage === 2) {
      const [spring, , roofRadius, roofHeight] = dome[1];
      profile.push([spring + roofHeight, roofRadius]);
    }
    openShell(
      reactorX,
      reactorZ,
      profile,
      0.022,
      stage === 0 ? P.rock : P.steel,
    );

    const [width, , depth] = annexDimensions;
    if (stage < 2)
      body.groundedBox([annexX, 0.052, annexZ], [width, depth], P.rock);
    if (stage === 1) {
      for (const sideX of [-1, 1])
        for (const sideZ of [-1, 1])
          body.box(
            [
              annexX + sideX * (width / 2 - 0.011),
              0.08,
              annexZ + sideZ * (depth / 2 - 0.011),
            ],
            [0.022, 0.058, 0.022],
            P.steelShade,
          );
      body.box(
        [annexX, 0.108, annexZ + depth / 2 - 0.011],
        [width, 0.022, 0.022],
        P.steelShade,
      );
    }
    return facilityModel("nuclear", body, []);
  }

  dome.forEach(([y, baseRadius, topRadius, height], ring) => {
    body.cylinder(
      [reactorX, y, reactorZ],
      baseRadius,
      topRadius,
      height,
      ring === 0 ? P.steel : P.cream,
      shellSides,
    );
  });

  if (size === "large") {
    body.box([annexX, 0.127, annexZ], [0.428, 0.014, 0.13], P.steel);
    body.groundedBox([0.218, 0.1315, 0.138], [0.121, 0.128], P.steel);
    body.box([0.218, 0.135, 0.138], [0.143, 0.014, 0.14], P.steelShade);
  }
  const [windowY, windowZ, windowWidth] = layout.glazing;
  const glazing = windows(body, annexX, windowY, windowZ, windowWidth);
  if (high)
    roofEquipment(
      body,
      [annexX, size === "large" ? 0.134 : annexY + annexHeight / 2, annexZ],
      annexWidth,
      annexDepth,
    );
  const terminals = high
    ? feederPosts(body, getStructureModel("nuclear", [], size).terminals)
    : yardConnections(body, "nuclear", size, stage);
  const result = facilityModel("nuclear", body, terminals, [
    glazing,
    ...exhaust,
  ]);
  if (high)
    result.nightLights = {
      source: "facility",
      pools: [
        [
          [annexX - windowWidth * 0.2, 0.006, windowZ + 0.027],
          windowWidth * 0.51,
          0.067,
          0.7,
        ],
        [
          [annexX + windowWidth * 0.37, 0.006, windowZ + 0.022],
          windowWidth * 0.42,
          0.054,
          0.58,
        ],
      ],
    };
  return result;
}

function reservoir(
  surface: MeshBuilder,
  waterLevelRange: NonNullable<ModelPart["waterLevelRange"]>,
): ModelPart {
  return {
    mesh: surface.build(),
    material: "water",
    waterLevelRange,
    castsShadow: false,
  };
}

function hydro(
  size: FacilitySize,
  stage?: FacilityConstructionStage,
  high = false,
): MapModel {
  const body = new MeshBuilder(),
    flow = new MeshBuilder(),
    spill = new MeshBuilder();
  const layout = {
    small: {
      span: 0.28,
      crest: 0.14,
      bow: 0.05,
      crestWidth: 0.032,
      reach: 0.34,
      house: [0.09, 0.078, 0.072],
    },
    medium: {
      span: 0.34,
      crest: 0.18,
      bow: 0.065,
      crestWidth: 0.037,
      reach: 0.385,
      house: [0.11, 0.092, 0.088],
    },
    large: {
      span: 0.36,
      crest: 0.21,
      bow: 0.075,
      crestWidth: 0.042,
      reach: 0.385,
      house: [0.1, 0.09, 0.095],
    },
  }[size];
  const { span, crest, bow, crestWidth, reach, house } = layout;
  const [houseW, houseD, houseH] = house;
  const poured = stage === undefined || stage >= 2;
  const abutmentHeight =
    stage === 0 ? crest * 0.28 : stage === 1 ? crest * 0.4 : crest * 0.5;
  // The abutments run behind the reservoir face to just past the wall ends,
  // so the wall is embedded in each bank rather than stopping short of it.
  const abutmentBack = DAM_WATER_CUT - 0.09;
  const abutmentFront = DAM_WATER_CUT + 0.065;
  // The rock shoes are deepest at the wall and taper into the banks.
  const abutmentSection = (
    x: number,
    base: number,
    top: number,
    inset: number,
  ): readonly [Vec3, Vec3, Vec3, Vec3] => [
    [x, base, abutmentBack],
    [x, top, abutmentBack + inset],
    [x, top, abutmentFront - inset],
    [x, base, abutmentFront],
  ];
  const bankColor = stage === 0 ? P.earth : P.rock;
  for (const sign of [-1, 1]) {
    const wall = abutmentSection(
      sign * (span - 0.016),
      WATERSHED_BANK_DEPTH,
      abutmentHeight * 1.13,
      0.012,
    );
    const bank = abutmentSection(
      sign * (reach + 0.01),
      -0.018,
      abutmentHeight * 0.38,
      0.032,
    );
    const [left, right] = sign < 0 ? [bank, wall] : [wall, bank];
    body
      .quad(left[0], left[3], left[2], left[1], bankColor)
      .quad(left[3], right[3], right[2], left[2], bankColor)
      .quad(right[0], left[0], left[1], right[1], bankColor)
      .quad(right[3], right[0], right[1], right[2], bankColor)
      .quad(left[1], left[2], right[2], right[1], bankColor);
  }
  if (stage === 0) {
    body.box([0, 0.028, DAM_WATER_CUT], [span * 1.6, 0.056, 0.036], P.timber);
    return facilityModel("hydro", body, []);
  }

  const panelCount = 16;
  const damHeight = stage === 1 ? crest * 0.52 : crest;
  const toe = WATERSHED_BANK_DEPTH;
  const radius = (span * span + bow * bow) / (2 * bow);
  // Both edges follow the arch toward the reservoir. The lower wall widens
  // toward the tailwater so it still encloses the reservoir split below the crest.
  const archZ = (x: number) =>
    DAM_WATER_CUT - 0.014 + radius - bow - Math.sqrt(radius * radius - x * x);
  const depthBelowCrest = (y: number) => (damHeight - y) / (damHeight - toe);
  const upstreamZ = (x: number, y: number) =>
    archZ(x) - 0.014 * depthBelowCrest(y);
  const downstreamZ = (x: number, y: number) =>
    archZ(x) +
    crestWidth +
    (0.108 - 0.077 * (x / span) ** 2) * depthBelowCrest(y);
  const crestConcrete = high ? rgb("#d0c7b6") : rgb("#DCE4E4");
  const wallConcrete = high ? rgb("#afa99c") : P.steel;
  const wallSection = (x: number): readonly [Vec3, Vec3, Vec3, Vec3] => [
    [x, toe, upstreamZ(x, toe)],
    [x, damHeight, upstreamZ(x, damHeight)],
    [x, damHeight, downstreamZ(x, damHeight)],
    [x, toe, downstreamZ(x, toe)],
  ];
  const deckEdge = ([x, y, z]: Vec3, fraction: number): Vec3 => [
    x,
    y,
    z + crestWidth * fraction,
  ];
  let section = wallSection(-span);
  body.quad(section[0], section[3], section[2], section[1], P.steelShade);
  for (let i = 1; i <= panelCount; i++) {
    const next = wallSection(-span + (i * 2 * span) / panelCount);
    body.quad(section[3], next[3], next[2], section[2], wallConcrete);
    body.quad(next[0], section[0], section[1], next[1], P.steelShade);
    if (poured) {
      const leftUpstream = deckEdge(section[1], 0.21);
      const leftDownstream = deckEdge(section[1], 0.79);
      const rightUpstream = deckEdge(next[1], 0.21);
      const rightDownstream = deckEdge(next[1], 0.79);
      body
        .quad(section[1], leftUpstream, rightUpstream, next[1], crestConcrete)
        .quad(
          leftUpstream,
          leftDownstream,
          rightDownstream,
          rightUpstream,
          P.steel,
        )
        .quad(
          leftDownstream,
          section[2],
          next[2],
          rightDownstream,
          crestConcrete,
        );
      if (high) {
        // Coping follows the curve on both sides of the service road.
        spillwayCoping(body, section[1], next[1], crestWidth);
      }
    } else {
      body.quad(section[1], section[2], next[2], next[1], crestConcrete);
    }
    section = next;
  }
  body.quad(section[3], section[0], section[1], section[2], P.steelShade);

  const notch = size === "large" ? 0.07 : 0.05;
  const spillTop = damHeight - 0.018;
  const spillBottom = 0.018;
  const lip = notch * 0.72;
  const chuteZ = (x: number, y: number) => downstreamZ(x, y) + 0.005;
  const gateTopZ = chuteZ(lip, spillTop);
  const gateBottomZ = chuteZ(notch, spillBottom);
  const spillTopZ = gateTopZ + 0.003;
  const plungeZ = chuteZ(notch, toe) + 0.007;
  const chuteRise = spillTop - toe;
  const chuteRun = plungeZ - spillTopZ;
  if (poured) {
    body.quad(
      [-notch, spillBottom, gateBottomZ],
      [notch, spillBottom, gateBottomZ],
      [lip, spillTop, gateTopZ],
      [-lip, spillTop, gateTopZ],
      P.steelShade,
    );
    if (stage === 3)
      body.box(
        [0, spillTop - 0.028, chuteZ(0, spillTop - 0.028)],
        [notch * 1.4, 0.026, 0.018],
        P.timber,
      );
    if (stage === undefined) {
      spill.quad(
        [-notch, toe, plungeZ],
        [notch, toe, plungeZ],
        [lip, spillTop, spillTopZ],
        [-lip, spillTop, spillTopZ],
        P.riverWater,
      );
      const tilt = Math.atan2(-chuteRun, chuteRise);
      for (const t of [0.28, 0.57, 0.85]) {
        flow.box(
          [0, spillTop - chuteRise * t, spillTopZ + chuteRun * t + 0.007],
          [notch * 0.86, 0.005, 0.006],
          P.riverWater,
          [tilt, 0, 0],
        );
      }
    }
    // Short dry toe. It stays on the face and does not become a second pond.
    body.box(
      [0, 0.01, downstreamZ(0, 0.01) + 0.006],
      [notch * 2, 0.012, 0.016],
      P.steel,
    );
  }

  // Leave room for the full roof downstream of the right abutment.
  const roofDepth = houseD + 0.014;
  const houseX = span * 0.76;
  // Sit the powerhouse downstream of the toe so the face does not cut the roof.
  const houseZ =
    Math.max(downstreamZ(houseX, 0) + 0.02, abutmentFront + 0.012) +
    roofDepth / 2;
  if (stage === 1) {
    body.box([houseX, 0.02, houseZ], [houseW, 0.04, houseD], P.earth);
    return facilityModel("hydro", body, []);
  }
  body.box([houseX, houseH / 2, houseZ], [houseW, houseH, houseD], P.cream);
  if (stage === 2) {
    body.box(
      [houseX, houseH + 0.006, houseZ],
      [houseW + 0.012, 0.012, houseD + 0.012],
      P.steel,
    );
    return facilityModel("hydro", body, []);
  }
  const buildRoof = high ? seamedRoof : gable;
  buildRoof(
    body,
    [houseX, houseH, houseZ],
    [houseW + 0.016, 0.02, roofDepth],
    P.steel,
  );
  const penstockY = crest * 0.42;
  for (const dx of [-0.028, 0.028]) {
    const x = span * 0.42 + dx;
    body.beam(
      [x, penstockY, downstreamZ(x, penstockY) - 0.002],
      [houseX - houseW / 2 + 0.004, houseH * 0.45, houseZ - houseD * 0.15],
      0.012,
      P.steel,
      6,
    );
  }
  const glazing = windows(
    body,
    houseX,
    houseH * 0.55,
    houseZ + houseD / 2 + 0.003,
    houseW * 0.62,
  );
  const terminals = high
    ? feederPosts(body, getStructureModel("hydro", [], size).terminals)
    : yardConnections(body, "hydro", size, stage);
  if (stage === 3) return facilityModel("hydro", body, terminals, [glazing]);

  return facilityModel("hydro", body, terminals, [
    glazing,
    {
      mesh: spill.build(),
      material: "spillway-water",
      hideWhenInactive: true,
      castsShadow: false,
      receivesShadow: true,
    },
    {
      ...effect(flow.build(), "flow"),
      material: "spillway-water",
      // Move along the sheet so the strips retain their clearance through the cycle.
      flowAmplitude: [0, chuteRise * 0.08, -chuteRun * 0.08],
    },
  ]);
}

function geothermal(
  size: FacilitySize,
  stage?: FacilityConstructionStage,
): MapModel {
  const body = new MeshBuilder();
  const small = size === "small",
    large = size === "large";
  const site = {
    small: {
      pad: [0.459, 0.32],
      hall: [
        [0.066, 0.08, 0.025],
        [0.272, 0.09, 0.171],
      ],
      roof: [
        [0.066, 0.125, 0.025],
        [0.288, 0.027, 0.186],
      ],
      glazing: [0.078, 0.114, 0.178],
      switchgear: 0.181,
    },
    medium: {
      pad: [0.64, 0.4],
      hall: [
        [0.105, 0.09, 0.06],
        [0.38, 0.12, 0.24],
      ],
      roof: [
        [0.105, 0.15, 0.06],
        [0.4, 0.035, 0.26],
      ],
      glazing: [0.09, 0.183, 0.25],
      switchgear: 0.22,
    },
    large: {
      pad: [0.752, 0.46],
      hall: [
        [0.13, 0.11, -0.046],
        [0.39, 0.162, 0.246],
      ],
      roof: [
        [0.13, 0.191, -0.046],
        [0.413, 0.043, 0.265],
      ],
      glazing: [0.114, 0.08, 0.255],
      switchgear: 0.227,
    },
  } as const;
  const layout = site[size];
  const [, padDepth] = layout.pad;
  const [hallCenter, hallDimensions] = layout.hall;
  const [roofBase, roofDimensions] = layout.roof;
  const [windowY, windowZ, windowWidth] = layout.glazing;
  const [hallX, hallY, hallZ] = hallCenter;
  const [width, hallHeight, depth] = hallDimensions;
  const wells = small
    ? [[-0.16, 0.067, 0.185]]
    : large
      ? [
          [-0.278, -0.128, 0.312],
          [-0.212, 0.022, 0.27],
          [-0.288, 0.166, 0.227],
        ]
      : [
          [-0.235, -0.09, 0.24],
          [-0.15, 0.1, 0.19],
        ];
  const pipeRadius = small ? 0.016 : large ? 0.022 : 0.019;
  const collarRadius = small ? 0.027 : 0.035;
  if (stage === 0 || stage === 1) {
    const trenchX = small ? -0.079 : large ? -0.11 : -0.068;
    const trenchLength = padDepth * (stage === 0 ? 0.56 : 0.73);
    const trenchZ = stage === 0 ? -padDepth * 0.085 : 0;
    body.groundedBox([trenchX, 0.042, trenchZ], [0.057, trenchLength], P.ink);
    for (const x of [trenchX - 0.04, trenchX + 0.04])
      body.groundedBox(
        [x, 0.058, trenchZ],
        [0.023, trenchLength],
        P.earthShade,
      );

    const footingY = 0.059;
    body.groundedBox([hallX, footingY, hallZ], [width, depth], P.rock);
    for (const [x, z, height] of wells) {
      body
        .cylinder([x, 0, z], collarRadius, collarRadius, 0.06, P.ink)
        .cylinder(
          [x, 0.06, z],
          collarRadius * 0.82,
          collarRadius * 0.82,
          0.012,
          P.rock,
        );
      if (stage === 1)
        body.cylinder(
          [x, 0.072, z],
          pipeRadius,
          pipeRadius,
          height * 0.59 - 0.072,
          P.steel,
          6,
        );
    }

    if (stage === 1) {
      const frameTop = roofBase[1] - 0.008;
      const left = hallX - width * 0.43,
        right = hallX + width * 0.43,
        back = hallZ - depth * 0.42,
        front = hallZ + depth * 0.42;
      for (const x of large ? [left, hallX, right] : [left, right])
        for (const z of [back, front])
          body.box(
            [x, (footingY + frameTop) / 2, z],
            [0.024, frameTop - footingY, 0.024],
            P.steelShade,
          );
      for (const z of [back, front])
        body.box(
          [hallX, frameTop, z],
          [width * 0.88, 0.021, 0.022],
          P.steelShade,
        );
      for (const x of [left, right])
        body.box(
          [x, frameTop, hallZ],
          [0.022, 0.021, depth * 0.84],
          P.steelShade,
        );
    }
    return facilityModel("geothermal", body, []);
  }

  body.groundedBox(
    [hallX, hallY + hallHeight / 2, hallZ],
    [width, depth],
    P.cream,
  );
  gable(body, roofBase, roofDimensions, P.steel);
  const glazing = windows(body, hallCenter[0], windowY, windowZ, windowWidth);
  for (const [x, z, height] of wells) {
    const returnX = large ? -0.11 : x + (small ? 0.081 : 0.1);
    const returnY = small ? 0.09 : large ? 0.145 : 0.13;
    body.cylinder([x, 0, z], collarRadius, collarRadius, 0.06, P.ink);
    body.beam([x, 0.045, z], [x, height, z], pipeRadius, P.steel, 6);
    if (stage === 2) {
      const capX = x + (returnX - x) * 0.58;
      const capWidth = pipeRadius * 2.4;
      body
        .beam([x, height, z], [capX, height, z], pipeRadius, P.steel, 6)
        .box([capX, height, z], [0.012, capWidth, capWidth], P.timber)
        .groundedBox([capX, 0.06, z], [0.032, 0.043], P.rockShade)
        .box(
          [capX, (height - pipeRadius + 0.06) / 2, z],
          [0.017, height - pipeRadius - 0.06, 0.021],
          P.steelShade,
        );
      continue;
    }
    body.beam([x, height, z], [returnX, height, z], pipeRadius, P.steel, 6);
    body.beam(
      [returnX, height, z],
      [returnX, returnY, z],
      pipeRadius,
      P.steel,
      6,
    );
    body.box([x, height - 0.045, z], [0.05, 0.012, 0.05], P.mint);
  }
  if (large && stage !== 2) {
    // Three doglegs feed a common header connected to the process hall.
    body
      .beam(
        [-0.11, 0.145, -0.151],
        [-0.11, 0.145, 0.184],
        0.024,
        P.steelShade,
        6,
      )
      .beam([-0.11, 0.145, 0.02], [0.06, 0.145, 0.02], 0.024, P.steel, 6)
      .box([-0.11, 0.145, 0.093], [0.061, 0.061, 0.018], P.mint)
      .cylinder([0.254, 0, 0.149], 0.061, 0.061, 0.165, P.steel, 8)
      .cylinder([0.254, 0.165, 0.149], 0.061, 0.035, 0.027, P.cream, 8)
      .beam(
        [0.254, 0.171, 0.149],
        [0.254, 0.171, 0.049],
        0.018,
        P.steelShade,
        6,
      );
  } else if (small && stage !== 2) {
    body.beam([-0.079, 0.09, 0.067], [-0.054, 0.09, 0.067], 0.016, P.steel, 6);
  }

  const vents = small
    ? [[0.136, 0.113, -0.046, 0.107, 0.238]]
    : large
      ? [
          [0.108, 0.191, -0.132, 0.173, 0.384],
          [0.271, 0.191, -0.102, 0.126, 0.339],
        ]
      : [[0.2, 0.15, -0.075, 0.14, 0.31]];
  const exhaust: ModelPart[] = [];
  for (const [x, y, z, height, outlet] of vents) {
    const radius = small ? 0.019 : large ? 0.028 : 0.025;
    body.cylinder(
      [x, y, z],
      radius,
      radius,
      stage === 2 ? height * 0.48 : height,
      P.steel,
      6,
    );
    if (stage === undefined)
      exhaust.push(steam([x, outlet, z]), steam([x, outlet, z], 0.5));
  }
  if (stage === 2) return facilityModel("geothermal", body, [], [glazing]);
  if (stage === 3) {
    const front = getStructureModel("geothermal", [], size).terminals[3];
    body.box([front[0] + 0.035, 0.02, front[2]], [0.04, 0.04, 0.04], P.timber);
  }
  return facilityModel(
    "geothermal",
    body,
    yardConnections(body, "geothermal", size, stage),
    [glazing, ...exhaust],
  );
}

const batteryCabinets = {
  small: [[0, -0.02, 0.17, 0.18, 0.206]],
  medium: [
    [-0.16, 0, 0.21, 0.26, 0.27],
    [0.16, 0, 0.21, 0.26, 0.27],
  ],
  large: [
    [-0.235, -0.119, 0.201, 0.201, 0.32],
    [0.235, -0.119, 0.201, 0.201, 0.32],
    [-0.139, 0.108, 0.201, 0.201, 0.253],
    [0.139, 0.108, 0.201, 0.201, 0.253],
  ],
} as const;

type BatteryCabinet = readonly [
  x: number,
  z: number,
  width: number,
  depth: number,
  height: number,
];

function batteryCabinet(
  body: MeshBuilder,
  size: FacilitySize,
  [x, z, width, depth, height]: BatteryCabinet,
  flow?: MeshBuilder,
): void {
  const face = z + depth / 2;
  const indicatorY = 0.19 + (height - 0.27) * 0.6;
  const panelWidth = width * 0.5;
  const panelHeight = size === "small" ? 0.069 : 0.1;
  body.groundedBox([x, 0.035, z], [width, depth], P.rock);
  body.box([x, 0.035 + height / 2, z], [width, height, depth], P.cream);
  const cap = size === "small" ? 0.097 : 0.13;
  body.box([x, 0.042 + height, z], [cap, 0.016, cap], P.steelShade);
  body.box(
    [x, indicatorY, face + 0.003],
    [panelWidth, panelHeight, 0.006],
    flow ? P.mint : P.ink,
  );
  for (const y of [0.085, 0.105])
    body.box([x, y, face + 0.004], [width - 0.09, 0.006, 0.007], P.steelShade);
  flow?.box(
    [x, indicatorY, face + 0.009],
    [panelWidth * (2 / 3), 0.008, 0.005],
    P.cream,
  );
}

function batteryConstruction(
  size: FacilitySize,
  stage: FacilityConstructionStage,
): MapModel {
  const body = new MeshBuilder();

  const cabinets = batteryCabinets[size];
  const openBays = size === "large" ? 2 : 1;
  for (const [index, cabinet] of cabinets.entries()) {
    if (stage === 3 || (stage === 2 && index < cabinets.length - openBays)) {
      batteryCabinet(body, size, cabinet);
      continue;
    }
    const [x, z, width, depth, height] = cabinet;
    body.groundedBox([x, 0.057, z], [width, depth], P.rock);
    if (stage === 0) {
      const aisle = z + depth / 2 + 0.015;
      body.groundedBox([x, 0.048, aisle], [width, 0.02], P.steelShade);
      body.box([x, 0.045, z], [0.021, 0.015, depth], P.steelShade);
      continue;
    }
    const thickness = 0.016;
    const top = 0.035 + height;
    const sides = [x - (width - thickness) / 2, x + (width - thickness) / 2];
    const ends = [z - (depth - thickness) / 2, z + (depth - thickness) / 2];
    for (const side of sides) {
      for (const end of ends)
        body.box(
          [side, (top + 0.057) / 2, end],
          [thickness, top - 0.057, thickness],
          P.steelShade,
        );
      body.box([side, top, z], [thickness, thickness, depth], P.steel);
    }
    for (const end of ends)
      body.box(
        [x, top, end],
        [width - thickness * 2, thickness, thickness],
        P.steel,
      );

    for (const y of [0.094, 0.094 + height * 0.32]) {
      body.box(
        [x, y, z],
        [width - 0.024, 0.012, depth - thickness],
        P.steelShade,
      );
      if (stage === 2)
        body.box(
          [x, y + 0.024, z],
          [width - 0.038, 0.036, depth * 0.62],
          P.ink,
        );
    }
  }

  if (stage < 3) return facilityModel("battery", body, []);

  const front = getStructureModel("battery", [], size).terminals[3];
  body.box([front[0] + 0.04, 0.02, front[2]], [0.04, 0.04, 0.04], P.timber);
  return facilityModel(
    "battery",
    body,
    feederPosts(body, getStructureModel("battery", [], size).terminals),
  );
}

function ironAirFootings(
  body: MeshBuilder,
  x: number,
  width: number,
  depth: number,
  top: number,
): void {
  const offset = depth / 2 - 0.025;
  for (const z of [-offset, offset])
    body.groundedBox([x, top, z], [width, 0.055], P.rock);
}

function storage(kind: "battery" | "iron-air", size: FacilitySize): MapModel {
  const body = new MeshBuilder(),
    flow = new MeshBuilder();

  if (kind === "battery") {
    for (const cabinet of batteryCabinets[size])
      batteryCabinet(body, size, cabinet, flow);
  } else {
    for (const { x, width, depth, height, fans, slats } of ironAirLayouts[
      size
    ]) {
      const face = depth / 2;
      const louverY = 0.07 + height / 2;
      const louverHeight = size === "small" ? 0.071 : 0.095;
      ironAirFootings(body, x, width, depth, 0.035);
      body.box([x, 0.035 + height / 2, 0], [width, height, depth], P.cream);
      body.box(
        [x, 0.049 + height, 0],
        [width + 0.03, 0.03, depth + 0.03],
        P.steel,
      );
      body.box(
        [x, louverY, face + 0.003],
        [width - 0.1, louverHeight, 0.007],
        P.steelShade,
      );
      const slatSpacing = (width - 0.16) / (slats - 1);
      for (let i = 0; i < slats; i++)
        body.box(
          [x + (i - (slats - 1) / 2) * slatSpacing, louverY, face + 0.01],
          [0.013, louverHeight, 0.008],
          P.steel,
        );
      const fanRadius =
        size === "small" ? 0.044 : size === "medium" ? 0.055 : 0.079;
      for (const offset of fans) {
        const fanX = x + offset;
        body.cylinder(
          [fanX, 0.065 + height, 0],
          fanRadius,
          fanRadius,
          0.006,
          P.steelShade,
          8,
        );
        const fanBlade = fanRadius * (0.04 / 0.055);
        body.beam(
          [fanX - fanBlade, 0.072 + height, 0],
          [fanX + fanBlade, 0.072 + height, 0],
          0.005,
          P.steel,
        );
        if (size === "large")
          body.beam(
            [fanX, 0.072 + height, -fanBlade],
            [fanX, 0.072 + height, fanBlade],
            0.005,
            P.steel,
          );
        body.box([fanX, 0.085, face + 0.005], [0.12, 0.045, 0.007], P.mint);
        flow.box([fanX, 0.085, face + 0.012], [0.075, 0.008, 0.005], P.cream);
      }
    }
  }
  return facilityModel(kind, body, feederPosts(body, edgeTerminals(body)), [
    effect(flow.build(), "flow"),
  ]);
}

const ironAirLayouts = {
  small: [
    { x: 0, width: 0.34, depth: 0.235, height: 0.17, fans: [0], slats: 4 },
  ],
  medium: [
    {
      x: 0,
      width: 0.58,
      depth: 0.29,
      height: 0.23,
      fans: [-0.15, 0.15],
      slats: 7,
    },
  ],
  large: [
    {
      x: -0.181,
      width: 0.321,
      depth: 0.31,
      height: 0.305,
      fans: [0],
      slats: 4,
    },
    {
      x: 0.181,
      width: 0.321,
      depth: 0.31,
      height: 0.27,
      fans: [0],
      slats: 4,
    },
  ],
};

function ironAirConstruction(
  size: FacilitySize,
  stage: FacilityConstructionStage,
): MapModel {
  const body = new MeshBuilder();

  const small = size === "small";
  const fanRadius = small ? 0.044 : size === "medium" ? 0.055 : 0.079;
  for (const [unit, { x, width, depth, height, fans, slats }] of ironAirLayouts[
    size
  ].entries()) {
    const face = depth / 2;
    // The upper intake and lower exhaust ducts will land on these two plinth lines.
    ironAirFootings(body, x, width, depth, 0.062);
    if (stage === 0) {
      for (const side of [-1, 1])
        body.groundedBox(
          [x + side * (width / 2 - 0.028), 0.068, 0],
          [0.044, depth - 0.06],
          P.steelShade,
        );
      continue;
    }

    const floor = 0.06;
    const wallHeight = stage === 1 ? height * 0.67 : height - 0.025;
    const wallY = floor + wallHeight / 2;
    const rim = floor + wallHeight;
    const post = 0.025;
    for (const side of [-1, 1]) {
      const edge = x + (side * (width - post)) / 2;
      for (const z of [-face + post / 2, face - post / 2])
        body.box([edge, wallY, z], [post, wallHeight, post], P.steelShade);
      const sideHeight = stage === 1 ? wallHeight * 0.52 : wallHeight;
      body.box(
        [edge, floor + sideHeight / 2, 0],
        [0.021, sideHeight, depth - post * 2],
        P.cream,
      );
    }
    body
      .box(
        [x, wallY, -face + post / 2],
        [width - post * 2, wallHeight, post],
        P.cream,
      )
      .box([x, 0.072, 0], [width - 0.04, 0.025, depth - 0.04], P.steelShade)
      .box(
        [x, 0.093, -face * 0.45],
        [width - 0.075, 0.036, face * 0.72],
        P.ink,
      );
    if (stage === 1) {
      body.box(
        [x, rim - post / 2, face - post / 2],
        [width - post * 2, post, post],
        P.steelShade,
      );
      continue;
    }

    // The open slot below the louvers exposes the unfinished lower access panel.
    const louverY = 0.07 + height / 2;
    const louverHeight = small ? 0.071 : 0.095;
    body
      .box(
        [x, louverY, face - 0.025],
        [width - 0.052, louverHeight, 0.021],
        P.ink,
      )
      .box(
        [x, rim - post / 2, face - post / 2],
        [width - post * 2, post, post],
        P.cream,
      )
      .box(
        [x, louverY - louverHeight / 2, face - 0.013],
        [width - post * 2, 0.014, 0.023],
        P.steelShade,
      );
    const slatSpacing = (width - 0.16) / (slats - 1);
    for (let i = 0; i < slats; i++) {
      const slatX = x + (i - (slats - 1) / 2) * slatSpacing;
      body.box(
        [slatX, louverY, face + 0.002],
        [0.015, louverHeight, 0.011],
        P.steel,
      );
    }

    // Bridge the fan wells with transverse roof panels, leaving any unfitted well open.
    const roofY = 0.049 + height;
    const opening = fanRadius + 0.007;
    const roofFront = face + 0.015;
    for (const side of [-1, 1])
      body.box(
        [x, roofY, (side * (roofFront + opening)) / 2],
        [width + 0.03, 0.03, roofFront - opening],
        P.steel,
      );
    let roofEdge = x - width / 2 - 0.015;
    for (const offset of fans) {
      const fanX = x + offset;
      const nextEdge = fanX - opening;
      body
        .box(
          [(roofEdge + nextEdge) / 2, roofY, 0],
          [nextEdge - roofEdge, 0.03, 2 * opening],
          P.steel,
        )
        .box(
          [fanX, roofY - 0.025, 0],
          [2 * opening, 0.018, 0.028],
          P.steelShade,
        );
      roofEdge = fanX + opening;
      // The single-fan model stays fanless until commissioning. Pair installs begin on the left.
      if (stage === 2 && (small || unit > 0 || offset > 0)) continue;
      body
        .cylinder(
          [fanX, roofY + 0.014, 0],
          opening + 0.009,
          opening + 0.009,
          0.008,
          P.steelShade,
          8,
        )
        .beam(
          [fanX - fanRadius * 0.72, roofY + 0.022, 0],
          [fanX + fanRadius * 0.72, roofY + 0.022, 0],
          0.005,
          P.steel,
        );
      if (size === "large")
        body.beam(
          [fanX, roofY + 0.022, -fanRadius * 0.72],
          [fanX, roofY + 0.022, fanRadius * 0.72],
          0.005,
          P.steel,
        );
    }
    const right = x + width / 2 + 0.015;
    body.box(
      [(roofEdge + right) / 2, roofY, 0],
      [right - roofEdge, 0.03, 2 * opening],
      P.steel,
    );

    if (stage === 3) {
      // The replacement hatch is leaning against the face, beside the exposed access slot.
      const hatchWidth = width * 0.29;
      body.box(
        [x - width * 0.28, 0.077, face + 0.013],
        [hatchWidth, 0.086, 0.012],
        P.cream,
        [-0.21, 0, 0],
      );
    }
  }
  return facilityModel(
    "iron-air",
    body,
    stage === 3
      ? feederPosts(body, getStructureModel("iron-air", [], size).terminals)
      : [],
  );
}

function pumpedHydro(
  size: FacilitySize,
  stage?: FacilityConstructionStage,
): MapModel {
  const body = new MeshBuilder();
  const layout = {
    small: {
      base: [0.46, 0.38],
      upper: [-0.103, -0.086, 0.179, 0.245, 0.156],
      lower: [0.111, 0.105, 0.066, 0.213, 0.146],
      pipe: [
        [0.027, 0.154, -0.086],
        [0.07, 0.154, -0.086],
        [0.07, 0.076, 0.032],
        [-0.065, 0.076, 0.086],
      ],
      indicators: [
        [0.047, 0.154, -0.086],
        [0.07, 0.115, -0.027],
        [0.005, 0.076, 0.058],
      ],
      house: [-0.14, 0.104, 0.151, 0.111, 0.087, 0.094],
    },
    medium: {
      base: [0.66, 0.45],
      upper: [-0.13, -0.105, 0.26, 0.33, 0.2],
      lower: [0.17, 0.13, 0.075, 0.26, 0.17],
      pipe: [
        [0.048, 0.22, -0.1],
        [0.105, 0.22, -0.1],
        [0.105, 0.09, 0.035],
        [-0.1, 0.09, 0.11],
      ],
      indicators: [
        [0.07, 0.22, -0.1],
        [0.105, 0.15, -0.03],
        [0, 0.09, 0.07],
      ],
      house: [-0.19, 0.13, 0.21, 0.15, 0.12, 0.14],
    },
    large: {
      base: [0.76, 0.5],
      upper: [-0.135, -0.122, 0.335, 0.421, 0.224],
      lower: [0.17, 0.145, 0.1, 0.339, 0.217],
      pipe: [
        [0.084, 0.278, -0.115],
        [0.158, 0.278, -0.115],
        [0.082, 0.116, 0.025],
        [-0.093, 0.116, 0.109],
      ],
      indicators: [
        [0.123, 0.278, -0.115],
        [0.12, 0.197, -0.045],
        [-0.006, 0.116, 0.067],
      ],
      house: [-0.209, 0.148, 0.246, 0.172, 0.16, 0.163],
    },
  } as const;
  const site = layout[size];
  const basin = (
    [x, z, top, width, depth]: readonly [
      number,
      number,
      number,
      number,
      number,
    ],
    upper: boolean,
  ) => {
    const bottom = Math.max(0.037, top * 0.24);
    body.box(
      [x, bottom / 2, z],
      [width, bottom, depth],
      stage === undefined ? P.steelShade : P.rock,
    );
    if (stage === 0) return undefined;

    const wallHeight = stage === 1 ? top * 0.62 + 0.018 : top + 0.03;
    const wallCenter = stage === 1 ? wallHeight / 2 : top / 2 + 0.015;
    for (const sign of [-1, 1]) {
      body.box(
        [x + (sign * width) / 2, wallCenter, z],
        [0.025, wallHeight, depth + 0.025],
        P.cream,
      );
      body.box(
        [x, wallCenter, z + (sign * depth) / 2],
        [width, wallHeight, 0.025],
        P.cream,
      );
    }
    if (size === "large" && upper)
      for (const sign of [-1, 1])
        body.box(
          [x + (sign * width) / 2, top * 0.22, z],
          [0.057, top * 0.44, depth + 0.022],
          P.steel,
        );
    if (stage === 3 && upper) {
      // A removable pressure-test walkway seats across the dry upper basin.
      const walkZ = z + depth / 4;
      body.box(
        [x, wallHeight + 0.008, walkZ],
        [width + 0.028, 0.016, 0.044],
        P.timber,
      );
      for (const xPost of [x - width / 2, x + width / 2])
        body.box(
          [xPost, wallHeight + 0.034, walkZ],
          [0.012, 0.042, 0.012],
          P.steelShade,
        );
      body.box(
        [x, wallHeight + 0.054, walkZ],
        [width + 0.014, 0.012, 0.012],
        P.steelShade,
      );
    }
    if (stage !== undefined) return undefined;

    const left = x - width / 2 + 0.011;
    const right = x + width / 2 - 0.011;
    const back = z - depth / 2 + 0.011;
    const front = z + depth / 2 - 0.011;
    const water = new MeshBuilder().quad(
      [left, top, back],
      [left, top, front],
      [right, top, front],
      [right, top, back],
      P.water,
    );
    // Stored energy tracks the upper basin. The lower basin declines as the upper fills.
    const empty = bottom - top - 0.001;
    const full = 0.01;
    return reservoir(water, upper ? [empty, full] : [full, empty]);
  };
  const upper = basin(site.upper, true);
  const lower = basin(site.lower, false);
  const [x, z, width, depth, height, windowWidth] = site.house;
  if (stage !== undefined) {
    const anchorWidth = size === "large" ? 0.079 : 0.046;
    const laneCenter = size === "large" ? 0.023 : 0;
    for (const [pipeX, pipeY, pipeZ] of [site.pipe[1], site.pipe[2]]) {
      body.groundedBox(
        [pipeX, 0.052, pipeZ + laneCenter],
        [0.05, anchorWidth],
        P.rock,
      );
      if (stage >= 2) {
        const saddleTop = pipeY - 0.009;
        body.box(
          [pipeX, (saddleTop + 0.052) / 2, pipeZ + laneCenter],
          [0.024, saddleTop - 0.052, anchorWidth * 0.88],
          P.timber,
        );
      }
    }
    if (stage < 2) {
      body.groundedBox([x, 0.06, z], [width, depth], P.rock);
      return facilityModel("pumped-hydro", body, []);
    }
  }

  const segments = stage === 2 ? 2 : site.pipe.length - 1;
  for (let i = 0; i < segments; i++) {
    const a = site.pipe[i];
    const b = site.pipe[i + 1];
    body.beam(a, b, size === "small" ? 0.016 : 0.022, P.steel, 8);
    if (size === "large")
      body.beam(
        [a[0], a[1], a[2] + 0.046],
        [b[0], b[1], b[2] + 0.046],
        0.017,
        P.steelShade,
        8,
      );
  }
  body.groundedBox([x, 0.017 + height, z], [width, depth], P.cream);
  const eave = 0.017 + height;
  if (stage === 2) {
    gable(
      body,
      [x, eave, z - depth / 4],
      [width + 0.02, 0.025, depth / 2 + 0.02],
      P.steel,
    );
    body.box([x, eave, z + depth * 0.4], [width, 0.014, 0.017], P.steelShade);
    return facilityModel("pumped-hydro", body, []);
  }
  gable(body, [x, eave, z], [width + 0.02, 0.025, depth + 0.02], P.steel);
  const glazing = windows(
    body,
    x,
    0.025 + height / 2,
    z + depth / 2 + 0.003,
    windowWidth,
  );
  const terminals = yardConnections(body, "pumped-hydro", size, stage);
  if (!upper || !lower)
    return facilityModel("pumped-hydro", body, terminals, [glazing]);

  const flow = new MeshBuilder();
  for (const [x, y, z] of site.indicators)
    flow.box([x, y, z], [0.02, 0.025, 0.02], P.mint);
  return facilityModel("pumped-hydro", body, terminals, [
    glazing,
    upper,
    lower,
    effect(flow.build(), "flow"),
  ]);
}

const citySizes = {
  "city-small": "small",
  "city-medium": "medium",
  "city-large": "large",
} as const satisfies Record<`city-${CitySizeType}`, CitySizeType>;
type CityStructureKind = keyof typeof citySizes;

function isCityKind(kind: StructureKind): kind is CityStructureKind {
  return kind.startsWith("city-");
}

const facilityFactories: Record<
  FacilityStructureKind,
  (
    size: FacilitySize,
    stage?: FacilityConstructionStage,
    terrain?: MapModel,
  ) => MapModel
> = {
  solar: (size, stage, terrain) =>
    terrain
      ? slopeSolar(terrain, false, size, stage)
      : solar(false, size, stage),
  "solar-hail-damaged": (size, stage, terrain) =>
    terrain
      ? slopeSolar(terrain, stage === undefined, size, stage)
      : solar(stage === undefined, size, stage),
  wind: (size, stage, terrain) =>
    stage === undefined
      ? wind("wind", size, terrain)
      : onshoreWindConstruction(size, stage, terrain),
  "offshore-wind": (size, stage) =>
    stage === undefined
      ? wind("offshore-wind", size)
      : offshoreWindConstruction(size, stage),
  "airborne-wind": (size, stage, terrain) =>
    terrain ? slopeAirborne(terrain, size, stage) : airborne(size, stage),
  gas: (size, stage) =>
    stage === undefined ? thermal("gas", size) : gasConstruction(size, stage),
  "gas-combined-cycle": (size, stage) =>
    stage === undefined
      ? thermal("gas", size)
      : gasCombinedCycleConstruction(size, stage),
  "gas-steam": gasSteam,
  oil: (size, stage) =>
    stage === undefined ? thermal("oil", size) : oilConstruction(size, stage),
  coal: (size, stage) =>
    stage === undefined ? thermal("coal", size) : coalConstruction(size, stage),
  biomass: (size, stage) =>
    stage === undefined
      ? thermal("biomass", size)
      : biomassConstruction(size, stage),
  nuclear: (size, stage) => nuclear(size, stage),
  hydro: (size, stage) => hydro(size, stage),
  geothermal,
  "enhanced-geothermal": (size, stage) =>
    stage === undefined
      ? geothermal(size)
      : enhancedGeothermalConstruction(size, stage),
  battery: (size, stage) =>
    stage === undefined
      ? storage("battery", size)
      : batteryConstruction(size, stage),
  "iron-air": (size, stage) =>
    stage === undefined
      ? storage("iron-air", size)
      : ironAirConstruction(size, stage),
  "pumped-hydro": pumpedHydro,
};

// The art options live beside each site's original geometry so equipment follows its
// documented footprint and grade. Construction retains its stage-specific equipment.
const highFacilityFactories: Partial<
  Record<
    FacilityStructureKind,
    (size: FacilitySize, terrain?: MapModel) => MapModel
  >
> = {
  solar: (size, terrain) =>
    terrain
      ? slopeSolar(terrain, false, size, undefined, true)
      : solar(false, size, undefined, true),
  "solar-hail-damaged": (size, terrain) =>
    terrain
      ? slopeSolar(terrain, true, size, undefined, true)
      : solar(true, size, undefined, true),
  wind: (size, terrain) => wind("wind", size, terrain, true),
  "offshore-wind": (size) => wind("offshore-wind", size, undefined, true),
  gas: (size) => thermal("gas", size, true),
  oil: (size) => thermal("oil", size, true),
  coal: (size) => thermal("coal", size, true),
  biomass: (size) => thermal("biomass", size, true),
  nuclear: (size) => nuclear(size, undefined, true),
  hydro: (size) => hydro(size, undefined, true),
};

/** Share city geometry by sector combination and facility geometry by nameplate tier. */
export function getStructureModel(
  kind: StructureKind,
  growth: readonly CityGrowthSector[] = [],
  size: FacilitySize = "medium",
  stage?: FacilityConstructionStage,
  terrain?: MapModel,
  quality: "standard" | "high" = "standard",
  trackers = false,
): MapModel {
  // These technologies share operating artwork with their conventional counterparts.
  const resolvedKind =
    stage === undefined && kind === "gas-combined-cycle"
      ? "gas"
      : stage === undefined && kind === "enhanced-geothermal"
        ? "geothermal"
        : kind;
  const isCity = isCityKind(resolvedKind);
  const facility = !isCity && resolvedKind !== "tower";
  const highFactory =
    facility && stage === undefined && quality === "high"
      ? highFacilityFactories[resolvedKind]
      : undefined;
  const highCity = isCity && quality === "high";
  const tracking =
    trackers &&
    stage === undefined &&
    (kind === "solar" || kind === "solar-hail-damaged");
  const variant = tracking
    ? `${kind}:tracked:${size}`
    : facility && size !== "medium"
      ? `${resolvedKind}:${size}`
      : isCity && growth.length
        ? `${resolvedKind}:${growth.join("-").toLowerCase()}`
        : resolvedKind;
  const key =
    facility && stage !== undefined
      ? `${variant}:construction:${stage}`
      : highFactory ||
          highCity ||
          (resolvedKind === "tower" && quality === "high")
        ? `${variant}:high`
        : variant;
  let cache = models;
  if (terrain) {
    cache = fittedModels.get(terrain) ?? new Map();
    fittedModels.set(terrain, cache);
  }
  const cached = cache.get(key);
  if (cached) return cached;
  const result = tracking
    ? trackedSolar(
        size,
        terrain,
        kind === "solar-hail-damaged",
        quality === "high",
      )
    : isCity
      ? city(citySizes[resolvedKind], growth, key, highCity)
      : resolvedKind === "tower"
        ? tower(1, key, quality === "standard")
        : highFactory
          ? highFactory(size, terrain)
          : facilityFactories[resolvedKind](size, stage, terrain);
  const modelKey = terrain
    ? `structure:${key}:on:${terrain.key}`
    : `structure:${key}`;
  const keyed = result.key === modelKey ? result : { ...result, key: modelKey };
  cache.set(key, keyed);
  return keyed;
}
