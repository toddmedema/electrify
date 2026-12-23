import "../Store";
import { DEFAULT_CUSTOM_SCENARIO } from "../data/Scenarios";
import { catalogueWaterCoverage } from "../data/PhysicalSoloWater";
import {
  regionalMapCenter,
  regionalProjection,
} from "../data/RegionalProjection";
import { regionalMapViews } from "./RegionalMap";
import { getSimLocation, loadSimData } from "../testing/SimData";
import { COOP_TEST_SPEC, coopSeats } from "../testing/MultiplayerFixtures";
import {
  checkpointWorld,
  createWorld,
  hydrateWorld,
} from "../multiplayer/World";
import { newMatchSpec } from "../multiplayer/WorkerProtocol";
import { HEX_NEIGHBORS, waterPorts } from "./HexNeighbors";
import { multiplayerTerritoryTiles } from "./MultiplayerTerritory";
import type { TerritoryTileDefinition } from "../data/TerritoryTiles";

beforeAll(() => {
  for (const id of ["SF", "Sacramento", "Fresno"]) loadSimData(id);
});

function expectOpenFaces(
  board: readonly TerritoryTileDefinition[],
  coordinates: readonly (readonly [number, number])[],
) {
  const path = coordinates.map(([q, r]) =>
    board.find((t) => t.q === q && t.r === r)!,
  );
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    const edge = HEX_NEIGHBORS.findIndex(
      ([dq, dr]) => a.q + dq === b.q && a.r + dr === b.r,
    );
    expect(edge).toBeGreaterThanOrEqual(0);
    expect((a.waterMask ?? 0) & (1 << edge)).not.toBe(0);
    expect((b.waterMask ?? 0) & (1 << ((edge + 3) % 6))).not.toBe(0);
  }
}

it.each([2, 3, 4])(
  "keeps the complete San Francisco Delta on every authored %i-player grid",
  (seatCount) => {
    const world = createWorld(
      { scenarioId: 100, difficulty: "Employee" },
      coopSeats(seatCount),
      "delta",
      "epoch",
    );
    const restored = hydrateWorld(checkpointWorld(world));
    for (const [index, grid] of world.grids.entries()) {
      const views = regionalMapViews(grid);
      const board = views.map(({ tile }) => tile);
      expect(board.find(({ q, r }) => q === 3 && r === -4)).toMatchObject({
        terrain: "ocean",
      });
      for (const [q, r] of [
        [3, -3],
        [4, -4],
        [4, -3],
        [5, -4],
        [6, -4],
        [7, -4],
        [8, -4],
      ]) {
        expect(
          board.find((tile) => tile.q === q && tile.r === r),
        ).toMatchObject({
          terrain: "river",
          passageOnly: true,
          siteKind: "general",
        });
      }
      expectOpenFaces(board, [
        [3, -4],
        [3, -3],
        [4, -4],
        [4, -3],
        [5, -4],
        [6, -4],
        [7, -4],
        [8, -4],
        [9, -5],
      ]);
      expectOpenFaces(board, [
        [8, -4],
        [8, -3],
        [9, -3],
        [10, -3],
      ]);
      for (const [q, r] of [
        [6, -5],
        [7, -3],
        [8, -2],
        [9, -2],
      ]) {
        expect(
          board.find((tile) => tile.q === q && tile.r === r)?.terrain,
        ).not.toBe("river");
      }
      const terrainAt = new Map(
        board.map((tile) => [`${tile.q},${tile.r}`, tile.terrain]),
      );
      const neighboringLake = board.find(
        (tile) => tile.q === 5 && tile.r === -5,
      )!;
      expect(neighboringLake.terrain).toBe("lake");
      // The separate legacy lake sits immediately north of the corrected river
      // but has no surveyed southward face.
      expect(waterPorts(neighboringLake, terrainAt)).not.toContain(2);
      expect(views.some(({ tile, developed }) => tile.city && developed)).toBe(
        true,
      );
      expect(
        views.filter(({ operatingFacility }) => operatingFacility),
      ).toHaveLength(grid.facilities.length);
      expect(
        regionalMapViews(restored.grids[index]).map(({ tile }) => tile),
      ).toEqual(board);
    }
  },
);

it.each([
  {
    ids: ["SF", "Sacramento"],
    path: [
      [-1, 1],
      [0, 0],
      [0, 1],
      [1, 0],
    ],
    bay: [
      [-2, 1],
      [-1, 1],
    ],
  },
  {
    ids: ["SF", "Sacramento", "Fresno"],
    path: [
      [-1, -1],
      [0, -1],
    ],
    bay: [[-1, -1]],
  },
] as const)(
  "projects the Delta into the shared $ids grid without replacing its bay",
  ({ ids, path, bay }) => {
    const locations = ids.map((id) => getSimLocation(id)!);
    const spec = newMatchSpec(COOP_TEST_SPEC, ids.length, locations);
    expect(spec.regionalLocations?.map(({ id }) => id)).toEqual(ids);
    const world = createWorld(spec, coopSeats(ids.length), "shared", "epoch");
    const board = multiplayerTerritoryTiles(world.grids[0]);
    const at = ([q, r]: readonly number[]) =>
      board.find((tile) => tile.q === q && tile.r === r);
    // Restricted bay, so neither city's narrow approaches add a wind plot here.
    for (const cell of bay)
      expect(at(cell)).toMatchObject({ terrain: "ocean", passageOnly: true });
    for (const cell of path.slice(1))
      expect(at(cell)).toMatchObject({ terrain: "river", passageOnly: true });
    expectOpenFaces(board, path);
    for (const grid of world.grids.slice(1))
      expect(multiplayerTerritoryTiles(grid)).toEqual(board);
    const restored = hydrateWorld(checkpointWorld(world));
    expect(multiplayerTerritoryTiles(restored.grids[0])).toEqual(board);
  },
);

it.each([
  { ids: ["SF", "Sacramento"], source: [5, 3], bank: [5, 2] },
  {
    ids: ["Baltimore", "Manassas", "Philadelphia", "NewYork"],
    source: [-2, 1],
    bank: [-1, 1],
  },
])(
  "ends corrected $ids waterways at a dry dam bank",
  ({ ids, source, bank }) => {
    for (const id of ids) loadSimData(id);
    const locations = ids.map((id) => getSimLocation(id)!);
    const spec = newMatchSpec(
      {
        ...COOP_TEST_SPEC,
        difficulty: "Manager",
        customScenario: {
          ...DEFAULT_CUSTOM_SCENARIO,
          location: locations[0],
          locationId: ids[0],
        },
      },
      ids.length,
      locations,
    );
    const world = createWorld(
      spec,
      coopSeats(ids.length),
      "audit-931",
      "epoch",
    );
    const board = multiplayerTerritoryTiles(world.grids[0]);
    const at = ([q, r]: readonly number[]) =>
      board.find((tile) => tile.q === q && tile.r === r)!;
    expect(at(bank).terrain).toBe("plains");
    const edge = HEX_NEIGHBORS.findIndex(
      ([dq, dr]) => source[0] + dq === bank[0] && source[1] + dr === bank[1],
    );
    expect(edge).toBeGreaterThanOrEqual(0);
    expect((at(source).waterMask ?? 0) & (1 << edge)).toBe(0);
  },
);

it("keeps the tidal restriction when fresh and tidal reaches project onto the same river tile", () => {
  const ids = ["Vladivostok", "Harbin", "Seoul"];
  for (const id of ids) loadSimData(id);
  const location = getSimLocation(ids[0])!;
  const opening = COOP_TEST_SPEC.customScenario!;
  // This fleet sets the shared projection scale. Seoul's two river faces
  // reach the same hex, with the freshwater face projected first.
  const spec = newMatchSpec(
    {
      ...COOP_TEST_SPEC,
      customScenario: {
        ...opening,
        location,
        locationId: location.id,
        facilities: Array(23).fill(opening.facilities[1]),
      },
    },
    ids.length,
    ids.map((id) => getSimLocation(id)!),
  );
  expect(spec.regionalLocations?.map(({ id }) => id)).toEqual(ids);
  const world = createWorld(spec, coopSeats(ids.length), "audit-931", "epoch");
  const board = multiplayerTerritoryTiles(world.grids[0]);
  const at = (q: number, r: number) =>
    board.find((tile) => tile.q === q && tile.r === r)!;
  expectOpenFaces(board, [
    [-5, 5],
    [-4, 5],
  ]);
  expect(at(-4, 4).terrain).toBe("river");
  expect(at(-4, 4).passageOnly).toBeUndefined();
  expect(at(-4, 5).passageOnly).toBe(true);
  expect(at(-5, 5).passageOnly).toBe(true);
});

function coopWorld(ids: readonly string[]) {
  for (const id of ids) loadSimData(id);
  const locations = ids.map((id) => getSimLocation(id)!);
  const spec = newMatchSpec(
    {
      ...COOP_TEST_SPEC,
      customScenario: {
        ...COOP_TEST_SPEC.customScenario!,
        location: locations[0],
        locationId: ids[0],
      },
    },
    ids.length,
    locations,
  );
  return createWorld(spec, coopSeats(ids.length), "review", "epoch");
}

it("keeps a co-op offshore opening plot in open water beside a tidal channel", () => {
  const world = coopWorld(["Baltimore", "Manassas", "Philadelphia", "NewYork"]);
  const board = multiplayerTerritoryTiles(world.grids[0]);
  const plot = board.find((tile) => tile.q === 0 && tile.r === 1)!;
  expect(world.grids[1].multiplayer!.territorial!.startingTileIds).toContain(
    plot.id,
  );
  expect(plot).toMatchObject({ terrain: "ocean", siteKind: "wind" });
  expect(plot.passageOnly).toBeUndefined();
});

it("keeps co-op opening plots off narrow tidal channels", () => {
  const world = coopWorld(["Kolkata", "Dhaka"]);
  const board = multiplayerTerritoryTiles(world.grids[0]);
  const restricted = world.grids.flatMap((grid) =>
    grid.multiplayer!.territorial!.startingTileIds.filter((id) => {
      const tile = board.find((candidate) => candidate.id === id)!;
      return tile.terrain === "river" && tile.passageOnly && !tile.urbanRiver;
    }),
  );
  expect(restricted).toEqual([]);
});

// Shared tiles coarser than the 10 km survey can't resolve these channels. Drawn there as
// river they overwrite whole tiles of sea and shore.
it("reads the channels added to city maps as sea on coarser shared tiles", () => {
  const {
    TIDAL_RIVER_LAYOUTS,
  } = require("../../scripts/refine-tidal-layout.cjs");
  const earlier = ["Philadelphia", "Sacramento", "Seoul", "Seville"];
  const rivers: string[] = [];
  for (const [id, layout] of Object.entries(
    TIDAL_RIVER_LAYOUTS as Record<string, { riverCells: [number, number][] }>,
  )) {
    if (earlier.includes(id)) continue;
    const center = regionalMapCenter(getSimLocation(id)!);
    const survey = regionalProjection(center);
    const shared = catalogueWaterCoverage(regionalProjection(center, 11), 19);
    for (const [q, r] of layout.riverCells)
      if (shared.sample(survey.coordinates({ q, r }))?.terrain !== "ocean")
        rivers.push(`${id} ${q},${r}`);
  }
  // These four sit nearer a neighboring city's survey, which draws them as river at every
  // shared scale with or without the added channels.
  expect(rivers).toEqual([
    "Baltimore 10,-2",
    "Dhaka -14,18",
    "NewYork -16,11",
    "Shenzhen -3,-7",
  ]);
});
