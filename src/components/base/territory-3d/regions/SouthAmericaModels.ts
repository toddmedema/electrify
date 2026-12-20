import { landmark } from "../LandmarkModel";
import { MeshBuilder } from "../MeshBuilder";
import { site } from "../Landmarks";
import { PALETTE, rgb } from "../Palette";
import type { MapModel, Vec3 } from "../Types";

const turf = rgb("#8fbc62");
const stone = rgb("#ead9b9");
function tree(scene: MeshBuilder, x: number, z: number) {
  scene.box([x, 0.044, z], [0.014, 0.08, 0.014], PALETTE.timber);
  scene.cylinder([x, 0.05, z], 0.044, 0.023, 0.057, rgb("#38875d"), 5);
}

function Brasilia(): MapModel {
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
const models = [site("Brasilia", "block", [0, 1], Brasilia)];
export default models;
