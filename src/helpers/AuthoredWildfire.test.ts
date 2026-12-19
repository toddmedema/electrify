import { catalogueWater } from "../data/PhysicalSoloWater";
import * as RegionalGeography from "../data/RegionalGeography";
import { SCENARIOS } from "../data/Scenarios";
import { frontierCoordinates } from "../data/Territories";
import { createGame } from "../testing/Simulator";
import type { GameType } from "../Types";
import {
  AUTHORED_WILDFIRES,
  authoredWildfire,
  authoredWildfireFront,
  deriveAuthoredWildfireFront,
  startsAuthoredWildfire,
  validGameTerritoryWeather,
} from "./AuthoredWildfire";
import { MAX_REGIONAL_PLACEMENT_RADIUS } from "./BoardGrowth";
import { regionalMapViews } from "./RegionalMap";
import { MINUTES_PER_MONTH } from "./DateTime";
import { FIRE_SPREAD_MINUTES, combustibleTile } from "./TerritoryWildfire";

const IGNITES = 36 * MINUTES_PER_MONTH;
const { getRegionalGeography, hexRadius } = RegionalGeography;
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

it("keeps the surveyed Pacific open as the wildfire board grows", () => {
  const game = createGame({ scenarioId: 111, seed: 931 });
  const water = catalogueWater(game.location)!;
  // Build east of downtown to reveal the entire board, including the Channel Islands.
  game.facilities[0].tileId = "frontier:14:0";
  const tiles = regionalMapViews(game).map(({ tile }) => tile);
  expect(Math.max(...tiles.map(hexRadius))).toBe(MAX_REGIONAL_PLACEMENT_RADIUS);
  for (const tile of tiles) {
    expect({ id: tile.id, ocean: tile.terrain === "ocean" }).toEqual({
      id: tile.id,
      ocean: water(tile)?.terrain === "ocean",
    });
  }
});

it("starts on combustible relief inside Los Angeles's regional map", () => {
  const game = createGame({ scenarioId: 111, seed: 1 });
  const origin = frontierCoordinates(AUTHORED_WILDFIRES[111].footprint[0])!;
  const { terrainAt } = getRegionalGeography(
    game.location,
    game.startingYear,
    game.scenarioId,
  );
  expect(game.location.id).toBe("LA");
  expect(origin).toEqual({ q: 1, r: -4 });
  expect(combustibleTile({ terrain: terrainAt(origin) })).toBe(true);
  expect(terrainAt(origin)).toBe("mountain");
  // The centre of the northern relief: one ring in from the board's northern edge (row -5),
  // well inside the board the camera frames.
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
  expect(front.length).toBe(4);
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

it("pins the footprint that the downwind rule derives from the shipped map", () => {
  // A terrain or spread-rule tweak that moves the fire fails here, loudly, rather than making
  // saves from runs already past the outage unreadable.
  const game = createGame({ scenarioId: 111, seed: 1 });
  expect(AUTHORED_WILDFIRES[111].footprint).toEqual(FOOTPRINT);
  expect(deriveAuthoredWildfireFront(game, IGNITES)).toEqual(
    authoredWildfireFront(game, IGNITES),
  );
});

it("accepts a saved fire against the pin whatever the terrain would derive today", () => {
  const start = createGame({ scenarioId: 111, seed: 1 });
  const game: GameType = {
    ...start,
    date: { ...start.date, minute: IGNITES },
    worldEvents: {
      active: [],
      checkedKeys: [],
      occurrences: [
        {
          key: "story:111:wildfire-intertie:outage",
          definitionId: "wildfire-intertie:outage",
          startsMinute: IGNITES,
          endsMinute: IGNITES + 1,
          attributes: {},
          effects: {},
        },
      ],
    } as unknown as GameType["worldEvents"],
  };
  const fire = (tileIds: string[]) => ({
    dryness: 0.9,
    fires: [
      {
        startsMinute: IGNITES,
        tiles: tileIds.map((tileId, index) => ({
          tileId,
          ignitesMinute: IGNITES + index * FIRE_SPREAD_MINUTES,
        })),
      },
    ],
  });
  expect(validGameTerritoryWeather(fire(FOOTPRINT), game)).toBe(true);
  // Terrain that would pick a different footprint changes nothing that runs or validates.
  const terrain = jest
    .spyOn(RegionalGeography, "getRegionalGeography")
    .mockReturnValue({ terrainAt: () => "ocean" } as never);
  try {
    expect(deriveAuthoredWildfireFront(game, IGNITES)).not.toEqual(
      authoredWildfireFront(game, IGNITES),
    );
    expect(validGameTerritoryWeather(fire(FOOTPRINT), game)).toBe(true);
    expect(validGameTerritoryWeather(fire(FOOTPRINT.slice(1)), game)).toBe(
      false,
    );
  } finally {
    terrain.mockRestore();
  }
});

it("starts the toast's fire focus only from the official scenario's outage", () => {
  const official = { scenarioId: 111, customScenario: undefined };
  expect(startsAuthoredWildfire(official, "wildfire-intertie:outage")).toBe(
    true,
  );
  expect(startsAuthoredWildfire(official, "wildfire-intertie:restored")).toBe(
    false,
  );
  expect(
    startsAuthoredWildfire(
      { scenarioId: 116, customScenario: undefined },
      "wildfire-intertie:outage",
    ),
  ).toBe(false);
});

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
