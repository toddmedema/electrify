import cloneDeep from "lodash.clonedeep";
import { GENERATORS, getBuildFacilityQuote, STORAGE } from "../data/Facilities";
import { TERRITORY_TILES } from "../data/TerritoryTiles";
import * as tileData from "../data/TerritoryTiles";
import reducer, { buildFacility } from "../reducers/Game";
import { parseSave, serializeSave } from "../SaveGame";
import { acquireTile } from "../reducers/GameActions";
import { createGame } from "../testing/Simulator";
import { currentTick } from "./GameSelectors";
import { acceptAgreement, powerAgreementQuote } from "./PowerAgreements";
import {
  tilePurchaseQuote,
  tilePurchaseQuotes,
  territoryBuildAvailability,
  tilePrice,
} from "./Territories";
import {
  getTerritoryTile,
  tileFitsFacility,
  scenarioMapTiles,
  tileSupportsFacilityTechnology,
  territoryTilePowerLimit,
} from "./TerritoryTiles";

function ready() {
  const game = createGame({ scenarioId: 116, seed: 61 });
  currentTick(game)!.cash = 3e9;
  return game;
}

it("quotes only neutral cells touching physical owned land, while sight extends three rings", () => {
  const game = ready();
  const distant = getTerritoryTile("frontier:-7:-2")!;
  expect(
    scenarioMapTiles(game).find(({ tile }) => tile.id === distant.id)
      ?.visibilityDistance,
  ).toBe(3);
  expect(tilePurchaseQuote(game, distant.id)).toBeUndefined();
  expect(tilePurchaseQuotes(game).has(distant.id)).toBe(false);
  const before = JSON.stringify(game);
  const forgedQuote = JSON.stringify([distant.id, 3e6, "general", 0]);
  expect(
    JSON.stringify(
      reducer(game, acquireTile({ tileId: distant.id, quoteKey: forgedQuote })),
    ),
  ).toBe(before);
  const adjacent = tilePurchaseQuote(game, "frontier:-5:-3")!;
  expect(adjacent).toBeDefined();
  const expanded = cloneDeep(
    reducer(
      game,
      acquireTile({ tileId: adjacent.tileId, quoteKey: adjacent.quoteKey }),
    ),
  );
  expect(tilePurchaseQuote(expanded, distant.id)).toBeUndefined();
  const next = tilePurchaseQuote(expanded, "frontier:-6:-3")!;
  expect(next).toBeDefined();
  const reached = reducer(
    expanded,
    acquireTile({ tileId: next.tileId, quoteKey: next.quoteKey }),
  );
  expect(tilePurchaseQuote(reached, distant.id)).toBeDefined();
});

it("does not grant purchase adjacency through a signed PPA", () => {
  const game = ready();
  const offer = powerAgreementQuote(game, "valley-purchase")!;
  expect(
    acceptAgreement(game, { blockId: offer.id, quoteKey: offer.quoteKey }),
  ).toBe(true);
  const remote = getTerritoryTile("frontier:5:-4")!;
  expect(tilePurchaseQuote(game, remote.id)).toBeUndefined();
  expect(tilePurchaseQuotes(game).has(remote.id)).toBe(false);
});

it("bounds owned coordinate reads while quoting a long purchased frontier", () => {
  const game = ready();
  const count = 500;
  game.territoryNetwork!.tilePurchases = Array.from(
    { length: count },
    (_, index) => ({
      tileId: `frontier:${-5 - index}:-3`,
      minute: 0,
      price: 3e6,
    }),
  );
  const budget = count * 100;
  let reads = 0;
  const read = (value: number) => {
    if (++reads > budget)
      throw new Error(
        "Purchase quotes exceeded the owned-coordinate read budget",
      );
    return value;
  };
  const generate = tileData.getGeneratedTerritoryTile;
  const spy = jest
    .spyOn(tileData, "getGeneratedTerritoryTile")
    .mockImplementation((id) => {
      const tile = generate(id);
      return tile
        ? {
            ...tile,
            get q() {
              return read(tile.q);
            },
            get r() {
              return read(tile.r);
            },
          }
        : undefined;
    });
  try {
    const quotes = tilePurchaseQuotes(game);
    expect(quotes.has("frontier:-505:-3")).toBe(false);
    expect(quotes.has("frontier:-506:-3")).toBe(false);
    expect(quotes.size).toBeLessThan(count);
    expect(reads).toBeGreaterThan(count);
    expect(reads).toBeLessThanOrEqual(budget);
  } finally {
    spy.mockRestore();
  }
});

it("caps general projects by terrain while named sites keep their physical power limit", () => {
  const game = ready();
  const tile = getTerritoryTile("green-uplands:site-0")!;
  game.territoryNetwork!.tilePurchases.push(
    ...Array.from({ length: 7 }, (_, i) => ({
      tileId: `green-uplands:site-${i}` as const,
      minute: 0,
      price: 3e6,
    })),
  );
  const wind = GENERATORS(
    game,
    300e6,
    [20],
    [500],
    [],
    [],
    "green-uplands",
    tile.id,
  ).find(({ name }) => name === "Wind")!;
  expect(tileFitsFacility(tile, wind)).toBe(true);
  expect(
    territoryBuildAvailability(game, wind, "green-uplands", tile.id),
  ).toMatchObject({
    buildable: true,
    maxPeakW: territoryTilePowerLimit(tile, wind),
  });
  expect(tileFitsFacility(tile, { ...wind, peakW: 300e6 + 1 })).toBe(false);
  expect(
    territoryBuildAvailability(
      game,
      { ...wind, peakW: 300e6 + 1 },
      "green-uplands",
      tile.id,
    ),
  ).toMatchObject({ buildable: false, maxPeakW: 300e6 });
  const named = TERRITORY_TILES.find((entry) => entry.siteKind === "hydro")!;
  expect(tileFitsFacility(named, wind)).toBe(false);
  expect(tileSupportsFacilityTechnology(named, wind)).toBe(false);
  expect(
    tileFitsFacility(named, { fuel: "Hydro", peakW: named.maxPeakW! }),
  ).toBe(true);
  expect(
    tileFitsFacility(named, { fuel: "Hydro", peakW: named.maxPeakW! + 1 }),
  ).toBe(false);
  expect(
    getBuildFacilityQuote(game, wind, "green-uplands", tile.id),
  ).toBeDefined();
  expect(
    getBuildFacilityQuote(
      game,
      { ...wind, peakW: wind.maxPeakW + 1 },
      "green-uplands",
      tile.id,
    ),
  ).toBeUndefined();
  const built = reducer(
    game,
    buildFacility({
      facility: wind,
      financed: true,
      territoryId: "green-uplands",
      tileId: tile.id,
    }),
  );
  expect(built.facilities.find(({ tileId }) => tileId === tile.id)?.peakW).toBe(
    300e6,
  );
  const future = { ...game, date: { ...game.date, year: 2025 } };
  const battery = STORAGE(future, 2e9).find(({ name }) => name === "Battery")!;
  expect(tileFitsFacility(tile, battery)).toBe(true);
  expect(
    getBuildFacilityQuote(
      future,
      { ...battery, peakWh: battery.maxPeakWh + 1 },
      "green-uplands",
      tile.id,
    ),
  ).toBeUndefined();
});

it("rejects a disconnected tile even with the former visibility marker", () => {
  const game = ready();
  const tileId = "frontier:-7:-3";
  const raw = JSON.parse(JSON.stringify(serializeSave(game)));
  raw.game.territoryNetwork.tilePurchases.push({
    tileId,
    minute: 0,
    price: tilePrice(game, 0, tileId),
    legacy: true,
  });
  expect(parseSave(raw)).toBeNull();
});

it("classifies the inland authored water cell as a lake and rejects new offshore construction there", () => {
  const lake = getTerritoryTile("champlain:site-14")!;
  expect(lake.terrain).toBe("lake");
  expect(tileFitsFacility(lake, { fuel: "Offshore Wind", peakW: 20e6 })).toBe(
    false,
  );
});
