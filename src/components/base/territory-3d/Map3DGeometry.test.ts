import { getCityBuildingsModel } from "./CityBuildings";
import { hexCenter } from "../TerritoryHexGeometry";
import { terrainArtHash } from "./TerrainVariants";
import { MeshBuilder } from "./MeshBuilder";
import { projectPoint, projectionMatrix, tilePosition3D } from "./Projection";
import { PALETTE } from "./Palette";
import type { MapFrame, MapMesh } from "./Types";

const frame: MapFrame = {
  width: 390,
  height: 720,
  dpr: 1,
  cameraX: -250,
  cameraY: 110,
  scale: 0.75,
  background: [0, 0, 0],
  cityService: 1,
  lighting: {
    direction: [0, 1, 0],
    color: [1, 1, 1],
    ambient: 0.5,
    night: 0,
    shadow: 0.2,
  },
  visible: true,
  motionAllowed: true,
  playbackRate: 0.7,
};
function expectValidMesh(mesh: MapMesh) {
  expect(mesh.positions.length).toBeGreaterThan(0);
  expect(mesh.positions.length % 9).toBe(0);
  expect(mesh.normals).toHaveLength(mesh.positions.length);
  expect(mesh.colors).toHaveLength(mesh.positions.length);
  expect(
    [...mesh.positions, ...mesh.normals, ...mesh.colors].every(Number.isFinite),
  ).toBe(true);
  for (let i = 0; i < mesh.normals.length; i += 3)
    expect(
      Math.hypot(mesh.normals[i], mesh.normals[i + 1], mesh.normals[i + 2]),
    ).toBeCloseTo(1, 5);
}
it("keeps 3D ground aligned with existing map targets across camera positions", () => {
  for (const tile of [
    { q: -4, r: -4 },
    { q: 0, r: 0 },
    { q: 150, r: -75 },
  ]) {
    const existing = hexCenter(tile),
      actual = projectPoint(tilePosition3D(tile), frame);
    expect(actual.x).toBeCloseTo(
      frame.width / 2 + (existing.x - frame.cameraX) * frame.scale,
      8,
    );
    expect(actual.y).toBeCloseTo(
      frame.height / 2 + (existing.y - frame.cameraY) * frame.scale,
      8,
    );
  }
});
it("uses the same projection for GPU vertices and upright model height", () => {
  const m = projectionMatrix(frame);
  for (const point of [
    [0, 0, 0],
    [0.25, 0.8, -0.4],
    [-5, 0.35, 3],
  ] as const) {
    const actual = projectPoint(point, frame);
    const x = m[0] * point[0] + m[4] * point[1] + m[8] * point[2] + m[12];
    const y = m[1] * point[0] + m[5] * point[1] + m[9] * point[2] + m[13];
    expect(((x + 1) * frame.width) / 2).toBeCloseTo(actual.x, 3);
    expect(((1 - y) * frame.height) / 2).toBeCloseTo(actual.y, 3);
  }
  expect(projectPoint([0, 0.8, 0], frame).y).toBeLessThan(
    projectPoint([0, 0, 0], frame).y,
  );
});
it("builds closed boxes and cones with finite, unit flat normals", () => {
  const box = new MeshBuilder()
    .box([0, 0.2, 0], [0.6, 0.4, 0.5], PALETTE.cream)
    .build();
  expectValidMesh(box);
  expect(box.positions.length / 9).toBe(12);
  expectValidMesh(
    new MeshBuilder()
      .cylinder([0, 0, 0], 0.2, 0, 0.5, PALETTE.forest, 5)
      .build(),
  );
  expectValidMesh(
    new MeshBuilder()
      .cylinder([0, 0, 0], 0, 0.2, 0.5, PALETTE.forest, 5)
      .build(),
  );
});
it("preserves physical dimensions and normals when placing a rotated scaled mesh", () => {
  const source = new MeshBuilder()
    .box([0, 0, 0], [1, 1, 1], PALETTE.steel)
    .build();
  const placed = new MeshBuilder()
    .merge(source, [2, 3, 4], [0, Math.PI / 2, 0], [2, 1, 0.5])
    .build();
  expectValidMesh(placed);
  const axis = (i: number) =>
    Array.from(placed.positions).filter((_v, index) => index % 3 === i);
  expect(Math.min(...axis(0))).toBeCloseTo(1.75);
  expect(Math.max(...axis(0))).toBeCloseTo(2.25);
  expect(Math.min(...axis(2))).toBeCloseTo(3);
  expect(Math.max(...axis(2))).toBeCloseTo(5);
});
it("builds a finite three-dimensional conductor between elevated terminals", () => {
  const mesh = new MeshBuilder()
    .beam([-0.3, 0.5, 0], [0.3, 0.35, 0.5], 0.005, PALETTE.ink)
    .build();
  expectValidMesh(mesh);
  expect(
    Math.min(...Array.from(mesh.positions).filter((_v, i) => i % 3 === 1)),
  ).toBeGreaterThan(0.3);
});

it("keeps all visible faces, colors and side walls of upright High city lots", () => {
  const site = { variant: 0, adjacentEdges: 63, hasTower: false };
  const lots = getCityBuildingsModel(site, "high").parts[1].mesh;
  expect(lots.positions.length).toBeGreaterThan(0);
  expect(Array.from(lots.normals).filter((_, i) => i % 3 === 1)).not.toContain(
    -1,
  );
  for (const rotation of [
    [0, 0, 0],
    [0, 0.4, 0],
  ] as const) {
    const build = (builder: MeshBuilder) =>
      builder.box([0, 0.5, 0], [1, 1, 1], PALETTE.steel, rotation).build();
    const closed = build(new MeshBuilder());
    const open = build(new MeshBuilder("open-bottom"));
    for (const field of ["positions", "normals", "colors"] as const)
      expect([...open[field]]).toEqual([
        ...closed[field].slice(0, 18),
        ...closed[field].slice(36),
      ]);
  }
});

// Sample pixel centers rather than comparing platform-specific antialiasing.
function coverage(
  mesh: MapMesh,
  shadowX?: number,
  shadowZ = 0.6,
  plane = 0,
  view = { width: 64, height: 64, scale: 0.25, cameraX: 0, cameraY: 0 },
) {
  const mask = new Uint8Array(view.width * view.height);
  const p = mesh.positions;
  for (let i = 0; i < p.length; i += 9) {
    const points = [i, i + 3, i + 6].map((j) => {
      const x = p[j],
        y = p[j + 1],
        z = p[j + 2];
      return projectPoint(
        shadowX === undefined
          ? [x, y, z]
          : [x - shadowX * (y - plane), plane, z - shadowZ * (y - plane)],
        view,
      );
    });
    const edges = points.map((a, j) => {
      const b = points[(j + 1) % 3];
      return (x: number, y: number) =>
        (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
    });
    if (Math.abs(edges[0](points[2].x, points[2].y)) < 1e-6) continue;
    for (let k = 0; k < mask.length; k++) {
      const x = (k % view.width) + 0.5,
        y = Math.floor(k / view.width) + 0.5;
      if (
        edges.every((edge) => edge(x, y) >= 0) ||
        edges.every((edge) => edge(x, y) <= 0)
      )
        mask[k] = 1;
    }
  }
  return mask;
}

it("matches closed box pixels from the camera and both low sun angles", () => {
  const build = (mesh: MeshBuilder) =>
    mesh
      .box([0, 0.15, 0], [0.35, 0.3, 0.45], PALETTE.steel, [0, 0.3, 0])
      .build();
  const closed = build(new MeshBuilder()),
    open = build(new MeshBuilder("open-bottom"));
  for (const angle of [undefined, -2, 2]) {
    const reference = coverage(closed, angle);
    expect(reference).toContain(1);
    expect(coverage(open, angle)).toEqual(reference);
  }
});

const warehouse = {
  variant: terrainArtHash(0, 0) >>> 28,
  adjacentEdges: 2,
  sharedBlock: "east",
  hasTower: false,
} as const;

it.each(["high", "standard"] as const)(
  "casts the warehouse roof edge shadow at both low sun angles on %s",
  (quality) => {
    const { parts } = getCityBuildingsModel(warehouse, quality);
    // Clear sky at 7am. Sample the pixel behind the east corner, beyond the wall shadow.
    for (const direction of [1, -1]) {
      const view = {
        width: 1,
        height: 1,
        scale: 1,
        cameraX: 64 - direction * 13.5,
        cameraY: -11.5,
      };
      expect(
        parts.some(
          ({ mesh, castsShadow }) =>
            castsShadow &&
            coverage(mesh, direction * 3.284205, 1.468207, 0.003, view)[0] ===
              1,
        ),
      ).toBe(true);
    }
  },
);

it("omits side faces on Standard warehouse paving", () => {
  const paving = getCityBuildingsModel(warehouse, "standard").parts[1];
  expect(paving.castsShadow).toBe(false);
  expect(paving.mesh.normals.length).toBeGreaterThan(0);
  expect(paving.mesh.normals.every((n, i) => i % 3 !== 0 || n === 0)).toBe(
    true,
  );
});

it("keeps the Standard warehouse block within its original triangle budget", () => {
  const body = getCityBuildingsModel(warehouse, "standard").parts[0].mesh;
  expect(body.positions.length / 9).toBeLessThanOrEqual(168);
});
