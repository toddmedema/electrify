import { currentTick } from "../helpers/GameSelectors";
import {
  createMultiplayerTerritory,
  multiplayerTerritoryTiles,
} from "../helpers/MultiplayerTerritory";
import { createWorld } from "../multiplayer/World";
import type { FrontierTerritoryId, GameType, TerrainType } from "../Types";
import { COOP_TEST_SPEC, coopSeats } from "./MultiplayerFixtures";
import { loadSimData } from "./SimData";

/**
 * One company's grid on a two-company San Francisco co-op board, where terrain and per-tile power
 * limits still apply. The company also holds one real tile of each requested terrain.
 */
export function coopBoardGame<T extends TerrainType>(
  terrains: readonly T[],
): { game: GameType; tiles: Record<T, FrontierTerritoryId> } {
  loadSimData("SF");
  const grid = createWorld(COOP_TEST_SPEC, coopSeats(2), "board", "epoch")
    .grids[0];
  const game = createMultiplayerTerritory(grid, 0, 2, 2);
  currentTick(game)!.cash = 1e12;
  const occupied = new Set(game.facilities.map(({ tileId }) => tileId));
  const board = multiplayerTerritoryTiles(game);
  const tiles = Object.fromEntries(
    terrains.map((terrain) => {
      const tile = board.find(
        (candidate) =>
          !candidate.city &&
          candidate.terrain === terrain &&
          // Water is mapped as a reservoir; land must be ordinary building land.
          (terrain === "lake" || candidate.siteKind === "general") &&
          !occupied.has(candidate.id),
      );
      if (!tile) throw new Error(`The co-op board has no ${terrain} tile`);
      return [terrain, tile.id];
    }),
  ) as Record<T, FrontierTerritoryId>;
  game.multiplayer!.territorial!.startingTileIds.push(
    ...Object.values<FrontierTerritoryId>(tiles),
  );
  return { game, tiles };
}
