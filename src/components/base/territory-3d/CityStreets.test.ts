import { getTerrainModel } from "./TerrainModels";
import { getCityStreetModel } from "./CityStreets";
import { MeshBuilder } from "./MeshBuilder";
import type { MapModel } from "./Types";

test("sets urban pavement back when it reaches open terrain", () => {
  const { parts } = getCityStreetModel({ q: 0, r: 0, adjacentEdges: 0 });
  expect(parts.map(({ material }) => material)).toContain("city-avenue");
  for (const {
    mesh: { positions },
  } of parts) {
    for (let i = 0; i < positions.length; i += 3) {
      const x = Math.abs(positions[i]);
      const z = Math.abs(positions[i + 2]);
      const radius = Math.max(x, (x + Math.sqrt(3) * z) / 2);
      expect(radius).toBeLessThan(0.45);
    }
  }
});

test("breaks outer pavement into lots instead of cutting a straight line along the hex", () => {
  const { parts } = getCityStreetModel({ q: 0, r: 0, adjacentEdges: 0 });
  const pavement = parts[0].mesh.positions;
  const border = [];
  for (let i = 0; i < pavement.length; i += 3)
    if (pavement[i + 1] < 0.002 && Math.abs(pavement[i] - 0.437) < 1e-5)
      border.push(pavement[i + 2]);
  expect(border).toHaveLength(0);
});

test("paving meets the asphalt without a strip of exposed ground", () => {
  const { parts } = getCityStreetModel({ q: 0, r: 0, adjacentEdges: 63 });
  // Compare the center block's east pavement to the west edge of its avenue.
  const pavingEdges: number[] = [];
  const roadEdges: number[] = [];
  for (const {
    mesh: { positions },
    material,
  } of parts) {
    for (let i = 0; i < positions.length; i += 3) {
      const [x, y, z] = positions.subarray(i, i + 3);
      if (x <= 0 || x >= 0.125) continue;
      if (!material && y < 0.002 && Math.abs(z) < 0.12) pavingEdges.push(x);
      if (material === "city-avenue" && y < 0.0042) roadEdges.push(x);
    }
  }
  expect(pavingEdges).not.toHaveLength(0);
  expect(roadEdges).not.toHaveLength(0);
  expect(Math.max(...pavingEdges)).toBeGreaterThanOrEqual(
    Math.min(...roadEdges),
  );
});

test("cuts street and pavement triangles away from an occupied lot", () => {
  const occupant: MapModel = {
    key: "facility-pad",
    parts: [
      {
        mesh: new MeshBuilder()
          .box([0, 0.05, 0], [0.48, 0.1, 0.4], [1, 1, 1])
          .build(),
      },
    ],
    footprint: 0.48,
    height: 0.1,
    terminals: [],
  };
  const { parts } = getCityStreetModel(
    { q: 0, r: 0, adjacentEdges: 63 },
    occupant,
  );
  for (const {
    mesh: { positions },
  } of parts) {
    expect(positions.length).toBeGreaterThan(0);
    for (let i = 0; i < positions.length; i += 9) {
      const x = [positions[i], positions[i + 3], positions[i + 6]];
      const z = [positions[i + 2], positions[i + 5], positions[i + 8]];
      expect(
        x.every((value) => value <= -0.24) ||
          x.every((value) => value >= 0.24) ||
          z.every((value) => value <= -0.2) ||
          z.every((value) => value >= 0.2),
      ).toBe(true);
    }
  }
});

test("keeps dry paving intact across terrain triangles beside a stream", () => {
  const river = getTerrainModel("river", {
    ports: [0, 3],
    riverWidths: 1 | (1 << 6),
    variant: 0,
  });
  const { parts } = getCityStreetModel({
    q: 0,
    r: 0,
    adjacentEdges: 63,
    river,
  });
  const { positions: p } = parts[0].mesh;
  let area = 0;
  for (let i = 0; i < p.length; i += 9) {
    area +=
      Math.abs(
        (p[i + 3] - p[i]) * (p[i + 8] - p[i + 2]) -
          (p[i + 6] - p[i]) * (p[i + 5] - p[i + 2]),
      ) / 2;
  }
  expect(area).toBeCloseTo(0.759225, 5);
  expect(p.length / 9).toBeLessThan(300);
});
