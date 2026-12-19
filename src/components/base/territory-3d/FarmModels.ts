import { addContactPatch } from "./ContactShadows";
import { MeshBuilder } from "./MeshBuilder";
import { PALETTE, rgb } from "./Palette";
import type { RGB, Vec3 } from "./Types";

type Point = readonly [x: number, z: number];
type VergePoint = readonly [x: number, z: number, halfWidth: number];
type Parcel = readonly [
  west: number,
  north: number,
  east: number,
  south: number,
];
type Crop = "grain" | "stubble" | "pasture" | "orchard";
interface FarmField {
  bounds: Parcel;
  crop: Crop;
  accessAtFarEnd?: boolean;
}
interface Farm {
  fields: readonly FarmField[];
  barn?: Point;
  trees: readonly Point[];
}

const crops = {
  grain: [rgb("#D2BB76"), rgb("#CAB370")],
  stubble: [rgb("#BDA886"), rgb("#B5A080")],
  pasture: rgb("#92B280"),
  orchard: rgb("#9CAF7C"),
} as const;
const orchardGreen = rgb("#688A61");
const plaster = rgb("#E4D8B7");
const roof = rgb("#A0644D");
const gravel = rgb("#C2B89D");
const trackEarth = rgb("#B3AC90");
const FIELD_Y = 0.0015; // Above the turf and below projected shadows.
const MARGIN_Y = 0.0023; // Separate lanes from crop faces at access points.
const BARN_HALF_WIDTH = 0.056;
const BARN_HALF_DEPTH = 0.035;
const TREE_RADIUS = 0.028;

// Adjacent US parcels often share a survey bearing. All four holdings use
// the same ground-plane axes; the map camera supplies the foreshortening.
const BEARING = Math.PI / 12;
const COS = Math.cos(BEARING);
const SIN = Math.sin(BEARING);
const farmPoint = (x: number, y: number, z: number): Vec3 => [
  x * COS - z * SIN,
  y,
  x * SIN + z * COS,
];

const farms: readonly Farm[] = [
  {
    // A mown hay meadow and an adjoining pasture with a farmyard at the lane.
    fields: [
      {
        bounds: [-0.41, -0.21, -0.13, 0.17],
        crop: "grain",
        accessAtFarEnd: true,
      },
      { bounds: [-0.115, -0.21, 0.15, 0.035], crop: "pasture" },
    ],
    barn: [-0.046, 0.105],
    trees: [
      [0.069, 0.115],
      [0.129, 0.132],
    ],
  },
  {
    // An orchard block across a grass lane from a harvested field.
    fields: [
      { bounds: [0.16, -0.245, 0.43, 0.07], crop: "orchard" },
      {
        bounds: [-0.075, -0.245, 0.142, -0.015],
        crop: "stubble",
        accessAtFarEnd: true,
      },
    ],
    trees: [],
  },
  {
    // Three long row-crop parcels share a headland along their east ends.
    fields: [
      { bounds: [-0.23, -0.36, 0.245, -0.252], crop: "pasture" },
      { bounds: [-0.3, -0.239, 0.245, -0.133], crop: "grain" },
      { bounds: [-0.3, -0.12, 0.05, -0.028], crop: "stubble" },
    ],
    trees: [
      [0.286, -0.224],
      [0.284, -0.149],
      [0.287, -0.079],
    ],
  },
  {
    // A grazing farm with two paddocks and a hayfield south of the barn.
    fields: [
      { bounds: [0.005, 0.035, 0.35, 0.222], crop: "pasture" },
      { bounds: [0.005, 0.238, 0.2, 0.362], crop: "pasture" },
      { bounds: [-0.245, 0.154, -0.012, 0.362], crop: "grain" },
    ],
    barn: [-0.086, 0.087],
    trees: [
      [-0.203, 0.093],
      [-0.246, 0.048],
    ],
  },
];

// High Quality adds a different working lane and field margin to each surveyed
// layout. They stay inside the tile so adjoining parcels can meet cleanly.
const farmMargins: readonly {
  track: readonly VergePoint[];
  verge: readonly VergePoint[];
  scrub: readonly VergePoint[];
}[] = [
  {
    track: [
      [0.0335, 0.081, 0.015],
      [0.076, 0.081, 0.019],
      [0.122, 0.061, 0.017],
      [0.144, 0.045, 0.013],
    ],
    verge: [
      [-0.41, -0.229, 0.002],
      [-0.349, -0.23, 0.015],
      [-0.279, -0.223, 0.009],
      [-0.204, -0.219, 0.002],
    ],
    scrub: [
      [-0.367, -0.231, 0.021],
      [-0.341, -0.237, 0.013],
      [-0.321, -0.23, 0.017],
      [-0.3, -0.225, 0.01],
    ],
  },
  {
    track: [
      [-0.05, -0.001, 0.014],
      [0.038, 0.026, 0.017],
      [0.131, 0.052, 0.016],
      [0.177, 0.083, 0.014],
    ],
    verge: [
      [-0.09, -0.174, 0.002],
      [-0.094, -0.129, 0.013],
      [-0.091, -0.088, 0.009],
      [-0.086, -0.039, 0.002],
    ],
    scrub: [
      [-0.1, -0.143, 0.013],
      [-0.1, -0.125, 0.018],
      [-0.095, -0.106, 0.012],
      [-0.09, -0.09, 0.009],
    ],
  },
  {
    track: [
      [-0.269, -0.014, 0.012],
      [-0.313, -0.022, 0.015],
      [-0.321, -0.093, 0.018],
      [-0.316, -0.175, 0.014],
    ],
    verge: [
      [-0.353, -0.163, 0.002],
      [-0.361, -0.125, 0.01],
      [-0.357, -0.091, 0.013],
      [-0.346, -0.056, 0.002],
    ],
    scrub: [
      [-0.361, -0.136, 0.011],
      [-0.368, -0.123, 0.019],
      [-0.36, -0.105, 0.015],
      [-0.356, -0.086, 0.008],
    ],
  },
  {
    track: [
      [-0.223, 0.14, 0.013],
      [-0.187, 0.132, 0.015],
      [-0.173, 0.1, 0.016],
      [-0.169, 0.079, 0.014],
    ],
    verge: [
      [-0.232, 0.379, 0.002],
      [-0.174, 0.382, 0.015],
      [-0.1, 0.381, 0.01],
      [-0.038, 0.372, 0.002],
    ],
    scrub: [
      [-0.195, 0.39, 0.011],
      [-0.177, 0.386, 0.019],
      [-0.155, 0.383, 0.014],
      [-0.138, 0.379, 0.008],
    ],
  },
];

function clearsPad([west, north, east, south]: Parcel, halfWidth: number) {
  if (!halfWidth) return true;
  const [x, , z] = farmPoint((west + east) / 2, 0, (north + south) / 2);
  const w = (east - west) / 2,
    d = (south - north) / 2;
  return (
    Math.abs(x) - (COS * w + SIN * d) >= halfWidth ||
    Math.abs(z) - (SIN * w + COS * d) >= halfWidth
  );
}

function groundRect(
  builder: MeshBuilder,
  west: number,
  north: number,
  east: number,
  south: number,
  color: RGB,
) {
  builder.quad(
    farmPoint(west, FIELD_Y, north),
    farmPoint(west, FIELD_Y, south),
    farmPoint(east, FIELD_Y, south),
    farmPoint(east, FIELD_Y, north),
    color,
  );
}

function tree(
  builder: MeshBuilder,
  x: number,
  z: number,
  contacts?: MeshBuilder,
) {
  const [tx, , tz] = farmPoint(x, 0, z);
  if (contacts)
    addContactPatch(contacts, {
      x: tx,
      z: tz,
      width: TREE_RADIUS * 1.64,
      depth: TREE_RADIUS * 1.42,
      opacity: 0.45,
    });
  builder
    .cylinder([tx, 0, tz], 0.006, 0.006, 0.02, PALETTE.timber, 4)
    .cylinder(
      [tx, 0.014, tz],
      TREE_RADIUS * 0.67,
      TREE_RADIUS,
      0.023,
      orchardGreen,
      5,
    )
    .cylinder(
      [tx, 0.037, tz],
      TREE_RADIUS,
      TREE_RADIUS * 0.45,
      0.02,
      orchardGreen,
      5,
    );
}

function field(
  floor: MeshBuilder,
  relief: MeshBuilder | undefined,
  { bounds, crop, accessAtFarEnd }: FarmField,
  marginColor?: RGB,
  contacts?: MeshBuilder,
) {
  const [west, north, east, south] = bounds;
  const width = east - west,
    depth = south - north;
  if (crop === "orchard" || crop === "pasture") {
    groundRect(floor, ...bounds, crops[crop]);
    if (crop === "orchard" && relief) {
      for (let row = 0; row < 4; row++)
        for (let column = 0; column < 3; column++)
          tree(
            relief,
            west + (width * (column + 0.5)) / 3,
            north + (depth * (row + 0.5)) / 4,
            contacts,
          );
    }
    return;
  }
  // Run the swaths along the parcel, leaving room to turn at the access end.
  const colors = crops[crop];
  const alongX = width > depth;
  const count = Math.max(3, Math.round(Math.min(width, depth) / 0.038));
  const rowLength = alongX ? width : depth;
  const headland = marginColor ? 0.04 : 0.018;
  const turnAtFarEnd = marginColor && accessAtFarEnd;
  const turnStart = turnAtFarEnd ? rowLength - headland : 0;
  const turnEnd = turnAtFarEnd ? rowLength : headland;
  const turnColor: RGB = marginColor
    ? [
        colors[0][0] * 0.55 + marginColor[0] * 0.45,
        colors[0][1] * 0.55 + marginColor[1] * 0.45,
        colors[0][2] * 0.55 + marginColor[2] * 0.45,
      ]
    : colors[0];
  if (alongX)
    groundRect(
      floor,
      west + turnStart,
      north,
      west + turnEnd,
      south,
      turnColor,
    );
  else
    groundRect(
      floor,
      west,
      north + turnStart,
      east,
      north + turnEnd,
      turnColor,
    );

  const rowStart = turnAtFarEnd ? 0 : headland;
  const rowEnd = turnAtFarEnd ? turnStart : rowLength;
  for (let i = 0; i < count; i++) {
    const start = i / count,
      end = (i + 1) / count;
    // The outside machine passes stop short at opposite corners.
    const near = rowStart + (marginColor && i === 0 ? 0.009 : 0);
    const far = rowEnd - (marginColor && i === count - 1 ? 0.006 : 0);
    if (alongX)
      groundRect(
        floor,
        west + near,
        north + depth * start,
        west + far,
        north + depth * end,
        colors[i % 2],
      );
    else
      groundRect(
        floor,
        west + width * start,
        north + near,
        west + width * end,
        north + far,
        colors[i % 2],
      );
  }
}

function strip(
  floor: MeshBuilder,
  path: readonly VergePoint[],
  color: RGB,
  clear: number,
) {
  const edges = path.map(([x, z, width], i) => {
    const before = path[Math.max(0, i - 1)];
    const after = path[Math.min(path.length - 1, i + 1)];
    const dx = after[0] - before[0];
    const dz = after[1] - before[1];
    const offset = width / Math.hypot(dx, dz);
    return [
      [x + dz * offset, z - dx * offset],
      [x - dz * offset, z + dx * offset],
    ] as const;
  });
  for (let i = 1; i < edges.length; i++) {
    const [right, left] = edges[i - 1];
    const [nextRight, nextLeft] = edges[i];
    const corners = [right, left, nextLeft, nextRight];
    const xs = corners.map(([x]) => x);
    const zs = corners.map(([, z]) => z);
    if (
      !clearsPad(
        [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)],
        clear,
      )
    )
      continue;
    const [a, b, c, d] = corners.map(([x, z]) => farmPoint(x, MARGIN_Y, z));
    floor.quad(a, b, c, d, color);
  }
}

function shrub(
  relief: MeshBuilder,
  [x, z, radius]: VergePoint,
  color: RGB,
  clear: number,
) {
  if (!clearsPad([x - radius, z - radius, x + radius, z + radius], clear))
    return;
  const a = farmPoint(x - radius, FIELD_Y, z - radius * 0.58);
  const b = farmPoint(x - radius * 0.45, FIELD_Y, z + radius * 0.82);
  const c = farmPoint(x + radius, FIELD_Y, z + radius * 0.34);
  const d = farmPoint(x + radius * 0.51, FIELD_Y, z - radius * 0.72);
  const crown = farmPoint(x - radius * 0.42, radius * 0.44, z + radius * 0.22);
  relief
    .triangle(a, b, crown, color)
    .triangle(b, c, crown, color)
    .triangle(c, d, crown, color)
    .triangle(d, a, crown, color);
}

function farmhouse(builder: MeshBuilder, x: number, z: number) {
  const w = BARN_HALF_WIDTH,
    d = BARN_HALF_DEPTH,
    wall = 0.036,
    peak = 0.061;
  builder.box(farmPoint(x, wall / 2, z), [w * 2, wall, d * 2], plaster, [
    0,
    -BEARING,
    0,
  ]);
  const left = farmPoint(x - w, peak, z),
    right = farmPoint(x + w, peak, z);
  const a = farmPoint(x - w, wall, z - d),
    b = farmPoint(x + w, wall, z - d);
  const c = farmPoint(x + w, wall, z + d),
    e = farmPoint(x - w, wall, z + d);
  builder
    .quad(a, left, right, b, roof)
    .quad(left, e, c, right, roof)
    .triangle(a, e, left, plaster)
    .triangle(b, right, c, plaster);
}

export function buildFarms(
  floor: MeshBuilder,
  relief: MeshBuilder | undefined,
  layout: number,
  clear: number,
  marginColor?: RGB,
  contacts?: MeshBuilder,
) {
  const { fields, barn, trees } = farms[layout];
  const remaining = fields.filter(({ bounds }) => clearsPad(bounds, clear));
  if (!remaining.length) return;
  let hasRelief = remaining.some(({ crop }) => crop === "orchard");
  for (const plot of remaining)
    field(floor, relief, plot, marginColor, contacts);
  if (barn) {
    const [x, z] = barn;
    const yard: Parcel = [x - 0.069, z - 0.048, x + 0.079, z + 0.048];
    if (clearsPad(yard, clear)) {
      groundRect(floor, ...yard, gravel);
      if (relief) {
        farmhouse(relief, x, z);
        hasRelief = true;
      }
    }
  }
  for (const [x, z] of trees)
    if (
      relief &&
      clearsPad(
        [x - TREE_RADIUS, z - TREE_RADIUS, x + TREE_RADIUS, z + TREE_RADIUS],
        clear,
      )
    ) {
      tree(relief, x, z, contacts);
      hasRelief = true;
    }
  if (marginColor) {
    const { track, verge, scrub } = farmMargins[layout];
    strip(floor, track, trackEarth, clear);
    strip(floor, verge, marginColor, clear);
    if (relief && hasRelief)
      for (const plant of scrub) shrub(relief, plant, marginColor, clear);
  }
}
