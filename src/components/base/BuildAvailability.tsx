import * as React from "react";
import { TableCell, TableRow } from "@mui/material";
import { getViableLocationCount } from "../../data/FacilitySites";
import { getHydroAvailability } from "../../data/HydroSites";
import { isStorage } from "../../Types";
import {
  buildSliderBounds,
  type BuildSliderBounds,
} from "../../helpers/BuildSizing";
import type {
  FacilityShoppingType,
  GameType,
  TerritoryTileId,
  LocationType,
} from "../../Types";

import { regionalConnectionQuotes } from "../../helpers/RegionalConnections";
import {
  multiplayerTerritoryTile,
  multiplayerBuildAvailability,
  multiplayerAdjacentClaimQuotes,
  multiplayerClaimQuote,
  withMultiplayerProjectClaims,
} from "../../helpers/MultiplayerTerritory";
import {
  regionalTile,
  regionalMapViews,
  regionalProjectSite,
} from "../../helpers/RegionalMap";

export function oceanBuildSite(game: GameType, id?: TerritoryTileId) {
  return (
    !!id &&
    (game.multiplayer?.territorial
      ? multiplayerTerritoryTile(game, id)
      : regionalTile(game, id)
    )?.terrain === "ocean"
  );
}

/** A site-bound project may only plan with the rights it can buy on that tile. */
export function projectCatalogueGame(game: GameType, tileId?: TerritoryTileId) {
  if (!game.multiplayer?.territorial) return game;
  if (tileId === undefined)
    return withMultiplayerProjectClaims(
      game,
      multiplayerAdjacentClaimQuotes(game),
    );
  const claim = multiplayerClaimQuote(game, tileId);
  return claim ? withMultiplayerProjectClaims(game, [claim]) : game;
}

// Regional land uses technology limits. Co-op plots also cap power by terrain.
export function catalogueSiteAvailability(
  game: GameType,
  tileId?: TerritoryTileId,
) {
  const regional =
    tileId !== undefined && !game.multiplayer?.territorial
      ? regionalMapViews(game)
      : undefined;
  // Connect & build can review an unowned site only with a current connection quote.
  const canConnect =
    regional &&
    tileId !== undefined &&
    regionalConnectionQuotes(game, regional).has(tileId);
  return (
    facility: FacilityShoppingType,
  ): ReturnType<typeof multiplayerBuildAvailability> | undefined => {
    if (game.multiplayer?.territorial)
      return multiplayerBuildAvailability(game, facility, tileId);
    if (
      regional &&
      tileId !== undefined &&
      !regionalProjectSite(regional, facility, tileId, canConnect)
    ) {
      return {
        buildable: false,
        reason: "Not buildable on this tile",
        maxPeakW: 0,
        remaining: 0,
        total: 0,
      };
    }
  };
}

/** Terrain limits power. Convert it to energy using each storage technology's duration. */
export function catalogueSlider(
  options: readonly FacilityShoppingType[],
  siteAvailability: ReturnType<typeof catalogueSiteAvailability>,
  bounds: BuildSliderBounds,
  demandW?: number,
) {
  return buildSliderBounds(
    bounds,
    demandW,
    options.map((item) => {
      const siteW = siteAvailability(item)?.maxPeakW ?? Infinity;
      return {
        available: item.available,
        viableLocationsRemaining: item.viableLocationsRemaining,
        maxSize: isStorage(item)
          ? Math.min(item.maxPeakWh, siteW * (item.peakWh / item.peakW))
          : Math.min(item.maxPeakW, siteW),
      };
    }),
  );
}

interface BuildAvailability {
  buildable: boolean;
  secondaryText: React.ReactNode;
  /** The requested size is too large, so the card should offer to use the largest one. */
  offerMaxSize?: boolean;
}

export interface SiteInventory {
  total: number;
  remaining: number;
}

/** "Madrid" rather than "Madrid, Spain": the reason reads as a place, not an address. */
export function shortPlaceName(location?: LocationType): string {
  return (location?.name || "here").split(",")[0];
}

/** Total and unclaimed sites, or undefined for a technology that geography doesn't cap. */
export function getSiteInventory(
  facilityName: string,
  location: LocationType | undefined,
  remaining: number | undefined,
): SiteInventory | undefined {
  if (remaining === undefined) {
    return undefined;
  }
  const total = getViableLocationCount(location, facilityName);
  return total === undefined ? undefined : { total, remaining };
}

// Site counts are game limits built from coarse national and survey data.
const SITE_NOUNS: Record<string, string> = {
  Hydro: "hydro",
  "Pumped Hydro": "pumped hydro",
  Geothermal: "geothermal",
};

/** Shared availability copy and state for generator and storage purchase cards. */
export function getBuildAvailability(options: {
  hydroAvailability?: ReturnType<typeof getHydroAvailability>;
  name: string;
  description: string;
  available: boolean;
  sizeBuildable: boolean;
  maxSizeLabel: React.ReactNode;
  location?: LocationType;
  viableLocationsRemaining?: number;
  /** A purchased territory owns its site inventory instead of regional geology. */
  siteInventory?: SiteInventory;
}): BuildAvailability {
  const place = shortPlaceName(options.location);
  if (options.hydroAvailability) {
    const messages: Record<string, string> = {
      prohibited: "New Hydro is prohibited here.",
      unavailable: "Hydro site data unavailable.",
      empty: "No suitable Hydro sites.",
      exhausted: "All Hydro sites are used or reserved.",
      "too-large": "Too large for any remaining site.",
    };
    const status = options.hydroAvailability.status;
    if (status !== "available")
      return { buildable: false, secondaryText: messages[status] };
    if (!options.available)
      return { buildable: false, secondaryText: "Not available here yet." };
    return {
      buildable: options.sizeBuildable,
      secondaryText: options.description,
    };
  }
  const sites =
    options.siteInventory ??
    getSiteInventory(
      options.name,
      options.location,
      options.viableLocationsRemaining,
    );
  if (sites && sites.total === 0) {
    const noun = SITE_NOUNS[options.name] || options.name.toLowerCase();
    return {
      buildable: false,
      secondaryText: `No ${noun} sites near ${place}.`,
    };
  }
  if (sites && sites.remaining === 0) {
    return {
      buildable: false,
      secondaryText: `You've used all ${sites.total} ${sites.total === 1 ? "site" : "sites"} near ${place}.`,
    };
  }
  if (!options.available) {
    return {
      buildable: false,
      secondaryText: "Not available here yet.",
    };
  }
  if (!options.sizeBuildable) {
    return {
      buildable: false,
      secondaryText: (
        <div>
          This size can't be built with this year's technology.
          <br />
          Maximum available size: <strong>{options.maxSizeLabel}</strong>
        </div>
      ),
      offerMaxSize: true,
    };
  }
  return { buildable: true, secondaryText: options.description };
}

/** A detail row shared by every technology with a finite site inventory. */
export function ViableLocationsRow(props: {
  sites?: SiteInventory;
}): React.JSX.Element | null {
  if (!props.sites) {
    return null;
  }
  return (
    <TableRow>
      <TableCell>Sites left</TableCell>
      <TableCell align="right">
        {props.sites.remaining} of {props.sites.total}
      </TableCell>
    </TableRow>
  );
}
