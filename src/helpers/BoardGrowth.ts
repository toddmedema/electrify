import waterAtlas from "../data/RegionalWater.json";
import { STARTING_TERRITORY_BUFFER } from "./HexNeighbors";

/**
 * The outermost ring any regional board, single-player or co-op, may reach.
 * The opening radius comes from the atlas: this module can load while
 * RegionalGeography is still initialising, when its constants are undefined.
 */
export const MAX_REGIONAL_PLACEMENT_RADIUS =
  waterAtlas.radius + 8 + STARTING_TERRITORY_BUFFER;

/**
 * The rings dam banks are sited on, drawn or not. A river's flow is solved over whatever
 * tiles it is given, so a window that grew with the board would move banks under the player.
 */
export const DAM_WATER_RADIUS =
  waterAtlas.radius + 2 * STARTING_TERRITORY_BUFFER;

/**
 * Rings a board needs around company land: the land the company owns, connects, acquires or
 * builds on keeps `STARTING_TERRITORY_BUFFER` spare rings beyond it, up to the ring limit.
 * Boards only grow outward: a board already larger than that keeps its size.
 */
export function grownBoardRadius(
  radius: number,
  companyRings: Iterable<number>,
): number {
  let farthest = 0;
  for (const ring of companyRings) farthest = Math.max(farthest, ring);
  return Math.max(
    radius,
    Math.min(
      MAX_REGIONAL_PLACEMENT_RADIUS,
      farthest + STARTING_TERRITORY_BUFFER,
    ),
  );
}
