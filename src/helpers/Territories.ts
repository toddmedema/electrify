import type { GameType, TerrainType } from "../Types";
import { isLegacyCampaignScenario } from "../data/LegacyCampaign";
import {
  getCostTableDeflator,
  getInflationIndex,
  hasEconomy,
} from "../data/Economy";
import { getDateFromMinute } from "./DateTime";

type ConnectionContext = Pick<GameType, "seed" | "startingYear"> &
  Partial<Pick<GameType, "scenarioId" | "customScenario">>;

/** Connection prices are authored in 2005 dollars and indexed to the game's date. */
function connectionInflation(game: ConnectionContext, minute: number): number {
  const date = getDateFromMinute(minute, game.startingYear);
  if (
    date.year < 2005 &&
    isLegacyCampaignScenario(game.scenarioId) &&
    !game.customScenario
  ) {
    // Early local feeders cost a fraction of a modern high-voltage line.
    // Interpolate that share separately from the dollar-year conversion.
    const progress = (date.year - 1882) / (2005 - 1882);
    const share = 0.03 + 0.97 * progress * progress;
    return (
      (share * getCostTableDeflator(date.year)) / getCostTableDeflator(2005)
    );
  }
  return hasEconomy() ? getInflationIndex(date, 2005, game.seed) : 1;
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
  game: ConnectionContext,
  minute: number,
  terrain: TerrainType,
  distance: number,
): number {
  return (
    (CONNECTION_TERMINAL_COST_2005 +
      CONNECTION_LINE_COST_PER_HEX_2005 *
        distance *
        (lineTerrainCost[terrain] ?? 1)) *
    connectionInflation(game, minute)
  );
}
