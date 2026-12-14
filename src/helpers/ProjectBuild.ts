import { isCityTerrain } from "./CityTerrain";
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
import type { TerritoryTileDefinition } from "../data/TerritoryTiles";
import { currentTick } from "./GameSelectors";
import { facilityConstructionReview } from "./FacilityConstructionReview";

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
  return storage ? STORAGE(game, size) : GENERATORS(game, size, [], []);
}

/** A quote-only projection uses the same ownership and named-site validators as the command.
 * No cash changes until the player confirms the final review. */
export function projectSiteQuote(
  game: GameType,
  project: ProjectSelection,
  tileId: TerritoryTileId,
):
  | { reason: string; facility?: undefined }
  | {
      facility: FacilityShoppingType;
      tile: TerritoryTileDefinition;
      reason?: undefined;
    } {
  const territorial = game.multiplayer?.territorial;
  const tile = territorial
    ? multiplayerTerritoryTile(game, tileId)
    : regionalProjectSite(regionalMapViews(game), project, tileId);
  const facility =
    tile && getBuildFacilityQuote(game, project, undefined, tileId);
  if (!tile || !facility || facility.viableLocationsRemaining === 0)
    return { reason: "This technology or size is unavailable at this site." };
  if (territorial) {
    const availability = multiplayerBuildAvailability(game, facility, tileId);
    if (!availability.buildable)
      return { reason: availability.reason ?? "This site is unavailable." };
  }
  return { facility, tile };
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
    // Regional engineering prices are shared. Only the urban parcel premium varies by site.
    const quotes = new Map<boolean, FacilityShoppingType | undefined>();
    return new Map<TerritoryMapTileKey, ReadyProjectSite>(
      regionalProjectSites(views, project).flatMap((tile) => {
        const urban = isCityTerrain(tile);
        if (!quotes.has(urban))
          quotes.set(
            urban,
            getBuildFacilityQuote(game, project, undefined, tile.id),
          );
        const facility = quotes.get(urban);
        return facility && facility.viableLocationsRemaining !== 0
          ? [[territoryMapTileKey(tile), { facility, tile }] as const]
          : [];
      }),
    );
  }
  return new Map(
    views.flatMap(({ tile, owned, reserved }) => {
      if (!owned || reserved) return [];
      const key = territoryMapTileKey(tile);
      const quote = projectSiteQuote(game, project, tile.id);
      return quote.facility && territoryMapTileKey(quote.tile) === key
        ? [[key, quote] as const]
        : [];
    }),
  );
}

export function projectReview(
  game: GameType,
  quote: Pick<ReadyProjectSite, "facility" | "tile">,
  financed: boolean,
  availableCash = currentTick(game)?.cash ?? 0,
) {
  const construction = facilityConstructionReview(
    game,
    quote.facility,
    financed,
    quote.tile.id,
  );
  const required = construction.terms.amountDue;
  return {
    terms: construction.terms,
    interestRate: construction.interestRate,
    loanMonths: construction.loanMonths,
    required,
    remaining: availableCash - required,
    availableCash,
    online: construction.online,
    key: JSON.stringify([construction.key, availableCash]),
    buildKey: construction.key,
  };
}
