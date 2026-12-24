import { utilityMarketFor } from "../helpers/UtilityMarket";
import { isSoloRegionalGame } from "../helpers/SoloMapVersion";
import { regionalMapViews } from "../helpers/RegionalMap";
import type {
  GameType,
  LocationType,
  ScenarioFacilityType,
  TerritoryId,
  TerritoryTileId,
} from "../Types";
import { LOCATIONS } from "../Constants";
import { authoredScenario, getScenario } from "./Scenarios";
import catalogue from "./HydroSiteCatalogue.json";
import {
  FIRST_FALLS_EARLY_YEAR,
  FIRST_FALLS_SURVEY_KEY,
  LEGACY_CAMPAIGN_ID,
  LEGACY_HYDRO_INVENTORY_KEY,
  LEGACY_HYDRO_SITES,
} from "./LegacyCampaign";

export interface HydroSite {
  id: string;
  name: string;
  maxPeakW: number;
  lat: number;
  lon: number;
  /** Trusted campaign construction date; physical claims remain valid after commissioning. */
  availableFromYear?: number;
}
export interface HydroInventory {
  /** Inherited fictional equipment does not establish a new development site. */
  newConstructionAllowed?: boolean;
  status: "researched" | "unresearched";
  siteIds: string[];
  /** Catalogue provenance is omitted from production builds. */
  researchDisposition?: string;
  authoredScenarioId?: number;
  /** Each site keeps its surveyed place on the map, reserved even before it opens. */
  fixedSites?: true;
  locationId?: string;
  locationLat?: number;
  locationLong?: number;
}
export const HYDRO_SITES: Readonly<Record<string, HydroSite>> =
  Object.fromEntries(
    [...catalogue.sites, ...LEGACY_HYDRO_SITES].map((site) => [site.id, site]),
  );
/** Generated named sites have the same bounded capacity as the authored fictional sites. */
export function getHydroSite(id: string): HydroSite | undefined {
  const authored = HYDRO_SITES[id];
  if (authored) return authored;
  return undefined;
}
export const HYDRO_INVENTORIES: Record<string, HydroInventory> = {
  ...(catalogue.inventories as Record<string, HydroInventory>),
  [LEGACY_HYDRO_INVENTORY_KEY]: {
    status: "researched",
    locationId: "SF",
    siteIds: LEGACY_HYDRO_SITES.map(({ id }) => id),
    fixedSites: true,
    researchDisposition:
      "Fictional campaign sites with dated construction access; Folsom's 1895 units provide only an early scale reference.",
  },
};
const authoredInventories = Object.entries(HYDRO_INVENTORIES).filter(
  ([, inventory]) => inventory.authoredScenarioId !== undefined,
);
type HydroInventoryState = Pick<
  GameType,
  | "location"
  | "facilities"
  | "commissionedHydroSiteIds"
  | "scenarioId"
  | "customScenario"
  | "utilityExpansion"
> & {
  municipalUtilities?: GameType["municipalUtilities"];
  worldEvents?: GameType["worldEvents"];
  seed?: never;
  date?: Pick<GameType["date"], "year"> &
    Partial<Pick<GameType["date"], "minute">>;
};
type HydroState = GameType | HydroInventoryState;

/** Construction quotes, surveyed map cells and saved claims share one opening date. */
export function hydroSiteOpen(
  state: Pick<
    HydroInventoryState,
    "scenarioId" | "customScenario" | "worldEvents" | "date"
  >,
  site: HydroSite | undefined,
): boolean {
  if (!site) return false;
  const year = state.date?.year ?? Infinity;
  if (site.availableFromYear === undefined || year >= site.availableFromYear)
    return true;
  return (
    state.scenarioId === LEGACY_CAMPAIGN_ID &&
    !state.customScenario &&
    site.id === LEGACY_HYDRO_SITES[0].id &&
    year >= FIRST_FALLS_EARLY_YEAR &&
    !!state.worldEvents?.occurrences.some(
      (event) =>
        event.key === FIRST_FALLS_SURVEY_KEY &&
        event.attributes.choice === "survey",
    )
  );
}

/**
 * The most sites one location offers for new construction: its largest. A longer researched list
 * is a long scroll in the build card for sites too small to matter, so the rest stay in the
 * catalogue only as provenance and as claims an older save already holds.
 */
export const MAX_HYDRO_SITES_PER_LOCATION = 50;
function compareLargestFirst(a: HydroSite, b: HydroSite): number {
  return b.maxPeakW - a.maxPeakW || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
const offeredSiteIds = new WeakMap<HydroInventory, readonly string[]>();
/** An inventory's sites for new games and new construction, in catalogue order. */
export function offeredHydroSiteIds(
  inventory: HydroInventory,
): readonly string[] {
  let ids = offeredSiteIds.get(inventory);
  if (!ids) {
    const largest = new Set(
      [...inventory.siteIds]
        .sort((a, b) => compareLargestFirst(HYDRO_SITES[a], HYDRO_SITES[b]))
        .slice(0, MAX_HYDRO_SITES_PER_LOCATION),
    );
    ids =
      largest.size === inventory.siteIds.length
        ? inventory.siteIds
        : inventory.siteIds.filter((id) => largest.has(id));
    offeredSiteIds.set(inventory, ids);
  }
  return ids;
}
export function isConventionalHydro(facility: {
  fuel?: unknown;
  peakWh?: unknown;
}): boolean {
  return facility.fuel === "Hydro" && facility.peakWh === undefined;
}
export function validHydroCapacity(peakW: number): boolean {
  return Number.isSafeInteger(peakW) && peakW > 0;
}
function canonicalLocation(location: LocationType | undefined): boolean {
  if (!location) return false;
  const builtIn = LOCATIONS[location.id];
  const inventory = HYDRO_INVENTORIES[location.id];
  return (
    (builtIn?.lat ?? inventory?.locationLat) === location.lat &&
    (builtIn?.long ?? inventory?.locationLong) === location.long
  );
}
type HydroContext = Pick<
  HydroState,
  "location" | "scenarioId" | "customScenario"
>;
function authoredInventoryKey(
  scenarioId: number | undefined,
  locationId: string,
): string | undefined {
  return authoredInventories.find(
    ([, inventory]) =>
      inventory.authoredScenarioId === scenarioId &&
      inventory.locationId === locationId,
  )?.[0];
}
/** A validated mod can inherit its base's inventory; a free-form custom key grants no rights. */
export function validHydroInventorySource(state: HydroContext): boolean {
  const custom = state.customScenario;
  if (!custom) return true;
  if (!custom.mod) return custom.hydroInventoryKey === undefined;
  if (state.scenarioId !== custom.id) return false;
  const baseScenarioId = custom.mod.parameters?.baseScenarioId;
  if (!Number.isSafeInteger(baseScenarioId)) return false;
  const inherited = authoredInventoryKey(baseScenarioId, custom.locationId);
  if (custom.hydroInventoryKey !== inherited) return false;
  if (inherited === undefined) return true;
  return (
    custom.locationId === state.location?.id &&
    canonicalLocation(state.location) &&
    canonicalLocation(custom.location ?? LOCATIONS[custom.locationId])
  );
}
export function getHydroInventoryKey(state: HydroContext): string | undefined {
  if (!canonicalLocation(state.location)) return undefined;
  // A built-in scenario may name its own inventory, which holds only at that city.
  const own = authoredScenario(state)?.hydroInventoryKey;
  if (own && HYDRO_INVENTORIES[own]?.locationId === state.location.id)
    return own;
  const custom = state.customScenario;
  if (!custom || (custom.mod && validHydroInventorySource(state))) {
    const exception = authoredInventoryKey(
      custom?.mod?.parameters?.baseScenarioId ?? state.scenarioId,
      state.location.id,
    );
    if (exception) return exception;
  }
  return state.location.id;
}
/** Physical membership is independent of construction permission for inherited/historical assets. */
export function resolveHydroInventory(
  location: LocationType | undefined,
  inventoryKey?: string,
): HydroInventory | undefined {
  if (!canonicalLocation(location)) return undefined;
  const inventory = HYDRO_INVENTORIES[inventoryKey || location!.id];
  if (inventory?.locationId && inventory.locationId !== location!.id)
    return undefined;
  return inventory;
}
function compareHydroSites(a: HydroSite, b: HydroSite): number {
  return a.maxPeakW - b.maxPeakW || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
export function bestFitHydroSite(
  sites: readonly HydroSite[],
  peakW: number,
): HydroSite | undefined {
  return validHydroCapacity(peakW)
    ? sites.filter((site) => site.maxPeakW >= peakW).sort(compareHydroSites)[0]
    : undefined;
}
/** A sold utility dam can be replaced up to the output of the inherited plant. */
export function inheritedUtilityDamSite(
  game: Pick<
    GameType,
    | "scenarioId"
    | "customScenario"
    | "utilityExpansion"
    | "commissionedHydroSiteIds"
  >,
  siteId: string,
): HydroSite | undefined {
  const expansion = game.utilityExpansion;
  if (!expansion || !game.commissionedHydroSiteIds.includes(siteId))
    return undefined;
  const site = getHydroSite(siteId);
  const scenario = getScenario(game.scenarioId, game.customScenario);
  if (!site || !scenario?.utilityMarket) return undefined;
  const plant =
    scenario.facilities.find((asset) => asset.hydroSiteId === siteId) ??
    scenario.utilityMarket.competitors
      .filter(({ id }) =>
        expansion.acquisitions.some(({ targetId }) => targetId === id),
      )
      .flatMap(({ facilities }) => facilities)
      .find((asset) => asset.hydroSiteId === siteId);
  if (!plant?.peakW) return undefined;
  return { ...site, maxPeakW: Math.min(site.maxPeakW, plant.peakW) };
}

export function getHydroAvailability(
  state: HydroState,
  peakW: number,
  territoryId?: TerritoryId,
  tileId?: TerritoryTileId,
  /** The only sites on offer, each with the largest plant it may take here. */
  territorySites?: ReadonlyMap<string, number>,
) {
  const inventory = resolveHydroInventory(
    state.location,
    getHydroInventoryKey(state),
  );
  const used = new Set<string>();
  state.facilities.forEach((f) => {
    if (isConventionalHydro(f) && f.hydroSiteId) used.add(f.hydroSiteId);
  });
  const regionalTile =
    territorySites === undefined &&
    typeof tileId === "string" &&
    tileId.startsWith("frontier:");
  const namedRegionalGame =
    state.seed !== undefined &&
    (isSoloRegionalGame(state) ||
      state.retiredRegionalDams?.some((dam) => dam.tileId === tileId))
      ? state
      : undefined;
  // Shared regional reservoirs without a name use the best available site.
  // A sold dam is still tied to its original tile even while it is idle.
  if (
    regionalTile &&
    "multiplayer" in state &&
    state.multiplayer &&
    !state.multiplayer.territorial &&
    !namedRegionalGame
  ) {
    for (const dam of state.retiredRegionalDams ?? [])
      if (dam.tileId !== tileId) used.add(dam.siteId);
  }
  const tile =
    regionalTile && namedRegionalGame
      ? regionalMapViews(namedRegionalGame).find(
          (view) => view.tile.id === tileId,
        )?.tile
      : undefined;
  // A shared co-op board can put another city's dam on this company's land, so the land it
  // holds, not its own city's inventory, names the sites it may use.
  const offered = territorySites
    ? [...territorySites.keys()]
    : inventory &&
      new Set([
        ...offeredHydroSiteIds(inventory),
        ...state.commissionedHydroSiteIds.filter((id) =>
          inventory.siteIds.includes(id),
        ),
      ]);
  // A utility with no new development rights can still replace an inherited
  // dam. Both the catalogue and selected tile use the original plant's limit.
  const replacements =
    !territorySites &&
    inventory?.newConstructionAllowed === false &&
    state.seed !== undefined
      ? (state.retiredRegionalDams ?? []).flatMap((dam) => {
          if (tileId !== undefined && tileId !== dam.tileId) return [];
          const site = inheritedUtilityDamSite(state, dam.siteId);
          return site ? [site] : [];
        })
      : undefined;
  const sites = replacements?.length
    ? replacements
    : [...(offered ?? [])].map((id) => HYDRO_SITES[id]).filter(Boolean);
  const allowedSites = territorySites
    ? sites.flatMap((site) => {
        const limit = territorySites.get(site.id);
        return limit === undefined
          ? []
          : [{ ...site, maxPeakW: Math.min(site.maxPeakW, limit) }];
      })
    : sites;
  const remaining = allowedSites
    .filter((site) => !used.has(site.id) && hydroSiteOpen(state, site))
    .sort(compareHydroSites);
  const eligible = validHydroCapacity(peakW)
    ? remaining.filter((site) => site.maxPeakW >= peakW)
    : [];
  // A dam on held co-op land came from an inventory that allows building it, whatever the
  // company's own city lists.
  const ownCityRules = !territorySites?.size && !replacements?.length;
  let status:
    | "available"
    | "prohibited"
    | "unavailable"
    | "empty"
    | "exhausted"
    | "too-large" =
    ownCityRules &&
    (state.location.resources?.hydro === false ||
      inventory?.newConstructionAllowed === false)
      ? "prohibited"
      : ownCityRules && (!inventory || inventory.status === "unresearched")
        ? "unavailable"
        : !allowedSites.length
          ? "empty"
          : !remaining.length
            ? "exhausted"
            : !eligible.length
              ? "too-large"
              : "available";
  // Surveyed regional projects and designated territory sites pin the exact named dam.
  const pinnedToTile =
    (regionalTile && !!namedRegionalGame) || !!tile?.hydroSiteId;
  const site = tile?.hydroSiteId
    ? remaining.find(({ id }) => id === tile.hydroSiteId)
    : undefined;
  const tileSite = site && {
    ...site,
    maxPeakW: Math.min(site.maxPeakW, tile?.maxPeakW ?? site.maxPeakW),
  };
  let selected: HydroSite | undefined;
  if (status !== "prohibited" && status !== "unavailable") {
    if (pinnedToTile) {
      if (tileSite && validHydroCapacity(peakW) && peakW <= tileSite.maxPeakW) {
        selected = tileSite;
        status = "available";
      } else {
        status = tileSite
          ? "too-large"
          : tile?.hydroSiteId
            ? "exhausted"
            : "empty";
      }
    } else {
      selected = eligible[0];
    }
  }
  return {
    status,
    remaining,
    eligible,
    selected,
    pinnedToTile,
    tileSite,
    largest: remaining[remaining.length - 1] as HydroSite | undefined,
  };
}
/** Reserve explicit IDs first, then largest plants; return assignments in unchanged authored order. */
export function resolveStartingHydroSites(
  location: LocationType,
  fleet: readonly ScenarioFacilityType[],
  inventoryKey?: string,
): (string | undefined)[] {
  const inventory = resolveHydroInventory(location, inventoryKey);
  const available = new Map(
    (inventory?.status === "researched"
      ? offeredHydroSiteIds(inventory)
      : []
    ).map((id) => [id, HYDRO_SITES[id]]),
  );
  if (
    fleet.some(
      (f) =>
        f.hydroSiteId !== undefined &&
        f.name !== "Hydro" &&
        !isConventionalHydro(f),
    )
  )
    throw new Error(
      "Only conventional Hydro starting plants can claim a Hydro site.",
    );
  const assignments: (string | undefined)[] = fleet.map(() => undefined);
  const hydro = fleet
    .map((facility, index) => ({ facility, index }))
    .filter(
      ({ facility }) => facility.name === "Hydro" || facility.fuel === "Hydro",
    );
  const claim = (
    facility: ScenarioFacilityType,
    index: number,
    id?: string,
  ) => {
    if (
      (facility.name !== undefined && facility.name !== "Hydro") ||
      (facility.fuel !== undefined && facility.fuel !== "Hydro") ||
      facility.peakWh !== undefined
    )
      throw new Error(
        "Starting Hydro plants must use the conventional Hydro technology without storage capacity.",
      );
    if (
      facility.hydroSiteId !== undefined &&
      (typeof id !== "string" || !id.length)
    )
      throw new Error("Starting Hydro site ID must be a non-empty string.");
    const site = id
      ? available.get(id)
      : bestFitHydroSite([...available.values()], facility.peakW || 0);
    if (
      !site ||
      !validHydroCapacity(facility.peakW || 0) ||
      site.maxPeakW < facility.peakW!
    )
      throw new Error(
        `Hydro plant ${index + 1}: no fitting site. Choose a smaller plant or another location.`,
      );
    assignments[index] = site.id;
    available.delete(site.id);
  };
  hydro
    .filter(({ facility }) => facility.hydroSiteId !== undefined)
    .forEach(({ facility, index }) =>
      claim(facility, index, facility.hydroSiteId),
    );
  hydro
    .filter(({ facility }) => facility.hydroSiteId === undefined)
    .sort(
      (a, b) =>
        (b.facility.peakW || 0) - (a.facility.peakW || 0) || a.index - b.index,
    )
    .forEach(({ facility, index }) => claim(facility, index));
  return assignments;
}
export function validHydroClaims(
  state: HydroState,
  /** Dams on land a co-op company holds, which may come from another city's inventory. */
  territorySites: Iterable<string> = [],
): boolean {
  if (state.utilityExpansion && !state.municipalUtilities) {
    const market = utilityMarketFor(state);
    if (
      !market ||
      !Array.isArray(state.utilityExpansion.acquisitions) ||
      !validHydroInventorySource(state) ||
      !Array.isArray(state.commissionedHydroSiteIds)
    )
      return false;
    const owned = new Set(
      state.utilityExpansion.acquisitions.map(({ targetId }) => targetId),
    );
    // The home inventory, plus the dams that came with each acquired seller.
    const allowed = new Set([
      ...(resolveHydroInventory(state.location, getHydroInventoryKey(state))
        ?.siteIds ?? []),
      ...market.competitors
        .filter(({ id }) => owned.has(id))
        .flatMap(({ facilities }) =>
          facilities.flatMap(({ hydroSiteId }) =>
            hydroSiteId ? [hydroSiteId] : [],
          ),
        ),
    ]);
    return validHydroClaimSet(state, allowed);
  }
  if (
    !Array.isArray(state.commissionedHydroSiteIds) ||
    !validHydroInventorySource(state) ||
    Object.prototype.hasOwnProperty.call(state, "hydroInventoryKey")
  )
    return false;
  const inventory = resolveHydroInventory(
    state.location,
    getHydroInventoryKey(state),
  );
  const ids = new Set([
    ...(inventory?.status === "researched" ? inventory.siteIds : []),
    ...territorySites,
  ]);
  return validHydroClaimSet(state, ids);
}

/** Inherited sites retain asset provenance while sharing one company's weather and dispatch. */
function validHydroClaimSet(
  state: HydroState,
  ids: ReadonlySet<string>,
): boolean {
  const history = new Set(state.commissionedHydroSiteIds);
  if (
    history.size !== state.commissionedHydroSiteIds.length ||
    [...history].some(
      (id) =>
        typeof id !== "string" ||
        !ids.has(id) ||
        !hydroSiteOpen(state, getHydroSite(id)),
    )
  )
    return false;
  const current = new Set<string>();
  return state.facilities.every((f) => {
    if (!f || typeof f !== "object") return false;
    if (!isConventionalHydro(f))
      return (
        f.hydroSiteId === undefined && f.name !== "Hydro" && f.fuel !== "Hydro"
      );
    const id = f.hydroSiteId;
    if (
      typeof id !== "string" ||
      !ids.has(id) ||
      !hydroSiteOpen(state, getHydroSite(id)) ||
      current.has(id) ||
      !validHydroCapacity(f.peakW) ||
      f.peakW > (getHydroSite(id)?.maxPeakW ?? 0) ||
      typeof f.yearsToBuildLeft !== "number" ||
      !Number.isFinite(f.yearsToBuildLeft) ||
      f.yearsToBuildLeft < 0
    )
      return false;
    current.add(id);
    return f.yearsToBuildLeft > 0 || history.has(id);
  });
}
