import {
  DAM_WATER_CUT,
  RESERVOIR_FULL_HEIGHT,
  WATERSHED_BANK_DEPTH,
} from "./WaterSurface";
import { seamedRoof } from "./HighQualityStructureDetails";
import { MeshBuilder } from "./MeshBuilder";
import { PALETTE } from "./Palette";
import { STRUCTURE_FINISH } from "./StructureFinishes";
import { getStructureModel } from "./StructureModels";
import { surfaceHeight } from "./SurfaceHeight";
import { getTerrainModel } from "./TerrainModels";
import type {
  FacilityConstructionStage,
  FacilitySize,
  MapMesh,
  ModelPart,
  RGB,
  StructureKind,
  Vec3,
} from "./Types";

// The union owns the inventory: adding a kind requires giving it these contracts.
const sharedFinishedArt = {
  "gas-combined-cycle": "gas",
  "enhanced-geothermal": "geothermal",
} as const;
const inventory: Record<
  Exclude<StructureKind, keyof typeof sharedFinishedArt>,
  true
> = {
  "city-small": true,
  "city-medium": true,
  "city-large": true,
  tower: true,
  solar: true,
  "solar-hail-damaged": true,
  wind: true,
  "offshore-wind": true,
  "airborne-wind": true,
  gas: true,
  "gas-steam": true,
  oil: true,
  coal: true,
  biomass: true,
  nuclear: true,
  hydro: true,
  geothermal: true,
  battery: true,
  "iron-air": true,
  "pumped-hydro": true,
};
const kinds = Object.keys(inventory) as StructureKind[];
const facilityKinds = kinds.filter(
  (kind) => kind !== "tower" && !kind.startsWith("city-"),
);
const variants: { kind: StructureKind; size: FacilitySize }[] = kinds.map(
  (kind) => ({ kind, size: "medium" }),
);
for (const kind of facilityKinds)
  variants.push({ kind, size: "small" }, { kind, size: "large" });

const constructionKinds: StructureKind[] = [
  ...facilityKinds,
  "gas-combined-cycle",
  "enhanced-geothermal",
];
const constructionVariants = constructionKinds.flatMap((kind) =>
  (["small", "medium", "large"] as const).map((size) => ({ kind, size })),
);

it.each(constructionVariants)(
  "$kind ($size) has four distinct inert construction models",
  ({ kind, size }) => {
    const finished = getStructureModel(kind, [], size);
    const sequence = ([0, 1, 2, 3] as const).map((stage) => {
      const model = getStructureModel(kind, [], size, stage);
      expect(getStructureModel(kind, [], size, stage)).toBe(model);
      expect(model.parts.length).toBeGreaterThan(0);
      const world = model.parts.flatMap((part) => {
        expect(part.motion).toBeUndefined();
        expect(part.mesh.positions.length).toBeGreaterThan(0);
        return vertices(part.mesh).map((point) => posed(part, point, 0));
      });
      expect(world.every((point) => point.every(Number.isFinite))).toBe(true);
      expect(world.length / 3).toBeLessThan(1500);
      expect(model.footprint).toBeLessThan(1);
      expect(model.terminals).toEqual(stage === 3 ? finished.terminals : []);
      for (const [x, y, z] of model.terminals)
        expect(
          world.some(
            ([px, py, pz]) => Math.hypot(x - px, y - py, z - pz) < 0.000001,
          ),
        ).toBe(true);
      return model;
    });
    const geometry = [...sequence, finished].map(({ parts }) =>
      parts.flatMap(({ mesh }) => Array.from(mesh.positions)),
    );
    for (let index = 0; index < geometry.length; index++)
      for (const previous of geometry.slice(0, index))
        expect(
          previous.length !== geometry[index].length ||
            previous.some(
              (value, coordinate) => value !== geometry[index][coordinate],
            ),
        ).toBe(true);
  },
);

it.each(Object.entries(sharedFinishedArt))(
  "%s shares the commissioned artwork of %s but has its own build sequence",
  (kind, completed) => {
    for (const size of ["small", "medium", "large"] as const) {
      expect(getStructureModel(kind as StructureKind, [], size)).toBe(
        getStructureModel(completed, [], size),
      );
      const siteWork = (variant: StructureKind) =>
        getStructureModel(variant, [], size, 0).parts[0].mesh.positions;
      expect(siteWork(kind as StructureKind)).not.toEqual(siteWork(completed));
    }
  },
);

it.each(["city-small", "city-medium", "city-large"] as const)(
  "%s grows distinct solid buildings within the tile and retains its wire terminals",
  (kind) => {
    const opening = getStructureModel(kind);
    const sectors = ["Residential", "Commercial", "Industrial"] as const;
    const singleSector = sectors.map((sector) =>
      getStructureModel(kind, [sector]),
    );
    const grown = getStructureModel(kind, sectors);

    for (const model of [...singleSector, grown]) {
      expect(model.parts[0].mesh.positions.length).toBeGreaterThan(
        opening.parts[0].mesh.positions.length,
      );
      expect(model.parts[0].mesh.positions.length / 9).toBeLessThan(1500);
      expect(model.terminals).toEqual(opening.terminals);
      expect(model.footprint).toBeLessThan(1);
    }
    expect(new Set(singleSector.map((variant) => variant.key)).size).toBe(3);
    expect(getStructureModel(kind, [...sectors])).toBe(grown);
  },
);

function vertices(mesh: MapMesh): Vec3[] {
  const result: Vec3[] = [];
  for (let i = 0; i < mesh.positions.length; i += 3)
    result.push([
      mesh.positions[i],
      mesh.positions[i + 1],
      mesh.positions[i + 2],
    ]);
  return result;
}

function coloredVertices(mesh: MapMesh, color: RGB, normalY?: number): Vec3[] {
  return vertices(mesh).filter(
    (_point, i) =>
      (normalY === undefined || mesh.normals[i * 3 + 1] === normalY) &&
      color.every(
        (component, axis) =>
          Math.abs(component - mesh.colors[i * 3 + axis]) < 0.000001,
      ),
  );
}

// Cast a vertical ray through the rendered triangle mesh at one piece of equipment.
function verticalSurfaces(mesh: MapMesh, x: number, z: number) {
  const points = vertices(mesh);
  const surfaces: { y: number; normalY: number }[] = [];
  for (let i = 0; i < points.length; i += 3) {
    const [[ax, ay, az], [bx, by, bz], [cx, cy, cz]] = points.slice(i, i + 3);
    const normalY = mesh.normals[i * 3 + 1];
    if (Math.abs(normalY) < 0.000001) continue;
    const area = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    const u = ((x - ax) * (cz - az) - (z - az) * (cx - ax)) / area;
    const v = ((bx - ax) * (z - az) - (bz - az) * (x - ax)) / area;
    if (u < -0.000001 || v < -0.000001 || u + v > 1.000001) continue;
    surfaces.push({ y: ay + u * (by - ay) + v * (cy - ay), normalY });
  }
  return surfaces;
}

function upperSurfaceNormals(mesh: MapMesh, color: RGB): number[] {
  return vertices(mesh).flatMap((_point, i) =>
    color.every((c, axis) => Math.abs(c - mesh.colors[i * 3 + axis]) < 0.000001)
      ? [mesh.normals[i * 3 + 1]]
      : [],
  );
}

/** Intersect the actual triangles, so a uniformly extruded plate cannot pass as a loft. */
function bladeSection(mesh: MapMesh, height: number) {
  const points = vertices(mesh),
    edges: Vec3[][] = [];
  for (let i = 0; i < points.length; i += 3) {
    const triangle = points.slice(i, i + 3),
      intersections: Vec3[] = [];
    for (let j = 0; j < 3; j++) {
      const a = triangle[j],
        b = triangle[(j + 1) % 3],
        aBelow = a[1] < height,
        bBelow = b[1] < height;
      if (aBelow === bBelow) continue;
      const t = (height - a[1]) / (b[1] - a[1]);
      intersections.push([
        a[0] + (b[0] - a[0]) * t,
        height,
        a[2] + (b[2] - a[2]) * t,
      ]);
    }
    if (intersections.length === 2) edges.push(intersections);
  }
  const section = edges.flat(),
    minX = Math.min(...section.map((p) => p[0])),
    maxX = Math.max(...section.map((p) => p[0]));
  return {
    chord: maxX - minX,
    centerX: (minX + maxX) / 2,
    depth:
      Math.max(...section.map((p) => p[2])) -
      Math.min(...section.map((p) => p[2])),
    thicknessAt(fraction: number) {
      const x = minX + (maxX - minX) * fraction,
        z = edges.flatMap(([a, b]) => {
          const aBefore = a[0] < x,
            bBefore = b[0] < x;
          if (aBefore === bBefore) return [];
          return [a[2] + ((b[2] - a[2]) * (x - a[0])) / (b[0] - a[0])];
        });
      return Math.max(...z) - Math.min(...z);
    },
  };
}

/** Contract poses sampled independently of factory metadata, including end-of-steam-cycle. */
function posed(part: ModelPart, point: Vec3, cycle: number): Vec3 {
  let [x, y, z] = point;
  const phase = (cycle + (part.phaseOffset ?? 0)) * Math.PI * 2;
  const angle =
    part.motion === "rotor"
      ? -phase
      : part.motion === "sway"
        ? Math.sin(phase) * 0.045
        : 0;
  const rotatedX = x * Math.cos(angle) - y * Math.sin(angle);
  y = x * Math.sin(angle) + y * Math.cos(angle);
  x = rotatedX;
  if (part.motion === "steam") {
    const age = (cycle + (part.phaseOffset ?? 0)) % 1;
    const scale = 0.65 + age * 0.65;
    x *= scale;
    y = y * scale + age * 0.28;
    z *= scale;
  }
  if (part.motion === "flow") {
    const [dx, dy, dz] = part.flowAmplitude ?? [0, 0.018, 0];
    const wave = Math.sin(phase);
    x += dx * wave;
    y += dy * wave;
    z += dz * wave;
  }
  const offset = part.position ?? [0, 0, 0];
  return [x + offset[0], y + offset[1], z + offset[2]];
}

describe.each(variants)("$kind $size model", ({ kind, size }) => {
  it("caches solid finite geometry with a bounded map-scale triangle count", () => {
    const model = getStructureModel(kind, [], size);
    expect(getStructureModel(kind, [], size)).toBe(model);
    expect(model.key).toBe(
      size === "medium" ? `structure:${kind}` : `structure:${kind}:${size}`,
    );
    expect(model.parts[0].motion).toBeUndefined();
    expect(model.parts[0].castsShadow).toBe(true);
    let triangles = 0;
    for (const { mesh } of model.parts) {
      expect(mesh.positions.length).toBeGreaterThan(0);
      expect(mesh.positions.length % 9).toBe(0);
      expect(mesh.normals).toHaveLength(mesh.positions.length);
      expect(mesh.colors).toHaveLength(mesh.positions.length);
      expect(
        [...mesh.positions, ...mesh.normals, ...mesh.colors].every(
          Number.isFinite,
        ),
      ).toBe(true);
      let worstNormalError = 0;
      for (let i = 0; i < mesh.normals.length; i += 3)
        worstNormalError = Math.max(
          worstNormalError,
          Math.abs(
            Math.hypot(
              mesh.normals[i],
              mesh.normals[i + 1],
              mesh.normals[i + 2],
            ) - 1,
          ),
        );
      expect(worstNormalError).toBeLessThan(0.000001);
      triangles += mesh.positions.length / 9;
    }
    expect(triangles).toBeLessThan(1500);
    const ground = vertices(model.parts[0].mesh);
    const foundation = Math.min(...ground.map((v) => v[1]));
    const lowestFooting =
      kind === "hydro" ? WATERSHED_BANK_DEPTH - 0.001 : -0.001;
    expect(foundation).toBeGreaterThanOrEqual(lowestFooting);
    expect(
      Math.max(...ground.map((v) => v[2])) -
        Math.min(...ground.map((v) => v[2])),
    ).toBeGreaterThan(0.035);
  });

  it("encloses the XZ diameter and the full animated height", () => {
    const model = getStructureModel(kind, [], size);
    let diameter = 0,
      height = 0;
    for (const part of model.parts)
      for (const point of vertices(part.mesh))
        for (const cycle of [
          0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 0.99999,
        ]) {
          const [x, y, z] = posed(part, point, cycle);
          diameter = Math.max(diameter, Math.hypot(x, z) * 2);
          height = Math.max(height, y);
        }
    expect(model.footprint).toBeGreaterThanOrEqual(diameter);
    expect(model.height).toBeGreaterThanOrEqual(height);
    // Hydro uses the lake behind the wall and the powerhouse on the near bank.
    // Radius 0.5 still sits inside the hex (ground radius about 0.58).
    expect(model.footprint).toBeLessThan(kind === "hydro" ? 1 : 0.95);
    expect(model.height).toBeLessThan(1.1);
  });

  it("connects conductors to drawn stationary terminal caps", () => {
    const model = getStructureModel(kind, [], size);
    const body = vertices(model.parts[0].mesh);
    const tower = kind === "tower";
    const offshore = kind === "offshore-wind";
    const [minHeight, maxHeight] = tower
      ? [0.1, Infinity]
      : offshore
        ? [0.04, 0.25]
        : [0, 0.12];
    expect(model.terminals).toHaveLength(tower ? 2 : 4);
    for (const terminal of model.terminals) {
      expect(terminal[1]).toBeGreaterThan(minHeight);
      expect(terminal[1]).toBeLessThanOrEqual(maxHeight);
      const closest = Math.min(
        ...body.map((point) =>
          Math.hypot(
            point[0] - terminal[0],
            point[1] - terminal[1],
            point[2] - terminal[2],
          ),
        ),
      );
      expect(closest).toBeLessThan(0.000001);
    }
    expect(model.terminals[0][0]).toBeLessThan(model.terminals[1][0]);
  });
});

it.each(facilityKinds)(
  "builds distinct grounded geometry for every %s tier",
  (kind) => {
    const geometry = (["small", "medium", "large"] as const).map((size) =>
      getStructureModel(kind, [], size).parts[0].mesh.positions.join(","),
    );
    expect(new Set(geometry).size).toBe(3);
  },
);

it("keeps the empty-land tower small and quiet", () => {
  const model = getStructureModel("tower");
  expect(model.footprint).toBeLessThan(0.2);
  expect(model.height).toBeLessThan(0.32);
  expect(coloredVertices(model.parts[0].mesh, PALETTE.ink)).toHaveLength(0);
  expect(coloredVertices(model.parts[0].mesh, PALETTE.mint)).toHaveLength(0);
});

it("grows one mixed city family through denser windows and a taller skyline", () => {
  const cities = (["small", "medium", "large"] as const).map((size) =>
    getStructureModel(`city-${size}`),
  );
  const panes = cities.map((city) => {
    const [body, glazing] = city.parts;
    const { mesh } = body;
    expect(city.parts).toHaveLength(2);
    expect(glazing).toMatchObject({
      material: "city-window",
      castsShadow: false,
    });
    expect(glazing.motion).toBeUndefined();
    expect(coloredVertices(mesh, PALETTE.grass).length).toBeGreaterThan(0);
    expect(coloredVertices(mesh, PALETTE.forestLight).length).toBeGreaterThan(
      0,
    );
    expect(coloredVertices(mesh, PALETTE.timber).length).toBeGreaterThan(0);
    expect(coloredVertices(mesh, PALETTE.smoke)).toHaveLength(0);
    // A paved street and a low green park remain visible in every tier.
    expect(
      coloredVertices(mesh, PALETTE.steelShade).some(
        ([x, y]) => Math.abs(x) > 0.3 && y < 0.05,
      ),
    ).toBe(true);
    expect(
      Math.max(...coloredVertices(mesh, PALETTE.grass).map((v) => v[1])),
    ).toBeLessThan(0.06);
    // Gabled townhouses survive the higher-density tiers rather than becoming factories.
    expect(
      upperSurfaceNormals(mesh, PALETTE.timber).some(
        (normal) => normal > 0.5 && normal < 0.9,
      ),
    ).toBe(true);
    return glazing.mesh.positions.length / 18;
  });
  for (let i = 1; i < cities.length; i++) {
    expect(cities[i].height).toBeGreaterThan(cities[i - 1].height + 0.08);
    expect(panes[i]).toBeGreaterThan(panes[i - 1]);
  }
});

it.each(["small", "large"] as const)(
  "lights the %s city from its lowest panes upward",
  (size) => {
    for (const growth of [
      [],
      ["Residential", "Commercial", "Industrial"],
    ] as const) {
      const city = getStructureModel(`city-${size}`, growth);
      const { positions, colors } = city.parts.find(
        ({ material }) => material === "city-window",
      )!.mesh;
      const panes = [];
      // Each pane is two triangles with three coordinates per vertex.
      for (let i = 0; i < positions.length; i += 18)
        panes.push({ height: positions[i + 1], threshold: colors[i] });
      panes.sort((a, b) => a.threshold - b.threshold);

      for (let i = 1; i < panes.length; i++)
        expect(panes[i].height).toBeGreaterThanOrEqual(panes[i - 1].height);
      expect(panes[0].threshold).toBeGreaterThan(0);
      expect(panes[panes.length - 1].threshold).toBeLessThan(1);
      for (const service of [0.25, 0.5, 0.75]) {
        const lit = panes.filter(
          ({ threshold }) => threshold <= service,
        ).length;
        expect(Math.abs(lit - service * panes.length)).toBeLessThanOrEqual(0.5);
      }
    }
  },
);

it.each(["wind", "offshore-wind"] as const)(
  "gives %s a thick root, broad inner chord and swept, tapered airfoil sections",
  (kind) => {
    const rotor = getStructureModel(kind).parts.find(
        (p) => p.motion === "rotor",
      )!,
      root = bladeSection(rotor.mesh, 0.035),
      inner = bladeSection(rotor.mesh, 0.075),
      middle = bladeSection(rotor.mesh, 0.16),
      outer = bladeSection(rotor.mesh, 0.25);
    expect(root.depth).toBeGreaterThan(outer.depth * 3);
    expect(inner.chord).toBeGreaterThan(root.chord);
    expect(inner.chord).toBeGreaterThan(middle.chord);
    expect(middle.chord).toBeGreaterThan(outer.chord * 2);
    expect(outer.centerX).toBeLessThan(root.centerX - 0.01);
    // The upward blade travels +X: its leading edge is rounded and its -X edge is thin.
    expect(inner.thicknessAt(0.9)).toBeGreaterThan(inner.thicknessAt(0.03) * 2);
    expect(inner.thicknessAt(0.65)).toBeGreaterThan(inner.thicknessAt(0.9));
    expect(inner.thicknessAt(0.99)).toBeLessThan(inner.thicknessAt(0.9) / 2);
    expect(rotor.castsShadow).toBe(true);
  },
);

it.each(["small", "large"] as const)(
  "seats %s offshore feeder posts directly on deck in commissioning and operation",
  (size) => {
    const finished = getStructureModel("offshore-wind", [], size);
    const commissioning = getStructureModel("offshore-wind", [], size, 3);
    expect(commissioning.terminals).toEqual(finished.terminals);
    for (const {
      terminals,
      parts: [{ mesh }],
    } of [commissioning, finished]) {
      expect(terminals).toHaveLength(4);
      expect(terminals.filter(([x]) => x < 0)).toHaveLength(1);
      expect(terminals.filter(([x]) => x > 0)).toHaveLength(1);
      expect(terminals.filter(([, , z]) => z < 0)).toHaveLength(1);
      expect(terminals.filter(([, , z]) => z > 0)).toHaveLength(1);
      const deckY = Math.max(
        ...coloredVertices(mesh, PALETTE.steel, 1).map(([, y]) => y),
      );
      const caps = coloredVertices(mesh, PALETTE.cream, 1);
      for (const [x, y, z] of terminals) {
        expect(
          caps.some(([a, b, c]) => Math.hypot(a - x, b - y, c - z) < 0.000001),
        ).toBe(true);
        const bottom = Math.max(
          ...verticalSurfaces(mesh, x, z)
            .filter(
              (surface) => surface.normalY < -0.99 && surface.y < y - 0.016,
            )
            .map((surface) => surface.y),
        );
        expect(y - bottom).toBeGreaterThan(0.016);
        expect(y - bottom).toBeLessThan(0.06);
        expect(bottom < deckY - 0.000001).toBe(size === "large" && z > 0);
        expect(bottom).toBeLessThanOrEqual(deckY + 0.000001);
        // Sample inboard of the post rim as well as its center.
        for (const [dx, dz] of [
          [0, 0],
          [-0.007, 0],
          [0.007, 0],
          [0, -0.007],
          [0, 0.007],
        ]) {
          expect(
            verticalSurfaces(mesh, x + dx, z + dz).some(
              (surface) =>
                surface.normalY > 0.99 &&
                Math.abs(surface.y - bottom) < 0.000001,
            ),
          ).toBe(true);
        }
      }
    }
  },
);

it.each(["small", "large"] as const)(
  "plants %s onshore feeder feet on terrain throughout handoff",
  (size) => {
    const finished = getStructureModel("wind", [], size);
    const commissioning = getStructureModel("wind", [], size, 3);
    expect(commissioning.terminals).toEqual(finished.terminals);
    for (const {
      terminals,
      parts: [{ mesh }],
    } of [commissioning, finished])
      for (const [x, , z] of terminals)
        expect(
          Math.min(...verticalSurfaces(mesh, x, z).map(({ y }) => y)),
        ).toBeCloseTo(0, 6);
  },
);

it("keeps an off-center ridge turbine vertical and planted through commissioning", () => {
  const terrain = getTerrainModel("mountain", { variant: 1 });
  const finished = getStructureModel("wind", [], "medium", undefined, terrain);
  const commissioning = getStructureModel("wind", [], "medium", 3, terrain);
  const rotor = finished.parts.find((part) => part.motion === "rotor")!;
  const [hubX, , hubZ] = rotor.position!;
  for (const model of [commissioning, finished]) {
    const mesh = model.parts[0].mesh;
    const mastBottom = coloredVertices(mesh, [1, 1, 1], -1);
    const mastY = Math.min(...mastBottom.map(([, y]) => y));
    const footing = mastBottom.find(([, y]) => y === mastY)!;
    const [x, , z] = footing;
    expect(Math.hypot(x, z)).toBeGreaterThan(0.05);
    expect(x).toBeCloseTo(hubX, 6);
    expect(z).toBeCloseTo(hubZ - 0.045, 6);
    expect(mastY).toBeGreaterThan(surfaceHeight(terrain, x, z));
    const surfaces = verticalSurfaces(mesh, x, z);
    expect(surfaces.some(({ y }) => y < surfaceHeight(terrain, x, z))).toBe(
      true,
    );
    expect(
      surfaces.some(
        ({ y, normalY }) => Math.abs(y - mastY) < 0.000001 && normalY > 0.99,
      ),
    ).toBe(true);
    expect(model.terminals).toEqual(finished.terminals);
    for (const [px, py, pz] of model.terminals) {
      const terrainY = surfaceHeight(terrain, px, pz);
      expect(terrainY).toBeLessThan(py);
      expect(
        Math.min(...verticalSurfaces(mesh, px, pz).map(({ y }) => y)),
      ).toBeLessThan(terrainY);
    }
  }
});

it("shares the same blade and hub geometry between land and offshore wind", () => {
  const rotor = (kind: "wind" | "offshore-wind") =>
    getStructureModel(kind).parts.find((p) => p.motion === "rotor")!;
  expect(rotor("offshore-wind").mesh).toEqual(rotor("wind").mesh);
  expect(rotor("offshore-wind").position![1]).toBeGreaterThan(
    rotor("wind").position![1],
  );
});

it("lights the airborne wing's upper facets from above", () => {
  const mesh = getStructureModel("airborne-wind").parts[1].mesh;
  const mint = upperSurfaceNormals(mesh, PALETTE.mint);
  const forest = upperSurfaceNormals(mesh, PALETTE.forestLight);
  expect(mint.length).toBeGreaterThan(0);
  expect(forest.length).toBeGreaterThan(0);
  expect(Math.min(...mint, ...forest)).toBeGreaterThan(0.1);
});

it("retains stopped rotors and wings, but hides production-only effects without effect shadows", () => {
  for (const kind of kinds) {
    const moving = getStructureModel(kind).parts.filter((part) => part.motion);
    expect(moving.length > 0).toBe(
      !kind.startsWith("city-") && kind !== "tower",
    );
    for (const part of moving) {
      expect(part.phaseOffset ?? 0).toBeGreaterThanOrEqual(0);
      expect(part.phaseOffset ?? 0).toBeLessThan(1);
      const physical = part.motion === "rotor" || part.motion === "sway";
      expect(part.hideWhenInactive ?? false).toBe(!physical);
      expect(part.castsShadow).toBe(physical);
    }
  }
});

it.each([
  "gas",
  "gas-steam",
  "oil",
  "coal",
  "biomass",
  "nuclear",
  "geothermal",
] as const)(
  "stages %s exhaust puffs at distinct fractional-cycle offsets",
  (kind) => {
    const steam = getStructureModel(kind).parts.filter(
      (part) => part.motion === "steam",
    );
    expect(new Set(steam.map((part) => part.phaseOffset)).size).toBeGreaterThan(
      1,
    );
  },
);

it("builds three identical equally spaced tilted blue solar rows on grounded supports", () => {
  const mesh = getStructureModel("solar").parts[0].mesh;
  const points = vertices(mesh),
    topFaces: Vec3[][] = [];
  for (let i = 0; i < points.length; i += 3) {
    const blue = PALETTE.solar.every(
      (c, axis) => Math.abs(c - mesh.colors[i * 3 + axis]) < 0.000001,
    );
    if (blue && mesh.normals[i * 3 + 1] > 0.8)
      topFaces.push(points.slice(i, i + 3));
  }
  const centerZ = (face: Vec3[]) =>
    face.reduce((sum, point) => sum + point[2], 0) / face.length;
  topFaces.sort((a, b) => centerZ(a) - centerZ(b));
  const rows: Vec3[][] = [[]];
  let previous = centerZ(topFaces[0]);
  for (const face of topFaces) {
    if (centerZ(face) - previous > 0.1) rows.push([]);
    rows[rows.length - 1].push(...face);
    previous = centerZ(face);
  }
  expect(rows).toHaveLength(3);
  const centers = rows.map(
    (row) =>
      (Math.min(...row.map((v) => v[2])) + Math.max(...row.map((v) => v[2]))) /
      2,
  );
  expect(centers[1] - centers[0]).toBeCloseTo(centers[2] - centers[1], 6);
  for (const row of rows) {
    expect(
      Math.max(...row.map((v) => v[0])) - Math.min(...row.map((v) => v[0])),
    ).toBeCloseTo(0.6);
    expect(
      Math.max(...row.map((v) => v[1])) - Math.min(...row.map((v) => v[1])),
    ).toBeGreaterThan(0.045);
    const center =
      (Math.min(...row.map((v) => v[2])) + Math.max(...row.map((v) => v[2]))) /
      2;
    expect(
      vertices(mesh).some(
        ([x, y, z]) =>
          Math.abs(x) > 0.2 && y < 0.001 && Math.abs(z - center) < 0.07,
      ),
    ).toBe(true);
  }
});

it.each(["hills", "mountain"] as const)(
  "joins solar modules into terrain-following rows on %s and keeps their mounts through repairs",
  (type) => {
    const terrain = getTerrainModel(type, { variant: 1, adjacentEdges: 3 });
    const finished = getStructureModel(
      "solar",
      [],
      "small",
      undefined,
      terrain,
    );
    const damaged = getStructureModel(
      "solar-hail-damaged",
      [],
      "small",
      undefined,
      terrain,
    );
    const commissioned = getStructureModel("solar", [], "small", 3, terrain);
    expect(damaged.terminals).toEqual(finished.terminals);
    expect(commissioned.terminals).toEqual(finished.terminals);
    const mesh = finished.parts[0].mesh;
    const points = vertices(mesh);
    const normals = new Set<string>();
    const crossEdges = new Map<string, number>();
    const rowProfiles = new Map<number, Map<number, number>>();
    let crossSlope: number | undefined;
    for (let i = 0; i < points.length; i += 3) {
      const index = i * 3;
      const blue = PALETTE.solar.every(
        (color, axis) => Math.abs(color - mesh.colors[index + axis]) < 0.000001,
      );
      if (!blue || mesh.normals[index + 1] < 0.2) continue;
      const panel = points.slice(i, i + 3);
      const center = panel.reduce(
        ([x, y, z], [px, py, pz]) => [x + px / 3, y + py / 3, z + pz / 3],
        [0, 0, 0],
      );
      for (const [a, b] of [
        [panel[0], panel[1]],
        [panel[1], panel[2]],
        [panel[2], panel[0]],
      ]) {
        if (a[0] !== b[0] || Math.abs(a[2] - b[2]) < 0.04) continue;
        const tilt = (a[1] - b[1]) / (a[2] - b[2]);
        crossSlope ??= tilt;
        expect(tilt).toBeCloseTo(crossSlope, 5);
        const key = a[2] < b[2] ? `${a},${b}` : `${b},${a}`;
        crossEdges.set(key, (crossEdges.get(key) ?? 0) + 1);
        const rowZ = (a[2] + b[2]) / 2;
        const profile = rowProfiles.get(rowZ) ?? new Map();
        profile.set(a[0], (a[1] + b[1]) / 2);
        rowProfiles.set(rowZ, profile);
      }
      normals.add(Array.from(mesh.normals.slice(index, index + 3)).join(","));
      for (const [px, py, pz] of [...panel, center])
        expect(py).toBeGreaterThan(surfaceHeight(terrain, px, pz) + 0.023);
    }
    // The two rows have two exposed ends each. Every interior edge is shared.
    const edgeUses = [...crossEdges.values()];
    expect(edgeUses.filter((uses) => uses === 1)).toHaveLength(4);
    expect(edgeUses.filter((uses) => uses === 2).length).toBeGreaterThan(4);
    expect(edgeUses.every((uses) => uses <= 2)).toBe(true);
    expect(rowProfiles.size).toBe(2);
    const [[backZ, back], [frontZ, front]] = rowProfiles;
    expect([...front.keys()]).toEqual([...back.keys()]);
    const groundCeilings: number[] = [];
    const gaps: number[] = [];
    let rowOffset: number | undefined;
    for (const [x, y] of back) {
      const offset = front.get(x)! - y;
      rowOffset ??= offset;
      expect(offset).toBeCloseTo(rowOffset, 5);
      const ground = Math.max(
        surfaceHeight(terrain, x, backZ),
        surfaceHeight(terrain, x, frontZ) - offset,
      );
      groundCeilings.push(ground);
      gaps.push(y - ground);
    }
    expect(normals.size).toBeGreaterThan(2);
    // Compare the average lift to a level assembly clearing the same high point.
    const flatHeight = Math.max(...groundCeilings) + Math.min(...gaps);
    const averageHeight =
      [...back.values()].reduce((sum, y) => sum + y, 0) / back.size;
    expect(averageHeight).toBeLessThan(flatHeight);
    expect(damaged.parts[0].mesh.positions).not.toEqual(mesh.positions);
    expect(
      coloredVertices(mesh, PALETTE.steelShade, -1).some(
        ([x, y, z]) => y < surfaceHeight(terrain, x, z),
      ),
    ).toBe(true);
  },
);

it.each([
  ["small", 0.28, 0.14],
  ["medium", 0.34, 0.18],
  ["large", 0.36, 0.21],
] as const)(
  "bows both edges of the %s hydro crest upstream",
  (size, span, height) => {
    const { mesh } = getStructureModel("hydro", [], size).parts[0];
    const crest = vertices(mesh).filter(
      ([, y]) => Math.abs(y - height) < 0.001,
    );
    const section = (x: number) => {
      const z = crest
        .filter(([px]) => Math.abs(px - x) < 0.001)
        .map((point) => point[2]);
      expect(z.length).toBeGreaterThan(1);
      return { upstream: Math.min(...z), downstream: Math.max(...z) };
    };
    const center = section(0);
    for (const end of [section(-span), section(span)]) {
      expect(end.upstream - center.upstream).toBeGreaterThan(0.035);
      expect(end.downstream - center.downstream).toBeGreaterThan(0.035);
      expect(end.downstream - end.upstream).toBeCloseTo(
        center.downstream - center.upstream,
        2,
      );
    }
  },
);

it("sets a hydro dam into the banks, with lake-level water and a side powerhouse", () => {
  const { parts } = getStructureModel("hydro");
  const mesh = parts[0].mesh;
  const points = vertices(mesh);
  expect(parts.some((part) => part.material === "water")).toBe(false);
  const chute = parts.find((part) => part.material === "spillway-water")!;
  expect(chute.hideWhenInactive).toBe(true);
  const spillway = coloredVertices(chute.mesh, PALETTE.riverWater);
  const house = coloredVertices(mesh, PALETTE.cream).filter(
    (point) => point[1] > 0.05,
  );
  expect(
    Math.max(...points.map((point) => Math.abs(point[0]))),
  ).toBeGreaterThan(0.35);
  expect(Math.max(...house.map((point) => point[1]))).toBeLessThan(
    Math.max(...points.map((point) => point[1])),
  );
  expect(Math.min(...spillway.map((point) => point[1]))).toBeCloseTo(
    WATERSHED_BANK_DEPTH,
  );
  expect(Math.max(...spillway.map((point) => point[1]))).toBeGreaterThan(0.1);
});

it.each(["small", "large"] as const)(
  "keeps the %s hydro lake behind the upstream face and the powerhouse in front",
  (size) => {
    const { parts } = getStructureModel("hydro", [], size);
    const mesh = parts[0].mesh;
    expect(parts.some((part) => part.material === "water")).toBe(false);
    const span = size === "small" ? 0.28 : size === "large" ? 0.36 : 0.34;
    const crest = size === "small" ? 0.14 : size === "large" ? 0.21 : 0.18;
    expect(coloredVertices(mesh, PALETTE.rockShade)).toHaveLength(0);
    const channel = coloredVertices(mesh, PALETTE.rock).filter(
      ([x, y]) => Math.abs(x) < span * 0.7 && y > 0.04,
    );
    expect(channel).toHaveLength(0);
    const face = coloredVertices(mesh, PALETTE.steel).filter(
      ([x, y]) => Math.abs(x) < span * 0.5 && y > 0.04 && y < crest - 0.02,
    );
    expect(face.length).toBeGreaterThan(0);
    const foundation = [
      ...coloredVertices(mesh, PALETTE.steel),
      ...coloredVertices(mesh, PALETTE.steelShade),
    ].filter(
      ([x, y]) =>
        Math.abs(x) < 0.04 && Math.abs(y - WATERSHED_BANK_DEPTH) < 0.001,
    );
    const foundationZ = foundation.map((point) => point[2]);
    expect(Math.min(...foundationZ)).toBeLessThan(DAM_WATER_CUT);
    expect(Math.max(...foundationZ)).toBeGreaterThan(DAM_WATER_CUT);
    // The raised reservoir still ends inside the wall even where the crest
    // bows upstream of the water cut.
    for (const x of [-span / 2, 0, span / 2]) {
      const wallAtWaterCut = verticalSurfaces(mesh, x, DAM_WATER_CUT);
      expect(Math.max(...wallAtWaterCut.map(({ y }) => y))).toBeGreaterThan(
        RESERVOIR_FULL_HEIGHT + 0.01,
      );
    }
    const rockZ = coloredVertices(mesh, PALETTE.rock).map((point) => point[2]);
    expect(Math.min(...rockZ)).toBeLessThan(DAM_WATER_CUT);
    expect(Math.max(...rockZ)).toBeGreaterThan(DAM_WATER_CUT);
    // Each end of the wall is set into its abutment, with no gap between them.
    const wallEnds = coloredVertices(mesh, PALETTE.steel).filter(
      ([x, y]) => Math.abs(Math.abs(x) - span) < 0.0001 && y > 0.04,
    );
    expect(wallEnds.map(([x]) => Math.sign(x))).toContain(-1);
    expect(wallEnds.map(([x]) => Math.sign(x))).toContain(1);
    for (const [, , z] of wallEnds) {
      expect(z).toBeGreaterThan(Math.min(...rockZ));
      expect(z).toBeLessThan(Math.max(...rockZ));
    }
    const house = coloredVertices(mesh, PALETTE.cream).filter(
      (point) => point[1] > 0.05,
    );
    expect(
      house.reduce((sum, point) => sum + point[0], 0) / house.length,
    ).toBeGreaterThan(0.2);
    expect(Math.min(...house.map((point) => point[2]))).toBeGreaterThan(
      Math.max(...rockZ),
    );
    const notch = size === "large" ? 0.07 : 0.05;
    const apron = coloredVertices(mesh, PALETTE.steel).filter(
      ([x, y, z]) =>
        y > 0 && y < 0.02 && z > DAM_WATER_CUT && Math.abs(x) < notch + 0.001,
    );
    expect(apron.length).toBeGreaterThan(0);
    expect(
      Math.max(...apron.map((point) => point[0])) -
        Math.min(...apron.map((point) => point[0])),
    ).toBeCloseTo(notch * 2, 5);
    const apronDepth =
      Math.max(...apron.map((point) => point[2])) -
      Math.min(...apron.map((point) => point[2]));
    expect(apronDepth).toBeGreaterThan(0.01);
    expect(apronDepth).toBeLessThan(0.04);
  },
);

it.each(["small", "large"] as const)(
  "keeps the full %s hydro powerhouse roof clear of the abutments",
  (size) => {
    for (const stage of [3, undefined] as const) {
      const { mesh } = getStructureModel("hydro", [], size, stage).parts[0];
      const walls = coloredVertices(mesh, PALETTE.cream);
      const eave = Math.max(...walls.map(([, y]) => y));
      const wallTop = walls.filter(([, y]) => y === eave);
      const x =
        (Math.min(...wallTop.map(([x]) => x)) +
          Math.max(...wallTop.map(([x]) => x))) /
        2;
      const ridge = coloredVertices(mesh, PALETTE.steel).filter(
        ([px, y]) => Math.abs(px - x) < 0.000001 && y > eave,
      );
      expect(ridge.length).toBeGreaterThan(1);
      const back = Math.min(...ridge.map(([, , z]) => z));
      const front = Math.max(...ridge.map(([, , z]) => z));
      const damFront = Math.max(
        ...coloredVertices(mesh, PALETTE.rock).map(([, , z]) => z),
      );
      expect(front - back).toBeGreaterThan(0.07);
      expect(back).toBeGreaterThan(damFront + 0.006);
      expect(
        Math.max(
          ...verticalSurfaces(mesh, x, (front + back) / 2).map(({ y }) => y),
        ),
      ).toBeCloseTo(ridge[0][1], 6);
    }
  },
);

type Footing = readonly [
  equipment: string,
  kind: StructureKind,
  x: number,
  z: number,
  stage?: FacilityConstructionStage,
  size?: FacilitySize,
];

const phaseFootings: readonly Footing[] = [
  ["rear cabinet", "battery", -0.235, -0.119, undefined, "large"],
  ["front cabinet", "battery", 0.139, 0.108, undefined, "large"],
  ["intake bearing", "iron-air", 0.19, -0.12],
  ["exhaust bearing", "iron-air", -0.19, 0.12],
  ["process hall", "geothermal", 0.105, 0.06],
  ["wellhead", "geothermal", -0.235, -0.09],
  ["containment footing", "nuclear", 0.17, -0.04],
  ["cooling tower footing", "nuclear", -0.16, -0.035],
  ["powerhouse", "pumped-hydro", -0.19, 0.13],
];
const footingChecks: readonly Footing[] = [
  ...([0, 1, 2, 3, undefined] as const).flatMap((stage) =>
    phaseFootings.map(([equipment, kind, x, z, , size]): Footing => [
      equipment,
      kind,
      x,
      z,
      stage,
      size,
    ]),
  ),
  ["hall pad", "gas", 0.075, 0.015, 0],
  ["skid bearing", "gas", -0.296, -0.022, undefined, "large"],
  ["recovery pad", "gas-combined-cycle", 0.11, -0.1, 0],
  ["skid pad", "gas-combined-cycle", -0.24, 0.026, 2],
  ["condenser pad", "gas-combined-cycle", 0.153, 0.103, 3],
  ["boiler pad", "gas-steam", -0.15, -0.04, 0],
  ["turbine hall", "gas-steam", 0.13, 0.023],
  ["hall pad", "oil", 0.075, 0.015, 0],
  ["tank", "oil", -0.23, -0.1, 2],
  ["hall pad", "coal", 0.075, 0.015, 1],
  ["coal bunker", "coal", -0.225, -0.025],
  ["silo pad", "biomass", -0.225, -0.02, 0],
  ["bin footing", "biomass", -0.19, 0.155, 2],
  ["fuel bin", "biomass", -0.19, 0.155],
  ["hall pad", "enhanced-geothermal", 0.105, 0.06, 0],
  ["drill pad", "enhanced-geothermal", -0.235, 0.058, 1],
  ["production well", "enhanced-geothermal", -0.126, -0.086, 3],
  ["pipe anchorage", "pumped-hydro", 0.105, -0.1, 0],
];
it.each(
  footingChecks.map(([equipment, kind, x, z, stage, size = "medium"]) => ({
    label: `${kind} ${equipment} (${size}, ${stage ?? "operation"})`,
    kind,
    x,
    z,
    stage,
    size,
  })),
)("grounds $label", ({ kind, size, stage, x, z }) => {
  const { mesh } = getStructureModel(kind, [], size, stage).parts[0];
  const surfaces = verticalSurfaces(mesh, x, z);
  expect(Math.min(...surfaces.map(({ y }) => y))).toBeCloseTo(0, 6);
  expect(Math.max(...surfaces.map(({ y }) => y))).toBeGreaterThan(0.025);
});

function hasWideLowSlab(mesh: MapMesh, color: RGB) {
  const points = vertices(mesh);
  for (let index = 0; index < points.length; index += 3) {
    const face = [points[index], points[index + 1], points[index + 2]];
    const colored = face.every((_, vertex) =>
      color.every(
        (channel, axis) =>
          Math.abs(mesh.colors[(index + vertex) * 3 + axis] - channel) <
          0.000001,
      ),
    );
    if (!colored || face.some((point) => point[1] > 0.05)) continue;
    const span = (axis: 0 | 2) =>
      Math.max(...face.map((point) => point[axis])) -
      Math.min(...face.map((point) => point[axis]));
    if (span(0) > 0.2 && span(2) > 0.12) return true;
  }
  return false;
}

it.each(["gas", "oil", "coal", "biomass", "nuclear", "geothermal"] as const)(
  "keeps %s on its own foundations without a wide dark apron",
  (kind) => {
    expect(
      hasWideLowSlab(getStructureModel(kind).parts[0].mesh, PALETTE.steelShade),
    ).toBe(false);
  },
);

it("authors facade glazing separately without turning panels, rotors or cabinets into windows", () => {
  const facades: readonly StructureKind[] = [
    "gas",
    "gas-steam",
    "oil",
    "coal",
    "biomass",
    "nuclear",
    "hydro",
    "geothermal",
    "pumped-hydro",
    "airborne-wind",
  ];
  for (const kind of kinds) {
    const parts = getStructureModel(kind).parts;
    const glazing = parts.filter((part) => part.material === "facility-window");
    expect(glazing.length).toBe(facades.includes(kind) ? 1 : 0);
    for (const part of glazing) {
      expect(part.motion).toBeUndefined();
      expect(part.hideWhenInactive).toBeUndefined();
      expect(part.castsShadow).toBe(false);
    }
    const city = kind.startsWith("city-");
    expect(
      parts.filter((part) => part.material === "city-window"),
    ).toHaveLength(city ? 1 : 0);
    expect(parts[0].material).toBe(
      city || kind === "tower" ? undefined : "facility-surface",
    );
  }
});

it.each([
  "city-small",
  "city-medium",
  "city-large",
  "solar",
  "solar-hail-damaged",
  "wind",
  "offshore-wind",
  "gas",
  "gas-combined-cycle",
  "oil",
  "coal",
  "biomass",
  "nuclear",
  "hydro",
] satisfies StructureKind[])(
  "%s adds bounded high quality detail to the existing map model and connections",
  (kind) => {
    const standard = getStructureModel(kind);
    const high = getStructureModel(
      kind,
      [],
      "medium",
      undefined,
      undefined,
      "high",
    );
    expect(high.key).not.toBe(standard.key);
    expect(high.parts[0].mesh.positions).not.toEqual(
      standard.parts[0].mesh.positions,
    );
    expect(high.parts).toHaveLength(standard.parts.length);
    expect(high.parts.slice(1)).toEqual(standard.parts.slice(1));
    expect(high.terminals).toEqual(standard.terminals);
    expect(high.footprint).toBeLessThanOrEqual(standard.footprint + 0.015);
    expect(high.height).toBeLessThanOrEqual(standard.height + 0.032);
    expect(high.parts[0].mesh.positions.length).toBeLessThan(
      standard.parts[0].mesh.positions.length * 2,
    );
    expect(getStructureModel(kind)).toBe(standard);
    expect(
      getStructureModel(kind, [], "medium", undefined, undefined, "high"),
    ).toBe(high);
  },
);

it.each([
  "solar",
  "solar-hail-damaged",
  "gas",
  "city-medium",
] satisfies StructureKind[])(
  "%s keeps the High surface finish on each triangle of the existing body mesh",
  (kind) => {
    const standard = getStructureModel(kind).parts[0].mesh;
    const high = getStructureModel(
      kind,
      [],
      "medium",
      undefined,
      undefined,
      "high",
    ).parts[0].mesh;

    expect(standard.finishes).toBeUndefined();
    expect(high.finishes).toBeDefined();
    expect(high.finishes).toHaveLength(high.positions.length / 3);
    expect(high.finishes?.some((value) => value > 0)).toBe(true);
    for (let index = 0; index < high.finishes!.length; index += 3) {
      expect(high.finishes![index + 1]).toBe(high.finishes![index]);
      expect(high.finishes![index + 2]).toBe(high.finishes![index]);
    }
  },
);

it.each(["steel", "forest"] as const)(
  "gives %s roof panels and seams a brighter ridge than eave",
  (roof) => {
    const body = new MeshBuilder();
    const rise = 0.04;
    seamedRoof(body, [0, 0, 0], [0.18, rise, 0.22], PALETTE[roof]);
    const mesh = body.build();
    const points = vertices(mesh);
    const greenAt = (y: number) => {
      const index = points.findIndex(
        (point, i) =>
          Math.abs(point[1] - y) < 0.000001 && mesh.normals[i * 3 + 1] > 0,
      );
      expect(index).toBeGreaterThanOrEqual(0);
      return mesh.colors[index * 3 + 1];
    };
    // The seam quads sit 0.001 tile units above the underlying panels.
    expect(greenAt(rise)).toBeGreaterThan(greenAt(0) + 0.05);
    expect(greenAt(rise + 0.001)).toBeGreaterThan(greenAt(0.001) + 0.05);
  },
);

it("smooths the High oil tank shells and sloped caps up to the hard rims", () => {
  const mesh = getStructureModel(
    "oil",
    [],
    "medium",
    undefined,
    undefined,
    "high",
  ).parts[0].mesh;
  const points = vertices(mesh);
  // The east rim of the first tank, on its shell and the top of its sloped roof.
  for (const rim of [
    [-0.15, 0.186, -0.1],
    [-0.205, 0.221, -0.1],
  ]) {
    const normals = points.flatMap((point, index) =>
      mesh.finishes?.[index] === STRUCTURE_FINISH.paintedMetal &&
      point.every((value, axis) => Math.abs(value - rim[axis]) < 0.000001)
        ? [mesh.normals.subarray(index * 3, index * 3 + 3)]
        : [],
    );
    expect(normals.some(([, y]) => y === 1)).toBe(true);
    const sides = normals.filter(([, y]) => y < 1);
    expect(sides.length).toBeGreaterThan(1);
    for (const [x, , z] of sides) {
      expect(x).toBeGreaterThan(0.5);
      expect(z).toBeCloseTo(0, 5);
    }
  }
});

it.each(["hills", "mountain"] as const)(
  "keeps fitted %s solar and wind on the existing terminals and construction stages",
  (type) => {
    const terrain = getTerrainModel(type, { variant: 1, adjacentEdges: 3 });
    const kinds = ["solar", "solar-hail-damaged", "wind"] as const;
    for (const kind of kinds) {
      const high = getStructureModel(
        kind,
        [],
        "small",
        undefined,
        terrain,
        "high",
      );
      const standard = getStructureModel(kind, [], "small", undefined, terrain);
      expect(high.key).not.toBe(standard.key);
      expect(high.terminals).toEqual(standard.terminals);
      expect(high.parts.slice(1)).toEqual(standard.parts.slice(1));
      const commissioning = getStructureModel(kind, [], "small", 3, terrain);
      expect(getStructureModel(kind, [], "small", 3, terrain, "high")).toBe(
        commissioning,
      );
    }
  },
);

it.each(["hills", "mountain"] as const)(
  "keeps moving rows close to the %s surface across their full tilt",
  (type) => {
    const terrain = getTerrainModel(type, { variant: 1, adjacentEdges: 3 });
    for (const size of ["small", "medium", "large"] as const) {
      const plant = getStructureModel(
        "solar",
        [],
        size,
        undefined,
        terrain,
        "high",
        true,
      );
      const panels = plant.parts.filter((part) => part.motion === "tracker");
      expect(panels).toHaveLength(1);
      const { mesh, trackerSkew = 0 } = panels[0];
      const axes = mesh.trackerAxes!;
      expect(axes.length).toBe(mesh.positions.length);
      const joints = new Map<string, number>();
      let maxSeparation = 0;
      let clearance = Infinity;
      for (let i = 0; i < axes.length; i += 3) {
        const dx = mesh.positions[i],
          dy = mesh.positions[i + 1],
          z = mesh.positions[i + 2];
        const x = axes[i] + trackerSkew * z,
          y = axes[i + 1];
        const key = axes[i] + ":" + z;
        // Both sections sharing a bearing must meet at the same axle height.
        if (joints.has(key))
          maxSeparation = Math.max(
            maxSeparation,
            Math.abs(y - joints.get(key)!),
          );
        else joints.set(key, y);
        for (const tilt of [-Math.PI / 3, 0, Math.PI / 3]) {
          const px = x + dx * Math.cos(tilt) - dy * Math.sin(tilt);
          const py = y + dx * Math.sin(tilt) + dy * Math.cos(tilt);
          clearance = Math.min(clearance, py - surfaceHeight(terrain, px, z));
        }
      }
      expect(clearance).toBeGreaterThan(0);
      expect(maxSeparation).toBeLessThan(1e-6);
      const gaps = Array.from(joints, ([key, y]) => {
        const [x, z] = key.split(":").map(Number);
        return y - surfaceHeight(terrain, x + trackerSkew * z, z);
      });
      expect(gaps.reduce((sum, g) => sum + g, 0) / gaps.length).toBeLessThan(
        type === "mountain" ? 0.13 : 0.095,
      );
    }
  },
);
