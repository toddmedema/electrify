import { quoteRoute } from "./ConnectionRoutes";
import { MAX_REGIONAL_PLACEMENT_RADIUS } from "./BoardGrowth";
import type {
  AcquireTileAction,
  FrontierTerritoryId,
  GameType,
  TerritoryTileId,
} from "../Types";
import { getTimeFromTimeline } from "./DateTime";
import { regionalMapViews } from "./RegionalMap";
import { ordinaryTileConnectionPrice } from "./Territories";
import { tileConnectionDuration } from "./TerritoryConnections";
import type { TerritoryTileView } from "./TerritoryMapState";

/** Receipts cannot outgrow the largest board a fleet can unfold. */
export const MAX_REGIONAL_CONNECTIONS =
  3 * MAX_REGIONAL_PLACEMENT_RADIUS * (MAX_REGIONAL_PLACEMENT_RADIUS + 1);

const CITY = { q: 0, r: 0 };
const hexDistance = (a: { q: number; r: number }, b: typeof a) =>
  Math.max(
    Math.abs(a.q - b.q),
    Math.abs(a.r - b.r),
    Math.abs(a.q + a.r - b.q - b.r),
  );

/** The route total and the individual, terrain-priced receipts in grid-to-site order. */
export interface RegionalConnectionQuote {
  tileId: FrontierTerritoryId;
  territoryId: FrontierTerritoryId;
  price: number;
  benefit: "general";
  customers: 0;
  connectionDistance: number;
  connectionMinute: number;
  buildMonths: number;
  purchases: {
    tileId: FrontierTerritoryId;
    price: number;
    connectionMinute: number;
    connectionDistance: number;
  }[];
  quoteKey: string;
}

export function regionalConnectionQuotes(
  game: GameType,
  views: readonly TerritoryTileView[] = regionalMapViews(game),
  destination?: TerritoryTileId,
): Map<TerritoryTileId, RegionalConnectionQuote> {
  const result = new Map<TerritoryTileId, RegionalConnectionQuote>();
  if ((game.regionalConnections?.length ?? 0) >= MAX_REGIONAL_CONNECTIONS)
    return result;
  const duration = tileConnectionDuration(game.difficulty);
  const byId = new Map(views.map(({ tile }) => [tile.id, tile]));
  // A lesson's compact map shows part of the board, and a route can leave it.
  let board: typeof byId | undefined;
  const tileAt = (id: TerritoryTileId) =>
    byId.get(id) ??
    (board ??= new Map(
      regionalMapViews(game).map(({ tile }) => [tile.id, tile]),
    )).get(id)!;
  const remaining =
    MAX_REGIONAL_CONNECTIONS - (game.regionalConnections?.length ?? 0);
  const candidates =
    destination === undefined
      ? views
          .filter((v) => v.route)
          .sort((a, b) => a.route!.tileIds.length - b.route!.tileIds.length)
      : views.filter((v) => v.tile.id === destination);
  for (const { tile, route } of candidates) {
    if (!route || route.tileIds.length > remaining) continue;
    const quote = quoteRoute(route, game.date.minute, duration, (tileId) => {
      const step = tileAt(tileId);
      const connectionDistance = Math.max(1, hexDistance(CITY, step));
      return {
        connectionDistance,
        price: ordinaryTileConnectionPrice(
          game,
          game.date.minute,
          step.terrain,
          connectionDistance,
        ),
      };
    });
    result.set(tile.id, {
      ...quote,
      territoryId: quote.tileId,
      benefit: "general",
      customers: 0,
    });
  }
  return result;
}

export function regionalConnectionQuote(
  game: GameType,
  tileId: unknown,
  views?: readonly TerritoryTileView[],
): RegionalConnectionQuote | undefined {
  return typeof tileId === "string"
    ? regionalConnectionQuotes(game, views, tileId as TerritoryTileId).get(
        tileId as TerritoryTileId,
      )
    : undefined;
}

/** A tile counts as company property from the day its connection is purchased. */
export function ownsRegionalTile(
  game: GameType,
  tileId: TerritoryTileId,
): boolean {
  return regionalMapViews(game).some(
    ({ tile, owned }) => owned && tile.id === tileId,
  );
}

/** Pay for and record the entire route only after validating the current terms. */
export function purchaseRegionalConnection(
  game: GameType,
  value: unknown,
): boolean {
  if (
    game.multiplayer ||
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== 2
  )
    return false;
  const action = value as Partial<AcquireTileAction>;
  const quote = regionalConnectionQuote(game, action.tileId);
  if (!quote || quote.quoteKey !== action.quoteKey) return false;
  const now = getTimeFromTimeline(game.date.minute, game.timeline);
  if (!now || now.cash < quote.price) return false;
  now.cash -= quote.price;
  (game.regionalConnections ??= []).push(
    ...quote.purchases.map((step) => ({ ...step, minute: game.date.minute })),
  );
  return true;
}
