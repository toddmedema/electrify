import { landmark } from "../LandmarkModel";
import { MeshBuilder } from "../MeshBuilder";
import { site } from "../Landmarks";
import { rgb } from "../Palette";
import type { MapModel, RGB } from "../Types";

const limestone = rgb("#e8dfc8");
const snow = rgb("#f5fbff");
const slate = rgb("#364a62");
const copper = rgb("#ce553a");
const water = rgb("#219ec6");
const light = [0.1, 0, 0] as const;

function Toronto(): MapModel {
  const body = new MeshBuilder(),
    lamps = new MeshBuilder();
  body.groundedBox([-0.035, 0.02, 0.04], [0.72, 0.54], rgb("#96948a"));
  body.cylinder([0, 0.02, 0], 0.356, 0.356, 0.009, rgb("#bdb6ae"), 10);
  // Rail corridor beside the retractable stadium dome.
  for (const z of [0.247, 0.305]) {
    body.box([0, 0.019, z], [0.63, 0.038, 0.042], slate);
    for (const dz of [-0.012, 0.012])
      body.box([0, 0.041, z + dz], [0.63, 0.006, 0.005], limestone);
  }
  body.cylinder([-0.162, 0.029, 0.008], 0.177, 0.177, 0.074, slate, 16);
  body.cylinder([-0.162, 0.103, 0.008], 0.18, 0.137, 0.047, rgb("#bcd3e3"), 16);
  body.cylinder([-0.162, 0.15, 0.008], 0.137, 0.07, 0.024, snow, 16);
  for (const x of [-0.224, -0.162, -0.1])
    body.box([x, 0.162, 0.008], [0.012, 0.029, 0.18], limestone);
  // Three broad buttresses taper to a single shaft below the circular observation deck.
  const x = 0.126;
  for (let i = 0; i < 3; i++) {
    const angle = (i * Math.PI * 2) / 3;
    body.beam(
      [x + 0.065 * Math.sin(angle), 0.032, 0.065 * Math.cos(angle)],
      [x, 0.384, 0],
      0.018,
      limestone,
      5,
    );
  }
  const ring = (y: number, base: number, top: number, h: number, color: RGB) =>
    body.cylinder([x, y, 0], base, top, h, color, 16);
  ring(0.029, 0.044, 0.018, 0.38, limestone);
  ring(0.409, 0.02, 0.058, 0.032, limestone);
  ring(0.441, 0.058, 0.058, 0.021, slate);
  lamps.cylinder([x, 0.462, 0], 0.06, 0.06, 0.01, light, 16);
  ring(0.472, 0.061, 0.037, 0.019, snow);
  ring(0.491, 0.018, 0.011, 0.071, limestone);
  ring(0.562, 0.025, 0.022, 0.017, slate);
  ring(0.579, 0.01, 0.006, 0.108, copper);
  for (const y of [0.59, 0.622]) ring(y, 0.011, 0.01, 0.012, snow);
  return landmark("Toronto", 0.687, body, lamps);
}
function CAMountains(): MapModel {
  const body = new MeshBuilder(),
    lamps = new MeshBuilder();
  const rock = rgb("#938a80");
  body.cylinder([0, 0, 0], 0.45, 0.41, 0.036, rgb("#769967"), 9);
  // Impound the high lake between two granite ridges. The rear summit closes the bowl.
  body.cylinder([0, 0, -0.19], 0.29, 0.21, 0.19, rock, 8);
  body.cylinder([0, 0.19, -0.19], 0.211, 0.211, 0.01, water, 8);
  for (const [x, z, r, h] of [
    [-0.23, -0.106, 0.23, 0.345],
    [0.22, -0.136, 0.24, 0.32],
    [-0.065, -0.31, 0.144, 0.4],
    [0.107, -0.29, 0.118, 0.315],
  ]) {
    body.cylinder([x, 0, z], r, r * 0.57, 0.205, rock, 7);
    body.cylinder(
      [x, 0.205, z],
      r * 0.57,
      r * 0.2,
      (h - 0.205) * 0.69,
      rgb("#abb2bb"),
      7,
    );
    body.cylinder(
      [x, h - (h - 0.205) * 0.31, z],
      r * 0.2,
      0,
      (h - 0.205) * 0.31,
      snow,
      7,
    );
  }
  // Concrete crest and paired steel penstocks lead to the low turbine hall.
  body.groundedBox([0, 0.215, -0.006], [0.32, 0.061], limestone);
  body.box([0, 0.217, -0.006], [0.34, 0.01, 0.03], slate);
  for (const x of [-0.06, 0.06]) {
    body.groundedBox([x, 0.156, 0.062], [0.055, 0.08], rock);
    body.groundedBox([x, 0.086, 0.152], [0.055, 0.062], rock);
    body.beam([x, 0.184, 0.017], [x, 0.065, 0.244], 0.026, slate, 8);
    body.beam([x, 0.197, 0.017], [x, 0.078, 0.244], 0.013, rgb("#a9d3d7"), 6);
  }
  body.groundedBox([0, 0.109, 0.263], [0.218, 0.112], limestone);
  body.box([0, 0.118, 0.263], [0.237, 0.022, 0.13], copper);
  body.groundedBox([0, 0.039, 0.369], [0.125, 0.098], water);
  for (const x of [-0.066, 0, 0.066])
    lamps.box([x, 0.078, 0.319], [0.042, 0.028, 0.005], light);
  for (const side of [-1, 1]) {
    for (const [x, z, h] of [
      [0.311, 0.099, 0.155],
      [0.223, 0.164, 0.105],
      [0.178, 0.264, 0.088],
      [0.363, 0.011, 0.145],
    ]) {
      body.cylinder([x * side, 0.022, z], 0.055, 0, h, rgb("#245d4d"), 6);
      body.cylinder(
        [x * side, 0.022 + h * 0.38, z],
        0.041,
        0,
        h * 0.8,
        rgb("#418259"),
        6,
      );
    }
  }
  return landmark("CAMountains", 0.4, body, lamps);
}
const models = [
  site("CAMountains", "reservoir", [0, 1], CAMountains, "Echo Summit"),
  site("Toronto", "block", [-1, 0], Toronto),
];
export default models;
