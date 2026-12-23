import { MINUTES_PER_MONTH } from "./DateTime";
import type { FrontierTerritoryId } from "../Types";
import { HEX_NEIGHBORS } from "./HexNeighbors";

type Cell = { id: FrontierTerritoryId; q: number; r: number };
export type ConnectionRoute = { tileIds: FrontierTerritoryId[]; start: number };

/** Multi-source breadth-first search. Prefer the earliest live anchor on
 * equal-length paths, then stable board and hex-edge order. */
export function connectionRoutes<T extends Cell>(
  tiles: readonly T[],
  owned: ReadonlySet<string>,
  pending: ReadonlyMap<string, { connectionMinute: number }>,
  allowed: (tile: T) => boolean,
) {
  const routes = new Map<string, ConnectionRoute>();
  const ready = (tile: T) => pending.get(tile.id)?.connectionMinute ?? 0;
  const queue = tiles
    .filter((t) => owned.has(t.id))
    .sort((a, b) => ready(a) - ready(b));
  const vacant = new Map(
    tiles
      .filter((t) => !owned.has(t.id) && allowed(t))
      .map((t) => [`${t.q},${t.r}`, t]),
  );
  for (const tile of queue) {
    const parent = routes.get(tile.id);
    for (const [dq, dr] of HEX_NEIGHBORS) {
      const key = `${tile.q + dq},${tile.r + dr}`;
      const next = vacant.get(key);
      if (!next) continue;
      vacant.delete(key);
      routes.set(next.id, {
        tileIds: [...(parent?.tileIds ?? []), next.id],
        start: parent?.start ?? ready(tile),
      });
      queue.push(next);
    }
  }
  return routes;
}

/** A new job can start its first tower while the anchor is being wired.
 * Each additional tower in this order takes one full construction interval. */
export function quoteRoute<T extends { price: number }>(
  route: ConnectionRoute,
  minute: number,
  duration: number,
  priceStep: (id: FrontierTerritoryId) => T,
) {
  const first = Math.max(minute + duration, route.start);
  const purchases = route.tileIds.map((tileId, index) => ({
    ...priceStep(tileId),
    tileId,
    connectionMinute: first + index * duration,
  }));
  const destination = purchases[purchases.length - 1];
  const price = purchases.reduce((sum, p) => sum + p.price, 0);
  return {
    ...destination,
    price,
    purchases,
    buildMonths: Math.ceil(
      (destination.connectionMinute - minute) / MINUTES_PER_MONTH,
    ),
    quoteKey: JSON.stringify([route.tileIds, price, duration, route.start]),
  };
}
