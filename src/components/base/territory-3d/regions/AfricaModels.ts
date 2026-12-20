import { landmark } from "../LandmarkModel";
import { MeshBuilder } from "../MeshBuilder";
import { site } from "../Landmarks";
import { rgb } from "../Palette";
import type { MapModel, Vec3 } from "../Types";

const chalk = rgb("#fff5df");
const slate = rgb("#364659");
const grass = rgb("#83bd66");
const timber = rgb("#673928");
const paving = rgb("#d6c9ae");
function tree(scene: MeshBuilder, x: number, z: number, y = 0) {
  scene.cylinder([x, y, z], 0.012, 0.01, 0.08, timber);
  scene.cylinder([x, y + 0.046, z], 0.048, 0.028, 0.085, rgb("#357a51"));
}

function Durban(): MapModel {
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
const models = [site("Durban", "block", [-1, 0], Durban)];
export default models;
