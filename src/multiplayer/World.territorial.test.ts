import "../Store";
import {
  COOP_CUSTOM_FACILITY_LIMIT,
  TICK_MINUTES,
  TICKS_PER_DAY,
  TICKS_PER_MONTH,
  YEARS_PER_TICK,
  TICKS_PER_YEAR,
} from "../Constants";
import cloneDeep from "lodash.clonedeep";
import type {
  FacilityUpgradeType,
  FrontierTerritoryId,
  GameType,
  ScenarioFacilityType,
} from "../Types";
import { isStorage } from "../Types";
import { DEMAND_TYPES } from "../data/DemandProfiles";
import { storagePowerW } from "../data/FacilityCapacity";
import { resolveHydroInventory } from "../data/HydroSites";
import * as startingForecast from "../helpers/CustomGameForecast";
import { sizeCustomGameFleet } from "../helpers/CustomGameFleet";
import {
  generateForecastTimeline,
  generateNewTimeline,
} from "../engine/Forecast";
import { GENERATORS, STORAGE, getBuildFacilityQuote } from "../data/Facilities";
import { facilityConstructionReview } from "../helpers/FacilityConstructionReview";
import {
  projectMapSites,
  projectReview,
  projectSiteCapitalCost,
  projectSiteQuote,
  selectProject,
} from "../helpers/ProjectBuild";
import {
  connectedCityTiles,
  hexRadius,
  regionalHexes,
} from "../data/RegionalGeography";
import { peerCorridorId } from "../data/Multiplayer";
import { facilityExpansionQuote } from "../helpers/FacilityExpansion";
import { currentTick } from "../helpers/GameSelectors";
import {
  multiplayerBuildAvailability,
  multiplayerClaimQuote,
  multiplayerOwnedTileIds,
  multiplayerTerritoryClaimable,
  multiplayerTerritoryTile,
  multiplayerTerritoryTiles,
  multiplayerTerritoryViews,
} from "../helpers/MultiplayerTerritory";
import * as territorialSites from "../helpers/MultiplayerTerritory";
import { getTerrainModifiers } from "../helpers/TerrainModifiers";
import { isCityTerrain } from "../helpers/CityTerrain";
import { HEX_NEIGHBORS } from "../helpers/HexNeighbors";
import {
  territoryHexDistance,
  tileFitsFacility,
} from "../helpers/TerritoryTiles";
import { withRegionalStartingFleet } from "../helpers/RegionalStartingFleet";
import {
  COOP_TEST_SPEC,
  coopSeats,
  LEGACY_DAM_TEST_SPEC,
} from "../testing/MultiplayerFixtures";
import { getSimLocation, loadSimData, simCities } from "../testing/SimData";
import type { Command, MatchSpec, World } from "./Types";
import { newMatchSpec } from "./WorkerProtocol";
import { STARTING_GRID_COUNTDOWN_MS } from "./Timing";
import { modPackage } from "../testing/ModFixtures";
import { modScenario } from "../mods/ModScenario";
import {
  applyCommand,
  checkpointWorld,
  createWorld,
  expireStartingGrid,
  hydrateWorld,
  restoreWorld,
  roomView,
  savedMatchSpec,
  stepWorld,
} from "./World";

beforeAll(() => ["SF", "Sacramento", "Fresno", "LA"].forEach(loadSimData));

test("rejects an oversized territorial opening fleet before generating the board", () => {
  const opening = COOP_TEST_SPEC.customScenario!;
  expect(() =>
    createWorld(
      {
        ...COOP_TEST_SPEC,
        territorialVersion: 1,
        customScenario: {
          ...opening,
          facilities: Array(COOP_CUSTOM_FACILITY_LIMIT + 1).fill(
            opening.facilities[0],
          ),
        },
      },
      coopSeats(4),
      "oversized-fleet",
      "opening",
    ),
  ).toThrow(/Choose a scenario or custom game/);
});

function create(count = 2) {
  return createWorld(
    { ...COOP_TEST_SPEC, territorialVersion: 1 },
    coopSeats(count),
    "territorial-SF",
    "opening",
  );
}

function save(world: World): World {
  return JSON.parse(JSON.stringify(checkpointWorld(world)));
}

test("an Austin co-op match opens separate Austin and Houston grids on one regional board", () => {
  const location = getSimLocation("Austin")!;
  loadSimData(location);
  loadSimData("Houston");
  const spec = newMatchSpec(
    {
      ...COOP_TEST_SPEC,
      customScenario: {
        ...COOP_TEST_SPEC.customScenario!,
        locationId: location.id,
        location,
        seed: 61,
      },
    },
    2,
    [location, getSimLocation("Houston")!],
  );
  const world = createWorld(spec, coopSeats(2), "texas", "opening");
  const [austin, houston] = world.grids;
  expect(world.grids.map((grid) => grid.location.id)).toEqual([
    "Austin",
    "Houston",
  ]);
  const board = multiplayerTerritoryTiles(austin);
  expect(multiplayerTerritoryTiles(houston)).toEqual(board);
  const home = (grid: typeof austin) =>
    board.find(({ id }) => id === grid.multiplayer!.territorial!.homeTileId)!;
  expect(world.grids.map((grid) => home(grid).city?.name)).toEqual([
    "Austin",
    "Houston",
  ]);
  expect(home(houston).q + home(houston).r / 2).toBeGreaterThan(
    home(austin).q + home(austin).r / 2,
  );
  const houstonCityLots = board.filter(
    (tile) =>
      tile.terrain === "city" &&
      tile.landMarket?.id === "Houston" &&
      territoryHexDistance(tile, home(houston)) === 1,
  );
  expect(houstonCityLots.length).toBeGreaterThan(0);
  expect(multiplayerOwnedTileIds(houston)).toEqual(
    expect.arrayContaining(houstonCityLots.map(({ id }) => id)),
  );
  expect(currentTick(austin)?.demandW).not.toBe(currentTick(houston)?.demandW);
  expect(austin.multiplayer!.peers![0].locationId).toBe("Houston");
  expect(hydrateWorld(save(world)).grids.map((grid) => home(grid).id)).toEqual(
    world.grids.map((grid) => home(grid).id),
  );
});

test("San Francisco's Pacific coast joins the western edge of the shared Sacramento board", () => {
  const locations = [getSimLocation("SF")!, getSimLocation("Sacramento")!];
  const spec = newMatchSpec(
    {
      ...COOP_TEST_SPEC,
      customScenario: {
        ...COOP_TEST_SPEC.customScenario!,
        seed: 931,
      },
    },
    2,
    locations,
  );
  const world = createWorld(spec, coopSeats(2), "geography-audit", "opening");
  const [sf, sacramento] = world.grids;
  const board = multiplayerTerritoryTiles(sf);
  expect(multiplayerTerritoryTiles(sacramento)).toEqual(board);
  const home = multiplayerTerritoryTile(
    sf,
    sf.multiplayer!.territorial!.homeTileId,
  )!;
  const districts = new Set(
    board
      .filter((tile) => tile.city)
      .flatMap((center) => connectedCityTiles(board, center)),
  );
  expect(
    board
      .filter((tile) => isCityTerrain(tile) && !districts.has(tile))
      .map((tile) => tile.id),
  ).toEqual([]);
  const ocean = board.filter(({ terrain }) => terrain === "ocean");
  const pacific = ocean
    .filter((tile) => tile.q + tile.r / 2 < home.q + home.r / 2)
    .sort(
      (a, b) => territoryHexDistance(a, home) - territoryHexDistance(b, home),
    )[0];
  expect(pacific).toBeDefined();
  const connected = new Set([pacific]);
  for (const tile of connected) {
    for (const neighbor of ocean) {
      if (territoryHexDistance(tile, neighbor) === 1) connected.add(neighbor);
    }
  }
  const radius = Math.max(...board.map(hexRadius));
  expect([...connected].some((tile) => tile.q === -radius)).toBe(true);
  const folsom = board.find(({ hydroSiteId }) => hydroSiteId === "folsom-us")!;
  const capital = multiplayerTerritoryTile(
    sacramento,
    sacramento.multiplayer!.territorial!.homeTileId,
  )!;
  expect(folsom).toMatchObject({ terrain: "lake" });
  expect(folsom.r).toBeLessThan(capital.r);
  expect(folsom.q).toBeGreaterThan(capital.q);
  // Folsom connects west to the American River on the shared board.
  const west = HEX_NEIGHBORS.findIndex(([dq, dr]) => dq === -1 && dr === 0);
  const americanRiver = board.find(
    ({ q, r }) => q === folsom.q - 1 && r === folsom.r,
  );
  expect(americanRiver?.terrain).toBe("river");
  expect((folsom.waterMask ?? 0) & (1 << west)).not.toBe(0);
  expect((americanRiver?.waterMask ?? 0) & (1 << ((west + 3) % 6))).not.toBe(0);
  expect([...connected].some((tile) => tile.q === -1 && tile.r === 1)).toBe(
    true,
  );
  expect(
    board.filter(({ schematicResource }) => schematicResource),
  ).toHaveLength(0);
});

test.each([4, 5])(
  "rejects a regional checkpoint stamped with retired map version %i",
  (territorialVersion) => {
    const spec = newMatchSpec(COOP_TEST_SPEC, 2, simCities());
    const checkpoint = save(createWorld(spec, coopSeats(2), "region", "epoch"));
    Object.assign(checkpoint.spec, { territorialVersion });
    expect(() => savedMatchSpec(checkpoint)).toThrow();
  },
);

test("four California cities inherit unique dams on the shared map and resume with those sites", () => {
  const spec = newMatchSpec(
    {
      ...COOP_TEST_SPEC,
      customScenario: withRegionalStartingFleet({
        ...COOP_TEST_SPEC.customScenario!,
        startingYear: 2025,
        seed: 61,
      }),
    },
    4,
    simCities(),
  );
  const world = createWorld(spec, coopSeats(4), "california", "opening");
  expect(world.grids.map(({ location }) => location.id)).toEqual([
    "SF",
    "Sacramento",
    "Fresno",
    "LA",
  ]);
  const dams = world.grids.flatMap((grid) =>
    grid.facilities.flatMap(({ hydroSiteId, tileId }) => {
      if (!hydroSiteId) return [];
      expect(multiplayerTerritoryTile(grid, tileId)).toMatchObject({
        siteKind: "hydro",
        hydroSiteId,
      });
      return [hydroSiteId];
    }),
  );
  expect(dams.length).toBeGreaterThan(1);
  expect(new Set(dams).size).toBe(dams.length);
  const owner = world.grids.findIndex((grid) =>
    grid.facilities.some((f) => f.fuel === "Hydro"),
  );
  const grid = world.grids[owner];
  const dam = grid.facilities.find((f) => f.fuel === "Hydro")!;
  const peer = roomView(
    world,
    world.seats[(owner + 1) % world.seats.length].id,
  ).game!;
  const years =
    (grid.date.minute - dam.minuteOperational!) /
    (TICKS_PER_YEAR * TICK_MINUTES);
  expect(
    peer.multiplayer!.tileFacilities![dam.tileId!]!.reservoirLevel,
  ).toBeCloseTo(
    dam.reservoirWh! / (dam.reservoirCapacityWh! * (1 - 0.005 * years)),
    8,
  );
  const resumed = hydrateWorld(save(world));
  const forecast = generateForecastTimeline(
    grid,
    currentTick(grid)!.cash,
    currentTick(grid)!.customers,
    3,
  );
  for (const { id } of resumed.seats)
    expect(send(resumed, id, { kind: "ready" })).toBeUndefined();
  stepWorld(resumed);
  expect(resumed.grids[owner].date.minute).toBe(
    grid.date.minute + TICK_MINUTES,
  );
  expect(currentTick(resumed.grids[owner])!.hydroReservoirCapacityWh).toBe(
    forecast[1].hydroReservoirCapacityWh,
  );
  const board = multiplayerTerritoryTiles(world.grids[0]);
  for (const grid of hydrateWorld(save(world)).grids) {
    expect(multiplayerTerritoryTiles(grid)).toEqual(board);
    expect(
      multiplayerBuildAvailability(grid, {
        name: "Solar",
        fuel: "Sun",
        peakW: 1e6,
      }).remaining,
    ).toBeGreaterThanOrEqual(2);
  }
});

test("regional starts site labeled storage and offshore wind on compatible inherited plots", () => {
  const spec = newMatchSpec(
    {
      ...COOP_TEST_SPEC,
      customScenario: {
        ...COOP_TEST_SPEC.customScenario!,
        startingYear: 2025,
        seed: 61,
        facilities: [
          { name: "Pumped Hydro", peakWh: 1e9, label: "Local storage" },
          { name: "Offshore Wind", peakW: 20e6, label: "Coastal wind" },
        ],
      },
    },
    2,
    simCities(),
  );
  const world = createWorld(spec, coopSeats(2), "labeled-fleet", "opening");
  const grid = world.grids[0];
  const tile = (name: string) =>
    multiplayerTerritoryTile(
      grid,
      grid.facilities.find((plant) => plant.name === name)?.tileId,
    );
  expect(tile("Local storage")?.terrain).toMatch(/hills|mountain/);
  expect(tile("Coastal wind")).toMatchObject({
    terrain: "ocean",
    siteKind: "wind",
  });
  expect(() => hydrateWorld(save(world))).not.toThrow();
});

test.each<[string, ScenarioFacilityType, string]>([
  ["Solar", { name: "Solar", peakW: 20e6, label: "" }, "land"],
  ["Geothermal", { fuel: "Geothermal", peakW: 20e6 }, "geothermal"],
])(
  "assigns an opening plot to %s from its installed technology",
  (name, plant, kind) => {
    const spec = newMatchSpec(
      {
        ...COOP_TEST_SPEC,
        customScenario: {
          ...COOP_TEST_SPEC.customScenario!,
          startingYear: 2025,
          seed: 61,
          facilities: [plant],
        },
      },
      2,
      simCities(),
    );
    const world = createWorld(spec, coopSeats(2), "resolved-plot", "opening");
    const [grid] = world.grids;
    const [facility] = grid.facilities;
    expect(facility.name).toBe(name);
    expect(grid.multiplayer!.territorial!.openingSites).toEqual([kind]);
    expect(multiplayerTerritoryTile(grid, facility.tileId)).toBeDefined();
    expect(hydrateWorld(save(world)).grids[0].facilities[0].tileId).toBe(
      facility.tileId,
    );
  },
);

test("the guest's local fleet uses the host's full storage discharge capacity", () => {
  const open = (
    facilities: ScenarioFacilityType[],
    startingFleetSource: "regional" | "manual",
  ) =>
    createWorld(
      newMatchSpec(
        {
          ...COOP_TEST_SPEC,
          customScenario: {
            ...COOP_TEST_SPEC.customScenario!,
            startingYear: 2025,
            startingCustomers: 500_000,
            startingFleetSource,
            seed: 61,
            facilities,
          },
        },
        2,
        simCities(),
      ),
      coopSeats(2),
      "storage-budget",
      "opening",
    );
  const world = open(
    [
      { name: "Pumped Hydro", peakWh: 40e6 },
      { name: "Battery", peakWh: 400e6 },
    ],
    "manual",
  );
  expect(world.grids[0].facilities.map(({ peakW }) => peakW)).toEqual([
    4e6, 100e6,
  ]);
  const equivalent = open(
    [
      { name: "Natural Gas Peaker", peakW: 4e6 },
      { name: "Natural Gas Peaker", peakW: 100e6 },
    ],
    "regional",
  );
  const fleet = (grid: GameType) =>
    grid.facilities.map(({ name, peakW }) => [name, peakW]);
  expect(fleet(world.grids[1])).toEqual(fleet(equivalent.grids[1]));
});

test("a portable manual fleet cannot restore a regional opening reserve", () => {
  const spec = newMatchSpec(
    {
      ...COOP_TEST_SPEC,
      customScenario: {
        ...COOP_TEST_SPEC.customScenario!,
        startingFleetSource: "manual",
        facilities: [
          { name: "Natural Gas Peaker", fuel: "Natural Gas", peakW: 20e6 },
        ],
      },
    },
    2,
    simCities(),
  );
  const world = createWorld(spec, coopSeats(2), "portable-fleet", "opening");
  const backup = (grid: GameType) =>
    grid.multiplayer!.territorial!.regionalOpening!.backupW;
  expect(hydrateWorld(save(world)).grids.map(backup)).toEqual([
    [0, 0],
    [0, 0],
  ]);
  const checkpoint = save(world);
  for (const grid of checkpoint.grids) backup(grid)[1] = 10e6;
  expect(() => hydrateWorld(checkpoint)).toThrow(
    /invalid grids or connections/,
  );
});

/**
 * Claim the shortest open route from a company's land to a tile `goal` accepts, using the real
 * claim rule at every step.
 */
function claimUntil(
  world: World,
  seat: string,
  goal: (tile: ReturnType<typeof multiplayerTerritoryTiles>[number]) => boolean,
) {
  const view = roomView(world, seat).game!;
  const board = multiplayerTerritoryTiles(view);
  const territorial = view.multiplayer!.territorial!;
  const owned = new Set(multiplayerOwnedTileIds(view));
  const queue = board
    .filter((tile) => owned.has(tile.id))
    .map((tile) => ({ tile, path: [] as FrontierTerritoryId[] }));
  const seen = new Set(owned);
  for (const { tile, path } of queue) {
    if (goal(tile)) {
      for (const id of path) claim(world, seat, id);
      return tile;
    }
    const reached = {
      ...view,
      multiplayer: {
        ...view.multiplayer!,
        territorial: {
          ...territorial,
          claims: path.map((tileId) => ({ tileId, price: 1, minute: 0 })),
        },
      },
    };
    for (const next of board) {
      if (
        seen.has(next.id as FrontierTerritoryId) ||
        territoryHexDistance(tile, next) !== 1 ||
        !multiplayerClaimQuote(reached, next.id)
      )
        continue;
      seen.add(next.id as FrontierTerritoryId);
      queue.push({
        tile: next,
        path: [...path, next.id as FrontierTerritoryId],
      });
    }
  }
  throw new Error("Fixture company cannot reach the goal");
}

// Both setups serve the host's first year. A hand-built one with storage also gives the other
// cities their own local mix.
test.each([
  [
    "auto-sized",
    () => {
      const setup = {
        ...COOP_TEST_SPEC.customScenario!,
        startingCustomers: 1_000_000,
        startingFleetSource: "regional" as const,
        seed: 61,
      };
      return { ...setup, facilities: sizeCustomGameFleet(setup, setup.seed) };
    },
  ],
  [
    "hand-built",
    () => ({
      ...COOP_TEST_SPEC.customScenario!,
      startingFleetSource: "manual" as const,
      seed: 61,
      facilities: [
        {
          name: "Natural Gas Peaker",
          fuel: "Natural Gas" as const,
          peakW: 75e6,
        },
        { name: "Pumped Hydro", peakWh: 40e6 },
      ],
    }),
  ],
])(
  "every company can serve its first year when the host's fleet is %s",
  (_setup, customScenario) => {
    const world = createWorld(
      newMatchSpec(
        { ...COOP_TEST_SPEC, customScenario: customScenario() },
        4,
        simCities(),
      ),
      coopSeats(4),
      "california-demand",
      "opening",
    );
    expect(
      world.grids.map((grid) => {
        const { cash, customers } = grid.timeline[0];
        const year = generateNewTimeline(
          cloneDeep(grid),
          cash,
          customers,
          TICKS_PER_YEAR,
        );
        return [
          grid.location.id,
          startingForecast.summarizeYearOneOutlook(year).worstShortfallW,
        ];
      }),
    ).toEqual([
      ["SF", 0],
      ["Sacramento", 0],
      ["Fresno", 0],
      ["LA", 0],
    ]);
    // A restore rebuilds the saved opening. Forecasting it again would let a later balance
    // change lay out a different one and reject the save.
    const forecasts = [
      jest.spyOn(startingForecast, "forecastCustomGameYearOne"),
      jest.spyOn(startingForecast, "forecastCustomGameTimeline"),
    ];
    try {
      const restored = hydrateWorld(save(world));
      expect(restored.grids.map(multiplayerOwnedTileIds)).toEqual(
        world.grids.map(multiplayerOwnedTileIds),
      );
      expect(forecasts.map((forecast) => forecast.mock.calls.length)).toEqual([
        0, 0,
      ]);
    } finally {
      forecasts.forEach((forecast) => forecast.mockRestore());
    }
  },
);

test("the placed Brussels fleet serves year one and funds the same regional starting grid on restore", () => {
  const location = getSimLocation("Amsterdam")!;
  loadSimData(location);
  const setup = {
    ...COOP_TEST_SPEC.customScenario!,
    startingYear: 2020,
    startingCustomers: 500_000,
    startingFleetSource: "regional" as const,
    location,
    locationId: location.id,
    seed: 61,
  };
  const spec = newMatchSpec(
    {
      ...COOP_TEST_SPEC,
      customScenario: {
        ...setup,
        facilities: sizeCustomGameFleet(setup, setup.seed),
      },
    },
    4,
    simCities(),
  );
  spec.regionalLocations!.forEach(loadSimData);
  const world = createWorld(spec, coopSeats(4), "placed-year-one", "opening");
  expect(
    world.grids.map((grid) => {
      const { cash, customers } = grid.timeline[0];
      const timeline = generateNewTimeline(
        grid,
        cash,
        customers,
        TICKS_PER_YEAR,
      );
      return [
        grid.location.id,
        startingForecast.summarizeYearOneOutlook(timeline).worstShortfallW,
      ];
    }),
  ).toEqual([
    ["Amsterdam", 0],
    ["Rotterdam", 0],
    ["Brussels", 0],
    ["Cologne", 0],
  ]);
  expect(hydrateWorld(save(world)).grids.map(multiplayerOwnedTileIds)).toEqual(
    world.grids.map(multiplayerOwnedTileIds),
  );
  let opening!: World;
  expect(() => {
    opening = createWorld(
      { ...spec, buildStartingGrid: true },
      world.seats,
      world.matchId,
      world.epoch,
    );
  }).not.toThrow();
  const regionalOpening = (grid: GameType) =>
    grid.multiplayer!.territorial!.regionalOpening;
  expect(opening.grids.map(regionalOpening)).toEqual(
    world.grids.map(regionalOpening),
  );
  expect(opening.grids.map(multiplayerOwnedTileIds)).toEqual(
    world.grids.map(multiplayerOwnedTileIds),
  );
  expect(opening.grids.map(({ facilities }) => facilities)).toEqual([
    [],
    [],
    [],
    [],
  ]);
  expect(opening.grids.map((grid) => currentTick(grid)!.cash)).toEqual(
    world.grids.map((grid) =>
      Math.round(
        setup.cash +
          grid.facilities.reduce(
            (total, plant) =>
              total +
              plant.buildCost *
                getTerrainModifiers(grid, plant.fuel, plant.tileId).buildCost,
            0,
          ),
      ),
    ),
  );
  const restoredOpening = hydrateWorld(save(opening));
  expect(restoredOpening.grids.map(regionalOpening)).toEqual(
    opening.grids.map(regionalOpening),
  );
});

// Los Angeles and San Francisco list different dams. Warsaw has no dam list of its own.
test.each([
  ["LA", "SF"],
  ["Krakow", "Warsaw"],
])(
  "a company from %s's neighbor %s can build and restore a dam it claims",
  (hostId, guestId) => {
    const [location, neighbor] = [hostId, guestId].map((id) => {
      loadSimData(id);
      return getSimLocation(id)!;
    });
    const world = createWorld(
      newMatchSpec(
        {
          ...COOP_TEST_SPEC,
          customScenario: {
            ...COOP_TEST_SPEC.customScenario!,
            locationId: location.id,
            location,
            seed: 61,
          },
        },
        2,
        [location, neighbor],
      ),
      coopSeats(2),
      "shared-dams",
      "opening",
    );
    const local = new Set(
      resolveHydroInventory(world.grids[1].location)?.siteIds,
    );
    const dam = claimUntil(
      world,
      "1",
      (tile) => !!tile.hydroSiteId && !local.has(tile.hydroSiteId),
    );
    const hydro = { name: "Hydro", fuel: "Hydro" as const, peakW: 1e6 };
    expect(
      multiplayerBuildAvailability(roomView(world, "1").game!, hydro, dam.id),
    ).toMatchObject({ buildable: true });
    expect(
      action(world, "1", "buildFacility", {
        facility: hydro,
        financed: false,
        tileId: dam.id,
      }),
    ).toBeUndefined();
    expect(
      restoreWorld(save(world), "restored").grids[1].facilities.find(
        ({ tileId }) => tileId === dam.id,
      ),
    ).toMatchObject({ hydroSiteId: dam.hydroSiteId });
  },
);

test("rejects retired Valley matches on creation and checkpoint restore", () => {
  const valley = { scenarioId: 116, difficulty: "Employee" as const };
  const mod = modScenario(
    modPackage({
      id: "retired-valley-coop",
      baseScenarioId: 116,
      seed: 61,
    }),
  );
  const checkpoint = save(create());
  for (const spec of [valley, { ...COOP_TEST_SPEC, customScenario: mod }]) {
    expect(() => createWorld(spec, coopSeats(2), "valley", "start")).toThrow(
      /Choose a scenario or custom game/,
    );
    expect(() => hydrateWorld({ ...checkpoint, spec })).toThrow(
      /Choose a scenario or custom game/,
    );
  }
});

test("rejects a malformed mod before checking scenario eligibility", () => {
  const customScenario = { ...COOP_TEST_SPEC.customScenario! };
  Object.assign(customScenario, { mod: {} });
  expect(() =>
    createWorld(
      { ...COOP_TEST_SPEC, customScenario },
      coopSeats(2),
      "malformed-mod",
      "start",
    ),
  ).toThrow("Choose a scenario or custom game to play together");
});

test.each([
  "acceptedAgreements",
  "agreementAccounts",
  "agreementDispatchOrder",
])("rejects settlement fields on a hosted grid (%s)", (field) => {
  const checkpoint = save(create());
  Object.assign(checkpoint.grids[0].transmission!, { [field]: {} });
  expect(() => hydrateWorld(checkpoint)).toThrow();
});

test("fades from each player's property and leaves the fade unchanged when a link operates", () => {
  const world = create();
  const game = roomView(world, "0").game!;
  const other = roomView(world, "1").game!;
  const home = other.multiplayer!.territorial!.homeTileId;
  const distances = (grid: typeof game) =>
    Object.fromEntries(
      multiplayerTerritoryViews(grid).map(({ tile, visibilityDistance }) => [
        tile.id,
        visibilityDistance,
      ]),
    );
  const before = distances(game);
  expect(before[home]).toBe(3);
  expect(distances(other)[home]).toBe(0);
  expect(new Set(Object.values(before))).toEqual(new Set([0, 1, 2, 3]));
  const peers = game.multiplayer!.peers!.map((peer) => ({
    ...peer,
    connected: true,
    ratingW: peer.corridor.capacityW,
  }));
  expect(
    distances({ ...game, multiplayer: { ...game.multiplayer!, peers } }),
  ).toEqual(before);
  const target = multiplayerTerritoryTiles(game).find(
    ({ id }) => multiplayerClaimQuote(game, id)?.purchases.length === 1,
  )!.id;
  expect(before[target]).toBe(1);
  claim(world, "0", target);
  expect(distances(roomView(world, "0").game!)[target]).toBe(0);
});

test("preserves the sampled territory board across current-format saves", () => {
  loadSimData("PIT");
  try {
    const spec: MatchSpec = {
      ...COOP_TEST_SPEC,
      customScenario: {
        ...COOP_TEST_SPEC.customScenario!,
        locationId: "PIT",
        facilities: [{ name: "Solar", fuel: "Sun", peakW: 50e6 }],
      },
    };
    const seats = coopSeats(4);
    const pinnedTile = "frontier:2:-2";
    const v1 = createWorld(
      { ...spec, territorialVersion: 1 },
      seats,
      "pit-1",
      "epoch",
    );
    const savedV1 = save(v1);
    expect(savedV1.grids[3].multiplayer?.territorial?.startingTileIds).toEqual([
      "frontier:3:-3",
      "frontier:2:-3",
      pinnedTile,
      "frontier:4:-4",
    ]);
    const restored = hydrateWorld(savedV1);
    expect(restored.grids[3].multiplayer?.territorial).toEqual(
      v1.grids[3].multiplayer?.territorial,
    );
    expect(
      multiplayerTerritoryTile(restored.grids[3], pinnedTile)?.terrain,
    ).not.toBe("river");

    const v2 = createWorld(
      { ...spec, territorialVersion: 2 },
      seats,
      "pit-2",
      "epoch",
    );
    expect(v2.spec.territorialVersion).toBe(2);
    expect(v2.grids[3].multiplayer?.territorial?.startingTileIds).not.toContain(
      pinnedTile,
    );
    expect(multiplayerTerritoryTile(v2.grids[3], pinnedTile)?.terrain).toBe(
      "river",
    );
    expect(multiplayerTerritoryTiles(hydrateWorld(save(v2)).grids[3])).toEqual(
      multiplayerTerritoryTiles(v2.grids[3]),
    );
    const v3 = createWorld(
      { ...spec, territorialVersion: 3 },
      seats,
      "pit-3",
      "epoch",
    );
    expect(v3.spec.territorialVersion).toBe(3);
    expect(multiplayerTerritoryTiles(v3.grids[0])).not.toEqual(
      multiplayerTerritoryTiles(v2.grids[0]),
    );
    expect(multiplayerTerritoryTiles(hydrateWorld(save(v3)).grids[0])).toEqual(
      multiplayerTerritoryTiles(v3.grids[0]),
    );
  } finally {
    loadSimData("SF");
  }
});

test("shared maps scale with the roster and leave five rings beyond every company", () => {
  let smallerBoardSize = 0;
  for (const seats of [2, 3, 4]) {
    const world = createWorld(
      newMatchSpec(COOP_TEST_SPEC, seats, simCities()),
      coopSeats(seats),
      "territorial-SF",
      "opening",
    );
    const board = multiplayerTerritoryTiles(world.grids[0]);
    const byId = new Map(board.map((tile) => [tile.id, tile]));
    expect(board.length).toBeGreaterThan(smallerBoardSize);
    smallerBoardSize = board.length;
    for (const grid of world.grids) {
      expect(multiplayerTerritoryTiles(grid)).toEqual(board);
      for (const id of grid.multiplayer!.territorial!.startingTileIds) {
        const tile = byId.get(id)!;
        for (const { q, r } of regionalHexes(5))
          expect(byId.has(`frontier:${tile.q + q}:${tile.r + r}`)).toBe(true);
      }
    }
  }
});

function send(world: World, seat: string, command: Command) {
  return applyCommand(world, seat, {
    matchId: world.matchId,
    epoch: world.epoch,
    sequence: (world.sequences[seat] ?? 0) + 1,
    command,
  });
}

function action(world: World, seat: string, name: string, payload: unknown) {
  return send(world, seat, { kind: "action", name, payload });
}

test.each([
  ["Natural Gas Peaker", ["combinedCycle"], "Natural Gas CC"],
  ["Coal", ["coalToGasCC"], "Natural Gas CC"],
  ["Coal", ["coalToGasPeaker"], "Natural Gas Peaker"],
  ["Coal", ["coalToGasPeaker", "combinedCycle"], "Natural Gas CC"],
] as const)(
  "restores a grandfathered %s after %j at its physical site",
  (name, upgrades, expectedName) => {
    const world = createWorld(
      {
        ...COOP_TEST_SPEC,
        territorialVersion: 1,
        customScenario: {
          ...COOP_TEST_SPEC.customScenario!,
          cash: 30e9,
          facilities: [
            {
              name,
              fuel: name === "Coal" ? "Coal" : "Natural Gas",
              peakW: name === "Coal" ? 3e9 : 2e9,
            },
            { name: "Natural Gas CC", fuel: "Natural Gas", peakW: 2e9 },
          ],
        },
      },
      coopSeats(2),
      "inherited-retrofit",
      "opening",
    );
    const seat = world.seats[0].id;
    const opening = world.grids[0].facilities.find(
      (plant) => plant.name === name,
    )!;
    const plant = () =>
      world.grids[0].facilities.find(({ id }) => id === opening.id)!;
    for (const { id } of world.seats)
      expect(
        send(world, id, { kind: "speed", speed: "NORMAL" }),
      ).toBeUndefined();
    for (const upgrade of upgrades satisfies readonly FacilityUpgradeType[]) {
      expect(
        action(world, seat, "retrofitFacility", {
          facilityId: opening.id,
          upgrade,
        }),
      ).toBeUndefined();
      const completion = plant().upgradeInProgress!.completesMinute;
      expect(() => hydrateWorld(save(world))).not.toThrow();
      while (world.grids[0].date.minute <= completion && !world.paused)
        stepWorld(world);
      expect(plant().upgradeInProgress).toBeUndefined();
    }
    expect(plant()).toMatchObject({
      id: opening.id,
      peakW: upgrades[0] === "coalToGasPeaker" ? 2e9 : opening.peakW,
      tileId: opening.tileId,
      name: expectedName,
    });
    const restored = restoreWorld(
      save(world),
      "restored",
      coopSeats(2, "new-"),
    );
    expect(
      restored.grids[0].facilities.find(({ id }) => id === opening.id),
    ).toEqual(plant());

    const tampered = save(world);
    const savedGrid = tampered.grids[0];
    const savedPlant = savedGrid.facilities.find(
      ({ id }) => id === opening.id,
    )!;
    savedPlant.peakW += 100e6;
    expect(() => hydrateWorld(tampered)).toThrow(/invalid grids/i);
    savedPlant.peakW = plant().peakW;
    savedPlant.tileId = multiplayerOwnedTileIds(savedGrid).find(
      (tileId) =>
        tileId !== savedGrid.multiplayer!.territorial!.homeTileId &&
        savedGrid.facilities.every((facility) => facility.tileId !== tileId),
    );
    expect(savedPlant.tileId).toBeDefined();
    expect(() => hydrateWorld(tampered)).toThrow(/invalid grids/i);
    savedPlant.tileId = opening.tileId;
    savedPlant.id += 100;
    expect(() => hydrateWorld(tampered)).toThrow(/invalid grids/i);
    savedPlant.id = opening.id;
    Object.assign(savedPlant, {
      name: "Oil",
      fuel: "Oil",
      gasCycle: undefined,
    });
    expect(() => hydrateWorld(tampered)).toThrow(/invalid grids/i);
  },
);

test("opens empty grids, spends the opening budget instantly, and keeps regular builds after everyone is ready", () => {
  const spec: MatchSpec = { ...COOP_TEST_SPEC, territorialVersion: 3 };
  const seats = coopSeats(2);
  const standard = createWorld(spec, seats, "starting-grids", "opening");
  const world = createWorld(
    { ...spec, buildStartingGrid: true },
    seats,
    "starting-grids",
    "opening",
  );
  expect(world.grids.map(({ facilities }) => facilities)).toEqual([[], []]);
  const [company, guest] = seats;
  const [grid] = world.grids;
  const minute = grid.date.minute;
  const budgets = standard.grids.map((game) =>
    Math.round(
      spec.customScenario!.cash +
        game.facilities.reduce(
          (total, plant) =>
            total +
            plant.buildCost *
              getTerrainModifiers(game, plant.fuel, plant.tileId).buildCost,
          0,
        ),
    ),
  );
  expect(world.grids.map((game) => currentTick(game)!.cash)).toEqual(budgets);
  expect(currentTick(grid)!.customers).toBe(
    spec.customScenario!.startingCustomers,
  );
  expect(multiplayerOwnedTileIds(grid)).toEqual(
    multiplayerOwnedTileIds(standard.grids[0]),
  );
  const quote = GENERATORS(grid, 20e6, [], []).find(
    ({ name }) => name === "Solar",
  )!;
  const site = multiplayerBuildAvailability(grid, quote).tileId;
  expect(site).toBeDefined();
  const build = (financed: boolean) => ({
    facility: selectProject(quote),
    tileId: site,
    financed,
    reviewKey: facilityConstructionReview(grid, quote, financed, site).key,
  });
  expect(action(world, company.id, "buildFacility", build(true))).toMatch(
    /pay cash/i,
  );
  expect(
    action(world, company.id, "buildFacility", build(false)),
  ).toBeUndefined();
  expect(world.grids[0].facilities[0]).toMatchObject({
    minuteOperational: minute,
    yearsToBuildLeft: 0,
    loanAmountLeft: 0,
  });
  expect(currentTick(world.grids[0])!.cash).toBe(budgets[0] - quote.buildCost);
  expect(currentTick(world.grids[1])!.cash).toBe(budgets[1]);
  expect(world.grids[1].facilities).toEqual([]);
  const invalid = save(world);
  invalid.ready = seats.map(({ id }) => id);
  expect(() => hydrateWorld(invalid)).toThrow();
  const restored = restoreWorld(save(world), "restored");
  expect(restored.grids[0].facilities).toEqual(world.grids[0].facilities);
  expect(
    roomView(restored, company.id).game?.multiplayer?.buildingStartingGrid,
  ).toBe(true);

  expect(
    send(restored, company.id, { kind: "speed", speed: "FAST" }),
  ).toBeUndefined();
  expect(restored.ready).toEqual([]);
  expect(send(restored, company.id, { kind: "ready" })).toBeUndefined();
  expect(
    action(
      restored,
      company.id,
      "sellFacility",
      restored.grids[0].facilities[0].id,
    ),
  ).toMatch(/clear your ready status/i);
  stepWorld(restored);
  expect(restored.grids[0].date.minute).toBe(minute);
  expect(send(restored, company.id, { kind: "pause" })).toBeUndefined();
  expect(send(restored, guest.id, { kind: "ready" })).toBeUndefined();
  expect(restored.speed).toBe("PAUSED");
  expect(send(restored, company.id, { kind: "ready" })).toBeUndefined();
  expect(restored.speed).toBe("NORMAL");
  expect(
    roomView(restored, company.id).game?.multiplayer?.buildingStartingGrid,
  ).toBeUndefined();
  const guestSite = multiplayerBuildAvailability(
    restored.grids[1],
    quote,
  ).tileId;
  const guestQuote = getBuildFacilityQuote(
    restored.grids[1],
    selectProject(quote),
    undefined,
    guestSite,
  )!;
  expect(
    action(restored, guest.id, "buildFacility", {
      facility: selectProject(guestQuote),
      tileId: guestSite,
      financed: false,
      reviewKey: facilityConstructionReview(
        world.grids[1],
        guestQuote,
        false,
        guestSite,
      ).key,
    }),
  ).toMatch(/terms changed/i);
  expect(restored.grids[1].facilities).toEqual([]);
  expect(currentTick(restored.grids[1])!.cash).toBe(budgets[1]);
  expect(
    action(restored, guest.id, "buildFacility", {
      ...build(false),
      tileId: guestSite,
      reviewKey: facilityConstructionReview(
        restored.grids[1],
        guestQuote,
        false,
        guestSite,
      ).key,
    }),
  ).toBeUndefined();
  expect(restored.grids[1].facilities[0].yearsToBuildLeft).toBeGreaterThan(0);
  stepWorld(restored);
  expect(restored.grids[0].date.minute).toBe(minute + TICK_MINUTES);
  expect(
    restoreWorld(save(restored), "again").grids[0].multiplayer
      ?.buildingStartingGrid,
  ).toBeUndefined();
});

test.each([
  ["mixed", COOP_TEST_SPEC.customScenario!.facilities, 2],
  [
    "baseload",
    [
      { name: "Coal", fuel: "Coal" as const, peakW: 100e6 },
      { name: "Nuclear", fuel: "Uranium" as const, peakW: 100e6 },
      { name: "Natural Gas Peaker", fuel: "Natural Gas" as const, peakW: 50e6 },
    ],
    // One company readies and the countdown ends setup for everyone.
    1,
  ],
  [
    "hydro",
    [
      { name: "Hydro", fuel: "Hydro" as const, peakW: 80e6 },
      { name: "Natural Gas CC", fuel: "Natural Gas" as const, peakW: 100e6 },
    ],
    2,
  ],
])(
  "opens a finished %s starting grid already running, like the fleet it replaces",
  (_label, facilities, readied) => {
    const spec: MatchSpec = {
      ...COOP_TEST_SPEC,
      territorialVersion: 3,
      customScenario: { ...COOP_TEST_SPEC.customScenario!, facilities },
    };
    const seats = coopSeats(2);
    const standard = createWorld(spec, seats, "warm-start", "opening");
    const world = createWorld(
      { ...spec, buildStartingGrid: true },
      seats,
      "warm-start",
      "opening",
    );
    // Each company rebuilds what it would have inherited, on the same sites.
    standard.grids.forEach((inherited, i) => {
      for (const plant of [...inherited.facilities].sort(
        (a, b) => a.id - b.id,
      )) {
        const grid = world.grids[i];
        expect(
          multiplayerBuildAvailability(grid, plant, plant.tileId),
        ).toMatchObject({ buildable: true });
        const quote = getBuildFacilityQuote(
          grid,
          selectProject(plant),
          undefined,
          plant.tileId,
        )!;
        expect(
          action(world, seats[i].id, "buildFacility", {
            facility: selectProject(quote),
            tileId: plant.tileId,
            financed: false,
            reviewKey: facilityConstructionReview(
              grid,
              quote,
              false,
              plant.tileId,
            ).key,
          }),
        ).toBeUndefined();
      }
    });
    // New builds join the top of the dispatch order; match the inherited one.
    standard.grids.forEach((inherited, i) => {
      inherited.facilities.forEach((plant, spot) => {
        const from = world.grids[i].facilities.findIndex(
          ({ name }) => name === plant.name,
        );
        if (from !== spot)
          action(world, seats[i].id, "reprioritizeFacility", {
            spotInList: from,
            delta: spot - from,
          });
      });
      expect(world.grids[i].facilities.map(({ name }) => name)).toEqual(
        inherited.facilities.map(({ name }) => name),
      );
    });
    const cash = world.grids.map((grid) => currentTick(grid)!.cash);
    for (const { id } of seats)
      expect(send(standard, id, { kind: "ready" })).toBeUndefined();
    for (const { id } of seats.slice(0, readied))
      expect(send(world, id, { kind: "ready" })).toBeUndefined();
    expireStartingGrid(world, STARTING_GRID_COUNTDOWN_MS);
    expect(world.grids[0].multiplayer?.buildingStartingGrid).toBeUndefined();
    expect(world.grids.map((grid) => currentTick(grid)!.cash)).toEqual(cash);
    const output = (match: World) =>
      match.grids.map((grid) =>
        Object.fromEntries(
          grid.facilities.map((plant) => [
            plant.name,
            [Math.round(plant.currentW / 1e5), plant.committed],
          ]),
        ),
      );
    expect(output(world)).toEqual(output(standard));

    const shortfalls = (match: World) =>
      match.grids.map((grid) => {
        const now = currentTick(grid)!;
        return Math.round(Math.max(0, now.demandW - now.supplyW) / 1e6);
      });
    for (let tick = 0; tick < 4; tick++) {
      stepWorld(standard);
      stepWorld(world);
      expect(shortfalls(world)).toEqual(shortfalls(standard));
    }
    for (const grid of world.grids)
      expect(grid.facilities.map((plant) => plant.lifetimeStarts)).toEqual(
        grid.facilities.map(() => 0),
      );
  },
);

test("rebuilds inherited shared dams at equal output during setup and after play starts", () => {
  const spec: MatchSpec = {
    ...COOP_TEST_SPEC,
    territorialVersion: 3,
    customScenario: {
      ...COOP_TEST_SPEC.customScenario!,
      facilities: [
        // Both smaller than their sites, so the plot's own limit is what applies.
        { name: "Hydro", fuel: "Hydro" as const, peakW: 45e6 },
        { name: "Hydro", fuel: "Hydro" as const, peakW: 75e6 },
      ],
    },
  };
  // Four companies include dams that stood on geothermal and ocean ground.
  const seats = coopSeats(4);
  const standard = createWorld(spec, seats, "dams", "opening");
  const world = createWorld(
    { ...spec, buildStartingGrid: true },
    seats,
    "dams",
    "opening",
  );
  const sites = (match: World) =>
    match.grids.map((grid) =>
      grid.facilities
        .map(({ tileId, hydroSiteId, peakW }) => ({
          tileId,
          hydroSiteId,
          peakW,
        }))
        .sort((a, b) => a.peakW - b.peakW),
    );
  const solar = (i: number) =>
    GENERATORS(world.grids[i], 1e6, [], []).find(
      ({ name }) => name === "Solar",
    )!;
  const rebuild = (
    i: number,
    dam: (typeof standard.grids)[0]["facilities"][0],
  ) => {
    const grid = world.grids[i];
    const quote = getBuildFacilityQuote(
      grid,
      selectProject(dam),
      undefined,
      dam.tileId,
    )!;
    // The plot offers the old dam's size and no more.
    expect(quote.maxPeakW).toBe(dam.peakW);
    return action(world, seats[i].id, "buildFacility", {
      facility: selectProject(quote),
      tileId: dam.tileId,
      financed: false,
      reviewKey: facilityConstructionReview(grid, quote, false, dam.tileId).key,
    });
  };

  standard.grids.forEach((inherited, i) => {
    const grid = world.grids[i];
    // Other builds leave the dam plots free while ordinary land remains.
    expect(inherited.facilities.map(({ tileId }) => tileId)).not.toContain(
      multiplayerBuildAvailability(grid, solar(i)).tileId,
    );
    for (const dam of inherited.facilities) {
      // A bigger dam would be new construction.
      expect(
        multiplayerBuildAvailability(
          grid,
          { ...dam, peakW: dam.peakW + 1e6 },
          dam.tileId,
        ).buildable,
      ).toBe(false);
      expect(multiplayerBuildAvailability(grid, dam, dam.tileId)).toMatchObject(
        { buildable: true },
      );
      expect(rebuild(i, dam)).toBeUndefined();
    }
  });
  expect(sites(world)).toEqual(sites(standard));

  const dam = standard.grids[0].facilities[0];
  const built = () =>
    world.grids[0].facilities.find(({ tileId }) => tileId === dam.tileId)!;
  expect(
    action(world, seats[0].id, "sellFacility", built().id),
  ).toBeUndefined();
  expect(rebuild(0, dam)).toBeUndefined();
  expect(sites(restoreWorld(save(world), "again"))).toEqual(sites(standard));

  for (const { id } of seats)
    expect(send(world, id, { kind: "ready" })).toBeUndefined();
  expect(
    action(world, seats[0].id, "sellFacility", built().id),
  ).toBeUndefined();
  for (const { id } of seats)
    expect(send(world, id, { kind: "speed", speed: "SLOW" })).toBeUndefined();
  const openingMinute = world.grids[0].date.minute;
  stepWorld(world);
  expect(world.grids[0].date.minute).toBeGreaterThan(openingMinute);
  // The opening plot remains reusable after the clock starts.
  expect(
    multiplayerBuildAvailability(world.grids[0], dam, dam.tileId).buildable,
  ).toBe(true);
  expect(multiplayerTerritoryTile(world.grids[0], dam.tileId)).toEqual(
    multiplayerTerritoryTile(standard.grids[0], dam.tileId),
  );
  expect(rebuild(0, dam)).toBeUndefined();
  expect(built().yearsToBuildLeft).toBeGreaterThan(0);
  expect(sites(restoreWorld(save(world), "running"))).toEqual(sites(standard));
});

test("automatic Hydro placement skips a named site already rebuilt on another legacy plot", () => {
  const small = { name: "Hydro", fuel: "Hydro" as const, peakW: 1e6 };
  const large = { ...small, peakW: 10e6 };
  const world = createWorld(
    {
      ...COOP_TEST_SPEC,
      territorialVersion: 3,
      buildStartingGrid: true,
      customScenario: {
        ...COOP_TEST_SPEC.customScenario!,
        locationId: "SF",
        seed: 1,
        startingYear: 2020,
        cash: 10e9,
        facilities: [
          { ...small, hydroSiteId: "dutch-flat-us" },
          ...Array(5).fill(small),
        ],
      },
    },
    coopSeats(4),
    "hydro-placement",
    "opening",
  );
  const oldDam = "frontier:-2:-3";
  const mixed = "frontier:-3:-3";
  const alternative = "frontier:-1:-5";
  const opening = world.grids[0];
  expect(multiplayerTerritoryTile(opening, mixed)).toMatchObject({
    hydroSiteId: "dutch-flat-us",
    inheritedDam: { hydroSiteId: "beardsley-us", maxPeakW: small.peakW },
    maxPeakW: 20e6,
  });
  const rebuild = getBuildFacilityQuote(opening, small, undefined, oldDam)!;
  expect(
    action(world, "0", "buildFacility", {
      facility: small,
      tileId: oldDam,
      financed: false,
      reviewKey: facilityConstructionReview(opening, rebuild, false, oldDam)
        .key,
    }),
  ).toBeUndefined();
  expect(world.grids[0].facilities).toEqual([
    expect.objectContaining({ tileId: oldDam, hydroSiteId: "dutch-flat-us" }),
  ]);

  const grid = world.grids[0];
  expect(multiplayerBuildAvailability(grid, small, mixed).buildable).toBe(true);
  expect(getBuildFacilityQuote(grid, large)?.peakW).toBe(large.peakW);
  const quote = getBuildFacilityQuote(grid, large, undefined, alternative)!;
  expect(quote.peakW).toBe(large.peakW);
  const inherited = hydrateWorld(save(world));
  const dam = getBuildFacilityQuote(grid, small, undefined, mixed)!;
  expect(
    action(inherited, "0", "buildFacility", {
      facility: small,
      tileId: mixed,
      financed: false,
      reviewKey: facilityConstructionReview(grid, dam, false, mixed).key,
    }),
  ).toBeUndefined();
  for (const seat of inherited.seats)
    expect(send(inherited, seat.id, { kind: "ready" })).toBeUndefined();
  const built = hydrateWorld(save(inherited)).grids[0];
  const beardsley = built.facilities.find((f) => f.tileId === mixed)!;
  expect(beardsley.hydroSiteId).toBe("beardsley-us");
  expect(facilityExpansionQuote(built, beardsley.id, 2e6)).toMatchObject({
    status: "unavailable",
    maxSize: 1e6,
  });
  const inventory = multiplayerBuildAvailability(grid, large, mixed);
  const result = action(world, "0", "buildFacility", {
    facility: large,
    financed: false,
    reviewKey: facilityConstructionReview(grid, quote, false, alternative).key,
  });
  expect({ inventory, result }).toMatchObject({
    inventory: {
      buildable: false,
      remaining: 1,
      openLimitW: [small.peakW],
      maxPeakW: small.peakW,
    },
    result: undefined,
  });
  expect(
    restoreWorld(save(world), "restored").grids[0].facilities,
  ).toContainEqual(
    expect.objectContaining({
      tileId: alternative,
      hydroSiteId: "cresta-us",
      peakW: large.peakW,
    }),
  );

  for (const { id } of world.seats)
    expect(send(world, id, { kind: "ready" })).toBeUndefined();
  const smaller = { ...small, peakW: small.peakW / 2 };
  const replacementGrid = world.grids[0];
  const replacementQuote = getBuildFacilityQuote(
    replacementGrid,
    smaller,
    undefined,
    mixed,
  )!;
  expect(
    action(world, "0", "buildFacility", {
      facility: smaller,
      tileId: mixed,
      financed: false,
      reviewKey: facilityConstructionReview(
        replacementGrid,
        replacementQuote,
        false,
        mixed,
      ).key,
    }),
  ).toBeUndefined();
  const plant = () =>
    world.grids[0].facilities.find(({ tileId }) => tileId === mixed)!;
  expect(plant()).toMatchObject({
    hydroSiteId: "beardsley-us",
    peakW: smaller.peakW,
  });
  plant().yearsToBuildLeft = YEARS_PER_TICK / 2;
  stepWorld(world);
  expect(plant().yearsToBuildLeft).toBe(0);
  expect(facilityExpansionQuote(world.grids[0], plant().id, 2e6)).toMatchObject(
    {
      status: "unavailable",
      maxSize: small.peakW,
    },
  );
  const expansion = facilityExpansionQuote(
    world.grids[0],
    plant().id,
    small.peakW,
  );
  if (expansion.status !== "ready") throw new Error(expansion.reason);
  expect(
    action(world, "0", "expandFacility", {
      facilityId: plant().id,
      targetSize: expansion.targetSize,
      quoteKey: expansion.quoteKey,
      financed: false,
    }),
  ).toBeUndefined();
  expect(
    hydrateWorld(save(world)).grids[0].facilities.find(
      ({ tileId }) => tileId === mixed,
    ),
  ).toMatchObject({
    expansionInProgress: expect.objectContaining({ targetPeakW: small.peakW }),
  });
  plant().expansionInProgress!.yearsToBuildLeft = YEARS_PER_TICK / 2;
  stepWorld(world);
  expect(plant()).toMatchObject({
    hydroSiteId: "beardsley-us",
    peakW: small.peakW,
  });
  expect(
    hydrateWorld(save(world)).grids[0].facilities.find(
      ({ tileId }) => tileId === mixed,
    ),
  ).toEqual(plant());
});

test("resumes an already booked expansion on a legacy mixed Hydro plot", () => {
  const seats = coopSeats(4);
  const world = createWorld(
    LEGACY_DAM_TEST_SPEC,
    seats,
    "hydro-placement",
    "opening",
  );
  const mixed = "frontier:-3:-3";
  const dam = () =>
    world.grids[0].facilities.find(({ tileId }) => tileId === mixed)!;
  const facility = { name: "Hydro", fuel: "Hydro", peakW: 1e6 } as const;

  for (const tileId of ["frontier:-2:-3", mixed] as const) {
    const grid = world.grids[0];
    const quote = getBuildFacilityQuote(grid, facility, undefined, tileId)!;
    expect(
      action(world, "0", "buildFacility", {
        facility,
        tileId,
        financed: false,
        reviewKey: facilityConstructionReview(grid, quote, false, tileId).key,
      }),
    ).toBeUndefined();
  }
  expect(dam()).toMatchObject({ hydroSiteId: "beardsley-us", peakW: 1e6 });
  for (const { id } of seats)
    expect(send(world, id, { kind: "ready" })).toBeUndefined();

  // Published builds omitted the inherited site from active expansion quotes.
  const multiplayerTerritoryTileBeforeSpy = multiplayerTerritoryTile;
  const oldTile = jest
    .spyOn(territorialSites, "multiplayerTerritoryTile")
    .mockImplementation((game, id) => {
      const tile = multiplayerTerritoryTileBeforeSpy(game, id);
      return tile?.id === mixed ? { ...tile, inheritedDam: undefined } : tile;
    });
  try {
    const quote = facilityExpansionQuote(world.grids[0], dam().id, 2e6);
    if (quote.status !== "ready") throw new Error(quote.reason);
    expect(
      action(world, "0", "expandFacility", {
        facilityId: dam().id,
        targetSize: quote.targetSize,
        quoteKey: quote.quoteKey,
        financed: false,
      }),
    ).toBeUndefined();
  } finally {
    oldTile.mockRestore();
  }

  const checkpoint = save(world);
  const reopened = hydrateWorld(checkpoint);
  expect(
    reopened.grids[0].facilities.find(({ tileId }) => tileId === mixed),
  ).toMatchObject({
    hydroSiteId: "beardsley-us",
    expansionInProgress: expect.objectContaining({ targetPeakW: 2e6 }),
  });
});

function claim(world: World, seat: string, tileId: FrontierTerritoryId) {
  const quote = multiplayerClaimQuote(roomView(world, seat).game!, tileId);
  expect(quote).toBeDefined();
  expect(action(world, seat, "acquireTile", quote)).toBeUndefined();
}

/** Find a neutral path to the other company's border using the actual generated board. */
function expansionPath(world: World, from = 0, to = 1) {
  const board = multiplayerTerritoryTiles(world.grids[from]);
  const own = multiplayerOwnedTileIds(world.grids[from]);
  const target = new Set(multiplayerOwnedTileIds(world.grids[to]));
  const seen = new Set(world.grids.flatMap(multiplayerOwnedTileIds));
  const queue = board
    .filter((tile) => own.includes(tile.id))
    .map((tile) => ({
      tile,
      path: [] as FrontierTerritoryId[],
    }));
  for (const { tile, path } of queue) {
    if (
      board.some(
        (other) =>
          target.has(other.id) && territoryHexDistance(tile, other) === 1,
      )
    )
      return path;
    for (const next of board) {
      if (
        seen.has(next.id) ||
        !multiplayerTerritoryClaimable(next) ||
        territoryHexDistance(tile, next) !== 1
      )
        continue;
      seen.add(next.id);
      queue.push({ tile: next, path: [...path, next.id] });
    }
  }
  throw new Error("Fixture companies cannot reach a shared border");
}

test.each([2, 3, 4])(
  "starts %i companies with trade only between adjoining opening tiles",
  (count) => {
    const world = create(count);
    const initial = world.grids.map(multiplayerOwnedTileIds);
    expect(new Set(initial.flat()).size).toBe(initial.flat().length);
    expect(initial).toEqual(create(count).grids.map(multiplayerOwnedTileIds));
    expect(world.edges).toHaveLength((count * (count - 1)) / 2);
    for (const edge of world.edges) {
      const [a, b] = [edge.a, edge.b].map(
        (id) => world.grids[world.seats.findIndex((seat) => seat.id === id)],
      );
      const touching = multiplayerOwnedTileIds(a).some((here) =>
        multiplayerOwnedTileIds(b).some(
          (there) =>
            territoryHexDistance(
              multiplayerTerritoryTile(a, here)!,
              multiplayerTerritoryTile(b, there)!,
            ) === 1,
        ),
      );
      expect(edge).toMatchObject({
        disabled: !touching,
        flowW: 0,
        ratingW: touching ? edge.capacityW : 0,
      });
      for (const grid of [a, b])
        expect(
          grid.transmission!.lines.some(
            (l) => l.corridorId === peerCorridorId(edge.id),
          ),
        ).toBe(touching);
    }
    for (const [index, grid] of world.grids.entries()) {
      expect(
        grid.facilities.every((facility) =>
          initial[index].some((id) => id === facility.tileId),
        ),
      ).toBe(true);
      const seat = world.seats[index];
      const view = roomView(world, seat.id).game!;
      const peer = (index + 1) % count;
      const foreign = world.grids[peer].facilities[0].tileId!;
      expect(view.multiplayer!.tileOwners![foreign]?.seat).toBe(
        world.seats[peer].id,
      );
      expect(view.multiplayer!.tileFacilities![foreign]?.name).toBe(
        world.grids[peer].facilities[0].name,
      );
      expect(grid.multiplayer!.tileOwners).toBeUndefined();
    }
    expect(
      hydrateWorld(save(world)).grids.map(multiplayerOwnedTileIds),
    ).toEqual(initial);
  },
);

test("publishes a commissioned reservoir to peers after its plant has gone", () => {
  const world = create(2);
  const [owner] = world.grids;
  const tile = multiplayerTerritoryTiles(owner).find(
    ({ hydroSiteId }) => hydroSiteId,
  )!;
  owner.commissionedHydroSiteIds.push(tile.hydroSiteId!);
  const peer = roomView(world, world.seats[1].id).game!;
  const reservoir = multiplayerTerritoryViews(peer).find(
    (view) => view.tile.id === tile.id,
  )!;
  expect(reservoir.reservoirSite).toBe(true);
  expect(reservoir.facility).toBeUndefined();
  expect(peer.commissionedHydroSiteIds).not.toContain(tile.hydroSiteId);
});

test("opening forecasts reflect each company's wind site before anyone acts", () => {
  const world = createWorld(
    {
      ...COOP_TEST_SPEC,
      territorialVersion: 1,
      customScenario: {
        ...COOP_TEST_SPEC.customScenario!,
        seed: 1,
        facilities: [{ name: "Wind", fuel: "Wind", peakW: 60e6 }],
      },
    },
    coopSeats(4),
    "wind-siting",
    "opening",
  );
  const sites = world.grids.map((grid) => {
    const [current, next] = roomView(world, grid.multiplayer!.seat).game!
      .timeline;
    return {
      terrain: multiplayerTerritoryTile(grid, grid.facilities[0].tileId)
        ?.terrain,
      currentSupply: current.supplyW,
      nextSupply: next.supplyW,
    };
  });
  const hills = sites.find(({ terrain }) => terrain === "hills");
  const forest = sites.find(({ terrain }) => terrain === "forest");
  expect(hills).toBeDefined();
  expect(forest).toBeDefined();
  expect(hills!.currentSupply).toBeGreaterThan(forest!.currentSupply);
  expect(hills!.nextSupply).toBeGreaterThan(forest!.nextSupply);
});

const adjacentSolar = { name: "Solar", fuel: "Sun", peakW: 1e6 } as const;

test("co-op project maps price buildable adjacent tiles alongside owned sites", () => {
  const world = create();
  const game = roomView(world, "0").game!;
  const views = multiplayerTerritoryViews(game);
  const candidate = views.find(
    ({ tile, connectable, reserved }) =>
      connectable && !reserved && tileFitsFacility(tile, adjacentSolar),
  )!;
  const claim = multiplayerClaimQuote(game, candidate.tile.id)!;
  const sites = projectMapSites(game, adjacentSolar, views);
  expect(sites.get(candidate.tile.id)).toMatchObject({
    owned: false,
    connection: claim,
    connectionCost: claim.price,
  });
  const offered = sites.get(candidate.tile.id)!;
  expect(projectSiteQuote(game, adjacentSolar, candidate.tile.id)).toEqual(
    offered,
  );
  expect(projectSiteCapitalCost(offered)).toBe(
    offered.facility.buildCost + claim.price,
  );
  expect([...sites.values()].some(({ owned }) => owned)).toBe(true);
  expect(
    [...sites.values()].every(({ tile }) =>
      views.some(
        (view) => view.tile.id === tile.id && (view.owned || view.connectable),
      ),
    ),
  ).toBe(true);
});

test.each([
  [false, false],
  [false, true],
  [true, false],
])(
  "the host settles a combined claim and build with starting-grid=%s, financed=%s",
  (buildingStartingGrid, financed) => {
    const world = createWorld(
      {
        ...COOP_TEST_SPEC,
        territorialVersion: 1,
        buildStartingGrid: buildingStartingGrid,
      },
      coopSeats(2),
      "adjacent-build",
      "opening",
    );
    const game = roomView(world, "0").game!;
    const candidate = multiplayerTerritoryViews(game).find(
      ({ tile, route, reserved }) =>
        route?.tileIds.length === 3 &&
        !reserved &&
        tileFitsFacility(tile, adjacentSolar),
    )!.tile;
    const claim = multiplayerClaimQuote(game, candidate.id)!;
    const facility = getBuildFacilityQuote(
      game,
      adjacentSolar,
      undefined,
      candidate.id,
    )!;
    const construction = facilityConstructionReview(
      game,
      facility,
      financed,
      candidate.id,
    );
    const order = {
      facility: adjacentSolar,
      tileId: candidate.id,
      financed,
      reviewKey: construction.key,
      connectionQuoteKey: claim.quoteKey,
    };
    const before = currentTick(world.grids[0])!.cash;
    const required = claim.price + construction.terms.amountDue;
    const short = hydrateWorld(save(world));
    currentTick(short.grids[0])!.cash = required - 1;
    expect(action(short, "0", "buildFacility", order)).toMatch(/cash/i);
    expect(currentTick(short.grids[0])!.cash).toBe(required - 1);
    expect(short.grids[0].multiplayer!.territorial!.claims).toEqual([]);
    expect(short.grids[0].facilities).toHaveLength(game.facilities.length);
    expect(
      action(world, "0", "buildFacility", { ...order, reviewKey: "old terms" }),
    ).toMatch(/review/i);
    expect(currentTick(world.grids[0])!.cash).toBe(before);

    expect(action(world, "0", "buildFacility", order)).toBeUndefined();
    const built = world.grids[0];
    expect(built.facilities).toHaveLength(game.facilities.length + 1);
    expect(built.facilities[0]).toMatchObject({
      name: "Solar",
      tileId: candidate.id,
    });
    expect(built.facilities[0].yearsToBuildLeft > 0).toBe(
      !buildingStartingGrid,
    );
    const site = multiplayerTerritoryViews(built).find(
      (view) => view.tile.id === candidate.id,
    )!;
    expect(site.developed).toBe(buildingStartingGrid);
    expect(!!site.connection).toBe(!buildingStartingGrid);
    expect(currentTick(built)!.cash).toBeCloseTo(before - required, 2);
    const claims = claim.purchases.map(({ tileId, price }) => ({
      tileId,
      price,
      minute: game.date.minute,
      ...(buildingStartingGrid && { setup: true }),
    }));
    expect(claims).toHaveLength(3);
    expect(built.facilities[0].yearsToBuildLeft).toBeCloseTo(
      buildingStartingGrid ? 0 : facility.yearsToBuild + claim.buildMonths / 12,
    );
    expect(built.multiplayer!.territorial!.claims).toEqual(claims);
    expect(
      roomView(world, "1").game!.multiplayer!.tileOwners![candidate.id]?.seat,
    ).toBe("0");
    expect(
      hydrateWorld(save(world)).grids[0].multiplayer!.territorial!.claims,
    ).toEqual(built.multiplayer!.territorial!.claims);
    expect(action(world, "0", "buildFacility", order)).toMatch(
      /unavailable|changed/i,
    );
    expect(currentTick(world.grids[0])!.cash).toBeCloseTo(before - required, 2);
  },
);

test("a competing shared claim invalidates the combined order without charging the loser", () => {
  const world = create();
  const first = roomView(world, "0").game!;
  const candidate = multiplayerTerritoryTiles(first).find(
    (tile) =>
      tileFitsFacility(tile, adjacentSolar) &&
      multiplayerClaimQuote(first, tile.id),
  )!;
  const reviewed = projectSiteQuote(first, adjacentSolar, candidate.id);
  if (!reviewed.facility || !reviewed.connection)
    throw new Error("Expected a shared adjacent quote");
  const order = {
    facility: adjacentSolar,
    tileId: candidate.id,
    financed: false,
    reviewKey: projectReview(first, reviewed, false).buildKey,
    connectionQuoteKey: reviewed.connection.quoteKey,
  };
  const cash = currentTick(world.grids[0])!.cash;
  claimUntil(world, "1", ({ id }) => id === candidate.id);
  expect(action(world, "0", "buildFacility", order)).toMatch(/unavailable/i);
  expect(currentTick(world.grids[0])!.cash).toBe(cash);
  expect(world.grids[0].facilities).toHaveLength(first.facilities.length);
  expect(
    roomView(world, "0").game!.multiplayer!.tileOwners![candidate.id]?.seat,
  ).toBe("1");
});

test("a host orders competing claims and charges only the winning company", () => {
  const world = create();
  const board = multiplayerTerritoryTiles(world.grids[0]);
  const path = expansionPath(world);
  for (const tile of path.slice(0, -1)) claim(world, "0", tile);
  const first = roomView(world, "0").game!;
  const second = roomView(world, "1").game!;
  const candidate = board.find(
    (tile) =>
      multiplayerClaimQuote(first, tile.id)?.purchases.length === 1 &&
      multiplayerClaimQuote(second, tile.id)?.purchases.length === 1,
  )!;
  expect(candidate).toBeDefined();
  const quotes = [first, second].map((grid) =>
    multiplayerClaimQuote(grid, candidate.id)!,
  );
  const cash = world.grids.map((grid) => currentTick(grid)!.cash);
  expect(action(world, "1", "acquireTile", quotes[1])).toBeUndefined();
  expect(action(world, "0", "acquireTile", quotes[0])).toMatch(
    /unavailable|owned/,
  );
  expect(currentTick(world.grids[0])!.cash).toBe(cash[0]);
  expect(currentTick(world.grids[1])!.cash).toBe(cash[1] - quotes[1].price);
  expect(
    roomView(world, "0").game!.multiplayer!.tileOwners![candidate.id]?.seat,
  ).toBe("1");
  expect(
    hydrateWorld(save(world)).grids[1].multiplayer!.territorial!.claims,
  ).toEqual([{ tileId: candidate.id, price: quotes[1].price, minute: 0 }]);
  const forged = save(world);
  forged.grids[0].multiplayer!.territorial!.claims.push({
    tileId: candidate.id,
    price: quotes[0].price,
    minute: 0,
  });
  expect(() => hydrateWorld(forged)).toThrow(/invalid grids/i);
  const incomplete = save(world);
  const malformedClaims: unknown[] =
    incomplete.grids[0].multiplayer!.territorial!.claims;
  malformedClaims.push({
    tileId: "frontier:999:999",
    minute: 0,
  });
  expect(() => hydrateWorld(incomplete)).toThrow(/invalid grids/i);
});

test.each(["Wind", "Battery"])(
  "the catalog and host quote the same automatically selected terrain for %s",
  (name) => {
    const world = create(4);
    const candidates = world.seats.map(({ id }) => {
      const game = roomView(world, id).game!;
      const catalog =
        name === "Wind" ? GENERATORS(game, 5e6, [], []) : STORAGE(game, 100e6);
      const quote = catalog.find((candidate) => candidate.name === name)!;
      const site = multiplayerBuildAvailability(game, quote).tileId!;
      return {
        id,
        game,
        quote,
        site,
        terrain: multiplayerTerritoryTile(game, site)?.terrain,
      };
    });
    const candidate = candidates.find(
      ({ terrain }) =>
        terrain === "forest" || terrain === "hills" || terrain === "mountain",
    );
    expect(candidate).toBeDefined();
    const { id, game, quote, site } = candidate!;
    const placed = getBuildFacilityQuote(game, quote, undefined, site)!;
    expect(quote.buildCost).toBe(placed.buildCost);
    expect(quote.yearsToBuild).toBe(placed.yearsToBuild);
    expect(
      action(world, id, "buildFacility", {
        facility: selectProject(quote),
        financed: false,
        reviewKey: facilityConstructionReview(game, quote, false, site).key,
      }),
    ).toBeUndefined();
    const beforeIds = new Set(game.facilities.map(({ id }) => id));
    const built = roomView(world, id).game!.facilities.find(
      (facility) => !beforeIds.has(facility.id),
    );
    expect(built).toMatchObject({
      tileId: site,
      buildCost: quote.buildCost,
    });
  },
);

test("construction is booked on an owned vacant tile only and exact placements survive restore", () => {
  const world = create();
  const [own, peer] = world.grids;
  const existing = own.facilities.length;
  const peerTile = multiplayerOwnedTileIds(peer)[0];
  const build = { facility: { name: "Wind", peakW: 5e6 }, financed: false };
  expect(
    action(world, "0", "buildFacility", { ...build, tileId: peerTile }),
  ).toBeDefined();
  expect(own.facilities).toHaveLength(existing);
  expect(action(world, "0", "buildFacility", build)).toBeUndefined();
  const added = world.grids[0].facilities.at(-1)!;
  expect(added.tileId).toBeDefined();
  expect(multiplayerOwnedTileIds(world.grids[0])).toContain(added.tileId);
  expect(
    action(world, "0", "buildFacility", { ...build, tileId: added.tileId }),
  ).toBeDefined();
  expect(world.grids[0].facilities).toHaveLength(existing + 1);
  expect(
    restoreWorld(save(world), "restored").grids[0].facilities.at(-1)?.tileId,
  ).toBe(added.tileId);
  const forged = save(world);
  forged.grids[0].facilities.at(-1)!.tileId = peerTile;
  expect(() => hydrateWorld(forged)).toThrow(/invalid grids/i);
});

test.each([
  ["Wind", 1e9],
  ["Battery", 5e9],
] as const)(
  "rejects a booked %s expansion beyond its territorial site capacity",
  (name, forgedSize) => {
    const world = createWorld(
      {
        ...COOP_TEST_SPEC,
        territorialVersion: 1,
        customScenario: {
          ...COOP_TEST_SPEC.customScenario!,
          startingYear: 2035,
          facilities: [
            { name: "Wind", fuel: "Wind", peakW: 60e6 },
            { name: "Battery", peakWh: 50e6 },
          ],
        },
      },
      coopSeats(2),
      "expansion-capacity",
      "opening",
    );
    const [grid] = world.grids;
    const plant = grid.facilities.find((facility) => facility.name === name)!;
    const quote = facilityExpansionQuote(grid, plant.id, 100e6);
    if (quote.status !== "ready") throw new Error(quote.reason);
    expect(
      action(world, "0", "expandFacility", {
        facilityId: plant.id,
        targetSize: quote.targetSize,
        quoteKey: quote.quoteKey,
        financed: false,
      }),
    ).toBeUndefined();
    const checkpoint = save(world);
    const savedPlant = checkpoint.grids[0].facilities.find(
      ({ id }) => id === plant.id,
    )!;
    const project = savedPlant.expansionInProgress!;
    expect(
      hydrateWorld(checkpoint).grids[0].facilities.find(
        ({ id }) => id === plant.id,
      )?.expansionInProgress,
    ).toEqual(project);

    // Keep the stored review terms coherent while exceeding what this tile can host.
    project.targetSize = forgedSize;
    if (isStorage(savedPlant)) {
      project.targetPeakWh = forgedSize;
      project.targetPeakW =
        savedPlant.peakW +
        storagePowerW(name, forgedSize) -
        storagePowerW(name, savedPlant.peakWh);
    } else {
      project.targetPeakW = forgedSize;
    }
    const reviewed = JSON.parse(project.quoteKey);
    reviewed[3] = project.targetSize;
    reviewed[4] = project.targetPeakW;
    project.quoteKey = JSON.stringify(reviewed);
    expect(() => hydrateWorld(checkpoint)).toThrow(/invalid grids/i);
  },
);

test("automatic territorial interties resume only as zero-cost completed links", () => {
  const world = create(4);
  const edge = world.edges.find((entry) => entry.crossing)!;
  const corridorId = peerCorridorId(edge.id);
  expect(hydrateWorld(save(world)).edges).toEqual(world.edges);

  const checkpoint = save(world);
  const linkedGrids = checkpoint.grids.filter((grid) =>
    grid.transmission!.lines.some((line) => line.corridorId === corridorId),
  );
  expect(linkedGrids).toHaveLength(2);
  for (const grid of linkedGrids) {
    const line = grid.transmission!.lines.find(
      (entry) => entry.corridorId === corridorId,
    )!;
    const corridor = grid.multiplayer!.peers!.find(
      (peer) => peer.corridor.id === corridorId,
    )!.corridor;
    expect(corridor.buildCost).toBeGreaterThan(0);
    line.buildCost = corridor.buildCost;
  }
  expect(() => hydrateWorld(checkpoint)).toThrow(/invalid grids/i);
});

test("co-op bills and energizes three Intern towers together at the same time as separate orders", () => {
  const world = createWorld(
    {
      ...COOP_TEST_SPEC,
      difficulty: "Intern",
      territorialVersion: 1,
      buildStartingGrid: false,
    },
    coopSeats(2),
    "parallel-build",
    "opening",
  );
  const game = roomView(world, "0").game!;
  const project = { name: "Wind", fuel: "Wind", peakW: 10e3 } as const;
  const site = [
    ...projectMapSites(game, project, multiplayerTerritoryViews(game)).values(),
  ].find(({ connection }) => connection?.purchases.length === 3)!;
  const route = site.connection!;
  const review = projectReview(game, site, false);
  const split = hydrateWorld(save(world));
  for (const { tileId } of route.purchases) claim(split, "0", tileId);
  const order = {
    facility: project,
    tileId: site.tile.id,
    financed: false,
    reviewKey: review.buildKey,
    connectionQuoteKey: route.quoteKey,
  };
  expect(action(world, "0", "buildFacility", order)).toBeUndefined();
  expect(world.grids[0].multiplayer!.territorial!.claims).toEqual(
    split.grids[0].multiplayer!.territorial!.claims,
  );
  expect(currentTick(world.grids[0])!.cash).toBeCloseTo(
    currentTick(split.grids[0])!.cash - site.facility.buildCost,
    5,
  );
  expect(route.buildMonths).toBe(1);
  expect(review.connects?.minute).toBe(TICK_MINUTES * TICKS_PER_MONTH);
  const missing = save(world);
  missing.grids[0].multiplayer!.territorial!.claims.splice(1, 1);
  expect(() => hydrateWorld(missing)).toThrow();
  const resumed = hydrateWorld(save(world));
  for (const seat of resumed.seats)
    expect(send(resumed, seat.id, { kind: "ready" })).toBeUndefined();
  for (let i = 1; i < TICKS_PER_MONTH; i++) stepWorld(resumed);
  const view = () =>
    multiplayerTerritoryViews(resumed.grids[0]).find(
      ({ tile }) => tile.id === site.tile.id,
    )!;
  expect(view().developed).toBe(false);
  stepWorld(resumed);
  expect(resumed.grids[0].date.minute).toBe(review.connects!.minute);
  expect(view().developed).toBe(true);
  const grid = resumed.grids[0];
  const now = currentTick(grid)!;
  const id = grid.facilities.find((f) => f.tileId === site.tile.id)!.id;
  let forecast: number | undefined;
  const ticks = Math.ceil(
    (review.online.minute - grid.date.minute) / TICK_MINUTES,
  );
  generateForecastTimeline(
    grid,
    now.cash,
    now.customers,
    ticks + 2,
    TICK_MINUTES,
    (state) => {
      forecast ??= state.facilities.find((f) => f.id === id)?.minuteOperational;
    },
  );
  expect(
    grid.facilities.find((f) => f.id === id)?.minuteOperational,
  ).toBeUndefined();
  for (let i = 0; i < ticks; i++) stepWorld(resumed);
  expect(forecast).toBeGreaterThan(review.connects!.minute);
  expect(
    resumed.grids[0].facilities.find((f) => f.id === id)?.minuteOperational,
  ).toBe(forecast);
  expect(
    hydrateWorld(save(resumed)).grids[0].facilities.find((f) => f.id === id)
      ?.minuteOperational,
  ).toBe(forecast);
});

test("resume rejects a default connection that finishes before its only parent", () => {
  let world = createWorld(
    {
      ...COOP_TEST_SPEC,
      territorialVersion: 3,
      buildStartingGrid: false,
      customScenario: {
        ...COOP_TEST_SPEC.customScenario!,
        seed: 1,
        startingYear: 2020,
        cash: 10e9,
      },
    },
    coopSeats(2),
    "board",
    "epoch",
  );
  claim(world, "0", "frontier:1:-6");
  // Resume an existing two-interval line. Its second tower is the only anchor for this child.
  const prior = save(world);
  prior.grids[0].multiplayer!.territorial!.claims[1].connectionMinute =
    4 * TICK_MINUTES * TICKS_PER_MONTH;
  world = hydrateWorld(prior);
  claim(world, "0", "frontier:2:-7");
  // This neighboring order can build in parallel via the first tower.
  claim(world, "0", "frontier:0:-6");
  const saved = save(world);
  const [first, parent, child, parallel] =
    saved.grids[0].multiplayer!.territorial!.claims;
  expect(first.tileId).toBe("frontier:0:-5");
  expect(parent.connectionMinute).toBeDefined();
  expect(child.connectionMinute).toBe(parent.connectionMinute);
  expect(parallel.connectionMinute).toBeUndefined();
  expect(() => hydrateWorld(save(world))).not.toThrow();
  const delayed = multiplayerTerritoryViews(world.grids[0]).find(
    ({ tile }) => tile.id === child.tileId,
  )!;
  expect(delayed.connection).toMatchObject({
    startedMinute: 0,
    towerMinute: 2 * TICK_MINUTES * TICKS_PER_MONTH,
    connectionMinute: parent.connectionMinute,
  });
  for (const seat of world.seats)
    expect(send(world, seat.id, { kind: "ready" })).toBeUndefined();
  for (let i = 0; i < 2 * TICKS_PER_MONTH; i++) stepWorld(world);
  const views = multiplayerTerritoryViews(world.grids[0]);
  expect(views.find(({ tile }) => tile.id === child.tileId)?.developed).toBe(
    false,
  );
  expect(views.find(({ tile }) => tile.id === parallel.tileId)?.developed).toBe(
    true,
  );
  delete child.connectionMinute;
  expect(() => hydrateWorld(saved)).toThrow();
});

test("Intern connects instantly in setup and takes one month after Ready at the same minute", () => {
  let world = createWorld(
    {
      ...COOP_TEST_SPEC,
      difficulty: "Intern",
      territorialVersion: 1,
      buildStartingGrid: true,
    },
    coopSeats(2),
    "setup-intertie",
    "opening",
  );
  for (const tile of expansionPath(world)) claim(world, "0", tile);
  expect(world.edges[0].disabled).toBe(false);
  world = hydrateWorld(save(world));
  const setup = roomView(world, "0").game!;
  expect(setup.multiplayer!.peers![0].connected).toBe(true);
  const id = multiplayerTerritoryViews(setup).find(
    (view) => view.route?.tileIds.length === 1,
  )!.tile.id;
  const before = multiplayerClaimQuote(setup, id)!;
  expect(before.buildMonths).toBe(0);
  for (const seat of world.seats)
    expect(send(world, seat.id, { kind: "ready" })).toBeUndefined();
  expect(world.grids[0].date.minute).toBe(setup.date.minute);
  expect(action(world, "0", "acquireTile", before)).toBeDefined();
  claim(world, "0", before.tileId);
  world = hydrateWorld(save(world));
  expect(world.edges[0].disabled).toBe(false);
  expect(
    multiplayerTerritoryViews(world.grids[0])
      .filter((view) => view.connection)
      .map((view) => view.tile.id),
  ).toEqual([id]);
  const game = roomView(world, "0").game!;
  const tile = multiplayerTerritoryViews(game).find(
    (view) => view.tile.id === id,
  )!;
  expect(tile.owned).toBe(true);
  const peerTile = multiplayerTerritoryViews(roomView(world, "1").game!).find(
    (view) => view.tile.id === id,
  )!;
  expect(peerTile.connection).toEqual(tile.connection);
  expect(tile.developed).toBe(false);
  expect(peerTile.developed).toBe(false);
  expect(tile.connection?.connectionMinute).toBe(
    game.date.minute + TICKS_PER_MONTH * TICK_MINUTES,
  );
});

test("completed neighboring tiles trade on the completion tick after resume", () => {
  let world = create(3);
  for (const seat of world.seats) send(world, seat.id, { kind: "ready" });
  stepWorld(world);
  const path = expansionPath(world);
  expect(path.length).toBeGreaterThan(0);
  for (const tile of path) claim(world, "0", tile);
  expect(
    action(world, "0", "buildTransmissionLine", {
      corridorId: peerCorridorId(world.edges[0].id),
      intent: "propose",
      financed: false,
      border: roomView(world, "0").game!.multiplayer!.peers![0].border,
    }),
  ).toMatch(/automatically/);
  const resumedSeats = coopSeats(3, "new");
  world = restoreWorld(save(world), "resumed", resumedSeats);
  const resumed = world.edges[0];
  for (const seat of resumedSeats)
    expect(send(world, seat.id, { kind: "ready" })).toBeUndefined();
  for (let i = 1; i < 2 * TICKS_PER_MONTH; i++) stepWorld(world);
  expect(resumed).toMatchObject({ disabled: true, flowW: 0, ratingW: 0 });
  expect(world.grids[0].transmission!.lines).toHaveLength(0);
  for (const [i, grid] of world.grids.entries()) {
    const next = grid.timeline.find(
      (frame) => frame.minute === grid.date.minute + TICK_MINUTES,
    )!;
    next.demandW = i === 1 ? 300e6 : 0;
    for (const type of DEMAND_TYPES)
      next.demandByType[type] = type === "Residential" ? next.demandW : 0;
  }
  stepWorld(world);
  expect(resumed.disabled).toBe(false);
  for (const [i, grid] of hydrateWorld(save(world))
    .grids.slice(0, 2)
    .entries()) {
    expect(grid.transmission!.lines[0]).toMatchObject({
      buildCost: 0,
      yearsToBuildLeft: 0,
    });
    expect(grid.transmission!.lines[0].name).toBe(resumedSeats[1 - i].name);
  }
  expect(resumed.ratingW).toBeGreaterThan(0);
  expect(resumed.flowW).toBeGreaterThan(0);
  expect(resumed.flowW).toBeLessThanOrEqual(resumed.ratingW);
  expect(currentTick(world.grids[0])!.exportedW).toBe(resumed.flowW);
  expect(currentTick(world.grids[1])!.importedW).toBe(resumed.flowW);
  expect(roomView(world, "new1").game!.multiplayer!.peers![0]).toMatchObject({
    connected: true,
    endpoints: { here: resumed.crossing!.b, there: resumed.crossing!.a },
  });
  expect(hydrateWorld(save(world)).edges[0]).toEqual(resumed);

  const forged = save(world);
  forged.edges[0].crossing!.b =
    world.grids[2].multiplayer!.territorial!.homeTileId;
  expect(() => hydrateWorld(forged)).toThrow(/invalid grids/i);
  expect(
    action(
      world,
      "new0",
      "cancelTransmissionLine",
      world.grids[0].transmission!.lines[0].id,
    ),
  ).toBeDefined();
  // Bankrupt new1 while one of its tile connections is still building.
  const view1 = roomView(world, "new1").game!;
  const buildingTile = [...multiplayerTerritoryTiles(view1)].find(
    (tile) => multiplayerClaimQuote(view1, tile.id) !== undefined,
  )?.id;
  expect(buildingTile).toBeDefined();
  currentTick(world.grids[1])!.cash = 1e9;
  claim(world, "new1", buildingTile!);
  currentTick(world.grids[1])!.cash = -1e12;
  for (let i = 0; i < 2 * TICKS_PER_DAY && !world.outcomes["new1"]; i++)
    stepWorld(world);
  expect(world.outcomes["new1"]?.outcome).toBe("bankrupt");
  expect(resumed).toMatchObject({ disabled: true, ratingW: 0, flowW: 0 });
  expect(currentTick(world.grids[0])!.cash).toBeGreaterThan(0);
  expect(
    roomView(world, "new0").game!.multiplayer!.peers!.find(
      ({ id }) => id === "new1",
    ),
  ).toMatchObject({ retired: true, connected: false, ratingW: 0 });
  expect(hydrateWorld(save(world)).edges[0]).toEqual(resumed);

  // A retired company's unfinished connections never finish, so peers see its
  // tile as owned but unconnected, with no countdown to project.
  const view0 = roomView(world, "new0").game!;
  const projected = view0.multiplayer!.tileOwners![buildingTile!];
  expect(projected).toMatchObject({ seat: "new1" });
  expect(projected).not.toHaveProperty("connection");
  const restoredView = roomView(hydrateWorld(save(world)), "new0").game!;
  const home = world.grids[1].multiplayer!.territorial!.homeTileId;
  for (const game of [view0, restoredView]) {
    expect(game.multiplayer!.tileOwners![buildingTile!]).not.toHaveProperty(
      "connection",
    );
    const tiles = multiplayerTerritoryViews(game);
    const retiredTile = tiles.find((view) => view.tile.id === buildingTile)!;
    expect(retiredTile).toMatchObject({ owned: false, developed: false });
    expect(retiredTile.connection).toBeUndefined();
    expect(tiles.find((view) => view.tile.id === home)).toMatchObject({
      owned: false,
      developed: true,
    });
  }
});

test.each([1, 2])(
  "rejects paid offers across launch with %i ready",
  (count) => {
    const world = createWorld(
      { ...COOP_TEST_SPEC, territorialVersion: 1, buildStartingGrid: true },
      coopSeats(2),
      "setup-intertie",
      "opening",
    );
    for (const tile of expansionPath(world)) claim(world, "0", tile);
    const corridorId = peerCorridorId(world.edges[0].id);
    const { crossing } = world.edges[0];
    expect(crossing).toBeDefined();
    const cash = () => world.grids.map((g) => currentTick(g)!.cash);
    const before = cash();
    expect(
      action(world, "0", "buildTransmissionLine", {
        corridorId,
        financed: false,
        intent: "propose",
        border: crossing,
      }),
    ).toMatch(/automatically/);
    for (const seat of world.seats.slice(0, count))
      expect(send(world, seat.id, { kind: "ready" })).toBeUndefined();
    expireStartingGrid(world, STARTING_GRID_COUNTDOWN_MS);
    expect(
      action(world, "1", "buildTransmissionLine", {
        corridorId,
        financed: false,
        intent: "accept",
        proposalRevision: 1,
      }),
    ).toMatch(/automatically/);
    expect(cash()).toEqual(before);
    const [edge] = hydrateWorld(save(world)).edges;
    expect(edge).not.toHaveProperty("proposal");
    expect(edge.crossing).toEqual(crossing);
  },
);

test("only the other company can accept a current seasonal offer on an open line", () => {
  const world = createWorld(
    { ...COOP_TEST_SPEC, territorialVersion: 1, buildStartingGrid: true },
    coopSeats(2),
    "trade",
    "season",
  );
  const edge = world.edges[0];
  const offer = {
    action: "offer",
    edgeId: edge.id,
    seller: "b",
    mw: Math.min(30, Math.floor(edge.capacityW / 1e6)),
    usd: 65,
    start: 11,
    end: 13,
  };
  const trade = (seat: string, request: unknown) =>
    action(world, seat, "seasonalAgreement", request);
  expect(trade("0", offer)).toMatch(/open connection/);
  for (const tile of expansionPath(world)) claim(world, "0", tile);
  expect(trade("0", { ...offer, start: 10 })).toBeDefined();
  expect(trade("0", { ...offer, mw: 0 })).toBeDefined();
  expect(trade("0", offer)).toBeUndefined();
  const accept = { action: "accept", edgeId: edge.id, id: edge.season!.id };
  expect(trade("0", accept)).toBeDefined();
  expect(trade("1", { ...accept, id: 0 })).toBeDefined();
  expect(trade("1", accept)).toBeUndefined();
  const restored = hydrateWorld(save(world));
  for (const seat of world.seats)
    expect(
      roomView(restored, seat.id).game!.multiplayer!.peers![0].trading?.season,
    ).toMatchObject({ accepted: true, usd: 65, start: 11, end: 13 });
  const early = save(world);
  early.edges[0].season!.promisedMWh = 1;
  expect(() => hydrateWorld(early)).toThrow();
  const offSeason = save(world);
  offSeason.edges[0].season!.end = 12;
  expect(() => hydrateWorld(offSeason)).toThrow();
  const invalid = save(world);
  invalid.edges[0].season!.deliveredMWh = 1;
  expect(() => hydrateWorld(invalid)).toThrow();
});

test("each additional distinct border adds half the original rating to both grids and the tile quote", () => {
  const world = createWorld(
    { ...COOP_TEST_SPEC, territorialVersion: 1, buildStartingGrid: true },
    coopSeats(2),
    "trade",
    "season",
  );
  const edge = world.edges[0];
  const base = edge.capacityW;
  for (const tile of expansionPath(world)) claim(world, "0", tile);
  expect(edge.capacityW).toBe(base);
  for (const multiplier of [1.5, 2]) {
    const game = roomView(world, "0").game!;
    const quote = territorialSites
      .multiplayerClaimQuotes(game)
      .find((q) =>
        territorialSites
          .borderCapacityChanges(game, q.purchases)
          .some((c) => c.toW === base * multiplier),
      );
    expect(quote).toBeDefined();
    expect(
      territorialSites.borderCapacityChanges(game, quote!.purchases),
    ).toMatchObject([{ fromW: edge.capacityW, toW: base * multiplier }]);
    expect(action(world, "0", "acquireTile", quote)).toBeUndefined();
    expect(edge.capacityW).toBe(base * multiplier);
    for (const seat of world.seats) {
      const grid = roomView(world, seat.id).game!;
      expect(grid.transmission!.lines).toHaveLength(1);
      expect(grid.transmission!.lines[0].capacityW).toBe(edge.capacityW);
      expect(grid.multiplayer!.peers![0].corridor.capacityW).toBe(
        edge.capacityW,
      );
    }
    expect(hydrateWorld(save(world)).edges[0]).toEqual(edge);
  }
  const forged = save(world);
  forged.edges[0].capacityW = 3 * base;
  for (const game of forged.grids)
    game.transmission!.lines[0].capacityW = 3 * base;
  expect(() => hydrateWorld(forged)).toThrow();
});

test("a planned border upgrade starts carrying power only when its tiles finish after resume", () => {
  const world = createWorld(
    { ...COOP_TEST_SPEC, territorialVersion: 1, buildStartingGrid: true },
    coopSeats(2),
    "trade",
    "season",
  );
  for (const tile of expansionPath(world)) claim(world, "0", tile);
  for (const seat of world.seats) send(world, seat.id, { kind: "ready" });
  expireStartingGrid(world, STARTING_GRID_COUNTDOWN_MS);
  const game = roomView(world, "0").game!;
  const base = world.edges[0].capacityW;
  const quote = territorialSites
    .multiplayerClaimQuotes(game)
    .find((q) =>
      territorialSites
        .borderCapacityChanges(game, q.purchases)
        .some((c) => c.toW === base * 1.5),
    )!;
  expect(quote.connectionMinute).toBeGreaterThan(0);
  expect(action(world, "0", "acquireTile", quote)).toBeUndefined();
  const resumed = hydrateWorld(save(world));
  expect(resumed.edges[0].capacityW).toBe(base);
  for (let t = TICK_MINUTES; t < quote.connectionMinute; t += TICK_MINUTES)
    stepWorld(resumed);
  expect(resumed.edges[0].capacityW).toBe(base);
  stepWorld(resumed);
  expect(resumed.grids[0].date.minute).toBe(quote.connectionMinute);
  expect(resumed.edges[0].capacityW).toBe(base * 1.5);
  expect(hydrateWorld(save(resumed)).edges[0]).toEqual(resumed.edges[0]);
});
