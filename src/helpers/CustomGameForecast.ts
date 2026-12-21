import {
  bestFitHydroSite,
  HYDRO_SITES,
  offeredHydroSiteIds,
  resolveHydroInventory,
  resolveStartingHydroSites,
} from "../data/HydroSites";
import { landmarkPlant } from "./LandmarkPlants";
import { isLegacyCampaignScenario } from "../data/LegacyCampaign";
import { TICKS_PER_YEAR } from "../Constants";
import { getStartingCustomers } from "../data/LocationProfiles";
import { CUSTOM_SCENARIO_ID } from "../data/Scenarios";
import { getScenarioLocation } from "./Locations";
import { reliabilityThreshold } from "./ObjectiveRules";
import { regionalStartingFleet } from "./RegionalStartingFleet";
import { regionalFleetsForPeers } from "../data/MultiplayerRegions";
import gameReducer, { delta, initGame, start } from "../reducers/Game";
import { generateNewTimeline } from "../engine/Forecast";
import {
  DifficultyType,
  LocationType,
  ScenarioType,
  TickPresentFutureType,
} from "../Types";

export interface CustomGameForecastRequest {
  requestId: number;
  scenario: ScenarioType;
  difficulty: DifficultyType;
  seed: number;
  /**
   * Co-op regional play: the starting city of every seat, the host's first. Each seat is
   * forecast for the game it will actually play, so every peer can gate its own Ready on its
   * own first year.
   */
  seatLocations?: LocationType[];
}

export interface YearOneOutlook {
  demandServed: number;
  worstShortfallW: number;
}

export type CustomGameForecastResponse =
  | {
      requestId: number;
      outlook: YearOneOutlook;
      /** One outlook per requested seat, in seat order; absent for a solo forecast. */
      seatOutlooks?: YearOneOutlook[];
    }
  | {
      requestId: number;
      error: string;
    };

/**
 * The share of demand a run must keep served, by difficulty. The same bar the in-game
 * reliability objective applies every month - and the bar a co-op player's first-year forecast
 * must clear before they may mark Ready.
 */
export const firstYearRequirement = (difficulty: DifficultyType): number =>
  reliabilityThreshold(difficulty);

/** Whether a first-year forecast clears the bar for its difficulty. */
export const meetsFirstYearRequirement = (
  outlook: YearOneOutlook,
  difficulty: DifficultyType,
): boolean => outlook.demandServed >= firstYearRequirement(difficulty);

/** Reduces an exact game forecast to the two setup decisions a player needs. */
export function summarizeYearOneOutlook(
  timeline: readonly TickPresentFutureType[],
): YearOneOutlook {
  let demand = 0;
  let supply = 0;
  let worstShortfallW = 0;
  timeline.forEach((tick) => {
    demand += Math.max(0, tick.demandW);
    supply += Math.max(0, tick.availableSupplyW ?? tick.supplyW);
    worstShortfallW = Math.max(worstShortfallW, tick.demandW - tick.supplyW);
  });
  return {
    demandServed: demand > 0 ? supply / demand : 1,
    // Fractions of a watt are forecast arithmetic, not a meaningful shortage.
    worstShortfallW: worstShortfallW < 1 ? 0 : worstShortfallW,
  };
}

/**
 * The game a co-op seat plays, for its first-year forecast: the host's setup re-pointed at the
 * seat's own starting city. Other seats take the host's fleet as-is, or their local regional
 * blend, the way the match world builds them. The world may add calibrated backup on top of a
 * blend, which only raises supply, so this never overstates what a seat will have.
 */
export function coopSeatScenario(
  scenario: ScenarioType,
  location: LocationType,
  seatIndex: number,
  occupiedHydroSites: ReadonlySet<string>,
  capacityW: number,
  useLocalBlend = regionalFleetsForPeers(scenario),
): ScenarioType {
  const anchor = getScenarioLocation(scenario);
  if (!anchor || seatIndex === 0 || location.id === anchor.id) return scenario;
  const generated = useLocalBlend && capacityW > 0;
  let facilities = scenario.facilities;
  if (generated) {
    // Other assigned dams cannot be resized when the landmark is installed.
    const site = landmarkPlant(location.id, scenario.startingYear);
    const dam = site?.hydroSiteId && !site.paused ? site.facility : undefined;
    const remaining = capacityW - (dam?.peakW ?? 0);
    facilities =
      remaining > 0
        ? regionalStartingFleet(
            location,
            scenario.startingYear,
            remaining,
            "custom",
            occupiedHydroSites,
          )
        : [];
    if (dam) facilities.push(dam);
  }
  return {
    ...scenario,
    startingFleetSource: generated ? "regional" : scenario.startingFleetSource,
    locationId: location.id,
    location,
    startingCustomers:
      scenario.startingCustomers ?? getStartingCustomers(anchor),
    startingInterties: [],
    facilities,
  };
}

/** Reserve every named dam before a neighboring utility draws from the
 * same watershed, even when the dam's home seat is initialized last. */
export function coopLandmarkDams(
  scenario: ScenarioType,
  cities: readonly LocationType[],
) {
  const occupied = new Set<string>();
  for (const city of cities) {
    const id = landmarkPlant(city.id, scenario.startingYear)?.hydroSiteId;
    if (id) occupied.add(id);
  }
  const host = cities[0];
  if (!occupied.size || !host) return { occupied, scenario };
  const own = landmarkPlant(host.id, scenario.startingYear)?.hydroSiteId;
  const assigned = resolveStartingHydroSites(host, scenario.facilities);
  const inventory = resolveHydroInventory(host);
  if (!inventory) return { occupied, scenario };
  const free = offeredHydroSiteIds(inventory)
    .filter((id) => !occupied.has(id) && !assigned.includes(id))
    .map((id) => HYDRO_SITES[id]);
  const facilities = scenario.facilities.map((f, i) => {
    const id = assigned[i];
    if (!id || id === own || !occupied.has(id)) return f;
    const replacement = bestFitHydroSite(free, f.peakW ?? 0);
    if (!replacement)
      throw new Error(
        "A neighboring utility already operates this dam. Choose another starting plant.",
      );
    free.splice(free.indexOf(replacement), 1);
    return { ...f, hydroSiteId: replacement.id };
  });
  return { occupied, scenario: { ...scenario, facilities } };
}

/**
 * One first-year outlook per co-op seat, the way the match world opens each grid: the host
 * plays the shared setup, and each other seat plays it in its own city. Dam claims follow the
 * world's seat order so a blend never counts a dam another seat already takes.
 */
export function forecastCoopYearOne(
  scenario: ScenarioType,
  difficulty: DifficultyType,
  seed: number,
  seatLocations: readonly LocationType[],
): YearOneOutlook[] {
  const { occupied: occupiedHydroSites, scenario: shared } = coopLandmarkDams(
    scenario,
    seatLocations,
  );
  let hostCapacityW = 0;
  return seatLocations.map((location, index) => {
    const seat = coopSeatScenario(
      shared,
      location,
      index,
      occupiedHydroSites,
      hostCapacityW,
    );
    // initGame resolves storage power and the scenario's own Hydro inventory.
    const game = initializeForecast(seat, difficulty, seed);
    if (index === 0) {
      hostCapacityW = game.facilities.reduce(
        (total, plant) => total + plant.peakW,
        0,
      );
    }
    game.commissionedHydroSiteIds.forEach((id) => occupiedHydroSites.add(id));
    return summarizeYearOneOutlook(yearOneTimeline(game));
  });
}

/**
 * Runs the same initialization, facility resolution and dispatch forecast as a real custom game.
 * Its caller owns loading weather/economic data into an isolated execution context first.
 */
export function forecastCustomGameYearOne(
  scenario: ScenarioType,
  difficulty: DifficultyType,
  seed: number,
): YearOneOutlook {
  return summarizeYearOneOutlook(
    forecastCustomGameTimeline(scenario, difficulty, seed),
  );
}

/** The production first-year forecast, shared with the guided setup's capacity check. */
export function forecastCustomGameTimeline(
  scenario: ScenarioType,
  difficulty: DifficultyType,
  seed: number,
): TickPresentFutureType[] {
  return yearOneTimeline(initializeForecast(scenario, difficulty, seed));
}

function initializeForecast(
  scenario: ScenarioType,
  difficulty: DifficultyType,
  seed: number,
) {
  const location = getScenarioLocation(scenario);
  if (!location) {
    throw new Error("The custom setup has no playable location");
  }
  const customers =
    scenario.startingCustomers || getStartingCustomers(location);
  let game = gameReducer(
    undefined,
    start(
      isLegacyCampaignScenario(scenario.id) ? scenario.id : CUSTOM_SCENARIO_ID,
    ),
  );
  game = gameReducer(
    game,
    delta({
      ...(isLegacyCampaignScenario(scenario.id)
        ? { scenarioId: scenario.id, customScenario: undefined }
        : { customScenario: scenario }),
      difficulty,
    }),
  );
  return gameReducer(
    game,
    initGame({
      facilities: scenario.facilities,
      cash: scenario.cash,
      customers,
      location,
      seed,
    }),
  );
}

function yearOneTimeline(game: ReturnType<typeof initializeForecast>) {
  const opening = game.timeline[0];
  return generateNewTimeline(
    game,
    opening.cash,
    opening.customers,
    TICKS_PER_YEAR,
  );
}
