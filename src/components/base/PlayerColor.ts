import type { UtilityColor } from "../../data/UtilityLogos";
import type { GameType } from "../../Types";
import { TERRITORY_OWNER_PALETTE } from "./TerritoryMapLayout";

const palette = TERRITORY_OWNER_PALETTE.dark;
// Saves and multiplayer messages use stable IDs, independent of the picker labels.
export const playerSwatches: Record<
  UtilityColor,
  { name: string; color: string }
> = {
  Blue: { name: "Electric", color: palette["--territory-owner-you"] },
  Teal: { name: "Ocean", color: palette["--territory-owner-peer-0"] },
  Rose: { name: "Sunset", color: palette["--territory-owner-peer-1"] },
  Gold: { name: "Copper", color: palette["--territory-owner-peer-2"] },
  Frost: { name: "Frost", color: "#e8f6ff" },
  Lime: { name: "Uranium", color: "#bcf451" },
  Violet: { name: "Plasma", color: "#b17aff" },
  Ember: { name: "Ember", color: "#ff693d" },
};

export function playerColor(
  seatIndex: number,
  seatId?: string,
  chosen?: UtilityColor,
) {
  if (chosen) return playerSwatches[chosen].color;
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
