import fs from "fs";
import path from "path";
import catalogue from "../../../../public/data/weather/index.json";
import {
  CURRENT_REGIONAL_MAP_VERSION,
  getRegionalGeography,
  regionalHexes,
} from "../../../data/RegionalGeography";
import { regionalProjection } from "../../../data/RegionalProjection";
import { createDataCenterScenario } from "../../../helpers/DataCenterScenario";
import { getSimLocation } from "../../../testing/SimData";
import { createGame } from "../../../testing/Simulator";
import { regionalMapViews } from "../../../helpers/RegionalMap";
import { HEX_NEIGHBORS, waterPorts } from "../../../helpers/HexNeighbors";
import {
  regionalCourse,
  riverChannels,
  portWidths,
  readRiverSurvey,
  riverClass,
} from "./RiverWidths";
import { portHalfWidth } from "./WaterSurface";
import { getTerrainModel } from "./TerrainModels";

const survey = readRiverSurvey(
  Uint8Array.from(fs.readFileSync(path.join(__dirname, "RiverWidths.bin")))
    .buffer,
);
const geography = (id: keyof typeof catalogue.cities) =>
  getRegionalGeography(
    catalogue.cities[id],
    2025,
    999,
    undefined,
    CURRENT_REGIONAL_MAP_VERSION,
  );

it("withdraws both faces when a Wuhan crossing loses its only continuation", () => {
  const geo = geography("Wuhan");
  const board = regionalHexes(18).map((cell) => ({
    ...cell,
    terrain: geo.terrainAt(cell),
    waterMask: geo.waterMaskAt!(cell),
  }));
  const channels = riverChannels(board, survey, regionalProjection(geo.center));
  // Face 1 at -6,6 depends on face 0, which the upstream tile rejects.
  // Keep the original arms (2 and 3) and allow the surveyed gap to
  // -6,5 (face 5), without the unsupported 1/4 crossing between them.
  expect([
    channels.get("-6,6")?.waterMask,
    channels.get("-5,6")?.waterMask,
  ]).toEqual([(1 << 2) | (1 << 5), 1 << 3]);
});

it("matches the audited catalog and renders reciprocal crossings through ring 18", () => {
  const record = fs.readFileSync("docs/river-width-audit.md", "utf8");
  const rows = new Map(
    Array.from(
      record.matchAll(
        /^\|\s*(\w+)\s*\|\s*(\d+)\s*\|\s*([\d/]+)\s*\|\s*([\d/]+)\s*\|\s*([\d/]+)\s*\|\s*([\d/]+)\s*\|/gm,
      ),
      (m) => [m[1], m.slice(2)],
    ),
  );
  const ids = Object.keys(
    catalogue.cities,
  ) as (keyof typeof catalogue.cities)[];
  expect([...rows.keys()].sort()).toEqual(ids.sort());
  const cells = regionalHexes(18);
  for (const id of ids) {
    const geo = geography(id);
    const projection = regionalProjection(geo.center);
    const scenario = createDataCenterScenario(getSimLocation(id)!, 2025, 5e6);
    const opening = regionalMapViews(
      createGame({ scenarioId: scenario.id, scenario, seed: 931 }),
    ).map(({ tile }) => tile);
    const expanded = cells.map((c) => ({
      ...c,
      terrain: geo.terrainAt(c),
      waterMask: geo.waterMaskAt!(c),
    }));
    const profiles = [opening, expanded].map((board) => {
      const tiles = riverChannels(board, survey, projection);
      const courses = [0, 0, 0, 0, 0];
      for (const t of board) {
        const rendered = tiles.get(t.q + "," + t.r);
        if (!rendered || rendered.terrain !== "river") continue;
        if (
          t.terrain !== "river" &&
          t.terrain !== "forest" &&
          t.terrain !== "plains"
        )
          throw new Error(id + " crossed reserved ground");
        const changed = (t.waterMask ?? 0) ^ (rendered.waterMask ?? 0);
        if (
          changed &&
          "siteKind" in t &&
          t.siteKind === "hydro" &&
          (changed & ((t.waterMask ?? 0) | (t.damBankMask ?? 0)) ||
            changed & (changed - 1) ||
            !t.waterMask ||
            t.waterMask & (t.waterMask - 1))
        )
          throw new Error(id + " rerouted a hydro site");
        // River pairs are reciprocal. A basin has no river row to
        // count the far side, so include its mouth in all orientations.
        for (const [e, [dq, dr]] of HEX_NEIGHBORS.entries()) {
          if (!(changed & (1 << e))) continue;
          const other = tiles.get(t.q + dq + "," + (t.r + dr));
          if (e < 3 || other?.terrain !== "river")
            courses[rendered.waterMask! & (1 << e) ? 0 : 1]++;
          if (
            !((other?.waterMask ?? 0) & (1 << ((e + 3) % 6))) &&
            rendered.waterMask! & (1 << e)
          )
            throw new Error(id + " unmatched new mouth");
        }
      }
      const terrain = new Map(
        board.map(
          ({ q, r, terrain }) =>
            [q + "," + r, tiles.get(q + "," + r)?.terrain ?? terrain] as const,
        ),
      );
      const counts = [0, 0, 0, 0, 0];
      for (const tile of tiles.values()) {
        if (tile.terrain !== "river") continue;
        const { q, r } = tile;
        const ports = waterPorts(tile, terrain);
        if (
          ports.length < 2 &&
          board.find((t) => t.q === q && t.r === r)?.terrain !== "river"
        )
          throw new Error(id + " partial route at " + q + "," + r);
        const widths = portWidths(tile, ports, tiles, survey, projection);
        const riverCourse = regionalCourse(tile, ports);
        if (typeof riverCourse === "string") courses[3]++;
        else if (riverCourse) courses[riverCourse.length === 2 ? 2 : 4]++;
        getTerrainModel("river", { ports, riverWidths: widths, riverCourse });
        // A triangle has one western vertex and two neighbors to its east.
        for (const edge of [0, 1]) {
          if (
            (tile.bends && !tile.bends.includes(edge)) ||
            !ports.includes(edge) ||
            !ports.includes(edge + 1)
          )
            continue;
          const next = (e: number) =>
            tiles.get(
              q + HEX_NEIGHBORS[e][0] + "," + (r + HEX_NEIGHBORS[e][1]),
            );
          const a = next(edge),
            b = next(edge + 1);
          if (
            a?.terrain === "river" &&
            b?.terrain === "river" &&
            (!a.bends || a.bends.includes(edge + 2)) &&
            (!b.bends || b.bends.includes(edge + 4)) &&
            a.waterMask! & (1 << (edge + 2)) &&
            [tile, a, b].filter((t) => t.siteKind === "hydro" || t.bends)
              .length < 2
          )
            throw new Error(id + " triangular shortcut at " + q + "," + r);
        }
        for (const edge of ports) {
          const [dq, dr] = HEX_NEIGHBORS[edge];
          const other = tiles.get(q + dq + "," + (r + dr));
          if (!other) continue;
          const reverse = (edge + 3) % 6;
          if (other.terrain === "river") {
            if (!(other.waterMask! & (1 << reverse)))
              throw new Error(id + " severed river at " + q + "," + r);
            if (edge >= 3) continue;
          }
          const opposite = portWidths(
            other,
            [reverse],
            tiles,
            survey,
            projection,
          );
          if (portHalfWidth(widths, edge) !== portHalfWidth(opposite, reverse))
            throw new Error(
              id + " mismatched face at " + q + "," + r + "," + edge,
            );
          counts[other.terrain === "lake" ? 4 : (widths >> (edge * 2)) & 3]++;
        }
      }
      return [
        [counts[1], counts[2], counts[3], counts[0], counts[4]].join("/"),
        courses.join("/"),
      ];
    });
    expect({
      id,
      profiles: [
        String(opening.length),
        profiles[0][0],
        profiles[1][0],
        profiles[0][1],
        profiles[1][1],
      ],
    }).toEqual({
      id,
      profiles: rows.get(id),
    });
  }
});

it.each([
  ["Johannesburg", 1, -3, 2, 1],
  ["Madrid", 0, 0, 2, 1],
  ["London", 0, 0, 1, 2],
  ["London", 1, 0, 1, 0],
  ["PIT", 0, 0, 0, 3],
  ["Khartoum", -1, 0, 0, 0],
  ["Kinshasa", -1, -1, 1, 0],
  ["Seoul", 0, 0, 2, 0],
] as const)(
  "uses the surveyed class or minimum at %s %i,%i face %i",
  (id, q, r, edge, size) => {
    const geo = geography(id);
    expect(geo.waterMaskAt!({ q, r })! & (1 << edge)).toBeTruthy();
    expect(
      riverClass(survey, regionalProjection(geo.center), { q, r }, edge),
    ).toEqual(size);
  },
);
it("rejects empty surveys and malformed course data", () => {
  expect(() => readRiverSurvey(new ArrayBuffer(0))).toThrow();
  const bytes = fs.readFileSync(path.join(__dirname, "RiverWidths.bin"));
  const broken = Uint8Array.from(bytes);
  broken[broken.length - 1] = 63;
  expect(() => readRiverSurvey(broken.buffer)).toThrow(
    "Invalid river crossing",
  );
});

it("rejects an incomplete survey path", () => {
  expect(() =>
    readRiverSurvey(new Uint8Array([0, 0, 0, 1, 0, 8]).buffer),
  ).toThrow();
});

it("keeps water on both sides of a missed Mississippi crossing broad", () => {
  // Exercise the coarse survey without the new exact crossing corrections.
  // The full survey is checked separately on the placed map below.
  const coarse = { ...survey, details: new Map() };
  const geo = geography("Memphis"),
    projection = regionalProjection(geo.center);
  const tiles = new Map(
    [-1, 0].map((q) => {
      const cell = { q, r: 0 };
      return [
        q + ",0",
        {
          ...cell,
          terrain: geo.terrainAt(cell),
          waterMask: geo.waterMaskAt!(cell),
        },
      ];
    }),
  );
  const tile = tiles.get("-1,0")!;
  expect(riverClass(coarse, projection, tile, 1)).toBe(1);
  expect(
    portHalfWidth(portWidths(tile, [1], tiles, coarse, projection), 1),
  ).toBe(0.145);
  const receiver = tiles.get("0,0")!;
  receiver.waterMask = 1 << 4;
  expect(
    portHalfWidth(portWidths(tile, [1], tiles, coarse, projection), 1),
  ).toBe(0.035);
});

it("keeps a lake join and a charted sea passage open beside a thin stream", () => {
  const tile = { q: 0, r: 0, terrain: "river" };
  const tiles = new Map([
    ["0,0", tile],
    ["1,0", { q: 1, r: 0, terrain: "lake" }],
    ["0,1", { q: 0, r: 1, terrain: "river" }],
  ]);
  const widths = portWidths(tile, [1, 2], tiles);
  expect(portHalfWidth(widths, 1)).toBe(0.145);
  expect(portHalfWidth(widths, 2)).toBe(0.035);
  const channel = { q: 0, r: 0, terrain: "ocean" };
  expect(portWidths(channel, [0], new Map())).toBe(0);
});

it("keeps Pittsburgh's three rivers continuous with separate channels where a bend revisits a tile", () => {
  const geo = geography("PIT");
  const tiles = regionalHexes(18).map((c) => ({
    ...c,
    terrain: geo.terrainAt(c),
    waterMask: geo.waterMaskAt!(c),
  }));
  const channels = riverChannels(tiles, survey, regionalProjection(geo.center));
  const at = (q: number, r: number) => channels.get(q + "," + r);
  expect(at(-3, -2)?.waterMask).toBe(33);
  expect(at(-2, -3)?.waterMask).toBe(10);
  expect(at(0, 0)?.waterMask).toBe(37);
  expect(at(1, -1)?.waterMask).toBe(12);
  expect(at(2, -1)?.waterMask).toBe(9);
  expect(at(1, 0)?.bends).toEqual([2, 5]);
  expect(at(0, 1)?.bends).toEqual([1, 5]);
  expect(at(-1, 4)?.waterMask).toBe(5);
  expect(at(5, -3)?.waterMask).toBe(56);
  expect(at(5, -2)?.waterMask).toBe(24);
  expect(at(5, -1)?.waterMask).toBe(20);
  expect(geo.waterMaskAt!({ q: -3, r: -2 })).toBe(32);
});

it.each([
  ["LaPaz", 7, -11, 2],
  ["LaPaz", 8, -11, 48],
  ["LaPaz", 8, -12, 21],
  ["Ahmedabad", 16, -4, 17],
  ["Toronto", 0, 6, 40],
  ["Tromso", 8, 8, 36],
  ["Nairobi", 3, -1, 10],
  ["Geneva", -12, 5, 18],
  ["KualaLumpur", 13, -12, 21],
  ["Columbus", -9, 16, 6],
  ["Sapporo", 10, -8, 18],
  ["Nashville", 0, -1, 4],
  ["HoChiMinhCity", -6, 6, 18],
  ["NewOrleans", -13, -1, 36],
  ["Vilnius", -6, -4, 9],
  ["Geneva", 1, 0, 20],
  ["Geneva", 0, 0, 19],
  ["Rome", 1, 0, 18],
  ["Rome", 0, 0, 42],
  // The Missouri continues southeast to its own confluence. Do not
  // attach it northward to the Mississippi at the preceding bend.
  ["StLouis", 1, -3, 20],
  ["Hanoi", 5, -2, 20],
  ["SantoDomingo", -1, -2, 4],
  ["London", 3, 1, 33],
  ["London", 4, 0, 10],
  ["Lhasa", -5, 4, 17],
  ["Chittagong", 5, -2, 15],
] as const)("shows the surveyed course in %s at %i,%i", (id, q, r, mask) => {
  const geo = geography(id);
  const tiles = regionalHexes(18).map((c) => ({
    ...c,
    terrain: geo.terrainAt(c),
    waterMask: geo.waterMaskAt!(c),
  }));
  expect(
    riverChannels(tiles, survey, regionalProjection(geo.center)).get(
      q + "," + r,
    )?.waterMask,
  ).toBe(mask);
});

it("draws the same channels regardless of board enumeration order", () => {
  const geo = geography("Barcelona");
  const projection = regionalProjection(geo.center);
  const board = regionalHexes(18).map((c) => ({
    ...c,
    terrain: geo.terrainAt(c),
    waterMask: geo.waterMaskAt!(c),
  }));
  const forward = riverChannels(board, survey, projection);
  const reversed = riverChannels([...board].reverse(), survey, projection);
  for (const [id, tile] of forward)
    expect(reversed.get(id)?.waterMask).toEqual(tile.waterMask);
});

it.each([
  [
    "Portland",
    [
      [1, -3, 40],
      [0, -2, 7],
    ],
  ],
  [
    "Zurich",
    [
      [-1, -2, 12],
      [-1, -1, 36],
    ],
  ],
  [
    "Madrid",
    [
      [0, 1, 36],
      [0, 2, 37],
    ],
  ],
  [
    "PIT",
    [
      [-2, 5, 10],
      [-3, 6, 5],
      [1, 5, 24],
      [0, 6, 3],
    ],
  ],
  [
    "PIT",
    [
      [0, 4, 5],
      [1, 3, 40],
      [1, 2, 36],
      [1, 1, 52],
      [0, 3, 24],
    ],
  ],
] as const)(
  "connects the surveyed %s course %j without changing the board",
  (id, expected) => {
    const geo = geography(id);
    const scenario = createDataCenterScenario(getSimLocation(id)!, 2025, 5e6);
    const tiles = regionalMapViews(
      createGame({ scenarioId: scenario.id, scenario, seed: 931 }),
    ).map(({ tile }) => tile);
    const before = tiles.map((t) => [t.terrain, t.waterMask]);
    const channels = riverChannels(
      tiles,
      survey,
      regionalProjection(geo.center),
    );
    expect(
      expected.map(([q, r]) => channels.get(q + "," + r)?.waterMask),
    ).toEqual(expected.map(([, , mask]) => mask));
    expect(tiles.map((t) => [t.terrain, t.waterMask])).toEqual(before);
  },
);

it.each([
  ["Davao", -13, 0],
  ["Yangon", -17, 9],
] as const)(
  "keeps separate survey lines from forming a fork in %s",
  (id, q, r) => {
    const geo = geography(id);
    const board = regionalHexes(18).map((c) => ({
      ...c,
      terrain: geo.terrainAt(c),
      waterMask: geo.waterMaskAt!(c),
    }));
    const mask = riverChannels(
      board,
      survey,
      regionalProjection(geo.center),
    ).get(q + "," + r)!.waterMask!;
    expect(HEX_NEIGHBORS.filter((_, e) => mask & (1 << e)).length).toBeLessThan(
      3,
    );
  },
);

it("rejects the whole Youghiogheny detour when an intermediate site is reserved", () => {
  const geo = geography("PIT");
  const board = regionalHexes(8).map((c) => ({
    ...c,
    terrain: geo.terrainAt(c),
    waterMask: geo.waterMaskAt!(c),
    landmark: c.q === 1 && c.r === 2 ? "plant" : undefined,
  }));
  const channels = riverChannels(board, survey, regionalProjection(geo.center));
  expect(channels.get("0,4")?.waterMask).toBe(4);
  expect(channels.get("1,3")?.terrain).not.toBe("river");
  expect(channels.get("1,1")?.waterMask).toBe(48);
});

it.each([
  ["Asuncion", 1, -2, 1, 0],
  ["Asuncion", 1, -2, 2, 0],
  ["Asuncion", 2, -2, 0, 0],
  ["Atlanta", -4, 2, 0, 2],
  ["Christchurch", 1, -1, 5, 3],
] as const)(
  "keeps a measured bend visible in %s at %i,%i face %i",
  (id, q, r, e, size) => {
    const geo = geography(id),
      projection = regionalProjection(geo.center);
    const tiles = riverChannels(
      regionalHexes(18).map((c) => ({
        ...c,
        terrain: geo.terrainAt(c),
        waterMask: geo.waterMaskAt!(c),
      })),
      survey,
      projection,
    );
    const width = (q: number, r: number, edge: number) =>
      (portWidths(tiles.get(q + "," + r)!, [edge], tiles, survey, projection) >>
        (edge * 2)) &
      3;
    const [dq, dr] = HEX_NEIGHBORS[e];
    expect([width(q, r, e), width(q + dq, r + dr, (e + 3) % 6)]).toEqual([
      size,
      size,
    ]);
  },
);

it.each([
  ["Detroit", ["-2,2", "-2,3", "-3,4"], [5, 40, 15], "lake", 0],
  ["Alexandria", ["6,-3", "6,-4"], [36, 4], "ocean", 3],
] as const)(
  "carries the surveyed mouth into open water at %s",
  (id, path, masks, basin, size) => {
    const geo = geography(id),
      projection = regionalProjection(geo.center);
    const board = regionalHexes(18).map((c) => ({
      ...c,
      terrain: geo.terrainAt(c),
      waterMask: geo.waterMaskAt!(c),
    }));
    const tiles = riverChannels(board, survey, projection);
    expect(path.map((k) => tiles.get(k)?.waterMask)).toEqual(masks);
    const terrain = new Map([...tiles].map(([k, t]) => [k, t.terrain]));
    expect(terrain.get(path[path.length - 1])).toBe(basin);
    for (let i = 1; i < path.length; i++) {
      const a = tiles.get(path[i - 1])!,
        b = tiles.get(path[i])!;
      const e = HEX_NEIGHBORS.findIndex(
        ([x, y]) => a.q + x === b.q && a.r + y === b.r,
      );
      for (const [tile, edge] of [
        [a, e],
        [b, (e + 3) % 6],
      ] as const) {
        expect(waterPorts(tile, terrain)).toContain(edge);
        expect(
          (portWidths(tile, [edge], tiles, survey, projection) >> (2 * edge)) &
            3,
        ).toBe(size);
      }
    }
    for (const denied of [
      board.filter((t) => t.q + "," + t.r !== path.at(-1)),
      board.map((t) =>
        t.q + "," + t.r === path[1] ? { ...t, landmark: "plant" } : t,
      ),
    ]) {
      expect(
        riverChannels(denied, survey, projection).get(path[0])!.waterMask,
      ).toBe(id === "Detroit" ? 1 : 4);
    }
  },
);

it.each([
  // Removing 0,-1 face 5 removes the reciprocal bit 2 at 0,-2.
  ["Kingston", ["0,-1", "0,-2", "-1,-1"], [16, 16, 30]],
  ["Portland", ["1,-1", "0,-1"], [17, 38]],
  ["Pune", ["-3,2", "-4,2"], [17, 2]],
  ["Montreal", ["-5,1", "-5,0"], [33, 22]],
  ["Guangzhou", ["-1,7", "0,7"], [18, 16]],
  ["Darwin", ["14,-2", "15,-2", "14,-1", "15,-1"], [4, 4, 34, 48]],
  ["StLouis", ["0,-4", "-1,-4"], [18, 38]],
] as const)("preserves distinct river ends in %s", (id, cells, masks) => {
  const geo = geography(id);
  const tiles = riverChannels(
    regionalHexes(18).map((c) => ({
      ...c,
      terrain: geo.terrainAt(c),
      waterMask: geo.waterMaskAt!(c),
    })),
    survey,
    regionalProjection(geo.center),
  );
  expect(cells.map((cell) => tiles.get(cell)?.waterMask)).toEqual(masks);
  expect(cells.flatMap((c) => tiles.get(c)?.bends ?? [])).toEqual(
    id === "Kingston" ? [1, 3] : [],
  );
});
it.each([
  ["Memphis", -1, 0, 1, 0],
  ["Niamey", 0, 2, 2, 3],
  ["Niamey", 0, 3, 1, 3],
  ["Niamey", 0, 4, 0, 3],
  ["Niamey", 0, 4, 2, 3],
] as const)(
  "retains the trunk width alongside a reserved parcel in %s at %i,%i face %i",
  (id, q, r, e, size) => {
    const geo = geography(id),
      projection = regionalProjection(geo.center);
    const tiles = riverChannels(
      regionalHexes(18).map((c) => ({
        ...c,
        terrain: geo.terrainAt(c),
        waterMask: geo.waterMaskAt!(c),
      })),
      survey,
      projection,
    );
    const t = tiles.get(q + "," + r)!;
    expect((portWidths(t, [e], tiles, survey, projection) >> (2 * e)) & 3).toBe(
      size,
    );
  },
);

it.each([
  ["Ahmedabad", -3, 4, 1],
  ["Geneva", -1, -4, 4],
  ["Hyderabad", -2, -3, 5],
] as const)(
  "keeps a short surveyed return close to its bank in %s",
  (id, q, r, e) => {
    const geo = geography(id),
      projection = regionalProjection(geo.center);
    const tiles = riverChannels(
      regionalHexes(18).map((c) => ({
        ...c,
        terrain: geo.terrainAt(c),
        waterMask: geo.waterMaskAt!(c),
      })),
      survey,
      projection,
    );
    const t = tiles.get(q + "," + r)!;
    expect(t.waterMask).toBe(1 << e);
    const riverCourse = regionalCourse(t, [e]);
    const options = {
      ports: [e],
      riverWidths: portWidths(t, [e], tiles, survey, projection),
    };
    const normal = getTerrainModel("river", {
      ...options,
      riverCourse: "source",
    });
    const model = getTerrainModel("river", { ...options, riverCourse });
    const p = model.parts.find((p) => p.material === "river-water")!.mesh
      .positions;
    const [dq, dr] = HEX_NEIGHBORS[e];
    let depth = 0;
    for (let i = 0; i < p.length; i += 3)
      depth = Math.max(
        depth,
        0.5 - (p[i] * (dq + dr / 2) + p[i + 2] * dr * Math.sqrt(0.75)),
      );
    expect(depth).toBeLessThan(0.2);
    expect(depth).toBeGreaterThan(0.1);
    expect(model.key).not.toEqual(normal.key);
  },
);
