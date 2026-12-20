import { landmark } from "../LandmarkModel";
import { MeshBuilder } from "../MeshBuilder";
import { site } from "../Landmarks";
import { PALETTE, rgb } from "../Palette";
import type { MapModel, RGB, Vec3 } from "../Types";

const lamp: RGB = [0.1, 0.08, 0];
const turf = rgb("#8fbc62");
const stone = rgb("#ead9b9");
function tree(scene: MeshBuilder, x: number, z: number) {
  scene.box([x, 0.044, z], [0.014, 0.08, 0.014], PALETTE.timber);
  scene.cylinder([x, 0.05, z], 0.044, 0.023, 0.057, rgb("#38875d"), 5);
}

function Xian(): MapModel {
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
  const opening = (i: number, z: number): Vec3 => [
    0.064 * Math.cos((i * Math.PI) / 12),
    0.065 + 0.065 * Math.sin((i * Math.PI) / 12),
    z,
  ];
  for (let i = 0; i < 12; i++) {
    const left = opening(i + 1, 0.088),
      right = opening(i, 0.088);
    scene.quad(
      left,
      right,
      [right[0], 0.162, 0.088],
      [left[0], 0.162, 0.088],
      brick,
    );
    scene.quad(opening(i + 1, -0.088), opening(i, -0.088), right, left, brick);
    scene.beam(left, right, 0.008, stone);
  }
  scene.box([0, 0.173, 0], [0.595, 0.024, 0.23], stone);
  for (const tier of [0, 1]) {
    const y = 0.185 + tier * 0.12,
      width = 0.335 - tier * 0.04;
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
  return landmark("Xian", 0.47, scene, lights);
}
const models = [site("Xian", "block", [-1, 1], Xian, "Xi'an")];
export default models;
