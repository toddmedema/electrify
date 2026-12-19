import { type UtilityColor } from "../../data/UtilityLogos";
import type { GameType } from "../../Types";
import { TERRITORY_OWNER_PALETTE } from "./TerritoryMapLayout";

const palette = TERRITORY_OWNER_PALETTE.dark;
const swatches: Record<UtilityColor, string> = {
  Blue: palette["--territory-owner-you"],
  Teal: palette["--territory-owner-peer-0"],
  Rose: palette["--territory-owner-peer-1"],
  Gold: palette["--territory-owner-peer-2"],
  Frost: "#e8f6ff",
  Lime: "#bcf451",
  Violet: "#ac87ff",
  Ember: "#ff804b",
};

export function playerColor(
  seatIndex: number,
  seatId?: string,
  chosen?: UtilityColor,
) {
  if (chosen) return swatches[chosen];
  if (seatId && /^local-p[1-4]$/.test(seatId))
    seatIndex = Number(seatId.slice(-1)) - 1;
  const slot = seatIndex === 0 ? "you" : `peer-${seatIndex - 1}`;
  return (
    palette[`--territory-owner-${slot}`] ?? palette["--territory-owner-you"]
  );
}

export function gamePlayerColor(
  multiplayer: GameType["multiplayer"],
  seatId = multiplayer?.seat,
) {
  if (!multiplayer || !seatId) return playerColor(0);
  const chosen = multiplayer.utilityColors?.[seatId];
  if (chosen) return playerColor(0, seatId, chosen);
  if (seatId.startsWith("local-p")) return playerColor(0, seatId);
  const ownIndex = multiplayer.territorial?.seatIndex;
  if (ownIndex !== undefined) {
    if (seatId === multiplayer.seat) return playerColor(ownIndex);
    const peer = multiplayer.peers?.findIndex(({ id }) => id === seatId) ?? -1;
    if (peer >= 0) return playerColor(peer >= ownIndex ? peer + 1 : peer);
  }
  const index =
    multiplayer.seatOrder?.indexOf(seatId) ??
    multiplayer.clock?.players.findIndex(({ id }) => id === seatId) ??
    -1;
  return playerColor(index >= 0 ? index : 0);
}
