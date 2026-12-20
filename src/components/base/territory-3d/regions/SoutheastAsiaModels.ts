import { landmark } from "../LandmarkModel";
import { MeshBuilder } from "../MeshBuilder";
import { site } from "../Landmarks";
import { PALETTE, rgb } from "../Palette";
import type { MapModel, RGB } from "../Types";

const lamp: RGB = [0.1, 0.08, 0];
const turf = rgb("#8fbc62");
const stone = rgb("#ead9b9");
function tree(scene: MeshBuilder, x: number, z: number) {
  scene.box([x, 0.044, z], [0.014, 0.08, 0.014], PALETTE.timber);
  scene.cylinder([x, 0.05, z], 0.044, 0.023, 0.057, rgb("#38875d"), 5);
}

function Vientiane(): MapModel {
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
const models = [site("Vientiane", "plains", [1, -1], Vientiane)];
export default models;
