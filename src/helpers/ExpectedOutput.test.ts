import { TICKS_PER_YEAR } from "../Constants";
import { GENERATORS } from "../data/Facilities";
import { generateNewTimeline } from "../reducers/Game";
import { createGame } from "../testing/Simulator";
import { GameType, TickPresentFutureType } from "../Types";
import { MINUTES_PER_MONTH } from "./DateTime";
import { HYDRO_TARGET_CAPACITY_FACTOR } from "./Hydro";
import {
  expectedMonthlyOutputShape,
  technologyCapacityFactor,
  windOutputByTerrain,
} from "./ExpectedOutput";
import { coopBoardGame } from "../testing/CoopBoardFixtures";
import { getTerrainWindOutputFactor } from "./TerrainModifiers";
import { getOffshoreWindOutputFactor } from "./Energy";
import * as multiplayerTerritory from "./MultiplayerTerritory";

function forecast(game: GameType): TickPresentFutureType[] {
  return generateNewTimeline(
    game,
    game.timeline[0].cash,
    game.timeline[0].customers,
    TICKS_PER_YEAR * 3,
  );
}

function generator(game: GameType, name: string, timeline = forecast(game)) {
  return GENERATORS(
    game,
    500_000_000,
    timeline.map((tick) => tick.windKph),
    timeline.map((tick) => tick.solarIrradianceWM2),
  ).find((candidate) => candidate.name === name)!;
}

function solarTick(minute: number, irradiance: number): TickPresentFutureType {
  return {
    minute,
    windKph: 0,
    windAirborneKph: 0,
    solarIrradianceWM2: irradiance,
    hydroRunoffMm: 0,
  } as TickPresentFutureType;
}

it("compares terrain using the turbine curve and skips a zero-output baseline", () => {
  const factors = windOutputByTerrain([20, 24, 28]);
  expect(factors.forest).toBeLessThan(1);
  expect(factors.hills).toBeGreaterThan(1);
  expect(factors.mountain).toBeCloseTo(1.13835, 4);
  expect(windOutputByTerrain([0, 0])).toEqual({});
});

describe("expectedMonthlyOutputShape", () => {
  const solar = { name: "Solar", fuel: "Sun" as const, peakW: 1_000_000 };

  it("averages each calendar month across forecast years", () => {
    // Two years: January is 0 then 1000 W/m², every other month a steady 500
    const timeline = Array.from({ length: 24 }, (_, month) =>
      solarTick(
        month * MINUTES_PER_MONTH,
        month === 0 ? 0 : month === 12 ? 1000 : 500,
      ),
    );
    const shape = expectedMonthlyOutputShape(solar, timeline)!;
    const steady = shape.monthly[1];

    expect(shape.kind).toBe("weather");
    expect(shape.monthly).toHaveLength(12);
    expect(shape.monthly[0]).toBeGreaterThan(0);
    expect(shape.monthly[0]).toBeLessThan(steady);
    expect(shape.lowMonth).toBe(0);
    expect(shape.mean).toBeCloseTo(
      shape.monthly.reduce((total, value) => total + value, 0) / 12,
    );
  });

  it("waits for a full year of forecast rather than drawing zeros", () => {
    const timeline = [solarTick(0, 500), solarTick(MINUTES_PER_MONTH, 500)];
    expect(expectedMonthlyOutputShape(solar, timeline)).toBeUndefined();
    expect(expectedMonthlyOutputShape(solar, [])).toBeUndefined();
  });

  it("gives zero solar in a month without daylight", () => {
    const timeline = Array.from({ length: 12 }, (_, month) =>
      solarTick(month * MINUTES_PER_MONTH, month === 11 ? 0 : 400),
    );
    const shape = expectedMonthlyOutputShape(solar, timeline)!;
    expect(shape.monthly[11]).toBe(0);
    expect(shape.lowMonth).toBe(11);
  });

  it("treats dispatchable fuels as available on demand without a weather forecast", () => {
    for (const fuel of ["Natural Gas", "Coal", "Uranium"] as const) {
      expect(
        expectedMonthlyOutputShape(
          { name: fuel, fuel, peakW: 500_000_000 },
          [],
        ),
      ).toEqual({
        kind: "on-demand",
        monthly: [],
        mean: 1,
        lowMonth: 0,
      });
    }
  });

  it("follows the hemisphere's seasons for solar", () => {
    const madrid = createGame({ scenarioId: 108 });
    const johannesburg = createGame({ scenarioId: 113 });
    const north = expectedMonthlyOutputShape(
      generator(madrid, "Solar"),
      forecast(madrid),
    )!;
    const south = expectedMonthlyOutputShape(
      generator(johannesburg, "Solar"),
      forecast(johannesburg),
    )!;
    expect([10, 11, 0, 1]).toContain(north.lowMonth);
    expect([4, 5, 6, 7]).toContain(south.lowMonth);
  });

  it("describes hydro by its water inflow", () => {
    // Pittsburgh's wet, snowy watershed is sized close to the target; drier ones fall well short
    const game = createGame({ scenarioId: 102 });
    const timeline = forecast(game);
    const hydro = generator(game, "Hydro", timeline);
    const shape = expectedMonthlyOutputShape(hydro, timeline)!;
    expect(shape.kind).toBe("water-inflow");
    shape.monthly.forEach((value) => {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    });
    expect(shape.mean).toBeGreaterThan(HYDRO_TARGET_CAPACITY_FACTOR / 2);
    expect(shape.mean).toBeLessThan(HYDRO_TARGET_CAPACITY_FACTOR * 2);
  });

  it.each(["Wind", "Offshore Wind"] as const)(
    "uses selected tile resources for the %s monthly build forecast",
    (name) => {
      // The co-op board is the one whose tiles change wind resources.
      const { game, tiles } = coopBoardGame(["hills", "lake"]);
      const tileId = name === "Wind" ? tiles.hills : tiles.lake;
      const technology = { name, fuel: name, peakW: 50e6 };
      const timeline = Array.from({ length: 12 }, (_, month) => ({
        ...solarTick(month * MINUTES_PER_MONTH, 500),
        windKph: [6, 20, 40, 49][month % 4],
      }));
      const shape = expectedMonthlyOutputShape(technology, timeline, {
        game,
        tileId,
      })!;
      expect(shape.monthly).toEqual(
        timeline.map((tick) =>
          getTerrainWindOutputFactor(
            game,
            { fuel: name, tileId },
            tick.windKph,
          ),
        ),
      );
      // Hills cross cut-in and storm cut-out; inland water grants no offshore fallback.
      expect(shape.monthly[0] > 0).toBe(name === "Wind");
      expect(shape.monthly[2]).toBe(name === "Wind" ? 1 : 0);
      expect(shape.monthly[3]).toBe(0);
      expect(shape.monthly.some((factor) => factor > 0)).toBe(name === "Wind");
      const authored = timeline.map((tick) => ({
        ...tick,
        renewableCapacityFactors: { [name]: 0.42 },
      }));
      expect(
        expectedMonthlyOutputShape(technology, authored, { game, tileId })!
          .monthly,
      ).toEqual(Array(12).fill(0.42));
    },
  );

  it("uses explicit offshore weather for a selected inland lake", () => {
    const { game, tiles } = coopBoardGame(["lake"]);
    const tileId = tiles.lake;
    const timeline = Array.from({ length: 12 }, (_, month) => ({
      ...solarTick(month * MINUTES_PER_MONTH, 500),
      windKph: 0,
      windOffshoreKph: [20, 40][month % 2],
    }));
    const shape = expectedMonthlyOutputShape(
      { name: "Offshore Wind", fuel: "Offshore Wind", peakW: 50e6 },
      timeline,
      { game, tileId },
    )!;
    expect(shape.monthly).toEqual(
      timeline.map((tick) => getOffshoreWindOutputFactor(tick.windOffshoreKph)),
    );
    expect(shape.mean).toBeGreaterThan(0);
  });
});

it.each(["Wind", "Offshore Wind", "Airborne Wind"] as const)(
  "samples a forecast batch with unchanged %s math and at most one terrain lookup",
  (fuel) => {
    const { game, tiles } = coopBoardGame(["hills", "lake"]);
    const ocean = multiplayerTerritory
      .multiplayerTerritoryTiles(game)
      .find(({ terrain }) => terrain === "ocean")!.id;
    const technology = { name: fuel, fuel, peakW: 50e6 };
    const ticks = Array.from({ length: 288 }, (_, i) => ({
      ...solarTick(i, 500),
      windKph: [6, 20, 40, 49][i % 4],
      windAirborneKph: [6, 20, 40, 49][i % 4],
      windOffshoreKph: [undefined, 0, 25][i % 3],
      renewableCapacityFactors: i === 0 ? { [fuel]: 0.42 } : undefined,
    }));
    const lookup = jest.spyOn(multiplayerTerritory, "multiplayerTerritoryTile");
    try {
      for (const tileId of [tiles.hills, tiles.lake, ocean, undefined]) {
        const expected =
          fuel === "Airborne Wind"
            ? technologyCapacityFactor(technology, ticks)
            : ticks.reduce(
                (total, tick) =>
                  total +
                  getTerrainWindOutputFactor(
                    game,
                    { fuel, tileId },
                    tick.windKph,
                    tick.windOffshoreKph,
                  ),
                0,
              ) / ticks.length;
        lookup.mockClear();
        expect(
          technologyCapacityFactor(technology, ticks, { game, tileId }),
        ).toBe(expected);
        expect(lookup).toHaveBeenCalledTimes(fuel === "Airborne Wind" ? 0 : 1);
      }
      lookup.mockClear();
      const explicitTicks = ticks.map((tick) => ({
        ...tick,
        windOffshoreKph: 25,
      }));
      technologyCapacityFactor(technology, explicitTicks, {
        game,
        tileId: ocean,
      });
      expect(lookup).toHaveBeenCalledTimes(fuel === "Wind" ? 1 : 0);
    } finally {
      lookup.mockRestore();
    }
  },
);
