import { getBuildFacilityQuote } from "../src/data/Facilities";
import { isStorage, type GameType } from "../src/Types";
import { loadSimData } from "../src/testing/SimData";

/**
 * Burlington opens without a gas plant, because the inherited McNeil biomass plant
 * took the place of the combined-cycle unit. Specs that exercise gas behavior swap
 * the second oil unit for a combined-cycle plant priced from the live catalog. The
 * plant keeps its tile, id, size and operating history, so the board stays the same.
 */
export function swapOilForGasCombinedCycle(game: GameType) {
  loadSimData(game.location);
  const oil = game.facilities
    .filter((facility) => !isStorage(facility) && facility.fuel === "Oil")
    .pop();
  if (!oil || isStorage(oil))
    throw new Error("Expected an oil unit to swap for a gas fixture");
  const quote = getBuildFacilityQuote(
    game,
    { name: "Natural Gas CC", gasCycle: "combined", peakW: oil.peakW },
    oil.territoryId,
    oil.tileId,
  );
  if (!quote || isStorage(quote))
    throw new Error("Expected a Natural Gas CC quote for the gas fixture");
  const {
    id,
    currentW,
    committed,
    paused,
    yearsToBuildLeft,
    constructionKgco2eTotal,
    minuteCreated,
    minuteOperational,
    startingAssetId,
    tileId,
    territoryId,
  } = oil;
  Object.assign(oil, quote, {
    id,
    currentW,
    committed,
    paused,
    yearsToBuildLeft,
    constructionKgco2eTotal,
    minuteCreated,
    minuteOperational,
    startingAssetId,
    tileId,
    territoryId,
  });
  return oil;
}
