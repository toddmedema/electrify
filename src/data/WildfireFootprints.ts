import type { FrontierTerritoryId } from "../Types";

export const LA_WILDFIRE_SCENARIO_ID = 111;

// The wildfire drill preserves the San Gabriel hills and the downwind route
// where a coarse land-cover sample also sees developed land.
export const LA_WILDFIRE_FOOTPRINT: readonly FrontierTerritoryId[] = [
  "frontier:1:-4",
  "frontier:0:-3",
  "frontier:-1:-2",
  "frontier:-2:-1",
];
