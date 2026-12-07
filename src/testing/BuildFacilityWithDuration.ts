import * as catalog from "../data/Facilities";
import type { FacilityShoppingType, GameType } from "../Types";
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
  try {
    return reducer(game, buildFacility({ facility, financed: false }));
  } finally {
    quote.mockRestore();
  }
}
