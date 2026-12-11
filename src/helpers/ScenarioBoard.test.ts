import cloneDeep from "lodash.clonedeep";
import { LOCATIONS } from "../Constants";
import { GENERATORS, getBuildFacilityQuote, STORAGE } from "../data/Facilities";
import {
  hexRadius,
  REGIONAL_MAP_TILE_KM,
  type HexCoordinate,
} from "../data/RegionalGeography";
import { ACROSS_THE_VALLEY_MARKET } from "../data/UtilityExpansion";
import reducer, {
  applyAcquireUtility,
  buildFacility,
  sellFacility,
  tickState,
} from "../reducers/Game";
import { acquireTile, acquireUtility } from "../reducers/GameActions";
import {
  accessContextForGame,
  effectiveCorridor,
} from "../data/IntertieAccess";
import { parseSave, serializeSave, validTransmissionLine } from "../SaveGame";
import { borderingGame } from "../testing/AcquisitionFixtures";
import { copyOfficialGame } from "../testing/OfficialScenarioExecutionFixtures";
import { createGame } from "../testing/Simulator";
import type {
  GameType,
  StorageOperatingType,
  TerritoryTileId,
  UtilityCompetitorType,
} from "../Types";
import { acquisitionQuote } from "./Expansion";
import { currentTick } from "./GameSelectors";
import { cos } from "./Libm";
import { gameObjectiveResults } from "./ObjectiveRules";
import { acceptAgreement, powerAgreementQuote } from "./PowerAgreements";
import { regionalConnectionQuotes } from "./RegionalConnections";
import {
  bordersCompetitor,
  regionalCompetitorSites,
  regionalMapViews,
  regionalProjectSites,
} from "./RegionalMap";
import { validTerritoryNetwork } from "./TerritoryValidation";

/**
 * Across the Valley has no board of its own: its towns and plants are data on the Burlington
 * regional board that every scenario uses.
 */
const { competitors } = ACROSS_THE_VALLEY_MARKET;

function ready(seed = 12345) {
  const game = createGame({ scenarioId: 116, seed });
  currentTick(game)!.cash = 3e9;
  return game;
}
const view = (game: GameType, id: string) =>
  regionalMapViews(game).find(({ tile }) => tile.id === id)!;
const rings = (a: HexCoordinate, b: HexCoordinate) =>
  hexRadius({ q: a.q - b.q, r: a.r - b.r });

/** Kilometres east and north of Burlington, for a drawn hex and for a real town. */
const drawnAt = ({ q, r }: HexCoordinate) => ({
  east: (q + r / 2) * REGIONAL_MAP_TILE_KM,
  north: -r * (Math.sqrt(3) / 2) * REGIONAL_MAP_TILE_KM,
});
const surveyedAt = (
  { lat, long }: UtilityCompetitorType,
  home: GameType["location"],
) => ({
  east: (long - home.long) * 111.195 * cos((home.lat * Math.PI) / 180),
  north: (lat - home.lat) * 111.195,
});

it.each([12345, 61])(
  "draws every seller's town near its real position with its plants beside it (seed %i)",
  (seed) => {
    const game = ready(seed);
    const sites = [...regionalCompetitorSites(game)];
    expect(new Set(sites.map(([id]) => id)).size).toBe(
      competitors.reduce(
        (total, { facilities }) => total + 1 + facilities.length,
        0,
      ),
    );
    for (const competitor of competitors) {
      const own = sites
        .filter(([, site]) => site.competitorId === competitor.id)
        .map(([id, site]) => ({ ...view(game, id), assetId: site.assetId }));
      const town = own.find(({ assetId }) => !assetId)!;
      expect(town.tile.city?.name).toBe(competitor.town);
      const drawn = drawnAt(town.tile);
      const surveyed = surveyedAt(competitor, game.location);
      // Collisions move a town to a neighbouring free hex, never across the map.
      expect(
        Math.hypot(drawn.east - surveyed.east, drawn.north - surveyed.north),
      ).toBeLessThanOrEqual(2 * REGIONAL_MAP_TILE_KM);
      expect(own.flatMap(({ assetId }) => assetId ?? []).sort()).toEqual(
        competitor.facilities.map(({ assetId }) => assetId).sort(),
      );
      for (const site of own) {
        expect(site).toMatchObject({
          owned: false,
          acquisitionId: competitor.id,
          ownerName: competitor.name,
        });
        expect(hexRadius(site.tile)).toBeLessThanOrEqual(18);
        expect(rings(site.tile, town.tile)).toBeLessThanOrEqual(2);
      }
      for (const plant of own.filter(({ assetId }) => assetId))
        expect(plant.facility?.peakW).toBeGreaterThan(0);
    }
  },
);

it("places every opening and acquired asset on its own matching tile", () => {
  const game = borderingGame(["vergennes-electric", "valley-electric"], {
    cash: 3e9,
  });
  const drawn = regionalCompetitorSites(game);
  let owned = game;
  for (const targetId of ["vergennes-electric", "valley-electric"]) {
    const quote = acquisitionQuote(owned, targetId)!;
    owned = copyOfficialGame(
      reducer(
        owned,
        acquireUtility({
          targetId,
          financed: false,
          quoteKey: quote.quoteKey,
        }),
      ),
    );
  }
  const placements = regionalMapViews(owned).flatMap(
    ({ tile, operatingFacility }) =>
      operatingFacility ? [{ tile: tile.id, facility: operatingFacility }] : [],
  );
  expect(placements.map(({ facility }) => facility.id).sort()).toEqual(
    owned.facilities.map(({ id }) => id).sort(),
  );
  expect(new Set(placements.map(({ tile }) => tile)).size).toBe(
    placements.length,
  );
  // Buying a seller leaves its plants where they were drawn before the sale.
  for (const [id, { competitorId, assetId }] of drawn) {
    if (
      !assetId ||
      !["vergennes-electric", "valley-electric"].includes(competitorId)
    )
      continue;
    expect(view(owned, id)).toMatchObject({
      owned: true,
      operatingFacility: { startingAssetId: assetId },
    });
  }
});

it("sells a town and its plant together and completes the three-company goal", () => {
  const targetId = "middlebury-municipal-light";
  const opening = ready();
  expect(bordersCompetitor(opening, targetId)).toBe(false);
  expect(acquisitionQuote(opening, targetId)).toBeUndefined();

  const game = borderingGame(
    [targetId, "vergennes-electric", "waterbury-light-power"],
    { cash: 3e9 },
  );
  const quote = acquisitionQuote(game, targetId)!;
  expect(quote).toMatchObject({ town: "Middlebury" });
  expect(
    quote.facilities.map(({ startingAssetId }) => startingAssetId),
  ).toEqual(["scenario-116-middlebury-oil"]);
  const { customers } = currentTick(game)!;
  const action = acquireUtility({
    targetId,
    financed: true,
    quoteKey: quote.quoteKey,
  });
  const short = cloneDeep(game);
  currentTick(short)!.cash = quote.financedCashDue - 1;
  expect(reducer(short, action)).toBe(short);
  const exact = cloneDeep(game);
  currentTick(exact)!.cash = quote.financedCashDue;
  const bought = copyOfficialGame(reducer(exact, action));
  expect(reducer(bought, action)).toBe(bought);
  expect(currentTick(bought)!.cash).toBeCloseTo(0, 4);
  expect(currentTick(bought)!.customers).toBeCloseTo(
    customers + quote.customers,
    6,
  );
  expect(bought.utilityExpansion?.loans).toMatchObject([
    { targetId, kind: "purchase", principal: quote.newLoan },
  ]);
  const townViews = [...regionalCompetitorSites(bought)]
    .filter(([, site]) => site.competitorId === targetId)
    .map(([id]) => view(bought, id));
  expect(townViews).toHaveLength(2);
  for (const site of townViews) expect(site.owned).toBe(true);
  expect(validTerritoryNetwork(bought)).toBe(true);
  const saved = cloneDeep(serializeSave(bought));
  expect(parseSave(saved)?.game.utilityExpansion).toEqual(
    bought.utilityExpansion,
  );
  const live = cloneDeep(bought);
  const resumed = parseSave(
    JSON.parse(JSON.stringify(serializeSave(live))),
  )!.game;
  tickState(live);
  tickState(resumed);
  expect(JSON.parse(JSON.stringify(serializeSave(resumed).game))).toEqual(
    JSON.parse(JSON.stringify(serializeSave(live).game)),
  );
  saved.game.utilityExpansion!.loans[0].targetId = "bristol-power";
  expect(parseSave(saved)).toBeNull();

  const goal = (state: GameType) =>
    gameObjectiveResults(state).find(({ id }) => id === "acquire-neighbor");
  expect(goal(bought)).toMatchObject({
    observed: 1,
    target: 3,
    status: "inProgress",
  });
  let expanded = cloneDeep(bought);
  currentTick(expanded)!.cash = 3e9;
  for (const next of ["vergennes-electric", "waterbury-light-power"]) {
    const offer = acquisitionQuote(expanded, next)!;
    expanded = copyOfficialGame(
      reducer(
        expanded,
        acquireUtility({
          targetId: next,
          financed: false,
          quoteKey: offer.quoteKey,
        }),
      ),
    );
  }
  expect(goal(expanded)).toMatchObject({
    status: "completed",
    observed: 3,
    target: 3,
  });
});

it.each([true, false])(
  "restores a land connection bought in the same tick as an acquisition (acquisition first: %s)",
  (acquisitionFirst) => {
    const targetId = "vergennes-electric";
    let game = borderingGame([targetId], { cash: 3e9 });
    const routes = game.regionalConnections?.length ?? 0;
    const acquire = () => {
      const next = cloneDeep(game);
      const quote = acquisitionQuote(next, targetId)!;
      expect(
        applyAcquireUtility(next, {
          targetId,
          financed: false,
          quoteKey: quote.quoteKey,
        }),
      ).toBe(true);
      game = next;
    };
    const connect = () => {
      const quote = [...regionalConnectionQuotes(game).values()][0];
      game = copyOfficialGame(
        reducer(
          game,
          acquireTile({ tileId: quote.tileId, quoteKey: quote.quoteKey }),
        ),
      );
    };
    if (acquisitionFirst) acquire();
    connect();
    if (!acquisitionFirst) acquire();
    expect(game.regionalConnections).toHaveLength(routes + 1);
    expect(validTerritoryNetwork(game)).toBe(true);
    expect(parseSave(serializeSave(game))).not.toBeNull();
  },
);

it("keeps the board steady and unwired while a power agreement with a seller starts and ends", () => {
  const game = ready();
  const connectable = [...regionalConnectionQuotes(game).keys()];
  const board = regionalMapViews(game);
  const offer = powerAgreementQuote(game, "valley-purchase")!;
  expect(
    acceptAgreement(game, { blockId: offer.id, quoteKey: offer.quoteKey }),
  ).toBe(true);
  expect(bordersCompetitor(game, "valley-electric")).toBe(false);
  expect(acquisitionQuote(game, "valley-electric")).toBeUndefined();
  expect([...regionalConnectionQuotes(game).keys()]).toEqual(connectable);
  expect(regionalMapViews(game)).toEqual(board);
  game.date.minute = offer.receipt.endMinute;
  expect(regionalMapViews(game)).toEqual(board);
});

function wind(game: GameType) {
  return GENERATORS(game, 50e6, [20], [500]).find(
    (quote) => quote.name === "Wind",
  )!;
}

it("rejects invalid, city, occupied, foreign and water destinations atomically", () => {
  const game = ready();
  const views = regionalMapViews(game);
  const destinations = [
    "frontier:0:0",
    views.find(({ operatingFacility }) => operatingFacility)!.tile.id,
    views.find(({ acquisitionId }) => acquisitionId)!.tile.id,
    views.find(({ tile }) => tile.terrain === "lake")!.tile.id,
    "frontier:99:0",
    "imaginary",
  ];
  const before = JSON.stringify(game);
  for (const tileId of destinations)
    expect(
      JSON.stringify(
        reducer(
          game,
          buildFacility({
            facility: wind(game),
            financed: false,
            tileId: tileId as TerritoryTileId,
          }),
        ),
      ),
    ).toBe(before);
});

it("reserves one selected site during construction and pause; selling makes it available again", () => {
  let game = ready();
  const quote = wind(game);
  const tileId = regionalProjectSites(regionalMapViews(game), quote)[0].id;
  const order = buildFacility({ facility: quote, financed: false, tileId });
  game = cloneDeep(reducer(game, order));
  const project = game.facilities.find((plant) => plant.tileId === tileId)!;
  expect(project.yearsToBuildLeft).toBeGreaterThan(0);
  project.paused = true;
  const offered = (state: GameType) =>
    regionalProjectSites(regionalMapViews(state), quote).some(
      ({ id }) => id === tileId,
    );
  expect(offered(game)).toBe(false);
  expect(reducer(game, order)).toBe(game);
  game = cloneDeep(reducer(game, sellFacility(project.id)));
  expect(offered(game)).toBe(true);
  expect(reducer(game, order).facilities).toHaveLength(
    game.facilities.length + 1,
  );
});

/**
 * A schema 15 save holding retained storage of every kind. Valley saves that old are refused
 * outright, so the fields are checked on another scenario.
 */
function retainedStorageSave() {
  const game = createGame({ scenarioId: 103, seed: 12345 });
  tickState(game);
  // Retained plants survive later changes to the local technology/site catalog.
  const quotes = STORAGE(
    { ...game, location: LOCATIONS.SF, date: { ...game.date, year: 2030 } },
    50e6,
  );
  expect(quotes.map(({ name }) => name)).toEqual([
    "Battery",
    "Iron-Air Battery",
    "Pumped Hydro",
  ]);
  for (const [index, quote] of quotes.entries()) {
    const { viableLocationsRemaining: _remaining, ...technology } = quote;
    const facility: StorageOperatingType = {
      ...technology,
      id: 100 + index,
      currentW: 0,
      currentWh: index === 1 ? 0 : quote.peakWh / 2,
      yearsToBuildLeft: index === 1 ? quote.yearsToBuild / 2 : 0,
      paused: index === 1,
      minuteCreated: 0,
      loanAmountTotal: quote.buildCost * 0.8,
      loanAmountLeft: quote.buildCost * 0.6,
      loanMonthlyPayment: 2000,
      interestRate: 0.05,
      lifetimeWh: 1e6,
      lifetimePotentialWh: 2e6,
      lifetimeRevenue: 10000,
      lifetimeExpenses: 2000,
    };
    game.facilities.push(facility);
  }
  currentTick(game)!.storedWh = 50e6;
  const raw = JSON.parse(JSON.stringify(serializeSave(game)));
  raw.schemaVersion = 15;
  return raw;
}

it.each([
  ["missing storage capacity", { peakWh: undefined }],
  ["string storage capacity", { peakWh: "50000000" }],
  ["missing power", { peakW: undefined }],
  ["string power", { peakW: "12500000" }],
  ["fractional identity", { id: 100.5 }],
  ["invalid operating cost", { annualOperatingCost: "bad" }],
])(
  "rejects schema15 storage with %s without modifying the input",
  (_label, changes) => {
    const raw = retainedStorageSave();
    expect(parseSave(raw)).not.toBeNull();
    Object.assign(
      raw.game.facilities.find(
        (facility: { id: number }) => facility.id === 100,
      ),
      changes,
    );
    const before = JSON.stringify(raw);
    expect(parseSave(raw)).toBeNull();
    expect(JSON.stringify(raw)).toBe(before);
  },
);

it("refuses a saved intertie line in a game that trades through its utility market", () => {
  const game = ready();
  const corridor = effectiveCorridor(
    "vt-champlain-valley",
    accessContextForGame(game),
  )!;
  const raw = JSON.parse(JSON.stringify(serializeSave(game)));
  expect(parseSave(raw)).not.toBeNull();
  // Well formed in every other way: the engine simply never builds a market game a line.
  const line = {
    id: 1,
    corridorId: corridor.id,
    name: corridor.name,
    capacityW: corridor.capacityW,
    buildCost: corridor.buildCost,
    annualOperatingCost: corridor.annualOperatingCost,
    yearsToBuildLeft: 0,
    loanAmountLeft: 0,
    loanMonthlyPayment: 0,
    interestRate: 0,
    financed: false,
    currentFlowW: 0,
    minuteCreated: 0,
    constructionKgco2eTotal: corridor.constructionKgco2eTotal,
    constructionKgco2eEmitted: corridor.constructionKgco2eTotal,
  };
  expect(validTransmissionLine(line, accessContextForGame(game), 2005)).toBe(
    true,
  );
  raw.game.transmission.lines = [line];
  expect(parseSave(raw)).toBeNull();
});

it("offers no ordinary build site on a seller's land", () => {
  const game = ready();
  const facility = getBuildFacilityQuote(game, { name: "Solar", peakW: 5e6 })!;
  const sellers = regionalCompetitorSites(game);
  expect(
    regionalProjectSites(regionalMapViews(game), facility).filter(({ id }) =>
      sellers.has(id as never),
    ),
  ).toEqual([]);
});
