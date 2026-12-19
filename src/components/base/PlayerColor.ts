import { UTILITY_COLORS, type UtilityColor } from "../../data/UtilityLogos";
import type { GameType } from "../../Types";
import { TERRITORY_OWNER_PALETTE } from "./TerritoryMapLayout";

type Mode = keyof typeof TERRITORY_OWNER_PALETTE;

export function playerColor(
  mode: Mode,
  seatIndex: number,
  seatId?: string,
  chosen?: UtilityColor,
) {
  if (chosen) seatIndex = UTILITY_COLORS.indexOf(chosen);
  else if (seatId && /^local-p[1-4]$/.test(seatId))
    seatIndex = Number(seatId.slice(-1)) - 1;
  const slot = seatIndex === 0 ? "you" : `peer-${seatIndex - 1}`;
  const palette = TERRITORY_OWNER_PALETTE[mode];
  return (
    palette[`--territory-owner-${slot}`] ?? palette["--territory-owner-you"]
  );
}

export function gamePlayerColor(
  mode: Mode,
  multiplayer: GameType["multiplayer"],
  seatId = multiplayer?.seat,
) {
  if (!multiplayer || !seatId) return playerColor(mode, 0);
  const chosen = multiplayer.utilityColors?.[seatId];
  if (chosen) return playerColor(mode, 0, seatId, chosen);
  if (seatId.startsWith("local-p")) return playerColor(mode, 0, seatId);
  const ownIndex = multiplayer.territorial?.seatIndex;
  if (ownIndex !== undefined) {
    if (seatId === multiplayer.seat) return playerColor(mode, ownIndex);
    const peer = multiplayer.peers?.findIndex(({ id }) => id === seatId) ?? -1;
    if (peer >= 0) return playerColor(mode, peer >= ownIndex ? peer + 1 : peer);
  }
  const index =
    multiplayer.seatOrder?.indexOf(seatId) ??
    multiplayer.clock?.players.findIndex(({ id }) => id === seatId) ??
    -1;
  return playerColor(mode, index >= 0 ? index : 0);
}
