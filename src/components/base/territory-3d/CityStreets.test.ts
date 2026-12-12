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
