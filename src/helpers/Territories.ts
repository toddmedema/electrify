import type { GameType, TerrainType } from "../Types";
import { getInflationIndex, hasEconomy } from "../data/Economy";
import { getDateFromMinute } from "./DateTime";

/** Connection prices are authored in 2005 dollars and indexed to the game's date. */
function connectionInflation(
  game: Pick<GameType, "seed" | "startingYear">,
  minute: number,
): number {
  return hasEconomy()
    ? getInflationIndex(
        getDateFromMinute(minute, game.startingYear),
        2005,
        game.seed,
      )
    : 1;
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
  game: Pick<GameType, "seed" | "startingYear">,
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
