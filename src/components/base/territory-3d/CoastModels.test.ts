import { HEX_NEIGHBORS } from "../TerritoryHexGeometry";
import { coastStyle, getCoastModel, type CoastStyle } from "./CoastModels";
import { GROUND_HEX_CORNERS as HEX, tilePosition3D } from "./Projection";
import type { MapModel } from "./Types";

const key = ([x, y, z]: readonly number[]) =>
  [x, y, z].map((n) => n.toFixed(4)).join(",");

/** World-space vertices lying on the board line through two ground points. */
function onLine(
  model: MapModel,
  origin: readonly number[],
  [ax, az]: readonly number[],
  [bx, bz]: readonly number[],
) {
  const points = new Set<string>();
  const { positions } = model.parts[0].mesh;
  const length = Math.hypot(bx - ax, bz - az);
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i] + origin[0],
      z = positions[i + 2] + origin[2];
    const across = ((x - ax) * (bz - az) - (z - az) * (bx - ax)) / length;
    if (Math.abs(across) < 1e-5) points.add(key([x, positions[i + 1], z]));
  }
  return points;
}

describe.each(["beach", "strand", "cliff"] as CoastStyle[])(
  "%s trims",
  (style) => {
    it.each([0, 1, 3])(
      "continue across the land edge two tiles share beside the sea (edge %i)",
      (edge) => {
        // Tile A faces the sea across `edge`; its next neighbour B is land facing the same sea.
        const [oq, or] = HEX_NEIGHBORS[edge];
        const [bq, br] = HEX_NEIGHBORS[(edge + 1) % 6];
        const towardSea = HEX_NEIGHBORS.findIndex(
          ([q, r]) => q === oq - bq && r === or - br,
        );
        const a = getCoastModel(style, 1 << edge);
        const b = getCoastModel(style, 1 << towardSea);
        const originA = tilePosition3D({ q: 0, r: 0 });
        const originB = tilePosition3D({ q: bq, r: br });
        // The shared land edge runs from A's corner edge + 1 to corner edge + 2.
        const start = HEX[(edge + 1) % 6],
          end = HEX[(edge + 2) % 6];
        const fromA = onLine(a, originA, start, end);
        const fromB = onLine(b, originB, start, end);
        expect(fromA.size).toBeGreaterThan(2);
        expect([...fromA].sort()).toEqual([...fromB].sort());
      },
    );

    it("mitres two sea-facing edges of one tile without a gap", () => {
      // Split the corner's triangles by side of its bisector: each band must
      // reach the bisector with the same profile points.
      const [cx, cz] = HEX[1];
      const { positions } = getCoastModel(style, 0b11).parts[0].mesh;
      const sides = [new Set<string>(), new Set<string>()];
      for (let i = 0; i < positions.length; i += 9) {
        const side = (x: number, z: number) => x * cz - z * cx;
        const centroid = side(
          positions[i] + positions[i + 3] + positions[i + 6],
          positions[i + 2] + positions[i + 5] + positions[i + 8],
        );
        for (let v = i; v < i + 9; v += 3)
          if (Math.abs(side(positions[v], positions[v + 2])) < 1e-5)
            sides[centroid > 0 ? 0 : 1].add(
              key(Array.from(positions.slice(v, v + 3))),
            );
      }
      expect(sides[0].size).toBeGreaterThan(2);
      expect([...sides[0]].sort()).toEqual([...sides[1]].sort());
    });
  },
);

it.each([
  ["beach", "strand"],
  ["strand", "beach"],
] as const)("joins a %s to a %s at the same dune line", (first, second) => {
  const edge = 0;
  const [bq, br] = HEX_NEIGHBORS[1];
  const [oq, or] = HEX_NEIGHBORS[edge];
  const towardSea = HEX_NEIGHBORS.findIndex(
    ([q, r]) => q === oq - bq && r === or - br,
  );
  const start = HEX[1],
    end = HEX[2];
  expect(
    [
      ...onLine(
        getCoastModel(first, 1 << edge),
        tilePosition3D({ q: 0, r: 0 }),
        start,
        end,
      ),
    ].sort(),
  ).toEqual(
    [
      ...onLine(
        getCoastModel(second, 1 << towardSea),
        tilePosition3D({ q: bq, r: br }),
        start,
        end,
      ),
    ].sort(),
  );
});

it.each(["beach", "cliff"] as const)(
  "ends a %s on the corner's bisector beside a river mouth, clear of the channel",
  (style) => {
    // Edge 5 is the mouth: open water, but untrimmed.
    const mouth = getCoastModel(style, 1 << 0, undefined, 1 << 5);
    const [cx, cz] = HEX[0],
      [mx, mz] = HEX[5];
    // Nothing crosses the corner's bisector toward the mouth edge.
    const mouthSide = Math.sign(mx * cz - mz * cx);
    const { positions } = mouth.parts[0].mesh;
    for (let i = 0; i < positions.length; i += 3)
      expect(
        (positions[i] * cz - positions[i + 2] * cx) * mouthSide,
      ).toBeLessThan(1e-5);
    // Without the mouth as open water, the band runs along it instead.
    const cut = getCoastModel(style, 1 << 0).parts[0].mesh.positions;
    expect(
      Array.from({ length: cut.length / 3 }, (_, i) => i * 3).some(
        (i) => (cut[i] * cz - cut[i + 2] * cx) * mouthSide > 0.01,
      ),
    ).toBe(true);
  },
);

it("joins a High Quality rocky shelf to a beach without a raised corner", () => {
  const [dq, dr] = HEX_NEIGHBORS[1];
  const [start, end] = [HEX[1], HEX[2]];
  const rocky = onLine(
    getCoastModel("cliff", 1 << 0, undefined, 0, "temperate", {}),
    tilePosition3D({ q: 0, r: 0 }),
    start,
    end,
  );
  const sand = onLine(
    getCoastModel("beach", 1 << 5),
    tilePosition3D({ q: dq, r: dr }),
    start,
    end,
  );
  expect(sand.size).toBe(6);
  expect([...rocky]).toEqual(expect.arrayContaining([...sand]));
  expect(
    Math.max(...[...rocky].map((point) => Number(point.split(",")[1]))),
  ).toBeCloseTo(0.0025, 5);
});

it("keeps beaches between farm fields and the projected shadow plane", () => {
  const { positions } = getCoastModel("beach", 63).parts[0].mesh;
  for (let i = 1; i < positions.length; i += 3)
    expect(positions[i]).toBeLessThanOrEqual(0.0025);
  expect(Math.max(...positions.filter((_, i) => i % 3 === 1))).toBeCloseTo(
    0.0025,
    6,
  );
});

it("raises cliffs on high ground and keeps wide facility pads level", () => {
  expect(coastStyle("mountain", 0, 0)).toBe("cliff");
  expect(coastStyle("hills", 0, 0)).toBe("cliff");
  expect(coastStyle("river", 0, 0)).toBe("beach");
  expect(coastStyle("mountain", 0, 0.8)).toBe("strand");
  expect(coastStyle("plains", 0, 0)).toBe("cliff");
  expect(coastStyle("plains", 1 << 24, 0)).toBe("beach");
  expect(getCoastModel("cliff", 5)).toBe(getCoastModel("cliff", 5));
});

function onRay(positions: Float32Array, [cx, cz]: readonly number[]) {
  const aligned = (x: number, z: number) => Math.abs(x * cz - z * cx) < 1e-5;
  const faces = [];
  for (let i = 0; i < positions.length; i += 9) {
    const verts = [0, 3, 6].map((offset) =>
      Array.from(positions.slice(i + offset, i + offset + 3)),
    );
    if (verts.every(([x, , z]) => aligned(x, z))) faces.push(verts);
  }
  return faces;
}

it("caps a cliff end beside open water and leaves the mitre open where two cliffs meet", () => {
  const openEnd = HEX[1];
  const capped = onRay(
    getCoastModel("cliff", 1 << 0, undefined, 1 << 1).parts[0].mesh.positions,
    openEnd,
  );
  expect(
    capped.some((verts) => Math.max(...verts.map(([, y]) => y)) > 0.05),
  ).toBe(true);
  const joined = onRay(
    getCoastModel("cliff", (1 << 0) | (1 << 1)).parts[0].mesh.positions,
    openEnd,
  );
  expect(joined).toHaveLength(0);
});

it("closes both exposed cliff ends from the submerged foot to the first ridge", () => {
  const { positions, normals } = getCoastModel("cliff", 1).parts[0].mesh;
  for (const [corner, neighbor, otherEnd] of [
    [0, 5, 1],
    [1, 2, 0],
  ]) {
    const [cx, cz] = HEX[corner],
      [nx, nz] = HEX[neighbor];
    const onEnd = (x: number, z: number) =>
      Math.abs((x - cx) * (nz - cz) - (z - cz) * (nx - cx)) < 1e-6;
    // The strip supplies the first two profile points on this shared tile edge.
    const profile: number[][] = [];
    for (let i = 0; i < positions.length; i += 3) {
      const [x, y, z] = positions.slice(i, i + 3);
      if (onEnd(x, z)) profile.push([x, y, z]);
    }
    const foot = profile.find(([, y]) => y === 0)!;
    const distance = ([x, , z]: number[]) =>
      Math.hypot(x - foot[0], z - foot[2]);
    const ridge = profile
      .filter(([, y]) => y > 0)
      .sort((a, b) => distance(a) - distance(b))[0];
    const expected = [
      key([foot[0], Math.min(...profile.map(([, y]) => y)), foot[2]]),
      key(foot),
      key(ridge),
    ].sort();
    const faces = [];
    for (let i = 0; i < positions.length; i += 9) {
      const actual = [0, 3, 6]
        .map((j) => key(Array.from(positions.slice(i + j, i + j + 3))))
        .sort();
      if (actual.every((v, j) => v === expected[j])) faces.push(i);
    }
    expect(faces).toHaveLength(1);
    const i = faces[0];
    expect(
      normals[i] * (cx - HEX[otherEnd][0]) +
        normals[i + 2] * (cz - HEX[otherEnd][1]),
    ).toBeGreaterThan(0);
  }
});
