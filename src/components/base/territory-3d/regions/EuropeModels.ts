import { landmark } from "../LandmarkModel";
import { MeshBuilder } from "../MeshBuilder";
import { site } from "../Landmarks";
import { rgb } from "../Palette";
import type { MapModel, Vec3 } from "../Types";

const chalk = rgb("#fff5df");
const slate = rgb("#364659");
const grass = rgb("#83bd66");
const brick = rgb("#b85132");
const timber = rgb("#673928");
const paving = rgb("#d6c9ae");
function tree(scene: MeshBuilder, x: number, z: number, y = 0) {
  scene.cylinder([x, y, z], 0.012, 0.01, 0.08, timber);
  scene.cylinder([x, y + 0.046, z], 0.048, 0.028, 0.085, rgb("#357a51"));
}

const limestone = rgb("#e8dfc8");
const snow = rgb("#f5fbff");
const darkSlate = rgb("#364a62");
const light = [0.1, 0, 0] as const;

function Amsterdam(): MapModel {
  const scene = new MeshBuilder();
  // The map supplies the water. Only the mill yard and quay occupy the bank.
  scene.groundedBox([-0.048, 0.025, -0.04], [0.39, 0.32], grass);
  scene.groundedBox([-0.048, 0.046, 0.12], [0.4, 0.028], brick);
  // Octagonal smock mill with a gallery above the brick foot.
  scene.cylinder([-0.048, 0.023, -0.078], 0.164, 0.136, 0.136, brick, 8);
  scene.cylinder(
    [-0.048, 0.159, -0.078],
    0.136,
    0.086,
    0.236,
    rgb("#236555"),
    8,
  );
  scene.cylinder([-0.048, 0.151, -0.078], 0.185, 0.185, 0.023, chalk, 8);
  scene.cylinder([-0.048, 0.38, -0.078], 0.111, 0.04, 0.087, slate, 8);
  scene.box([-0.048, 0.079, 0.062], [0.069, 0.103, 0.016], timber);
  for (let i = 0; i < 4; i++) {
    const angle = 0.66 + (i * Math.PI) / 2;
    const blade = new MeshBuilder();
    blade.box([0.151, 0, 0], [0.317, 0.022, 0.026], timber);
    blade.box([0.192, 0.042, 0], [0.207, 0.069, 0.014], chalk);
    for (let j = 0; j < 5; j++)
      blade.box([0.096 + j * 0.049, 0.043, 0.01], [0.009, 0.073, 0.01], timber);
    scene.merge(blade.build(), [-0.048, 0.394, 0.08], [0, 0, angle]);
  }
  scene.beam([-0.048, 0.394, -0.078], [-0.048, 0.394, 0.107], 0.036, brick, 8);
  scene.box([-0.048, 0.394, 0.111], [0.04, 0.04, 0.018], chalk);
  return landmark("Amsterdam", 0.65, scene);
}
function Zagreb(): MapModel {
  const scene = new MeshBuilder();
  const blue = rgb("#1473da");
  // A stepped masonry cutting, with terraced paths climbing beside the tracks.
  for (let i = 0; i < 12; i++) {
    const z = 0.275 - 0.05 * i;
    const y = 0.026 + i * 0.022;
    scene.groundedBox(
      [0, y, z],
      [0.496, 0.05],
      i % 2 ? paving : rgb("#baaa94"),
    );
    scene.box([0, y + 0.003, z], [0.258, 0.008, 0.05], slate);
    for (const side of [-1, 1]) {
      scene.box([side * 0.142, y + 0.014, z], [0.023, 0.033, 0.05], chalk);
      if (i % 4 === 2) tree(scene, side * 0.21, z, y);
    }
  }
  for (const x of [-0.105, -0.04, 0.04, 0.105]) {
    scene.beam([x, 0.047, 0.296], [x, 0.309, -0.3], 0.009, paving);
  }
  for (const side of [-1, 1]) {
    const z = side * 0.086;
    const y = 0.181 - z * 0.44;
    const x = side * 0.074;
    scene.box([x, y + 0.03, z], [0.126, 0.064, 0.162], blue, [0.415, 0, 0]);
    scene.box([x, y + 0.084, z], [0.125, 0.072, 0.16], blue);
    scene.box([x, y + 0.108, z], [0.109, 0.046, 0.167], rgb("#182f43"));
    for (const dx of [-0.052, 0, 0.052])
      scene.box([x + dx, y + 0.108, z + 0.084], [0.008, 0.057, 0.01], chalk);
    scene.box([x, y + 0.141, z], [0.135, 0.021, 0.181], chalk);
  }
  // Upper station and the pale square Lotrščak tower above the red roofs.
  scene.groundedBox([0, 0.358, -0.34], [0.341, 0.12], rgb("#edb567"));
  scene.box([0, 0.369, -0.34], [0.362, 0.035, 0.137], brick);
  scene.groundedBox([-0.294, 0.41, -0.153], [0.148, 0.145], chalk);
  scene.cylinder([-0.294, 0.41, -0.153], 0.127, 0.027, 0.102, brick, 4);
  for (const x of [-0.323, -0.265])
    scene.box([x, 0.36, -0.079], [0.029, 0.055, 0.01], slate);
  scene.groundedBox([0, 0.031, 0.347], [0.348, 0.091], paving);
  return landmark("Zagreb", 0.512, scene);
}
function Hamburg(): MapModel {
  const body = new MeshBuilder(),
    lamps = new MeshBuilder();

  body.groundedBox([0, 0.045, -0.043], [0.584, 0.305], rgb("#a18b79"));
  body.box([0, 0.05, -0.043], [0.66, 0.016, 0.41], limestone);
  body.groundedBox([0, 0.172, -0.05], [0.554, 0.271], rgb("#af4f38"));
  for (const y of [0.094, 0.141]) {
    for (let i = -5; i <= 5; i++)
      body.box([i * 0.048, y, 0.086], [0.024, 0.021, 0.006], darkSlate);
  }
  lamps.box([0, 0.182, -0.05], [0.529, 0.019, 0.249], light);
  // A continuous scalloped parapet with different crests on the river and city faces.
  const front = [
    0.464, 0.371, 0.328, 0.315, 0.328, 0.368, 0.325, 0.306, 0.313, 0.34, 0.405,
  ];
  const back = [
    0.38, 0.336, 0.325, 0.353, 0.414, 0.357, 0.332, 0.326, 0.348, 0.392, 0.475,
  ];
  const pane = rgb("#20648c"),
    sky = rgb("#85c6dc");
  const rim = (i: number, rear: boolean): Vec3 => [
    (i - 5) * 0.056,
    rear ? back[i] - 0.045 : front[i] + 0.061,
    rear ? -0.19 : 0.09,
  ];
  const sill = ([x, , z]: Vec3): Vec3 => [x, 0.192, z];
  const wall = (a: Vec3, b: Vec3) => {
    body.quad(sill(a), sill(b), b, a, pane, pane, sky, sky);
    body.beam(a, b, 0.009, snow);
    body.beam(sill(a), a, 0.004, limestone);
  };
  for (let i = 0; i < front.length - 1; i++) {
    const a = rim(i, false),
      b = rim(i + 1, false),
      c = rim(i + 1, true),
      d = rim(i, true);
    wall(a, b);
    wall(c, d);
    body.quad(a, b, c, d, snow);
  }
  wall(rim(0, true), rim(0, false));
  wall(rim(10, false), rim(10, true));
  for (const y of [0.222, 0.26, 0.295, 0.33, 0.36])
    body.box([0, y, 0.091], [0.56, 0.007, 0.005], sky);
  return landmark("Hamburg", 0.535, body, lamps);
}
const models = [
  site("Amsterdam", "lake", [1, 0], Amsterdam),
  site("Zagreb", "upland", [1, -1], Zagreb),
  site("Hamburg", "river", [-1, 0], Hamburg),
];
export default models;
