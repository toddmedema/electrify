import type { GameType, TerrainType } from "../Types";
import {
  getCostTableDeflator,
  getInflationIndex,
  hasEconomy,
} from "../data/Economy";
import { getDateFromMinute } from "./DateTime";

type ConnectionContext = Pick<GameType, "seed" | "startingYear">;

const EARLY_FEEDER_YEAR = 1882;
const EARLY_FEEDER_SHARE = 0.03;

/** Connection prices are authored in 2005 dollars and indexed to the game's date. */
function connectionInflation(game: ConnectionContext, minute: number): number {
  const date = getDateFromMinute(minute, game.startingYear);
  if (date.year < 2005) return feederFactor(date.year);
  return hasEconomy() ? getInflationIndex(date, 2005, game.seed) : 1;
}

export function feederFactor(year: number) {
  if (year >= 2005) return 1;
  // Local feeders grow toward a modern line independently of dollar inflation.
  const progress =
    Math.max(0, year - EARLY_FEEDER_YEAR) / (2005 - EARLY_FEEDER_YEAR);
  const share =
    EARLY_FEEDER_SHARE + (1 - EARLY_FEEDER_SHARE) * progress * progress;
  return (share * getCostTableDeflator(year)) / getCostTableDeflator(2005);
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
    baseConnectionPrice(terrain, distance) * connectionInflation(game, minute)
  );
}

function baseConnectionPrice(terrain: TerrainType, distance: number) {
  return (
    CONNECTION_TERMINAL_COST_2005 +
    CONNECTION_LINE_COST_PER_HEX_2005 *
      distance *
      (lineTerrainCost[terrain] ?? 1)
  );
}

/** Older saves indexed the full line price even before 2005. */
export function previousConnectionPrice(
  game: ConnectionContext,
  minute: number,
  terrain: TerrainType,
  distance: number,
) {
  return (
    baseConnectionPrice(terrain, distance) *
    getInflationIndex(
      getDateFromMinute(minute, game.startingYear),
      2005,
      game.seed,
    )
  );
}
