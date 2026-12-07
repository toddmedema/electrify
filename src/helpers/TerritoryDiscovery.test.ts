import { tileConnectionDuration } from "./TerritoryConnections";
import { MINUTES_PER_MONTH } from "./DateTime";
import { municipalUtilityAt } from "../data/MunicipalUtilities";
import { isAdjacentToOwnedTerritoryTile } from "./TerritoryTiles";
import { runMonths } from "../testing/SimulationTestHelpers";
import cloneDeep from "lodash.clonedeep";
import { GENERATORS } from "../data/Facilities";
import {
  frontierCoordinates,
  getTerritoryDefinition,
  territoryHydroSiteId,
} from "../data/Territories";
import { VALLEY_BOARD, territoryTileAt } from "../data/TerritoryTiles";
import { validHydroClaims } from "../data/HydroSites";
import { parseSave, serializeSave } from "../SaveGame";
import reducer, { buildFacility, tickState } from "../reducers/Game";
import { acquireTile, acquireUtility } from "../reducers/GameActions";
import { createGame } from "../testing/Simulator";
import type { GameType, TerritoryTileId } from "../Types";
import { currentTick } from "./GameSelectors";
import { acceptAgreement, powerAgreementQuote } from "./PowerAgreements";
import {
  tilePurchaseQuote,
  tilePurchaseQuotes,
  purchaseTile,
  territoryBuildAvailability,
  territoryDemandByType,
  landTransferredCustomers,
} from "./Territories";
import {
  getTerritoryTile,
  ownsTerritoryTile,
  scenarioMapTiles,
  territoryHexDistance,
} from "./TerritoryTiles";
import { validTerritoryNetwork } from "./TerritoryValidation";
import { acquisitionQuote } from "./Expansion";

function ready() {
  const game = createGame({ scenarioId: 116, seed: 61 });
  currentTick(game)!.cash = 3e9;
  return game;
}
function buy(game: GameType, tileId: TerritoryTileId) {
  const quote = tilePurchaseQuote(game, tileId)!;
  expect(quote).toBeDefined();
  const next = cloneDeep(
    reducer(game, acquireTile({ tileId, quoteKey: quote.quoteKey })),
  );
  expect(ownsTerritoryTile(next, tileId)).toBe(true);
  Object.assign(game, next);
  return quote;
}
/** Buy a visible path toward a target through the same public purchase owner. */
function reveal(game: GameType, target: { q: number; r: number }) {
  const distance = (tile: { q: number; r: number }) =>
    territoryHexDistance(tile, target);
  for (let step = 0; step < 40; step++) {
    const tile = territoryTileAt(target.q, target.r)!;
    if (
      tilePurchaseQuote(game, tile.id) ||
      acquisitionQuote(game, tile.territoryId) ||
      ownsTerritoryTile(game, tile)
    )
      return tile;
    const municipal = municipalUtilityAt(tile);
    if (
      municipal?.plant &&
      [tile, getTerritoryTile(municipal.plant.tileId)!].some((site) =>
        isAdjacentToOwnedTerritoryTile(game, site),
      )
    ) {
      runMonths(
        game,
        tileConnectionDuration(game.difficulty) / MINUTES_PER_MONTH,
      );
      continue;
    }
    const candidates = [...tilePurchaseQuotes(game).keys()]
      .map((id) => getTerritoryTile(id)!)
      .sort((a, b) => distance(a) - distance(b));
    expect(candidates.length).toBeGreaterThan(0);
    buy(game, candidates[0].id);
  }
  throw new Error("Did not reveal target");
}
it.each([
  "frontier:-0:2",
  "frontier:01:2",
  "frontier:1.5:2",
  "frontier:1e2:0",
  "frontier:NaN:0",
  "frontier:9007199254740992:0",
  "frontier:1:2:3",
])("rejects noncanonical or unsafe coordinate %s", (id) => {
  expect(frontierCoordinates(id)).toBeUndefined();
  expect(getTerritoryTile(id)).toBeUndefined();
});
it("generates stable terrain and benefits at far finite coordinates, independently of weather seeds", () => {
  const id = "frontier:1000000:-2000000";
  expect(getTerritoryTile(id)).toEqual(getTerritoryTile(id));
  expect(getTerritoryDefinition(id)).toEqual(getTerritoryDefinition(id));
  expect(getTerritoryTile(id)).toMatchObject({
    q: 1000000,
    r: -2000000,
    territoryId: id,
  });
  expect(getTerritoryTile("frontier:-4:-4")).toBeUndefined(); // authored home cell
});
it("moves the fading outward when a frontier tile becomes owned", () => {
  const game = ready();
  const [id] = tilePurchaseQuotes(game).keys();
  const before = scenarioMapTiles(game);
  expect(before.find(({ tile }) => tile.id === id)?.visibilityDistance).toBe(1);
  buy(game, id);
  const after = scenarioMapTiles(game);
  expect(after.map(({ tile }) => tile.id)).toEqual(
    before.map(({ tile }) => tile.id),
  );
  expect(after.find(({ tile }) => tile.id === id)?.visibilityDistance).toBe(0);
  expect(
    after.some(
      ({ visibilityDistance }, index) =>
        visibilityDistance < before[index].visibilityDistance,
    ),
  ).toBe(true);
});

it("keeps the solo board and fading steady while a power agreement starts or ends", () => {
  const game = ready();
  const before = scenarioMapTiles(game);
  const offer = powerAgreementQuote(game, "valley-purchase")!;
  expect(
    acceptAgreement(game, {
      blockId: offer.id,
      quoteKey: offer.quoteKey,
      durationYears: offer.durationYears,
    }),
  ).toBe(true);
  expect(scenarioMapTiles(game)).toEqual(before);
  game.date.minute = offer.receipt.endMinute;
  expect(scenarioMapTiles(game)).toEqual(before);
});

it("does not grant neighboring authored sites, duplicate cash or customer credit", () => {
  const game = ready();
  const first = buy(game, "green-uplands:site-0");
  expect(ownsTerritoryTile(game, "green-uplands:site-1")).toBe(false);
  const wind = GENERATORS(
    game,
    50e6,
    [20],
    [500],
    [],
    [],
    "green-uplands",
  ).find(({ name }) => name === "Wind")!;
  expect(
    territoryBuildAvailability(
      game,
      wind,
      "green-uplands",
      "green-uplands:site-1",
    ).buildable,
  ).toBe(false);
  const after = JSON.stringify(game);
  expect(
    purchaseTile(game, { tileId: first.tileId, quoteKey: first.quoteKey }),
  ).toBe(false);
  expect(JSON.stringify(game)).toBe(after);
  const city = reveal(game, { q: 1, r: 3 });
  if (!city.city) throw new Error("Expected authored industrial city");
  const customers = currentTick(game)!.customers;
  const quote = acquisitionQuote(game, city.territoryId)!;
  const payload = {
    targetId: quote.targetId,
    financed: false,
    quoteKey: quote.quoteKey,
  };
  const purchased = reducer(game, acquireUtility(payload));
  expect(currentTick(purchased)!.customers).toBe(customers + quote.customers);
  expect(landTransferredCustomers(purchased, city.territoryId)).toBe(
    quote.customers,
  );
  expect(reducer(purchased, acquireUtility(payload))).toBe(purchased);
});
function generatedTarget(benefit: string) {
  if (benefit === "general") return getTerritoryTile("frontier:-5:-3")!;
  const tile = VALLEY_BOARD.find(
    (candidate) =>
      candidate.id.startsWith("frontier:") &&
      getTerritoryDefinition(candidate.territoryId)?.benefit === benefit,
  );
  if (!tile) throw new Error(`Missing generated ${benefit} fixture`);
  return tile;
}
function expectDeterministicResume(game: GameType) {
  expect(validTerritoryNetwork(game)).toBe(true);
  const restored = parseSave(
    JSON.parse(JSON.stringify(serializeSave(game))),
  )!.game;
  tickState(game);
  tickState(restored);
  expect(JSON.parse(JSON.stringify(restored))).toEqual(
    JSON.parse(JSON.stringify(game)),
  );
}
it.each(["general", "hydro", "geothermal"] as const)(
  "generated %s cells build through the real bounded resource owners",
  (benefit) => {
    let game = ready();
    const target = generatedTarget(benefit);
    reveal(game, target);
    const connection = buy(game, target.id);
    runMonths(game, connection.buildMonths);
    const name =
      benefit === "hydro"
        ? "Hydro"
        : benefit === "geothermal"
          ? "Geothermal"
          : "Wind";
    const facility = GENERATORS(
      game,
      20e6,
      [20],
      [500],
      [],
      [],
      target.territoryId,
      target.id,
    ).find((entry) => entry.name === name)!;
    expect(facility.available).toBe(true);
    expect(
      territoryBuildAvailability(game, facility, target.territoryId, target.id)
        .buildable,
    ).toBe(true);
    game = cloneDeep(
      reducer(
        game,
        buildFacility({
          facility,
          financed: false,
          territoryId: target.territoryId,
          tileId: target.id,
        }),
      ),
    );
    const built = game.facilities.find(({ tileId }) => tileId === target.id)!;
    expect(built).toBeDefined();
    expect(built.hydroSiteId).toBe(
      benefit === "hydro"
        ? territoryHydroSiteId(target.territoryId)
        : undefined,
    );
    expect(validHydroClaims(game)).toBe(true);
    expect(
      territoryBuildAvailability(game, facility, target.territoryId, target.id)
        .buildable,
    ).toBe(false);
    const forged = JSON.parse(JSON.stringify(serializeSave(game)));
    forged.game.facilities.find(
      (entry: { tileId?: string }) => entry.tileId === target.id,
    ).peakW = benefit === "general" ? 0 : 1e9;
    expect(parseSave(forged)).toBeNull();
    expectDeterministicResume(game);
  },
);
it.each(["residential", "industrial"] as const)(
  "authored %s cities use the sector customer owner once",
  (benefit) => {
    const game = ready();
    const target = getTerritoryTile(
      benefit === "residential" ? "parcel-1:city" : "parcel-11:city",
    )!;
    reveal(game, target);
    const offer = acquisitionQuote(game, target.territoryId)!;
    const acquired = reducer(
      game,
      acquireUtility({
        targetId: offer.targetId,
        quoteKey: offer.quoteKey,
        financed: false,
      }),
    );
    Object.assign(game, cloneDeep(acquired));
    expect(offer.customers).toBeGreaterThan(0);
    expect(
      territoryDemandByType(game, currentTick(game)!, target.territoryId)[
        benefit === "residential" ? "Residential" : "Industrial"
      ],
    ).toBeGreaterThan(0);
    expectDeterministicResume(game);
  },
);
it.each([
  null,
  [null],
  [{}],
  [{ tileId: "frontier:-0:2", minute: 0, price: 3e6 }],
])("rejects malformed physical receipts %p without throwing", (receipts) => {
  const raw = JSON.parse(JSON.stringify(serializeSave(ready())));
  raw.game.territoryNetwork.tilePurchases = receipts;
  expect(() => parseSave(raw)).not.toThrow();
  expect(parseSave(raw)).toBeNull();
});
