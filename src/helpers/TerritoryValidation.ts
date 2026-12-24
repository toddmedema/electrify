import {
  regionalConnectionTerrain,
  regionalMapViews,
  regionalTileCoordinates,
  validRegionalPlacements,
} from "./RegionalMap";
import { getHydroSite } from "../data/HydroSites";
import { MAX_REGIONAL_CONNECTIONS } from "./RegionalConnections";
import { tileConnectionDuration } from "./TerritoryConnections";
import { territoryHexDistance } from "./TerritoryTiles";
import { HEX_NEIGHBORS } from "./HexNeighbors";
import { TICK_MINUTES } from "../Constants";
import type { GameType, TerritoryTileId } from "../Types";
import { hasEconomy } from "../data/Economy";
import { authoredScenario } from "../data/Scenarios";
import { ordinaryTileConnectionPrice } from "./Territories";

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const nonnegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
const close = (a: number, b: number) =>
  Math.abs(a - b) <= Math.max(1, Math.abs(b)) * 1e-8;

const REGIONAL_RECEIPT_KEYS = [
  "tileId",
  "minute",
  "price",
  "connectionDistance",
  "connectionMinute",
];

/** Receipts are owner-recorded facts, so each must still describe a legal, priced connection. */
function validRegionalConnectionStructure(game: GameType): boolean {
  const receipts = game.regionalConnections;
  if (receipts === undefined) return true;
  if (
    !Array.isArray(receipts) ||
    !receipts.length ||
    receipts.length > MAX_REGIONAL_CONNECTIONS ||
    game.multiplayer
  )
    return false;
  const duration = tileConnectionDuration(game.difficulty);
  const seen = new Set<string>();
  const pending = new Map<string, number>();
  // The map reads the receipts to project ownership and construction schedules.
  for (const receipt of receipts) {
    if (
      !record(receipt) ||
      Object.keys(receipt).length !== REGIONAL_RECEIPT_KEYS.length ||
      !REGIONAL_RECEIPT_KEYS.every((key) => key in receipt) ||
      typeof receipt.tileId !== "string" ||
      seen.has(receipt.tileId) ||
      !Number.isSafeInteger(receipt.minute) ||
      (receipt.minute as number) < 0 ||
      (receipt.minute as number) > game.date.minute ||
      (receipt.minute as number) % TICK_MINUTES !== 0 ||
      !nonnegative(receipt.price) ||
      !Number.isSafeInteger(receipt.connectionDistance) ||
      (receipt.connectionDistance as number) < 1 ||
      !Number.isSafeInteger(receipt.connectionMinute) ||
      (receipt.connectionMinute as number) <
        (receipt.minute as number) + duration
    )
      return false;
    if (receipt.connectionMinute > receipt.minute + duration) {
      const position = regionalTileCoordinates(receipt.tileId);
      if (
        !position ||
        !HEX_NEIGHBORS.some(([dq, dr]) => {
          const previous = pending.get(
            `frontier:${position.q + dq}:${position.r + dr}`,
          );
          return (
            previous === receipt.connectionMinute ||
            previous === receipt.connectionMinute - duration
          );
        })
      )
        return false;
    }
    pending.set(receipt.tileId, receipt.connectionMinute);
    seen.add(receipt.tileId);
  }
  const tiles = new Map(
    regionalMapViews(game).map(({ tile }) => [tile.id as string, tile]),
  );
  return receipts.every(({ tileId, connectionDistance }) => {
    const tile = tiles.get(tileId);
    return (
      !!tile &&
      !tile.city &&
      regionalConnectionTerrain(tile) &&
      connectionDistance ===
        Math.max(1, territoryHexDistance({ q: 0, r: 0 }, tile))
    );
  });
}

function validRegionalConnectionPrices(game: GameType): boolean {
  const receipts = game.regionalConnections;
  if (!receipts?.length) return true;
  if (!hasEconomy()) return false;
  const tiles = new Map(
    regionalMapViews(game).map(({ tile }) => [tile.id as string, tile]),
  );
  const historical = authoredScenario(game)?.historicalGridCosts;
  return receipts.every(({ tileId, minute, price, connectionDistance }) => {
    const tile = tiles.get(tileId);
    return (
      !!tile &&
      (close(
        price,
        ordinaryTileConnectionPrice(
          game,
          minute,
          tile.terrain,
          connectionDistance,
        ),
      ) ||
        // Receipts written before historical pricing used the general price.
        (!!historical &&
          (game.scoreVersionAtStart ?? 2) < historical.sinceScoreVersion &&
          close(
            price,
            ordinaryTileConnectionPrice(
              { seed: game.seed, startingYear: game.startingYear },
              minute,
              tile.terrain,
              connectionDistance,
            ),
          )))
    );
  });
}

/** A cold save can validate receipt structure before the dated economy is ready. */
export function validTerritoryPurchasePrices(game: GameType): boolean {
  return validRegionalConnectionPrices(game);
}

function validRetiredRegionalDams(game: GameType): boolean {
  const dams = game.retiredRegionalDams;
  if (dams === undefined) return true;
  if (
    !Array.isArray(dams) ||
    game.multiplayer?.territorial ||
    !Array.isArray(game.commissionedHydroSiteIds)
  )
    return false;
  const sites = new Set<string>();
  const occupied = new Map(
    game.facilities.map((facility) => [
      facility?.hydroSiteId,
      facility?.tileId,
    ]),
  );
  const plots = new Set<TerritoryTileId>();
  return dams.every((dam) => {
    if (
      !record(dam) ||
      Object.keys(dam).length !== 2 ||
      typeof dam.siteId !== "string" ||
      !game.commissionedHydroSiteIds.includes(dam.siteId) ||
      !getHydroSite(dam.siteId) ||
      !regionalTileCoordinates(dam.tileId) ||
      sites.has(dam.siteId) ||
      (occupied.has(dam.siteId) && occupied.get(dam.siteId) !== dam.tileId) ||
      plots.has(dam.tileId)
    )
      return false;
    sites.add(dam.siteId);
    plots.add(dam.tileId);
    return true;
  });
}

/** Every solo board is the regional board; its receipts and placements must still hold. */
export function validTerritoryNetwork(
  game: GameType,
  projectedCoop = false,
): boolean {
  // Paid corridors can outlast a dam. A flooded dry plot has no geographic lake to validate.
  if (!validRetiredRegionalDams(game)) return false;
  return (
    !("territoryNetwork" in game) &&
    validRegionalConnectionStructure(game) &&
    (!hasEconomy() || validRegionalConnectionPrices(game)) &&
    game.facilities.every(
      (facility) =>
        facility.territoryId === undefined ||
        facility.territoryId === "champlain",
    ) &&
    validRegionalPlacements(game, projectedCoop) &&
    game.timeline.every((tick) => tick.territories === undefined)
  );
}
