import { MINUTES_PER_MONTH } from "./DateTime";
import "../Store";
import { regionalStartingFleet } from "./RegionalStartingFleet";
import { resolveStartingHydroSites } from "../data/HydroSites";
import * as PhysicalWater from "../data/PhysicalWater";
import {
  multiplayerOpeningSite,
  type RegionalOpeningPlot,
  REGIONAL_MULTIPLAYER_VERSION,
} from "../data/MultiplayerRegions";
import reducer, { gameSlice } from "../reducers/Game";
import { acquireTile } from "../reducers/GameActions";
import { LOCATIONS, TICK_MINUTES } from "../Constants";
import { getScenario } from "../data/Scenarios";
import { getBuildFacilityQuote } from "../data/Facilities";
import { frontierCoordinates, frontierTerritoryId } from "../data/Territories";
import { getSimLocation, loadSimData } from "../testing/SimData";
import { COOP_TEST_SPEC, coopSeats } from "../testing/MultiplayerFixtures";
import { applyCommand, createWorld, stepWorld } from "../multiplayer/World";
import type { Command } from "../multiplayer/Types";
import type { FrontierTerritoryId, GameType } from "../Types";
import { facilityConstructionReview } from "./FacilityConstructionReview";
import { currentCash } from "./GameSelectors";
import { claimConnectionMinute } from "./TerritoryConnections";
import { HEX_NEIGHBORS } from "./HexNeighbors";
import {
  createMultiplayerTerritory,
  multiplayerBorderConnection,
  borderPairs,
  multiplayerBuildAvailability,
  multiplayerClaimQuote,
  multiplayerClaimQuotes,
  multiplayerOwnedTileIds,
  multiplayerTerritoryClaimable,
  multiplayerTerritoryTiles,
  validClaimStep,
} from "./MultiplayerTerritory";
import { tileFitsFacility } from "./TerritoryTiles";

let initial: GameType;

beforeAll(() => {
  loadSimData("SF");
  initial = createWorld(COOP_TEST_SPEC, coopSeats(2), "board", "epoch")
    .grids[0];
});

function adjacent(id: FrontierTerritoryId): FrontierTerritoryId[] {
  const { q, r } = frontierCoordinates(id)!;
  return HEX_NEIGHBORS.flatMap(([dq, dr]) => {
    const neighbor = frontierTerritoryId(q + dq, r + dr);
    return neighbor ? [neighbor] : [];
  });
}

test.each([2, 3, 4])(
  "the shared %i-company board gives every company independent connected property",
  (seatCount) => {
    const grids = Array.from({ length: seatCount }, (_, seatIndex) =>
      createMultiplayerTerritory(initial, seatIndex, seatCount, 2),
    );
    const allOwned = grids.flatMap(multiplayerOwnedTileIds);
    expect(new Set(allOwned).size).toBe(allOwned.length);
    grids.forEach((grid, i) => {
      const { homeTileId, startingTileIds } = grid.multiplayer!.territorial!;
      expect(multiplayerTerritoryTiles(grid)).toEqual(
        multiplayerTerritoryTiles(grids[0]),
      );
      expect(grid).toEqual(
        createMultiplayerTerritory(initial, i, seatCount, 2),
      );
      const reachable = new Set([homeTileId]);
      for (const id of reachable) {
        adjacent(id)
          .filter((neighbor) => startingTileIds.includes(neighbor))
          .forEach((neighbor) => reachable.add(neighbor));
      }
      expect(reachable.size).toBe(startingTileIds.length);
      expect(
        grid.facilities.every(({ tileId }) =>
          startingTileIds.includes(tileId as FrontierTerritoryId),
        ),
      ).toBe(true);
    });
    expect(multiplayerBorderConnection(grids[0], grids[1])).toBeUndefined();
  },
);

test("a company can claim every river tile, including ones with nowhere to build", () => {
  const location = getScenario(115)?.location;
  if (!location) throw new Error("Delhi scenario is missing its location");
  const game = createMultiplayerTerritory(
    { ...initial, location, scenarioId: 115 },
    0,
    2,
    2,
  );
  const owned = new Set(multiplayerOwnedTileIds(game));
  const tiles = multiplayerTerritoryTiles(game);
  const rivers = tiles.filter((tile) => tile.terrain === "river" && !tile.city);
  const corridors = rivers.filter(
    (tile) =>
      !tile.urbanRiver && tile.siteKind !== "hydro" && !tile.hydroSiteId,
  );
  expect(rivers.length).toBeGreaterThan(0);
  expect(corridors.length).toBeGreaterThan(0);
  expect(rivers.every((tile) => multiplayerTerritoryClaimable(tile))).toBe(
    true,
  );
  expect(
    corridors.every(
      (tile) => !tileFitsFacility(tile, { fuel: "Sun", peakW: 1e6 }),
    ),
  ).toBe(true);
  for (const tile of tiles) {
    if (
      (tile.terrain !== "lake" && tile.terrain !== "ocean") ||
      tile.hydroSiteId ||
      tile.siteKind === "wind"
    )
      continue;
    expect(multiplayerTerritoryClaimable(tile)).toBe(false);
  }
  const corridor = corridors.find((tile) =>
    adjacent(tile.id).some((id) => owned.has(id)),
  );
  expect(corridor).toBeDefined();
  expect(multiplayerClaimQuote(game, corridor!.id)?.tileId).toBe(corridor!.id);
});

test("a company can claim single lake tiles and larger lakes still need a resource site", () => {
  const game = createMultiplayerTerritory(
    { ...initial, location: getSimLocation("Buffalo")! },
    0,
    2,
    2,
  );
  const tiles = multiplayerTerritoryTiles(game);
  const byId = new Map(tiles.map((tile) => [tile.id, tile]));
  const lakes = tiles.filter(
    (tile) => tile.terrain === "lake" && !tile.hydroSiteId,
  );
  const bordersWater = (tile: (typeof lakes)[number]) =>
    adjacent(tile.id).some((id) => {
      const terrain = byId.get(id)?.terrain;
      return terrain === "lake" || terrain === "ocean";
    });
  const isolated = lakes.filter((tile) => !bordersWater(tile));
  const large = lakes.filter(bordersWater);
  expect(isolated.length).toBeGreaterThan(0);
  expect(large.length).toBeGreaterThan(0);
  expect(isolated.every((tile) => multiplayerTerritoryClaimable(tile))).toBe(
    true,
  );
  expect(large.some((tile) => multiplayerTerritoryClaimable(tile))).toBe(false);
});

test("a full opening fleet retains a disjoint board and two normal construction sites at every location", () => {
  const fleet = Array.from({ length: 40 }, (_, i) => ({
    ...initial.facilities[0],
    id: i + 1,
  }));
  for (const location of Object.values(LOCATIONS)) {
    const game = { ...initial, location, facilities: fleet };
    const grids = Array.from({ length: 4 }, (_, i) =>
      createMultiplayerTerritory(game, i, 4, 2),
    );
    const claims = grids.flatMap(multiplayerOwnedTileIds);
    expect(new Set(claims).size).toBe(4 * 43);
    for (const grid of grids) {
      const availability = multiplayerBuildAvailability(grid, {
        name: "Solar",
        fuel: "Sun",
        peakW: 1e6,
      });
      expect(availability).toMatchObject({ buildable: true, remaining: 2 });
    }
  }
});

test.each([2, 3, 4])(
  "every company in a %i-player territorial match can build twice without buying a connection",
  (count) => {
    const world = createWorld(
      { ...COOP_TEST_SPEC, territorialVersion: 1 },
      coopSeats(count),
      "board",
      "epoch",
    );
    const project = { name: "Solar", fuel: "Sun", peakW: 1e6 } as const;
    for (const [index, seat] of world.seats.entries()) {
      const opening = world.grids[index];
      const owned = new Set(multiplayerOwnedTileIds(opening));
      const occupied = new Set(opening.facilities.map(({ tileId }) => tileId));
      const sites = multiplayerTerritoryTiles(opening)
        .filter((tile) => owned.has(tile.id) && !occupied.has(tile.id))
        .filter((tile) => tileFitsFacility(tile, project))
        .slice(0, 2);
      expect(sites).toHaveLength(2);
      for (const [slot, { id }] of sites.entries()) {
        const facility = getBuildFacilityQuote(
          world.grids[index],
          project,
          undefined,
          id,
        )!;
        expect(
          applyCommand(world, seat.id, {
            matchId: world.matchId,
            epoch: world.epoch,
            sequence: slot + 1,
            command: {
              kind: "action",
              name: "buildFacility",
              payload: { facility, financed: false, tileId: id },
            },
          }),
        ).toBeUndefined();
        expect(world.grids[index].facilities).toContainEqual(
          expect.objectContaining({ tileId: id, name: project.name }),
        );
      }
      expect(world.grids[index].multiplayer!.territorial!.claims).toEqual([]);
    }
  },
);

test("the reducer debits verified adjacent claims and enforces occupancy for real construction", () => {
  const game = createMultiplayerTerritory(initial, 0, 2, 2);
  const allTiles = multiplayerTerritoryTiles(game);
  const project = { name: "Solar", fuel: "Sun", peakW: 1e6 } as const;
  const eligible = allTiles
    .filter((tile) => tileFitsFacility(tile, project))
    .map(({ id }) => multiplayerClaimQuote(game, id))
    .find((quote) => !!quote)!;
  expect(eligible).toBeDefined();
  const blocked = {
    ...game,
    multiplayer: {
      ...game.multiplayer!,
      tileOwners: { [eligible.tileId]: { seat: "1", name: "Peer" } },
    },
  };
  expect(reducer(blocked, acquireTile(eligible))).toBe(blocked);
  expect(reducer(game, acquireTile({ ...eligible, quoteKey: "stale" }))).toBe(
    game,
  );

  const remote = allTiles
    .map(({ id }) => multiplayerClaimQuote(game, id))
    .find((q) => q?.purchases.length === 3)!;
  const interrupted = {
    ...game,
    multiplayer: {
      ...game.multiplayer!,
      tileOwners: { [remote.purchases[1].tileId]: { seat: "1", name: "Peer" } },
    },
  };
  expect(reducer(interrupted, acquireTile(remote))).toBe(interrupted);
  const claimed = reducer(game, acquireTile(eligible));
  expect(currentCash(claimed)).toBe(currentCash(game) - eligible.price);
  expect(multiplayerOwnedTileIds(claimed)).toContain(eligible.tileId);
  expect(reducer(claimed, acquireTile(eligible))).toBe(claimed);
  const quote = getBuildFacilityQuote(
    claimed,
    project,
    undefined,
    eligible.tileId,
  )!;
  const build = gameSlice.actions.buildFacility({
    facility: quote,
    financed: false,
    tileId: eligible.tileId,
  });
  expect(reducer(game, build)).toBe(game);
  const built = reducer(claimed, build);
  expect(built.facilities).toHaveLength(game.facilities.length + 1);
  expect(
    built.facilities.find(({ tileId }) => tileId === eligible.tileId),
  ).toMatchObject({
    name: "Solar",
    peakW: project.peakW,
  });
  const plant = built.facilities.find((f) => f.tileId === eligible.tileId)!;
  expect(plant.yearsToBuildLeft).toBeCloseTo(
    quote.yearsToBuild + eligible.buildMonths / 12,
  );
  expect(reducer(built, build)).toBe(built);
});

test("the host accepts a reviewed build a few ticks after its tile began connecting", () => {
  const world = createWorld(
    { ...COOP_TEST_SPEC, territorialVersion: 1 },
    coopSeats(2),
    "review",
    "opening",
  );
  const sequences = world.seats.map(() => 0);
  const send = (seat: number, command: Command) =>
    applyCommand(world, world.seats[seat].id, {
      matchId: world.matchId,
      epoch: world.epoch,
      sequence: ++sequences[seat],
      command,
    });
  world.seats.forEach((_seat, i) => send(i, { kind: "ready" }));
  world.seats.forEach((_seat, i) => send(i, { kind: "speed", speed: "FAST" }));
  const project = { name: "Solar", fuel: "Sun", peakW: 1e6 } as const;
  const claim = multiplayerClaimQuotes(world.grids[0]).find(({ tileId }) =>
    tileFitsFacility(
      multiplayerTerritoryTiles(world.grids[0]).find(
        ({ id }) => id === tileId,
      )!,
      project,
    ),
  )!;
  expect(
    send(0, { kind: "action", name: "acquireTile", payload: claim }),
  ).toBeUndefined();
  const reviewed = world.grids[0];
  const facility = getBuildFacilityQuote(
    reviewed,
    project,
    undefined,
    claim.tileId,
  )!;
  const reviewKey = facilityConstructionReview(
    reviewed,
    facility,
    false,
    claim.tileId,
  ).key;
  const reviewedMinute = reviewed.date.minute;
  stepWorld(world);
  stepWorld(world);
  expect(world.grids[0].date.minute).toBeGreaterThan(reviewedMinute);
  expect(
    send(0, {
      kind: "action",
      name: "buildFacility",
      payload: {
        facility,
        financed: false,
        tileId: claim.tileId,
        reviewKey,
      },
    }),
  ).toBeUndefined();
});

test("shared feeder receipts use the order year even after prices change", () => {
  const game = createMultiplayerTerritory(
    { ...initial, startingYear: 1980 },
    0,
    2,
    2,
  );
  const order = multiplayerClaimQuotes(game).find(
    (q) => q.purchases.length === 1,
  )!.purchases[0];
  const later = {
    ...game,
    date: { ...game.date, minute: 25 * 12 * MINUTES_PER_MONTH, year: 2005 },
  };
  const modern = multiplayerClaimQuote(later, order.tileId)!;
  expect(order.price).toBeLessThan(modern.price);
  const receipt = {
    tileId: order.tileId,
    minute: game.date.minute,
    price: order.price,
  };
  expect(validClaimStep(later, receipt)).toBe(true);
  expect(validClaimStep(later, { ...receipt, price: receipt.price + 1 })).toBe(
    false,
  );
  expect(validClaimStep(later, { ...receipt, minute: later.date.minute })).toBe(
    false,
  );
});

test("rejects a saved claim that connects sooner than a new tower could", () => {
  const game = createMultiplayerTerritory(initial, 0, 2, 2);
  const quote = multiplayerClaimQuotes(game).find(
    ({ purchases }) => purchases.length === 2,
  )!;
  const claimed = reducer(game, acquireTile(quote));
  const [first, second] = claimed.multiplayer!.territorial!.claims;
  // The parent is mid-build when the next tile is bought a tick later.
  const later = {
    tileId: second.tileId,
    price: second.price,
    minute: first.minute + TICK_MINUTES,
  };
  const parentOnly = {
    ...claimed,
    multiplayer: {
      ...claimed.multiplayer!,
      territorial: {
        ...claimed.multiplayer!.territorial!,
        claims: [first],
      },
    },
  };
  expect(validClaimStep(parentOnly, later)).toBe(true);
  expect(
    validClaimStep(parentOnly, {
      ...later,
      connectionMinute: claimConnectionMinute(first, game.difficulty),
    }),
  ).toBe(false);
});

function californiaSharedTiles() {
  const sacramento = { ...getSimLocation("Sacramento")! };
  const sanFrancisco = getSimLocation("SF")!;
  return multiplayerTerritoryTiles(
    createMultiplayerTerritory(
      { ...initial, facilities: [], location: sacramento },
      0,
      2,
      REGIONAL_MULTIPLAYER_VERSION,
      {
        locations: [sacramento, sanFrancisco],
        plots: [[], []],
        backupW: [0, 0],
      },
    ),
  );
}

test("a claimed river face does not hide another mappable named dam", () => {
  const physical = jest
    .spyOn(PhysicalWater, "physicalWater")
    .mockReturnValue(({ q, r }) =>
      r === 0 && (q === 3 || q === 4)
        ? { terrain: "river", mask: 0 }
        : undefined,
    );
  try {
    const board = californiaSharedTiles();
    expect(board.find(({ id }) => id === "frontier:4:0")).toMatchObject({
      terrain: "river",
      hydroSiteId: "pardee-us",
    });
    expect(board.find(({ id }) => id === "frontier:3:0")).toMatchObject({
      terrain: "river",
      hydroSiteId: "camanche-us",
    });
  } finally {
    physical.mockRestore();
  }
});

test("only physical water neighbors prevent a claim on a standalone physical lake", () => {
  const physical = jest.spyOn(PhysicalWater, "physicalWater");
  const basin = { terrain: "lake", seasonalLake: true, mask: 0 } as const;
  try {
    physical.mockReturnValue(({ q, r }) =>
      q === 6 && r === -6 ? basin : undefined,
    );
    const board = californiaSharedTiles();
    expect(board.find(({ id }) => id === "frontier:5:-6")).toMatchObject({
      terrain: "lake",
      schematicResource: true,
    });
    const isolated = board.find(({ id }) => id === "frontier:6:-6")!;
    expect(isolated).toMatchObject({ terrain: "lake", singleLake: true });
    expect(multiplayerTerritoryClaimable(isolated)).toBe(true);
    physical.mockReturnValue(({ q, r }) =>
      (q === 6 || q === 7) && r === -6 ? basin : undefined,
    );
    const connected = californiaSharedTiles().find(
      ({ id }) => id === "frontier:6:-6",
    )!;
    expect(connected.terrain).toBe("lake");
    expect(multiplayerTerritoryClaimable(connected)).toBe(false);
  } finally {
    physical.mockRestore();
  }
});

function fourCityCalifornianOpening(seed: number) {
  const cities = ["SF", "Sacramento", "Fresno", "LA"].map((id) =>
    getSimLocation(id)!,
  );
  const occupiedHydro = new Set<string>();
  const plots = cities.map((city) => {
    const fleet = regionalStartingFleet(
      city,
      2020,
      500e6,
      "custom",
      occupiedHydro,
    );
    const hydroIds = resolveStartingHydroSites(city, fleet);
    for (const id of hydroIds) if (id) occupiedHydro.add(id);
    return fleet.map<RegionalOpeningPlot>((plant, slot) => ({
      kind: multiplayerOpeningSite(plant),
      hydroSiteId: hydroIds[slot],
      label: plant.label,
    }));
  });
  const opening = { locations: cities, plots, backupW: [0, 0, 0, 0] };
  const grids = cities.map((location, seat) =>
    createMultiplayerTerritory(
      { ...initial, location, startingYear: 2020, facilities: [], seed },
      seat,
      cities.length,
      REGIONAL_MULTIPLAYER_VERSION,
      opening,
    ),
  );
  return { grids, plots };
}

test.each([8, 28])(
  "four California companies preserve their inherited geothermal and spare plots on seed %i",
  (seed) => {
    const { grids, plots } = fourCityCalifornianOpening(seed);
    const board = multiplayerTerritoryTiles(grids[0]);
    const byId = new Map(board.map((tile) => [tile.id, tile]));
    const claimed = new Set<string>();
    for (const [seat, grid] of grids.entries()) {
      const { homeTileId, startingTileIds } = grid.multiplayer!.territorial!;
      expect(startingTileIds[0]).toBe(homeTileId);
      for (const id of startingTileIds) {
        expect(claimed.has(id)).toBe(false);
        claimed.add(id);
      }
      const connected = new Set([homeTileId]);
      for (const id of connected) {
        for (const next of adjacent(id))
          if (startingTileIds.includes(next)) connected.add(next);
      }
      expect(connected.size).toBe(startingTileIds.length);
      const installed = startingTileIds.slice(1, 1 + plots[seat].length);
      for (const [index, { kind }] of plots[seat].entries()) {
        if (kind !== "geothermal") continue;
        expect(byId.get(installed[index])).toMatchObject({
          siteKind: "geothermal",
        });
        expect(["hills", "mountain"]).toContain(
          byId.get(installed[index])?.terrain,
        );
      }
      const spare = startingTileIds.slice(
        1 + plots[seat].length,
        3 + plots[seat].length,
      );
      expect(spare).toHaveLength(2);
      expect(
        spare.every((id) =>
          tileFitsFacility(byId.get(id)!, { fuel: "Wind", peakW: 20e6 }),
        ),
      ).toBe(true);
    }
    expect(
      fourCityCalifornianOpening(seed).grids.map(multiplayerOwnedTileIds),
    ).toEqual(grids.map(multiplayerOwnedTileIds));
  },
);

it("counts distinct endpoints on both sides and can reassign the first pairing", () => {
  const a = "frontier:0:0",
    b = "frontier:1:0",
    x = "frontier:0:1",
    y = "frontier:0:-1";
  expect(borderPairs([a, b], new Set([x]))).toHaveLength(1);
  expect(borderPairs([a], new Set([x, y]))).toHaveLength(1);
  expect(borderPairs([a, b], new Set([x, y]))).toHaveLength(2);
  expect(borderPairs([x, y], new Set([a, b]))).toHaveLength(2);
});
