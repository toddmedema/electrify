import cloneDeep from "lodash.clonedeep";
import { MINUTES_PER_MONTH } from "../helpers/DateTime";
import { createGame } from "../testing/Simulator";
import gameReducer, { buildFacility, tickState } from "../reducers/Game";
import {
  projectCatalogue,
  projectSiteQuote,
  selectProject,
} from "../helpers/ProjectBuild";
import { regionalMapViews } from "../helpers/RegionalMap";
import { tutorialGuideSite } from "../helpers/TutorialGuide";
import { validTerritoryNetwork } from "../helpers/TerritoryValidation";
import type { GameType } from "../Types";
import { SCENARIOS } from "./Scenarios";
import {
  showsGuidedTutorialMap,
  TUTORIAL_BATTERY,
  TUTORIAL_OIL,
  TUTORIAL_WIND,
  TUTORIAL_PEAKER,
  TUTORIAL_SOLAR,
  type TutorialBuildGuide,
  guidedMapViews,
} from "./TutorialMap";

const guidedViews = (game: GameType) => guidedMapViews(regionalMapViews(game));

/** Every worked project any lesson asks for, in the order its walkthrough asks. */
const LESSON_GUIDES = SCENARIOS.flatMap(({ id, tutorialSteps }) => {
  const guides = (tutorialSteps ?? []).flatMap((step, tutorialStep) =>
    "buildGuide" in step && step.buildGuide
      ? [{ guide: step.buildGuide as TutorialBuildGuide, tutorialStep }]
      : [],
  );
  return guides.length ? [{ scenarioId: id, guides }] : [];
});

/** Order the guided project on its guided site, exactly as the lesson's map offers it. */
function buy(game: GameType, guide: TutorialBuildGuide) {
  const site = tutorialGuideSite(game, guide)!;
  expect(site).toBeDefined();
  expect(guidedViews(game).find(({ tile }) => tile.id === site)).toMatchObject({
    owned: true,
    buildSite: true,
  });
  const facility = projectCatalogue(game, guide.size, !!guide.storage).find(
    ({ name }) => name === guide.name,
  )!;
  const quote = projectSiteQuote(game, selectProject(facility), site);
  expect(quote.facility).toBeDefined();
  const purchased = gameReducer(
    game,
    buildFacility({
      facility: quote.facility!,
      financed: false,
      tileId: site,
    }),
  );
  expect(
    purchased.facilities.some(
      ({ name, tileId }) => name === guide.name && tileId === site,
    ),
  ).toBe(true);
  return purchased;
}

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
    "opens lesson %i on connected land around its own city",
    (scenarioId) => {
      const game = createGame({ scenarioId });
      const views = guidedViews(game);
      expect(views.length).toBeLessThan(regionalMapViews(game).length / 2);
      expect(
        views.some(({ tile, owned }) => owned && tile.id === "frontier:0:0"),
      ).toBe(true);
      expect(views.some(({ connectable }) => connectable)).toBe(true);
      expect(
        game.facilities.every(({ id }) =>
          views.some(
            ({ owned, operatingFacility }) =>
              owned && operatingFacility?.id === id,
          ),
        ),
      ).toBe(true);
      expect(validTerritoryNetwork(game)).toBe(true);
    },
  );

  it("covers every guided project a lesson asks for", () => {
    expect(
      LESSON_GUIDES.flatMap(({ guides }) => guides.map(({ guide }) => guide)),
    ).toEqual(
      expect.arrayContaining([
        TUTORIAL_PEAKER,
        TUTORIAL_SOLAR,
        TUTORIAL_BATTERY,
        TUTORIAL_OIL,
      ]),
    );
  });

  it.each(LESSON_GUIDES)(
    "has a valid, buildable site for every guided project in lesson $scenarioId",
    ({ scenarioId, guides }) => {
      for (const seed of [undefined, 1, 61, 123, 12345, 20261201]) {
        let game = createGame({ scenarioId, seed });
        for (const { guide, tutorialStep } of guides)
          game = buy({ ...game, tutorialStep }, guide);
        expect(validTerritoryNetwork(game)).toBe(true);
      }
    },
  );

  it.each([TUTORIAL_OIL, TUTORIAL_WIND])(
    "brings the Forecasting lesson’s guided $name plant online before the shortfall",
    (guide) => {
      const forecasting = cloneDeep(buy(createGame({ scenarioId: 5 }), guide));
      for (
        let ticks = 0;
        forecasting.date.monthsElapsed < 8 && ticks < 800;
        ticks++
      )
        tickState(forecasting);
      expect(forecasting.date.monthsElapsed).toBe(8);
      expect(
        forecasting.facilities.find(({ name }) => name === guide.name)
          ?.minuteOperational,
      ).toBeLessThan(7 * MINUTES_PER_MONTH);
      expect(forecasting.eventLog.some(({ kind }) => kind === "BLACKOUT")).toBe(
        false,
      );
    },
  );

  it("keeps the Trade lesson's neighbors on its full board", () => {
    const game = createGame({ scenarioId: 112 });
    expect(SCENARIOS.find(({ id }) => id === 112)).not.toHaveProperty(
      "guidedMap",
    );
    const views = regionalMapViews(game);
    for (const neighbor of ["valley-electric", "ridge-electric"])
      expect(
        views.some(
          ({ tile, acquisitionId }) => tile.city && acquisitionId === neighbor,
        ),
      ).toBe(true);
  });
});
