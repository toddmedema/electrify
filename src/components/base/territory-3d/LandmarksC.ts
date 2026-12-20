import { MeshBuilder } from "./MeshBuilder";
import { PALETTE, rgb } from "./Palette";
import type { MapModel, Vec3, RGB } from "./Types";

const lamp: RGB = [0.1, 0.08, 0];
const turf = rgb("#8fbc62");
const stone = rgb("#ead9b9");

function landmark(
  key: string,
  height: number,
  scene: MeshBuilder,
  lights: MeshBuilder,
): MapModel {
  return {
    key,
    height,
    footprint: 1,
    terminals: [],
    parts: [
      { mesh: scene.build(), castsShadow: true, receivesShadow: true },
      { mesh: lights.build(), material: "city-window" },
    ],
  };
}

function tree(scene: MeshBuilder, x: number, z: number) {
  scene.box([x, 0.044, z], [0.014, 0.08, 0.014], PALETTE.timber);
  scene.cylinder([x, 0.05, z], 0.044, 0.023, 0.057, rgb("#38875d"), 5);
}

export function Brasilia(): MapModel {
  const scene = new MeshBuilder(),
    lights = new MeshBuilder();
  const marble = rgb("#fffdf4"),
    glass = rgb("#34778a");
  scene.groundedBox([0, 0.012, 0], [0.8, 0.56], turf);
  scene.groundedBox([0, 0.02, 0.19], [0.7, 0.22], PALETTE.water);
  scene.groundedBox([0, 0.028, 0.29], [0.094, 0.34], stone);
  scene.box([0, 0.044, 0.005], [0.69, 0.063, 0.23], glass);
  scene.box([0, 0.084, 0.005], [0.73, 0.02, 0.26], marble);
  scene.box([0, 0.056, 0.176], [0.078, 0.014, 0.17], marble, [0.4, 0, 0]);
  for (const side of [-1, 1]) {
    const x = side * 0.069;
    scene.groundedBox([x, 0.47, -0.106], [0.103, 0.124], marble);
    scene.box([x, 0.269, -0.043], [0.081, 0.38, 0.005], glass);
    for (let i = 0; i < 10; i++) {
      const y = 0.118 + i * 0.036;
      scene.box([x, y, -0.038], [0.081, 0.006, 0.006], PALETTE.steel);
      lights.box(
        [x, y + 0.016, -0.039],
        [0.064, 0.012, 0.003],
        [(((i * 3) % 7) + 1) / 8, 0.24, 0],
      );
    }
    for (const z of [-0.18, -0.05, 0.08, 0.21]) tree(scene, side * 0.425, z);
  }
  scene.box([0, 0.249, -0.106], [0.04, 0.038, 0.06], marble);
  // Senate dome and the open, upturned bowl of the Chamber of Deputies.
  scene.cylinder(
    [-0.207, 0.094, 0.024],
    0.105,
    0.089,
    0.036,
    marble,
    16,
    "smooth",
  );
  scene.cylinder(
    [-0.207, 0.13, 0.024],
    0.089,
    0.046,
    0.028,
    marble,
    16,
    "smooth",
  );
  const rim = (i: number, r: number, y: number): Vec3 => [
    0.206 + r * Math.cos((i * Math.PI) / 8),
    y,
    0.024 + r * Math.sin((i * Math.PI) / 8),
  ];
  for (let i = 0; i < 16; i++) {
    const a = rim(i, 0.133, 0.171),
      b = rim(i + 1, 0.133, 0.171);
    scene.quad(rim(i + 1, 0.055, 0.094), rim(i, 0.055, 0.094), a, b, marble);
    scene.triangle([0.206, 0.124, 0.024], b, a, PALETTE.steel, marble, marble);
  }
  return landmark("Brasilia", 0.47, scene, lights);
}

export function Xian(): MapModel {
  const scene = new MeshBuilder(),
    lights = new MeshBuilder();
  const brick = rgb("#7d8389"),
    red = rgb("#ba3723"),
    tile = rgb("#27545b"),
    trim = rgb("#f8b94b");
  scene.groundedBox([0, 0.012, 0], [0.87, 0.44], turf);
  scene.groundedBox([0, 0.017, 0.216], [0.89, 0.112], PALETTE.deepWater);
  scene.groundedBox([0, 0.034, 0.185], [0.149, 0.54], stone);
  for (const side of [-1, 1]) {
    scene.groundedBox([side * 0.258, 0.162, 0], [0.388, 0.176], brick);
    for (let i = 0; i < 7; i++)
      scene.box(
        [side * (0.095 + 0.054 * i), 0.172, 0.074],
        [0.035, 0.022, 0.028],
        brick,
      );
    for (const x of [0.25, 0.36]) tree(scene, side * x, -0.164);
    scene.box([side * 0.07, 0.046, 0.216], [0.013, 0.028, 0.17], red);
  }
  // Leave a passage through the wall under the gatehouse.
  scene.box([0, 0.146, 0], [0.128, 0.032, 0.176], brick);
  scene.box([0, 0.173, 0], [0.414, 0.024, 0.23], stone);
  for (const tier of [0, 1]) {
    const y = 0.185 + tier * 0.142,
      width = 0.24 - tier * 0.044;
    scene.box([0, y + 0.046, 0], [width * 1.56, 0.092, 0.157], red);
    for (const col of [-2, -1, 0, 1, 2])
      lights.box(
        [col * width * 0.303, y + 0.04, 0.08],
        [width * 0.186, 0.052, 0.004],
        lamp,
      );
    // Swept eaves rise at each corner, framing a short horizontal ridge.
    for (const side of [-1, 1]) {
      const corner: Vec3 = [width * side, y + 0.111, 0.135];
      const rear: Vec3 = [width * side, y + 0.111, -0.135];
      const peak: Vec3 = [width * side * 0.57, y + 0.157, 0];
      if (side === -1) scene.triangle(corner, peak, rear, tile);
      else scene.triangle(rear, peak, corner, tile);
      for (const face of [-1, 1]) {
        const mid: Vec3 = [0, y + 0.082, face * 0.135];
        const tip = face === 1 ? corner : rear;
        scene.beam(mid, tip, 0.009, trim);
        const center: Vec3 = [0, y + 0.157, 0];
        if (face * side === 1) scene.quad(mid, tip, peak, center, tile);
        else scene.quad(tip, mid, center, peak, tile);
      }
    }
    scene.box([0, y + 0.157, 0], [width * 1.32, 0.015, 0.022], trim);
  }
  return landmark("Xian", 0.492, scene, lights);
}

export function Doha(): MapModel {
  const scene = new MeshBuilder(),
    lights = new MeshBuilder();
  const bronze = rgb("#e5a454"),
    glass = rgb("#376988");
  // Palm promenade along the Corniche and a dhow with a triangular sail.
  scene.groundedBox([0, 0.012, 0], [0.81, 0.58], PALETTE.sand);
  scene.groundedBox([0, 0.016, 0.267], [0.73, 0.133], PALETTE.oceanMid);
  scene.groundedBox([0, 0.022, 0.185], [0.8, 0.043], stone);
  scene.box([0.176, 0.032, 0.274], [0.118, 0.032, 0.041], PALETTE.timber);
  scene.triangle(
    [0.126, 0.049, 0.274],
    [0.219, 0.049, 0.274],
    [0.198, 0.142, 0.274],
    PALETTE.cream,
  );
  for (const x of [-0.321, -0.195, 0.195, 0.321]) {
    scene.cylinder([x, 0.012, 0.134], 0.012, 0.007, 0.098, PALETTE.timber, 5);
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      scene.triangle(
        [x, 0.115, 0.134],
        [x + 0.058 * Math.cos(a), 0.085, 0.134 + 0.058 * Math.sin(a)],
        [x + 0.02 * Math.cos(a - 1), 0.118, 0.134 + 0.02 * Math.sin(a - 1)],
        PALETTE.forest,
      );
    }
  }
  scene.cylinder([0, 0.012, -0.064], 0.214, 0.195, 0.026, stone, 16);
  scene.cylinder([0, 0.038, -0.064], 0.126, 0.126, 0.431, glass, 16, "smooth");
  scene.cylinder([0, 0.469, -0.064], 0.126, 0.099, 0.055, bronze, 16, "smooth");
  scene.cylinder([0, 0.524, -0.064], 0.099, 0.027, 0.035, bronze, 16, "smooth");
  scene.cylinder([0, 0.559, -0.064], 0.009, 0.002, 0.085, bronze);
  // Crossed screen over the curved glass facade.
  const joint = (i: number, j: number): Vec3 => [
    0.129 * Math.cos((i * Math.PI) / 8),
    0.038 + j * 0.0718,
    -0.064 + 0.129 * Math.sin((i * Math.PI) / 8),
  ];
  for (let j = 0; j < 6; j++)
    for (let i = j % 2; i <= 8; i += 2) {
      for (const d of [-1, 1])
        scene.beam(joint(i, j), joint(i + d, j + 1), 0.006, bronze);
      if (i > 0 && i < 8)
        lights.quad(
          joint(i + 1, j + 0.18),
          joint(i + 0.64, j + 0.5),
          joint(i + 1, j + 0.82),
          joint(i + 1.36, j + 0.5),
          lamp,
        );
    }
  return landmark("Doha", 0.644, scene, lights);
}

export function Vientiane(): MapModel {
  const scene = new MeshBuilder(),
    lights = new MeshBuilder();
  const gold = rgb("#ffbd24"),
    bright = rgb("#ffe370"),
    ochre = rgb("#c97518");
  scene.groundedBox([0, 0.015, 0], [0.72, 0.68], turf);
  scene.groundedBox([0, 0.023, 0], [0.591, 0.591], stone);
  for (const side of [-1, 1]) {
    for (const z of [-0.207, 0, 0.207]) tree(scene, side * 0.359, z);
    for (const x of [-0.23, 0.23])
      lights.box([x, 0.043, side * 0.25], [0.025, 0.045, 0.025], lamp);
  }
  for (let i = 0; i < 3; i++) {
    const w = 0.455 - i * 0.066,
      y = 0.023 + i * 0.041;
    scene.box([0, y + 0.016, 0], [w, 0.032, w], ochre);
    scene.box([0, y + 0.036, 0], [w + 0.009, 0.01, w + 0.009], bright);
    scene.box([0, y + 0.019, w * 0.5 + 0.023], [0.102, 0.037, 0.058], stone);
  }
  // A ring of small stupas around the tall lotus bud.
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8,
      x = 0.146 * Math.cos(a),
      z = 0.146 * Math.sin(a);
    scene.cylinder([x, 0.146, z], 0.025, 0.018, 0.048, gold, 5);
    scene.cylinder([x, 0.194, z], 0.018, 0, 0.064, bright, 5);
  }
  scene.cylinder([0, 0.146, 0], 0.131, 0.089, 0.089, gold, 12);
  scene.cylinder([0, 0.235, 0], 0.089, 0.112, 0.049, bright, 12);
  scene.cylinder([0, 0.284, 0], 0.112, 0.057, 0.093, gold, 12);
  scene.cylinder([0, 0.377, 0], 0.057, 0.013, 0.156, bright, 12);
  scene.cylinder([0, 0.533, 0], 0.018, 0, 0.047, gold, 8);
  return landmark("Vientiane", 0.58, scene, lights);
}
