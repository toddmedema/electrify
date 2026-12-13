import { createNextState } from "@reduxjs/toolkit";
import { currentTick } from "./helpers/GameSelectors";
import { regionalConnectionQuotes } from "./helpers/RegionalConnections";
import { regionalMapViews } from "./helpers/RegionalMap";
import gameReducer, { tickState } from "./reducers/Game";
import { acquireTile } from "./reducers/GameActions";
import { parseSave, serializeSave } from "./SaveGame";
import { SAVE_SCHEMA_VERSION } from "./SaveSchema";
import { createGame } from "./testing/Simulator";
import type { GameType } from "./Types";

const raw = (game: GameType) =>
  JSON.parse(JSON.stringify(serializeSave(game))) as ReturnType<
    typeof serializeSave
  > & { game: Record<string, unknown> };

/** A regional map with one connection already under construction. */
const connected = (scenarioId = 111, replay?: { version?: 3 | 4 | 5 }) => {
  const opening = createNextState(
    createGame({ scenarioId, seed: 4 }),
    (draft) => {
      currentTick(draft)!.cash = 1e12;
      if (replay) {
        draft.regionalMapVersion = replay.version;
        delete draft.regionalHydroSitingVersion;
      }
    },
  );
  const quote = [...regionalConnectionQuotes(opening).values()][0];
  return gameReducer(
    opening,
    acquireTile({ tileId: quote.tileId, quoteKey: quote.quoteKey }),
  );
};

it("loads a schema 31 regional save with its fleet, cash and wired land unchanged", () => {
  const game = createNextState(
    createGame({ scenarioId: 111, seed: 4 }),
    (draft) => {
      delete draft.regionalHydroSitingVersion;
    },
  );
  const old = raw(game);
  old.schemaVersion = 31;
  const parsed = parseSave(old);
  expect(parsed).not.toBeNull();
  expect(parsed!.schemaVersion).toBe(SAVE_SCHEMA_VERSION);
  expect(parsed!.game.facilities).toEqual(old.game.facilities);
  expect(currentTick(parsed!.game)!.cash).toBe(currentTick(game)!.cash);
  expect(parsed!.game.regionalConnections).toBeUndefined();
  expect(parsed!.game.regionalHydroSitingVersion).toBeUndefined();
  // Ownership comes from the fleet, so the same tiles are company property as before.
  const owned = (state: GameType) =>
    regionalMapViews(state)
      .filter(({ owned }) => owned)
      .map(({ tile }) => tile.id);
  expect(owned(parsed!.game)).toEqual(owned(game));
  expect(parseSave(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
});

it.each([
  [111, undefined, undefined],
  [100, undefined, {}],
  [100, 3, { version: 3 as const }],
  [100, 4, { version: 4 as const }],
  [100, 5, { version: 5 as const }],
  [100, 5, undefined],
] as const)(
  "keeps regional map %i and its receipts through a round trip and resumed play",
  (scenarioId, version, replay) => {
    const game = connected(scenarioId, replay);
    expect(game.regionalConnections).toHaveLength(1);
    expect(game.regionalMapVersion).toBe(version);
    const parsed = parseSave(raw(game));
    expect(parsed).not.toBeNull();
    expect(parsed!.game.regionalMapVersion).toBe(version);
    expect(parsed!.game.regionalHydroSitingVersion).toBe(
      replay ? undefined : 1,
    );
    expect(parsed!.game.regionalConnections).toEqual(game.regionalConnections);
    const board = (state: GameType) =>
      regionalMapViews(state).map(({ tile, owned, facility }) => [
        tile,
        owned,
        facility?.name,
      ]);
    expect(board(parsed!.game)).toEqual(board(game));
    const again = parseSave(raw(parsed!.game))!;
    expect(again.game).toEqual(parsed!.game);
    const a = parsed!.game;
    const b = again.game;
    for (let step = 0; step < 5; step++) {
      tickState(a);
      tickState(b);
    }
    expect(JSON.stringify(b)).toEqual(JSON.stringify(a));
    expect(a.regionalConnections).toEqual(game.regionalConnections);
  },
);

it("retains the new solo Hydro siting policy through save and resume", () => {
  const game = connected(100);
  expect(game.regionalHydroSitingVersion).toBe(1);
  const parsed = parseSave(raw(game));
  expect(parsed?.game.regionalHydroSitingVersion).toBe(1);
  tickState(parsed!.game);
  expect(parseSave(raw(parsed!.game))?.game.regionalHydroSitingVersion).toBe(1);

  const invalid = raw(game);
  Object.assign(invalid.game, { regionalHydroSitingVersion: 2 });
  expect(parseSave(invalid)).toBeNull();
  const valley = raw(createGame({ scenarioId: 116, seed: 4 }));
  expect(valley.game.regionalHydroSitingVersion).toBeUndefined();
  Object.assign(valley.game, { regionalHydroSitingVersion: 1 });
  expect(parseSave(valley)).toBeNull();
});

it("rejects edited receipts, receipts outside regional maps and future schemas", () => {
  const game = connected();
  const edited = raw(game);
  (edited.game.regionalConnections as { price: number }[])[0].price = 1;
  expect(parseSave(edited)).toBeNull();

  const valley = raw(createGame({ scenarioId: 116, seed: 4 }));
  valley.game.regionalConnections = raw(game).game.regionalConnections;
  expect(parseSave(valley)).toBeNull();

  expect(
    parseSave({ ...raw(game), schemaVersion: SAVE_SCHEMA_VERSION + 1 }),
  ).toBeNull();
  const unsupportedMap = raw(game);
  Object.assign(unsupportedMap.game, { regionalMapVersion: 6 });
  expect(parseSave(unsupportedMap)).toBeNull();
  const wrongShape = raw(game);
  Object.assign(wrongShape.game, { regionalConnections: {} });
  expect(parseSave(wrongShape)).toBeNull();
});

it("rejects sampled terrain on the authored wildfire board", () => {
  const game = raw(createGame({ scenarioId: 111, seed: 4 }));
  Object.assign(game.game, { regionalMapVersion: 3 });
  expect(parseSave(game)).toBeNull();
});
