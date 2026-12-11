import { regionalMapViews, regionalProjectSites } from "./RegionalMap";
import { createGame } from "../testing/Simulator";
import { currentTick } from "./GameSelectors";
import { GENERATORS, STORAGE } from "../data/Facilities";
import { generatorMaxPeakW, storageMaxPeakWh } from "../data/FacilityCapacity";
import {
  projectReview,
  projectSiteQuote,
  projectCatalogue,
  projectMapSites,
  selectProject,
  type ProjectSelection,
} from "./ProjectBuild";
import { regionalConnectionQuotes } from "./RegionalConnections";
import cloneDeep from "lodash.clonedeep";
import gameReducer, { buildFacility, tickState } from "../reducers/Game";
import { getDateFromMinute } from "./DateTime";
import { TICKS_PER_YEAR } from "../Constants";
import { parseSave, serializeSave } from "../SaveGame";
import { validTerritoryNetwork } from "./TerritoryValidation";
import type { GameType } from "../Types";

function fixture() {
  const game = createGame({ scenarioId: 116, seed: 188 });
  currentTick(game)!.cash = 1e9;
  const project = selectProject(
    GENERATORS(game, 20e6, [], []).find((option) => option.name === "Wind")!,
  );
  return { game, project };
}
const buildSite = (game: GameType, project: ProjectSelection) =>
  regionalProjectSites(regionalMapViews(game), project)[0].id;

it.each([0, 1, 5, 112, 116])(
  "starts scenario %i with two or more connected sites for a normal project",
  (scenarioId) => {
    const game = createGame({ scenarioId, seed: 188 });
    const project = { name: "Wind", fuel: "Wind", peakW: 20e6 } as const;
    const sites = regionalMapViews(game).filter(
      ({ tile, developed, owned }) =>
        developed &&
        owned &&
        !!projectSiteQuote(game, project, tile.id).facility,
    );
    expect(sites.length).toBeGreaterThanOrEqual(2);
  },
);

it("builds and restores a regional project on the selected plot", () => {
  const game = createGame({ scenarioId: 100, seed: 188 });
  currentTick(game)!.cash = 1e9;
  const project = { name: "Solar", fuel: "Sun", peakW: 30e6 } as const;
  const views = regionalMapViews(game);
  const sites = projectMapSites(game, project, views);
  expect(sites.size).toBeGreaterThanOrEqual(2);
  const { tile, facility } = [...sites.values()][1];
  const order = { facility, financed: false, tileId: tile.id };
  const built = gameReducer(game, buildFacility(order));
  const plant = built.facilities.find(({ tileId }) => tileId === tile.id)!;
  expect(plant).toMatchObject({ name: "Solar", peakW: 30e6 });
  expect(gameReducer(built, buildFacility(order))).toBe(built);
  const decoded = parseSave(JSON.parse(JSON.stringify(serializeSave(built))))!;
  expect(
    regionalMapViews(decoded.game).find(({ tile: plot }) => plot.id === tile.id)
      ?.operatingFacility?.id,
  ).toBe(plant.id);
  const malformed = {
    ...built,
    facilities: built.facilities.map((candidate) =>
      candidate.id === plant.id
        ? { ...candidate, tileId: "frontier:99:0" as const }
        : candidate,
    ),
  };
  expect(validTerritoryNetwork(malformed)).toBe(false);
});

it("offers technology maxima without a per-tile cap on the regional board", () => {
  const { game } = fixture();
  game.date.year = 2035;
  const generators = projectCatalogue(game, 2e9, false);
  for (const name of [
    "Solar",
    "Wind",
    "Natural Gas CC",
    "Biomass",
    "Enhanced Geothermal",
  ])
    expect(
      generators.find((facility) => facility.name === name)?.maxPeakW,
    ).toBe(generatorMaxPeakW(game, name));
  expect(
    projectCatalogue(game, 20e9, true).find(({ name }) => name === "Battery")
      ?.maxPeakWh,
  ).toBe(storageMaxPeakWh("Battery", 2035));
});

it("quotes connected sites without spending, and refuses land until its connection is bought", () => {
  const { game, project } = fixture();
  const cash = currentTick(game)!.cash;
  expect(
    projectSiteQuote(game, project, buildSite(game, project)),
  ).toMatchObject({ facility: { name: "Wind", peakW: 20e6 } });
  const adjacent = [...regionalConnectionQuotes(game).keys()][0];
  expect(projectSiteQuote(game, project, adjacent).facility).toBeUndefined();
  expect(currentTick(game)!.cash).toBe(cash);
  expect(game.regionalConnections).toBeUndefined();
  expect(project).not.toHaveProperty("buildCost");
});

it("rejects occupied, city, unconnected, water and forbidden technology sites", () => {
  const { game, project } = fixture();
  expect(
    projectSiteQuote(game, project, "frontier:0:0").facility,
  ).toBeUndefined();
  const views = regionalMapViews(game);
  const unavailable = views.filter(
    ({ tile, owned, operatingFacility, acquisitionId }) =>
      !owned ||
      operatingFacility ||
      acquisitionId ||
      ["river", "lake", "ocean"].includes(tile.terrain),
  );
  expect(unavailable.some(({ operatingFacility }) => operatingFacility)).toBe(
    true,
  );
  expect(unavailable.some(({ acquisitionId }) => acquisitionId)).toBe(true);
  const offered = projectMapSites(game, project, views);
  for (const { tile } of unavailable)
    expect([...offered.values()].some((site) => site.tile.id === tile.id)).toBe(
      false,
    );
  for (const { tile } of unavailable)
    expect(projectSiteQuote(game, project, tile.id).facility).toBeUndefined();
  const future = { name: "Iron-Air Battery", peakWh: 100e6, peakW: 1e6 };
  expect(
    STORAGE(game, 100e6).some((option) => option.name === future.name),
  ).toBe(false);
  expect(
    projectSiteQuote(game, future, buildSite(game, project)).facility,
  ).toBeUndefined();
});

it("reviews the canonical project loan and invalidates changed review details", () => {
  const { game, project } = fixture();
  const quote = projectSiteQuote(game, project, buildSite(game, project));
  if (!quote.facility) throw new Error(quote.reason);
  const review = projectReview(game, quote, true, 100);
  expect(review.required).toBe(review.terms.amountDue);
  expect(review.remaining).toBeLessThan(0);
  expect(projectReview(game, quote, true, 101).key).not.toBe(review.key);
  expect(projectReview(game, quote, false, 100).key).not.toBe(review.key);
  game.interestRate += 0.01;
  expect(projectReview(game, quote, true, 100).key).not.toBe(review.key);
});

it("shows the actual reducer completion month for fractional-month construction", () => {
  const { game, project } = fixture();
  game.difficulty = "Manager";
  expect(game.date.month).toBe("Jan");
  const quote = projectSiteQuote(game, project, buildSite(game, project));
  if (!quote.facility) throw new Error(quote.reason);
  const review = projectReview(game, quote, false);
  const state = cloneDeep(
    gameReducer(
      game,
      buildFacility({
        facility: quote.facility,
        financed: false,
        tileId: quote.tile.id,
      }),
    ),
  );
  const built = state.facilities.find(
    ({ tileId }) => tileId === quote.tile.id,
  )!;
  expect(built).toBeDefined();
  for (
    let tick = 0;
    tick < TICKS_PER_YEAR && built.yearsToBuildLeft > 0;
    tick++
  )
    tickState(state);
  expect(built.yearsToBuildLeft).toBe(0);
  const actual = getDateFromMinute(
    built.minuteOperational!,
    state.startingYear,
  );
  expect(actual.month).toBe("Sep");
  expect(review.online).toMatchObject({
    month: actual.month,
    year: actual.year,
  });
});
