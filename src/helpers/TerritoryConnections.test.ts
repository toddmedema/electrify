import cloneDeep from "lodash.clonedeep";
import { TICK_MINUTES } from "../Constants";
import { getBuildFacilityQuote } from "../data/Facilities";
import { parseSave, serializeSave } from "../SaveGame";
import gameReducer, { buildFacility, tickState } from "../reducers/Game";
import { generateForecastTimeline } from "../engine/Forecast";
import { acquireTile } from "../reducers/GameActions";
import { createGame } from "../testing/Simulator";
import type { GameType, TerritoryTileId } from "../Types";
import { customerBatteryFleet } from "./CustomerBatteries";
import { getDateFromMinute, MINUTES_PER_MONTH } from "./DateTime";
import { currentTick } from "./GameSelectors";
import { emptyPolicies, programCustomers } from "./Policies";
import { projectMapSites, projectReview } from "./ProjectBuild";
import { regionalConnectionQuotes } from "./RegionalConnections";
import { regionalMapViews } from "./RegionalMap";
import { validTerritoryNetwork } from "./TerritoryValidation";

function valley(difficulty: GameType["difficulty"] = "Intern") {
  const game = createGame({ scenarioId: 116, seed: 61, difficulty });
  currentTick(game)!.cash = 1e9;
  return game;
}

function connect(game: GameType, tileId: TerritoryTileId) {
  const quote = regionalConnectionQuotes(game).get(tileId)!;
  const result = gameReducer(
    game,
    acquireTile({ tileId, quoteKey: quote.quoteKey }),
  );
  expect(currentTick(result)!.cash).toBe(currentTick(game)!.cash - quote.price);
  return cloneDeep(result);
}

function advanceTo(game: GameType, minute: number) {
  while (game.date.minute < minute) tickState(game);
  expect(game.date.minute).toBe(minute);
}

const view = (game: GameType, tileId: TerritoryTileId) =>
  regionalMapViews(game).find(({ tile }) => tile.id === tileId)!;
const dryLand = (game: GameType, tileId: TerritoryTileId) =>
  !["river", "lake", "ocean"].includes(view(game, tileId).tile.terrain);

it.each([
  ["Intern", 1],
  ["Employee", 2],
  ["Manager", 3],
  ["VP", 4],
  ["CEO", 6],
] as const)(
  "schedules a %s connection for %i game months",
  (difficulty, months) => {
    const game = valley(difficulty);
    const [tileId] = regionalConnectionQuotes(game).keys();
    expect(connect(game, tileId).regionalConnections![0].connectionMinute).toBe(
      game.date.minute + months * MINUTES_PER_MONTH,
    );
  },
);

it("bills three Intern towers but energizes a route in one month, together or separately", () => {
  const initial = valley();
  const sites = projectMapSites(
    initial,
    { name: "Wind", fuel: "Wind", peakW: 10e3 },
    regionalMapViews(initial),
  );
  const site = [...sites.values()].find(
    ({ connection }) => connection?.purchases.length === 3,
  )!;
  const route = site.connection!;
  const review = projectReview(initial, site, false);
  const id = site.tile.id;
  const split = route.purchases.reduce(
    (game, step) => connect(game, step.tileId),
    initial,
  );
  const together = connect(initial, id);
  expect(together.regionalConnections).toEqual(split.regionalConnections);
  expect(currentTick(together)!.cash).toBeCloseTo(currentTick(split)!.cash, 5);
  expect(route.buildMonths).toBe(1);
  expect(review.connects?.minute).toBe(MINUTES_PER_MONTH);
  const later = cloneDeep(initial);
  tickState(later);
  expect(projectReview(later, site, false).connects?.minute).toBe(
    MINUTES_PER_MONTH + TICK_MINUTES,
  );
  const order = buildFacility({
    facility: site.facility,
    financed: false,
    tileId: id,
    reviewKey: review.buildKey,
    connectionQuoteKey: route.quoteKey,
  });
  const partial = connect(initial, route.purchases[0].tileId);
  expect(gameReducer(partial, order)).toBe(partial);
  expect(view(partial, id).owned).toBe(false);
  const built = gameReducer(initial, order);
  expect(currentTick(built)!.cash).toBeCloseTo(
    currentTick(split)!.cash - site.facility.buildCost,
    5,
  );
  expect(built.regionalConnections).toEqual(split.regionalConnections);
  const game = cloneDeep(
    parseSave(JSON.parse(JSON.stringify(serializeSave(built))))!.game,
  );
  const plant = game.facilities.find((f) => f.tileId === id)!;
  advanceTo(game, MINUTES_PER_MONTH - TICK_MINUTES);
  expect(view(game, id).developed).toBe(false);
  expect(plant.minuteOperational).toBeUndefined();
  tickState(game);
  expect(view(game, id).developed).toBe(true);
  advanceTo(split, MINUTES_PER_MONTH);
  expect(view(split, id).developed).toBe(true);
  expect(plant.minuteOperational).toBeUndefined();
  const now = currentTick(game)!;
  let forecast: number | undefined;
  generateForecastTimeline(
    game,
    now.cash,
    now.customers,
    Math.ceil((review.online.minute - game.date.minute) / TICK_MINUTES) + 2,
    TICK_MINUTES,
    (state) => {
      forecast ??= state.facilities.find(
        (f) => f.id === plant.id,
      )?.minuteOperational;
    },
  );
  expect(plant.minuteOperational).toBeUndefined();
  advanceTo(game, review.online.minute);
  expect(plant.minuteOperational).toBeGreaterThan(MINUTES_PER_MONTH);
  expect(plant.minuteOperational).toBe(forecast);
  expect(
    parseSave(
      JSON.parse(JSON.stringify(serializeSave(game))),
    )?.game.facilities.find((f) => f.id === plant.id)?.minuteOperational,
  ).toBe(plant.minuteOperational);
});

it("starts a queued connection from a pending claim and unlocks construction at its own scheduled minute", () => {
  const initial = valley();
  const opening = regionalConnectionQuotes(initial);
  const first = [...opening.keys()].find((tileId) => dryLand(initial, tileId))!;
  let game = connect(initial, first);
  // Land that only the pending claim reaches.
  const second = [...regionalConnectionQuotes(game).values()].find(
    ({ tileId, purchases }) =>
      purchases.length === 1 &&
      opening.get(tileId)?.purchases.length === 2 &&
      dryLand(game, tileId),
  )!.tileId;
  expect(second).toBeDefined();

  advanceTo(game, TICK_MINUTES);
  game = connect(game, second);
  const online = game.regionalConnections![1].connectionMinute;
  const firstOnline = game.regionalConnections![0].connectionMinute;
  expect(online).toBe(firstOnline + TICK_MINUTES);
  const quote = getBuildFacilityQuote(game, { name: "Wind", peakW: 10e6 })!;
  const build = buildFacility({
    facility: quote,
    financed: false,
    tileId: second,
  });
  expect(gameReducer(game, build)).toBe(game);

  const decoded = parseSave(JSON.parse(JSON.stringify(serializeSave(game))))!;
  expect(decoded.game.regionalConnections).toEqual(game.regionalConnections);
  const malformed = cloneDeep(game);
  malformed.regionalConnections![1].connectionMinute -= TICK_MINUTES;
  expect(validTerritoryNetwork(malformed)).toBe(false);

  game = cloneDeep(game);
  advanceTo(game, online - TICK_MINUTES);
  expect(view(game, first)).toMatchObject({ developed: true });
  expect(view(game, second)).toMatchObject({ owned: true, developed: false });
  expect(gameReducer(game, build)).toBe(game);

  game = cloneDeep(game);
  tickState(game);
  expect(view(game, second)).toMatchObject({ developed: true });
  expect(gameReducer(game, build).facilities).toEqual(
    expect.arrayContaining([expect.objectContaining({ tileId: second })]),
  );
  const resumed = cloneDeep(decoded.game);
  advanceTo(resumed, game.date.minute);
  expect(JSON.stringify(currentTick(resumed))).toBe(
    JSON.stringify(currentTick(game)),
  );
});

it("preserves installed battery dispatch through a v3 agreement close", () => {
  const game = valley();
  const start = 217 * MINUTES_PER_MONTH - 3 * TICK_MINUTES;
  game.date = getDateFromMinute(start, game.startingYear);
  for (const tick of game.timeline) tick.minute += start;
  const month = game.date.monthsElapsed;
  game.policies = emptyPolicies(month);
  game.policies.programs.battery = {
    ...game.policies.programs.battery,
    tier: "On",
    startHour: 23,
    adoption: 0.5,
    installs: [[month, 0.5]],
  };
  const now = currentTick(game)!;
  now.customerBatteryWhStart = customerBatteryFleet(
    game.policies.programs.battery,
    month,
    game.startingYear,
    programCustomers(game),
    game.location,
  ).capacityWh;
  now.customerBatteryWh = now.customerBatteryWhStart;
  game.transmission!.agreementAccounts = [
    {
      agreementId: "test-meter",
      termsVersion: 3,
      accountingStartMinute: start,
      accountedThroughMinute: start,
      months: [],
    },
  ];
  const close = generateForecastTimeline(game, now.cash, now.customers, 3)[2];
  const sameFrame = generateForecastTimeline(
    game,
    now.cash,
    now.customers,
    4,
  )[2];
  expect(close.minute + TICK_MINUTES).toBe(217 * MINUTES_PER_MONTH);
  expect(close.cash).not.toBe(sameFrame.cash);
  expect(sameFrame.customerBatteryDischargeW).toBeGreaterThan(0);
  expect(close.customerBatteryDischargeW).toBeCloseTo(
    sameFrame.customerBatteryDischargeW!,
    5,
  );
});
