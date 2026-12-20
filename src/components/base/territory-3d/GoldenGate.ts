import { MeshBuilder } from "./MeshBuilder";
import { rgb } from "./Palette";
import type { MapModel } from "./Types";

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
        mesh: align(span),
        material: "city-avenue",
        castsShadow: true,
        receivesShadow: true,
      },
      { mesh: align(lamps), material: "city-window" },
    ],
    terminals: [],
    footprint: 1,
    height: 0.435,
  });
}
