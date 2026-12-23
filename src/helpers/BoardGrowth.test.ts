import { parseSave, serializeSave } from "../SaveGame";
import "../Store";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createNextState } from "@reduxjs/toolkit";
import {
  REGIONAL_MULTIPLAYER_VERSION,
  regionalMultiplayerLocations,
} from "../data/MultiplayerRegions";
import { hexRadius } from "../data/RegionalGeography";
import { DEFAULT_CUSTOM_SCENARIO, getScenario } from "../data/Scenarios";
import { createWorld } from "../multiplayer/World";
import gameReducer from "../reducers/Game";
import { acquireTile } from "../reducers/GameActions";
import { COOP_TEST_SPEC, coopSeats } from "../testing/MultiplayerFixtures";
import { loadSimData } from "../testing/SimData";
import { createGame } from "../testing/Simulator";
import type {
  FrontierTerritoryId,
  GameType,
  LocationType,
  RegionalConnectionReceipt,
} from "../Types";
import type { TerritoryTileDefinition } from "../data/TerritoryTiles";
import { MAX_REGIONAL_PLACEMENT_RADIUS } from "./BoardGrowth";
import { currentTick } from "./GameSelectors";
import { STARTING_TERRITORY_BUFFER } from "./HexNeighbors";
import {
  createMultiplayerTerritory,
  multiplayerClaimQuote,
  multiplayerClaimQuotes,
  multiplayerOwnedTileIds,
  multiplayerTerritoryTiles,
  multiplayerTerritoryViews,
} from "./MultiplayerTerritory";
import { regionalConnectionQuotes } from "./RegionalConnections";
import {
  regionalMapViews,
  regionalOffMapHydroSites,
  regionalTileCoordinates,
} from "./RegionalMap";

const { cities } = JSON.parse(
  readFileSync(
    resolve(__dirname, "../../public/data/weather/index.json"),
    "utf8",
  ),
) as { cities: Record<string, LocationType> };
const locations = Object.values(cities);

const rich = (game: GameType): GameType =>
  createNextState(game, (draft) => {
    currentTick(draft)!.cash = 1e12;
  });
const ring = (tiles: readonly { q: number; r: number }[]) =>
  Math.max(...tiles.map(hexRadius));
const definitions = (tiles: readonly TerritoryTileDefinition[]) =>
  new Map<string, TerritoryTileDefinition>(
    tiles.map((tile) => [tile.id, tile]),
  );
/** Growth appends rings: every tile already drawn keeps its exact definition. */
function expectAppended(
  before: ReadonlyMap<string, TerritoryTileDefinition>,
  after: readonly TerritoryTileDefinition[],
  where: string,
) {
  const grown = definitions(after);
  const changed = [...before].filter(
    ([id, tile]) => JSON.stringify(grown.get(id)) !== JSON.stringify(tile),
  );
  expect({ where, changed: changed.map(([id]) => id) }).toEqual({
    where,
    changed: [],
  });
}
/** Every tile but the home city has an id a connection or a saved plant may use. */
const invalidIds = (tiles: readonly TerritoryTileDefinition[]) =>
  tiles
    .filter(({ q, r }) => q || r)
    .filter(({ id }) => !regionalTileCoordinates(id))
    .map(({ id }) => id);

const receipt = (q: number, r: number): RegionalConnectionReceipt => ({
  tileId: `frontier:${q}:${r}` as FrontierTerritoryId,
  minute: 0,
  price: 1,
  connectionDistance: hexRadius({ q, r }),
  connectionMinute: 0,
});

const tutorial = getScenario(0)!;
const singlePlayerModes: [string, () => GameType][] = [
  ["an official scenario", () => createGame({ scenarioId: 111, seed: 4 })],
  ["a scenario with competitors", () => createGame({ scenarioId: 116 })],
  ["a tutorial", () => createGame({ scenarioId: 0, scenario: tutorial })],
  [
    "a custom game",
    () =>
      createGame({
        scenarioId: DEFAULT_CUSTOM_SCENARIO.id,
        scenario: DEFAULT_CUSTOM_SCENARIO,
      }),
  ],
];

describe.each(singlePlayerModes)("the regional board of %s", (_, start) => {
  it("grows to ring 18 at every location, clamps there and keeps its tiles", () => {
    const base = start();
    expect(tutorial.guidedMap).toBe(true);
    for (const location of locations) {
      const at = (regionalConnections: RegionalConnectionReceipt[]) =>
        regionalMapViews({ ...base, location, regionalConnections }).map(
          ({ tile }) => tile,
        );
      // Named dams stay where the run opened: none appears on an appended ring.
      const dams = (regionalConnections: RegionalConnectionReceipt[]) => ({
        onMap: at(regionalConnections).flatMap(({ id, hydroSiteId }) =>
          hydroSiteId ? [`${id} ${hydroSiteId}`] : [],
        ),
        offMap: regionalOffMapHydroSites({
          ...base,
          location,
          regionalConnections,
        }).map(({ id }) => id),
      });
      const openingDams = dams([]);
      const opening = at([]);
      const openingRing = ring(opening);
      expect({ where: location.id, openingRing }).toEqual({
        where: location.id,
        openingRing: expect.any(Number),
      });
      const before = definitions(opening);
      let previous = opening;
      for (const [outer, expected] of [
        [10, Math.max(openingRing, 10 + STARTING_TERRITORY_BUFFER)],
        [13, MAX_REGIONAL_PLACEMENT_RADIUS],
        [MAX_REGIONAL_PLACEMENT_RADIUS, MAX_REGIONAL_PLACEMENT_RADIUS],
      ]) {
        const grown = at([receipt(outer, 0)]);
        expect({ where: location.id, outer, ring: ring(grown) }).toEqual({
          where: location.id,
          outer,
          ring: expected,
        });
        expectAppended(before, grown, `${location.id} at ring ${outer}`);
        expectAppended(definitions(previous), grown, location.id);
        expect({
          where: location.id,
          outer,
          ...dams([receipt(outer, 0)]),
        }).toEqual({ where: location.id, outer, ...openingDams });
        expect(invalidIds(grown)).toEqual([]);
        previous = grown;
      }
    }
  });
});

it.each(singlePlayerModes)(
  "keeps spare rings beyond each connection %s buys until ring 18",
  (_, start) => {
    let game = rich(start());
    for (let step = 0; step < 80; step++) {
      const views = regionalMapViews(game);
      const owned = ring(
        views.filter(({ owned }) => owned).map(({ tile }) => tile),
      );
      const board = ring(views.map(({ tile }) => tile));
      expect({ step, board }).toEqual({
        step,
        board: Math.min(
          MAX_REGIONAL_PLACEMENT_RADIUS,
          Math.max(board, owned + STARTING_TERRITORY_BUFFER),
        ),
      });
      if (owned === MAX_REGIONAL_PLACEMENT_RADIUS) break;
      // Buy the connectable land farthest from home, as a player pushing outward would.
      const quote = [...regionalConnectionQuotes(game, views).values()].sort(
        (a, b) =>
          b.connectionDistance - a.connectionDistance ||
          a.tileId.localeCompare(b.tileId),
      )[0];
      expect(quote).toBeDefined();
      const next = gameReducer(
        game,
        acquireTile({ tileId: quote.tileId, quoteKey: quote.quoteKey }),
      );
      expect(next).not.toBe(game);
      expectAppended(
        definitions(views.map(({ tile }) => tile)),
        regionalMapViews(next).map(({ tile }) => tile),
        `step ${step}`,
      );
      game = next;
    }
    const views = regionalMapViews(game).map(({ tile }) => tile);
    expect(
      ring(
        regionalMapViews(game)
          .filter(({ owned }) => owned)
          .map(({ tile }) => tile),
      ),
    ).toBe(MAX_REGIONAL_PLACEMENT_RADIUS);
    expect(ring(views)).toBe(MAX_REGIONAL_PLACEMENT_RADIUS);
    expect(invalidIds(views)).toEqual([]);
  },
);

describe("the co-op board", () => {
  let grid: GameType;
  beforeAll(() => {
    loadSimData("SF");
    grid = createWorld(COOP_TEST_SPEC, coopSeats(2), "board", "epoch").grids[0];
  });

  /** Two companies in neighboring cities, as a regional co-op world opens. */
  const companies = (location: LocationType, other: LocationType) =>
    [0, 1].map((seat) =>
      createMultiplayerTerritory(
        { ...grid, location, facilities: [] },
        seat,
        2,
        REGIONAL_MULTIPLAYER_VERSION,
        { locations: [location, other], plots: [[], []], backupW: [0, 0] },
      ),
    );
  const withOwners = (game: GameType, owners: FrontierTerritoryId[]) => ({
    ...game,
    multiplayer: {
      ...game.multiplayer!,
      tileOwners: Object.fromEntries(
        owners.map((id) => [id, { seat: "peer", name: "Peer" }]),
      ),
    },
  });

  it("grows to ring 18 at every location, the same for every company, and keeps its tiles", () => {
    let paired = 0;
    for (const location of locations) {
      // The lobby only seats cities that a line can join.
      const partner = regionalMultiplayerLocations(location, 2, locations)?.[1];
      if (!partner) continue;
      paired++;
      const pair = companies(location, partner);
      const opening = multiplayerTerritoryTiles(pair[0]);
      const before = definitions(opening);
      for (const [outer, expected] of [
        [ring(opening) - STARTING_TERRITORY_BUFFER, ring(opening)],
        [13, MAX_REGIONAL_PLACEMENT_RADIUS],
        [MAX_REGIONAL_PLACEMENT_RADIUS, MAX_REGIONAL_PLACEMENT_RADIUS],
      ]) {
        // Another company's land grows the board every company draws.
        const boards = pair.map((game) =>
          multiplayerTerritoryTiles(
            withOwners(game, [`frontier:${outer}:0` as FrontierTerritoryId]),
          ),
        );
        expect({ where: location.id, outer, ring: ring(boards[0]) }).toEqual({
          where: location.id,
          outer,
          ring: expected,
        });
        expect(boards[1]).toEqual(boards[0]);
        expectAppended(before, boards[0], `${location.id} at ring ${outer}`);
        expect(invalidIds(boards[0])).toEqual([]);
      }
    }
    expect(paired).toBeGreaterThan(locations.length / 2);
  });

  it("quotes a grown board without rescanning owners for every route step", () => {
    const [opening] = companies(cities.SF, cities.LA);
    const game = withOwners(opening, ["frontier:13:0"]);
    const owners = game.multiplayer.tileOwners;
    let scans = 0;
    game.multiplayer.tileOwners = new Proxy(owners, {
      ownKeys(target) {
        scans++;
        return Reflect.ownKeys(target);
      },
    });

    const quotes = multiplayerClaimQuotes(game);
    // One board resolution for routing and at most one more for pricing.
    expect(scans).toBeLessThanOrEqual(2);
    const remote = quotes.find(({ purchases }) => purchases.length >= 3)!;
    expect(remote).toBeDefined();
    expect(multiplayerClaimQuote(game, remote.tileId)).toEqual(remote);

    // New ownership must be visible even when the game object is reused.
    owners[remote.tileId] = { seat: "peer", name: "Peer" };
    expect(
      multiplayerClaimQuotes(game).some(
        ({ tileId }) => tileId === remote.tileId,
      ),
    ).toBe(false);
  });

  it("lets a company claim outward to ring 18 and draws the grown board for its peer", () => {
    const [opening, peer] = companies(cities.SF, cities.LA);
    let game = opening;
    currentTick(game)!.cash = 1e12;
    for (let step = 0; step < 60; step++) {
      const current = game;
      const owned = multiplayerOwnedTileIds(game).map(
        (id) => regionalTileCoordinates(id) ?? { q: 0, r: 0 },
      );
      if (ring(owned) === MAX_REGIONAL_PLACEMENT_RADIUS) break;
      const tiles = multiplayerTerritoryTiles(game);
      expect(ring(tiles)).toBe(
        Math.min(
          MAX_REGIONAL_PLACEMENT_RADIUS,
          Math.max(ring(tiles), ring(owned) + STARTING_TERRITORY_BUFFER),
        ),
      );
      const quote = multiplayerClaimQuotes(current).sort(
        (a, b) =>
          hexRadius(regionalTileCoordinates(b.tileId) ?? { q: 0, r: 0 }) -
            hexRadius(regionalTileCoordinates(a.tileId) ?? { q: 0, r: 0 }) ||
          a.tileId.localeCompare(b.tileId),
      )[0];
      expect(quote).toBeDefined();
      const next = gameReducer(
        game,
        acquireTile({ tileId: quote.tileId, quoteKey: quote.quoteKey }),
      );
      expect(next).not.toBe(game);
      expectAppended(
        definitions(tiles),
        multiplayerTerritoryTiles(next),
        `step ${step}`,
      );
      game = next;
    }
    const claimed = multiplayerOwnedTileIds(game);
    expect(
      ring(claimed.map((id) => regionalTileCoordinates(id) ?? { q: 0, r: 0 })),
    ).toBe(MAX_REGIONAL_PLACEMENT_RADIUS);
    // The peer reads the claims from the shared owners and draws the same board.
    const peerViews = multiplayerTerritoryViews(withOwners(peer, claimed));
    const terrain = (tiles: readonly TerritoryTileDefinition[]) =>
      tiles.map(({ id, terrain }) => `${id} ${terrain}`);
    expect(terrain(peerViews.map(({ tile }) => tile))).toEqual(
      terrain(multiplayerTerritoryTiles(game)),
    );
    expect(
      peerViews.filter(({ ownerKey }) => ownerKey === "peer:peer"),
    ).toHaveLength(claimed.length);
  });
});

it("buys the 401st affordable connection and reopens the expanded board", () => {
  const game = createGame({ scenarioId: 114, seed: 123 });
  currentTick(game)!.cash = 1e12;
  game.regionalConnections = [];
  while (game.regionalConnections.length < 400) {
    const before = game.regionalConnections.length;
    for (const quote of regionalConnectionQuotes(game).values()) {
      if (quote.purchases.length !== 1) continue;
      game.regionalConnections.push({
        ...quote.purchases[0],
        minute: game.date.minute,
      });
      currentTick(game)!.cash -= quote.price;
      if (game.regionalConnections.length === 400) break;
    }
    expect(game.regionalConnections.length).toBeGreaterThan(before);
  }
  const [quote] = Array.from(regionalConnectionQuotes(game).values());
  const next = gameReducer(
    game,
    acquireTile({ tileId: quote.tileId, quoteKey: quote.quoteKey }),
  );
  expect(next.regionalConnections?.length).toBe(401);
  const wire = JSON.parse(JSON.stringify(serializeSave(next)));
  expect(parseSave(wire)?.game.regionalConnections?.length).toBe(401);
  wire.game.regionalConnections = Array(1028).fill(
    wire.game.regionalConnections[0],
  );
  expect(parseSave(wire)).toBeNull();
});
