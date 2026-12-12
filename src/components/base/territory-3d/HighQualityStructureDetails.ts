import type { MeshBuilder } from "./MeshBuilder";
import { PALETTE as P, rgb } from "./Palette";
import { STRUCTURE_FINISH } from "./StructureFinishes";
import { gable } from "./StructureMesh";
import type { RGB, Vec3 } from "./Types";

const metal = rgb("#849092");
const metalDark = rgb("#515f60");
const zinc = rgb("#a3a9a7");
const concrete = rgb("#b3aca0");
const windowTrim = rgb("#827d73");
const terraCotta = rgb("#935747");
const slate = rgb("#576467");
const greenSteel = rgb("#626c59");
const platedRoof = rgb("#949997");
const panelEdge = rgb("#8797a1");
const solarCells = [rgb("#29465a"), rgb("#335369"), rgb("#37586d")];

function roofTone([r, g, b]: RGB, level: number, cool = 0): RGB {
  return [r * level, g * (level + cool * 0.5), b * (level + cool)];
}

/** Roofing panels overlap along the ridge and catch the sun at the raised seams. */
export function seamedRoof(
  mesh: MeshBuilder,
  [x, y, z]: Vec3,
  [width, rise, depth]: Vec3,
  roof: RGB,
) {
  const tiled = roof === P.timber;
  const roofColor = tiled
    ? terraCotta
    : roof === P.forest
      ? greenSteel
      : roof === P.steelShade
        ? slate
        : platedRoof;
  const finish = tiled
    ? STRUCTURE_FINISH.masonry
    : STRUCTURE_FINISH.paintedMetal;
  // Paint near the ridge catches cooler skylight. Eaves collect more dirt.
  const eaveColor = tiled ? roofColor : roofTone(roofColor, 0.89);
  const ridgeColor = tiled ? roofColor : roofTone(roofColor, 1.055, 0.045);
  const seamEave = tiled ? eaveColor : roofTone(eaveColor, 1.045);
  const seamRidge = tiled ? ridgeColor : roofTone(ridgeColor, 1.045);
  mesh.withFinish(finish, (panel) =>
    gable(panel, [x, y, z], [width, rise, depth], eaveColor, ridgeColor),
  );
  const half = width / 2;
  const seams = Math.max(2, Math.round(depth / 0.055));
  for (let i = 1; i < seams; i++) {
    const back = z - depth / 2 + (i * depth) / seams - 0.0024;
    const front = back + 0.0048;
    const top = y + rise + 0.001;
    const eave = y + 0.001;
    mesh.withFinish(finish, (roof) =>
      roof
        .quad(
          [x - half, eave, back],
          [x - half, eave, front],
          [x, top, front],
          [x, top, back],
          seamEave,
          seamEave,
          seamRidge,
          seamRidge,
        )
        .quad(
          [x, top, back],
          [x, top, front],
          [x + half, eave, front],
          [x + half, eave, back],
          seamRidge,
          seamRidge,
          seamEave,
          seamEave,
        ),
    );
  }
  mesh.withFinish(finish, (roof) =>
    roof.box([x, y + rise, z], [0.009, 0.004, depth], ridgeColor),
  );
}

export function cottageDetails(mesh: MeshBuilder, x: number, z: number) {
  mesh
    .box([x - 0.021, 0.181, z - 0.028], [0.018, 0.031, 0.018], terraCotta)
    .box([x - 0.021, 0.195, z - 0.028], [0.021, 0.004, 0.021], metalDark)
    .box([x, 0.04, z + 0.067], [0.034, 0.008, 0.022], concrete);
}

export function roofEquipment(
  mesh: MeshBuilder,
  [x, y, z]: Vec3,
  width: number,
  depth: number,
) {
  const insetX = width / 2 - 0.004;
  const insetZ = depth / 2 - 0.004;
  for (const side of [-1, 1])
    mesh
      .box([x, y + 0.007, z + side * insetZ], [width, 0.014, 0.008], concrete)
      .box([x + side * insetX, y + 0.007, z], [0.008, 0.014, depth], concrete);
  const hvacX = x - width * 0.18;
  const hvacZ = z - depth * 0.13;
  mesh
    .box([hvacX, y + 0.013, hvacZ], [0.034, 0.026, 0.027], metal)
    .box([hvacX, y + 0.027, hvacZ], [0.025, 0.003, 0.018], metalDark)
    .box(
      [x + width * 0.14, y + 0.006, z + depth * 0.12],
      [0.026, 0.012, 0.035],
      zinc,
    );
}

export function facadeBand(
  mesh: MeshBuilder,
  [x, y, z]: Vec3,
  width: number,
  depth: number,
) {
  const front = z + depth / 2 + 0.0005;
  const right = x + width / 2 + 0.0005;
  mesh
    .quad(
      [x - width / 2, y, front],
      [x + width / 2, y, front],
      [x + width / 2, y + 0.008, front],
      [x - width / 2, y + 0.008, front],
      windowTrim,
    )
    .quad(
      [right, y, z + depth / 2],
      [right, y, z - depth / 2],
      [right, y + 0.008, z - depth / 2],
      [right, y + 0.008, z + depth / 2],
      windowTrim,
    );
}

/** Module borders and alternating blue glass stay readable on a map-scale array. */
export function solarModules(mesh: MeshBuilder, left: number, right: number) {
  const modules = Math.max(1, Math.round((right - left) / 0.078));
  const width = (right - left) / modules;
  mesh.withFinish(STRUCTURE_FINISH.paintedMetal, (frame) =>
    frame.box(
      [(left + right) / 2, 0.009, 0],
      [right - left, 0.004, 0.14],
      panelEdge,
    ),
  );
  for (let i = 0; i < modules; i++) {
    const low = left + i * width + 0.002;
    const high = low + width - 0.004;
    const color = solarCells[i % solarCells.length];
    for (const [back, front] of [
      [-0.068, -0.0012],
      [0.0012, 0.068],
    ])
      mesh.withFinish(STRUCTURE_FINISH.glass, (surface) =>
        surface.quad(
          [low, 0.012, back],
          [low, 0.012, front],
          [high, 0.012, front],
          [high, 0.012, back],
          color,
        ),
      );
  }
}

export function trackerGlassColor(segment: number): RGB {
  return solarCells[segment % solarCells.length];
}

/** Chamfered composite nacelle with a narrower tail and a rib at the drive housing. */
export function windNacelle(
  mesh: MeshBuilder,
  [x, y, z]: Vec3,
  scale: number,
  white: RGB,
) {
  const corners = [
    [-0.026, -0.022],
    [0.026, -0.022],
    [0.035, -0.013],
    [0.035, 0.013],
    [0.026, 0.022],
    [-0.026, 0.022],
    [-0.035, 0.013],
    [-0.035, -0.013],
  ];
  const crossSection = (depth: number, taper: number): Vec3[] =>
    corners.map(([dx, dy]) => [
      x + dx * scale * taper,
      y + dy * scale * taper,
      z + depth * scale,
    ]);
  const tail = crossSection(-0.05, 0.68);
  const fairing = crossSection(-0.025, 1);
  const drive = crossSection(0.034, 1);
  const nose = crossSection(0.05, 0.85);
  for (const [back, front, color] of [
    [tail, fairing, white],
    [fairing, drive, white],
    [drive, nose, zinc],
  ] as const)
    for (let i = 0; i < corners.length; i++) {
      const next = (i + 1) % corners.length;
      mesh.quad(back[i], back[next], front[next], front[i], color);
    }
  for (let i = 1; i < corners.length - 1; i++)
    mesh
      .triangle(tail[0], tail[i + 1], tail[i], white)
      .triangle(nose[0], nose[i], nose[i + 1], zinc);
}

export function exhaustDetails(
  mesh: MeshBuilder,
  [x, y, z]: Vec3,
  height: number,
  radius: number,
) {
  mesh
    .cylinder(
      [x, y + height * 0.73, z],
      radius * 0.91,
      radius * 0.91,
      0.011,
      zinc,
      8,
    )
    .cylinder(
      [x, y + height + 0.028, z],
      radius * 0.72,
      radius * 0.72,
      0.003,
      P.ink,
      8,
    );
}

export function transformerDetails(
  mesh: MeshBuilder,
  [x, bottom, z]: Vec3,
  width: number,
  depth: number,
) {
  const top = bottom + 0.046;
  mesh.box([x, top, z], [width, 0.008, depth], zinc);
  for (const position of [-0.27, 0, 0.27])
    mesh
      .cylinder(
        [x + position * width, top + 0.004, z],
        0.006,
        0.004,
        0.013,
        concrete,
        5,
      )
      .box(
        [x + position * width, bottom + 0.024, z + depth / 2],
        [0.009, 0.031, 0.006],
        metalDark,
      );
}

// Keep the coping slender enough for the spillway and its access deck to read independently.
export function spillwayCoping(
  mesh: MeshBuilder,
  [x, y, z]: Vec3,
  [nextX, , nextZ]: Vec3,
  deckWidth: number,
) {
  for (const distance of [0.006, deckWidth - 0.006])
    mesh
      .quad(
        [x, y, z + distance],
        [nextX, y, nextZ + distance],
        [nextX, y + 0.014, nextZ + distance],
        [x, y + 0.014, z + distance],
        metalDark,
      )
      .quad(
        [x, y + 0.014, z + distance - 0.003],
        [x, y + 0.014, z + distance + 0.003],
        [nextX, y + 0.014, nextZ + distance + 0.003],
        [nextX, y + 0.014, nextZ + distance - 0.003],
        concrete,
      );
}
