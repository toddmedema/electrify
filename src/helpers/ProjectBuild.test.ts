import { offshorePremium } from "./OffshoreWind";
import { regionalMapViews, regionalProjectSites } from "./RegionalMap";
import { getRegionalGeography } from "../data/RegionalGeography";
import { createGame } from "../testing/Simulator";
import { currentTick } from "./GameSelectors";
import { GENERATORS, getBuildFacilityQuote, STORAGE } from "../data/Facilities";
import { generatorMaxPeakW, storageMaxPeakWh } from "../data/FacilityCapacity";
import { getHydroAvailability } from "../data/HydroSites";
import {
  projectBuildMonths,
  projectReview,
  projectSiteQuote,
  projectCatalogue,
  projectMapSites,
  regionalHydroProjectQuote,
  selectProject,
  type ProjectSelection,
} from "./ProjectBuild";
import { regionalConnectionQuotes } from "./RegionalConnections";
import cloneDeep from "lodash.clonedeep";
import gameReducer, {
  buildFacility,
  previewFacilityBuild,
  tickState,
} from "../reducers/Game";
import { getDateFromMinute } from "./DateTime";
import { formatBuildMonths } from "./Format";
import { validUtilityExpansion } from "./ExpansionValidation";
import { TICKS_PER_YEAR, TICK_MINUTES } from "../Constants";
import { parseSave, serializeSave } from "../SaveGame";
import { validTerritoryNetwork } from "./TerritoryValidation";
import { facilityConstructionReview } from "./FacilityConstructionReview";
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
  const connected = [...projectMapSites(game, project, views).values()].filter(
    ({ owned }) => owned,
  );
  expect(connected.length).toBeGreaterThanOrEqual(2);
  const { tile, facility } = connected[1];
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

const hydroProject = { name: "Hydro", fuel: "Hydro", peakW: 10e6 } as const;

it("prices and builds the requested off-map dam and rejects a stale review", () => {
  const game = createGame({ scenarioId: 100, seed: 931 });
  currentTick(game)!.cash = 1e12;
  const choice = { ...hydroProject, hydroSiteId: "edward-c-hyatt-us" };
  const otherChoice = { ...hydroProject, hydroSiteId: "donnells-us" };
  const selected = getBuildFacilityQuote(game, choice)!;
  expect(selected).toMatchObject({
    hydroSiteId: "edward-c-hyatt-us",
    maxPeakW: 400e6,
  });
  const other = getBuildFacilityQuote(game, otherChoice)!;
  expect(other.buildCost).toBe(selected.buildCost);
  expect(
    getBuildFacilityQuote(game, { ...choice, peakW: 400e6 + 1 }),
  ).toBeUndefined();

  const reviewKey = facilityConstructionReview(game, selected, false).key;
  const order = { facility: choice, financed: false, reviewKey };
  expect(
    gameReducer(game, buildFacility({ ...order, facility: otherChoice })),
  ).toBe(game);

  const built = gameReducer(game, buildFacility(order));
  const plant = built.facilities.find(
    ({ hydroSiteId }) => hydroSiteId === choice.hydroSiteId,
  );
  expect(plant).toBeDefined();
  expect(plant?.tileId).toBeUndefined();
  expect(currentTick(built)!.cash).toBeCloseTo(
    currentTick(game)!.cash - selected.buildCost,
    2,
  );
  expect(gameReducer(built, buildFacility(order))).toBe(built);
  expect(() => previewFacilityBuild(built, selected)).toThrow(
    "This facility is unavailable at the selected site",
  );
});

it("keeps an explicit site on an unreviewed full regional Hydro quote", () => {
  const game = createGame({ scenarioId: 100, seed: 931 });
  currentTick(game)!.cash = 1e12;
  const hydroSiteId = "edward-c-hyatt-us";
  const quote = regionalHydroProjectQuote(game, hydroProject, hydroSiteId);
  if (!quote.facility) throw new Error(quote.reason);

  const order = buildFacility({ facility: quote.facility, financed: false });
  const built = gameReducer(game, order);
  expect(built.facilities).toHaveLength(game.facilities.length + 1);
  const dam = built.facilities.find(
    (facility) => facility.hydroSiteId === hydroSiteId,
  );
  expect(dam).toBeDefined();
  expect(dam?.tileId).toBeUndefined();
  // Other dams still fit this request, but the same order may not buy one.
  expect(
    getHydroAvailability(built, hydroProject.peakW).selected,
  ).toBeDefined();
  expect(gameReducer(built, order)).toBe(built);
});

it("validates the exact named dam selected on a surveyed water tile", () => {
  const game = createGame({ scenarioId: 107, seed: 123 });
  currentTick(game)!.cash = 1e12;
  const tileId = "frontier:0:-1";
  const mapped = projectSiteQuote(game, hydroProject, tileId);
  const remote = regionalHydroProjectQuote(game, hydroProject, "whitney-us");
  if (!mapped.facility || !remote.facility)
    throw new Error("Expected an eligible local and off-map project");
  expect(mapped.tile.hydroSiteId).toBe("austin-us");
  expect(mapped.facility.hydroSiteId).toBe("austin-us");
  expect(remote.facility.buildCost).toBe(mapped.facility.buildCost);
  expect(remote.tile).toBeUndefined();
  expect(
    regionalHydroProjectQuote(game, hydroProject, "austin-us").facility,
  ).toBeUndefined();
  const mappedOrder = {
    facility: mapped.facility,
    financed: false,
    tileId,
  } as const;
  expect(
    gameReducer(
      game,
      buildFacility({ ...mappedOrder, facility: remote.facility }),
    ),
  ).toBe(game);
  const order = {
    ...mappedOrder,
    reviewKey: projectReview(game, mapped, false).buildKey,
  };
  expect(
    gameReducer(game, buildFacility({ ...order, facility: remote.facility })),
  ).toBe(game);
  const accepted = gameReducer(game, buildFacility(order));
  expect(
    accepted.facilities.find((facility) => facility.tileId === tileId),
  ).toMatchObject({ hydroSiteId: "austin-us" });
});

it("quotes Hydro only at named regional sites when a plot is selected", () => {
  const game = createGame({ scenarioId: 107, seed: 123 });
  const views = regionalMapViews(game);
  const scenery = views.find(
    ({ tile, facility, reserved }) =>
      !facility &&
      !reserved &&
      !tile.hydroSiteId &&
      (tile.terrain === "river" || tile.terrain === "lake"),
  )!.tile;
  const named = views.find(
    ({ tile, facility, reserved }) =>
      !facility &&
      !reserved &&
      !!tile.hydroSiteId &&
      tile.maxPeakW! >= hydroProject.peakW,
  )!.tile;
  expect(getBuildFacilityQuote(game, hydroProject)).toBeDefined();
  expect(
    getBuildFacilityQuote(game, hydroProject, undefined, named.id),
  ).toBeDefined();
  expect(
    getBuildFacilityQuote(game, hydroProject, undefined, scenery.id),
  ).toBeUndefined();
});

it("keeps the selected dam's cap available when the requested plant is oversized", () => {
  const game = createGame({ scenarioId: 107, seed: 123 });
  const austin = regionalMapViews(game).find(
    ({ tile }) => tile.hydroSiteId === "austin-us",
  )!.tile;
  const availability = getHydroAvailability(
    game,
    20e6 + 1,
    undefined,
    austin.id,
  );
  expect(availability).toMatchObject({
    status: "too-large",
    selected: undefined,
    tileSite: { id: "austin-us", maxPeakW: 20e6 },
  });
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

it("quotes connected and adjacent sites without spending", () => {
  const { game, project } = fixture();
  const cash = currentTick(game)!.cash;
  expect(
    projectSiteQuote(game, project, buildSite(game, project)),
  ).toMatchObject({ facility: { name: "Wind", peakW: 20e6 } });
  const adjacent = regionalMapViews(game).find(
    ({ tile, connectable }) => connectable && tile.terrain === "plains",
  )!.tile.id;
  expect(projectSiteQuote(game, project, adjacent)).toMatchObject({
    facility: { name: "Wind" },
    owned: false,
    connection: regionalConnectionQuotes(game).get(adjacent),
  });
  expect(currentTick(game)!.cash).toBe(cash);
  expect(game.regionalConnections).toBeUndefined();
  expect(project).not.toHaveProperty("buildCost");
});

it("rejects occupied, city, unreachable, water and forbidden technology sites", () => {
  const { game, project } = fixture();
  expect(
    projectSiteQuote(game, project, "frontier:0:0").facility,
  ).toBeUndefined();
  const views = regionalMapViews(game);
  const unavailable = views.filter(
    ({ tile, owned, connectable, operatingFacility, acquisitionId }) =>
      (!owned && !connectable) ||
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

it("rounds a map site's build time like the catalogue does", () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  currentTick(game)!.cash = 1e9;
  const project = { name: "Solar", fuel: "Sun", peakW: 10e6 } as const;
  const site = [
    ...projectMapSites(game, project, regionalMapViews(game)).values(),
  ].find(({ connection }) => !connection)!;
  // 9.4 months of work: the catalogue card reads 9, so the map must too.
  expect(formatBuildMonths(site.facility.yearsToBuild)).toBe("9 mo");
  expect(projectBuildMonths(game, site)).toBe(9);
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

it.each([
  ["Facility", 20e6, false],
  ["Connection", 10e3, true],
] as const)(
  "adds connection time when the longer job is %s",
  (last, peakW, financed) => {
    const game = createGame({
      scenarioId: 116,
      seed: 188,
      difficulty: "Intern",
    });
    currentTick(game)!.cash = 1e9;
    const option = GENERATORS(game, peakW, [], []).find(
      ({ name }) => name === "Wind",
    );
    // A shoreline extended for a dam is buildable plains on the displayed board.
    const tileId = "frontier:0:-2";
    const geography = getRegionalGeography(
      game.location,
      game.startingYear,
      game.scenarioId,
      undefined,
      game.regionalMapVersion,
    );
    expect(geography.terrainAt({ q: 0, r: -2 })).toBe("lake");
    const quote = projectSiteQuote(game, selectProject(option!), tileId);
    if (
      !quote.facility ||
      !quote.connection ||
      !("connectionMinute" in quote.connection)
    )
      throw new Error(quote.reason);
    expect(quote.tile.terrain).toBe("plains");
    const review = projectReview(game, quote, financed);
    const facilityOnly = facilityConstructionReview(
      game,
      quote.facility,
      financed,
      quote.tile.id,
    );
    const connects = quote.connection.connectionMinute;
    const lineFinishesLast = last === "Connection";
    expect(connects > facilityOnly.online.minute).toBe(lineFinishesLast);
    expect(review.online.minute).toBe(
      connects - game.date.minute + facilityOnly.online.minute,
    );
    const order = {
      facility: quote.facility,
      financed,
      tileId: quote.tile.id,
      connectionQuoteKey: quote.connection.quoteKey,
      reviewKey: review.buildKey,
    };
    const underfunded = cloneDeep(game);
    currentTick(underfunded)!.cash = review.required - 1;
    expect(gameReducer(underfunded, buildFacility(order))).toBe(underfunded);
    expect(
      gameReducer(game, buildFacility({ ...order, reviewKey: "stale" })),
    ).toBe(game);
    const accepted = gameReducer(game, buildFacility(order));
    expect(currentTick(game)!.cash - currentTick(accepted)!.cash).toBeCloseTo(
      review.required,
      5,
    );
    expect(accepted.regionalConnections).toEqual([
      expect.objectContaining({
        tileId: quote.tile.id,
        minute: game.date.minute,
        connectionMinute: connects,
      }),
    ]);
    const started = accepted.facilities.find(
      (plant) => plant.tileId === quote.tile.id,
    )!;
    expect(started).toMatchObject({
      minuteCreated: game.date.minute,
      yearsToBuildLeft:
        quote.facility.yearsToBuild + quote.connection.buildMonths / 12,
    });
    expect(started.loanAmountTotal).toBe(review.terms.loanAmount);
    expect(started.loanMonthlyPayment).toBe(review.terms.monthlyPayment);
    expect(started.interestRate).toBe(review.interestRate);
    expect(review.loanMonths).toBe(financed ? 240 : 0);
    expect(gameReducer(accepted, buildFacility(order))).toBe(accepted);
    expect(parseSave(serializeSave(game))).not.toBeNull();
    expect(
      regionalMapViews(accepted).find(({ tile }) => tile.id === tileId)
        ?.operatingFacility?.id,
    ).toBe(accepted.facilities[0].id);
    expect(validTerritoryNetwork(accepted)).toBe(true);
    expect(validUtilityExpansion(accepted)).toBe(true);
    const decoded = parseSave(
      JSON.parse(JSON.stringify(serializeSave(accepted))),
    );
    expect(decoded).not.toBeNull();
    const restored = decoded!.game;
    const state = cloneDeep(restored);
    const plant = state.facilities.find(({ id }) => id === started.id)!;
    while (state.date.minute < connects - TICK_MINUTES) tickState(state);
    expect(plant.minuteOperational).toBeUndefined();
    expect(plant.currentW).toBe(0);
    const savedBeforeConnection = parseSave(
      JSON.parse(JSON.stringify(serializeSave(state))),
    );
    expect(savedBeforeConnection).not.toBeNull();
    expect(
      plant.constructionKgco2eEmitted === plant.constructionKgco2eTotal,
    ).toBe(false);
    tickState(state);
    expect(plant.minuteOperational).toBeUndefined();
    while (
      plant.yearsToBuildLeft > 0 &&
      state.date.minute <= review.online.minute
    )
      tickState(state);
    const opening = getDateFromMinute(
      plant.minuteOperational!,
      state.startingYear,
    );
    expect(opening).toMatchObject({
      month: review.online.month,
      year: review.online.year,
    });
    expect(plant.yearsToBuildLeft).toBe(0);
    expect(plant.minuteOperational).toBeLessThanOrEqual(review.online.minute);
  },
);

it("prices Offshore Wind by distance from shore in Build and at purchase", () => {
  const game = createGame({ scenarioId: 100, seed: 188 });
  currentTick(game)!.cash = 1e10;
  const project = {
    name: "Offshore Wind",
    fuel: "Offshore Wind",
    peakW: 100e6,
  } as const;
  const sites = [
    ...projectMapSites(game, project, regionalMapViews(game)).values(),
  ].sort((a, b) => a.facility.buildCost - b.facility.buildCost);
  const near = sites[0],
    far = sites[sites.length - 1];
  expect(far.facility.buildCost).toBeGreaterThan(near.facility.buildCost);
  expect(near.facility.buildCost).toEqual(
    getBuildFacilityQuote(game, project)!.buildCost,
  );
  expect(
    projectSiteQuote(game, project, far.tile.id).facility?.buildCost,
  ).toEqual(far.facility.buildCost);
  const built = gameReducer(
    game,
    buildFacility({
      facility: far.facility,
      tileId: far.tile.id,
      financed: false,
    }),
  );
  expect(currentTick(built)!.cash).toBe(1e10 - far.facility.buildCost);
  expect(
    built.facilities.find((f) => f.tileId === far.tile.id)?.buildCost,
  ).toBe(far.facility.buildCost);
});

it("includes the first cable span and scales extra offshore work with MW and distance", () => {
  expect(offshorePremium(100e6, 1)).toBe(0);
  expect(offshorePremium(100e6, 2)).toBe(8e6);
  expect(offshorePremium(100e6, 3)).toBe(16e6);
  expect(offshorePremium(50e6, 3)).toBe(8e6);
});
