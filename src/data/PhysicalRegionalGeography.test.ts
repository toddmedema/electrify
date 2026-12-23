import catalogue from "../../public/data/weather/index.json";
import {
  CURRENT_REGIONAL_MAP_VERSION,
  getRegionalGeography,
  regionalHexes,
} from "./RegionalGeography";
import {
  nearestRegionalHex,
  regionalProjection,
  sharedRegionalProjection,
} from "./RegionalProjection";
import { HEX_NEIGHBORS } from "../helpers/HexNeighbors";
import { waterPorts } from "../components/base/TerritoryHexGeometry";
import { waterwayFlow } from "../components/base/territory-3d/WaterwayFlow";
import type { LocationType } from "../Types";
import type { TerritoryTileDefinition } from "./TerritoryTiles";
import { physicalWater } from "./PhysicalWater";
import { catalogueWaterCoverage } from "./PhysicalSoloWater";
import { createDataCenterScenario } from "../helpers/DataCenterScenario";
import { regionalMapViews, regionalProjectSites } from "../helpers/RegionalMap";
import { createGame } from "../testing/Simulator";
import { getSimLocation } from "../testing/SimData";

const cities: Record<string, LocationType> = catalogue.cities;
const geography = (id: string) =>
  getRegionalGeography(
    cities[id],
    2025,
    999,
    undefined,
    CURRENT_REGIONAL_MAP_VERSION,
  );

it.each([
  ["SF", 3, -4, "ocean"],
  ["Sacramento", 4, -2, "lake"],
  ["Sacramento", -8, 9, "hills"],
  ["Sacramento", 2, 0, "river"],
  ["Tegucigalpa", 0, 0, "river"],
  ["Managua", 3, 6, "lake"],
  ["BuenosAires", 7, 0, "ocean"],
  ["Detroit", 0, 6, "lake"],
  ["Cleveland", 3, -6, "lake"],
  ["Cleveland", 0, 1, "river"],
  ["Cairo", -2, 8, "hills"],
  ["Berlin", 0, 0, "river"],
  ["Prague", 2, -4, "river"],
  ["Prague", 5, 7, "plains"],
  ["Gothenburg", 8, -10, "lake"],
  ["Guangzhou", 1, 7, "ocean"],
  ["HongKong", -3, -3, "ocean"],
  ["Wellington", 4, -1, "lake"],
  ["Wellington", 1, 0, "river"],
  ["Christchurch", -3, 3, "lake"],
] as const)("%s retains its physical %s,%s terrain", (id, q, r, expected) => {
  expect(geography(id).terrainAt({ q, r })).toBe(expected);
});

test.each([100, 117])(
  "scenario %i has one continuous delta channel from the Bay to the two rivers",
  (scenarioId) => {
    const game = createGame({ scenarioId, seed: 931 });
    const map = getRegionalGeography(
      game.location,
      game.startingYear,
      game.scenarioId,
      undefined,
      game.regionalMapVersion,
    );
    const delta = [
      [{ q: 3, r: -4 }, "ocean"],
      [{ q: 3, r: -3 }, "river"],
      [{ q: 4, r: -4 }, "river"],
      [{ q: 4, r: -3 }, "river"],
      [{ q: 5, r: -4 }, "river"],
      [{ q: 6, r: -4 }, "river"],
      [{ q: 7, r: -4 }, "river"],
      [{ q: 8, r: -4 }, "river"],
    ] as const;
    const fork = delta[delta.length - 1][0];
    const assertPort = (
      a: { q: number; r: number },
      b: { q: number; r: number },
    ) => {
      const edge = HEX_NEIGHBORS.findIndex(
        ([dq, dr]) => a.q + dq === b.q && a.r + dr === b.r,
      );
      expect(edge).toBeGreaterThanOrEqual(0);
      expect((map.waterMaskAt?.(a) ?? 0) & (1 << edge)).not.toBe(0);
      expect((map.waterMaskAt?.(b) ?? 0) & (1 << ((edge + 3) % 6))).not.toBe(0);
    };
    expect(delta.map(([cell]) => map.terrainAt(cell))).toEqual(
      delta.map(([, terrain]) => terrain),
    );
    for (let i = 1; i < delta.length; i++)
      assertPort(delta[i - 1][0], delta[i][0]);
    for (const branch of [
      [fork, { q: 9, r: -5 }, { q: 10, r: -5 }, { q: 11, r: -6 }],
      [fork, { q: 8, r: -3 }, { q: 9, r: -3 }, { q: 10, r: -3 }],
    ]) {
      expect(branch.map(map.terrainAt)).toEqual(branch.map(() => "river"));
      for (let i = 1; i < branch.length; i++)
        assertPort(branch[i - 1], branch[i]);
    }
    // The three arms only touch through the junction. Tidal channels do not
    // become freshwater dam sites or offshore plots.
    expect(map.waterMaskAt!(fork)).toBe(0b010101);
    for (const [cell] of delta.slice(1))
      expect(map.passageOnlyAt!(cell)).toBe(true);
    const board = regionalMapViews(game);
    for (const [cell] of delta.slice(1, 4)) {
      const live = board.find(
        ({ tile }) => tile.q === cell.q && tile.r === cell.r,
      );
      expect(live?.tile).toMatchObject({
        terrain: "river",
        passageOnly: true,
        waterMask: map.waterMaskAt!(cell),
        siteKind: "general",
      });
    }
    const tiles = board.map(({ tile }) => tile);
    const topology = new Map(
      tiles.map((tile) => [`${tile.q},${tile.r}`, tile.terrain]),
    );
    const flow = waterwayFlow(tiles, topology, board);
    // The rendered current must run through all three reclassified cells,
    // not end at the first hex that used to be ocean.
    for (let i = 1; i <= 3; i++) {
      const [cell] = delta[i];
      const [outlet] = delta[i - 1];
      const edge = HEX_NEIGHBORS.findIndex(
        ([dq, dr]) => cell.q + dq === outlet.q && cell.r + dr === outlet.r,
      );
      expect(flow.direction.get(`${cell.q},${cell.r}`)).toBe(edge);
    }
    const live = board.find(
      ({ tile }) => tile.q === fork.q && tile.r === fork.r,
    );
    expect(live?.tile).toMatchObject({
      terrain: "river",
      waterMask: 0b010101,
    });
  },
);

// Surveyed faces in the packed atlas, including junctions and seaward exits.
it.each([
  ["Baltimore", 10, -2, 0b001001],
  ["Belem", -15, 2, 0b001001],
  ["Brisbane", 1, 0, 0b100001],
  ["Chittagong", 1, 0, 0b001001],
  ["Chittagong", -11, -5, 0b010001],
  ["Chittagong", -8, -9, 0b010100],
  ["Dhaka", -14, 18, 0b111000],
  ["Dhaka", -6, 16, 0b010001],
  ["Dhaka", -2, 6, 0b000101],
  ["Dhaka", -2, 8, 0b001010],
  ["Dhaka", -1, 7, 0b110100],
  ["Dhaka", -4, 10, 0b001001],
  ["Dhaka", -4, 13, 0b011000],
  ["Edinburgh", -6, 13, 0b010011],
  ["Edinburgh", 4, -6, 0b010010],
  ["Georgetown", 0, 0, 0b001001],
  ["Guangzhou", 2, 1, 0b000101],
  ["Guangzhou", 4, 0, 0b011000],
  ["Guangzhou", -5, 9, 0b001100],
  ["Guayaquil", 2, -2, 0b000110],
  ["Hanoi", 9, 1, 0b111000],
  ["HoChiMinhCity", -9, 9, 0b100100],
  ["HoChiMinhCity", -8, 11, 0b100100],
  ["HoChiMinhCity", -1, 4, 0b001001],
  ["HoChiMinhCity", -13, 12, 0b110000],
  ["Hobart", 0, -2, 0b001100],
  ["Hobart", 0, -1, 0b100100],
  ["HongKong", -9, 0, 0b010101],
  ["HongKong", -2, -9, 0b100001],
  ["Kolkata", -6, 4, 0b100100],
  ["Kolkata", 13, 5, 0b101100],
  ["Kolkata", -5, 5, 0b010010],
  ["Kolkata", -5, 6, 0b000101],
  ["Kolkata", -6, 7, 0b000110],
  ["Kolkata", 7, 9, 0b100010],
  ["London", 5, 0, 0b110000],
  ["Manchester", 12, -3, 0b011010],
  ["Manchester", 14, -3, 0b010010],
  ["NewYork", -16, 11, 0b010010],
  ["NewYork", 3, -4, 0b101000],
  ["Porto", 0, 0, 0b010010],
  ["Riga", 0, -1, 0b100100],
  ["Shanghai", -5, -10, 0b010001],
  ["Shanghai", 4, -7, 0b010100],
  ["Shanghai", -2, -10, 0b100010],
  ["Shenzhen", -9, 0, 0b100100],
  ["Shenzhen", -3, -7, 0b001010],
  ["Taipei", -1, -1, 0b000011],
  ["Yangon", 0, 1, 0b100001],
  ["Yangon", 12, 6, 0b001001],
  ["Yangon", 14, 4, 0b001010],
] as const)(
  "%s keeps the tidal channel at %i,%i and its surveyed faces",
  (id, q, r, mask) => {
    const map = geography(id);
    const cell = { q, r };
    expect(map.terrainAt(cell)).toBe("river");
    expect(map.passageOnlyAt?.(cell)).toBe(true);
    expect(map.waterMaskAt?.(cell)).toBe(mask);
    for (const [edge, [dq, dr]] of HEX_NEIGHBORS.entries()) {
      if (!(mask & (1 << edge))) continue;
      const next = { q: q + dq, r: r + dr };
      expect((map.waterMaskAt?.(next) ?? 0) & (1 << ((edge + 3) % 6))).not.toBe(
        0,
      );
    }
  },
);

it.each([
  [
    "Sacramento",
    [-5, 6],
    [
      [-6, 6],
      [-4, 5],
    ],
  ],
  [
    "Sacramento",
    [-6, 7],
    [
      [-6, 6],
      [-7, 7],
    ],
  ],
  [
    "Philadelphia",
    [-1, 1],
    [
      [-2, 1],
      [0, 1],
    ],
  ],
  [
    "Seoul",
    [-1, -3],
    [
      [0, -4],
      [-2, -2],
      [-2, -3],
    ],
  ],
  [
    "Seville",
    [-5, 6],
    [
      [-6, 6],
      [-4, 5],
    ],
  ],
] as const)(
  "%s maps %j as a continuous tidal river, not open sea",
  (id, [q, r], neighbors) => {
    const map = geography(id);
    const cell = { q, r };
    expect(map.terrainAt(cell)).toBe("river");
    expect(map.passageOnlyAt?.(cell)).toBe(true);
    for (const [nextQ, nextR] of neighbors) {
      const other = { q: nextQ, r: nextR };
      expect(map.terrainAt(other)).toBe("river");
      const edge = HEX_NEIGHBORS.findIndex(
        ([dq, dr]) => q + dq === other.q && r + dr === other.r,
      );
      expect(edge).toBeGreaterThanOrEqual(0);
      expect((map.waterMaskAt?.(cell) ?? 0) & (1 << edge)).not.toBe(0);
      expect(
        (map.waterMaskAt?.(other) ?? 0) & (1 << ((edge + 3) % 6)),
      ).not.toBe(0);
    }
    const plot = openingBoard(id).find(
      ({ tile }) => tile.q === q && tile.r === r,
    );
    expect(plot?.tile).toMatchObject({
      terrain: "river",
      passageOnly: true,
      siteKind: "general",
    });
  },
);

test("separate San Francisco river reaches leave at least one tile between them", () => {
  const map = geography("SF");
  const key = ({ q, r }: { q: number; r: number }) => `${q}:${r}`;
  const rivers = new Map(
    regionalHexes(19)
      .filter((cell) => map.terrainAt(cell) === "river")
      .map((cell) => [key(cell), cell]),
  );
  const channel = new Map<string, string>();
  for (const [id, cell] of rivers) {
    if (channel.has(id)) continue;
    const pending = [cell];
    channel.set(id, id);
    for (const current of pending) {
      for (const [edge, [dq, dr]] of HEX_NEIGHBORS.entries()) {
        if (!((map.waterMaskAt?.(current) ?? 0) & (1 << edge))) continue;
        const nextId = key({ q: current.q + dq, r: current.r + dr });
        const next = rivers.get(nextId);
        if (!next || channel.has(nextId)) continue;
        channel.set(nextId, id);
        pending.push(next);
      }
    }
  }
  const abutting = [...rivers].flatMap(([id, { q, r }]) =>
    HEX_NEIGHBORS.flatMap(([dq, dr]) => {
      const neighbor = key({ q: q + dq, r: r + dr });
      return rivers.has(neighbor) && channel.get(id) !== channel.get(neighbor)
        ? [`${id} / ${neighbor}`]
        : [];
    }),
  );
  expect(abutting).toEqual([]);
});

test.each([
  [1999, "Karnataka Electricity Board"],
  [2000, "Karnataka Power Transmission Corporation"],
  [2002, "Bangalore Electricity Supply Company"],
])("Bengaluru uses its %i distribution utility", (year, utility) => {
  const map = getRegionalGeography(
    cities.Bengaluru,
    year,
    999,
    undefined,
    CURRENT_REGIONAL_MAP_VERSION,
  );
  expect(map.utility).toBe(utility);
});

test("Tegucigalpa's mountain opening contains the Choluteca without an inland ocean", () => {
  const map = geography("Tegucigalpa");
  expect(regionalHexes(5).map(map.terrainAt)).not.toContain("ocean");
  expect(map.urbanRiverAt({ q: 0, r: 0 })).toBe(true);
});

test("Sacramento's lower tidal Delta reaches the Bay through river, not offshore plots", () => {
  const map = geography("Sacramento");
  const path = [
    { q: -11, r: 7 },
    { q: -10, r: 7 },
    { q: -9, r: 7 },
    { q: -8, r: 6 },
    { q: -8, r: 7 },
  ];
  expect(path.map(map.terrainAt)).toEqual([
    "ocean",
    "river",
    "river",
    "river",
    "river",
  ]);
  expect(path.slice(1).every(map.passageOnlyAt!)).toBe(true);
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const edge = HEX_NEIGHBORS.findIndex(
      ([dq, dr]) => a.q + dq === b.q && a.r + dr === b.r,
    );
    expect(edge).toBeGreaterThanOrEqual(0);
    expect(map.waterMaskAt!(a)! & (1 << edge)).not.toBe(0);
    expect(map.waterMaskAt!(b)! & (1 << ((edge + 3) % 6))).not.toBe(0);
  }
});

test("physical water edges are reciprocal through the Sacramento and American channels", () => {
  const map = geography("Sacramento");
  const cells = regionalHexes(9);
  expect(map.waterMaskAt?.({ q: 2, r: 0 })).toBeGreaterThan(0);
  for (const { q, r } of cells) {
    const source = map.waterMaskAt?.({ q, r }) ?? 0;
    const surface = map.terrainAt({ q, r });
    if (!["river", "lake", "ocean"].includes(surface)) continue;
    for (const [edge, [dq, dr]] of HEX_NEIGHBORS.entries()) {
      if (!(source & (1 << edge))) continue;
      expect(
        map.waterMaskAt!({ q: q + dq, r: r + dr })! & (1 << ((edge + 3) % 6)),
      ).toBeGreaterThan(0);
    }
  }
});

test("mapped ports leave unrelated adjacent freshwater closed", () => {
  const river = { terrain: "river", q: 0, r: 0, waterMask: 1 << 1 } as const;
  const lake = { terrain: "lake", q: 1, r: 0, waterMask: 1 << 4 } as const;
  const isolated = { terrain: "lake", q: 1, r: 1, waterMask: 0 } as const;
  const tiles = [river, lake, isolated].map(
    (tile): TerritoryTileDefinition => ({
      ...tile,
      id: `frontier:${tile.q}:${tile.r}`,
      territoryId: "champlain",
      siteKind: "hydro",
      maxPeakW: 0,
    }),
  );
  const topology = new Map(
    tiles.map(({ q, r, terrain }) => [`${q},${r}`, terrain]),
  );
  expect(waterPorts(tiles[0], topology)).toEqual([1]);
  expect(waterPorts(tiles[1], topology)).toEqual([4]);
  expect(waterPorts(tiles[2], topology)).toEqual([]);
  const flow = waterwayFlow(tiles, topology, []);
  expect(flow.direction.get("1,1")).toBeUndefined();
});

test("the shared lattice centers a roster spanning the date line", () => {
  const west = { lat: -16.8, long: 179.8 };
  const east = { lat: -16.85, long: -179.8 };
  const projection = sharedRegionalProjection([west, east], 3);
  expect(projection.tileKm).toBe(10);
  const a = nearestRegionalHex(projection.project(west));
  const b = nearestRegionalHex(projection.project(east));
  expect(a.q).toBeLessThan(b.q);
  expect(Math.abs(projection.coordinates({ q: 0, r: 0 }).long)).toBeCloseTo(
    180,
  );
  expect(projection.project(projection.coordinates(a)).q).toBeCloseTo(a.q);
  expect(projection.project(projection.coordinates(b)).r).toBeCloseTo(b.r);
});

function connectedPhysicalWater(
  city: string,
  start: readonly [number, number],
  marine: boolean,
  map = geography(city),
) {
  const key = ({ q, r }: { q: number; r: number }) => `${q}:${r}`;
  const board = new Map(regionalHexes(12).map((cell) => [key(cell), cell]));
  const first = board.get(`${start[0]}:${start[1]}`)!;
  const reached = new Set([first]);
  for (const cell of reached) {
    for (const [edge, [dq, dr]] of HEX_NEIGHBORS.entries()) {
      const next = board.get(key({ q: cell.q + dq, r: cell.r + dr }));
      if (!next || reached.has(next)) continue;
      const surface = map.terrainAt(next);
      if (
        marine
          ? surface === "ocean"
          : ["river", "lake", "ocean"].includes(surface) &&
            ((map.waterMaskAt?.(cell) ?? 0) & (1 << edge)) !== 0 &&
            ((map.waterMaskAt?.(next) ?? 0) & (1 << ((edge + 3) % 6))) !== 0
      )
        reached.add(next);
    }
  }
  return [...reached];
}

test("the Xian connectivity proof rejects a missing reciprocal face", () => {
  const map = geography("Xian");
  const reached = connectedPhysicalWater("Xian", [2, -2], false, {
    ...map,
    waterMaskAt: (cell) => {
      const mask = map.waterMaskAt?.(cell);
      if (cell.q === 2 && cell.r === -2) return (mask ?? 0) & (1 << 2);
      return cell.q === 2 && cell.r === -1 ? (mask ?? 0) & ~(1 << 5) : mask;
    },
  });
  expect(reached).not.toContainEqual({ q: 2, r: -1 });
});

test("Montreal opens the mapped lake face to its neighboring river", () => {
  const map = geography("Montreal");
  const lake = { q: 0, r: 1 };
  const topology = new Map(
    regionalHexes(2).map((cell) => [
      `${cell.q},${cell.r}`,
      map.terrainAt(cell),
    ]),
  );
  expect(topology.get("-1,1")).toBe("river");
  expect(
    waterPorts(
      {
        ...lake,
        terrain: map.terrainAt(lake),
        waterMask: map.waterMaskAt?.(lake),
      },
      topology,
    ),
  ).toContain(4);
});

test.each([
  ["turns back", 1, false],
  ["crosses the face", 2, true],
])(
  "opens a source vertex only for a real crossing: %s",
  (_case, finalDelta, open) => {
    const sample = physicalWater(
      regionalProjection({ long: 0.5, lat: 0 }, 111.195 / 4),
      2,
      {
        scale: 8,
        buckets: {
          "0,0": Buffer.from([1, 2, 1, 3, 8, 0, 2, 0, finalDelta, 0]).toString(
            "base64",
          ),
        },
      },
    );
    expect(Boolean((sample({ q: 0, r: 0 })?.mask ?? 0) & (1 << 1))).toBe(open);
    expect(Boolean((sample({ q: 1, r: 0 })?.mask ?? 0) & (1 << 4))).toBe(open);
  },
);

test("sibling atlas buckets keep a true crossing at their shared cut", () => {
  const sample = physicalWater(
    regionalProjection({ long: 0.875, lat: 0 }, 111.195 / 4),
    2,
    {
      scale: 8,
      buckets: {
        "0,0": Buffer.from([1, 2, 7, 2, 14, 0, 2, 0]).toString("base64"),
        "1,0": Buffer.from([1, 2, 7, 2, 0, 0, 4, 0]).toString("base64"),
      },
    },
  );
  expect(sample({ q: 0, r: 0 })?.mask).toBe(1 << 1);
  expect(sample({ q: 1, r: 0 })?.mask).toBe(1 << 4);
});

it.each([
  ["Nagoya", [-3, 2], [-2, 0], true],
  ["Asuncion", [-1, 2], [-2, 4], false],
] as const)(
  "%s retains a connected physical river from %j to %j",
  (city, from, to, estuary) => {
    const reached = connectedPhysicalWater(city, from, false);
    expect(reached.some(({ q, r }) => q === to[0] && r === to[1])).toBe(true);
    expect(
      !estuary || reached.map(geography(city).terrainAt).includes("ocean"),
    ).toBe(true);
  },
);

test("the Lower Elbe joins the tidal estuary west of Hamburg", () => {
  const map = geography("Hamburg");
  const inland = connectedPhysicalWater("Hamburg", [0, 0], false);
  expect(inland.some(({ q, r }) => q === -1 && r === 0)).toBe(true);
  const from = map.terrainAt({ q: -1, r: 0 });
  const to = map.terrainAt({ q: -2, r: 0 });
  const tidal = connectedPhysicalWater(
    "Hamburg",
    [-1, 0],
    from === "ocean" && to === "ocean",
  );
  expect(tidal.some(({ q, r }) => q === -2 && r === 0)).toBe(true);
  expect(tidal.map(map.terrainAt)).toContain("ocean");
  expect(map.terrainAt({ q: -1, r: -1 })).not.toBe("ocean");
});

it.each([
  ["Istanbul", [-1, 1], [4, -4], [-1, -1]],
  ["Reykjavik", [1, -2], [3, -3], [3, -2]],
] as const)(
  "%s connects the documented marine passage and preserves its shore",
  (city, from, to, shore) => {
    const reached = connectedPhysicalWater(city, from, true);
    expect(reached.some(({ q, r }) => q === to[0] && r === to[1])).toBe(true);
    expect(reached.some(({ q, r }) => q === shore[0] && r === shore[1])).toBe(
      false,
    );
  },
);

test("the Caspian supports offshore water without turning Charvak into marine water", () => {
  expect(geography("Baku").terrainAt({ q: 3, r: 3 })).toBe("ocean");
  expect(geography("Baku").terrainAt({ q: -2, r: 0 })).not.toBe("ocean");
  expect(geography("Tashkent").terrainAt({ q: 9, r: -4 })).toBe("lake");
});

const sampleProjection = regionalProjection({ lat: 0.5, long: 0.5 });
const sampleScale = 500;

function sampledBucket(
  lines: readonly (readonly (readonly [number, number])[])[],
  junction: readonly number[] = [],
  coast = false,
  lake?: readonly (readonly [number, number])[],
  kind = 2,
  junctionAt = { q: 0, r: 0 },
) {
  const scale = sampleScale;
  const projection = sampleProjection;
  const bytes = [coast ? 0 : 1];
  const append = (value: number) => {
    while (value >= 128) {
      bytes.push((value & 127) | 128);
      value >>= 7;
    }
    bytes.push(value);
  };
  const delta = (value: number) =>
    append(value < 0 ? -2 * value - 1 : 2 * value);
  const path = (points: readonly (readonly [number, number])[]) => {
    append(points.length);
    let lastLong = 0;
    let lastLat = 0;
    for (const [long, lat] of points) {
      const x = Math.round(long * scale);
      const y = Math.round(lat * scale);
      delta(x - lastLong);
      delta(y - lastLat);
      lastLong = x;
      lastLat = y;
    }
  };
  if (coast) {
    bytes.push(0, 0);
    path([
      [0, 0],
      [0.63, 0],
      [0.63, 1],
      [0, 1],
    ]);
  }
  if (lake) {
    bytes.push(1, 1, 0);
    path(lake);
  }
  for (const [index, line] of lines.entries()) {
    bytes.push(kind, index + 1);
    path(
      line.map(([q, r]) => {
        const { long, lat } = projection.coordinates({ q, r });
        return [long, lat];
      }),
    );
  }
  if (junction.length) {
    bytes.push(7, junction.length, ...junction);
    const { long, lat } = projection.coordinates(junctionAt);
    delta(Math.round(long * scale));
    delta(Math.round(lat * scale));
  }
  return Buffer.from(bytes).toString("base64");
}

function sampledSource(...args: Parameters<typeof sampledBucket>) {
  return physicalWater(sampleProjection, 3, {
    scale: sampleScale,
    buckets: { "0,0": sampledBucket(...args) },
  });
}

test("crossings on different reaches connect only at a shared source junction", () => {
  const joined = sampledSource(
    [
      [
        [-2, 0],
        [0, 0],
      ],
      [
        [0, 0],
        [0, 2],
      ],
    ],
    [1, 2],
  );
  expect(joined({ q: 0, r: 0 })).toMatchObject({
    terrain: "river",
    mask: (1 << 4) | (1 << 2),
  });
  expect(joined({ q: 0, r: 1 })!.mask & (1 << 5)).toBeGreaterThan(0);

  const unrelated = sampledSource([
    [
      [-2, 0],
      [2, 0],
    ],
    [
      [0, -2],
      [0, 2],
    ],
  ]);
  expect(unrelated({ q: 0, r: 0 })).toMatchObject({
    terrain: "river",
    mask: (1 << 4) | (1 << 1),
  });
});

test("the source river crosses the shoreline face into open sea", () => {
  const sample = sampledSource(
    [
      [
        [-2, 0],
        [2, 0],
      ],
    ],
    [],
    true,
  );
  expect(sample({ q: 1, r: 0 })).toMatchObject({
    terrain: "river",
    mask: (1 << 4) | (1 << 1),
  });
  expect(sample({ q: 2, r: 0 })).toMatchObject({
    terrain: "ocean",
    mask: 1 << 4,
  });
});

function openingBoard(id: string) {
  const location = getSimLocation(id)!;
  const scenario = createDataCenterScenario(location, 2025, 5e6);
  return regionalMapViews(
    createGame({ scenarioId: scenario.id, scenario, seed: 931 }),
  );
}

test("Istanbul keeps a developed city on the marine passage and offers only real ocean for offshore wind", () => {
  const board = openingBoard("Istanbul");
  const hub = board.find(({ tile }) => tile.city)!;
  expect(hub).toMatchObject({
    developed: true,
    tile: { terrain: "ocean", passageOnly: true },
  });
  const passage = board.find(({ tile }) => !tile.city && tile.passageOnly)!;
  expect(passage.tile).toMatchObject({ terrain: "ocean", siteKind: "general" });
  const offers = regionalProjectSites(board, {
    name: "Offshore Wind",
    fuel: "Offshore Wind",
  });
  expect(offers.length).toBeGreaterThan(0);
  expect(offers.some((tile) => tile.passageOnly)).toBe(false);
});

test("Cleveland keeps its developed hub and the Cuyahoga opening into Lake Erie", () => {
  const board = openingBoard("Cleveland");
  const hub = board.find(({ tile }) => tile.city)!;
  const mouth = board.find(({ tile }) => tile.q === 0 && tile.r === 1)!.tile;
  const topology = new Map(
    board.map(({ tile }) => [`${tile.q},${tile.r}`, tile.terrain]),
  );
  expect(hub).toMatchObject({
    developed: true,
    reserved: true,
    tile: { terrain: "lake", q: 0, r: 0 },
  });
  expect(waterPorts(mouth, topology)).toContain(5);
  expect(waterPorts(hub.tile, topology)).toContain(2);
  expect(
    regionalProjectSites(board, { name: "Hydro", fuel: "Hydro" }),
  ).not.toContainEqual(hub.tile);
});

test("Baku can build offshore on open Caspian water", () => {
  const offers = regionalProjectSites(openingBoard("Baku"), {
    name: "Offshore Wind",
    fuel: "Offshore Wind",
  });
  expect(offers.length).toBeGreaterThan(0);
  expect(offers.every(({ terrain }) => terrain === "ocean")).toBe(true);
});

it.each(["LA", "Denver"])(
  "%s marks lake plots added for the inherited fleet",
  (city) => {
    const map = geography(city);
    const overlays = openingBoard(city).filter(
      ({ tile }) =>
        tile.terrain === "lake" &&
        !["lake", "river"].includes(map.terrainAt(tile)),
    );
    expect(overlays.length).toBeGreaterThan(0);
    for (const { tile } of overlays)
      expect(tile).toMatchObject({ schematicResource: true, waterMask: 0 });
  },
);

it.each([
  ["Kabul", [0, 0], [0, 1], "river"],
  ["Medan", [0, 0], [2, -3], "ocean"],
  ["DarEsSalaam", [-1, 1], [1, 0], "ocean"],
  ["Fortaleza", [0, 1], [1, 0], "ocean"],
  ["LA", [0, 0], [-1, 3], "river"],
  ["Hyderabad", [0, 0], [1, 0], "river"],
  ["Davao", [1, 1], [1, 2], "ocean"],
  ["Tashkent", [9, -4], [8, -4], "river"],
] as const)(
  "%s follows the surveyed water from %j across to %j",
  (city, from, to, surface) => {
    const reached = connectedPhysicalWater(city, from, false).find(
      ({ q, r }) => q === to[0] && r === to[1],
    );
    expect(reached).toBeDefined();
    expect(geography(city).terrainAt(reached!)).toBe(surface);
  },
);

test("the shared sampler classifies the Caspian polygon as marine", () => {
  const shared = physicalWater(regionalProjection(cities.Baku), 5);
  expect(shared({ q: 3, r: 3 })?.terrain).toBe("ocean");
});

it.each([
  ["Bangkok", [0, 0], [-1, 3], true],
  ["Paris", [-1, 0], [0, 1], false],
  ["Xian", [2, -2], [2, -1], false],
  ["Vilnius", [-1, 0], [-1, -1], false],
  ["Geneva", [-1, 0], [1, -1], false],
  ["ChiangMai", [0, 0], [-3, 4], false],
  ["Lhasa", [-4, 3], [-6, 4], false],
] as const)(
  "%s preserves the surveyed river across %j and %j",
  (city, from, to, estuary) => {
    const reached = connectedPhysicalWater(city, from, false);
    expect(reached.some(({ q, r }) => q === to[0] && r === to[1])).toBe(true);
    expect(
      !estuary || reached.map(geography(city).terrainAt).includes("ocean"),
    ).toBe(true);
  },
);

test("Kuwait's inland desert stays dry across the 30-degree bucket edge", () => {
  const { terrainAt } = geography("KuwaitCity");
  expect(
    Array.from(
      { length: 6 },
      (_, index) => terrainAt({ q: index - 3, r: -8 }) === "ocean",
    ),
  ).toEqual([false, false, false, false, false, false]);
  expect(terrainAt({ q: 0, r: -7 })).not.toBe("ocean");
  expect(terrainAt({ q: 0, r: -9 })).not.toBe("ocean");
  // The Khor al-Zubair inlet remains marine on both sides of the bucket edge.
  expect(terrainAt({ q: 4, r: -8 })).toBe("ocean");
  expect(terrainAt({ q: 4, r: -6 })).toBe("ocean");
});

test("Colombo keeps the mapped coastal outlet and a developed city", () => {
  const reached = connectedPhysicalWater("Colombo", [1, -1], false);
  expect(reached.some(({ q, r }) => q === 0 && r === 0)).toBe(true);
  const board = openingBoard("Colombo");
  const hub = board.find(({ tile }) => tile.city)!;
  expect(hub).toMatchObject({
    developed: true,
    tile: { terrain: "ocean", passageOnly: true },
  });
  expect(
    board.filter(({ buildSite, tile }) => buildSite && tile.terrain !== "city")
      .length,
  ).toBeGreaterThanOrEqual(2);
  const river = board.find(({ tile }) => tile.q === 1 && tile.r === -1)!.tile;
  const topology = new Map(
    board.map(({ tile }) => [`${tile.q},${tile.r}`, tile.terrain]),
  );
  expect(waterPorts(river, topology)).toContain(3);
  expect(waterPorts(hub.tile, topology)).toContain(0);
  for (const project of [
    { name: "Offshore Wind", fuel: "Offshore Wind" },
    { name: "Hydro", fuel: "Hydro" },
  ] as const) {
    expect(
      regionalProjectSites(board, project).some(({ id }) => id === hub.tile.id),
    ).toBe(false);
  }
});

test("Oslo's inner fjord joins the outer water through the Drøbak narrows", () => {
  const reached = connectedPhysicalWater("Oslo", [-1, 1], true);
  expect(reached.some(({ q, r }) => q === -4 && r === 6)).toBe(true);
  expect(geography("Oslo").terrainAt({ q: -2, r: 4 })).not.toBe("ocean");
  expect(geography("Oslo").terrainAt({ q: -2, r: 5 })).not.toBe("ocean");
});

it.each([
  ["Ouagadougou", 6, -3],
  ["PortoAlegre", -1, 1],
  ["Jaipur", -7, 0],
] as const)("%s retains the documented water body at %i,%i", (city, q, r) => {
  expect(geography(city).terrainAt({ q, r })).toBe("lake");
});

test("a longer coherent channel takes both contested cells without joining their crossings", () => {
  const sample = sampledSource([
    [
      [0, -1.5],
      [0, 1.5],
    ],
    [
      [1, -1.5],
      [1, 1.5],
    ],
    [
      [-3, 0],
      [3, 0],
    ],
  ]);
  const straight = (1 << 1) | (1 << 4);
  expect(sample({ q: 0, r: 0 })?.mask).toBe(straight);
  expect(sample({ q: 1, r: 0 })?.mask).toBe(straight);
});

test("a real source node joins all three surveyed arms in its own cell", () => {
  const sample = sampledSource(
    [
      [
        [-2, 0],
        [0, 0],
      ],
      [
        [0, 0],
        [2, 0],
      ],
      [
        [0, 0],
        [0, 2],
      ],
    ],
    [1, 2, 3],
  );
  expect(sample({ q: 0, r: 0 })?.mask).toBe((1 << 1) | (1 << 2) | (1 << 4));
  expect(sample({ q: 0, r: 1 })?.mask).toBeGreaterThan(0);
});

test("Sambhar appears as a seasonal basin outside the freshwater and offshore project inventories", () => {
  const board = openingBoard("Jaipur");
  const basin = board.find(({ tile }) => tile.seasonalLake)!;
  expect(basin.tile).toMatchObject({ terrain: "lake", siteKind: "general" });
  for (const project of [
    { name: "Hydro", fuel: "Hydro" },
    { name: "Offshore Wind", fuel: "Offshore Wind" },
  ] as const) {
    expect(
      regionalProjectSites(board, project).some(
        ({ seasonalLake }) => seasonalLake,
      ),
    ).toBe(false);
  }
});

it.each([
  ["Melbourne", [-1, 0], [7, -1]],
  ["Medellin", [-1, 1], [2, -2]],
  ["Kigali", [2, -2], [-1, 0]],
  ["Sapporo", [0, 0], [1, -1]],
  ["Yerevan", [-1, 1], [-2, 3]],
] as const)(
  "%s follows the newly mapped river from %j to %j",
  (city, from, to) => {
    const reached = connectedPhysicalWater(city, from, false);
    expect(reached.some(({ q, r }) => q === to[0] && r === to[1])).toBe(true);
  },
);

test("the Karaj and Jajrud retain separate surveyed corridors around Tehran", () => {
  const map = geography("Tehran");
  expect(map.terrainAt({ q: -1, r: -3 })).toBe("river");
  expect(map.terrainAt({ q: 3, r: -1 })).toBe("river");
  expect(
    connectedPhysicalWater("Tehran", [-1, -3], false).some(
      ({ q, r }) => q === 3 && r === -1,
    ),
  ).toBe(false);
});

test("Toyohira and the lower Ishikari reach the surveyed marine opening", () => {
  const reached = connectedPhysicalWater("Sapporo", [0, 0], false);
  expect(reached.map(geography("Sapporo").terrainAt)).toContain("ocean");
});

test("tidal channels around Ho Chi Minh City keep surveyed passage without flooding Cần Giờ", () => {
  const map = geography("HoChiMinhCity");
  for (const cell of [
    { q: 0, r: 2 },
    { q: 0, r: 4 },
    { q: 0, r: 5 },
  ]) {
    expect(map.terrainAt(cell)).toBe("river");
    expect(map.waterMaskAt?.(cell)).toBeGreaterThan(0);
    expect(map.passageOnlyAt?.(cell)).toBe(true);
  }
  expect(map.terrainAt({ q: 1, r: 4 })).not.toBe("ocean");
  expect(map.terrainAt({ q: 1, r: 5 })).toBe("ocean");
  const opening = openingBoard("HoChiMinhCity");
  expect(
    opening.find(({ tile }) => tile.q === 0 && tile.r === 2)?.tile,
  ).toMatchObject({ terrain: "river", passageOnly: true });
  expect(
    regionalProjectSites(opening, { name: "Hydro", fuel: "Hydro" }).some(
      ({ id }) => id === "frontier:0:2",
    ),
  ).toBe(false);
});

test("Queenstown retains a playable city and reciprocal Wakatipu faces at the mapped hub", () => {
  const board = openingBoard("Queenstown");
  const hub = board.find(({ tile }) => tile.city)!;
  expect(hub).toMatchObject({
    developed: true,
    // The mapped Shotover approach adds the northeast port to the three Wakatipu ports.
    tile: { terrain: "lake", waterMask: 15 },
  });
  expect(
    board.filter(({ buildSite }) => buildSite).length,
  ).toBeGreaterThanOrEqual(2);
  expect(connectedPhysicalWater("Queenstown", [-1, 1], false)).toContainEqual({
    q: 1,
    r: 0,
  });
  for (const [edge, [dq, dr]] of HEX_NEIGHBORS.entries()) {
    if (!((hub.tile.waterMask ?? 0) & (1 << edge))) continue;
    const other = board.find(
      ({ tile }) => tile.q === dq && tile.r === dr,
    )!.tile;
    expect((other.waterMask ?? 0) & (1 << ((edge + 3) % 6))).toBeGreaterThan(0);
  }
  expect(
    regionalProjectSites(board, { name: "Hydro", fuel: "Hydro" }).some(
      ({ id }) => id === hub.tile.id,
    ),
  ).toBe(false);
});

it.each([
  ["Cordoba", [0, 0], [1, 0]],
  ["Pune", [-1, 1], [0, 0]],
  ["Jakarta", [-1, 2], [0, 0]],
  ["Lyon", [0, -1], [0, 0]],
  ["Manaus", [0, 0], [1, 0]],
] as const)(
  "%s keeps its surveyed river between %j and %j",
  (city, from, to) => {
    expect(
      connectedPhysicalWater(city, from, false).some(
        ({ q, r }) => q === to[0] && r === to[1],
      ),
    ).toBe(true);
  },
);

test("the surveyed lagoon outlet retains its visible and draining Atlantic face", () => {
  const tile = {
    id: "frontier:0:0",
    territoryId: "champlain",
    q: 0,
    r: 0,
    terrain: "lake",
    siteKind: "hydro",
    maxPeakW: 0,
    waterMask: 1 << 1,
  } as const;
  const topology = new Map([
    ["0,0", "lake"],
    ["1,0", "ocean"],
  ] as const);
  expect(waterPorts(tile, topology)).toEqual([1]);
  expect(waterwayFlow([tile], topology, []).direction.get("0,0")).toBe(1);
});

it.each([
  ["Brisbane", [0, 0], [2, -1]],
  ["Riga", [0, 0], [0, -2]],
  ["Georgetown", [-1, 1], [1, -1]],
  ["Porto", [1, 1], [-1, 0]],
  ["Tokyo", [0, 1], [0, 3]],
  ["Tokyo", [2, 0], [1, 1]],
  ["Lagos", [0, 1], [-1, 2]],
  ["Guayaquil", [0, 2], [0, 1]],
] as const)(
  "%s keeps a surveyed channel from %j to marine water at %j",
  (city, from, [q, r]) => {
    const reached = connectedPhysicalWater(city, from, false);
    expect(reached).toContainEqual({ q, r });
    expect(geography(city).terrainAt({ q, r })).toBe("ocean");
  },
);

it.each(["Porto", "Georgetown"])(
  "%s opens with a developed river city and no tidal power site",
  (id) => {
    const board = openingBoard(id);
    expect(board.find(({ tile }) => tile.city)).toMatchObject({
      developed: true,
      tile: { q: 0, r: 0, terrain: "river", passageOnly: true },
    });
    for (const fuel of ["Hydro", "Offshore Wind"] as const) {
      expect(
        regionalProjectSites(board, { name: fuel, fuel }).some(
          ({ q, r }) => q === 0 && r === 0,
        ),
      ).toBe(false);
    }
  },
);

test("Guayaquil's upper Guayas estuary is visibly continuous past Isla Santay", () => {
  const sample = geography("Guayaquil");
  expect(sample.terrainAt({ q: 0, r: 0 })).toBe("ocean");
  expect(sample.terrainAt({ q: 0, r: 1 })).toBe("ocean");
  expect(sample.terrainAt({ q: 1, r: 0 })).not.toBe("ocean");
});

test("Montréal's fluvial St. Lawrence is freshwater even near the islands", () => {
  const map = geography("Montreal");
  const path = connectedPhysicalWater("Montreal", [-1, 1], false);
  for (const cell of [
    { q: -1, r: 1 },
    { q: 1, r: -1 },
    { q: 5, r: -5 },
  ]) {
    expect(map.terrainAt(cell)).toBe("river");
    expect(path).toContainEqual(cell);
  }
  expect(
    regionalProjectSites(openingBoard("Montreal"), {
      name: "Offshore Wind",
      fuel: "Offshore Wind",
    }),
  ).toHaveLength(0);
  const estuary = physicalWater(
    regionalProjection({ lat: 48.61, long: -68.82 }),
    1,
  );
  expect(estuary({ q: 0, r: 0 })?.terrain).toBe("ocean");
});

test("lake edges require water on the finite shared face", () => {
  const lakeWithBridge = (north: number) =>
    sampledSource([], [], false, [
      [0.485, 0.53],
      [0.516, 0.53],
      [0.516, north],
      [0.57, north],
      [0.57, 0.53],
      [0.604, 0.53],
      [0.604, 0.45],
      [0.485, 0.45],
    ]);
  const left = { q: 0, r: 0 };
  const right = { q: 1, r: 0 };
  const aroundTheCorner = lakeWithBridge(0.47);
  expect(aroundTheCorner(left)?.terrain).toBe("lake");
  expect(aroundTheCorner(right)?.terrain).toBe("lake");
  expect((aroundTheCorner(left)?.mask ?? 0) & (1 << 1)).toBe(0);
  const acrossTheFace = lakeWithBridge(0.48);
  expect((acrossTheFace(left)?.mask ?? 0) & (1 << 1)).toBe(1 << 1);
  expect((acrossTheFace(right)?.mask ?? 0) & (1 << 4)).toBe(1 << 4);
});

test("a shared lake needs interior on both sides of a clipped bucket seam", () => {
  // Place the face between (0,0) and (1,0) exactly on longitude 1.
  const halfStep = sampleProjection.coordinates({ q: 0.5, r: 0 }).long - 0.5;
  const ports = (
    westEnd: number,
    contactStart: number,
    westNorth = 0.53,
    shift = 0,
  ) => {
    const projection = regionalProjection({
      lat: 0.5,
      long: 1 - halfStep + shift,
    });
    const water = physicalWater(projection, 1, {
      scale: sampleScale,
      buckets: {
        "0,0": sampledBucket([], [], false, [
          [0.94, 0.47],
          [westEnd, 0.47],
          [westEnd, westNorth],
          [0.94, westNorth],
        ]),
        // Same lake ID. Coordinates are relative to the eastern bucket.
        "1,0": sampledBucket([], [], false, [
          [0, contactStart],
          [0.02, contactStart],
          [0.02, 0.47],
          [0.06, 0.47],
          [0.06, 0.53],
          [0, 0.53],
        ]),
      },
    });
    const west = water({ q: 0, r: 0 });
    const east = water({ q: 1, r: 0 });
    expect(west?.terrain).toBe("lake");
    expect(east?.terrain).toBe("lake");
    return [(west?.mask ?? 0) & (1 << 1), (east?.mask ?? 0) & (1 << 4)];
  };

  expect(ports(1, 0.52)).toEqual([1 << 1, 1 << 4]);
  expect(ports(0.98, 0.52)).toEqual([0, 0]);
  expect(ports(0.98, 0.49)).toEqual([0, 0]);
  // The face lies in the east bucket while its west probe still samples the
  // western shore. Only the narrow overlap from 0.520 to 0.522 is open.
  expect(ports(1, 0.52, 0.522, 1e-10)).toEqual([1 << 1, 1 << 4]);
  expect(ports(1, 0.52, 0.52, 1e-10)).toEqual([0, 0]);
});

test("the Kampong Ayer channel reaches Brunei Bay without offering freshwater hydro", () => {
  const map = geography("BandarSeriBegawan");
  const hub = { q: 0, r: 0 };
  expect(map.terrainAt(hub)).toBe("river");
  expect(map.passageOnlyAt?.(hub)).toBe(true);
  expect(
    connectedPhysicalWater("BandarSeriBegawan", [-1, 1], false),
  ).toContainEqual({ q: 1, r: 0 });
});

test("the Arkavathy runs through the T.G. Halli reservoir reach", () => {
  const map = geography("Bengaluru");
  expect(map.terrainAt({ q: -3, r: 0 })).toBe("river");
  expect(connectedPhysicalWater("Bengaluru", [-3, 0], false)).toContainEqual({
    q: -3,
    r: 1,
  });
});

test("the lower Jordan reaches the Dead Sea", () => {
  const mouth = { q: -6, r: 3 };
  expect(geography("Amman").terrainAt(mouth)).toBe("lake");
  expect(connectedPhysicalWater("Amman", [-3, -2], false)).toContainEqual(
    mouth,
  );
});

test("a shifted shared lattice preserves the Lagos lagoon outlet and Cần Giờ siting", () => {
  const shifted = (city: string, tileKm: number) => {
    const { lat, long } = cities[city];
    const projection = regionalProjection(
      {
        lat: lat + 0.005,
        long: long + 0.005,
      },
      tileKm,
    );
    return physicalWater(
      projection,
      10,
      undefined,
      catalogueWaterCoverage(projection, 10),
    );
  };
  const lagos = shifted("Lagos", 11);
  expect(lagos({ q: 0, r: 1 })).toMatchObject({ terrain: "lake", mask: 43 });
  expect(lagos({ q: -1, r: 2 })).toMatchObject({ terrain: "ocean", mask: 1 });
  const saigon = shifted("HoChiMinhCity", 10);
  expect(saigon({ q: 0, r: 2 })).toMatchObject({
    terrain: "river",
    mask: 3,
    passageOnly: true,
  });
  expect(saigon({ q: -1, r: 4 })).toMatchObject({
    terrain: "river",
    mask: 0b001001,
    passageOnly: true,
  });
  expect(saigon({ q: 1, r: 5 })).toMatchObject({ terrain: "ocean" });
});

test("the Zarqa stays mapped from Al-Sukhna through King Talal", () => {
  const dam = { q: 0, r: -3 };
  expect(geography("Amman").terrainAt(dam)).toBe("river");
  expect(connectedPhysicalWater("Amman", [2, -2], false)).toContainEqual(dam);
});

test("a surveyed marine approach retains its reciprocal ports in open water", () => {
  const approach = sampledSource(
    [
      [
        [2, 0],
        [3, 0],
      ],
    ],
    [],
    true,
    undefined,
    4,
  );
  expect(approach({ q: 2, r: 0 })).toMatchObject({ terrain: "ocean", mask: 2 });
  expect(approach({ q: 3, r: 0 })).toMatchObject({
    terrain: "ocean",
    mask: 16,
  });
  expect(approach({ q: 2, r: 1 })).toMatchObject({ terrain: "ocean", mask: 0 });
});

it.each([
  ["Kathmandu", [1, 0], [-1, 1]],
  ["Bogota", [-1, 0], [-3, 2]],
  ["Taipei", [-1, -1], [-1, -2]],
  ["Kyiv", [1, -3], [1, -2]],
] as const)(
  "%s preserves the surveyed water route between %j and %j",
  (city, from, [q, r]) => {
    expect(connectedPhysicalWater(city, from, false)).toContainEqual({ q, r });
  },
);

test("the charted Kilindini approach runs from Port Reitz past Mombasa's city hub", () => {
  const route = connectedPhysicalWater("Mombasa", [-1, 0], false);
  expect(route).toContainEqual({ q: 0, r: 0 });
  expect(route).toContainEqual({ q: 0, r: 1 });
  expect(geography("Mombasa").terrainAt({ q: 0, r: 1 })).toBe("ocean");
  const board = openingBoard("Mombasa");
  expect(board.find(({ tile }) => tile.city)).toMatchObject({
    developed: true,
    tile: { terrain: "ocean", passageOnly: true },
  });
  expect(
    board.filter(({ buildSite }) => buildSite).length,
  ).toBeGreaterThanOrEqual(2);
  expect(openingBoard("Male").find(({ tile }) => tile.city)?.tile.terrain).toBe(
    "city",
  );
});

test("the Johor Strait arms stay distinct at the Causeway", () => {
  const east = connectedPhysicalWater("Singapore", [0, -1], false);
  expect(east).toContainEqual({ q: 2, r: -1 });
  const west = connectedPhysicalWater("Singapore", [-1, -1], false);
  expect(west).toContainEqual({ q: -2, r: 0 });
  expect(east).not.toContainEqual({ q: -1, r: -1 });
  expect(west).not.toContainEqual({ q: 0, r: -1 });

  const { lat, long } = cities.Singapore;
  const projection = regionalProjection(
    { lat: lat + 0.005, long: long + 0.005 },
    13,
  );
  const shifted = physicalWater(
    projection,
    9,
    undefined,
    catalogueWaterCoverage(projection, 9),
  );
  expect(shifted({ q: 0, r: -1 })).toMatchObject({ mask: 0 });
  expect(shifted({ q: 0, r: -1 })?.terrain).toBeUndefined();
  expect(shifted({ q: -1, r: -1 })).toMatchObject({
    terrain: "ocean",
    mask: 4,
  });
  expect(shifted({ q: 1, r: -1 })).toMatchObject({
    terrain: "ocean",
    mask: 34,
  });
});

test("Canberra's developed city retains the lake and its Molonglo outlet", () => {
  const board = openingBoard("Canberra");
  expect(board.find(({ tile }) => tile.city)).toMatchObject({
    developed: true,
    tile: { terrain: "lake" },
  });
  expect(connectedPhysicalWater("Canberra", [0, 0], false)).toContainEqual({
    q: -1,
    r: 0,
  });
});

test("two channels sharing a face retain both approaches to their observed next-cell confluence", () => {
  const lines = [
    [
      [-2, 0],
      [0, 0],
      [1, 0],
      [2, 0],
    ],
    [
      [0, -2],
      [0, -0.2],
      [1, 0],
    ],
  ] as const;
  const cell = { q: 0, r: 0 };
  const westAndEast = (1 << 4) | (1 << 1);
  const north = 1 << 5;
  const disconnected = sampledSource(lines);
  expect(disconnected(cell)?.mask).toBe(westAndEast);
  const joined = sampledSource(lines, [1, 2], false, undefined, 2, {
    q: 1,
    r: 0,
  });
  expect(joined(cell)?.mask).toBe(westAndEast | north);
});

it.each([
  ["KualaLumpur", [0, 0], [-6, 2]],
  ["Fukuoka", [-2, 4], [-4, 6]],
  ["Shanghai", [1, -2], [2, -2]],
  ["Novosibirsk", [0, 0], [0, 3]],
  ["PhnomPenh", [0, -1], [0, 0]],
  ["Hanoi", [0, 1], [1, -1]],
  ["Suva", [1, -2], [1, 0]],
  ["Adelaide", [0, 0], [-1, 0]],
] as const)(
  "%s retains its mapped route from %j to %j",
  (city, from, [q, r]) => {
    expect(connectedPhysicalWater(city, from, false)).toContainEqual({ q, r });
  },
);

test("the White Nile and Blue Nile join the main Nile north of Khartoum", () => {
  const branch = connectedPhysicalWater("Khartoum", [-1, 0], false);
  expect(branch).toContainEqual({ q: 1, r: 0 });
  expect(branch).toContainEqual({ q: 0, r: -2 });
});

test("Manila keeps the Pasig to both receiving waters and the Marikina arm", () => {
  const path = connectedPhysicalWater("Manila", [0, 0], false);
  expect(path).toContainEqual({ q: -1, r: 0 });
  expect(path).toContainEqual({ q: 1, r: 1 });
  expect(path).toContainEqual({ q: 2, r: -1 });
});

test("Chennai retains separate urban rivers, restricted Pulicat water and Sriharikota land", () => {
  const map = geography("Chennai");
  const cooum = { q: 0, r: 0 };
  const adyar = { q: -2, r: 1 };
  expect(map.terrainAt(cooum)).toBe("river");
  expect(map.terrainAt(adyar)).toBe("river");
  const route = connectedPhysicalWater("Chennai", [-2, 1], false);
  expect(route).toContainEqual({ q: 0, r: 1 });
  expect(route).not.toContainEqual(cooum);
  const pulicat = { q: 2, r: -6 };
  expect(map.terrainAt(pulicat)).toBe("lake");
  expect(map.seasonalLakeAt?.(pulicat)).toBe(true);
  expect(map.terrainAt({ q: 3, r: -7 })).not.toMatch(/^(lake|ocean|river)$/);
  expect(map.terrainAt({ q: 4, r: -8 })).toBe("ocean");
});

it.each([
  ["SanDiego", 1, -1, "San Diego River in Mission Valley"],
  ["Dallas", 3, 0, "East Fork Trinity below Lake Ray Hubbard"],
  ["Manassas", 1, -1, "Bull Run near Manassas Park"],
  ["Manassas", 0, 1, "the Bull Run and Occoquan junction"],
  ["Columbus", 1, -2, "the Olentangy at Worthington"],
  ["Columbus", 2, -1, "Big Walnut Creek at Gahanna"],
  ["Indianapolis", -1, 0, "Eagle Creek at 10th Street"],
  ["BurlingtonVT", -2, 4, "lower Otter Creek at Vergennes"],
  ["Memphis", 2, -1, "the Wolf River northeast of Memphis"],
  ["KansasCity", -1, 2, "the urban Blue River corridor"],
  ["Perth", 0, 1, "the Canning River near Kent Street Weir"],
  ["Ankara", -2, 0, "the west Ankara Çayı"],
  ["Havana", -1, 1, "the middle Almendares"],
  ["Manchester", -1, 0, "the Irwell and Ship Canal corridor"],
  ["Johannesburg", 1, -2, "the Jukskei near the Lone Hill gauge"],
  ["Ulaanbaatar", 0, 0, "the Tuul at the city gauge"],
  ["Lima", 4, -1, "the upstream Rímac near Chosica"],
] as const)("audited city %s at %s,%s shows %s", (id, q, r, _reach) => {
  const map = geography(id);
  expect(map.terrainAt({ q, r })).toBe("river");
  expect(map.waterMaskAt?.({ q, r })).toBeGreaterThan(0);
});

it.each([
  ["PIT", [1, 1], [0, 0], "Monongahela into the Ohio at the Point"],
  ["Phoenix", [5, -3], [4, -1], "middle and lower Verde"],
  ["SanAntonio", [0, 1], [0, 2], "lower urban San Antonio River"],
  ["RutlandVT", [0, -1], [0, -2], "Otter Creek from Pittsford to Brandon"],
  [
    "WhiteRiverJunctionVT",
    [0, -1],
    [0, -2],
    "the White River tributary corridor",
  ],
  ["Boston", [-1, 0], [-2, 1], "the Charles through Watertown and Waltham"],
  ["Damascus", [0, 0], [-1, -1], "the Barada through Ghouta and Damascus"],
  ["Recife", [0, 0], [-1, 0], "the Capibaribe from the city to port"],
  ["Harare", [-3, 1], [-4, 0], "the Manyame links between its reservoirs"],
] as const)(
  "audited city %s links %j to %j along %s",
  (id, start, [q, r], _reach) => {
    expect(connectedPhysicalWater(id, start, false)).toContainEqual({ q, r });
  },
);

it.each([
  ["Cancun", 0, 1, "Laguna Nichupté"],
  ["PortAuPrince", 3, 0, "Lake Azuei"],
  ["PortAuPrince", 6, 1, "Lake Enriquillo"],
] as const)(
  "audited city %s at %s,%s excludes freshwater projects on %s",
  (id, q, r, _reach) => {
    const map = geography(id);
    expect(map.terrainAt({ q, r })).toBe("lake");
    expect(map.seasonalLakeAt?.({ q, r })).toBe(true);
  },
);

it.each([
  ["SantoDomingo", 0, -1, "the Isabela north of Santo Domingo"],
  ["SantoDomingo", 2, -2, "the upper Ozama corridor"],
  ["PortAuPrince", 1, 0, "the Rivière Grise through Cul-de-Sac"],
  ["Kingston", -1, -1, "the Rio Cobre corridor"],
  ["GuatemalaCity", 0, 0, "upper Las Vacas"],
  ["GuatemalaCity", -1, 2, "the Villalobos above Amatitlán"],
  ["SanSalvador", 1, -2, "Acelhuate at Guazapa"],
  ["Tegucigalpa", -1, 0, "Guacerique and Choluteca west arm"],
  ["SanJoseCR", 1, -1, "Virilla north of San José"],
  ["Quito", 0, 0, "the urban Machángara"],
  ["BuenosAires", -1, 1, "the Matanza–Riachuelo upstream corridor"],
  ["Cordoba", 3, 0, "the lower Suquía"],
  ["Mendoza", -2, 2, "the Mendoza River near Dique Cipolletti"],
  ["Edinburgh", -4, -2, "the Forth at Stirling"],
  ["Marseille", 2, 0, "the Huveaune at Aubagne"],
  ["Barcelona", 1, -2, "the Besòs north of Barcelona"],
  ["Seville", 1, 1, "the Guadaíra tributary"],
  ["Porto", 5, -1, "the Tâmega east of Porto"],
  ["Porto", 2, 3, "the Paiva south of the Douro"],
  ["Porto", 1, -1, "the Leça near Barreiros"],
  ["Rome", 1, 0, "the eastern Aniene"],
  ["Berlin", -1, -1, "the Havel north of Spandau"],
  ["Berlin", 1, 2, "the Dahme and Schmöckwitz corridor"],
  ["Munich", -1, 0, "the Würm in western Munich"],
  ["Hamburg", 1, -1, "the upper Alster"],
  ["Cologne", 2, -2, "the Wupper downstream of Wuppertal"],
  ["Vienna", -1, 0, "the Wienfluss at Hütteldorf"],
] as const)("catalogue reach %s at %s,%s shows %s", (id, q, r, _reach) => {
  const map = geography(id);
  expect(map.terrainAt({ q, r })).toBe("river");
  expect(map.waterMaskAt?.({ q, r })).toBeGreaterThan(0);
});

it.each([
  ["Caracas", [-1, 0], [1, 0], "Guaire through Caracas"],
  ["LaPaz", [0, -1], [0, 2], "Choqueyapu through La Paz"],
  ["Dublin", [-2, 0], [0, 0], "the Liffey from Leixlip to Dublin"],
  ["Madrid", [0, 0], [0, -1], "the city Manzanares"],
  ["Milan", [2, -2], [1, 0], "the Lambro between Monza and Milan"],
  ["Palermo", [-1, 1], [0, 0], "the Oreto through Palermo"],
  ["Munich", [-2, -1], [0, -2], "the Amper through Fürstenfeldbruck"],
  ["Hamburg", [1, 1], [3, 0], "the Bille through Bergedorf"],
  ["Cologne", [-2, -2], [-2, 0], "the Erft west of Cologne"],
  ["Cologne", [1, 2], [2, 2], "the lower Sieg"],
] as const)(
  "catalogue reach %s connects %j to %j along %s",
  (id, start, [q, r], _reach) => {
    expect(connectedPhysicalWater(id, start, false)).toContainEqual({ q, r });
  },
);

test("catalogue reach from central Oslofjord continues to the outer fairway", () => {
  expect(connectedPhysicalWater("Oslo", [-4, 6], true)).toContainEqual({
    q: -5,
    r: 8,
  });
});

test("Oslofjord carries reciprocal ports from the inner fjord to the outer fairway", () => {
  const map = geography("Oslo");
  let cell = { q: -1, r: 1 };
  for (const edge of [3, 2, 3, 2, 3, 2, 3]) {
    const [dq, dr] = HEX_NEIGHBORS[edge];
    const next = { q: cell.q + dq, r: cell.r + dr };
    const opposite = (edge + 3) % 6;
    expect(map.terrainAt(next)).toBe("ocean");
    expect((map.waterMaskAt?.(cell) ?? 0) & (1 << edge)).toBe(1 << edge);
    expect((map.waterMaskAt?.(next) ?? 0) & (1 << opposite)).toBe(
      1 << opposite,
    );
    cell = next;
  }
  expect(cell).toEqual({ q: -5, r: 8 });
});

test("catalogue reach at Étang de Berre keeps its brackish salinity", () => {
  const map = geography("Marseille");
  expect(map.terrainAt({ q: -1, r: -2 })).toBe("lake");
  expect(map.seasonalLakeAt?.({ q: -1, r: -2 })).toBe(true);
});

it.each([
  ["Helsinki", 1, -1, "the Vantaanjoki near the coast"],
  ["Krakow", 1, 2, "the Raba at Gdów"],
  ["Krakow", -1, 3, "the Raba upstream of Dobczyce Reservoir"],
  ["Bucharest", 1, -1, "the Colentina corridor"],
  ["Vilnius", 1, 0, "the Vilnia east of Vilnius"],
  ["Tallinn", 2, 0, "the Jägala east of Tallinn"],
  ["Beirut", 0, 2, "the lower Damour"],
  ["TelAviv", 0, 1, "the Ayalon south of Tel Aviv"],
  ["Tashkent", 2, 0, "the middle Chirchiq east of Tashkent"],
  ["Almaty", 0, 1, "the Almaty river near the mountain front"],
  ["Tunis", -2, 0, "the Medjerda west of Tunis"],
  ["Tunis", 1, -3, "the lower Medjerda near Utique"],
] as const)("atlas audit %s shows %s,%s on %s", (id, q, r, _reach) => {
  const map = geography(id);
  expect(map.terrainAt({ q, r })).toBe("river");
  expect(map.waterMaskAt?.({ q, r })).toBeGreaterThan(0);
});

it.each([
  ["Bucharest", [0, 0], [1, 1], "the Dâmbovița through Bucharest"],
  ["Sofia", [0, 1], [1, 0], "the upper Iskar near Pancharevo and Sofia"],
  ["Minsk", [0, 0], [1, 1], "the Svislach across Minsk"],
  ["Tallinn", [1, 0], [1, 3], "the Pirita from Tallinn into its upper basin"],
  ["Moscow", [1, -1], [2, -2], "the Yauza through Moscow"],
  ["Marrakesh", [0, -1], [-2, -1], "the Tensift north and west of Marrakesh"],
] as const)(
  "atlas audit %s links %j to %j along %s",
  (id, start, [q, r], _reach) => {
    expect(connectedPhysicalWater(id, start, false)).toContainEqual({ q, r });
  },
);

it.each([
  ["Tunis", -1, 1, "Sebkhet Sejoumi"],
  ["Amman", -5, 3, "the hypersaline Dead Sea"],
  ["Jerusalem", 2, 1, "the hypersaline Dead Sea"],
  ["Cairo", -9, 7, "saline Lake Qarun"],
  ["Istanbul", -2, 0, "Küçükçekmece Lagoon"],
] as const)(
  "atlas audit %s at %s,%s excludes freshwater builds on %s",
  (id, q, r, _reach) => {
    const map = geography(id);
    expect(map.terrainAt({ q, r })).toBe("lake");
    expect(map.seasonalLakeAt?.({ q, r })).toBe(true);
  },
);

it.each([
  ["Miami", 1, -1, "northern Biscayne Bay"],
  ["Miami", -5, 7, "Card Sound"],
] as const)(
  "atlas audit %s at %s,%s maps seawater in %s",
  (id, q, r, _reach) => {
    expect(geography(id).terrainAt({ q, r })).toBe("ocean");
  },
);

it.each([
  ["Manama", -2, 7, "the main Hawar island"],
  ["Naples", -4, 2, "Mount Epomeo on Ischia"],
] as const)("atlas audit %s keeps %s,%s as land at %s", (id, q, r, _reach) => {
  const map = geography(id);
  expect(map.terrainAt({ q, r })).toBe(map.landTerrainAt({ q, r }));
});

test("atlas audit Istanbul keeps the charted southern face open to Marmara", () => {
  expect(connectedPhysicalWater("Istanbul", [0, 0], false)).toContainEqual({
    q: -1,
    r: 1,
  });
});

it.each([
  ["Accra", -1, -1, "Densu upstream of Weija"],
  ["AddisAbaba", -1, 1, "the Little Akaki at Mekanissa"],
  ["Luanda", 4, -5, "the lower Dande near the coast"],
  ["Lusaka", 1, 1, "the Chalimbana east of Lusaka"],
  ["Maputo", -1, -1, "the Matola upstream of Maputo"],
  ["Chennai", -1, -2, "the Kosasthalaiyar northwest of Chennai"],
  ["Hyderabad", -2, 1, "the Esi below Himayat Sagar"],
  ["Lucknow", -2, 3, "the Sai south of Lucknow"],
  ["Karachi", 1, -1, "the Lyari inland of Karachi Harbour"],
  ["Osaka", 5, -3, "the Seta below Lake Biwa"],
  ["Fukuoka", -1, 1, "the Muromi west of Fukuoka"],
  ["Fukuoka", 1, 0, "the Tatara east of Hakata Bay"],
  ["Nagoya", 0, 1, "the Tenpaku southeast of Nagoya"],
  ["Shenzhen", 0, -1, "the Dasha north of Shenzhen"],
] as const)("surveyed reach %s at %s,%s shows %s", (id, q, r, _reach) => {
  const map = geography(id);
  expect(map.terrainAt({ q, r })).toBe("river");
  expect(map.waterMaskAt?.({ q, r })).toBeGreaterThan(0);
});

it.each([
  [
    "Lagos",
    [-6, 1],
    [-5, 1],
    "the Badagry channel through its inland corridor",
  ],
  ["Abuja", [-7, 3], [-9, 4], "the lower Gurara southwest of Abuja"],
  ["Kano", [-5, 7], [-5, 6], "the Kano River below Tiga Reservoir"],
  ["Accra", [0, 0], [0, -1], "the Odaw through Accra"],
  ["Ouagadougou", [2, -2], [3, 0], "the Massili past Loumbila Dam"],
  ["AddisAbaba", [0, 0], [-1, 3], "the Big Akaki around Addis Ababa"],
  ["Nairobi", [0, 0], [2, -1], "the Nairobi River through the city"],
  ["Mombasa", [-1, -1], [-2, -1], "the Mwache upstream of Port Reitz"],
  ["Kampala", [3, 0], [4, -1], "the Sezibwa near the falls and northward"],
  [
    "DarEsSalaam",
    [-4, -2],
    [-2, -4],
    "the lower Ruvu west of the Dar es Salaam coast",
  ],
  ["Kinshasa", [1, 0], [2, -1], "the Ndjili through Kinshasa"],
  ["Luanda", [3, -1], [3, 0], "the Bengo northeast of Luanda"],
  ["Lusaka", [4, -2], [5, 0], "the Chongwe east of Lusaka"],
  ["Durban", [-1, -1], [0, -1], "the uMngeni east of Inanda Reservoir"],
  ["Mumbai", [0, 0], [1, -1], "the Mithi between Mumbai and Vihar"],
  ["Lahore", [2, 0], [-1, 2], "the Hudiara from the border into Lahore"],
  ["Islamabad", [3, 0], [1, 2], "the Soan below Simly Dam"],
  ["Islamabad", [2, -1], [0, 1], "the Korang through Rawal"],
  ["Sapporo", [-1, 3], [1, 3], "the Chitose east of Lake Shikotsu"],
  ["Nagoya", [0, 0], [2, 0], "the Shōnai around Nagoya"],
  ["Seoul", [1, -1], [2, -2], "the Jungnang above its city confluence"],
  ["Busan", [0, 0], [1, -1], "the Suyeong through Busan"],
  ["Beijing", [4, -3], [5, -5], "the Chaobai below Miyun"],
  ["Shenzhen", [0, 0], [1, 0], "the Shenzhen River along the urban boundary"],
  ["Shenzhen", [-1, -3], [0, -3], "the western Maozhou corridor"],
] as const)(
  "surveyed reach %s links %j to %j along %s",
  (id, start, [q, r], _reach) => {
    expect(connectedPhysicalWater(id, start, false)).toContainEqual({ q, r });
  },
);

it.each([
  ["Baltimore", [0, 0], [1, 1], "the Patapsco approach and inner harbor"],
  [
    "NewOrleans",
    [4, -3],
    [5, -3],
    "the Rigolets between Pontchartrain and Lake Borgne",
  ],
] as const)(
  "surveyed reach %s keeps chart water between %j and %j along %s",
  (id, start, [q, r], _reach) => {
    expect(connectedPhysicalWater(id, start, false)).toContainEqual({ q, r });
  },
);

it.each([
  ["Lagos", 2, 0, "the brackish Lagos Lagoon"],
  ["Abidjan", -1, 1, "the brackish Ébrié Lagoon"],
  ["Mumbai", 1, 0, "estuarine Thane Creek"],
] as const)(
  "surveyed reach %s at %s,%s excludes freshwater builds on %s",
  (id, q, r, _reach) => {
    const map = geography(id);
    expect(map.terrainAt({ q, r })).toBe("lake");
    expect(map.seasonalLakeAt?.({ q, r })).toBe(true);
  },
);

it.each([["HNL", -1, 0, "the charted Pearl Harbor entrance"]] as const)(
  "surveyed reach %s at %s,%s maps seawater in %s",
  (id, q, r, _reach) => {
    expect(geography(id).terrainAt({ q, r })).toBe("ocean");
  },
);

it.each([["Maputo", 3, 1, "Inhaca Island"]] as const)(
  "surveyed reach %s keeps %s,%s as land at %s",
  (id, q, r, _reach) => {
    const map = geography(id);
    expect(map.terrainAt({ q, r })).toBe(map.landTerrainAt({ q, r }));
  },
);

test("surveyed reach on Lahore's Hudiara preserves drainage without hydro sites", () => {
  const map = geography("Lahore");
  expect(map.terrainAt({ q: 2, r: 0 })).toBe("river");
  expect(map.passageOnlyAt?.({ q: 2, r: 0 })).toBe(true);
});

it.each([
  ["Hanoi", -2, 1, "the Đáy drainage route"],
  ["Surabaya", 0, 1, "the Wonokromo east of Jagir"],
  ["Denpasar", 0, 0, "the Tukad Badung through Denpasar"],
  ["Medan", -1, 1, "the Babura through Medan"],
  ["Cebu", 1, -1, "the Butuanon near Mandaue"],
  ["Davao", -1, 2, "the Talomo southwest of Davao"],
  ["Davao", 0, 2, "the Matina and Talomo approaches to Davao Gulf"],
  ["Brisbane", -4, 2, "the Bremer at Ipswich"],
  ["Brisbane", -5, 0, "the Lockyer above its Brisbane River junction"],
  ["Queenstown", 1, -1, "the lower Shotover near Frankton"],
  ["Suva", 0, -2, "the Waidina near Nabukaluka"],
  ["Suva", 0, -1, "the Waimanu above Suva"],
  ["Georgetown", -8, 5, "the inland Essequibo at Bartica"],
] as const)("measured geography %s at %s,%s shows %s", (id, q, r, _reach) => {
  const map = geography(id);
  expect(map.terrainAt({ q, r })).toBe("river");
  expect(map.waterMaskAt?.({ q, r })).toBeGreaterThan(0);
});

it.each([
  ["Xian", [0, 2], [0, 1], "the Chan River southeast of Xi'an"],
  ["Harbin", [2, 0], [2, 4], "the Ashi east of Harbin"],
  [
    "Urumqi",
    [0, 0],
    [-4, 4],
    "the Ürümqi River from the city into its upper valley",
  ],
  ["Urumqi", [-1, 1], [-2, 2], "the Ürümqi upstream city corridor"],
  ["Taipei", [-3, 1], [-5, 3], "the Dahan above Taipei and near Shihmen"],
  ["Singapore", [4, -5], [4, -4], "the Johor River north of Singapore"],
  [
    "Surabaya",
    [-2, 1],
    [0, 0],
    "the Kalimas and Kali Surabaya through the city",
  ],
  ["Manila", [1, -2], [0, -2], "the Meycauayan above Manila Bay"],
  [
    "Adelaide",
    [-1, 2],
    [-2, 3],
    "the Onkaparinga through Clarendon and its gorge",
  ],
  [
    "Queenstown",
    [3, 0],
    [4, 0],
    "the Kawarau through its gorge below Lake Wakatipu",
  ],
  ["PortMoresby", [1, -1], [3, 0], "the Laloki from the lowlands toward Rouna"],
  ["Noumea", [1, -2], [2, -2], "the Dumbéa by Koé and its upstream dam"],
] as const)(
  "measured geography %s links %j to %j along %s",
  (id, start, [q, r], _reach) => {
    expect(connectedPhysicalWater(id, start, false)).toContainEqual({ q, r });
  },
);

it.each([
  [
    "Sydney",
    [1, -1],
    [0, 0],
    "Sydney Harbour through the Heads and under the Harbour Bridge",
  ],
  [
    "Sydney",
    [0, 0],
    [-1, 0],
    "the charted Parramatta River west of Sydney Harbour",
  ],
] as const)(
  "measured geography %s keeps chart water between %j and %j along %s",
  (id, start, [q, r], _reach) => {
    expect(connectedPhysicalWater(id, start, false)).toContainEqual({ q, r });
  },
);

it.each([
  ["Christchurch", -3, 3, "Te Waihora lake behind its coastal barrier"],
  ["Belem", -1, 0, "Guajará Bay south of Belém"],
  ["Belem", 0, -1, "the Guajará corridor north of Belém"],
  ["Belem", 1, -5, "the measured near-Mosqueiro estuarine reach"],
] as const)(
  "measured geography %s at %s,%s excludes freshwater builds on %s",
  (id, q, r, _reach) => {
    const map = geography(id);
    expect(map.terrainAt({ q, r })).toBe("lake");
    expect(map.seasonalLakeAt?.({ q, r })).toBe(true);
  },
);

it.each([
  [
    "Bogota",
    [-3, 2],
    [-10, 5],
    "the lower Bogotá through Tequendama toward the Magdalena",
  ],
  ["Calgary", [-1, 1], [-4, 1], "the Elbow through Glenmore and the foothills"],
  ["Medellin", [4, -3], [6, -4], "the Aburrá toward the Porce"],
  ["Bangkok", [7, 1], [4, 3], "the Bang Pakong across its lower river seam"],
  ["Papeete", [1, 1], [2, -1], "the Papenoo gauge and surveyed marine outlet"],
  [
    "Papeete",
    [-1, 1],
    [0, 1],
    "the Punaruu between its lower and upper valleys",
  ],
  ["Sydney", [-1, 0], [-1, -1], "the upper tidal Parramatta"],
  ["Chittagong", [1, 0], [2, -1], "the Karnaphuli port face"],
  ["Chittagong", [0, 1], [6, -2], "the Karnaphuli from the port to Kaptai"],
  ["Seoul", [-1, -1], [-2, -1], "the western Han through Seoul"],
  ["Seoul", [-1, -1], [1, 1], "the Han and Tancheon confluence"],
  ["Darwin", [0, -1], [0, 2], "the surveyed Beagle Gulf passage to Middle Arm"],
] as const)(
  "surveyed geography %s connects %j to %j through %s",
  (city, start, [q, r], _reach) => {
    expect(connectedPhysicalWater(city, start, false)).toContainEqual({ q, r });
  },
);

test("the Taravao isthmus stays dry between Tahiti's mountain peninsulas", () => {
  const map = geography("Papeete");
  expect(map.terrainAt({ q: 2, r: 2 })).toBe("hills");
  expect(map.landTerrainAt({ q: 0, r: 1 })).toBe("mountain");
  expect(map.terrainAt({ q: 2, r: -1 })).toBe("ocean");
  expect(connectedPhysicalWater("Papeete", [-1, 1], false)).not.toContainEqual({
    q: 2,
    r: -1,
  });
});

test("the Chittagong port correction keeps the north Halda branch connected to Kaptai", () => {
  const route = connectedPhysicalWater("Chittagong", [2, -4], false);
  expect(route).toContainEqual({ q: 6, r: -2 });
  expect(route).toContainEqual({ q: 0, r: 1 });
  expect(route).not.toContainEqual({ q: 0, r: 2 });
});

test("the corrected Han still reaches Paldang Lake and keeps the Jungnang branch", () => {
  const map = geography("Seoul");
  expect(map.terrainAt({ q: 3, r: 0 })).toBe("lake");
  expect(map.waterMaskAt?.({ q: 1, r: 1 })).toBe(24);
  expect(connectedPhysicalWater("Seoul", [-1, -1], false)).toContainEqual({
    q: 3,
    r: 0,
  });
  expect(connectedPhysicalWater("Seoul", [1, -1], false)).toContainEqual({
    q: 2,
    r: -2,
  });
});

test("the Darwin Harbour correction keeps the city and its separate freshwater reservoir", () => {
  const map = geography("Darwin");
  expect(map.terrainAt({ q: 0, r: 0 })).toBe("city");
  expect(map.terrainAt({ q: -1, r: 5 })).toBe("lake");
  expect(map.passageOnlyAt?.({ q: 0, r: 2 })).toBe(true);
  expect(connectedPhysicalWater("Darwin", [0, -1], false)).not.toContainEqual({
    q: -1,
    r: 5,
  });
});

test("Hobart keeps the developed city on the Derwent passage and freshwater farther inland", () => {
  const map = geography("Hobart");
  expect(connectedPhysicalWater("Hobart", [0, 2], false)).toContainEqual({
    q: 0,
    r: -2,
  });
  expect(map.passageOnlyAt?.({ q: 0, r: -2 })).toBe(true);
  expect(map.terrainAt({ q: -2, r: -1 })).toBe("river");
  expect(map.passageOnlyAt?.({ q: -2, r: -1 })).toBe(false);

  const board = openingBoard("Hobart");
  expect(board.find(({ tile }) => tile.city)).toMatchObject({
    developed: true,
    tile: {
      q: 0,
      r: 0,
      terrain: "ocean",
      passageOnly: true,
      bankedWater: true,
    },
  });
  expect(
    board.filter(({ buildSite }) => buildSite).length,
  ).toBeGreaterThanOrEqual(2);
  for (const fuel of ["Hydro", "Offshore Wind"] as const) {
    expect(
      regionalProjectSites(board, { name: fuel, fuel }).every(
        ({ passageOnly }) => !passageOnly,
      ),
    ).toBe(true);
  }
});

test("the inland Meghna stays fresh and keeps the observed Dhonagoda and downstream faces", () => {
  const map = geography("Dhaka");
  expect(map.terrainAt({ q: 0, r: 3 })).toBe("river");
  expect(map.terrainAt({ q: -1, r: 6 })).toBe("river");
  expect(map.waterMaskAt?.({ q: -1, r: 6 })).toBe(38);
  expect((map.waterMaskAt?.({ q: 0, r: 6 }) ?? 0) & 16).toBe(16);
  expect((map.waterMaskAt?.({ q: -1, r: 7 }) ?? 0) & 52).toBe(52);
  const route = connectedPhysicalWater("Dhaka", [0, 3], false);
  expect(route).toContainEqual({ q: 0, r: 6 });
  expect(route).toContainEqual({ q: -2, r: 8 });
});

test("the downstream Nile keeps its surveyed face and both upstream branches in Khartoum", () => {
  const map = geography("Khartoum");
  expect((map.waterMaskAt?.({ q: 1, r: -2 }) ?? 0) & 32).toBe(32);
  expect((map.waterMaskAt?.({ q: 1, r: -3 }) ?? 0) & 4).toBe(4);
  const route = connectedPhysicalWater("Khartoum", [1, -3], false);
  expect(route).toContainEqual({ q: -1, r: 0 });
  expect(route).toContainEqual({ q: 1, r: -1 });
  expect(route).toContainEqual({ q: 0, r: -1 });
  expect(route).toContainEqual({ q: 3, r: -7 });
  expect(route).toContainEqual({ q: -2, r: 3 });
});

test("Stones River reaches Percy Priest Lake and the surveyed Cumberland from Nashville", () => {
  const map = geography("Nashville");
  expect((map.waterMaskAt?.({ q: 1, r: 0 }) ?? 0) & 2).toBe(2);
  expect((map.waterMaskAt?.({ q: 2, r: 0 }) ?? 0) & 16).toBe(16);
  const route = connectedPhysicalWater("Nashville", [2, 0], false);
  expect(route).toContainEqual({ q: 1, r: 1 });
  expect(route).toContainEqual({ q: 2, r: 1 });
  expect(route).toContainEqual({ q: 0, r: -1 });
  expect(route).toContainEqual({ q: -2, r: -1 });
  expect(route).toContainEqual({ q: 4, r: -2 });
});
