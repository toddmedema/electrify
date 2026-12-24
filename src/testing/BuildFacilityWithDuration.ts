import * as connections from "../helpers/TerritoryConnections";
import * as catalog from "../data/Facilities";
import type { FacilityShoppingType, GameType } from "../Types";
import { getHydroSite, isConventionalHydro } from "../data/HydroSites";
import { createGame } from "./Simulator";
import reducer, { buildFacility } from "../reducers/Game";

/** Place commissioning on a specific test tick while retaining catalog pricing and build settlement. */
export function buildFacilityWithDuration(
  game: GameType,
  facility: FacilityShoppingType,
  yearsToBuild: number,
): GameType {
  const resolve = catalog.getMatchingBuildFacilityQuote;
  const quote = jest
    .spyOn(catalog, "getMatchingBuildFacilityQuote")
    .mockImplementation((...args) => {
      const current = resolve(...args);
      return current && { ...current, yearsToBuild };
    });
  // This fixture sets the total lead time, including any newly purchased line.
  const duration = jest
    .spyOn(connections, "tileConnectionDuration")
    .mockReturnValue(0);
  try {
    return reducer(game, buildFacility({ facility, financed: false }));
  } finally {
    duration.mockRestore();
    quote.mockRestore();
  }
}

/** Supply unfinished plants for catalogue tests that need a crowded hydro inventory. */
export function occupyHydroSites(game: GameType, ids: readonly string[]) {
  const dam = createGame({ scenarioId: 108, seed: 123 }).facilities.find(
    isConventionalHydro,
  )!;
  const firstId = Math.max(0, ...game.facilities.map(({ id }) => id)) + 1;
  game.facilities.push(
    ...ids.map((hydroSiteId, index) => ({
      ...dam,
      id: firstId + index,
      hydroSiteId,
      peakW: getHydroSite(hydroSiteId)!.maxPeakW,
      yearsToBuildLeft: 1,
      startingAssetId: undefined,
      tileId: undefined,
      minuteOperational: undefined,
    })),
  );
}
