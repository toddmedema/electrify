import { CUSTOM_SCENARIO_ID, DEFAULT_CUSTOM_SCENARIO } from "../data/Scenarios";
import type { MatchSpec, Seat } from "../multiplayer/Types";

/**
 * A five-year San Francisco custom game: the shape of the original co-op sandbox, with one
 * mixed fleet that has spare gas to trade and wind and sun that run short.
 */
export const COOP_TEST_SPEC: MatchSpec = {
  scenarioId: CUSTOM_SCENARIO_ID,
  difficulty: "Employee",
  customScenario: {
    ...DEFAULT_CUSTOM_SCENARIO,
    locationId: "SF",
    durationMonths: 60,
    startingCustomers: 100000,
    cash: 200e6,
    facilities: [
      { name: "Wind", fuel: "Wind", peakW: 60e6 },
      { name: "Solar", fuel: "Sun", peakW: 50e6 },
      { name: "Natural Gas CC", fuel: "Natural Gas", peakW: 50e6 },
    ],
  },
};

const smallTestDam = { name: "Hydro", fuel: "Hydro" as const, peakW: 1e6 };

export const LEGACY_DAM_TEST_SPEC: MatchSpec = {
  ...COOP_TEST_SPEC,
  territorialVersion: 3,
  buildStartingGrid: true,
  customScenario: {
    ...COOP_TEST_SPEC.customScenario!,
    locationId: "SF",
    seed: 1,
    startingYear: 2020,
    cash: 10e9,
    facilities: [
      { ...smallTestDam, hydroSiteId: "dutch-flat-us" },
      ...Array(5).fill(smallTestDam),
    ],
  },
};

export const coopSeats = (count: number, prefix = ""): Seat[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `${prefix}${i}`,
    name: `Player ${i}`,
  }));
