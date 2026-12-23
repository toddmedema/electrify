import { MAX_REGIONAL_PLACEMENT_RADIUS } from "./BoardGrowth";
import type {
  AcquireTileAction,
  FrontierTerritoryId,
  GameType,
  RegionalConnectionReceipt,
  TerritoryTileId,
} from "../Types";
import { getTimeFromTimeline, MINUTES_PER_MONTH } from "./DateTime";
import { HEX_NEIGHBORS } from "./HexNeighbors";
import { regionalMapViews, regionalTileCoordinates } from "./RegionalMap";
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

/**
 * Quote for extending a regional map's wiring onto one neighboring land hex. It follows the
 * Across the Valley connection rule: a fixed hookup plus a distance charge scaled by terrain,
 * paid when work starts, with construction that takes the difficulty's lead time and can queue
 * behind a tile that is itself still under construction. The regional board has one home city,
 * so distance is measured from it.
 */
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

/** One pass over the visible board; each candidate checks only its own six neighbors. */
export function regionalConnectionQuotes(
  game: GameType,
  views: readonly TerritoryTileView[] = regionalMapViews(game),
): Map<TerritoryTileId, RegionalConnectionQuote> {
  const result = new Map<TerritoryTileId, RegionalConnectionQuote>();
  if ((game.regionalConnections?.length ?? 0) >= MAX_REGIONAL_CONNECTIONS)
    return result;
  const duration = tileConnectionDuration(game.difficulty);
  const towerMinute = game.date.minute + duration;
  // When each owned hex's route is live: wired land now, a tower under construction later.
  const liveAt = new Map<string, number>();
  for (const { tile, owned, connection, damService } of views)
    if (owned && !damService)
      liveAt.set(
        `${tile.q},${tile.r}`,
        connection?.connectionMinute ?? game.date.minute,
      );
  for (const { tile, connectable } of views) {
    if (!connectable || !regionalTileCoordinates(tile.id)) continue;
    const id = tile.id as FrontierTerritoryId;
    const connectionDistance = Math.max(1, hexDistance(CITY, tile));
    const price = ordinaryTileConnectionPrice(
      game,
      game.date.minute,
      tile.terrain,
      connectionDistance,
    );
    const connectionMinute = Math.max(
      towerMinute,
      Math.min(
        ...HEX_NEIGHBORS.map(
          ([dq, dr]) => liveAt.get(`${tile.q + dq},${tile.r + dr}`) ?? Infinity,
        ),
      ),
    );
    result.set(id, {
      tileId: id,
      territoryId: id,
      price,
      benefit: "general",
      customers: 0,
      connectionDistance,
      connectionMinute,
      buildMonths: duration / MINUTES_PER_MONTH,
      purchases: [{ tileId: id, price, connectionMinute, connectionDistance }],
      // The route time moves with the clock, so only the terms the player agrees to are keyed.
      quoteKey: JSON.stringify([
        "regional-connection-v1",
        id,
        price,
        connectionDistance,
        duration,
      ]),
    });
  }
  return result;
}

export function regionalConnectionQuote(
  game: GameType,
  tileId: unknown,
): RegionalConnectionQuote | undefined {
  return typeof tileId === "string"
    ? regionalConnectionQuotes(game).get(tileId as TerritoryTileId)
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

export function validRegionalConnectionAction(
  game: GameType,
  value: unknown,
): value is AcquireTileAction {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const action = value as Partial<AcquireTileAction>;
  const quote = regionalConnectionQuote(game, action.tileId);
  return (
    Object.keys(value).length === 2 &&
    !!quote &&
    quote.quoteKey === action.quoteKey
  );
}

/** Pay for and record one connection. Returns false, changing nothing, if it cannot start. */
export function purchaseRegionalConnection(
  game: GameType,
  value: unknown,
): boolean {
  if (
    game.multiplayer ||
    (game.regionalConnections?.length ?? 0) >= MAX_REGIONAL_CONNECTIONS ||
    !validRegionalConnectionAction(game, value)
  )
    return false;
  const quote = regionalConnectionQuote(game, value.tileId)!;
  const now = getTimeFromTimeline(game.date.minute, game.timeline);
  if (!now || now.cash < quote.price) return false;
  now.cash -= quote.price;
  const receipt: RegionalConnectionReceipt = {
    tileId: quote.tileId,
    minute: game.date.minute,
    price: quote.price,
    connectionDistance: quote.connectionDistance,
    connectionMinute: quote.connectionMinute,
  };
  (game.regionalConnections ??= []).push(receipt);
  return true;
}
