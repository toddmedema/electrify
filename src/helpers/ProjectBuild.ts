import { tileConnectionDuration } from "./TerritoryConnections";
import { offshoreDistance } from "./OffshoreWind";
import { isCityTerrain } from "./CityTerrain";
import {
  type RegionalConnectionQuote,
  regionalConnectionQuote,
  regionalConnectionQuotes,
} from "./RegionalConnections";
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
import type { TerritoryTileDefinition } from "../data/TerritoryTiles";
import { tileFitsFacility } from "./TerritoryTiles";
import { getDateFromMinute, MINUTES_PER_MONTH } from "./DateTime";
import { formatWatts } from "./Format";
import { currentTick } from "./GameSelectors";
import {
  estimatedFacilityOnlineDate,
  facilityBuildYears,
  facilityConstructionReview,
} from "./FacilityConstructionReview";
import { isSoloRegionalGame } from "./SoloMapVersion";
import { projectSiteSizeIssue } from "./SiteLimitCopy";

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

export function projectTitle(
  project: Pick<ProjectSelection, "peakW" | "name">,
  withConnection = false,
) {
  return `${formatWatts(project.peakW)} ${project.name}${withConnection ? " + Connection" : ""}`;
}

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
  return storage ? STORAGE(game, size) : GENERATORS(game, size, [], []);
}

/** A quote-only projection uses the same ownership and named-site validators as the command.
 * No cash changes until the player confirms the final review. */
export function projectSiteQuote(
  game: GameType,
  project: ProjectSelection,
  tileId: TerritoryTileId,
  route?: TerritoryTileView["route"],
):
  | { reason?: string; facility?: undefined }
  | {
      facility: FacilityShoppingType;
      tile: TerritoryTileDefinition;
      owned: boolean;
      connection:
        ReturnType<typeof multiplayerClaimQuote> | RegionalConnectionQuote;
      connectionCost: number;
      reason?: undefined;
    } {
  const territorial = game.multiplayer?.territorial;
  const claim = territorial
    ? multiplayerClaimQuote(game, tileId, route)
    : undefined;
  const placementGame = claim
    ? withMultiplayerProjectClaims(game, [claim])
    : game;
  const views = territorial ? [] : regionalMapViews(game);
  const connectedSite = territorial
    ? multiplayerTerritoryTile(game, tileId)
    : regionalProjectSite(views, project, tileId);
  const regionalConnection = connectedSite
    ? undefined
    : regionalConnectionQuote(game, tileId, views);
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
  if (!territorial) {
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
      TerritoryMapTileKey | boolean | number,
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
          project.fuel === "Offshore Wind"
            ? offshoreDistance(game, tile.id)
            : conventionalHydro && tile.hydroSiteId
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
    views.flatMap(({ tile, owned, connectable, reserved, route }) => {
      if ((!owned && !connectable) || reserved) return [];
      const key = territoryMapTileKey(tile);
      const quote = projectSiteQuote(game, project, tile.id, route);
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

// Map prices are cached across ticks. New work still starts on the current tick.
function reviewedConnectionMinute(
  game: GameType,
  connection: ReadyProjectSite["connection"],
) {
  if (!connection) return undefined;
  return Math.max(
    connection.connectionMinute,
    game.date.minute +
      connection.purchases.length *
        (game.multiplayer?.buildingStartingGrid
          ? 0
          : tileConnectionDuration(game.difficulty)),
  );
}

export function projectBuildMonths(game: GameType, site: ReadyProjectSite) {
  return Math.round(
    facilityBuildYears(
      game,
      site.facility,
      site.tile.id,
      reviewedConnectionMinute(game, site.connection),
    ) * 12,
  );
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
  const connectionMinute = reviewedConnectionMinute(game, connection);
  const connects =
    connectionMinute !== undefined
      ? getDateFromMinute(connectionMinute, game.startingYear)
      : undefined;
  const online = connection
    ? estimatedFacilityOnlineDate(
        game,
        facilityBuildYears(
          game,
          quote.facility,
          quote.tile?.id,
          connectionMinute,
        ),
      )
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
    connectionMonths: Math.ceil(
      ((connectionMinute ?? game.date.minute) - game.date.minute) /
        MINUTES_PER_MONTH,
    ),
    key: JSON.stringify([connection?.quoteKey, buildKey, availableCash]),
    buildKey,
  };
}
