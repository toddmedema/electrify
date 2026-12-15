import { isCityTerrain } from "./CityTerrain";
import { regionalConnectionQuotes } from "./RegionalConnections";
import {
  multiplayerBuildAvailability,
  multiplayerClaimQuote,
  multiplayerTerritoryTile,
  withMultiplayerProjectClaims,
} from "./MultiplayerTerritory";
import {
  regionalMapViews,
  regionalProjectSite,
  regionalProjectSites,
} from "./RegionalMap";
import {
  territoryMapTileKey,
  type TerritoryTileView,
  type TerritoryMapTileKey,
} from "./TerritoryMapState";
import { GENERATORS, getBuildFacilityQuote, STORAGE } from "../data/Facilities";
import type {
  FacilityShoppingType,
  GeneratorShoppingType,
  StorageShoppingType,
  GameType,
  TerritoryTileId,
} from "../Types";
import { isStorage } from "../Types";
import { isSoloRegionalGame } from "./ExpansionContext";
import {
  tilePurchaseQuote,
  tilePurchaseQuotes,
  territoryBuildAvailability,
} from "./Territories";
import {
  getTerritoryTile,
  ownsTerritoryTile,
  tileFitsFacility,
  territoryTileInventory,
  getTerritoryTiles,
  hasTerritoryNetwork,
  territoryTilePowerLimit,
  tileSupportsFacilityTechnology,
} from "./TerritoryTiles";
import {
  pendingTileConnections,
  tileConnectionStatus,
} from "./TerritoryConnections";
import { currentTick } from "./GameSelectors";
import { facilityConstructionReview } from "./FacilityConstructionReview";
import { projectSiteSizeIssue } from "./SiteLimitCopy";
import { getDateFromMinute, MINUTES_PER_MONTH } from "./DateTime";

/** Only identity, options and size survive a site change; prices are always resolved again. */
export type ProjectSelection = Pick<FacilityShoppingType, "hydroSiteId"> &
  (
    | (Pick<
        GeneratorShoppingType,
        "name" | "fuel" | "peakW" | "gasCycle" | "resilience"
      > & { peakWh?: undefined })
    | (Pick<StorageShoppingType, "name" | "peakW" | "peakWh"> & {
        fuel?: undefined;
        gasCycle?: undefined;
        resilience?: undefined;
      })
  );
export const selectProject = (
  facility: FacilityShoppingType,
): ProjectSelection =>
  isStorage(facility)
    ? { name: facility.name, peakW: facility.peakW, peakWh: facility.peakWh }
    : {
        name: facility.name,
        fuel: facility.fuel,
        peakW: facility.peakW,
        gasCycle: facility.gasCycle,
        resilience: facility.resilience,
      };

export function projectCatalogue(
  game: GameType,
  size: number,
  storage: boolean,
): FacilityShoppingType[] {
  const options = storage
    ? STORAGE(game, size)
    : GENERATORS(game, size, [], []);
  return withTerritoryCatalogueLimits(game, options);
}

/** Catalogue-only ceilings leave canonical economics and retained-facility expansion quotes intact. */
export function withTerritoryCatalogueLimits(
  game: GameType,
  options: GeneratorShoppingType[],
): GeneratorShoppingType[];
export function withTerritoryCatalogueLimits(
  game: GameType,
  options: StorageShoppingType[],
): StorageShoppingType[];
export function withTerritoryCatalogueLimits(
  game: GameType,
  options: FacilityShoppingType[],
): FacilityShoppingType[];
export function withTerritoryCatalogueLimits(
  game: GameType,
  options: FacilityShoppingType[],
): FacilityShoppingType[] {
  if (!hasTerritoryNetwork(game)) return options;
  const tiles = getTerritoryTiles(game);
  return options.map((facility) => {
    // A technology preview must offer a size that can fit a map tile. A selected site's
    // quote applies its own (possibly lower) allowance, ownership and vacancy afterward.
    const maxPowerW = Math.max(
      0,
      ...tiles
        .filter((tile) => tileSupportsFacilityTechnology(tile, facility))
        .map((tile) => territoryTilePowerLimit(tile, facility)),
    );
    return isStorage(facility)
      ? {
          ...facility,
          maxPeakWh: Math.min(
            facility.maxPeakWh,
            (maxPowerW * facility.peakWh) / facility.peakW,
          ),
        }
      : {
          ...facility,
          // The ordinary catalogue only knows owned hydro sites. Planning can connect a new site.
          maxPeakW:
            facility.fuel === "Hydro"
              ? maxPowerW
              : Math.min(facility.maxPeakW, maxPowerW),
        };
  });
}

/** Price the proposed facility as if its connection were already available. */
export function withProjectSiteOwnership(
  game: GameType,
  { tileId, price }: { tileId: TerritoryTileId; price: number },
): GameType {
  return {
    ...game,
    territoryNetwork: {
      ...game.territoryNetwork!,
      tilePurchases: [
        ...(game.territoryNetwork?.tilePurchases ?? []),
        { tileId, minute: game.date.minute, price },
      ],
    },
  };
}

/** A quote-only projection uses the same ownership and named-site validators as the command.
 * No receipt or cash change is dispatched until the player confirms the final review. */
export function projectSiteQuote(
  game: GameType,
  project: ProjectSelection,
  tileId: TerritoryTileId,
  connections?: ReturnType<typeof tilePurchaseQuotes>,
) {
  if (!hasTerritoryNetwork(game)) {
    const territorial = game.multiplayer?.territorial;
    const claim = territorial ? multiplayerClaimQuote(game, tileId) : undefined;
    const placementGame = claim
      ? withMultiplayerProjectClaims(game, [claim])
      : game;
    const views = territorial ? [] : regionalMapViews(game);
    const connectedSite = territorial
      ? multiplayerTerritoryTile(game, tileId)
      : regionalProjectSite(views, project, tileId);
    const regionalConnection = connectedSite
      ? undefined
      : regionalConnectionQuotes(game, views).get(tileId);
    const tile =
      connectedSite ??
      (regionalConnection && regionalProjectSite(views, project, tileId, true));
    if (territorial && tile && !tileFitsFacility(tile, project))
      return {
        reason:
          projectSiteSizeIssue(tile, project) ??
          "This technology cannot be built on this tile.",
      };
    const facility =
      tile && getBuildFacilityQuote(placementGame, project, undefined, tileId);
    if (!tile || !facility || facility.viableLocationsRemaining === 0)
      return {
        reason:
          (tile && projectSiteSizeIssue(tile, project)) ||
          "This technology or size is unavailable at this site.",
      };
    if (territorial) {
      const availability = multiplayerBuildAvailability(
        placementGame,
        facility,
        tileId,
      );
      if (!availability.buildable) return { reason: availability.reason };
    }
    const connection = claim ?? regionalConnection;
    return {
      facility,
      tile,
      owned: !connection,
      connection,
      connectionCost: connection?.price ?? 0,
    };
  }
  const tile = getTerritoryTile(tileId);
  if (!tile) return { reason: "Choose a discovered site." };
  if (
    !tileFitsFacility(tile, project) ||
    !territoryTileInventory(game, tileId).remaining
  )
    return {
      reason:
        project.fuel === "Hydro" && project.peakWh === undefined
          ? (projectSiteSizeIssue(tile, project) ?? "No sites available")
          : "No sites available",
    };
  const pending = pendingTileConnections(game).get(tileId);
  if (pending)
    return {
      pendingConnection: pending,
      reason: tileConnectionStatus(pending, game),
    };
  const owned = ownsTerritoryTile(game, tile);
  const connection = owned
    ? undefined
    : connections
      ? connections.get(tileId)
      : tilePurchaseQuote(game, tileId);
  if (!owned && !connection)
    return {
      reason: "Connect an adjacent site first, or choose a highlighted site.",
    };
  const projected = connection
    ? withProjectSiteOwnership(game, connection)
    : game;
  const facility = getBuildFacilityQuote(
    projected,
    project,
    tile.territoryId,
    tileId,
  );
  if (!facility)
    return {
      reason:
        projectSiteSizeIssue(tile, project) ??
        "This technology or size is unavailable at this site.",
    };
  const availability = territoryBuildAvailability(
    projected,
    facility,
    tile.territoryId,
    tileId,
  );
  if (!availability.buildable)
    return { reason: availability.reason ?? "This site is unavailable." };
  return {
    facility,
    tile,
    owned,
    connection,
    connectionCost: connection?.price ?? 0,
  };
}
export type ProjectSiteQuote = ReturnType<typeof projectSiteQuote>;
export type ReadyProjectSite = Extract<
  ProjectSiteQuote,
  { facility: FacilityShoppingType }
>;

/** Quote a named Hydro project away from the visible map with no connection purchase. */
export function regionalHydroProjectQuote(
  game: GameType,
  project: ProjectSelection,
  hydroSiteId: string,
) {
  const facility = getBuildFacilityQuote(game, { ...project, hydroSiteId });
  if (!facility)
    return { reason: "This technology or size is unavailable at this site." };
  return {
    facility,
    tile: undefined,
    owned: true,
    connection: undefined,
    connectionCost: 0,
  };
}

export type ReadyRegionalHydroProject = Extract<
  ReturnType<typeof regionalHydroProjectQuote>,
  { facility: FacilityShoppingType }
>;

/** Price the displayed sites for all map modes using their authoritative placement rules. */
export function projectMapSites(
  game: GameType,
  project: ProjectSelection,
  views: readonly TerritoryTileView[],
) {
  const territorial = !!game.multiplayer?.territorial;
  const network = hasTerritoryNetwork(game);
  const regional = !territorial && !network;
  const connections = network ? tilePurchaseQuotes(game, views) : undefined;
  if (regional) {
    const conventionalHydro =
      project.fuel === "Hydro" && project.peakWh === undefined;
    if (conventionalHydro && isSoloRegionalGame(game)) {
      // Each named site is quoted on its own cap. A small site must not
      // blank the price of a larger one, or paint a price where it cannot fit.
      return new Map<TerritoryMapTileKey, ReadyProjectSite>(
        regionalProjectSites(views, project).flatMap((tile) => {
          if (!(project.peakW <= tile.maxPeakW)) return [];
          const facility = getBuildFacilityQuote(
            game,
            project,
            undefined,
            tile.id,
          );
          return facility && facility.viableLocationsRemaining !== 0
            ? [
                [
                  territoryMapTileKey(tile),
                  {
                    facility,
                    tile,
                    owned: true,
                    connection: undefined,
                    connectionCost: 0,
                  },
                ],
              ]
            : [];
        }),
      );
    }
    // Ordinary regional sites share an engineering price and vary by urban land cost.
    // Named dams on older shared maps can also have different capacity limits.
    const quotes = new Map<
      TerritoryMapTileKey | boolean,
      FacilityShoppingType | undefined
    >();
    const connected = new Set(
      regionalProjectSites(views, project).map(({ id }) => id),
    );
    const regionalConnections = regionalConnectionQuotes(game, views);
    return new Map<TerritoryMapTileKey, ReadyProjectSite>(
      regionalProjectSites(views, project, true).flatMap((tile) => {
        const connection = connected.has(tile.id)
          ? undefined
          : regionalConnections.get(tile.id);
        if (!connected.has(tile.id) && !connection) return [];
        const key =
          conventionalHydro && tile.hydroSiteId
            ? territoryMapTileKey(tile)
            : isCityTerrain(tile);
        if (!quotes.has(key))
          quotes.set(
            key,
            getBuildFacilityQuote(game, project, undefined, tile.id),
          );
        const facility = quotes.get(key);
        return facility && facility.viableLocationsRemaining !== 0
          ? [
              [
                territoryMapTileKey(tile),
                {
                  facility,
                  tile,
                  owned: !connection,
                  connection,
                  connectionCost: connection?.price ?? 0,
                },
              ],
            ]
          : [];
      }),
    );
  }
  return new Map(
    views.flatMap(({ tile, owned, connectable, reserved }) => {
      if ((!owned && !connectable) || (territorial && reserved)) return [];
      const key = territoryMapTileKey(tile);
      const quote = projectSiteQuote(game, project, tile.id, connections);
      return quote.facility && territoryMapTileKey(quote.tile) === key
        ? [[key, quote] as const]
        : [];
    }),
  );
}

/** Total capital price, before choosing cash or loan terms in the final review. */
export function projectSiteCapitalCost(
  quote: ReadyProjectSite | ReadyRegionalHydroProject,
): number {
  return quote.connectionCost + quote.facility.buildCost;
}

export function projectReview(
  game: GameType,
  quote: Pick<
    ReadyProjectSite | ReadyRegionalHydroProject,
    "facility" | "tile" | "connection"
  >,
  financed: boolean,
  availableCash = currentTick(game)?.cash ?? 0,
) {
  const construction = facilityConstructionReview(
    game,
    quote.facility,
    financed,
    quote.tile?.id,
  );
  const required =
    (quote.connection?.price ?? 0) + construction.terms.amountDue;
  const connection = quote.connection;
  const connects =
    connection && "connectionMinute" in connection
      ? getDateFromMinute(
          Math.max(
            connection.connectionMinute,
            game.date.minute + connection.buildMonths * MINUTES_PER_MONTH,
          ),
          game.startingYear,
        )
      : undefined;
  const online =
    connects && connects.minute > construction.online.minute
      ? connects
      : construction.online;
  const buildKey =
    connects && !game.multiplayer?.territorial
      ? JSON.stringify([construction.key, connects.year, connects.month])
      : construction.key;
  return {
    terms: construction.terms,
    interestRate: construction.interestRate,
    loanMonths: construction.loanMonths,
    required,
    remaining: availableCash - required,
    availableCash,
    online,
    connects,
    key: JSON.stringify([connection?.quoteKey, buildKey, availableCash]),
    buildKey,
  };
}
