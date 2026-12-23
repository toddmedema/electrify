import { createNextState } from "@reduxjs/toolkit";
import { currentTick } from "./helpers/GameSelectors";
import { regionalConnectionQuotes } from "./helpers/RegionalConnections";
import { createDataCenterScenario } from "./helpers/DataCenterScenario";
import { projectSiteQuote } from "./helpers/ProjectBuild";
import { getSimLocation } from "./testing/SimData";
import { regionalMapViews, regionalProjectSites } from "./helpers/RegionalMap";
import gameReducer, { buildFacility, tickState } from "./reducers/Game";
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
const connected = (scenarioId = 111) => {
  const opening = createNextState(
    createGame({ scenarioId, seed: 4 }),
    (draft) => {
      currentTick(draft)!.cash = 1e12;
    },
  );
  const quote = [...regionalConnectionQuotes(opening).values()][0];
  return gameReducer(
    opening,
    acquireTile({ tileId: quote.tileId, quoteKey: quote.quoteKey }),
  );
};

it.each([
  [111, undefined],
  [100, 5],
] as const)(
  "keeps regional map %i and its receipts through a round trip and resumed play",
  (scenarioId, version) => {
    const game = connected(scenarioId);
    expect(game.regionalConnections).toHaveLength(1);
    expect(game.regionalMapVersion).toBe(version);
    const parsed = parseSave(raw(game));
    expect(parsed).not.toBeNull();
    expect(parsed!.game.regionalMapVersion).toBe(version);
    expect(parsed!.game.regionalHydroSitingVersion).toBe(1);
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

it("rejects edited receipts, receipts outside regional maps and future schemas", () => {
  const game = connected();
  const edited = raw(game);
  (edited.game.regionalConnections as { price: number }[])[0].price = 1;
  expect(parseSave(edited)).toBeNull();

  const valley = raw(createGame({ scenarioId: 116, seed: 4 }));
  expect(parseSave(valley)).not.toBeNull();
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

it("cuts over saves when tidal channels replace offshore project sites", () => {
  const scenario = createDataCenterScenario(
    getSimLocation("Edinburgh")!,
    2025,
    5e6,
  );
  const opening = createGame({ scenarioId: scenario.id, scenario, seed: 931 });
  const project = {
    name: "Offshore Wind",
    fuel: "Offshore Wind",
    peakW: 20e6,
  } as const;
  // Schema 48 allowed this project on the Forth before the tidal survey.
  expect(
    projectSiteQuote(opening, project, "frontier:4:-6").facility,
  ).toBeUndefined();
  const site = regionalProjectSites(regionalMapViews(opening), project)[0];
  const { facility } = projectSiteQuote(opening, project, site.id);
  if (!facility) throw new Error("Expected a buildable offshore site");
  const built = gameReducer(
    opening,
    buildFacility({ facility, financed: false, tileId: site.id }),
  );
  const plant = built.facilities.find(({ tileId }) => tileId === site.id)!;
  expect(plant.name).toBe("Offshore Wind");
  const save = raw(built);
  const resumed = parseSave(save)!.game;
  expect(
    regionalMapViews(resumed).find(({ tile }) => tile.id === site.id)
      ?.operatingFacility?.id,
  ).toBe(plant.id);
  expect(parseSave({ ...save, schemaVersion: 48 }) === null).toBe(true);
});
