import type { GameType, TerritoryTileId } from "../Types";
import { hexRadius, REGIONAL_MAP_TILE_KM } from "../data/RegionalGeography";
import { regionalTiles } from "./RegionalMap";
import { multiplayerTerritoryTiles } from "./MultiplayerTerritory";

// Measure to the closest land, regardless of who owns it or where the grid ends.
export function offshoreDistance(game: GameType, id?: TerritoryTileId) {
  if (!id) return 0;
  const tiles = game.multiplayer?.territorial
    ? multiplayerTerritoryTiles(game)
    : regionalTiles(game);
  const site = tiles.find((tile) => tile.id === id);
  if (site?.terrain !== "ocean") return 0;
  let nearest = Infinity;
  for (const tile of tiles) {
    if (
      tile.terrain === "ocean" ||
      tile.terrain === "lake" ||
      (tile.terrain === "river" && !tile.urbanRiver)
    )
      continue;
    nearest = Math.min(
      nearest,
      hexRadius({ q: tile.q - site.q, r: tile.r - site.r }),
    );
    if (nearest === 1) break;
  }
  return Number.isFinite(nearest) ? nearest : 0;
}

// The reference price includes the first span. See docs/facilities-economics.md.
export function offshorePremium(peakW: number, tiles: number) {
  const mwKm = (peakW / 1e6) * Math.max(0, tiles - 1) * REGIONAL_MAP_TILE_KM;
  const installation = 4000 * mwKm;
  const transmission = 4000 * mwKm;
  return installation + transmission;
}
