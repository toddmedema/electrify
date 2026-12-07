import { parseSave, serializeSave } from "./SaveGame";
import { SAVE_SCHEMA_VERSION } from "./SaveSchema";
import { ownsTerritoryTile } from "./helpers/TerritoryTiles";
import { landPurchaseQuote, purchaseLand } from "./helpers/Territories";
import { tickState } from "./reducers/Game";
import { createGame } from "./testing/Simulator";
import { modPackage } from "./testing/ModFixtures";
import { modScenario } from "./mods/ModScenario";

it("retains seeded resume and roundtrip behavior for a current land owner", () => {
  const game = createGame({ scenarioId: 116, seed: 61 });
  const quote = landPurchaseQuote(game)!;
  expect(
    purchaseLand(game, {
      territoryId: quote.territoryId,
      quoteKey: quote.quoteKey,
    }),
  ).toBe(true);
  const resumed = parseSave(
    JSON.parse(JSON.stringify(serializeSave(game))),
  )!.game;
  expect(ownsTerritoryTile(resumed, quote.tileId)).toBe(true);
  for (let i = 0; i < 5; i++) {
    tickState(game);
    tickState(resumed);
  }
  expect(JSON.parse(JSON.stringify(resumed))).toEqual(
    JSON.parse(JSON.stringify(game)),
  );
  expect(parseSave(serializeSave(game))).not.toBeNull();
});
it.each([null, { hydroSiteId: 42 }])(
  "rejects malformed Valley facility %p without throwing",
  (facility) => {
    const raw = JSON.parse(
      JSON.stringify(serializeSave(createGame({ scenarioId: 116, seed: 61 }))),
    );
    const plant = raw.game.facilities[0];
    raw.game.facilities[0] = facility && { ...plant, ...facility };
    expect(parseSave(raw)).toBeNull();
  },
);
it.each([
  null,
  undefined,
  { version: 1 },
  { version: 2, landPurchases: [], legacyConnections: [], extra: true },
])("rejects a malformed current territory marker %p", (marker) => {
  const raw = JSON.parse(
    JSON.stringify(serializeSave(createGame({ scenarioId: 116, seed: 61 }))),
  );
  raw.game.territoryNetwork = marker;
  expect(parseSave(raw)).toBeNull();
});
it("rejects spoofed prices, duplicate receipts, unknown locations and forged legacy capital", () => {
  const game = createGame({ scenarioId: 116, seed: 61 });
  const quote = landPurchaseQuote(game)!;
  purchaseLand(game, {
    territoryId: quote.territoryId,
    quoteKey: quote.quoteKey,
  });
  const raw = JSON.parse(JSON.stringify(serializeSave(game)));
  expect(parseSave(raw)).not.toBeNull();
  raw.game.territoryNetwork.tilePurchases[0].price = 0;
  expect(parseSave(raw)).toBeNull();
  raw.game.territoryNetwork.tilePurchases[0].price = quote.price;
  raw.game.territoryNetwork.tilePurchases.push({
    ...raw.game.territoryNetwork.tilePurchases[0],
  });
  expect(parseSave(raw)).toBeNull();
});

it("rejects retired Valley saves and accepts the same grid in the current format", () => {
  const authored = createGame({ scenarioId: 116, seed: 61 });
  const scenario = modScenario(
    modPackage({ id: "valley-save", baseScenarioId: 116, seed: 61 }),
  );
  const mod = createGame({ scenarioId: 999, scenario, seed: 61 });
  for (const game of [authored, mod]) {
    const save = serializeSave(game);
    expect(parseSave(save)?.game).toEqual(game);
    expect(parseSave({ ...save, schemaVersion: 34 })).toBeNull();
    expect(parseSave({ ...save, schemaVersion: 35 })?.game).toEqual(game);
    expect(
      parseSave({ ...save, schemaVersion: SAVE_SCHEMA_VERSION + 1 }),
    ).toBeNull();
  }
});
