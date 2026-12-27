import cloneDeep from "lodash.clonedeep";
import { GENERATORS, getBuildFacilityQuote, STORAGE } from "../data/Facilities";
import { parseSave, serializeSave } from "../SaveGame";
import { createGame } from "../testing/Simulator";
import reducer, { buildFacility, tickState } from "../reducers/Game";
import type { GameType, TerritoryTileId } from "../Types";
import { currentTick } from "./GameSelectors";
import {
  regionalCompetitorSites,
  regionalMapViews,
  regionalProjectSites,
} from "./RegionalMap";

/** Ordinary regional build sites take any technology that needs no particular terrain. */
function ready() {
  const game = createGame({ scenarioId: 116, seed: 61 });
  currentTick(game)!.cash = 3e9;
  const site = regionalProjectSites(regionalMapViews(game), {
    name: "Wind",
    fuel: "Wind",
  })[0];
  return { game, tileId: site.id };
}
const on = (game: GameType, tileId: TerritoryTileId) =>
  game.facilities.find((facility) => facility.tileId === tileId);
const generator = (game: GameType, name: string) =>
  GENERATORS(game, 20e6, [20], [500]).find((quote) => quote.name === name)!;

it.each(["Solar", "Wind", "Coal", "Nuclear"])(
  "builds %s on an opening ordinary build site",
  (name) => {
    const { game, tileId } = ready();
    expect(on(game, tileId)).toBeUndefined();
    const technology = generator(game, name);
    expect(technology).toBeDefined();
    const quote = getBuildFacilityQuote(game, technology, undefined, tileId)!;
    expect(quote).toBeDefined();
    const built = reducer(
      game,
      buildFacility({ facility: technology, tileId, financed: false }),
    );
    expect(on(built, tileId)).toMatchObject({ name, peakW: 20e6 });
    expect(currentTick(built)!.cash).toBeCloseTo(
      currentTick(game)!.cash - quote.buildCost,
      4,
    );
  },
);

it("keeps ownership, city, occupancy, cash, size and calendar validation at purchase time", () => {
  const { game, tileId } = ready();
  const wind = generator(game, "Wind");
  const payload = { facility: wind, financed: false, tileId };
  const built = reducer(game, buildFacility(payload));
  expect(on(built, tileId)).toBeDefined();
  expect(reducer(built, buildFacility(payload))).toEqual(built);
  const [sellerTile] = regionalCompetitorSites(game).keys();
  for (const rejected of ["frontier:0:0", sellerTile] as const)
    expect(
      reducer(game, buildFacility({ ...payload, tileId: rejected })),
    ).toEqual(game);
  const poor = cloneDeep(game);
  currentTick(poor)!.cash = 0;
  expect(reducer(poor, buildFacility(payload))).toEqual(poor);
  expect(
    reducer(
      game,
      buildFacility({
        ...payload,
        facility: { ...wind, peakW: wind.maxPeakW + 1 },
      }),
    ),
  ).toEqual(game);
  const future = { ...game, date: { ...game.date, year: 2030 } };
  const ironAir = STORAGE(future, 100e6).find(
    ({ name }) => name === "Iron-Air Battery",
  )!;
  expect(ironAir).toBeDefined();
  expect(
    reducer(game, buildFacility({ ...payload, facility: ironAir })),
  ).toEqual(game);
});

it("round trips a new plant and resumes deterministically without changing its footprint", () => {
  const { game, tileId } = ready();
  const built = cloneDeep(
    reducer(
      game,
      buildFacility({
        facility: generator(game, "Wind"),
        financed: false,
        tileId,
      }),
    ),
  );
  const loaded = parseSave(
    JSON.parse(JSON.stringify(serializeSave(built))),
  )!.game;
  expect(JSON.parse(JSON.stringify(serializeSave(loaded).game))).toEqual(
    JSON.parse(JSON.stringify(serializeSave(built).game)),
  );
  tickState(built);
  tickState(loaded);
  expect(JSON.parse(JSON.stringify(serializeSave(loaded).game))).toEqual(
    JSON.parse(JSON.stringify(serializeSave(built).game)),
  );
  expect(on(loaded, tileId)?.name).toBe("Wind");
  const forged = JSON.parse(JSON.stringify(serializeSave(built)));
  forged.game.facilities.find(
    (entry: { tileId?: string }) => entry.tileId === tileId,
  ).peakW = 0;
  expect(parseSave(forged)).toBeNull();
});
