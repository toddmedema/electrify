import { regionalMapViews, validRegionalPlacements } from "./RegionalMap";
import { MAX_REGIONAL_CONNECTIONS } from "./RegionalConnections";
import {
  pendingTileConnections,
  tileConnectionDuration,
} from "./TerritoryConnections";
import {
  getTerritoryTile,
  tileFitsFacility,
  isRetainedEnhancedGeothermalSite,
  ownsTerritoryTile,
  ownedTerritoryTiles,
  createTileConnectionSchedule,
  territoryVisibilityDistance,
  territoryHexDistance,
  isAdjacentToOwnedTerritoryTile,
  isRetainedLakeOffshoreFacility,
  isGeneralBuildingLand,
} from "./TerritoryTiles";
import { TICK_MINUTES } from "../Constants";
import type { GameType, TerritoryTileId } from "../Types";
import {
  isValleyBoardTile,
  type TerritoryTileDefinition,
} from "../data/TerritoryTiles";
import {
  isTerritoryId,
  isLandTerritoryId,
  LAND_TERRITORIES,
} from "../data/Territories";
import { UTILITY_AREAS } from "../data/UtilityExpansion";
import { hasEconomy } from "../data/Economy";
import { isTutorialMapGame, isUtilityExpansionGame } from "./ExpansionContext";
import { hasCompactTutorialMap } from "../data/TutorialMap";
import {
  facilityTerritoryId,
  ownedTerritories,
  landPrice,
  tilePrice,
  isOrdinaryTileConnection,
  ordinaryTileConnectionPrice,
} from "./Territories";

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const nonnegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
const close = (a: number, b: number) =>
  Math.abs(a - b) <= Math.max(1, Math.abs(b)) * 1e-8;
const tickFields = [
  "demandW",
  "supplyW",
  "generationW",
  "storageChargeW",
  "storageDischargeW",
  "importedW",
  "exportedW",
  "unservedW",
  "curtailedW",
] as const;

/** Only the whole-world parser supplies peer claims already admitted in chronological order. */
export type TerritoryPurchaseContext = ReadonlyMap<
  TerritoryTileId,
  readonly TerritoryTileDefinition[]
>;

/** Rebuild a receipt's own anchors without granting later purchases, PPAs or acquisitions. */
export function territoryGameAtPurchase(
  game: GameType,
  minute: number,
  tilePurchases: NonNullable<GameType["territoryNetwork"]>["tilePurchases"],
): GameType {
  return {
    ...game,
    date: { ...game.date, minute },
    multiplayer: undefined,
    territoryNetwork: game.territoryNetwork
      ? {
          ...game.territoryNetwork,
          landPurchases: game.territoryNetwork.landPurchases.filter(
            (entry) => entry.minute <= minute,
          ),
          tilePurchases,
        }
      : undefined,
    utilityExpansion: game.utilityExpansion
      ? {
          ...game.utilityExpansion,
          acquisitions: game.utilityExpansion.acquisitions.filter(
            (entry) => entry.minute <= minute,
          ),
        }
      : undefined,
    transmission: game.transmission
      ? {
          ...game.transmission,
          acceptedAgreements: game.transmission.acceptedAgreements?.filter(
            (entry) => entry.acceptedMinute <= minute,
          ),
        }
      : undefined,
  };
}

function validConnectionDistance(
  game: GameType,
  tile: TerritoryTileDefinition,
  distance: number,
): boolean {
  // Regional acquisitions have a separate ledger. At the same minute they may
  // have happened before or after this tile purchase. Local city purchases are
  // already ordered by the tile ledger.
  const sameMinute =
    game.utilityExpansion?.acquisitions
      .filter(({ minute }) => minute === game.date.minute)
      .map(({ targetId }): TerritoryTileId => `${targetId}:city`) ?? [];
  const pending = pendingTileConnections(game);
  const distances = new Map(
    ownedTerritoryTiles(game)
      .filter(({ id, city }) => city && !pending.has(id))
      .map((city) => [city.id, territoryHexDistance(tile, city)]),
  );
  let nearest = Infinity;
  for (const [id, hexes] of distances)
    if (!sameMinute.includes(id)) nearest = Math.min(nearest, hexes);
  if (distance === nearest) return true;
  for (const id of sameMinute) {
    nearest = Math.min(nearest, distances.get(id) ?? Infinity);
    if (distance === nearest) return true;
  }
  return false;
}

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
      tile.terrain !== "river" &&
      tile.terrain !== "lake" &&
      tile.terrain !== "ocean" &&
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
  return receipts.every(({ tileId, minute, price, connectionDistance }) => {
    const tile = tiles.get(tileId);
    return (
      !!tile &&
      close(
        price,
        ordinaryTileConnectionPrice(
          game,
          minute,
          tile.terrain,
          connectionDistance,
        ),
      )
    );
  });
}

/** A cold save can validate receipt structure before the dated economy is ready. */
export function validTerritoryPurchasePrices(game: GameType): boolean {
  if (!validRegionalConnectionPrices(game)) return false;
  const state = game.territoryNetwork;
  if (
    !state ||
    (!state.tilePurchases?.length &&
      state.landPurchases.every(({ legacy }) => legacy === true))
  )
    return true;
  const receipts = state.tilePurchases ?? [];
  return (
    hasEconomy() &&
    state.landPurchases.every(
      ({ legacy, price, minute, territoryId }) =>
        legacy === true || close(price, landPrice(game, minute, territoryId)),
    ) &&
    receipts.every(({ price, minute, tileId, connectionDistance }, index) => {
      if (connectionDistance === undefined)
        return close(price, tilePrice(game, minute, tileId));
      const tile = getTerritoryTile(tileId, game);
      return (
        !!tile &&
        validConnectionDistance(
          territoryGameAtPurchase(game, minute, receipts.slice(0, index)),
          tile,
          connectionDistance,
        ) &&
        close(
          price,
          ordinaryTileConnectionPrice(
            game,
            minute,
            tile.terrain,
            connectionDistance,
          ),
        )
      );
    })
  );
}

/** Derived balances may be absent in historical frames; they are never migration inputs. */
export function validTerritoryNetwork(
  game: GameType,
  peers?: TerritoryPurchaseContext,
): boolean {
  if (
    game.regionalMapVersion !== undefined &&
    (game.regionalMapVersion !== 3 || game.multiplayer)
  )
    return false;
  if (!isUtilityExpansionGame(game) && !isTutorialMapGame(game)) {
    return (
      game.territoryNetwork === undefined &&
      validRegionalConnectionStructure(game) &&
      (!hasEconomy() || validRegionalConnectionPrices(game)) &&
      game.facilities.every(
        (facility) =>
          facility.territoryId === undefined ||
          facility.territoryId === "champlain",
      ) &&
      validRegionalPlacements(game) &&
      game.timeline.every((tick) => tick.territories === undefined)
    );
  }
  if (
    game.regionalConnections !== undefined ||
    game.regionalMapVersion !== undefined ||
    !record(game.territoryNetwork) ||
    game.territoryNetwork.version !== 3 ||
    Object.keys(game.territoryNetwork).some(
      (key) =>
        ![
          "version",
          "tutorialStarter",
          "landPurchases",
          "legacyConnections",
          "tilePurchases",
          "legacyTiles",
          "legacyLakeOffshore",
        ].includes(key),
    )
  )
    return false;
  const state = game.territoryNetwork;
  if (
    (state.tutorialStarter !== undefined &&
      (state.tutorialStarter !== true ||
        !isTutorialMapGame(game) ||
        !hasCompactTutorialMap(game.scenarioId))) ||
    !Array.isArray(state.legacyTiles) ||
    !Array.isArray(state.tilePurchases) ||
    !Array.isArray(state.landPurchases) ||
    state.landPurchases.length > LAND_TERRITORIES.length ||
    !Array.isArray(state.legacyConnections) ||
    state.legacyConnections.length > 16
  )
    return false;
  if (
    new Set(state.landPurchases.map((receipt) => receipt?.territoryId)).size !==
    state.landPurchases.length
  )
    return false;
  for (const receipt of state.landPurchases) {
    if (
      !record(receipt) ||
      !LAND_TERRITORIES.some(({ id }) => id === receipt.territoryId) ||
      !Number.isSafeInteger(receipt.minute) ||
      receipt.minute < 0 ||
      receipt.minute > game.date.minute ||
      receipt.minute % TICK_MINUTES !== 0 ||
      !nonnegative(receipt.price)
    )
      return false;
    if (receipt.legacy === true) {
      const line = state.legacyConnections.find(
        (line) => line.corridorId === "vt-champlain-uplands",
      );
      if (
        receipt.territoryId !== "green-uplands" ||
        !line ||
        line.minuteCreated !== receipt.minute ||
        line.buildCost !== receipt.price ||
        Object.keys(receipt).length !== 4
      )
        return false;
    } else if (
      receipt.legacy !== undefined ||
      Object.keys(receipt).length !== 3
    )
      return false;
  }
  const legacyIds = new Set<string>();
  for (const [index, tile] of (state.legacyTiles ?? []).entries()) {
    const suffix =
      typeof tile?.id === "string" ? tile.id.split(":legacy-")[1] : undefined;
    const identity = Number(suffix);
    if (
      !record(tile) ||
      ![
        "id",
        "territoryId",
        "q",
        "r",
        "terrain",
        "siteKind",
        "maxPeakW",
        "hydroSiteId",
      ].every((key) => key in tile || key === "hydroSiteId") ||
      Object.keys(tile).some(
        (key) =>
          ![
            "id",
            "territoryId",
            "q",
            "r",
            "terrain",
            "siteKind",
            "maxPeakW",
            "hydroSiteId",
          ].includes(key),
      ) ||
      ![
        "champlain",
        "valley-electric",
        "ridge-electric",
        "green-uplands",
      ].includes(tile.territoryId) ||
      !Number.isSafeInteger(identity) ||
      identity < 0 ||
      suffix !== String(identity) ||
      tile.id !== `${tile.territoryId}:legacy-${identity}` ||
      legacyIds.has(tile.id) ||
      tile.q !== 6 + (index % 4) ||
      tile.r !== -4 + Math.floor(index / 4) ||
      !["industrial", "wind", "open-land", "hydro", "geothermal"].includes(
        tile.siteKind,
      ) ||
      !["plains", "lake", "mountain"].includes(tile.terrain) ||
      !Number.isFinite(tile.maxPeakW) ||
      tile.maxPeakW <= 0 ||
      (tile.hydroSiteId !== undefined &&
        (typeof tile.hydroSiteId !== "string" || !tile.hydroSiteId))
    )
      return false;
    legacyIds.add(tile.id);
  }
  const purchased = new Set<string>();
  for (const receipt of state.tilePurchases ?? []) {
    const tile = getTerritoryTile(receipt?.tileId, game);
    if (
      !record(receipt) ||
      !tile ||
      !isLandTerritoryId(tile.territoryId) ||
      purchased.has(tile.id) ||
      state.landPurchases.some(
        ({ territoryId }) => territoryId === tile.territoryId,
      ) ||
      !Number.isSafeInteger(receipt.minute) ||
      receipt.minute < 0 ||
      receipt.minute > game.date.minute ||
      receipt.minute % TICK_MINUTES !== 0 ||
      !nonnegative(receipt.price)
    )
      return false;
    const { legacy, connectionDistance, connectionMinute } = receipt;
    if (
      (legacy !== undefined && legacy !== true) ||
      (connectionDistance !== undefined &&
        (legacy === true ||
          !Number.isSafeInteger(connectionDistance) ||
          connectionDistance < 1 ||
          !isValleyBoardTile(tile.id) ||
          !isOrdinaryTileConnection(tile))) ||
      (connectionMinute !== undefined &&
        (legacy === true || !Number.isSafeInteger(connectionMinute))) ||
      Object.keys(receipt).length !==
        3 +
          Number(legacy === true || connectionDistance !== undefined) +
          Number(connectionMinute !== undefined)
    )
      return false;
    const earlier = (state.tilePurchases ?? []).slice(0, purchased.size);
    const historical = territoryGameAtPurchase(game, receipt.minute, earlier);
    if (
      earlier.some((entry) => entry.minute > receipt.minute) ||
      (connectionMinute !== undefined &&
        connectionMinute !==
          createTileConnectionSchedule(
            historical,
            ownedTerritoryTiles(historical),
          )(tile)) ||
      (receipt.legacy === true
        ? territoryVisibilityDistance(historical, tile) === undefined &&
          !peers
            ?.get(tile.id)
            ?.some((anchor) => territoryHexDistance(anchor, tile) <= 3)
        : !isAdjacentToOwnedTerritoryTile(historical, tile))
    )
      return false;
    purchased.add(tile.id);
  }
  if (hasEconomy() && !validTerritoryPurchasePrices(game)) return false;
  if (
    state.legacyConnections.some(
      (line) => line.corridorId === "vt-champlain-uplands",
    ) !== state.landPurchases.some((receipt) => receipt.legacy === true)
  )
    return false;
  const owned = ownedTerritories(game);
  const placements = new Set<string>();
  if (
    state.legacyLakeOffshore !== undefined &&
    (!Array.isArray(state.legacyLakeOffshore) ||
      new Set(state.legacyLakeOffshore.map((entry) => entry?.facilityId))
        .size !== state.legacyLakeOffshore.length ||
      state.legacyLakeOffshore.some((entry) => {
        const tile = getTerritoryTile(entry?.tileId, game);
        const plant = game.facilities.find(
          ({ id }) => id === entry?.facilityId,
        );
        return (
          !record(entry) ||
          Object.keys(entry).length !== 2 ||
          !Number.isSafeInteger(entry.facilityId) ||
          entry.facilityId < 0 ||
          !tile ||
          tile.terrain !== "lake" ||
          tile.siteKind !== "wind" ||
          !(tile.id === "champlain:site-14" || tile.id.includes(":legacy-")) ||
          (!!plant &&
            (plant.tileId !== entry.tileId || plant.fuel !== "Offshore Wind"))
        );
      }))
  )
    return false;
  if (
    game.facilities.some((facility) => {
      if (
        typeof facility.tileId !== "string" ||
        placements.has(facility.tileId)
      )
        return true;
      const tile = getTerritoryTile(facility.tileId, game);
      if (
        !tile ||
        tile.territoryId !== facilityTerritoryId(facility) ||
        (state.tutorialStarter && !ownsTerritoryTile(game, tile)) ||
        (!tileFitsFacility(
          tile,
          facility,
          isGeneralBuildingLand(tile) ||
            isRetainedEnhancedGeothermalSite(tile, facility) ||
            !isLandTerritoryId(tile.territoryId) ||
            !!state.landPurchases.some(
              ({ territoryId }) => territoryId === tile.territoryId,
            ),
        ) &&
          !isRetainedLakeOffshoreFacility(game, facility))
      )
        return true;
      placements.add(tile.id);
      return false;
    })
  )
    return false;
  if (
    game.facilities.some((facility) => {
      if (
        facility.territoryId !== undefined &&
        !isTerritoryId(facility.territoryId)
      )
        return true;
      const id = facilityTerritoryId(facility);
      if (isLandTerritoryId(id)) {
        const tile = getTerritoryTile(facility.tileId, game);
        const retained = state.landPurchases.find(
          (receipt) => receipt.territoryId === id,
        );
        const purchase =
          retained ??
          state.tilePurchases?.find(
            (receipt) => receipt.tileId === facility.tileId,
          );
        if (!tile || !ownsTerritoryTile(game, tile) || !purchase) return true;
        if (facility.minuteCreated < purchase.minute) return true;
        const connects =
          "connectionMinute" in purchase
            ? purchase.connectionMinute
            : undefined;
        if (connects !== undefined && facility.minuteCreated < connects) {
          // A bundled facility starts with the line and cannot operate until it energizes.
          if (facility.minuteCreated !== purchase.minute) return true;
          if (facility.minuteOperational !== undefined) {
            if (
              facility.minuteOperational < connects ||
              facility.minuteOperational > game.date.minute
            )
              return true;
          } else if (
            !(facility.yearsToBuildLeft > 0) ||
            facility.currentW !== 0
          ) {
            return true;
          }
        }
      }
      const provenance = Object.values(UTILITY_AREAS).find((area) =>
        area.facilities.some(
          ({ assetId }) => assetId === facility.startingAssetId,
        ),
      );
      return (
        (!isLandTerritoryId(id) && !owned.includes(id)) ||
        (!!provenance && provenance.id !== id)
      );
    })
  )
    return false;
  return game.timeline.every((tick) => {
    if (tick.territories === undefined) return true;
    if (!record(tick.territories) || Object.keys(tick.territories).length === 0)
      return false;
    let demandW = 0;
    let supplyW = 0;
    let importedW = 0;
    let exportedW = 0;
    for (const [id, balance] of Object.entries(tick.territories)) {
      if (
        !isTerritoryId(id) ||
        !record(balance) ||
        Object.keys(balance).length !== tickFields.length ||
        !tickFields.every((field) => nonnegative(balance[field])) ||
        balance.supplyW > balance.demandW + 0.01 ||
        !close(
          balance.unservedW,
          Math.max(0, balance.demandW - balance.supplyW),
        ) ||
        (id === "green-uplands" && balance.demandW !== 0)
      )
        return false;
      demandW += balance.demandW;
      supplyW += balance.supplyW;
      importedW += balance.importedW;
      exportedW += balance.exportedW;
    }
    return (
      close(demandW, tick.demandW) &&
      close(supplyW, tick.supplyW) &&
      close(importedW, tick.importedW ?? 0) &&
      close(exportedW, tick.exportedW ?? 0)
    );
  });
}
