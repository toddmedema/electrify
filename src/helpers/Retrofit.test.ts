import { DEFAULT_CUSTOM_SCENARIO } from "../data/Scenarios";
import { replacementValue } from "./Hazards";
import { LOCATIONS } from "../Constants";
import { GENERATORS, STORAGE } from "../data/Facilities";
import { FACILITY_FUELS } from "../data/FacilityFuels";
import {
  FacilityOperatingType,
  FacilityShoppingType,
  GameType,
} from "../Types";
import { getDateFromMinute, MINUTES_PER_MONTH } from "./DateTime";
import { retrofitCost } from "./Retrofit";

function state(year: number) {
  return {
    date: getDateFromMinute(0, year),
    startingYear: year,
    location: LOCATIONS.SF,
    difficulty: "CEO",
    feePerKgCO2e: 0,
    seed: 813,
    facilities: [],
    commissionedHydroSiteIds: [],
  } as unknown as GameType;
}

const game = state(2035);
function catalog(size: number) {
  return [
    ...GENERATORS(game, size, [], []),
    ...STORAGE(game, size),
    ...GENERATORS(state(1980), size, [], []).filter(
      (g) => g.gasCycle === "steam",
    ),
  ];
}

function operating(
  quote: FacilityShoppingType,
  fraction: number,
): FacilityOperatingType {
  return {
    ...quote,
    yearsToBuildLeft: 0,
    minuteCreated: -100 * 12 * MINUTES_PER_MONTH,
    minuteOperational: -fraction * quote.lifespanYears * 12 * MINUTES_PER_MONTH,
  } as FacilityOperatingType;
}

it("requires more than half a life in service and excludes unfinished or disconnected plants", () => {
  const plant = operating(catalog(1e7)[0], 0.5);
  expect(retrofitCost(plant, game)).toBeUndefined();
  plant.minuteOperational = plant.minuteOperational! - 1;
  expect(retrofitCost(plant, game)).toBeGreaterThan(0);
  expect(retrofitCost({ ...plant, yearsToBuildLeft: 1 }, game)).toBeUndefined();
  expect(
    retrofitCost({ ...plant, permanentShutdownMonth: 1 }, game),
  ).toBeUndefined();
});

it("prices larger and older assets higher across the entire catalogue, even beyond design life", () => {
  const small = catalog(1e7);
  const large = catalog(2e7);
  expect(small.map((g) => g.name).sort()).toEqual(
    Object.keys(FACILITY_FUELS).sort(),
  );
  for (const quote of small) {
    const larger = large.find((g) => g.name === quote.name)!;
    const mature = operating(quote, 1);
    const cost = retrofitCost(mature, game)!;
    const earlier = retrofitCost(operating(quote, 0.75), game)!;
    expect(earlier).toBeGreaterThan(0);
    expect(cost).toBeGreaterThan(earlier);
    expect(retrofitCost(operating(larger, 1), game)).toBeGreaterThan(cost);
    const overdue = retrofitCost(operating(quote, 1.5), game)!;
    expect(overdue).toBeGreaterThan(cost);
    expect(overdue).toBeLessThan(quote.buildCost);
    expect(
      retrofitCost(
        {
          ...mature,
          name: "Inherited",
          buildCost: mature.buildCost + 1e6,
          landCost: (mature.landCost ?? 0) + 1e6,
        },
        game,
      ),
    ).toBe(cost);
  }
});

it("recognizes inherited pumped hydro even with a different discharge duration", () => {
  const plant = operating(
    STORAGE(game, 1e7).find((f) => f.name === "Pumped Hydro")!,
    1,
  );
  expect(retrofitCost({ ...plant, peakW: plant.peakW * 2 }, game)).toBe(
    retrofitCost(plant, game),
  );
});

it("keeps unlinked lithium pricing for a 100-hour battery when a starting site also lacks an ID", () => {
  const customScenario = {
    ...DEFAULT_CUSTOM_SCENARIO,
    facilities: [{ name: "Pumped Hydro", peakWh: 1e8 }],
  };
  const custom = { ...game, scenarioId: customScenario.id, customScenario };
  const battery = operating(
    STORAGE(game, 1e8).find((f) => f.name === "Battery")!,
    1,
  );
  battery.peakW = 1e6;
  expect(battery.annualEnergyDegradation).toBe(0.015);
  expect(retrofitCost(battery, custom)).toBe(
    Math.round(0.65 * replacementValue(battery, custom)),
  );
});
