import { MONTHS } from "../Constants";
import type { GameType } from "../Types";
import { activeScenario } from "./GameSelectors";
import { legacyMonthOffset } from "./LegacyCampaign";

const seasons = ["Winter", "Spring", "Summer", "Fall"];

/** Year refers to the first month, even when December and February span years. */
export function tradeSeasonLabel(game: GameType, start: number, end: number) {
  const index = Math.floor((start + 1) / 3);
  const year = game.startingYear + Math.floor((index * 3 - 1) / 12);
  const date = (m: number) =>
    MONTHS[m % 12] + " " + (game.startingYear + Math.floor(m / 12));
  return {
    name:
      seasons[(index + (game.location.lat < 0 ? 2 : 0)) % 4] +
      " ’" +
      String(year).slice(-2),
    dates: start === end ? date(start) : date(start) + " – " + date(end),
  };
}

export function tradeSeasons(game: GameType, month = game.date.monthsElapsed) {
  const duration = activeScenario(game)?.durationMonths;
  const last =
    duration && duration > 0
      ? legacyMonthOffset(game) + duration - 1
      : Infinity;
  const result: { start: number; end: number }[] = [];
  for (
    let first = Math.floor((month + 1) / 3) * 3 - 1;
    first < month + 12 && first <= last;
    first += 3
  ) {
    result.push({
      start: Math.max(first, month),
      end: Math.min(first + 2, last),
    });
  }
  return result;
}
