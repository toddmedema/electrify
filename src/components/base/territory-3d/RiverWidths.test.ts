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
import { riverChannels, portWidths, readRiverSurvey, riverClass } from "./RiverWidths";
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

it("matches the audited catalog and renders reciprocal crossings through ring 18", () => {
  const record = fs.readFileSync("docs/river-width-audit.md", "utf8");
  const rows = new Map(
    Array.from(
      record.matchAll(
        /^\|\s*(\w+)\s*\|\s*(\d+)\s*\|\s*([\d/]+)\s*\|\s*([\d/]+)\s*\|/gm,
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
      const tiles = new Map(
        board.map((tile) => [tile.q + "," + tile.r, tile] as const),
      );
      const terrain = new Map(
        board.map(({ q, r, terrain }) => [q + "," + r, terrain] as const),
      );
      const counts = [0, 0, 0, 0, 0];
      for (const tile of tiles.values()) {
        if (tile.terrain !== "river") continue;
        const { q, r } = tile;
        const ports = waterPorts(tile, terrain);
        const widths = portWidths(tile, ports, tiles, survey, projection);
        getTerrainModel("river", { ports, riverWidths: widths });
        for (const edge of ports) {
          const [dq, dr] = HEX_NEIGHBORS[edge];
          const other = tiles.get(q + dq + "," + (r + dr));
          if (!other || (edge >= 3 && other.terrain === "river")) continue;
          const reverse = (edge + 3) % 6;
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
      return [counts[1], counts[2], counts[3], counts[0], counts[4]].join("/");
    });
    expect({ id, profiles: [String(opening.length), ...profiles] }).toEqual({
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
it("rejects an incomplete survey path", () => {
  expect(() =>
    readRiverSurvey(new Uint8Array([0, 0, 0, 1, 0, 8]).buffer),
  ).toThrow();
});

it("keeps water on both sides of a missed Mississippi crossing broad", () => {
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
  expect(riverClass(survey, projection, tile, 1)).toBe(1);
  expect(
    portHalfWidth(portWidths(tile, [1], tiles, survey, projection), 1),
  ).toBe(0.145);
  const receiver = tiles.get("0,0")!;
  receiver.waterMask = 1 << 4;
  expect(
    portHalfWidth(portWidths(tile, [1], tiles, survey, projection), 1),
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
  const tiles = regionalHexes(8).map(c => ({...c,terrain:geo.terrainAt(c),waterMask:geo.waterMaskAt!(c)}));
  const channels = riverChannels(tiles, survey, regionalProjection(geo.center));
  const at = (q:number,r:number) => channels.get(q+","+r);
  expect(at(-3,-2)?.waterMask).toBe(33);
  expect(at(-2,-3)?.waterMask).toBe(10);
  expect(at(0,0)?.waterMask).toBe(37);
  expect(at(1,-1)?.waterMask).toBe(12);
  expect(at(2,-1)?.waterMask).toBe(9);
  expect(at(1,0)?.bends).toEqual([2,5]);
  expect(at(0,1)?.bends).toEqual([1,5]);
  expect(at(-1,4)?.waterMask).toBe(5);
});
