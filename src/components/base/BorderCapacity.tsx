import { formatForecastNumber } from "../../helpers/Format";
import type { GameType } from "../../Types";
import { borderCapacityChanges } from "../../helpers/MultiplayerTerritory";
import type { MapConnectionQuote } from "../../helpers/MapConnections";

const mw = (watts: number) => formatForecastNumber(watts / 1e6);

export function borderCapacityLabels(
  game: GameType,
  quote: Pick<MapConnectionQuote, "purchases">,
) {
  return borderCapacityChanges(game, quote.purchases).map(
    ({ name, fromW, toW, pending }) =>
      (pending ? "Planned · " : "") +
      (fromW
        ? `Line to ${name} · ${mw(fromW)} → ${mw(toW)} MW`
        : `New line to ${name} · ${mw(toW)} MW`),
  );
}
