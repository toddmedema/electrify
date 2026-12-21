import { DEFAULT_CUSTOM_SCENARIO } from "../data/Scenarios";
import {
  getSimLocation,
  loadDataCenterCustomerSources,
  loadSimData,
} from "../testing/SimData";
import { runSimulation } from "../testing/Simulator";
import { customOpening, rememberedCashTier } from "./CustomGameEconomy";
import { sizeCustomGameFleet } from "./CustomGameFleet";
import { forecastCustomGameYearOne } from "./CustomGameForecast";
import { prepareCustomSetup } from "./CustomSetup";
import { COOP_CUSTOM_FACILITY_LIMIT } from "../Constants";

const sources = loadDataCenterCustomerSources();

it.each([
  ["Manassas", 16_624],
  ["Dallas", 4_111_000],
  ["Bengaluru", 14_939_213],
  ["Tijuana", 615_768],
] as const)("starts a supplied, solvent year in %s", (id, customers) => {
  const location = getSimLocation(id)!;
  loadSimData(location);
  const seed = 12345;
  const scenario = prepareCustomSetup({
    ...DEFAULT_CUSTOM_SCENARIO,
    locationId: id,
    location,
    seed,
    startingFleetSource: "regional",
    ...customOpening(location, 2020, sources),
  });
  expect(scenario.startingCustomers).toBe(customers);
  expect(scenario.cash).toBe(customers * 200);
  scenario.facilities = sizeCustomGameFleet(scenario, seed);
  expect(scenario.facilities.length).toBeLessThanOrEqual(
    COOP_CUSTOM_FACILITY_LIMIT,
  );
  expect(
    forecastCustomGameYearOne(scenario, "Employee", seed).worstShortfallW,
  ).toBe(0);
  const result = runSimulation({
    scenarioId: scenario.id,
    scenario,
    difficulty: "Employee",
    seed,
    months: 12,
  });
  expect(result.violations).toEqual([]);
  expect(result.months).toHaveLength(12);
  expect(result.finalCash).toBeGreaterThan(0);
});

it("retains the budget tier across saved setups, cities and years", () => {
  const location = getSimLocation("Austin")!;
  loadSimData(location);
  const saved = {
    ...DEFAULT_CUSTOM_SCENARIO,
    startingYear: 2080,
    ...customOpening(location, 2080, sources, 2),
  };
  expect(
    customOpening(
      getSimLocation("SF"),
      2020,
      sources,
      rememberedCashTier(saved),
    ),
  ).toEqual({ startingCustomers: 384_194, cash: 192_097_000 });
});

it("keeps regional sizing available when the customer download fails", () => {
  expect(customOpening(getSimLocation("Paris"), 2020, null)).toEqual({
    startingCustomers: 900_000,
    cash: 180_000_000,
  });
});
