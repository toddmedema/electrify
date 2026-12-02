import { getRegionalGeography, hexRadius } from "../data/RegionalGeography";
import { SCENARIOS } from "../data/Scenarios";
import { createGame } from "../testing/Simulator";
import type { DifficultyType } from "../Types";
import {
  AUTHORED_FIRE_TILES,
  AUTHORED_WILDFIRES,
  authoredWildfire,
  authoredWildfireFront,
  validGameTerritoryWeather,
} from "./AuthoredWildfire";
import { MINUTES_PER_MONTH } from "./DateTime";
import { FIRE_SPREAD_MINUTES, combustibleTile } from "./TerritoryWildfire";

const IGNITES = 36 * MINUTES_PER_MONTH;
// North to south-west: the San Gabriel relief toward the coast.
const FOOTPRINT = [
  "frontier:1:-4",
  "frontier:0:-3",
  "frontier:-1:-2",
  "frontier:-2:-1",
];

const coordinates = (id: string) => {
  const [, q, r] = id.split(":");
  return { q: Number(q), r: Number(r) };
};

it("starts on combustible relief inside Los Angeles's regional map", () => {
  const game = createGame({ scenarioId: 111, seed: 1 });
  const { origin } = AUTHORED_WILDFIRES[111];
  const { terrainAt } = getRegionalGeography(
    game.location,
    game.startingYear,
    game.scenarioId,
  );
  expect(game.location.id).toBe("LA");
  expect(origin).toEqual({ q: 1, r: -4 });
  expect(combustibleTile({ terrain: terrainAt(origin) })).toBe(true);
  expect(terrainAt(origin)).toBe("mountain");
  // The northern San Gabriel side, well inside the board the camera frames.
  expect(origin.r).toBeLessThanOrEqual(-3);
  expect(hexRadius(origin)).toBeLessThanOrEqual(4);
});

it("burns three to four combustible tiles, each downwind of the last", () => {
  const game = createGame({ scenarioId: 111, seed: 1 });
  const { terrainAt } = getRegionalGeography(
    game.location,
    game.startingYear,
    game.scenarioId,
  );
  const front = authoredWildfireFront(game, IGNITES);
  expect(front.map(({ tileId }) => tileId)).toEqual(FOOTPRINT);
  expect(front.length).toBe(AUTHORED_FIRE_TILES);
  expect(front.length).toBeGreaterThanOrEqual(3);
  front.forEach(({ tileId, ignitesMinute }, index) => {
    expect(combustibleTile({ terrain: terrainAt(coordinates(tileId)) })).toBe(
      true,
    );
    expect(ignitesMinute).toBe(IGNITES + index * FIRE_SPREAD_MINUTES);
  });
  // Santa Ana winds blow offshore from the north-east: every step moves south-west.
  const place = ({ q, r }: { q: number; r: number }) => ({
    east: q + r / 2,
    south: r,
  });
  FOOTPRINT.slice(1).forEach((id, index) => {
    const from = place(coordinates(FOOTPRINT[index]));
    const to = place(coordinates(id));
    expect(to.east).toBeLessThan(from.east);
    expect(to.south).toBeGreaterThan(from.south);
  });
});

it.each([
  ["Intern", 12345],
  ["Employee", 1],
  ["CEO", 7],
  ["VP", 99],
] as [DifficultyType, number][])(
  "is the same fire on %s with seed %i",
  (difficulty, seed) => {
    const game = createGame({ scenarioId: 111, difficulty, seed });
    expect(authoredWildfireFront(game, IGNITES)).toEqual(
      authoredWildfireFront(createGame({ scenarioId: 111, seed: 4 }), IGNITES),
    );
  },
);

it("belongs to the official Wildfire Emergency mission alone", () => {
  expect(Object.keys(AUTHORED_WILDFIRES)).toEqual(["111"]);
  for (const scenario of SCENARIOS) {
    expect(
      authoredWildfire({
        scenarioId: scenario.id,
        customScenario: undefined,
      }),
    ).toBe(scenario.id === 111);
  }
  // A copy under the community scenario id keeps its own rules, even from the same base.
  const community = { ...SCENARIOS.find(({ id }) => id === 111)!, id: 999 };
  expect(authoredWildfire({ scenarioId: 999, customScenario: community })).toBe(
    false,
  );
});

it("accepts no map fire in any other scenario", () => {
  const authored = createGame({ scenarioId: 111, seed: 1 });
  const fire = {
    dryness: 0.9,
    fires: [
      {
        startsMinute: IGNITES,
        tiles: authoredWildfireFront(authored, IGNITES),
      },
    ],
  };
  for (const scenarioId of [107, 116, 101]) {
    const other = createGame({ scenarioId, seed: 1 });
    expect(validGameTerritoryWeather(undefined, other)).toBe(true);
    expect(validGameTerritoryWeather(fire, other)).toBe(false);
  }
});
