import { landmark } from "./LandmarkModel";
import { MeshBuilder } from "./MeshBuilder";
import { rgb } from "./Palette";
import type { MapModel, Vec3 } from "./Types";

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

export function Durban(): MapModel {
  const scene = new MeshBuilder();
  scene.cylinder([0, 0, 0], 0.456, 0.448, 0.019, paving, 24);
  // Concentric sections of the stadium bowl, from turf up to the fabric canopy.
  const rings = [
    [0.233, 0.147, 0.025, grass],
    [0.295, 0.206, 0.136, rgb("#1897a2")],
    [0.385, 0.28, 0.165, slate],
    [0.368, 0.27, 0.019, rgb("#93a9ad")],
    [0.251, 0.166, 0.195, rgb("#e8f5ff")],
  ] as const;
  for (let i = 0; i < 24; i++) {
    const point = (ring: number, step: number): Vec3 => {
      const [x, z, y] = rings[ring];
      const angle = (step * Math.PI) / 12;
      return [Math.cos(angle) * x, y, Math.sin(angle) * z];
    };
    scene.triangle([0, 0.025, 0], point(0, i + 1), point(0, i), grass);
    for (let j = 1; j < rings.length; j++) {
      // The facade descends from the rim, but the roof faces upward.
      const [a, b] = j === 4 ? [4, 2] : [j - 1, j];
      scene.quad(
        point(a, i),
        point(a, i + 1),
        point(b, i + 1),
        point(b, i),
        rings[j][3],
      );
    }
    scene.beam(point(3, i), point(2, i), 0.009, chalk);
  }
  scene.box([0, 0.027, 0], [0.008, 0.003, 0.245], chalk);
  for (const side of [-1, 1]) {
    scene.box([side * 0.173, 0.04, 0], [0.012, 0.031, 0.068], chalk);
    tree(scene, side * 0.18, 0.345, 0.018);
    tree(scene, side * 0.28, 0.275, 0.018);
  }

  // The arch splits into two legs at the south entrance.
  const arch = (i: number, side: number): Vec3 => {
    const t = i / 10;
    return [
      t * 0.423,
      0.021 + 0.428 * (1 - t * t),
      side * Math.max(0, t - 0.2) * 0.158,
    ];
  };
  for (let i = -10; i < 10; i++) {
    scene.beam(arch(i, 1), arch(i + 1, 1), 0.023, chalk, 6);
    if (i >= 2) scene.beam(arch(i, -1), arch(i + 1, -1), 0.023, chalk, 6);
    if (i % 2 === 0 && Math.abs(i) <= 6) {
      for (const side of [-1, 1]) {
        scene.beam(
          arch(i, side),
          [i * 0.042, 0.175, side * 0.23 * Math.sqrt(1 - (i * i) / 60)],
          0.004,
          chalk,
        );
      }
    }
  }
  return landmark("Durban", 0.472, scene);
}

export function Amsterdam(): MapModel {
  const scene = new MeshBuilder();
  // A canal basin with brick quays, a moored launch and a grassy mill yard.
  scene.cylinder([0, 0, 0], 0.466, 0.455, 0.026, grass, 16);
  // The canal bends out to the edges of the lot beyond the quays.
  const canal = rgb("#339bc0");
  scene.groundedBox([0, 0.029, 0.218], [0.718, 0.204], canal);
  for (const side of [-1, 1]) {
    // Reverse the winding on the west bank so both surfaces face the sky.
    scene.quad(
      [side * 0.359, 0.029, side > 0 ? 0.116 : 0.32],
      [side * 0.359, 0.029, side > 0 ? 0.32 : 0.116],
      [side * 0.5, 0.005, side > 0 ? 0.238 : 0.043],
      [side * 0.5, 0.005, side > 0 ? 0.043 : 0.238],
      canal,
    );
  }
  // Footbridge to the mill yard
  for (const x of [-0.24, -0.16]) {
    scene.beam([x, 0.073, 0.09], [x, 0.117, 0.214], 0.009, chalk);
    scene.beam([x, 0.117, 0.214], [x, 0.073, 0.339], 0.009, chalk);
    for (const z of [0.11, 0.21, 0.32])
      scene.box([x, 0.071, z], [0.012, 0.084, 0.012], timber);
  }
  scene.box([-0.2, 0.062, 0.213], [0.09, 0.021, 0.27], timber);
  for (const z of [0.113, 0.32])
    scene.groundedBox([0, 0.047, z], [0.72, 0.026], brick);
  scene.box([0.209, 0.05, 0.268], [0.173, 0.034, 0.063], slate);
  scene.box([0.185, 0.078, 0.268], [0.079, 0.033, 0.052], chalk);
  for (const x of [-0.31, 0.29, 0.38]) tree(scene, x, -0.093, 0.024);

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

export function Zagreb(): MapModel {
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
