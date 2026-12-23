import { WATERSHED_LEVEL_OFFSETS } from "./WaterSurface";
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

describe.each(["beach", "strand"] as CoastStyle[])("%s trims", (style) => {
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
});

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

it.each(["beach", "strand"] as const)(
  "ends a %s on the corner's bisector beside a river mouth, clear of the channel",
  (style) => {
    // Edge 5 is the mouth: open water, but untrimmed.
    const mouth = getCoastModel(style, 1 << 0, 1 << 5);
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

it("joins beaches across climate boundaries without a raised corner", () => {
  const [dq, dr] = HEX_NEIGHBORS[1];
  const [start, end] = [HEX[1], HEX[2]];
  const dry = onLine(
    getCoastModel("beach", 1 << 0, 0, "dry"),
    tilePosition3D({ q: 0, r: 0 }),
    start,
    end,
  );
  const lush = onLine(
    getCoastModel("beach", 1 << 5, 0, "lush"),
    tilePosition3D({ q: dq, r: dr }),
    start,
    end,
  );
  expect(dry.size).toBe(6);
  expect([...dry].sort()).toEqual([...lush].sort());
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

it("narrows the beach for wide facility pads and sea cable landings", () => {
  expect(coastStyle(0)).toBe("beach");
  expect(coastStyle(0.65)).toBe("beach");
  expect(coastStyle(0.8)).toBe("strand");
  expect(coastStyle(0, true)).toBe("strand");
  expect(getCoastModel("beach", 5)).toBe(getCoastModel("beach", 5));
  expect(getCoastModel("beach", 5, 0, "dry")).not.toBe(
    getCoastModel("beach", 5),
  );
});

test.each([0, 1, 2, 3, 4, 5])(
  "connects freshwater to a seaward plume on face %i",
  (edge) => {
    const face = 1 << edge;
    const [ax, az] = HEX[edge];
    const [bx, bz] = HEX[(edge + 1) % 6];
    const ordinary = getCoastModel("beach", 0, face);
    expect(ordinary.parts.some((part) => part.material === "water")).toBe(
      false,
    );
    for (let variant = 0; variant < 4; variant++) {
      const delta = getCoastModel("beach", 0, face, "temperate", face, variant);
      const plume = delta.parts.find((part) => part.material === "water")!;
      const { positions } = plume.mesh;
      const distance = (i: number) =>
        positions[i] * (ax + bx) + positions[i + 2] * (az + bz);
      expect(
        positions.some(
          (_, i) =>
            i % 3 === 0 &&
            distance(i) < 0.5 &&
            positions[i + 1] < WATERSHED_LEVEL_OFFSETS[0],
        ),
      ).toBe(true);
      expect(
        positions.some(
          (_, i) => i % 3 === 0 && distance(i) > 0.6 && positions[i + 1] > 0,
        ),
      ).toBe(true);
    }
  },
);

it("turns every delta bank and bar face upward, down to the bar tips", () => {
  for (let edge = 0; edge < 6; edge++)
    for (let variant = 0; variant < 4; variant++) {
      const face = 1 << edge;
      const { positions, normals } = getCoastModel(
        "beach",
        0,
        face,
        "temperate",
        face,
        variant,
      ).parts[0].mesh;
      let downward = 0;
      for (let i = 0; i < positions.length; i += 9) {
        const [ax, , az, bx, , bz, cx, , cz] = positions.slice(i, i + 9);
        const area = Math.abs(
          ((bz - az) * (cx - ax) - (bx - ax) * (cz - az)) / 2,
        );
        if (area > 1e-9 && normals[i + 1] < 0) downward++;
      }
      expect(downward).toBe(0);
    }
});
