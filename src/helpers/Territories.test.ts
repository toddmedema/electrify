import { GENERATORS, STORAGE } from "../data/Facilities";
import { runMonths } from "../testing/SimulationTestHelpers";
import { createGame } from "../testing/Simulator";
import { cityProfile } from "./CityProfiles";
import {
  availableTerritoryTiles,
  territoryTilePowerLimit,
} from "./TerritoryTiles";
import { currentTick } from "./GameSelectors";
import {
  hasTerritoryNetwork,
  landPurchaseQuote,
  purchaseLand,
  purchaseTile,
  ownedTerritories,
  territoryBuildAvailability,
  territorySiteInventory,
  territoryDemandShares,
  tilePurchaseQuote,
  unavailableTileConnectionReason,
} from "./Territories";
import { territoryTileViews } from "./TerritoryMapState";
import { tileSupportsFacilityTechnology } from "./TerritoryTiles";
import { HEX_NEIGHBORS } from "./HexNeighbors";
import { transferUtility, acquisitionQuote } from "./Expansion";
import reducer, { buildFacility, sellFacility } from "../reducers/Game";

function ready() {
  const game = createGame({ scenarioId: 116, seed: 61 });
  currentTick(game)!.cash = 1e9;
  return game;
}
function buyLand(game: ReturnType<typeof ready>) {
  const quote = landPurchaseQuote(game)!;
  expect(
    purchaseLand(game, {
      territoryId: quote.territoryId,
      quoteKey: quote.quoteKey,
    }),
  ).toBe(true);
}
it("distinguishes disconnected land from unconnectable water", () => {
  const game = ready();
  const distantLand = "frontier:-7:-2";
  expect(
    unavailableTileConnectionReason(game, "frontier:-5:-3"),
  ).toBeUndefined();
  expect(unavailableTileConnectionReason(game, distantLand)).toBe(
    "Connect an adjacent tile first.",
  );
  expect(
    unavailableTileConnectionReason({ ...game, scenarioId: 100 }, distantLand),
  ).toBeUndefined();
  expect(unavailableTileConnectionReason(game, "frontier:-5:-5")).toBe(
    "This tile cannot be connected.",
  );
  expect(unavailableTileConnectionReason(game, "frontier:-5:-2")).toBe(
    "This tile cannot be connected.",
  );
});

it("connects a river that is not a city without making it a building site", () => {
  const game = ready();
  const views = territoryTileViews(game);
  const owned = new Set(
    views.filter(({ owned }) => owned).map(({ tile }) => `${tile.q},${tile.r}`),
  );
  const river = views.find(
    ({ tile, connectable }) =>
      connectable && tile.terrain === "river" && tile.urbanRiver !== true,
  );
  expect(river).toBeDefined();
  expect(tileSupportsFacilityTechnology(river!.tile, { fuel: "Sun" })).toBe(
    false,
  );
  const quote = tilePurchaseQuote(game, river!.tile.id)!;
  expect(quote.purchases[0].connectionDistance).toBeGreaterThan(0);
  expect(
    purchaseTile(game, { tileId: quote.tileId, quoteKey: quote.quoteKey }),
  ).toBe(true);
  const after = territoryTileViews(game);
  expect(after.find(({ tile }) => tile.id === river!.tile.id)).toMatchObject({
    owned: true,
  });
  expect(
    tileSupportsFacilityTechnology(
      after.find(({ tile }) => tile.id === river!.tile.id)!.tile,
      { fuel: "Sun" },
    ),
  ).toBe(false);
  const reached = after.some(
    ({ tile, connectable }) =>
      connectable &&
      tile.id !== river!.tile.id &&
      HEX_NEIGHBORS.some(
        ([dq, dr]) =>
          tile.q + dq === river!.tile.q && tile.r + dr === river!.tile.r,
      ) &&
      !owned.has(`${tile.q},${tile.r}`),
  );
  expect(reached).toBe(true);
});

it("enables site budgets only in the expansion scenario", () => {
  const game = ready();
  expect(hasTerritoryNetwork(game)).toBe(true);
  expect(hasTerritoryNetwork({ ...game, scenarioId: 100 })).toBe(false);
  expect(ownedTerritories(game)).toEqual(["champlain"]);
});
it("pays the connection quote before the building site comes online", () => {
  const game = createGame({ scenarioId: 116, seed: 61 });
  const before = {
    cash: currentTick(game)!.cash,
    customers: currentTick(game)!.customers,
    netWorth: currentTick(game)!.netWorth,
    facilities: game.facilities.length,
  };
  const quote = landPurchaseQuote(game)!;
  expect(quote.price).toBeCloseTo(4.2e6);
  buyLand(game);
  expect(currentTick(game)!.cash).toBeCloseTo(before.cash - quote.price, 5);
  expect(currentTick(game)!.cash).toBeGreaterThan(100e6);
  expect(currentTick(game)!.netWorth).toBe(before.netWorth);
  expect(currentTick(game)!.customers).toBe(before.customers);
  expect(game.facilities).toHaveLength(before.facilities);
  expect(game.transmission!.lines).toEqual([]);
  expect(ownedTerritories(game)).not.toContain("green-uplands");
  expect(landPurchaseQuote(game)?.tileId).not.toBe(quote.tileId);
  runMonths(game, quote.buildMonths);
  expect(ownedTerritories(game)).toContain("green-uplands");
});
it.each([
  null,
  {},
  { territoryId: "ridge-electric", quoteKey: "fake" },
  { territoryId: "green-uplands", quoteKey: "fake", price: 0 },
])("rejects malformed land purchase %p atomically", (payload) => {
  const game = ready();
  const before = JSON.stringify(game);
  expect(purchaseLand(game, payload)).toBe(false);
  expect(JSON.stringify(game)).toBe(before);
});
it("rejects unaffordable and duplicate purchases atomically", () => {
  const game = ready();
  const quote = landPurchaseQuote(game)!;
  const payload = { territoryId: quote.territoryId, quoteKey: quote.quoteKey };
  currentTick(game)!.cash = quote.price - 1;
  const before = JSON.stringify(game);
  expect(purchaseLand(game, payload)).toBe(false);
  expect(JSON.stringify(game)).toBe(before);
  currentTick(game)!.cash = quote.price;
  expect(purchaseLand(game, payload)).toBe(true);
  expect(currentTick(game)!.cash).toBe(0);
  currentTick(game)!.cash = quote.price * 2;
  const next = landPurchaseQuote(game)!;
  expect(next.quoteKey).not.toBe(quote.quoteKey);
  expect(currentTick(game)!.cash).toBeGreaterThanOrEqual(next.price);
  const after = JSON.stringify(game);
  expect(purchaseLand(game, payload)).toBe(false);
  expect(JSON.stringify(game)).toBe(after);
});
it("reserves shared general sites through construction and pause; selling frees the site", () => {
  let game = ready();
  const wind = GENERATORS(game, 50e6, [20], [500]).find(
    (f) => f.fuel === "Wind",
  )!;
  expect(
    territoryBuildAvailability(game, wind, "green-uplands").buildable,
  ).toBe(false);
  const quote = landPurchaseQuote(game)!;
  for (let i = 0; i < 7; i++) buyLand(game);
  runMonths(game, quote.buildMonths);
  for (let i = 0; i < 7; i++) {
    game = JSON.parse(
      JSON.stringify(
        reducer(
          game,
          buildFacility({
            facility: wind,
            financed: false,
            territoryId: "green-uplands",
          }),
        ),
      ),
    );
  }
  expect(
    territorySiteInventory(game, "green-uplands", "general").remaining,
  ).toBe(0);
  const remote = game.facilities.find(
    (f) => f.territoryId === "green-uplands",
  )!;
  remote.paused = true;
  expect(
    territoryBuildAvailability(game, wind, "green-uplands").buildable,
  ).toBe(false);
  game = JSON.parse(JSON.stringify(reducer(game, sellFacility(remote.id))));
  expect(
    territorySiteInventory(game, "green-uplands", "general").remaining,
  ).toBe(1);
  expect(
    territoryBuildAvailability(game, { ...wind, peakW: 300e6 }, "green-uplands")
      .buildable,
  ).toBe(true);
  expect(
    territoryBuildAvailability(game, { ...wind, peakW: 301e6 }, "green-uplands")
      .buildable,
  ).toBe(false);
  const battery = STORAGE(
    { ...game, date: { ...game.date, year: 2025 } },
    50e6,
  )[0];
  expect(
    territoryBuildAvailability(game, battery, "green-uplands").buildable,
  ).toBe(true);
});
it("offers the size limit of a free compatible tile with a different legacy site label", () => {
  const game = ready();
  const solar = GENERATORS(game, 20e6, [], []).find(
    ({ name }) => name === "Solar",
  )!;
  const smallOptions = availableTerritoryTiles(game, solar, "champlain");
  const limited = smallOptions.find(
    (tile) =>
      tile.siteKind !== "open-land" &&
      territoryTilePowerLimit(tile, solar) < 100e6,
  )!;
  const occupied = availableTerritoryTiles(
    game,
    { ...solar, peakW: 1 },
    "champlain",
  )
    .filter(({ id }) => id !== limited.id)
    .map(({ id }, index) => ({
      ...game.facilities[0],
      id: 1000 + index,
      tileId: id,
    }));
  game.facilities.push(...occupied);
  const large = territoryBuildAvailability(
    game,
    { ...solar, peakW: 100e6 },
    "champlain",
  );
  expect(large).toMatchObject({
    buildable: false,
    remaining: 1,
    maxPeakW: territoryTilePowerLimit(limited, solar),
    reason: "This project exceeds the territory’s per-site power limit.",
  });
  expect(territoryBuildAvailability(game, solar, "champlain").tileId).toBe(
    limited.id,
  );
});

it("retains utility sector demand weights while using a single company demand total", () => {
  const game = ready();
  const quote = acquisitionQuote(game, "ridge-electric")!;
  expect(
    transferUtility(game, {
      targetId: "ridge-electric",
      financed: false,
      quoteKey: quote.quoteKey,
    }),
  ).toBe(true);
  const tick = currentTick(game)!;
  const shares = territoryDemandShares(game, tick);
  expect(Object.values(shares).reduce((a, b) => a + b, 0)).toBeCloseTo(
    tick.demandW,
    5,
  );
  expect(shares["green-uplands"]).toBe(0);
  expect(shares["ridge-electric"]).toBeGreaterThan(0);
  const areas = [
    cityProfile(game.seed, "champlain")!,
    cityProfile(game.seed, "ridge-electric")!,
  ] as const;
  for (const sector of ["Residential", "Industrial"] as const) {
    const sectorOnly = Object.fromEntries(
      Object.keys(tick.demandByType).map((name) => [
        name,
        name === sector ? tick.demandW : 0,
      ]),
    ) as typeof tick.demandByType;
    const weights = areas.map(
      (area) => area.customers * area.demandScale * area.energyShares[sector],
    );
    const result = territoryDemandShares(game, {
      ...tick,
      demandByType: sectorOnly,
    });
    expect(result["ridge-electric"]).toBeCloseTo(
      (tick.demandW * weights[1]) / (weights[0] + weights[1]),
      5,
    );
  }
});
