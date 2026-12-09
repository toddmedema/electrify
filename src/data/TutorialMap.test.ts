import cloneDeep from "lodash.clonedeep";
import { MINUTES_PER_MONTH } from "../helpers/DateTime";
import { createGame } from "../testing/Simulator";
import gameReducer, { buildFacility, tickState } from "../reducers/Game";
import {
  projectCatalogue,
  projectSiteQuote,
  selectProject,
} from "../helpers/ProjectBuild";
import { territoryMapBoard } from "../helpers/TerritoryMapState";
import { ownsTerritoryTile } from "../helpers/TerritoryTiles";
import { validTerritoryNetwork } from "../helpers/TerritoryValidation";
import { VALLEY_BOARD } from "./TerritoryTiles";
import {
  showsGuidedTutorialMap,
  TUTORIAL_BATTERY,
  TUTORIAL_OIL,
  TUTORIAL_PEAKER,
  TUTORIAL_SOLAR,
  TUTORIAL_STARTER_TILES,
  type TutorialBuildGuide,
} from "./TutorialMap";

describe("guided tutorial map", () => {
  it("keeps the compact board while the first objective is still being assigned", () => {
    expect(showsGuidedTutorialMap(-1, true, false)).toBe(true);
    expect(showsGuidedTutorialMap(-1, false, false)).toBe(false);
    expect(showsGuidedTutorialMap(-2, true, false)).toBe(false);
    expect(showsGuidedTutorialMap(0, true, true)).toBe(true);
    expect(showsGuidedTutorialMap(8, true, false)).toBe(false);
  });
});

describe("guided tutorial territory", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it.each([0, 1, 2, 3, 4, 5])(
    "opens lesson %i on connected authored lots",
    (scenarioId) => {
      const game = createGame({ scenarioId });
      const { views } = territoryMapBoard(game, true);
      expect(views.length).toBeLessThan(VALLEY_BOARD.length / 2);
      expect(
        views
          .filter(({ owned }) => owned)
          .map(({ tile }) => tile.id)
          .sort(),
      ).toEqual([...TUTORIAL_STARTER_TILES].sort());
      expect(
        views.some(
          ({ tile, owned }) => owned && tile.city?.name === "Burlington",
        ),
      ).toBe(true);
      expect(views.some(({ connectable }) => connectable)).toBe(true);
      expect(
        game.facilities.every(({ tileId }) =>
          views.some(({ tile, owned }) => owned && tile.id === tileId),
        ),
      ).toBe(true);
      expect(validTerritoryNetwork(game)).toBe(true);
    },
  );

  it("exposes the full board in practice with the same connected territory", () => {
    const game = createGame({ scenarioId: 1 });
    const practice = territoryMapBoard(game);
    expect(practice.views).toHaveLength(VALLEY_BOARD.length);
    expect(practice.views.filter(({ owned }) => owned)).toHaveLength(
      TUTORIAL_STARTER_TILES.size,
    );
    expect(ownsTerritoryTile(game, "champlain:site-3")).toBe(false);
    // Old tutorial checkpoints still retain the land they started with.
    expect(
      ownsTerritoryTile(
        {
          ...game,
          territoryNetwork: {
            ...game.territoryNetwork!,
            tutorialStarter: undefined,
          },
        },
        "champlain:site-3",
      ),
    ).toBe(true);
  });

  it("has working connected quotes for every guided project and keeps Trade neighbors", () => {
    let generators = createGame({ scenarioId: 1 });
    const buy = (game: typeof generators, guide: TutorialBuildGuide) => {
      const facility = projectCatalogue(game, guide.size, !!guide.storage).find(
        ({ name }) => name === guide.name,
      )!;
      const quote = projectSiteQuote(game, selectProject(facility), guide.site);
      expect(quote.facility).toBeDefined();
      expect(quote.owned).toBe(true);
      expect(quote.connection).toBeUndefined();
      const purchased = gameReducer(
        game,
        buildFacility({
          facility: quote.facility!,
          financed: false,
          territoryId: "champlain",
          tileId: guide.site,
        }),
      );
      expect(
        purchased.facilities.some(
          ({ name, tileId }) => name === guide.name && tileId === guide.site,
        ),
      ).toBe(true);
      return purchased;
    };
    generators = buy(generators, TUTORIAL_PEAKER);
    buy(generators, TUTORIAL_SOLAR);
    buy(createGame({ scenarioId: 2 }), TUTORIAL_BATTERY);
    const forecasting = cloneDeep(
      buy(createGame({ scenarioId: 5 }), TUTORIAL_OIL),
    );
    for (
      let ticks = 0;
      forecasting.date.monthsElapsed < 8 && ticks < 800;
      ticks++
    )
      tickState(forecasting);
    expect(forecasting.date.monthsElapsed).toBe(8);
    expect(
      forecasting.facilities.find(({ name }) => name === TUTORIAL_OIL.name)
        ?.minuteOperational,
    ).toBeLessThan(7 * MINUTES_PER_MONTH);
    expect(forecasting.eventLog.some(({ kind }) => kind === "BLACKOUT")).toBe(
      false,
    );
    const { views } = territoryMapBoard(createGame({ scenarioId: 112 }), true);
    expect(views).toHaveLength(VALLEY_BOARD.length);
    expect(
      views.some(
        ({ tile, acquisitionId }) =>
          tile.city && acquisitionId === "valley-electric",
      ),
    ).toBe(true);
    expect(
      views.some(
        ({ tile, acquisitionId }) =>
          tile.city && acquisitionId === "ridge-electric",
      ),
    ).toBe(true);
  });
});
