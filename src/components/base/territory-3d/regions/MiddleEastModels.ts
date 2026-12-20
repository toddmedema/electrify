import { landmark } from "../LandmarkModel";
import { MeshBuilder } from "../MeshBuilder";
import { site } from "../Landmarks";
import { PALETTE, rgb } from "../Palette";
import type { MapModel, RGB, Vec3 } from "../Types";

const lamp: RGB = [0.1, 0.08, 0];
const stone = rgb("#ead9b9");

function Doha(): MapModel {
  const scene = new MeshBuilder(),
    lights = new MeshBuilder();
  const bronze = rgb("#c2b598"),
    glass = rgb("#819ca9");
  // The real ocean runs along the eastern side of the plaza.
  scene.groundedBox([0, 0.012, 0], [0.81, 0.45], PALETTE.sand);
  scene.groundedBox([0, 0.022, 0.185], [0.8, 0.043], stone);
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
  // The metal screen curves into the crown without a separate roof.
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 16,
      b = ((i + 1) * Math.PI) / 16;
    scene.cylinder(
      [0, 0.469 + 0.09 * Math.sin(a), -0.064],
      0.126 * Math.cos(a),
      i === 7 ? 0 : 0.126 * Math.cos(b),
      0.09 * (Math.sin(b) - Math.sin(a)),
      glass,
      16,
      "smooth",
    );
  }
  scene.cylinder([0, 0.559, -0.064], 0.006, 0.002, 0.085, stone);
  // Crossed screen over the curved glass facade.
  const joint = (i: number, j: number): Vec3 => [
    0.129 * Math.cos((i * Math.PI) / 8),
    0.038 + j * 0.0718,
    -0.064 + 0.129 * Math.sin((i * Math.PI) / 8),
  ];
  for (let j = 0; j < 6; j++)
    for (let i = j % 2; i <= 8; i += 2) {
      for (const d of [-1, 1])
        scene.beam(joint(i, j), joint(i + d, j + 1), 0.004, bronze);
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
const models = [site("Doha", "coast", [0, -1], Doha)];
export default models;
