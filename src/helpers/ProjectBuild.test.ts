import { regionalMapViews } from "./RegionalMap";
import { TERRITORY_TILES } from "../data/TerritoryTiles";
import {
  createTerritoryTileOwnership,
  tileFitsFacility,
} from "./TerritoryTiles";
import { createGame } from "../testing/Simulator";
import { currentTick } from "./GameSelectors";
import { GENERATORS, getBuildFacilityQuote, STORAGE } from "../data/Facilities";
import { getHydroAvailability } from "../data/HydroSites";
import {
  projectReview,
  projectSiteQuote,
  projectSiteCapitalCost,
  projectCatalogue,
  projectMapSites,
  regionalHydroProjectQuote,
  selectProject,
} from "./ProjectBuild";
import { tilePurchaseQuotes } from "./Territories";
import { territoryTileViews } from "./TerritoryMapState";
import cloneDeep from "lodash.clonedeep";
import gameReducer, {
  buildFacility,
  previewFacilityBuild,
  tickState,
} from "../reducers/Game";
import { getDateFromMinute } from "./DateTime";
import { TICK_MINUTES, TICKS_PER_YEAR } from "../Constants";
import { parseSave, serializeSave } from "../SaveGame";
import { validTerritoryNetwork } from "./TerritoryValidation";
import { validUtilityExpansion } from "./ExpansionValidation";
import { facilityConstructionReview } from "./FacilityConstructionReview";

function fixture() {
  const game = createGame({ scenarioId: 116, seed: 188 });
  currentTick(game)!.cash = 1e9;
  const project = selectProject(
    GENERATORS(game, 20e6, [], []).find((option) => option.name === "Wind")!,
  );
  return { game, project };
}

it.each([0, 1, 5, 112, 116])(
  "starts authored map %i with two or more connected sites for a normal project",
  (scenarioId) => {
    const game = createGame({ scenarioId, seed: 188 });
    const project = { name: "Wind", fuel: "Wind", peakW: 20e6 } as const;
    const sites = territoryTileViews(game).filter(
      ({ tile, developed, owned }) => {
        if (!developed || !owned) return false;
        const quote = projectSiteQuote(game, project, tile.id);
        return "facility" in quote && quote.connectionCost === 0;
      },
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

  const published = {
    ...game,
    regionalMapVersion: 4,
    regionalHydroSitingVersion: undefined,
  } as const;
  const legacyQuotes = projectMapSites(
    published,
    hydroProject,
    regionalMapViews(published),
  );
  expect(
    [...legacyQuotes.values()].some(({ tile }) => tile.maxPeakW === 0),
  ).toBe(true);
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

it("offers terrain-bounded map catalogue maxima while retaining lower technology limits and off-map sizes", () => {
  const { game } = fixture();
  game.date.year = 2035;
  const generators = projectCatalogue(game, 2e9, false);
  for (const [name, maxPeakW] of [
    ["Solar", 150e6],
    ["Wind", 450e6],
    ["Natural Gas CC", 1000e6],
    ["Biomass", 50e6],
    ["Enhanced Geothermal", 500e6],
  ] as const)
    expect(
      generators.find((facility) => facility.name === name)?.maxPeakW,
    ).toBe(maxPeakW);
  expect(
    projectCatalogue(game, 20e9, true).find(({ name }) => name === "Battery")
      ?.maxPeakWh,
  ).toBe(4e9);
  const offMap = createGame({ scenarioId: 108, seed: 188 });
  expect(
    projectCatalogue(offMap, 2e9, false).find(({ name }) => name === "Wind")
      ?.maxPeakW,
  ).toBe(1500e6);
});
it("can offer the map's hydro ceiling after all owned sites have been commissioned", () => {
  const { game } = fixture();
  const owns = createTerritoryTileOwnership(game);
  game.commissionedHydroSiteIds = TERRITORY_TILES.flatMap((tile) =>
    owns(tile) && tile.hydroSiteId ? [tile.hydroSiteId] : [],
  );
  const hydro = (facilities: ReturnType<typeof GENERATORS>) =>
    facilities.find(({ name }) => name === "Hydro");
  expect(hydro(GENERATORS(game, 100e6, [], []))?.maxPeakW).toBe(0);
  expect(
    projectCatalogue(game, 100e6, false).find(({ name }) => name === "Hydro")!
      .maxPeakW,
  ).toBeGreaterThan(0);
});

it("quotes compatible connected and purchasable sites without spending or changing the project", () => {
  const { game, project } = fixture();
  const cash = currentTick(game)!.cash;
  const owned = projectSiteQuote(game, project, "champlain:site-13");
  const adjacent = projectSiteQuote(game, project, "green-uplands:site-1");
  expect(owned).toMatchObject({
    owned: true,
    connectionCost: 0,
    facility: { name: "Wind", peakW: 20e6 },
  });
  expect(adjacent).toMatchObject({
    owned: false,
    connectionCost: expect.any(Number),
    facility: { name: "Wind", peakW: 20e6 },
  });
  expect(currentTick(game)!.cash).toBe(cash);
  expect(game.territoryNetwork!.tilePurchases).toHaveLength(0);
  expect(project).not.toHaveProperty("buildCost");
});

it("shows the complete terrain-specific capital cost for owned and unconnected candidates", () => {
  const { game } = fixture();
  const project = selectProject(
    GENERATORS(game, 20e6, [], []).find((option) => option.name === "Solar")!,
  );
  const owned = projectSiteQuote(game, project, "champlain:site-13");
  const forest = projectSiteQuote(game, project, "green-uplands:site-1");
  if (!owned.facility || !forest.facility)
    throw new Error("Expected two candidate quotes");
  expect(projectSiteCapitalCost(owned)).toBe(owned.facility.buildCost);
  expect(projectSiteCapitalCost(owned)).toBeGreaterThan(0);
  expect(forest.facility.buildCost).not.toBe(owned.facility.buildCost);
  expect(projectSiteCapitalCost(forest)).toBe(
    forest.facility.buildCost + forest.connectionCost,
  );
  expect(projectSiteCapitalCost(forest)).toBeGreaterThan(forest.connectionCost);
  expect(game.territoryNetwork!.tilePurchases).toHaveLength(0);
});
it("rejects occupied, city, forbidden technology and unquoted distant sites", () => {
  const { game, project } = fixture();
  expect(
    projectSiteQuote(game, project, "champlain:city").facility,
  ).toBeUndefined();
  const occupied = game.facilities.find((facility) => facility.tileId)!;
  expect(
    projectSiteQuote(game, project, occupied.tileId!).facility,
  ).toBeUndefined();
  const quotes = tilePurchaseQuotes(game);
  const unavailable = territoryTileViews(game).filter(
    ({ tile, owned }) =>
      (!owned && !quotes.has(tile.id)) ||
      ["river", "lake", "ocean"].includes(tile.terrain),
  );
  expect(unavailable.length).toBeGreaterThan(0);
  for (const { tile } of unavailable)
    expect(
      projectSiteQuote(game, project, tile.id, quotes).facility,
    ).toBeUndefined();
  const future = { name: "Iron-Air Battery", peakWh: 100e6, peakW: 1e6 };
  expect(
    STORAGE(game, 100e6).some((option) => option.name === future.name),
  ).toBe(false);
  expect(
    projectSiteQuote(game, future, "champlain:site-13").facility,
  ).toBeUndefined();
});
it("combines connection cash with the canonical project loan, and invalidates changed review details", () => {
  const { game, project } = fixture();
  const quote = projectSiteQuote(game, project, "green-uplands:site-1");
  if (!quote.facility) throw new Error(quote.reason);
  const review = projectReview(game, quote, true, 100);
  expect(review.required).toBe(quote.connectionCost + review.terms.amountDue);
  expect(review.remaining).toBeLessThan(0);
  expect(projectReview(game, quote, true, 101).key).not.toBe(review.key);
  expect(projectReview(game, quote, false, 100).key).not.toBe(review.key);
  game.interestRate += 0.01;
  expect(projectReview(game, quote, true, 100).key).not.toBe(review.key);
});

it("keeps hydro, geothermal and offshore projects compatible with their physical site types", () => {
  const { game } = fixture();
  const options = GENERATORS(game, 20e6, [], []);
  for (const name of ["Hydro", "Geothermal", "Offshore Wind"]) {
    const facility = options.find((option) => option.name === name)!;
    expect(facility).toBeDefined();
    const kind =
      name === "Hydro"
        ? "hydro"
        : name === "Geothermal"
          ? "geothermal"
          : "wind";
    const authored = TERRITORY_TILES.find(
      (tile) => tile.siteKind === kind && !tile.city,
    )!;
    const tile =
      name === "Offshore Wind"
        ? { ...authored, terrain: "ocean" as const }
        : authored;
    expect(tileFitsFacility(tile, selectProject(facility))).toBe(true);
  }
});

it("shows the actual reducer completion month for fractional-month construction", () => {
  const { game, project } = fixture();
  game.difficulty = "Manager";
  expect(game.date.month).toBe("Jan");
  const quote = projectSiteQuote(game, project, "champlain:site-13");
  if (!quote.facility) throw new Error(quote.reason);
  const review = projectReview(game, quote, false);
  const state = cloneDeep(
    gameReducer(
      game,
      buildFacility({
        facility: quote.facility,
        financed: false,
        territoryId: quote.tile.territoryId,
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
  "%s finishes last when both jobs start together",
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
    const quote = projectSiteQuote(
      game,
      selectProject(option!),
      "green-uplands:site-1",
    );
    if (!quote.facility || !quote.connection) throw new Error(quote.reason);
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
      Math.max(connects, facilityOnly.online.minute),
    );
    const order = {
      facility: quote.facility,
      financed,
      territoryId: quote.tile.territoryId,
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
    expect(accepted.territoryNetwork?.tilePurchases).toEqual([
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
      yearsToBuildLeft: quote.facility.yearsToBuild,
    });
    expect(started.loanAmountTotal).toBe(review.terms.loanAmount);
    expect(started.loanMonthlyPayment).toBe(review.terms.monthlyPayment);
    expect(started.interestRate).toBe(review.interestRate);
    expect(review.loanMonths).toBe(financed ? 240 : 0);
    expect(gameReducer(accepted, buildFacility(order))).toBe(accepted);
    expect(parseSave(serializeSave(game))).not.toBeNull();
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
    ).toBe(lineFinishesLast);
    tickState(state);
    expect(plant.minuteOperational).toBe(
      lineFinishesLast ? connects : undefined,
    );
    while (
      plant.yearsToBuildLeft > 0 &&
      state.date.minute <= facilityOnly.online.minute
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
    expect(plant.minuteOperational).toBeLessThan(
      facilityOnly.online.minute + (connects - game.date.minute),
    );
  },
);
