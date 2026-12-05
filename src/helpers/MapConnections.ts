import type { GameType, TerritoryTileId } from "../Types";
import {
  multiplayerClaimQuote,
  multiplayerOwnedTileIds,
  multiplayerTerritoryClaimable,
} from "./MultiplayerTerritory";
import {
  ownsRegionalTile,
  regionalConnectionQuote,
  regionalConnectionQuotes,
} from "./RegionalConnections";
import { regionalTileCoordinates } from "./RegionalMap";
import { tilePurchaseQuote, tilePurchaseQuotes } from "./Territories";
import { hasTerritoryNetwork, ownsTerritoryTile } from "./TerritoryTiles";
import type { TerritoryTileView } from "./TerritoryMapState";

/**
 * Every map can connect tiles; only the board behind it differs. Across the Valley and its
 * tutorials price named utility land, co-op companies claim shared territory, and every other
 * run extends its own regional grid. Callers use this module so no scenario is special-cased.
 */
export type MapConnectionMode = "network" | "territorial" | "regional";

export function mapConnectionMode(game: GameType): MapConnectionMode {
  return game.multiplayer?.territorial
    ? "territorial"
    : hasTerritoryNetwork(game)
      ? "network"
      : "regional";
}

export const mapConnectionQuote = (game: GameType, tileId: TerritoryTileId) => {
  switch (mapConnectionMode(game)) {
    case "territorial":
      return multiplayerClaimQuote(game, tileId);
    case "network":
      return tilePurchaseQuote(game, tileId);
    case "regional":
      return regionalConnectionQuote(game, tileId);
  }
};

/** Quotes for the displayed board, sharing one ownership pass. */
export function mapConnectionQuotes(
  game: GameType,
  views: readonly TerritoryTileView[],
) {
  switch (mapConnectionMode(game)) {
    case "territorial":
      return new Map(
        views.flatMap(({ tile, connectable }) => {
          const quote = connectable
            ? multiplayerClaimQuote(game, tile.id)
            : undefined;
          // Claims are immediate and flat-priced, so they carry no lead time.
          return quote
            ? [
                [
                  tile.id,
                  { ...quote, benefit: "general" as const, customers: 0 },
                ] as const,
              ]
            : [];
        }),
      );
    case "network":
      return tilePurchaseQuotes(game, views);
    case "regional":
      return regionalConnectionQuotes(game, views);
  }
}

export function ownsMapTile(game: GameType, tileId: TerritoryTileId): boolean {
  switch (mapConnectionMode(game)) {
    case "territorial":
      return multiplayerOwnedTileIds(game).some((id) => id === tileId);
    case "network":
      return ownsTerritoryTile(game, tileId);
    case "regional":
      return ownsRegionalTile(game, tileId);
  }
}

/** Why a tile outside the company's property offers no connection (co-op and regional maps). */
export function unavailableMapConnectionReason(
  game: GameType,
  { tile, reserved }: Pick<TerritoryTileView, "tile" | "reserved">,
): string {
  const mode = mapConnectionMode(game);
  const ordinary =
    mode === "territorial"
      ? multiplayerTerritoryClaimable(tile)
      : !tile.city &&
        !reserved &&
        tile.terrain !== "river" &&
        tile.terrain !== "lake" &&
        tile.terrain !== "ocean" &&
        (mode !== "regional" || regionalTileCoordinates(tile.id));
  return ordinary
    ? "Connect an adjacent tile first."
    : "This tile cannot be connected.";
}
