import { HEX_NEIGHBORS } from "../../../helpers/HexNeighbors";
import { GROUND_RADIUS, tilePosition3D } from "./Projection";
import { getTerrainModel } from "./TerrainModels";
import type { MapModel, ModelPart, Vec3 } from "./Types";

const corners: readonly Vec3[] = [
  [0, 0, -GROUND_RADIUS],
  [0.5, 0, -GROUND_RADIUS / 2],
  [0.5, 0, GROUND_RADIUS / 2],
  [0, 0, GROUND_RADIUS],
  [-0.5, 0, GROUND_RADIUS / 2],
  [-0.5, 0, -GROUND_RADIUS / 2],
];

function outsideEdges(model: MapModel) {
  const edges = new Set<number>();
  for (const part of model.parts.filter(({ castsShadow }) => castsShadow)) {
    const { positions } = part.mesh;
    const [x, , z] = part.position ?? [0, 0, 0];
    for (let vertex = 0; vertex < positions.length; vertex += 3)
      corners.forEach((a, edge) => {
        const b = corners[(edge + 1) % 6];
        const cross =
          (b[0] - a[0]) * (positions[vertex + 2] + z - a[2]) -
          (b[2] - a[2]) * (positions[vertex] + x - a[0]);
        if (cross < -1e-6) edges.add(edge);
      });
  }
  return edges;
}

const layouts = [0, 1, 2, 3] as const;

it.each(layouts)(
  "keeps layout %i within exterior edges and spans shared forest seams",
  (variant) => {
    expect(outsideEdges(getTerrainModel("forest", { variant }))).toEqual(
      new Set(),
    );
    for (let edge = 0; edge < 6; edge++)
      expect(
        outsideEdges(
          getTerrainModel("forest", { variant, adjacentEdges: 1 << edge }),
        ),
      ).toEqual(new Set([edge]));
  },
);

function crownFootprints({ mesh, position = [0, 0, 0] }: ModelPart) {
  const { positions, normals } = mesh;
  const crowns = new Map<string, { x: number; z: number; radius: number }>();
  for (let index = 0; index < positions.length; index += 9) {
    // Raised underside triangles start at the crown center. The lower crown
    // has the widest radius. Trunk undersides sit on the ground.
    if (positions[index + 1] <= 0 || normals[index + 1] > -0.99) continue;
    const x = positions[index] + position[0];
    const z = positions[index + 2] + position[2];
    const radius = Math.hypot(
      positions[index + 3] - positions[index],
      positions[index + 5] - positions[index + 2],
    );
    const key = `${x},${z}`;
    if (radius > (crowns.get(key)?.radius ?? 0))
      crowns.set(key, { x, z, radius });
  }
  return [...crowns.values()];
}

it.each(layouts)(
  "keeps layout %i seam crowns clear of interior and neighboring crowns",
  (variant) => {
    const interior = crownFootprints(
      getTerrainModel("forest", { variant }).parts[1],
    );
    expect(interior.length).toBeGreaterThan(0);
    for (const [edge, [q, r]] of HEX_NEIGHBORS.entries()) {
      const [neighborX, , neighborZ] = tilePosition3D({ q, r });
      const opposite = (edge + 3) % HEX_NEIGHBORS.length;
      const seamPart = getTerrainModel("forest", {
        variant,
        adjacentEdges: 1 << edge,
      }).parts.at(-1)!;
      const [seam] = crownFootprints(seamPart);
      for (const crown of interior)
        expect(Math.hypot(crown.x - seam.x, crown.z - seam.z)).toBeGreaterThan(
          crown.radius + seam.radius,
        );
      for (const neighborVariant of layouts) {
        const neighbor = getTerrainModel("forest", {
          variant: neighborVariant,
          adjacentEdges: 1 << opposite,
        });
        for (const crown of neighbor.parts.slice(1).flatMap(crownFootprints))
          expect(
            Math.hypot(
              crown.x + neighborX - seam.x,
              crown.z + neighborZ - seam.z,
            ),
          ).toBeGreaterThan(crown.radius + seam.radius);
      }
    }
  },
);

it("shares seam meshes while reusing a stable, distinct interior for each layout", () => {
  const forests = layouts.map((variant) =>
    getTerrainModel("forest", { variant, adjacentEdges: 1 << 1 }),
  );
  expect(new Set(forests.map(({ parts }) => parts[1].mesh)).size).toBe(
    layouts.length,
  );
  expect(new Set(forests.map(({ parts }) => parts[2].mesh)).size).toBe(1);
  expect(getTerrainModel("forest", { variant: 3, adjacentEdges: 1 << 1 })).toBe(
    forests[3],
  );
});

it("keeps more trees on untouched forest than beside a pylon or a facility", () => {
  const [untouched, pylon, facility] = [0, 0.17, 0.65].map((footprint) =>
    getTerrainModel("forest", { footprint })
      .parts.filter(({ castsShadow }) => castsShadow)
      .reduce((sum, { mesh }) => sum + mesh.positions.length / 9, 0),
  );
  expect(untouched).toBeGreaterThan(pylon);
  expect(pylon).toBeGreaterThan(facility);
  expect(facility).toBeGreaterThan(0);
});

it("shares dry canopy geometry and replaces burned crowns with fewer, shorter snags", () => {
  const green = getTerrainModel("forest", { adjacentEdges: 1 });
  const dry = getTerrainModel("forest", { adjacentEdges: 1, weather: "dry" });
  const parched = getTerrainModel("forest", {
    adjacentEdges: 1,
    weather: "parched",
  });
  const ash = getTerrainModel("forest", {
    adjacentEdges: 1,
    weather: "scorched",
  });
  expect(dry.parts[1].mesh.positions).toBe(green.parts[1].mesh.positions);
  expect(parched.parts[1].mesh.positions).toBe(green.parts[1].mesh.positions);
  expect(dry.parts[1].mesh.colors).not.toEqual(green.parts[1].mesh.colors);
  expect(parched.parts[1].mesh.colors).not.toEqual(dry.parts[1].mesh.colors);
  expect(ash.height).toBeLessThan(green.height);
  expect(ash.parts).toHaveLength(2);
  expect(ash.parts[0].mesh.colors).not.toEqual(green.parts[0].mesh.colors);
  expect(
    getTerrainModel("forest", { adjacentEdges: 1, weather: "parched" }),
  ).toBe(parched);
});
