import { createNextState } from "@reduxjs/toolkit";
import cloneDeep from "lodash.clonedeep";
import { TICK_MINUTES } from "../Constants";
import { getBuildFacilityQuote } from "../data/Facilities";
import { parseSave, serializeSave } from "../SaveGame";
import { createGame } from "../testing/Simulator";
import type { DifficultyType, GameType } from "../Types";
import { authoredWildfireFront } from "../helpers/AuthoredWildfire";
import { MINUTES_PER_MONTH } from "../helpers/DateTime";
import { currentTick } from "../helpers/GameSelectors";
import { facilityHazardStatus, WILDFIRE_DAMAGE_ID } from "../helpers/Hazards";
import { regionalConnectionQuote } from "../helpers/RegionalConnections";
import { regionalMapViews } from "../helpers/RegionalMap";
import {
  FIRE_BURN_MINUTES,
  FIRE_REPAIR_MINUTES,
  FIRE_SCAR_MINUTES,
  FIRE_SPREAD_MINUTES,
  wildfireTileConditions,
} from "../helpers/TerritoryWildfire";
import gameReducer, { buildFacility, tickState } from "./Game";
import { acquireTile } from "./GameActions";

jest.setTimeout(120000);

const IGNITES = 36 * MINUTES_PER_MONTH;
const FOOTPRINT = [
  "frontier:1:-4",
  "frontier:0:-3",
  "frontier:-1:-2",
  "frontier:-2:-1",
];

function playTo(game: GameType, month: number, dryness?: number[]) {
  while (game.date.monthsElapsed < month) {
    tickState(game);
    if (dryness && game.date.minute % MINUTES_PER_MONTH === 0)
      dryness.push(game.territoryWeather!.dryness);
  }
  return game;
}
const ticks = (game: GameType, count: number) => {
  for (let i = 0; i < count; i++) tickState(game);
  return game;
};

const lit = new Map<string, GameType>();
/** A shared, read-only Wildfire Emergency run stopped on the tick the outage and fire begin. */
function ignition(difficulty: DifficultyType, seed: number): GameType {
  const key = `${difficulty}:${seed}`;
  if (!lit.has(key))
    lit.set(key, playTo(createGame({ scenarioId: 111, difficulty, seed }), 36));
  return lit.get(key)!;
}

// Seed 1's opening fleet puts a gas plant on the fire's last tile; the third tile is empty
// land that the player can buy a connection to and build on.
const PLAYER_TILE = "frontier:-1:-2";
const STARTING_TILE = "frontier:-2:-1";

const builtOnFire = new Map<string, GameType>();
/**
 * A shared, read-only run stopped on the ignition tick in which the player bought a connection
 * to a tile on the fire's path and built a wind farm there, finished long before the fire.
 */
function playerBuiltOnFire(difficulty: DifficultyType, seed: number): GameType {
  const key = `${difficulty}:${seed}`;
  if (!builtOnFire.has(key)) {
    let game: GameType = createNextState(
      createGame({ scenarioId: 111, difficulty, seed }),
      (draft) => {
        currentTick(draft)!.cash = 1e12;
      },
    );
    const quote = regionalConnectionQuote(game, PLAYER_TILE)!;
    game = cloneDeep(
      gameReducer(
        game,
        acquireTile({ tileId: PLAYER_TILE, quoteKey: quote.quoteKey }),
      ),
    );
    expect(game.regionalConnections?.map(({ tileId }) => tileId)).toEqual([
      PLAYER_TILE,
    ]);
    while (game.date.minute < quote.connectionMinute) tickState(game);
    const facility = getBuildFacilityQuote(game, { name: "Wind", peakW: 5e6 })!;
    game = cloneDeep(
      gameReducer(
        game,
        buildFacility({ facility, financed: true, tileId: PLAYER_TILE }),
      ),
    );
    builtOnFire.set(key, playTo(game, 36));
  }
  return builtOnFire.get(key)!;
}

const damageEvents = (game: GameType) =>
  game.worldEvents.active.filter(
    ({ definitionId }) => definitionId === WILDFIRE_DAMAGE_ID,
  );

const view = (game: GameType, tileId: string) =>
  regionalMapViews(game).find(({ tile }) => tile.id === tileId)!;

it.each([
  ["Intern", 12345],
  ["CEO", 7],
  ["Manager", 1],
] as [DifficultyType, number][])(
  "lights the same fire with the outage on %s with seed %i",
  (difficulty, seed) => {
    const game = ignition(difficulty, seed);
    expect(game.date.minute).toBe(IGNITES);
    expect(game.territoryWeather!.fires).toEqual([
      {
        startsMinute: IGNITES,
        tiles: FOOTPRINT.map((tileId, index) => ({
          tileId,
          ignitesMinute: IGNITES + index * FIRE_SPREAD_MINUTES,
        })),
      },
    ]);
    // Forest reads parched on the map, and the log says what happened and what else is down.
    expect(game.territoryWeather!.dryness).toBeGreaterThanOrEqual(0.65);
    const titles = game.eventLog.map(({ title }) => title);
    expect(titles.indexOf("Wildfire in the foothills")).toBeGreaterThanOrEqual(
      0,
    );
    expect(titles.indexOf("Wildfire in the foothills")).toBeLessThan(
      titles.indexOf("Northern intertie capacity down 90%"),
    );
    expect(
      game.eventLog.find(({ title }) => title === "Wildfire in the foothills")!
        .message,
    ).toBe(
      "A wildfire is burning in the foothills. Facilities you built on burning tiles lose output for about eight hours. The northern intertie is also cut by 90%.",
    );
    expect(
      game.worldEvents.active.map(({ definitionId }) => definitionId),
    ).toEqual(["wildfire-intertie:outage"]);
  },
);

it.each([
  ["CEO", 7],
  ["Intern", 12345],
  ["Manager", 1],
] as [DifficultyType, number][])(
  "shows dry ground before the fire, and no fire before the outage, on %s with seed %i",
  (difficulty, seed) => {
    const dryness: number[] = [];
    const game = playTo(
      createGame({ scenarioId: 111, difficulty, seed }),
      35,
      dryness,
    );
    expect(game.territoryWeather!.fires).toEqual([]);
    // The three months before the outage, from the representative-day weather: forest always
    // reads at least dry and, on these seeds, parched in at least two of them. A wet last
    // month (seed 12345's December) can drop it back to dry, so the label follows the reading.
    const before = dryness.slice(-3);
    expect(before).toHaveLength(3);
    expect(before.every((value) => value >= 0.35)).toBe(true);
    expect(
      before.filter((value) => value >= 0.65).length,
    ).toBeGreaterThanOrEqual(2);
    const forest = regionalMapViews(game).find(
      ({ tile }) => tile.terrain === "forest",
    )!;
    expect(forest.disaster).toMatchObject(
      before[2] >= 0.65
        ? { ground: "parched", condition: "Parched forest" }
        : { ground: "dry" },
    );
    expect(
      regionalMapViews(game).every(
        ({ disaster }) => disaster?.ground !== "burning",
      ),
    ).toBe(true);
  },
);

it("surfaces burning, then scorched, then recovered ground on the regional map", () => {
  const game = cloneDeep(ignition("Intern", 12345));
  const ground = (id: string) => view(game, id).disaster?.ground;
  expect(ground("frontier:1:-4")).toBe("burning");
  expect(view(game, "frontier:1:-4").disaster?.condition).toBe(
    "Wildfire burning",
  );
  expect(ground("frontier:0:-3")).toBeUndefined();

  // The front moves one tile every two hours; each tile burns for four.
  ticks(game, (FIRE_SPREAD_MINUTES * 2) / TICK_MINUTES);
  expect(game.date.minute).toBe(IGNITES + FIRE_SPREAD_MINUTES * 2);
  expect(ground("frontier:1:-4")).toBe("scorched");
  expect(ground("frontier:0:-3")).toBe("burning");
  expect(ground("frontier:-1:-2")).toBe("burning");
  expect(ground("frontier:-2:-1")).toBeUndefined();
  // Other terrain never burns: a city and plains are firebreaks.
  expect(ground("frontier:0:0")).toBeUndefined();

  ticks(game, (FIRE_SPREAD_MINUTES * 3 + FIRE_BURN_MINUTES) / TICK_MINUTES);
  expect(FOOTPRINT.map(ground)).toEqual(Array(4).fill("scorched"));
  expect(view(game, "frontier:-2:-1").disaster?.condition).toBe(
    "Scorched by wildfire",
  );

  const last = game.territoryWeather!.fires[0].tiles.at(-1)!;
  const recovered = last.ignitesMinute + FIRE_BURN_MINUTES + FIRE_SCAR_MINUTES;
  expect(
    wildfireTileConditions(game.territoryWeather, recovered - 1).size,
  ).toBe(1);
  expect(wildfireTileConditions(game.territoryWeather, recovered).size).toBe(0);
});

it("cuts a plant the player built on a burning tile for the repair window", () => {
  const caughtGame = cloneDeep(playerBuiltOnFire("Intern", 1));
  const caught = regionalMapViews(caughtGame).find(
    ({ tile, operatingFacility }) =>
      tile.id === PLAYER_TILE && operatingFacility,
  )!.operatingFacility!;
  expect(caught.startingAssetId).toBeUndefined();
  expect(caught.yearsToBuildLeft).toBe(0);
  const arrives = IGNITES + FIRE_SPREAD_MINUTES * 2;
  expect(damageEvents(caughtGame)).toEqual([]);

  ticks(caughtGame, (arrives - IGNITES) / TICK_MINUTES);
  const damage = damageEvents(caughtGame);
  expect(damage).toHaveLength(1);
  expect(damage[0]).toMatchObject({
    startsMinute: arrives,
    endsMinute: arrives + FIRE_REPAIR_MINUTES,
    attributes: { hazard: "WILDFIRE", facilityId: caught.id },
  });
  const fraction =
    damage[0].effects.facilityOutputMultipliersById![String(caught.id)];
  expect(fraction).toBeGreaterThanOrEqual(0.4);
  expect(fraction).toBeLessThan(0.65);
  expect(facilityHazardStatus(caughtGame, caught)).toMatchObject({
    label: "Wildfire damage",
    endsMinute: arrives + FIRE_REPAIR_MINUTES,
  });
  expect(
    caughtGame.facilities.find(({ id }) => id === caught.id)!.currentW,
  ).toBeLessThanOrEqual(caught.peakW * fraction);
  expect(view(caughtGame, PLAYER_TILE).disaster?.facilityImpact).toContain(
    "to repair",
  );
  // Repairs finish within the day, long before the next month's outage accounting.
  ticks(caughtGame, FIRE_REPAIR_MINUTES / TICK_MINUTES);
  expect(facilityHazardStatus(caughtGame, caught)).toBeUndefined();
});

it("never cuts the opening fleet, even where the front reaches it", () => {
  // The same run: its gas plant is part of the scenario's starting fleet and stands on the
  // fire's last tile, while the player's wind farm stands on the third.
  const game = cloneDeep(playerBuiltOnFire("Intern", 1));
  const starting = view(game, STARTING_TILE).operatingFacility!;
  const player = view(game, PLAYER_TILE).operatingFacility!;
  expect(starting.startingAssetId).toBe("scenario-111-natural-gas-cc");
  expect(player.startingAssetId).toBeUndefined();
  ticks(game, (FIRE_SPREAD_MINUTES * 4) / TICK_MINUTES);
  // The front has reached both tiles: only the plant the player built was caught.
  expect(view(game, STARTING_TILE).disaster?.ground).toBe("burning");
  expect(damageEvents(game).map(({ attributes }) => attributes)).toEqual([
    { hazard: "WILDFIRE", facilityId: player.id },
  ]);
  expect(facilityHazardStatus(game, starting)).toBeUndefined();

  // Without the player's plant the same fire leaves the opening fleet alone and costs nothing.
  const untouched = ticks(cloneDeep(ignition("Intern", 1)), 48);
  expect(
    view(untouched, STARTING_TILE).operatingFacility!.startingAssetId,
  ).toBe("scenario-111-natural-gas-cc");
  expect(damageEvents(untouched)).toEqual([]);
});

it("saves and resumes a running fire without changing what burns", () => {
  const original = cloneDeep(ignition("Intern", 12345));
  // On the ignition tick, in the first hours of the front, and after it has passed.
  for (const ahead of [0, 9, 21]) {
    ticks(original, ahead);
    const saved = parseSave(serializeSave(original));
    expect(saved).not.toBeNull();
    expect(saved!.game.territoryWeather).toEqual(original.territoryWeather);
    const resumed = cloneDeep(saved!.game);
    const reference = cloneDeep(original);
    ticks(resumed, 24);
    ticks(reference, 24);
    expect(resumed.territoryWeather).toEqual(reference.territoryWeather);
    expect(resumed.worldEvents).toEqual(reference.worldEvents);
    expect(resumed.eventLog).toEqual(reference.eventLog);
  }
});

it("saves and resumes a run whose player-built plant was caught, keeping its damage", () => {
  const original = cloneDeep(playerBuiltOnFire("Intern", 1));
  const player = view(original, PLAYER_TILE).operatingFacility!;
  const arrives = IGNITES + FIRE_SPREAD_MINUTES * 2;
  // On arrival, two hours into the repair, and after the repair window has closed.
  for (const ahead of [
    (arrives - IGNITES) / TICK_MINUTES,
    8,
    FIRE_REPAIR_MINUTES / TICK_MINUTES,
  ]) {
    ticks(original, ahead);
    const repairing = original.date.minute < arrives + FIRE_REPAIR_MINUTES;
    const saved = parseSave(serializeSave(original));
    expect(saved).not.toBeNull();
    const resumed = cloneDeep(saved!.game);
    expect(resumed.worldEvents).toEqual(original.worldEvents);
    // The record outlives the repair window; the output cut itself does not.
    expect(damageEvents(resumed)).toHaveLength(1);
    expect(
      resumed.worldEvents.occurrences.filter(
        ({ definitionId }) => definitionId === WILDFIRE_DAMAGE_ID,
      ),
    ).toHaveLength(1);
    expect(!!facilityHazardStatus(resumed, player)).toBe(repairing);
    const reference = cloneDeep(original);
    ticks(resumed, 24);
    ticks(reference, 24);
    expect(resumed.worldEvents).toEqual(reference.worldEvents);
    expect(resumed.eventLog).toEqual(reference.eventLog);
    expect(
      resumed.facilities.map(({ id, currentW }) => [id, currentW]),
    ).toEqual(reference.facilities.map(({ id, currentW }) => [id, currentW]));
  }
});

it("refuses a saved fire that is not the one the scenario lights", () => {
  const game = ignition("Intern", 12345);
  const tampered = (
    change: (weather: NonNullable<GameType["territoryWeather"]>) => void,
  ) => {
    const weather = cloneDeep(game.territoryWeather!);
    change(weather);
    return parseSave(
      serializeSave({ ...cloneDeep(game), territoryWeather: weather }),
    );
  };
  expect(tampered(() => undefined)).not.toBeNull();
  expect(
    tampered((w) => (w.fires[0].tiles[0].tileId = "frontier:2:-4")),
  ).toBeNull();
  expect(
    tampered((w) =>
      w.fires[0].tiles.push({
        tileId: "frontier:-3:0",
        ignitesMinute: IGNITES + FIRE_SPREAD_MINUTES * 4,
      }),
    ),
  ).toBeNull();
  expect(tampered((w) => (w.fires[0].tiles.length = 2))).toBeNull();
  expect(
    tampered((w) => (w.fires[0].startsMinute -= MINUTES_PER_MONTH)),
  ).toBeNull();
  expect(tampered((w) => w.fires.push(cloneDeep(w.fires[0])))).toBeNull();
  expect(tampered((w) => (w.dryness = 1.5))).toBeNull();
  // The same fire in a run that has not reached the outage cannot exist yet.
  const early = playTo(createGame({ scenarioId: 111, seed: 12345 }), 20);
  expect(
    parseSave(
      serializeSave({ ...early, territoryWeather: game.territoryWeather }),
    ),
  ).toBeNull();
});

it("lights no fire without the scenario's authored events", () => {
  const control = playTo(
    createGame({
      scenarioId: 111,
      seed: 12345,
      storyEffectsEnabled: false,
    }),
    38,
  );
  expect(control.worldEvents.active).toEqual([]);
  expect(control.territoryWeather).toBeUndefined();
  expect(
    control.eventLog.some(({ title }) => title === "Wildfire in the foothills"),
  ).toBe(false);
});

it("lights one fire per run and lets it fade, whatever the hazard setting", () => {
  const game = createGame({
    scenarioId: 111,
    seed: 12345,
    weatherHazardsEnabled: false,
  });
  const starts = new Set<number>();
  while (game.date.monthsElapsed < 60) {
    tickState(game);
    if (game.date.minute % MINUTES_PER_MONTH === 0)
      game.territoryWeather?.fires.forEach(({ startsMinute }) =>
        starts.add(startsMinute),
      );
  }
  expect([...starts]).toEqual([IGNITES]);
  // Scars last six months, then the history clears.
  expect(game.territoryWeather!.fires).toEqual([]);
  expect(authoredWildfireFront(game, IGNITES)).toHaveLength(4);
});

it("never cuts a plant built without choosing a tile, even where the seed places it on the fire", () => {
  // Last in the file because its seed differs from the shared runs above: the dated land-price
  // checks read a process-wide inflation cache that follows whichever run priced last.
  // Seed 6 seats a 20 MW solar plant that the build form places without a tile on the fire's
  // second tile. Nothing the player chose put it there, so the fire leaves it alone.
  const seeded = createNextState(
    createGame({ scenarioId: 111, difficulty: "Intern", seed: 6 }),
    (draft) => {
      currentTick(draft)!.cash = 1e12;
    },
  );
  const facility = getBuildFacilityQuote(seeded, {
    name: "Solar",
    peakW: 20e6,
  })!;
  const game = playTo(
    cloneDeep(gameReducer(seeded, buildFacility({ facility, financed: true }))),
    36,
  );
  const placed = regionalMapViews(game).find(
    ({ operatingFacility }) =>
      operatingFacility && !operatingFacility.startingAssetId,
  )!;
  expect(placed.operatingFacility!.tileId).toBeUndefined();
  expect(FOOTPRINT).toContain(placed.tile.id);
  // The front reaches the plant's tile and burns it for four hours.
  ticks(
    game,
    (FIRE_SPREAD_MINUTES * FOOTPRINT.indexOf(placed.tile.id)) / TICK_MINUTES,
  );
  expect(view(game, placed.tile.id).disaster?.ground).toBe("burning");
  expect(damageEvents(game)).toEqual([]);
  expect(facilityHazardStatus(game, placed.operatingFacility!)).toBeUndefined();
});
