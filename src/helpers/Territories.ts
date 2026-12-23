import { isLegacyEraGame, LEGACY_HYDRO_SITES } from "../data/LegacyEra";
import type { GameType, TerrainType } from "../Types";
import {
  getCostTableDeflator,
  getInflationIndex,
  hasEconomy,
} from "../data/Economy";
import { getDateFromMinute } from "./DateTime";

type ConnectionGame = Pick<
  GameType,
  "seed" | "startingYear" | "scenarioId" | "customScenario" | "date"
>;

/** Connection prices are authored in 2005 dollars and indexed to the game's date. */
function connectionInflation(game: ConnectionGame, minute: number): number {
  if (!hasEconomy()) return 1;
  const date = getDateFromMinute(minute, game.startingYear);
  // getInflationIndex clamps dates before its base year to 1. Convert
  // 2005 dollars back to the campaign's purchase year for older lines.
  if (date.year < 2005 && isLegacyEraGame(game))
    return getCostTableDeflator(date.year) / getCostTableDeflator(2005);
  return getInflationIndex(date, 2005, game.seed);
}

// DOE National Transmission Planning Study, chapter 3, table D-3.
const lineTerrainCost: Partial<Record<TerrainType, number>> = {
  plains: 1,
  forest: 2.25,
  hills: 1.4,
  mountain: 1.75,
};
const CONNECTION_TERMINAL_COST_2005 = 2.4e6;
const CONNECTION_LINE_COST_PER_HEX_2005 = 0.6e6;

/** A fixed hookup plus a distance charge scaled by the terrain the line crosses. */
export function ordinaryTileConnectionPrice(
  game: ConnectionGame,
  minute: number,
  terrain: TerrainType,
  distance: number,
): number {
  // The campaign starts with a district grid. Scale the standard line to
  // the era's reservoir capacity, reaching full regional scale in 1942.
  // Use the purchase year so receipts still validate in later generations.
  let scale = 1;
  if (isLegacyEraGame(game)) {
    const year = getDateFromMinute(minute, game.startingYear).year;
    const [district, local, valley, regional] = LEGACY_HYDRO_SITES;
    const grid =
      year < local.availableFromYear
        ? district
        : year < valley.availableFromYear
          ? local
          : year < regional.availableFromYear
            ? valley
            : regional;
    scale = grid.maxPeakW / regional.maxPeakW;
  }
  return (
    (CONNECTION_TERMINAL_COST_2005 +
      CONNECTION_LINE_COST_PER_HEX_2005 *
        distance *
        (lineTerrainCost[terrain] ?? 1)) *
    connectionInflation(game, minute) *
    scale
  );
}
