import { SceneBuilder } from "./SceneBuilder";
import { createGame } from "../../../testing/Simulator";
import { regionalMapViews } from "../../../helpers/RegionalMap";
import { hydroTerrain } from "./HydroWater";
import type { TerrainType } from "../../../Types";
import { HEX_NEIGHBORS, waterPorts } from "../TerritoryHexGeometry";
import {
  CAMERA_COS,
  CAMERA_SIN,
  GROUND_RADIUS,
  tilePosition3D,
} from "./Projection";
import { GROUND_PALETTES, PALETTE } from "./Palette";
import { getStructureModel } from "./StructureModels";
import { surfaceHeight } from "./SurfaceHeight";
import { damChannel, getTerrainModel } from "./TerrainModels";
import type {
  MapMesh,
  MapModel,
  ModelPart,
  TerrainModelOptions,
  Vec3,
} from "./Types";
import {
  RESERVOIR_DAM_CUT,
  RESERVOIR_FULL_HEIGHT,
  WATERSHED_LEVEL_OFFSETS,
  reservoirLift,
  waterLevelOffset,
} from "./WaterSurface";

const TERRAINS: readonly TerrainType[] = [
  "plains",
  "city",
  "forest",
  "hills",
  "mountain",
  "river",
  "lake",
  "ocean",
];
const EPSILON = 1e-6;
const CORNERS: readonly Vec3[] = [
  [0, 0, -GROUND_RADIUS],
  [0.5, 0, -GROUND_RADIUS / 2],
  [0.5, 0, GROUND_RADIUS / 2],
  [0, 0, GROUND_RADIUS],
  [-0.5, 0, GROUND_RADIUS / 2],
  [-0.5, 0, -GROUND_RADIUS / 2],
];

function triangles(mesh: MapMesh): Vec3[][] {
  const result: Vec3[][] = [];
  for (let i = 0; i < mesh.positions.length; i += 9)
    result.push(
      [0, 3, 6].map((offset): Vec3 => [
        mesh.positions[i + offset],
        mesh.positions[i + offset + 1],
        mesh.positions[i + offset + 2],
      ]),
    );
  return result;
}

function projectedArea(polygon: readonly Vec3[]) {
  let area = 0;
  polygon.forEach((a, index) => {
    const b = polygon[(index + 1) % polygon.length];
    area += a[0] * b[2] - a[2] * b[0];
  });
  return Math.abs(area) / 2;
}

/** Intersect the actual triangles with the open pad; checking only vertices misses crossing faces. */
function insidePad(triangle: readonly Vec3[], halfWidth: number) {
  let polygon = triangle;
  for (const [axis, sign] of [
    [0, 1],
    [0, -1],
    [2, 1],
    [2, -1],
  ] as const) {
    const clipped: Vec3[] = [];
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i],
        b = polygon[(i + 1) % polygon.length];
      const da = halfWidth - EPSILON - a[axis] * sign;
      const db = halfWidth - EPSILON - b[axis] * sign;
      const insideA = da >= 0,
        insideB = db >= 0;
      if (insideA) clipped.push(a);
      if (insideA !== insideB) {
        const t = da / (da - db);
        clipped.push([
          a[0] + (b[0] - a[0]) * t,
          a[1] + (b[1] - a[1]) * t,
          a[2] + (b[2] - a[2]) * t,
        ]);
      }
    }
    polygon = clipped;
  }
  return polygon;
}

function isWater({ material }: ModelPart) {
  return (
    material === "water" ||
    material === "ocean-water" ||
    material === "watershed-water" ||
    material === "river-water" ||
    material === "reservoir-water"
  );
}

function waterTriangles(model: MapModel) {
  return model.parts.filter(isWater).flatMap(({ mesh }) => triangles(mesh));
}

function edgeWater(model: MapModel, edge: number): Vec3[] {
  const a = CORNERS[edge],
    b = CORNERS[(edge + 1) % 6];
  const distance = (p: Vec3) =>
    (b[0] - a[0]) * (p[2] - a[2]) - (b[2] - a[2]) * (p[0] - a[0]);
  const unique = new Map<string, Vec3>();
  waterTriangles(model)
    .flat()
    .forEach((p) => {
      if (Math.abs(distance(p)) < EPSILON)
        unique.set(p.map((n) => n.toFixed(6)).join(","), p);
    });
  return [...unique.values()];
}

it.each(TERRAINS)(
  "builds %s as a solid tile with a level floor and separate relief",
  (terrain) => {
    const model = getTerrainModel(terrain);
    expect(model.key).toMatch(new RegExp(`^terrain:${terrain}:`));
    expect(model.footprint).toBe(1);
    expect(model.terminals).toEqual([]);
    expect(model.parts[0]).toMatchObject({
      castsShadow: false,
      receivesShadow: true,
    });
    const floor = model.parts[0].mesh;
    const faces = triangles(floor);
    expect(faces.some((face) => face.every((p) => p[1] < -0.05))).toBe(true);
    expect(
      faces.some(
        (face) =>
          face.some((p) => p[1] === 0) && face.some((p) => p[1] < -0.05),
      ),
    ).toBe(true);
    const top = faces.filter((face) => face.every((p) => p[1] === 0));
    expect(
      [...top, ...waterTriangles(model)].reduce(
        (sum, face) => sum + projectedArea(face),
        0,
      ),
    ).toBeCloseTo(Math.sqrt(3) / 2, 6);
    // Ground decoration sits below the projected shadow plane.
    expect(Math.max(...faces.flat().map((p) => p[1]))).toBeLessThan(0.003);
    model.parts.slice(1).forEach((part) => {
      const water = isWater(part);
      expect(part).toMatchObject({
        castsShadow: !water && terrain !== "hills" && terrain !== "lake",
        receivesShadow: water,
      });
      expect(part.motion).toBeUndefined();
    });
    const heights = model.parts.flatMap((part) =>
      Array.from(part.mesh.positions).filter((_p, i) => i % 3 === 1),
    );
    expect(model.height).toBeCloseTo(Math.max(...heights), 6);
  },
);

it.each(
  TERRAINS.filter((terrain) => terrain !== "forest" && terrain !== "lake"),
)("uses one base color across level %s land and water", (terrain) => {
  const model = getTerrainModel(terrain);
  for (const { mesh } of model.parts.filter((part) => part.receivesShadow)) {
    const colors = new Set<string>();
    triangles(mesh).forEach((face, index) => {
      if (face.every((p) => p[1] === 0))
        colors.add(mesh.colors.slice(index * 9, index * 9 + 3).join(","));
    });
    expect(colors.size).toBeLessThanOrEqual(1);
  }
});

function groundColorsAtX(model: MapModel, x: number) {
  const { positions, normals, colors } = model.parts[0].mesh;
  const result = new Map<number, string>();
  for (let i = 0; i < positions.length; i += 3)
    if (positions[i] === x && positions[i + 1] === 0 && normals[i + 1] > 0.99)
      result.set(positions[i + 2], colors.slice(i, i + 3).join(","));
  return result;
}

it.each(["arid", "dry", "temperate", "lush"] as const)(
  "uses the same %s turf under forest canopies, hills, and city paving",
  (groundClimate) => {
    const turf = Float32Array.from(GROUND_PALETTES[groundClimate].turf).join(
      ",",
    );
    for (const terrain of ["forest", "hills", "city"] as const) {
      const { colors, normals, positions } = getTerrainModel(terrain, {
        groundClimate,
        adjacentEdges: 0b111111,
      }).parts[0].mesh;
      const level = new Set<string>();
      for (let i = 0; i < positions.length; i += 3)
        if (positions[i + 1] === 0 && normals[i + 1] > 0.99)
          level.add(colors.slice(i, i + 3).join(","));
      expect({ terrain, colors: [...level] }).toEqual({
        terrain,
        colors: [turf],
      });
    }
    const plains = getTerrainModel("plains", { groundClimate });
    expect(new Set(groundColorsAtX(plains, 0.5).values())).toEqual(
      new Set([turf]),
    );
  },
);

it("shares an unsplit dry edge with the terrain next to a closed lake", () => {
  const lakeEdge = groundColorsAtX(getTerrainModel("lake"), 0.5);
  const forestEdge = groundColorsAtX(getTerrainModel("forest"), 0.5);
  expect(forestEdge.size).toBe(2);
  expect(lakeEdge).toEqual(forestEdge);
});

it.each(["arid", "dry", "temperate", "lush"] as const)(
  "carries %s terrain color to the lake bank",
  (groundClimate) => {
    const turf = Float32Array.from(GROUND_PALETTES[groundClimate].turf).join(
      ",",
    );
    for (const adjacentEdges of [0, 1 << 1]) {
      const { mesh } = getTerrainModel("lake", {
        adjacentEdges,
        groundClimate,
        variant: 1,
      }).parts[0];
      const dryColors = new Set<string>();
      for (let i = 0; i < mesh.positions.length; i += 3) {
        if (mesh.positions[i + 1] === 0 && mesh.normals[i + 1] === 1)
          dryColors.add(mesh.colors.slice(i, i + 3).join(","));
      }
      expect(dryColors.size).toBe(1);
      expect(dryColors.has(turf)).toBe(true);
    }
  },
);

it.each(["plains", "hills", "forest", "river", "lake"] as const)(
  "uses dry soil or lush vegetation on exposed %s ground",
  (terrain) => {
    function groundHue(groundClimate: "arid" | "lush") {
      const { positions, colors, normals } = getTerrainModel(terrain, {
        groundClimate,
      }).parts[0].mesh;
      let greenAboveRed = 0;
      for (let i = 0; i < positions.length; i += 3)
        if (positions[i + 1] === 0 && normals[i + 1] > 0.99)
          greenAboveRed += colors[i + 1] - colors[i];
      return greenAboveRed;
    }
    expect(groundHue("arid")).toBeLessThan(0);
    expect(groundHue("lush")).toBeGreaterThan(0);
  },
);

it("keeps each climate's ground when reusing joined hill sites", () => {
  const hillSite = {
    q: 0,
    r: 0,
    terrainAt: new Map([["0,0", "hills" as const]]),
  };
  const arid = getTerrainModel("hills", { hillSite, groundClimate: "arid" });
  const lush = getTerrainModel("hills", { hillSite, groundClimate: "lush" });
  expect(arid.key).not.toEqual(lush.key);
  expect(arid.parts[0].mesh.colors).not.toEqual(lush.parts[0].mesh.colors);
  expect(arid.parts[0].mesh.positions).toEqual(lush.parts[0].mesh.positions);
  expect(getTerrainModel("hills", { hillSite, groundClimate: "arid" })).toBe(
    arid,
  );
});

it("keeps arid plains free of farm buildings and orchards", () => {
  for (let variant = 0; variant < 4; variant++) {
    const desert = getTerrainModel("plains", {
      groundClimate: "arid",
      variant,
    });
    expect(desert.height).toBe(0);
    expect(desert.parts).toHaveLength(1);
    expect(
      getTerrainModel("plains", {
        groundClimate: "arid",
        variant,
        footprint: 0.8,
      }),
    ).toBe(desert);
  }
});

it("keeps rock, water and canopy materials separate from the regional ground color", () => {
  expect(getTerrainModel("ocean", { groundClimate: "arid" })).toBe(
    getTerrainModel("ocean", { groundClimate: "lush" }),
  );
  // Exposed rock at the crest keeps its own color. The lower apron uses
  // local turf so its edge blends into adjoining land.
  const dryMountain = getTerrainModel("mountain", { groundClimate: "arid" });
  const lushMountain = getTerrainModel("mountain", { groundClimate: "lush" });
  expect(reliefVertex(dryMountain, 0, 0).color).toEqual(
    reliefVertex(lushMountain, 0, 0).color,
  );
  for (const terrain of ["river", "lake", "forest"] as const) {
    const { mesh: dry } = getTerrainModel(terrain, {
      groundClimate: "arid",
    }).parts.at(-1)!;
    const { mesh: lush } = getTerrainModel(terrain, {
      groundClimate: "lush",
    }).parts.at(-1)!;
    expect(dry.colors).toEqual(lush.colors);
  }
});

it("keeps the rectangular field edges and crop rows on one survey grid across all four farms", () => {
  let bearing: number | undefined;
  for (let variant = 0; variant < 4; variant++) {
    const floor = getTerrainModel("plains", { variant }).parts[0].mesh;
    const farmland = triangles(floor).filter((face) =>
      face.every((p) => p[1] > 0),
    );
    expect(farmland.length).toBeGreaterThan(0);
    for (const face of farmland) {
      // The two short sides of a triangulated rectangle follow its boundaries.
      const edges = face
        .map(([x, , z], i) => {
          const next = face[(i + 1) % 3];
          return { dx: next[0] - x, dz: next[2] - z };
        })
        .sort((a, b) => Math.hypot(a.dx, a.dz) - Math.hypot(b.dx, b.dz));
      const angles = edges.slice(0, 2).map(({ dx, dz }) => Math.atan2(dz, dx));
      bearing ??= angles[0];
      expect(Math.cos(angles[0] - angles[1])).toBeCloseTo(0, 5);
      for (const angle of angles)
        expect(Math.sin(2 * (angle - bearing))).toBeCloseTo(0, 5);
    }
  }
});

it("draws four distinct farm footprints and keeps their fields and buildings clear of energy sites", () => {
  const fields = new Set<string>();
  for (let variant = 0; variant < 4; variant++) {
    const farm = getTerrainModel("plains", { variant });
    expect(farm.parts[1].terrainRelief).toBeUndefined();
    const plots = triangles(farm.parts[0].mesh).filter((face) =>
      face.every((p) => p[1] > 0),
    );
    expect(plots.length).toBeGreaterThan(0);
    fields.add(JSON.stringify(plots));
    expect(farm.height).toBeGreaterThan(0);
    for (const footprint of [0.24, 0.6, 0.7, 0.9]) {
      const occupied = getTerrainModel("plains", { variant, footprint });
      for (const part of occupied.parts)
        for (const face of triangles(part.mesh).filter((face) =>
          face.some((p) => p[1] > 0),
        ))
          expect(projectedArea(insidePad(face, footprint / 2))).toBeLessThan(
            1e-10,
          );
    }
  }
  expect(fields.size).toBe(4);
});

it("flattens only decorative farm props on Low without changing the crop floor", () => {
  for (let variant = 0; variant < 4; variant++) {
    const farmOnHigh = getTerrainModel("plains", {
      variant,
      graphicsQuality: "high",
    });
    expect(farmOnHigh.parts.some((part) => part.castsShadow)).toBe(true);
    for (const footprint of [0, 0.6, 0.9]) {
      const options = { variant, footprint };
      const canonical = getTerrainModel("plains", options);
      const low = getTerrainModel("plains", {
        ...options,
        graphicsQuality: "standard",
      });
      const high = getTerrainModel("plains", {
        ...options,
        graphicsQuality: "high",
      });
      expect(low.parts).toHaveLength(1);
      expect(low.parts[0]).toEqual(canonical.parts[0]);
      expect(low.height).toBe(0);
      expect(low.footprint).toBe(canonical.footprint);
      expect(low.terminals).toEqual(canonical.terminals);
      expect(low.key).not.toBe(canonical.key);
      expect(low.key).not.toBe(high.key);
      expect(
        getTerrainModel("plains", { ...options, graphicsQuality: "standard" }),
      ).toBe(low);
    }
  }
});

it("separates the access lane from the orchard at their actual overlap", () => {
  const farm = getTerrainModel("plains", {
    variant: 1,
    graphicsQuality: "high",
  });
  const angle = Math.PI / 12;
  const orchardEntrance: Vec3 = [
    0.165 * Math.cos(angle) - 0.066 * Math.sin(angle),
    0,
    0.165 * Math.sin(angle) + 0.066 * Math.cos(angle),
  ];
  const layers = triangles(farm.parts[0].mesh)
    .filter((face) => {
      if (!face.every((point) => point[1] > 0)) return false;
      const subdivisions = face.reduce(
        (area, a, i) =>
          area + projectedArea([a, face[(i + 1) % 3], orchardEntrance]),
        0,
      );
      return Math.abs(subdivisions - projectedArea(face)) < 1e-8;
    })
    .map((face) => face[0][1]);
  expect(layers).toHaveLength(2);
  const [orchard, lane] = layers;
  expect(lane).toBeGreaterThan(orchard);
  expect(lane).toBeLessThan(0.003);
});

it("adds High Quality farm tracks and scrub within the existing mesh batches and terrain bounds", () => {
  for (let variant = 0; variant < 4; variant++) {
    const standard = getTerrainModel("plains", { variant });
    const options = { variant, graphicsQuality: "high" as const };
    const detailed = getTerrainModel("plains", options);
    expect(detailed.parts[0].mesh.positions.length).toBeGreaterThan(
      standard.parts[0].mesh.positions.length,
    );
    expect(detailed.parts[1].mesh.positions.length).toBeGreaterThan(
      standard.parts[1].mesh.positions.length,
    );
    const isContact = (part: ModelPart) => part.material === "contact-shadow";
    expect(standard.parts.filter(isContact)).toHaveLength(0);
    expect(detailed.parts.filter(isContact)).toHaveLength(1);
    expect(detailed.parts.filter((part) => !isContact(part))).toHaveLength(
      standard.parts.length,
    );
    expect(getTerrainModel("plains", options)).toBe(detailed);
    expect(getTerrainModel("plains", { variant })).toBe(standard);
    expect(
      getTerrainModel("plains", { ...options, groundClimate: "arid" }),
    ).toBe(getTerrainModel("plains", { variant, groundClimate: "arid" }));

    for (const footprint of [0, 0.24, 0.6, 0.7, 0.9]) {
      const cleared = getTerrainModel("plains", { ...options, footprint });
      for (const part of cleared.parts)
        for (const face of triangles(part.mesh).filter((face) =>
          face.some((p) => p[1] > 0),
        )) {
          for (const [x, , z] of face) {
            expect(Math.abs(x)).toBeLessThanOrEqual(0.5 + EPSILON);
            expect(
              Math.abs(z) + Math.abs(x) / Math.sqrt(3),
            ).toBeLessThanOrEqual(GROUND_RADIUS + EPSILON);
          }
          expect(projectedArea(insidePad(face, footprint / 2))).toBeLessThan(
            1e-10,
          );
        }
    }
  }
});

it("keeps every terrain mesh finite and inside its own ground hex", () => {
  for (const terrain of TERRAINS) {
    for (const { material, mesh } of getTerrainModel(terrain).parts) {
      expect(mesh.positions.length % 9).toBe(0);
      expect(mesh.normals).toHaveLength(mesh.positions.length);
      expect(mesh.colors).toHaveLength(mesh.positions.length);
      expect(
        [...mesh.positions, ...mesh.normals, ...mesh.colors].every(
          Number.isFinite,
        ),
      ).toBe(true);
      for (let i = 0; i < mesh.positions.length; i += 3) {
        const x = mesh.positions[i],
          z = mesh.positions[i + 2];
        expect(Math.abs(x)).toBeLessThanOrEqual(0.5 + EPSILON);
        expect(Math.abs(z) + Math.abs(x) / Math.sqrt(3)).toBeLessThanOrEqual(
          GROUND_RADIUS + EPSILON,
        );
        expect(
          Math.hypot(mesh.normals[i], mesh.normals[i + 1], mesh.normals[i + 2]),
        ).toBeCloseTo(1, 5);
      }
      if (
        terrain === "hills" ||
        terrain === "mountain" ||
        (terrain === "lake" && material === "freshwater-ground")
      )
        continue;
      for (let i = 0; i < mesh.normals.length; i += 9) {
        expect(Array.from(mesh.normals.slice(i, i + 3))).toEqual(
          Array.from(mesh.normals.slice(i + 3, i + 6)),
        );
        expect(Array.from(mesh.normals.slice(i, i + 3))).toEqual(
          Array.from(mesh.normals.slice(i + 6, i + 9)),
        );
      }
    }
  }
});

it.each([0, 0.6, 1.01])(
  "reserves the entire central square for a %s-wide occupant",
  (footprint) => {
    for (const terrain of TERRAINS) {
      if (
        !footprint &&
        ["mountain", "forest", "plains", "hills"].includes(terrain)
      )
        continue;
      const model = getTerrainModel(terrain, { footprint });
      const halfWidth = Math.max(0.55, footprint) / 2;
      for (const part of model.parts.slice(1))
        for (const triangle of triangles(part.mesh)) {
          const overlap = insidePad(triangle, halfWidth);
          const intersects =
            projectedArea(overlap) > 1e-10 &&
            overlap.some((p) => p[1] > (model.supportY ?? 0) + EPSILON);
          expect({ terrain, intersects }).toEqual({
            terrain,
            intersects: false,
          });
        }
    }
  },
);

it("retains recognizable forest, hill and mountain volume beside a wide building pad", () => {
  expect(getTerrainModel("forest", { footprint: 0.8 }).height).toBeGreaterThan(
    0.25,
  );
  const terrainAt = new Map<string, TerrainType>([
    ["0,0", "hills"],
    ["1,0", "mountain"],
  ]);
  expect(
    getTerrainModel("hills", {
      footprint: 0.8,
      hillSite: { q: 0, r: 0, terrainAt },
    }).height,
  ).toBeGreaterThan(0.1);
  // The wide pad's terrace is deliberately low (0.228) so it reads as grading.
  expect(
    getTerrainModel("mountain", { footprint: 0.8 }).height,
  ).toBeGreaterThan(0.2);
  expect(getTerrainModel("mountain").height).toBeGreaterThan(
    getTerrainModel("hills").height * 2,
  );
  expect(
    getTerrainModel("forest", { footprint: 0.8 }).parts[1].mesh.positions
      .length,
  ).toBeLessThan(getTerrainModel("forest").parts[1].mesh.positions.length);
});

it("connects the hill slopes across every neighbor edge and descends to open land", () => {
  const plainNeighbor = getTerrainModel("hills");
  for (const [edge, [q, r]] of HEX_NEIGHBORS.entries()) {
    const [x, , z] = tilePosition3D({ q, r });
    const opposite = 1 << ((edge + 3) % 6);
    const terrainAt = new Map<string, TerrainType>([
      ["0,0", "hills"],
      [`${q},${r}`, "hills"],
    ]);
    const same = getTerrainModel("hills", {
      hillSite: { q: 0, r: 0, terrainAt },
    });
    const foothill = getTerrainModel("hills", {
      hillSite: {
        q: 0,
        r: 0,
        terrainAt: new Map([
          ["0,0", "hills"],
          [`${q},${r}`, "mountain"],
        ]),
      },
    });
    const hillNeighbor = getTerrainModel("hills", {
      hillSite: { q, r, terrainAt },
      footprint: 0.6,
    });
    const mountainNeighbor = getTerrainModel("mountain", {
      foothillEdges: opposite,
      variant: 2,
    });
    for (const along of [-0.18, 0, 0.18]) {
      const a = x / 2 - z * along;
      const b = z / 2 + x * along;
      const low = surfaceHeight(plainNeighbor, a, b);
      const hill = surfaceHeight(same, a, b);
      const mountain = surfaceHeight(foothill, a, b);
      expect(low).toBeCloseTo(0, 6);
      expect(hill).toBeGreaterThan(0);
      expect(hill).toBeCloseTo(surfaceHeight(hillNeighbor, a - x, b - z), 6);
      expect(mountain).toBeGreaterThan(0.05);
      expect(mountain).toBeCloseTo(
        surfaceHeight(mountainNeighbor, a - x, b - z),
        6,
      );
    }
  }
});

it("keeps rolling relief through the interior of an uninterrupted hill range", () => {
  const terrainAt = new Map<string, TerrainType>();
  for (let q = -3; q <= 3; q++) {
    for (let r = -3; r <= 3; r++) terrainAt.set(`${q},${r}`, "hills");
  }
  const hill = getTerrainModel("hills", {
    hillSite: { q: 0, r: 0, terrainAt },
  });
  const [north, swale, south] = [-0.3, -0.15, 0].map((z) =>
    surfaceHeight(hill, -0.19, z),
  );
  const [footslope, crest, backslope] = [0, 0.15, 0.3].map((z) =>
    surfaceHeight(hill, 0.19, z),
  );
  expect(Math.min(north, south) - swale).toBeGreaterThan(0.01);
  expect(crest - Math.max(footslope, backslope)).toBeGreaterThan(0.01);
});

function reliefVertex(model: MapModel, x: number, z: number) {
  const { colors, normals, positions } = model.parts[1].mesh;
  for (let i = 0; i < positions.length; i += 3)
    if (
      Math.abs(positions[i] - x) < EPSILON &&
      Math.abs(positions[i + 2] - z) < EPSILON
    )
      return {
        color: colors.slice(i, i + 3),
        normal: normals.slice(i, i + 3),
      };
  throw new Error("No relief vertex at " + [x, z].join(","));
}

it.each(["dry", "lush"] as const)(
  "carries %s turf from the hill into the mountain approach",
  (groundClimate) => {
    const terrainAt = new Map<string, TerrainType>([
      ["0,0", "hills"],
      ["1,0", "mountain"],
    ]);
    const hill = getTerrainModel("hills", {
      groundClimate,
      hillSite: { q: 0, r: 0, terrainAt },
    });
    const mountain = getTerrainModel("mountain", {
      groundClimate,
      foothillEdges: 1 << 4,
    });
    expect(reliefVertex(mountain, -0.5, 0).color).toEqual(
      reliefVertex(hill, 0.5, 0).color,
    );
  },
);

it.each([0, 0.6, 0.8])(
  "keeps the lighting continuous across hill and mountain rims with a %s-wide pad",
  (footprint) => {
    for (const [edge, [q, r]] of HEX_NEIGHBORS.entries()) {
      const terrainAt = new Map<string, TerrainType>([
        ["0,0", "hills"],
        [`${q},${r}`, "mountain"],
      ]);
      const hill = getTerrainModel("hills", {
        footprint,
        hillSite: { q: 0, r: 0, terrainAt },
      });
      const mountain = getTerrainModel("mountain", {
        footprint,
        foothillEdges: 1 << ((edge + 3) % 6),
      });
      const [nx, , nz] = tilePosition3D({ q, r });
      const [ax, , az] = CORNERS[edge];
      const [bx, , bz] = CORNERS[(edge + 1) % 6];
      for (const t of [0, 1 / 6, 0.5, 5 / 6, 1]) {
        const x = ax + (bx - ax) * t;
        const z = az + (bz - az) * t;
        const left = reliefVertex(hill, x, z).normal;
        const right = reliefVertex(mountain, x - nx, z - nz).normal;
        const directionChange = Math.hypot(
          ...left.map((axis, i) => axis - right[i]),
        );
        expect({ edge, t, matches: directionChange < EPSILON }).toEqual({
          edge,
          t,
          matches: true,
        });
      }
      const upright = Float32Array.of(0, 1, 0);
      expect(reliefVertex(hill, ax, az).normal).toEqual(upright);
      expect(reliefVertex(hill, bx, bz).normal).toEqual(upright);
    }
  },
);

it("climbs continuously from the foothill into the mountain slope", () => {
  const terrainAt = new Map<string, TerrainType>([
    ["0,0", "hills"],
    ["0,1", "hills"],
    ["1,-1", "hills"],
    ["1,0", "mountain"],
  ]);
  const hill = getTerrainModel("hills", {
    hillSite: { q: 0, r: 0, terrainAt },
  });
  const mountain = getTerrainModel("mountain", { foothillEdges: 0b111000 });
  const cornerZ = GROUND_RADIUS / 2;
  const corner = surfaceHeight(hill, 0.5, cornerZ);
  const nextHill = getTerrainModel("hills", {
    hillSite: { q: 0, r: 1, terrainAt },
  });
  expect(corner).toBeGreaterThan(0.1);
  expect(corner).toBeCloseTo(surfaceHeight(mountain, -0.5, cornerZ), 6);
  expect(corner).toBeCloseTo(surfaceHeight(nextHill, 0, -GROUND_RADIUS), 6);
  for (const z of [-0.12, 0, 0.12]) {
    const rim = surfaceHeight(hill, 0.5, z);
    expect(rim).toBeCloseTo(surfaceHeight(mountain, -0.5, z), 6);
    const heights = [
      ...[0.24, 0.32, 0.4, 0.5].map((x) => surfaceHeight(hill, x, z)),
      surfaceHeight(mountain, -0.42, z),
    ];
    expect(heights.at(-1)! - heights[0]).toBeGreaterThan(0.04);
    for (let i = 1; i < heights.length; i++) {
      expect(heights[i]).toBeGreaterThanOrEqual(heights[i - 1]);
    }
  }
});

it("blends the ground around a small oil plant without a steep lip", () => {
  const footprint = getStructureModel("oil", [], "small").footprint;
  const hill = getTerrainModel("hills", { footprint });
  const { normals } = hill.parts[1].mesh;
  // A 45-degree bank already reads as a cliff on these rolling hills.
  const up = normals.filter((_, i) => i % 3 === 1);
  expect(Math.min(...up)).toBeGreaterThan(Math.SQRT1_2);
  for (const x of [-footprint / 2, footprint / 2])
    expect(surfaceHeight(hill, x, 0)).toBeCloseTo(hill.supportY!, 6);
});

it("samples different stretches of the ridge and levels only the occupied site", () => {
  const terrainAt = new Map<string, TerrainType>([
    ["0,0", "hills"],
    ["1,0", "hills"],
    ["2,0", "hills"],
  ]);
  const crests = [0, 1, 2].map((q) => {
    const hillSite = { q, r: 0, terrainAt };
    const natural = getTerrainModel("hills", { hillSite });
    const graded = getTerrainModel("hills", { hillSite, footprint: 0.6 });
    expect(surfaceHeight(natural, 0, 0)).toBeGreaterThan(0.08);
    expect(surfaceHeight(graded, 0, 0)).toBeCloseTo(
      surfaceHeight(natural, 0, 0),
      5,
    );
    return natural.height;
  });
  expect(new Set(crests).size).toBe(3);
});

it.each([0.7, 0.9])(
  "keeps the shared hill and mountain rims beside a %s-wide building pad",
  (footprint) => {
    for (const [edge, [q, r]] of HEX_NEIGHBORS.entries()) {
      const [x, , z] = tilePosition3D({ q, r });
      const opposite = 1 << ((edge + 3) % 6);
      for (const terrain of ["hills", "mountain"] as const) {
        const terrainAt = new Map<string, TerrainType>([
          ["0,0", "hills"],
          [`${q},${r}`, terrain],
        ]);
        const graded = getTerrainModel("hills", {
          footprint,
          hillSite: { q: 0, r: 0, terrainAt },
        });
        const neighbor = getTerrainModel(
          terrain,
          terrain === "hills"
            ? { hillSite: { q, r, terrainAt } }
            : { foothillEdges: opposite },
        );
        for (const along of [-0.18, 0, 0.18]) {
          const a = x / 2 - z * along;
          const b = z / 2 + x * along;
          const shared = surfaceHeight(neighbor, a - x, b - z);
          expect(shared).toBeGreaterThan(0);
          expect(surfaceHeight(graded, a, b)).toBeCloseTo(shared, 6);
        }
        for (const [px, pz] of [
          [0, 0],
          [footprint / 2, 0],
          [0, -footprint / 2],
        ])
          expect(surfaceHeight(graded, px, pz)).toBeCloseTo(
            graded.supportY!,
            6,
          );
      }
    }
  },
);

it("continues the mountain ridge through a shared corner", () => {
  const sites = [
    [0, 0],
    [1, 0],
    [0, 1],
  ];
  const heights = sites.map(([q, r]) => {
    const adjacentEdges = HEX_NEIGHBORS.reduce(
      (mask, [dq, dr], edge) =>
        sites.some(([x, z]) => q + dq === x && r + dr === z)
          ? mask | (1 << edge)
          : mask,
      0,
    );
    const [x, , z] = tilePosition3D({ q, r });
    const model = getTerrainModel("mountain", { adjacentEdges });
    return surfaceHeight(model, 0.5 - x, GROUND_RADIUS / 2 - z);
  });
  expect(heights[0]).toBeGreaterThan(0.22);
  for (const height of heights) expect(height).toBeCloseTo(heights[0], 6);
});

it("shades the natural mountain flanks continuously across triangle edges", () => {
  const { positions, normals } = getTerrainModel("mountain").parts[1].mesh;
  const vertices = new Map<string, readonly number[]>();
  for (let i = 0; i < positions.length; i += 3) {
    const point = Array.from(positions.slice(i, i + 3));
    const normal = Array.from(normals.slice(i, i + 3));
    const key = point.map((value) => value.toFixed(6)).join(",");
    const other = vertices.get(key) ?? normal;
    normal.forEach((value, axis) => expect(value).toBeCloseTo(other[axis], 5));
    vertices.set(key, normal);
  }
  expect(vertices.size).toBeLessThan(positions.length / 3);
  expect(
    new Set([...vertices.values()].map((normal) => normal.join(","))).size,
  ).toBeGreaterThan(4);
});

it("joins all six mountain edges with matching height and rock color", () => {
  const edgeProfile = (model: MapModel, edge: number, offset: Vec3) => {
    const a = CORNERS[edge],
      b = CORNERS[(edge + 1) % CORNERS.length];
    const { positions, colors } = model.parts[1].mesh;
    const profile = new Map<string, string>();
    const rounded = (value: number) =>
      value.toFixed(6).replace("-0.000000", "0.000000");
    for (let i = 0; i < positions.length; i += 3) {
      const [x, y, z] = positions.subarray(i, i + 3);
      if (
        Math.abs((b[0] - a[0]) * (z - a[2]) - (b[2] - a[2]) * (x - a[0])) >
        EPSILON
      )
        continue;
      const point = [x + offset[0], y + offset[1], z + offset[2]]
        .map(rounded)
        .join(",");
      const color = Array.from(colors.subarray(i, i + 3))
        .map(rounded)
        .join(",");
      profile.set(point, color);
    }
    return profile;
  };

  for (const [edge, [q, r]] of HEX_NEIGHBORS.entries()) {
    const opposite = (edge + 3) % 6;
    const natural = getTerrainModel("mountain", { adjacentEdges: 1 << edge });
    const developed = getTerrainModel("mountain", {
      footprint: 0.24,
      adjacentEdges: 1 << opposite,
    });
    const naturalEdge = edgeProfile(natural, edge, [0, 0, 0]);
    expect(naturalEdge.size).toBeGreaterThanOrEqual(3);
    const offset = tilePosition3D({ q, r });
    expect(naturalEdge).toEqual(edgeProfile(developed, opposite, offset));
    expect(
      [...naturalEdge.keys()].some(
        (point) => Number(point.split(",")[1]) > 0.25,
      ),
    ).toBe(true);
    expect(natural.parts[0].mesh).toBe(developed.parts[0].mesh);
  }
});

it("keeps opaque water level, lake water enclosed and ocean water continuous at every edge", () => {
  for (const terrain of ["river", "lake", "ocean"] as const) {
    expect(waterTriangles(getTerrainModel(terrain)).length).toBeGreaterThan(0);
    expect(
      waterTriangles(getTerrainModel(terrain))
        .flat()
        .every((p) => p[1] === 0),
    ).toBe(true);
  }
  for (let edge = 0; edge < 6; edge++) {
    expect(edgeWater(getTerrainModel("lake"), edge)).toHaveLength(0);
    expect(edgeWater(getTerrainModel("ocean"), edge)).toHaveLength(2);
  }
});

it.each([0, 1, 2, 3])(
  "lets the banks of closed lake variant %i descend from the surrounding ground",
  (variant) => {
    const lake = getTerrainModel("lake", { variant });
    expect(lake.height).toBe(0);
  },
);

it("keeps the base water color continuous at the split through a shared reservoir lake", () => {
  const lake = getTerrainModel("lake", { ports: [1, 4] });
  const dam = hydroTerrain(lake, 3, true);
  const upstream = dam.parts.find(({ waterLevelRange }) => waterLevelRange)!;
  const downstream = dam.parts.find(
    ({ material }) => material === "river-water",
  )!;
  const cutColors = ({ positions, colors }: MapMesh) => {
    const edge = new Map<number, number[]>();
    for (let i = 0; i < positions.length; i += 3) {
      if (Math.abs(positions[i] - RESERVOIR_DAM_CUT) < EPSILON)
        edge.set(positions[i + 2], Array.from(colors.slice(i, i + 3)));
    }
    return edge;
  };

  const reservoirColors = cutColors(upstream.mesh);
  expect(reservoirColors.size).toBeGreaterThan(0);
  expect(cutColors(downstream.mesh)).toEqual(reservoirColors);
});

it.each(["river", "lake"] as const)(
  "fits both sides of a hydro dam into the %s terrain without closing its mouths",
  (terrain) => {
    const ports = [0, 4];
    const open = getTerrainModel(terrain, { ports });
    const dam = hydroTerrain(open, 3);
    expect(hydroTerrain(open, 3)).toBe(dam);
    const upstream = dam.parts.find(
      (part) => part.material === "reservoir-water",
    )!;
    const downstream = dam.parts.find(
      (part) => part.material === "river-water",
    )!;
    expect(
      Array.from(upstream.mesh.positions)
        .filter((_, i) => i % 3 === 0)
        .every((x) => x <= RESERVOIR_DAM_CUT + EPSILON),
    ).toBe(true);
    expect(
      Array.from(downstream.mesh.positions)
        .filter((_, i) => i % 3 === 0)
        .every((x) => x >= RESERVOIR_DAM_CUT - EPSILON),
    ).toBe(true);
    for (const edge of ports) {
      const z = (model: MapModel) =>
        edgeWater(model, edge).map((vertex) => vertex[2]);
      expect(Math.min(...z(dam))).toBeCloseTo(Math.min(...z(open)));
      expect(Math.max(...z(dam))).toBeCloseTo(Math.max(...z(open)));
    }
    for (const part of [upstream, downstream]) {
      const color = part.mesh.colors;
      const hasRiverColor = Array.from(color).some(
        (_, index) =>
          index % 3 === 0 &&
          PALETTE.riverWater.every(
            (value, channel) =>
              Math.abs(value - color[index + channel]) < EPSILON,
          ),
      );
      expect(hasRiverColor).toBe(true);
    }
  },
);

it("replaces the upstream river banks with a wider basin and leaves the tailwater alone", () => {
  const open = getTerrainModel("river", { ports: [1, 4] });
  const dam = hydroTerrain(open, 3);
  const ground = (model: MapModel) =>
    triangles(
      model.parts.find(({ material }) => material === "freshwater-ground")!
        .mesh,
    );
  const basinArea = (model: MapModel) =>
    ground(model)
      .filter((face) =>
        face.every(([x, y]) => x < 0.21 && y < -0.05 && y > -0.09),
      )
      .reduce((area, face) => area + projectedArea(face), 0);

  expect(basinArea(dam) - basinArea(open)).toBeGreaterThan(0.25);

  const downstream = (model: MapModel) =>
    ground(model)
      .flat()
      .filter(([x, y, z]) => x > 0.35 && y === 0 && Math.abs(z) > 0.12);
  expect(downstream(open).length).toBeGreaterThan(0);
  expect(downstream(dam)).toEqual(expect.arrayContaining(downstream(open)));
});

it("floods both banks at full storage and exposes them when the reservoir drains", () => {
  const bearing = 3;
  const river = getTerrainModel("river", { ports: [1, 4] });
  const dam = hydroTerrain(river, bearing);
  const pool = dam.parts.find(
    ({ material }) => material === "reservoir-water",
  )!;
  const ambient = waterLevelOffset(WATERSHED_LEVEL_OFFSETS, 0.5);
  const floodedArea = (fill: number) =>
    triangles(pool.mesh)
      .filter((face) =>
        face.every(([x, , z]) => {
          const lift = reservoirLift(x, z, fill, (bearing * Math.PI) / 6);
          return ambient + (RESERVOIR_FULL_HEIGHT - ambient) * lift > 0;
        }),
      )
      .reduce((area, face) => area + projectedArea(face), 0);

  expect(floodedArea(0)).toBe(0);
  expect(floodedArea(0.6)).toBeLessThan(floodedArea(1));
  expect(floodedArea(1)).toBeGreaterThan(Math.sqrt(3) / 4);
});

it.each([
  [3, "river-water"],
  [-3, "reservoir-water"],
] as const)(
  "preserves neighboring lake color at bearing %i on the %s seam",
  (bearing, material) => {
    const model = getTerrainModel("lake", { adjacentEdges: 1 << 1 });
    const hydro = hydroTerrain(model, bearing);
    const seamColors = (terrain: MapModel) => {
      const points = new Map<string, number[]>();
      for (const { mesh } of terrain.parts.filter(isWater)) {
        for (let i = 0; i < mesh.positions.length; i += 3) {
          if (Math.abs(mesh.positions[i] - 0.5) < EPSILON) {
            const z = mesh.positions[i + 2].toFixed(5);
            points.set(z, Array.from(mesh.colors.slice(i, i + 3)));
          }
        }
      }
      return points;
    };
    const shore = seamColors(model);
    const dam = seamColors({
      ...hydro,
      parts: hydro.parts.filter((part) => part.material === material),
    });
    expect(shore.size).toBeGreaterThan(1);
    for (const [z, color] of shore) expect(dam.get(z)).toEqual(color);
  },
);

it.each(["river", "lake"] as const)(
  "opens precisely the requested %s edges for every bounded port mask",
  (terrain) => {
    for (let mask = 0; mask < 64; mask++) {
      const ports = [0, 1, 2, 3, 4, 5].filter((edge) => mask & (1 << edge));
      const model = getTerrainModel(terrain, { ports });
      const dryLand = triangles(model.parts[0].mesh).filter((face) =>
        face.every(([, y]) => y === 0),
      );
      expect(
        [...dryLand, ...waterTriangles(model)].reduce(
          (area, face) => area + projectedArea(face),
          0,
        ),
      ).toBeCloseTo(Math.sqrt(3) / 2, 6);
      for (let edge = 0; edge < 6; edge++) {
        const section = edgeWater(model, edge);
        expect(section).toHaveLength(mask & (1 << edge) ? 2 : 0);
        const width = section.length
          ? Math.hypot(
              section[0][0] - section[1][0],
              section[0][2] - section[1][2],
            )
          : 0;
        expect(width).toBeCloseTo(mask & (1 << edge) ? 0.29 : 0, 6);
      }
    }
  },
);

function meshEdges(faces: Vec3[][]) {
  const edges = new Map<string, { a: Vec3; b: Vec3; count: number }>();
  for (const face of faces) {
    face.forEach((a, i) => {
      const b = face[(i + 1) % face.length];
      const key = [a.join(","), b.join(",")].sort().join("|");
      const edge = edges.get(key);
      if (edge) edge.count++;
      else edges.set(key, { a, b, count: 1 });
    });
  }
  return edges;
}

it.each([true, false])(
  "joins exposed reservoir banks without low-water cracks (open outlet %s)",
  (open) => {
    for (let outlet = 0; outlet < 6; outlet++) {
      const mask = (open ? 1 << outlet : 0) | (1 << ((outlet + 1) % 6));
      const { ground } = damChannel(PALETTE.riverShelf, mask, 0, outlet, true);
      const edges = meshEdges(triangles(ground));
      // Every sloping edge inside the pool must have a face on both sides.
      const exposed = [...edges.values()].filter(
        ({ a, b, count }) =>
          count === 1 &&
          a[1] !== b[1] &&
          Math.min(a[1], b[1]) < 0 &&
          [a, b].every(([x, , z]) => Math.hypot(x, z) < 0.49),
      );
      expect(exposed).toEqual([]);
    }
  },
);

it.each([
  { ports: [1, 2], shape: "tight bend" },
  { ports: [1, 3], shape: "wide bend" },
  { ports: [0, 2, 4], shape: "junction" },
])("keeps the interior banks smooth at a $shape", ({ ports }) => {
  const faces = waterTriangles(getTerrainModel("river", { ports }));
  const edges = meshEdges(faces);
  const banks = new Map<string, { point: Vec3; neighbors: Vec3[] }>();
  for (const { a, b, count } of edges.values()) {
    if (count !== 1) continue;
    for (const [point, neighbor] of [
      [a, b],
      [b, a],
    ]) {
      const [x, , z] = point;
      // Port lips are joined to their neighbors and are not interior bank points.
      if (
        Math.abs(x) >= 0.5 - EPSILON ||
        Math.abs(z) + Math.abs(x) / Math.sqrt(3) >= GROUND_RADIUS - EPSILON
      )
        continue;
      const key = point.join(",");
      const bank = banks.get(key) ?? { point, neighbors: [] };
      bank.neighbors.push(neighbor);
      banks.set(key, bank);
    }
  }
  expect(banks.size).toBeGreaterThan(0);
  for (const {
    point: [x, , z],
    neighbors,
  } of banks.values()) {
    expect(neighbors).toHaveLength(2);
    const [[ax, , az], [bx, , bz]] = neighbors;
    const cosine =
      ((x - ax) * (bx - x) + (z - az) * (bz - z)) /
      (Math.hypot(x - ax, z - az) * Math.hypot(bx - x, bz - z));
    expect(cosine).toBeGreaterThan(Math.SQRT1_2);
  }
});

it.each(["river", "lake"] as const)(
  "joins a river to a %s at identical world-space water cross-sections",
  (terrain) => {
    for (const [edge, [q, r]] of HEX_NEIGHBORS.entries()) {
      const a = { id: "a", q: 0, r: 0, terrain: "river" };
      const b = { id: "b", q, r, terrain };
      const terrainAt = new Map([
        ["0,0", a.terrain],
        [`${q},${r}`, b.terrain],
      ]);
      const offset = tilePosition3D(b);
      const first = edgeWater(
        getTerrainModel("river", { ports: waterPorts(a, terrainAt) }),
        edge,
      );
      const second = edgeWater(
        getTerrainModel(terrain, { ports: waterPorts(b, terrainAt) }),
        (edge + 3) % 6,
      );
      const rounded = (points: Vec3[], translation: Vec3) =>
        points
          .map((p) =>
            p.map((v, i) => Number((v + translation[i]).toFixed(6))).join(","),
          )
          .sort();
      expect(rounded(first, [0, 0, 0])).toEqual(rounded(second, offset));
    }
  },
);

it("gives neighboring lake tiles a shared basin and retains the narrower river mouth", () => {
  const west = getTerrainModel("lake", {
    adjacentEdges: 1 << 1,
    ports: [4],
    variant: 1,
  });
  const east = getTerrainModel("lake", { adjacentEdges: 1 << 4, variant: 2 });
  const westShore = edgeWater(west, 1)
    .map(([, y, z]) => [y, z])
    .sort((a, b) => a[1] - b[1]);
  const eastShore = edgeWater(east, 4)
    .map(([, y, z]) => [y, z])
    .sort((a, b) => a[1] - b[1]);
  expect(westShore).toEqual(eastShore);
  expect(Math.abs(westShore[0][1] - westShore.at(-1)![1])).toBeGreaterThan(
    GROUND_RADIUS * 0.8,
  );
  const [[, , a], [, , b]] = edgeWater(west, 4);
  expect(Math.abs(a - b)).toBeCloseTo(0.29, 6);
});

it("fills a shared corner where three lake tiles meet and keeps shoreline elsewhere", () => {
  const key = ({ q, r }: { q: number; r: number }) => `${q},${r}`;
  for (const [edge, [q, r]] of HEX_NEIGHBORS.entries()) {
    const next = (edge + 1) % HEX_NEIGHBORS.length;
    const [thirdQ, thirdR] = HEX_NEIGHBORS[next];
    const center = { q: 0, r: 0 };
    const neighbor = { q, r };
    const lake = new Set([center, neighbor, { q: thirdQ, r: thirdR }].map(key));
    const modelAt = (cell: typeof center) =>
      getTerrainModel("lake", {
        adjacentEdges: HEX_NEIGHBORS.reduce(
          (mask, [dq, dr], side) =>
            lake.has(key({ q: cell.q + dq, r: cell.r + dr }))
              ? mask | (1 << side)
              : mask,
          0,
        ),
      });
    const across = (edge + 3) % HEX_NEIGHBORS.length;
    const offset = tilePosition3D(neighbor);
    const worldPoints = (points: Vec3[], origin: Vec3) =>
      points
        .map((point) =>
          point
            .map((value, axis) => Math.round((value + origin[axis]) * 1e6))
            .join(","),
        )
        .sort();
    const shore = edgeWater(modelAt(center), edge);
    const positions = worldPoints(shore, [0, 0, 0]);
    expect(positions).toEqual(
      worldPoints(edgeWater(modelAt(neighbor), across), offset),
    );
    expect(positions).toContain(worldPoints([CORNERS[next]], [0, 0, 0])[0]);
    expect(positions).not.toContain(worldPoints([CORNERS[edge]], [0, 0, 0])[0]);
  }
  const interior = getTerrainModel("lake", { adjacentEdges: 63 });
  const openWater = waterTriangles(interior);
  expect(
    Math.max(...interior.parts[0].mesh.positions.filter((_, i) => i % 3 === 1)),
  ).toBeLessThan(WATERSHED_LEVEL_OFFSETS[0]);
  expect(
    openWater.reduce((sum, triangle) => sum + projectedArea(triangle), 0),
  ).toBeCloseTo(Math.sqrt(3) / 2, 6);
});

const waterEdge = ({ positions, colors }: MapMesh, x: number) => {
  const samples = new Map<number, number[]>();
  for (let i = 0; i < positions.length; i += 3) {
    if (Math.abs(positions[i] - x) < EPSILON)
      samples.set(positions[i + 2], Array.from(colors.slice(i, i + 3)));
  }
  return [...samples.entries()].sort(([a], [b]) => a - b);
};

it.each(["wide lake", "narrow river"])(
  "matches the dam inlet to the neighboring %s at mid-channel",
  (kind) => {
    const wide = kind === "wide lake";
    const { pool } = damChannel(
      PALETTE.riverShelf,
      (1 << 1) | (1 << 4),
      wide ? 1 << 4 : 0,
      1,
      true,
    );
    const neighbor = getTerrainModel(
      "lake",
      wide ? { adjacentEdges: 1 << 1 } : { ports: [1] },
    );
    const midpoint = (mesh: MapMesh, x: number) => {
      const samples = waterEdge(mesh, x);
      const [a, left] = samples.filter(([z]) => z <= 0).at(-1)!;
      const [b, right] = samples.find(([z]) => z >= 0)!;
      return a === b
        ? left
        : left.map(
            (channel, i) => channel + (right[i] - channel) * (-a / (b - a)),
          );
    };
    const expected = midpoint(neighbor.parts.find(isWater)!.mesh, 0.5);
    const river = new Float32Array(PALETTE.riverWater);
    expect(expected.every((value, i) => value === river[i])).toBe(!wide);
    expect(midpoint(pool, -0.5)).toEqual(expected);
  },
);

it("continues the lake shallows and their colors through a shared boundary", () => {
  const west = getTerrainModel("lake", { adjacentEdges: 1 << 1, variant: 1 });
  const east = getTerrainModel("lake", { adjacentEdges: 1 << 4, variant: 2 });
  const shore = waterEdge(west.parts.find(isWater)!.mesh, 0.5);
  expect(shore).toEqual(waterEdge(east.parts.find(isWater)!.mesh, -0.5));
  expect(shore.length).toBeGreaterThan(2);
  const shoreAndOffshore = shore.slice(0, 2).map(([, color]) => color);
  expect(shoreAndOffshore[0]).not.toEqual(shoreAndOffshore[1]);
});

it("rounds connected lake banks without gaps or overlapping the surrounding dry ground", () => {
  for (const adjacentEdges of [1, 3, 10, 15, 31, 63]) {
    for (let variant = 0; variant < 4; variant++) {
      const model = getTerrainModel("lake", { adjacentEdges, variant });
      const dryLand = triangles(model.parts[0].mesh).filter((face) =>
        face.every(([, y]) => y === 0),
      );
      const water = waterTriangles(model);
      expect(
        [...dryLand, ...water].reduce(
          (area, face) => area + projectedArea(face),
          0,
        ),
      ).toBeCloseTo(Math.sqrt(3) / 2, 6);
      // A single lake join leaves one curved bank circling the rest of the tile.
      if (adjacentEdges !== 1) continue;
      const lakeVertices = new Set(
        water.flat().map((point) => point.join(",")),
      );
      const bankVertices = new Set(
        dryLand
          .flat()
          .filter((p) => lakeVertices.has(p.join(",")))
          .map((p) => p.join(",")),
      );
      expect(bankVertices.size).toBeGreaterThan(20);
    }
  }
});

it("gives isolated lakes distinct shore shapes for each art variant", () => {
  const shapes = [0, 1, 2, 3].map((variant) =>
    waterTriangles(getTerrainModel("lake", { variant })),
  );
  expect(new Set(shapes.map((shape) => JSON.stringify(shape))).size).toBe(4);
});

it.each([0, 1])(
  "joins headwater feeders one at a time for variant %i",
  (variant) => {
    const model = getTerrainModel("river", { ports: [1], variant });
    const water = waterTriangles(model);
    const sections = [-0.21, 0.025, 0.34].map((distance) => {
      const spans = water.flatMap((face) => {
        const banks = face.flatMap(([x, , z], index) => {
          const [nextX, , nextZ] = face[(index + 1) % face.length];
          const before = x < distance;
          const nextBefore = nextX < distance;
          return before === nextBefore
            ? []
            : [z + ((distance - x) / (nextX - x)) * (nextZ - z)];
        });
        return banks.length ? [[Math.min(...banks), Math.max(...banks)]] : [];
      });
      spans.sort(([a], [b]) => a - b);
      let bank = -Infinity;
      let channels = 0;
      for (const [left, right] of spans) {
        if (left > bank + EPSILON) channels++;
        bank = Math.max(bank, right);
      }
      return channels;
    });
    expect(sections).toEqual([3, 2, 1]);
    expect(edgeWater(model, 1)).toHaveLength(2);
  },
);

it("keeps a river crossing open even at the lowest water level", () => {
  const [lowWater] = WATERSHED_LEVEL_OFFSETS;
  for (const ports of [[1, 4], [1, 2], [1]]) {
    const model = getTerrainModel("river", { ports });
    const sharedFace = triangles(model.parts[0].mesh).filter((face) =>
      face.every(([x]) => Math.abs(x - 0.5) < EPSILON),
    );
    // Cut the exposed tile wall at the lowest water level so a tall triangle
    // across a port cannot pass merely because its vertices sit on the banks.
    const wallsAcrossChannel = sharedFace.filter((face) => {
      const crossings = face.flatMap(([, y, z], i) => {
        const [, nextY, nextZ] = face[(i + 1) % face.length];
        const belowWater = y < lowWater;
        const nextBelowWater = nextY < lowWater;
        if (belowWater === nextBelowWater) return [];
        return [z + ((lowWater - y) / (nextY - y)) * (nextZ - z)];
      });
      return Math.min(...crossings) <= 0 && Math.max(...crossings) >= 0;
    });
    expect(wallsAcrossChannel).toEqual([]);
  }
});

it("varies the in-tile channel while preserving the exact edge profiles", () => {
  const reference = getTerrainModel("river", { ports: [1, 4] });
  const beds = new Set<string>();
  for (let variant = 0; variant < 4; variant++) {
    const model = getTerrainModel("river", { ports: [1, 4], variant });
    beds.add(JSON.stringify(waterTriangles(model)));
    for (const edge of [1, 4])
      expect(edgeWater(model, edge)).toEqual(edgeWater(reference, edge));
  }
  expect(beds.size).toBe(4);
});

it("canonicalizes repeated options into a bounded cache without leaking tile variants", () => {
  expect(getTerrainModel("forest", { footprint: 0.1 })).toBe(
    getTerrainModel("forest", { footprint: 0.55 }),
  );
  expect(getTerrainModel("forest", { footprint: 0.56 })).toBe(
    getTerrainModel("forest", { footprint: 0.65 }),
  );
  expect(getTerrainModel("forest", { footprint: 0.651 })).toBe(
    getTerrainModel("forest", { footprint: 0.8 }),
  );
  expect(getTerrainModel("forest", { footprint: 0.801 })).toBe(
    getTerrainModel("forest", { footprint: 100 }),
  );
  expect(getTerrainModel("river")).toBe(
    getTerrainModel("river", { ports: [3, 0, 3, -1, 6, 0.5, NaN] }),
  );
  expect(getTerrainModel("lake", { ports: [1, 1, -1] })).toBe(
    getTerrainModel("lake", { ports: [1] }),
  );
  const models = new Set<MapModel>();
  for (const terrain of TERRAINS)
    for (const footprint of [0, 0.24, 0.6, 0.7, 0.9])
      for (let mask = 0; mask < 64; mask++) {
        const ports = [0, 1, 2, 3, 4, 5].filter((edge) => mask & (1 << edge));
        models.add(getTerrainModel(terrain, { footprint, ports }));
      }
  // City ground adds one cached mesh. Site clearance belongs to the separate buildings.
  expect(models.size).toBe(536);
  expect(
    getTerrainModel("mountain", { adjacentEdges: 65, footprint: 0.27 }),
  ).toBe(getTerrainModel("mountain", { adjacentEdges: 1, footprint: 0.67 }));
  const continuousVariants = new Set<MapModel>();
  for (let i = 0; i <= 1000; i++)
    continuousVariants.add(
      getTerrainModel("forest", { footprint: i / 1000, ports: [i] }),
    );
  expect(continuousVariants.size).toBe(5);
});

it.each(["city", "ocean", "plains"] as const)(
  "interpolates %s fog from its own center to each shared edge",
  (terrain) => {
    const faces = getTerrainModel(terrain)
      .parts.flatMap((part) => triangles(part.mesh))
      .filter((face) => face.every(([, y]) => y === 0));
    for (const [i, corner] of CORNERS.entries()) {
      const edge = [corner, CORNERS[(i + 1) % 6]];
      const face = faces.find((points) =>
        edge.every(([x, , z]) =>
          points.some((p) => Math.hypot(p[0] - x, p[2] - z) < EPSILON),
        ),
      );
      expect(face).toContainEqual([0, 0, 0]);
    }
  },
);

it("draws a small, continuous Jukskei at Lone Hill in Load Shedding", () => {
  const views = regionalMapViews(createGame({ scenarioId: 113, seed: 931 }));
  const builder = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  });
  const tiles = views.map(({ tile }) => tile);
  const scene = builder.build(views, tiles, [], 0, "load-shedding");
  for (const [r, edge] of [
    [-2, 5],
    [-3, 2],
  ]) {
    const tile = tiles.find((t) => t.q === 1 && t.r === r)!;
    expect(tile.terrain).toBe("river");
    const model = scene.find((i) => i.id === "terrain:" + tile.id)!.model;
    const points = edgeWater(model, edge);
    expect(points).toHaveLength(2);
    const [a, b] = points;
    const width = Math.hypot(a[0] - b[0], a[2] - b[2]);
    expect(width).toBeGreaterThan(0.04);
    expect(width).toBeLessThan(0.09);
    expect(
      waterTriangles(model).reduce(
        (area, face) => area + projectedArea(face),
        0,
      ),
    ).toBeLessThan(0.14);
  }
});

it.each([1, 2])(
  "keeps class %i horizontal streams visible above the near bank at low water",
  (size) => {
    const widths = size << 2;
    const straight = getTerrainModel("river", {
      ports: [1, 4],
      riverWidths: widths | (size << 8),
    });
    const [far, near] = edgeWater(straight, 1).sort((a, b) => a[2] - b[2]);
    const span = (near[2] - far[2]) * CAMERA_SIN;
    const [low] = WATERSHED_LEVEL_OFFSETS;
    // The camera sees the far waterline behind the near rim at ground level.
    const exposed = span + (low + far[1]) * CAMERA_COS;
    expect(exposed).toBeGreaterThan(span * 0.45);
    expect(low + far[1]).toBeLessThan(WATERSHED_LEVEL_OFFSETS[1]);

    const cases: TerrainModelOptions[] = [
      { ports: [1], riverCourse: "source" },
      { ports: [1, 2], riverCourse: [1] },
      { ports: [1, 3] },
      { ports: [1, 4] },
      { ports: [1, 2, 4] },
      { ports: [1, 2, 4, 5], riverCourse: [1, 4] },
    ];
    for (const { ports = [], riverCourse } of cases) {
      const options = { ports, riverCourse, riverWidths: widths };
      const model = getTerrainModel("river", options);
      const banks = {
        waterMask: ports.reduce((m, p) => m | (1 << p), 0),
        lakeEdges: 0,
        widths,
      };
      for (const tile of [
        model,
        getTerrainModel("river", { ...options, impounded: true }),
        hydroTerrain(model, 3, false, banks),
        hydroTerrain(model, -3, false, banks),
        hydroTerrain(model, 3, true, banks),
        hydroTerrain(model, -3, true, banks),
      ]) {
        for (const port of ports) {
          const rim = edgeWater(tile, port);
          expect(rim.length).toBeGreaterThanOrEqual(2);
          for (const [, rise] of rim)
            expect(rise).toBeCloseTo(port === 1 ? far[1] : 0, 6);
        }
      }
    }
  },
);

it.each([0, 1])(
  "rounds off a short regional reach without the long pointed spur (variant %i)",
  (variant) => {
    const model = getTerrainModel("river", {
      ports: [1],
      riverCourse: "source",
      variant,
    });
    const water = waterTriangles(model);
    const vertices = water.flat();
    const widthAt = (distance: number) => {
      const z = vertices.filter(([x]) => x === distance).map((p) => p[2]);
      return Math.max(...z) - Math.min(...z);
    };
    const mouth = widthAt(0.5);
    expect(mouth).toBeCloseTo(0.29);
    expect(widthAt(0)).toBeGreaterThan(0.6 * mouth);
    expect(Math.min(...vertices.map(([x]) => x))).toBeGreaterThan(-0.1);
    const dry = triangles(model.parts[0].mesh).filter((face) =>
      face.every((p) => p[1] === 0),
    );
    expect(
      [...dry, ...water].reduce((n, face) => n + projectedArea(face), 0),
    ).toBeCloseTo(Math.sqrt(3) / 2, 6);
  },
);

it("matches a thin tributary at bends, junctions and dams without shrinking the main channel", () => {
  for (let edge = 0; edge < 6; edge++) {
    const widths = 1 << (edge * 2);
    const opposite = (edge + 3) % 6;
    for (const ports of [
      [edge],
      [edge, opposite],
      [edge, (edge + 1) % 6],
      [edge, opposite, (edge + 1) % 6],
    ]) {
      const ground = getTerrainModel("river", { ports, riverWidths: widths });
      const mask = ports.reduce((mask, p) => mask | (1 << p), 0);
      const dam = hydroTerrain(ground, 5 - 2 * edge, false, {
        waterMask: mask,
        lakeEdges: 0,
        widths,
      });
      for (const model of [ground, dam]) {
        for (const port of ports) {
          const points = edgeWater(model, port);
          const span = Math.max(
            ...points.flatMap((a) =>
              points.map((b) => Math.hypot(a[0] - b[0], a[2] - b[2])),
            ),
          );
          expect(span).toBeCloseTo(port === edge ? 0.07 : 0.29, 5);
        }
      }
    }
  }
});

it("keeps both passes of a winding river separate, with full coverage of the dry banks", () => {
  for (let edge = 0; edge < 6; edge++) {
    for (const delta of [2, 3]) {
      const bends = [edge, (edge + delta) % 6];
      const ports = bends.flatMap((e) => [e, (e + 1) % 6]);
      const model = getTerrainModel("river", {
        ports,
        riverCourse: bends,
        riverWidths: 1 << (2 * edge),
      });
      const water = waterTriangles(model);
      const dry = triangles(model.parts[0].mesh).filter((face) =>
        face.every((p) => p[1] === 0),
      );
      expect(
        [...dry, ...water].reduce((n, face) => n + projectedArea(face), 0),
      ).toBeCloseTo(Math.sqrt(3) / 2, 6);
      // Flood from one mouth through shared mesh vertices.
      const connected = new Set(edgeWater(model, edge).map((p) => p.join(",")));
      let size;
      do {
        size = connected.size;
        for (const face of water)
          if (face.some((p) => connected.has(p.join(","))))
            for (const p of face) connected.add(p.join(","));
      } while (size !== connected.size);
      for (const [i, port] of ports.entries()) {
        const points = edgeWater(model, port);
        expect(points).toHaveLength(2);
        expect(points.every((p) => connected.has(p.join(",")))).toBe(i < 2);
        const [a, b] = points;
        expect(Math.hypot(a[0] - b[0], a[2] - b[2])).toBeCloseTo(
          port === edge ? 0.07 : 0.29,
          5,
        );
      }
    }
  }
});

it.each([1, 2, 3])(
  "rounds the outside bank of Ahmedabad's three-way bend at class %i",
  (size) => {
    const ports = [3, 4, 5];
    const model = getTerrainModel("river", {
      ports,
      riverWidths: ports.reduce((w, e) => w | (size << (2 * e)), 0),
    });
    // Three consecutive west-facing openings leave one continuous eastern
    // bank. Its apex should turn gradually, not jut out in a single spike.
    const water = waterTriangles(model);
    const rim = [
      ...new Map(water.flat().map((p) => [p.join(","), p])).values(),
    ].sort((a, b) => b[0] - a[0]);
    const [tip, a, b] = rim;
    const slope = (p: Vec3) => (tip[0] - p[0]) / (tip[2] - p[2]);
    expect((tip[2] - a[2]) * (tip[2] - b[2])).toBeLessThan(0);
    expect(Math.abs(Math.atan(slope(a)) - Math.atan(slope(b)))).toBeLessThan(
      Math.PI / 6,
    );
    for (const e of ports) expect(edgeWater(model, e)).toHaveLength(2);
  },
);

it("covers all the ground behind a shallow river return", () => {
  for (let e = 0; e < 6; e++) {
    const model = getTerrainModel("river", {
      ports: [e],
      riverCourse: "return",
      riverWidths: 1 << (2 * e),
    });
    const dry = triangles(model.parts[0].mesh).filter((face) =>
      face.every((p) => p[1] === 0),
    );
    expect(
      [...dry, ...waterTriangles(model)].reduce(
        (total, face) => total + projectedArea(face),
        0,
      ),
    ).toBeCloseTo(Math.sqrt(3) / 2, 6);
  }
});
