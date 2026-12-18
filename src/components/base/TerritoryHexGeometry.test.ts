import {
  hexNearestTo,
  hexStepToward,
  hexWires,
  tileFootprintMask,
  waterPorts,
} from "./TerritoryHexGeometry";
const center = { id: "center", q: 0, r: 0, developed: true, owner: "you" };
const around = [
  [1, -1],
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [0, -1],
].map(([q, r], i) => ({ ...center, id: `neighbor-${i}`, q, r }));
it.each(Array.from({ length: 64 }, (_, i) => i))(
  "connects every developed adjacency once for neighbor mask %i",
  (mask) => {
    const tiles = [
      center,
      ...around.map((tile, i) => ({ ...tile, developed: !!(mask & (1 << i)) })),
    ];
    const wires = hexWires(tiles, (tile) => tile.developed);
    const active = tiles.filter((tile) => tile.developed);
    const expectedPairs = active.flatMap((a, index) =>
      active
        .slice(index + 1)
        .filter(
          (b) =>
            Math.max(
              Math.abs(a.q - b.q),
              Math.abs(a.r - b.r),
              Math.abs(a.q + a.r - b.q - b.r),
            ) === 1,
        )
        .map((b) => [a, b]),
    );
    expect(wires).toHaveLength(expectedPairs.length);
    expect(new Set(wires.map((wire) => wire.id)).size).toBe(wires.length);
    expect(hexWires([...tiles].reverse(), (tile) => tile.developed)).toEqual(
      wires,
    );
    expect(wires.map(({ id }) => id).sort()).toEqual(
      expectedPairs
        .map((pair) =>
          pair
            .map(({ id }) => id)
            .sort()
            .join("|"),
        )
        .sort(),
    );
    expect(wires.every(({ kind }) => kind === "overhead")).toBe(true);
  },
);
it("uses a submerged cable across developed open water", () => {
  const [wire] = hexWires(
    [center, around[1]],
    () => true,
    undefined,
    (tile) => tile.id === around[1].id,
  );
  expect(wire.kind).toBe("submerged");
});
it("does not connect across a company boundary or to undeveloped land", () => {
  const other = { ...around[0], owner: "neighbor" };
  expect(
    hexWires(
      [center, other],
      () => true,
      (a, b) => a.owner === b.owner,
    ),
  ).toEqual([]);
  expect(hexWires([center, other], (tile) => tile.id === "center")).toEqual([]);
});
it("opens reciprocal ports where a river reaches a lake", () => {
  const river = { ...center, terrain: "river" };
  const next = { ...around[0], terrain: "river" };
  const lake = { ...around[1], terrain: "lake" };
  const terrain = new Map<string, string>([
    ["0,0", river.terrain],
    ["1,-1", next.terrain],
    ["1,0", lake.terrain],
  ]);
  expect(waterPorts(river, terrain)).toEqual([0, 1]);
  expect(waterPorts(lake, terrain)).toEqual([4, 5]);
});
const ring = new Set(["0,0", ...around.map(({ q, r }) => `${q},${r}`)]);
it.each([
  [
    { x: 1, y: 0 },
    { q: 1, r: 0 },
  ],
  [
    { x: 0, y: 1 },
    { q: 0, r: 1 },
  ],
  [
    { x: -1, y: 0 },
    { q: -1, r: 0 },
  ],
  [
    { x: 0.707, y: -0.707 },
    { q: 1, r: -1 },
  ],
  // Straight up sits on the bearing tie; the hex neighbor order breaks it deterministically.
  [
    { x: 0, y: -1 },
    { q: 1, r: -1 },
  ],
])("steps one hex along the best bearing for %p", (direction, expected) => {
  expect(hexStepToward({ q: 0, r: 0 }, ring, direction)).toEqual(expected);
});
it("refuses to step across a board gap or against a dead end", () => {
  const open = new Set(["0,0", "1,0", "-1,0"]);
  // Both remaining neighbors point away from the requested direction.
  expect(hexStepToward({ q: 0, r: 0 }, open, { x: 0, y: 1 })).toBeUndefined();
  const dead = new Set(["0,0", "-1,0"]);
  expect(hexStepToward({ q: 0, r: 0 }, dead, { x: 1, y: 0 })).toBeUndefined();
});
it("finds the board hex nearest a map point", () => {
  const tiles = [
    { q: 0, r: 0 },
    { q: 1, r: 0 },
    { q: 0, r: 3 },
  ];
  expect(hexNearestTo({ x: 100, y: 0 }, tiles)).toEqual({ q: 1, r: 0 });
  expect(hexNearestTo({ x: 0, y: 200 }, tiles)).toEqual({ q: 0, r: 3 });
  expect(hexNearestTo({ x: 0, y: 0 }, [])).toBeUndefined();
});

it("opens a river across the exposed board edge and keeps inland headwaters contained", () => {
  const terrain = new Map<string, string>(
    around.map(({ q, r }) => [`${q},${r}`, "plains"]),
  );
  terrain.set("0,0", "river");
  terrain.set("1,-1", "river");
  const river = { ...center, terrain: "river" };
  expect(waterPorts(river, terrain)).toEqual([0]);
  terrain.delete("-1,1");
  expect(waterPorts(river, terrain)).toEqual([0, 3]);
});

it("masks the exact tile footprint with an inward-only feather", () => {
  const tiles = [center, ...around];
  const mask = tileFootprintMask(tiles, {
    left: -200,
    top: -200,
    right: 200,
    bottom: 200,
  });
  expect(mask).toMatch(/^url\("data:image\/svg\+xml,/);
  const svg = decodeURIComponent(mask.slice(mask.indexOf(",") + 1, -2));
  // One subpath per tile: the mask is the union of the tiles' hex faces, not
  // the rectangle around them. Count the subpaths inside the path's own data so
  // filter primitive names (which may contain an M) cannot inflate the count.
  const faceData = svg.match(/ d="([^"]*)"/)?.[1] ?? "";
  expect((faceData.match(/M/g) ?? []).length).toBe(tiles.length);
  expect((faceData.match(/Z/g) ?? []).length).toBe(tiles.length);
  expect(svg).toContain('viewBox="-200 -200 400 400"');
  // The feather is an erode-then-blur fade: the erode pulls the 50% crossing inside
  // the footprint and the alpha transfer after the blur keeps the fade on the tiles,
  // so nothing lands on the void around the tiles - including the notches between
  // them, where two neighboring edges would otherwise overlap their blur tails.
  const erode = svg.indexOf("feMorphology");
  const blur = svg.indexOf("feGaussianBlur");
  const transfer = svg.indexOf("feComponentTransfer");
  expect(erode).toBeGreaterThan(-1);
  expect(blur).toBeGreaterThan(-1);
  expect(transfer).toBeGreaterThan(-1);
  // The primitives must run in erode -> blur -> transfer order to shape an
  // inward-only ramp; any other order lets the blur tails reach the void.
  expect(erode).toBeLessThan(blur);
  expect(blur).toBeLessThan(transfer);
  expect(svg).toContain('<feMorphology operator="erode" radius="9"/>');
  expect(svg).toContain('<feFuncA type="linear" slope="2" intercept="-1"/>');
});
