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
  ["SF", 4, -4, "ocean"],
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

test("Tegucigalpa's mountain opening contains the Choluteca without an inland ocean", () => {
  const map = geography("Tegucigalpa");
  expect(regionalHexes(5).map(map.terrainAt)).not.toContain("ocean");
  expect(map.urbanRiverAt({ q: 0, r: 0 })).toBe(true);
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

test("Montreal opens the mapped lake face into the estuary", () => {
  const map = geography("Montreal");
  const lake = { q: 0, r: 1 };
  const topology = new Map(
    regionalHexes(2).map((cell) => [
      `${cell.q},${cell.r}`,
      map.terrainAt(cell),
    ]),
  );
  expect(topology.get("-1,1")).toBe("ocean");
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

function sampledSource(
  lines: readonly (readonly (readonly [number, number])[])[],
  junction: readonly number[] = [],
  coast = false,
) {
  const scale = 500;
  const projection = regionalProjection({ lat: 0.5, long: 0.5 });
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
  for (const [index, line] of lines.entries()) {
    bytes.push(2, index + 1);
    path(
      line.map(([q, r]) => {
        const { long, lat } = projection.coordinates({ q, r });
        return [long, lat];
      }),
    );
  }
  if (junction.length) {
    bytes.push(7, junction.length, ...junction);
    delta(250);
    delta(250);
  }
  return physicalWater(projection, 3, {
    scale,
    buckets: { "0,0": Buffer.from(bytes).toString("base64") },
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
  expect(terrainAt({ q: 4, r: -8 })).toBe("ocean");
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
