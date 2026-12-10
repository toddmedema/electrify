import { getDateFromMinute } from "./DateTime";
import { getStartingCustomers } from "../data/LocationProfiles";
import { getStartingFacilityAge } from "../data/StartingFacilityAges";
import { forecastCustomGameTimeline } from "./CustomGameForecast";
import { DATA_CENTER_DIFFICULTY } from "./DataCenterScenario";
import {
  allocateCalibratedFleet,
  withRegionalStartingFleet,
} from "./RegionalStartingFleet";
import { getScenarioLocation } from "./Locations";
import { roundToSignificantDigits } from "./Math";
import { startingFacilityQuote } from "./StartingFacilities";
import {
  missingStartingBackupW,
  sizeStartingFleet,
} from "./StartingFleetSizing";
import {
  FuelNameType,
  GameType,
  LocationType,
  ScenarioFacilityType,
  ScenarioType,
} from "../Types";

export interface CustomGameFleetRequest {
  requestId: number;
  scenario: ScenarioType;
  seed: number;
}

export type CustomGameFleetResponse =
  | { requestId: number; facilities: ScenarioFacilityType[] }
  | { requestId: number; error: string };

/** Firm plants in the order a reserve is built when the regional blend cannot serve demand. */
const RESERVE_PLANTS = [
  "Natural Gas CC",
  "Natural Gas Steam",
  "Natural Gas Peaker",
  "Coal",
  "Oil",
];

/**
 * Backup for a fleet that keeps its plants, so only the gap is filled. A peaker comes first: a
 * slow-starting plant added for a few hours is not warm when they arrive.
 */
const BACKUP_PLANTS = ["Natural Gas Peaker", ...RESERVE_PLANTS];

/** The seed and difficulty setup is sized at: the hardest, so every easier one is covered too. */
const FLEET_DIFFICULTY = DATA_CENTER_DIFFICULTY;

/**
 * Only what initGame resolves starting facilities against, so nothing is offered that would be
 * silently dropped on the way into the game (no solar before 1982, no batteries before 2008).
 */
function startingState(
  scenario: ScenarioType,
  location: LocationType,
): GameType {
  const { startingYear } = scenario;
  return {
    date: getDateFromMinute(0, startingYear),
    startingYear,
    difficulty: FLEET_DIFFICULTY,
    feePerKgCO2e: scenario.feePerKgCO2e,
    seed: 0,
    facilities: [],
    commissionedHydroSiteIds: [],
    scenarioId: 0,
    customScenario: scenario,
    location,
  } as unknown as GameType;
}

/** The one firm plant, of the first kind the era offers, that covers a shortfall. */
function reservePlantFor(state: GameType, preference: readonly string[]) {
  const { location, startingYear } = state;
  const reserveName = preference.find((name) =>
    startingFacilityQuote(state, { name, peakW: 1000000 }),
  );
  return (shortfallW: number): ScenarioFacilityType => {
    const fuel = startingFacilityQuote(state, {
      name: reserveName,
      peakW: 1000000,
    })?.fuel as FuelNameType | undefined;
    if (!reserveName || !fuel)
      throw new Error(
        "We couldn't prepare a reliable starting grid for this location.",
      );
    return {
      name: reserveName,
      fuel,
      peakW: Math.ceil(shortfallW),
      initialAgeYears: getStartingFacilityAge(
        location,
        fuel,
        startingYear,
        reserveName,
      ).ageYears,
    };
  };
}

/**
 * The local grid's blend of plants, sized so the first year is served in the real model: the
 * same regional capacity mix and forecast-driven sizing as the data-center setup, applied to
 * a custom game's location, era and customers. Runs only after simulation data is loaded,
 * normally inside a worker.
 */
export function sizeCustomGameFleet(
  scenario: ScenarioType,
  seed: number,
): ScenarioFacilityType[] {
  const location = getScenarioLocation(scenario);
  if (!location) throw new Error("The custom setup has no playable location");
  const customers =
    scenario.startingCustomers || getStartingCustomers(location);
  const { startingYear } = scenario;
  const state = startingState(scenario, location);
  const available = withRegionalStartingFleet(scenario).facilities.flatMap(
    (facility): ScenarioFacilityType[] => {
      const quote = startingFacilityQuote(state, facility);
      return quote ? [{ ...facility, name: quote.name }] : [];
    },
  );
  return sizeStartingFleet(
    { ...scenario, startingCustomers: customers, facilities: available },
    (candidate) =>
      forecastCustomGameTimeline(candidate, FLEET_DIFFICULTY, seed),
    reservePlantFor(state, RESERVE_PLANTS),
    (facilities) => allocateCalibratedFleet(facilities, location, startingYear),
  ).map((facility) => ({
    ...facility,
    // A plant is built to two significant digits, so show the size it will have.
    ...(facility.hydroSiteId
      ? {}
      : { peakW: roundToSignificantDigits(facility.peakW || 0, 2) }),
  }));
}

/** A fleet's plants plus this much backup, within the location's limits. */
export function withStartingBackup(
  scenario: ScenarioType,
  backupW: number,
): ScenarioFacilityType[] {
  const location = getScenarioLocation(scenario);
  if (!location) throw new Error("The custom setup has no playable location");
  const reserve = reservePlantFor(
    startingState(scenario, location),
    BACKUP_PLANTS,
  );
  return allocateCalibratedFleet(
    [...scenario.facilities, reserve(backupW)],
    location,
    scenario.startingYear,
  );
}

/**
 * Holds a fleet that was not sized in its own city, such as another company's in a regional
 * co-op match, to the same first-year check as a sized one. The forecast does not see terrain
 * on the shared board, which can still leave a small gap.
 */
export function startingBackupW(scenario: ScenarioType, seed: number): number {
  return missingStartingBackupW(
    scenario,
    (candidate) =>
      forecastCustomGameTimeline(candidate, FLEET_DIFFICULTY, seed),
    (backupW) => withStartingBackup(scenario, backupW),
  );
}
