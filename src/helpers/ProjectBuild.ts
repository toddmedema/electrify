import {
  multiplayerBuildAvailability,
  multiplayerTerritoryTile,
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
import type { TileConnection } from "./TerritoryConnections";
import type { TerritoryTileDefinition } from "../data/TerritoryTiles";
import { currentTick } from "./GameSelectors";
import { facilityConstructionReview } from "./FacilityConstructionReview";
import { getDateFromMinute, MINUTES_PER_MONTH } from "./DateTime";

/** Only identity, options and size survive a site change; prices are always resolved again. */
export type ProjectSelection =
  | (Pick<
      GeneratorShoppingType,
      "name" | "fuel" | "peakW" | "gasCycle" | "resilience"
    > & { peakWh?: undefined })
  | (Pick<StorageShoppingType, "name" | "peakW" | "peakWh"> & {
      fuel?: undefined;
      gasCycle?: undefined;
      resilience?: undefined;
    });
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

/** A connection bought together with a project. Solo boards connect tiles separately. */
export interface ProjectConnection {
  price: number;
  connectionMinute: number;
  buildMonths: number;
  quoteKey: string;
}

/** Catalogue-only ceilings leave canonical economics and retained-facility expansion quotes intact. */
export function withTerritoryCatalogueLimits<T>(
  _game: GameType,
  options: T,
): T {
  return options;
}

/** A quote-only projection uses the same ownership and named-site validators as the command.
 * No receipt or cash change is dispatched until the player confirms the final review. */
export function projectSiteQuote(
  game: GameType,
  project: ProjectSelection,
  tileId: TerritoryTileId,
):
  | {
      reason: string;
      pendingConnection?: TileConnection;
      facility?: undefined;
    }
  | {
      facility: FacilityShoppingType;
      tile: TerritoryTileDefinition;
      owned: boolean;
      connection: ProjectConnection | undefined;
      connectionCost: number;
      reason?: undefined;
    } {
  const territorial = game.multiplayer?.territorial;
  const tile = territorial
    ? multiplayerTerritoryTile(game, tileId)
    : regionalProjectSite(regionalMapViews(game), project, tileId);
  const facility =
    tile &&
    getBuildFacilityQuote(
      game,
      project,
      undefined,
      territorial ? tileId : undefined,
    );
  if (!tile || !facility || facility.viableLocationsRemaining === 0)
    return { reason: "This technology or size is unavailable at this site." };
  if (territorial) {
    const availability = multiplayerBuildAvailability(game, facility, tileId);
    if (!availability.buildable)
      return { reason: availability.reason ?? "This site is unavailable." };
  }
  return {
    facility,
    tile,
    owned: true,
    connection: undefined,
    connectionCost: 0,
  };
}
export type ProjectSiteQuote = ReturnType<typeof projectSiteQuote>;
export type ReadyProjectSite = Extract<
  ProjectSiteQuote,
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
    const facility = getBuildFacilityQuote(game, project);
    if (!facility || facility.viableLocationsRemaining === 0)
      return new Map<TerritoryMapTileKey, ReadyProjectSite>();
    return new Map<TerritoryMapTileKey, ReadyProjectSite>(
      regionalProjectSites(views, project).map((tile) => [
        territoryMapTileKey(tile),
        {
          facility,
          tile,
          owned: true,
          connection: undefined as ProjectConnection | undefined,
          connectionCost: 0,
        },
      ]),
    );
  }
  return new Map(
    views.flatMap(({ tile, owned, connectable, reserved }) => {
      if (!owned || reserved) return [];
      const key = territoryMapTileKey(tile);
      const quote = projectSiteQuote(game, project, tile.id);
      return quote.facility && territoryMapTileKey(quote.tile) === key
        ? [[key, quote] as const]
        : [];
    }),
  );
}

/** Total capital price, before choosing cash or loan terms in the final review. */
export function projectSiteCapitalCost(quote: ReadyProjectSite): number {
  return quote.connectionCost + quote.facility.buildCost;
}

export function projectReview(
  game: GameType,
  quote: Pick<ReadyProjectSite, "facility" | "tile" | "connection">,
  financed: boolean,
  availableCash = currentTick(game)?.cash ?? 0,
) {
  const construction = facilityConstructionReview(
    game,
    quote.facility,
    financed,
    quote.tile.id,
  );
  const required =
    (quote.connection?.price ?? 0) + construction.terms.amountDue;
  const connection = quote.connection;
  const connects = connection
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
  const buildKey = connects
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
