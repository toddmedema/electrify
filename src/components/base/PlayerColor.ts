import { couchPlayerColor } from "../../couch/PlayerColor";
import type { GameType } from "../../Types";
import { TERRITORY_OWNER_PALETTE } from "./TerritoryMapLayout";

type Mode = keyof typeof TERRITORY_OWNER_PALETTE;

export function playerColor(mode: Mode, seatIndex: number, seatId?: string) {
  const slot = seatIndex === 0 ? "you" : `peer-${seatIndex - 1}`;
  const palette = TERRITORY_OWNER_PALETTE[mode];
  return (
    couchPlayerColor(seatId, mode) ??
    palette[`--territory-owner-${slot}`] ??
    palette["--territory-owner-you"]
  );
}

export function gamePlayerColor(
  mode: Mode,
  multiplayer: GameType["multiplayer"],
  seatId = multiplayer?.seat,
) {
  if (!multiplayer || !seatId) return playerColor(mode, 0);
  const couchColor = couchPlayerColor(seatId, mode);
  if (couchColor) return couchColor;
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
