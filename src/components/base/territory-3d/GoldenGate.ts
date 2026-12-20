import { MeshBuilder } from "./MeshBuilder";
import { rgb } from "./Palette";
import type { MapModel, Vec3 } from "./Types";

// Cross sections in span coordinates. Each row gives distance along the coast,
// waterline, bluff height and ridge height. The Marin headlands are steeper
// than the low, wooded Presidio. Leave the channel clear between the piers.
function headlands() {
  const land = new MeshBuilder();
  const surf = rgb("#a3e2dc"),
    rock = rgb("#94644d"),
    sandstone = rgb("#d1a072");
  const dry = rgb("#bbb05b"),
    grass = rgb("#7d9956"),
    pine = rgb("#316a4c");
  const edge = 0.5 / Math.sqrt(3);
  for (const side of [-1, 1]) {
    const marin = side < 0;
    const coast = marin
      ? [
          [-edge, 0.46, 0.015, 0.03],
          [-0.23, 0.26, 0.064, 0.15],
          [-0.17, 0.228, 0.078, 0.21],
          [-0.1, 0.35, 0.045, 0.135],
          [-0.057, 0.3, 0.035, 0.093],
          [0.035, 0.31, 0.036, 0.09],
          [0.09, 0.285, 0.065, 0.112],
          [0.16, 0.244, 0.075, 0.17],
          [0.21, 0.224, 0.051, 0.115],
          [edge, 0.46, 0.015, 0.03],
        ]
      : [
          [-edge, 0.46, 0.012, 0.028],
          [-0.22, 0.36, 0.025, 0.06],
          [-0.145, 0.31, 0.044, 0.092],
          [-0.1, 0.32, 0.023, 0.075],
          [-0.035, 0.355, 0.023, 0.072],
          [0.06, 0.34, 0.027, 0.075],
          [0.13, 0.31, 0.035, 0.095],
          [0.18, 0.261, 0.025, 0.07],
          [0.24, 0.312, 0.018, 0.062],
          [edge, 0.46, 0.01, 0.02],
        ];
    let previous: Vec3[] | undefined;
    for (const [z, x, lip, h] of coast) {
      const row: Vec3[] = [
        [side * (x - 0.025), 0.002, z],
        [side * x, 0.009, z],
        [side * (x + 0.018), lip, z],
        [(side * (x + 0.5)) / 2, h, z],
        [side * 0.5, 0.001, z],
      ];
      if (previous) {
        const colors = [
          surf,
          lip > 0.04 ? rock : sandstone,
          marin ? dry : grass,
          grass,
        ];
        const [a, b] = marin ? [row, previous] : [previous, row];
        colors.forEach((color, i) =>
          land.quad(a[i], b[i], b[i + 1], a[i + 1], color),
        );
      }
      previous = row;
      if (!marin && Math.abs(z) > 0.095 && Math.abs(z) < 0.25) {
        for (const dx of [-0.021, 0.017])
          land.cylinder(
            [(x + 0.5) / 2 + dx, h - 0.033, z + dx * 0.6],
            0.033,
            0,
            0.09 + dx,
            pine,
            6,
          );
      }
    }
  }
  // Exposed rock shelves and white water at the Pacific entrance.
  for (const [x, z, r] of [
    [-0.215, 0.24, 0.042],
    [-0.19, 0.205, 0.025],
    [-0.255, 0.277, 0.024],
    [0.245, 0.204, 0.022],
    [0.29, 0.262, 0.036],
  ]) {
    land.cylinder([x, 0.001, z], r + 0.013, r + 0.008, 0.004, surf, 7);
    land.cylinder([x, 0.003, z], r, r * 0.55, r * 0.87, rock, 5);
  }
  // Fort Point's brick courtyard sits just inside the south anchorage.
  land.box([0.359, 0.054, -0.078], [0.055, 0.04, 0.075], rgb("#9b4932"));
  land.box([0.359, 0.075, -0.078], [0.057, 0.006, 0.077], rgb("#dcc190"));
  return land;
}

let bridge: MapModel | undefined;

export function goldenGate(): MapModel {
  if (bridge) return bridge;
  const steel = rgb("#ed4b26");
  const cable = rgb("#d93a19");
  const concrete = rgb("#d3c8b5");
  const lamps = new MeshBuilder();
  const span = new MeshBuilder();
  span.box([0, 0.111, 0], [1, 0.024, 0.12], steel);
  span.box([0, 0.125, 0], [1, 0.006, 0.096], rgb("#545764"));
  span.box([0, 0.129, 0], [1, 0.003, 0.006], rgb("#ffdb8b"));

  const tower = 0.26;
  for (const side of [-1, 1]) {
    const x = side * tower;
    span.box([x, 0.019, 0], [0.083, 0.058, 0.19], concrete);
    span.box([side * 0.476, 0.045, 0], [0.048, 0.11, 0.15], concrete);
    for (const z of [-0.066, 0.066]) {
      span.box([x, 0.226, z], [0.036, 0.36, 0.029], steel);
      lamps.box([x, 0.427, z], [0.024, 0.016, 0.02], [0.1, 0, 0]);
      span.box([x, 0.411, z], [0.026, 0.018, 0.022], steel);
    }
    for (const y of [0.097, 0.215, 0.306, 0.389])
      span.box([x, y, 0], [0.032, 0.023, 0.132], steel);

    // Two suspension cables, each with a shallow central sag and steeper anchor spans.
    const z = side * 0.066;
    span.box([0, 0.13, z], [1, 0.016, 0.012], steel);
    for (const [start, end, steps] of [
      [-0.5, -tower, 4],
      [-tower, tower, 10],
      [tower, 0.5, 4],
    ]) {
      let lastY = start === -0.5 ? 0.13 : 0.4;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const x = start + (end - start) * t;
        const y =
          start === -tower
            ? 0.4 - 0.8 * t * (1 - t)
            : 0.4 - 0.27 * (start === -0.5 ? 1 - t : t);
        span.beam(
          [x - (end - start) / steps, lastY, z],
          [x, y, z],
          0.01,
          cable,
        );
        if (i < steps) span.beam([x, 0.13, z], [x, y, z], 0.005, steel);
        if (i < steps)
          lamps.box([x, y + 0.008, z], [0.015, 0.016, 0.015], [0.1, 0, 0]);
        lastY = y;
      }
    }
  }
  // Local x runs from Marin to downtown along the board's southeast axis.
  const align = (builder: MeshBuilder) =>
    new MeshBuilder()
      .merge(builder.build(), [0, 0, 0], [0, -Math.PI / 3, 0])
      .build();
  return (bridge = {
    key: "golden-gate",
    parts: [
      {
        mesh: align(headlands()),
        terrainRelief: true,
        castsShadow: true,
        receivesShadow: true,
      },
      {
        mesh: align(span),
        material: "city-avenue",
        castsShadow: true,
      },
      { mesh: align(lamps), material: "city-window" },
    ],
    terminals: [],
    footprint: 1,
    height: 0.435,
  });
}
