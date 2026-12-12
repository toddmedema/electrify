import { FOREST_LAYOUT_COUNT } from "./ForestModels";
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

it("keeps perimeter trees beside wide clearings in all seeded stands", () => {
  const bareLayouts = Array.from(
    { length: FOREST_LAYOUT_COUNT },
    (_, variant) => variant,
  ).filter(
    (variant) =>
      !getTerrainModel("forest", { variant, footprint: 0.8 }).parts.some(
        ({ material }) => material === "forest-canopy",
      ),
  );
  expect(bareLayouts).toEqual([]);
});

it("keeps crowns clear across every pairing of the seeded stands", () => {
  // Standard conifers have the full crowns. Their radius also bounds the
  // narrower High conifer profiles at these same trunk positions.
  const stands = Array.from({ length: FOREST_LAYOUT_COUNT }, (_, variant) =>
    HEX_NEIGHBORS.map((_, edge) => {
      const model = getTerrainModel("forest", {
        variant,
        adjacentEdges: 1 << edge,
      });
      return model.parts
        .filter(({ castsShadow }) => castsShadow)
        .flatMap(crownFootprints);
    }),
  );
  const collisions: string[] = [];
  for (const [edge, [q, r]] of HEX_NEIGHBORS.entries()) {
    const [neighborX, , neighborZ] = tilePosition3D({ q, r });
    const opposite = (edge + 3) % HEX_NEIGHBORS.length;
    stands.forEach((left, variant) => {
      const ownSeam = left[edge].at(-1)!;
      if (
        left[edge]
          .slice(0, -1)
          .some(
            (a) =>
              Math.hypot(a.x - ownSeam.x, a.z - ownSeam.z) <
              a.radius + ownSeam.radius,
          )
      )
        collisions.push(`${variant}:${edge}:self`);
      stands.forEach((right, neighborVariant) => {
        if (
          left[edge].some((a) =>
            right[opposite].some(
              (b) =>
                Math.hypot(a.x - b.x - neighborX, a.z - b.z - neighborZ) <
                a.radius + b.radius,
            ),
          )
        )
          collisions.push(`${variant}:${edge}:${neighborVariant}`);
      });
    });
  }
  expect(collisions).toEqual([]);
});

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

it("marks living foliage for shading and leaves shorter snags after a fire", () => {
  const green = getTerrainModel("forest", { adjacentEdges: 1 });
  const ash = getTerrainModel("forest", {
    adjacentEdges: 1,
    weather: "scorched",
  });
  expect(green.parts[0].material).toBeUndefined();
  expect(
    green.parts.slice(1).every((part) => part.material === "forest-canopy"),
  ).toBe(true);
  expect(ash.parts.every((part) => part.material !== "forest-canopy")).toBe(
    true,
  );
  expect(ash.height).toBeLessThan(green.height);
  expect(ash.parts).toHaveLength(2);
  expect(ash.parts[0].mesh.colors).not.toEqual(green.parts[0].mesh.colors);
  expect(
    getTerrainModel("forest", { adjacentEdges: 1, weather: "scorched" }),
  ).toBe(ash);
});

it("gives young spruce a lighter contact patch than mature broad crowns", () => {
  const stand = getTerrainModel("forest", {
    variant: 0,
    graphicsQuality: "high",
  });
  const contacts = stand.parts.filter(
    ({ material }) => material === "contact-shadow",
  );
  expect(contacts).toHaveLength(1);
  const { positions, colors } = contacts[0].mesh;
  const scalarsPerPatch = 18; // Two triangles, three axes per vertex.
  expect(positions).toHaveLength(13 * scalarsPerPatch);
  const patch = (index: number) => {
    const start = index * scalarsPerPatch;
    return {
      width: positions[start + 6] - positions[start],
      opacity: colors[start + 2],
    };
  };
  const spruce = patch(6);
  const mature = patch(9);
  expect(spruce.opacity).toBeLessThan(mature.opacity);
  expect(spruce.width).toBeLessThan(mature.width);
  expect(mature.opacity).toBeLessThanOrEqual(0.46);
});

it.each(layouts)(
  "gives High quality forest layout %i a distinct connected canopy within existing tile edges",
  (variant) => {
    const standard = getTerrainModel("forest", { variant });
    const options = { variant, graphicsQuality: "high" } as const;
    const detailed = getTerrainModel("forest", options);
    expect(detailed.parts[1].mesh.positions).not.toEqual(
      standard.parts[1].mesh.positions,
    );
    expect(detailed.key).not.toBe(standard.key);
    expect(detailed.parts[0]).toEqual(standard.parts[0]);
    expect(detailed.height).toBe(standard.height);
    expect(outsideEdges(detailed)).toEqual(new Set());
    expect(detailed.parts[1].mesh.positions.length).toBeLessThanOrEqual(
      standard.parts[1].mesh.positions.length * 1.34,
    );
    expect(getTerrainModel("forest", options)).toBe(detailed);

    for (let edge = 0; edge < 6; edge++) {
      const adjacentEdges = 1 << edge;
      const detailedSeam = getTerrainModel("forest", {
        ...options,
        adjacentEdges,
      });
      const standardSeam = getTerrainModel("forest", {
        variant,
        adjacentEdges,
      });
      expect(
        detailedSeam.parts.filter((part) => part.material !== "contact-shadow"),
      ).toHaveLength(standardSeam.parts.length);
      expect(detailedSeam.parts[2].mesh.positions.length).toBeGreaterThan(
        standardSeam.parts[2].mesh.positions.length,
      );
      expect(outsideEdges(detailedSeam)).toEqual(new Set([edge]));
      expect(detailedSeam.parts[1].mesh).toBe(detailed.parts[1].mesh);
      expect(detailedSeam.parts[2].mesh).toBe(
        getTerrainModel("forest", { graphicsQuality: "high", adjacentEdges: 1 })
          .parts[2].mesh,
      );
      expect(detailedSeam.parts[2].position).toEqual(
        standardSeam.parts[2].position,
      );
    }
    const footprint = 0.65;
    const cleared = getTerrainModel("forest", { ...options, footprint });
    expect(cleared.parts[1].mesh.positions.length).toBeLessThan(
      detailed.parts[1].mesh.positions.length,
    );
    expect(getTerrainModel("forest", { ...options, weather: "scorched" })).toBe(
      getTerrainModel("forest", { variant, weather: "scorched" }),
    );
  },
);

it("gives separate coordinate-selected stands distinct trunk layouts", () => {
  const options = { graphicsQuality: "high" } as const;
  const stands = Array.from({ length: FOREST_LAYOUT_COUNT }, (_, variant) =>
    getTerrainModel("forest", { ...options, variant }),
  );
  const positions = stands.map(({ parts }) =>
    Array.from(parts[1].mesh.positions).join(","),
  );
  expect(new Set(positions).size).toBe(stands.length);
  for (const [variant, stand] of stands.entries()) {
    expect(getTerrainModel("forest", { ...options, variant })).toBe(stand);
    expect(outsideEdges(stand)).toEqual(new Set());
  }
});
