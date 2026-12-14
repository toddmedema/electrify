import * as React from "react";
import { Button } from "@mui/material";
import {
  hasNavigationFocus,
  restoreToolTriggerFocus,
} from "../../FocusVisibility";
import type { TutorialBuildGuide } from "../../data/TutorialMap";
import { getLegacyBuildBounds } from "../../data/LegacyEra";
import { DOWNPAYMENT_PERCENT } from "../../Constants";
import { regionalLandPricePerAcre } from "../../data/RegionalLandValues";
import { GENERATORS, STORAGE } from "../../data/Facilities";
import { getHydroAvailability, getHydroSite } from "../../data/HydroSites";
import { availableTerritorySpecialSites } from "../../data/Territories";
import { NEW_VALLEY_DAM_REASON } from "../../helpers/SiteLimitCopy";
import {
  isStorage,
  type FacilityShoppingType,
  type GameType,
  type TerritoryTileId,
} from "../../Types";
import { isCityTerrain } from "../../helpers/CityTerrain";
import { sliderTickToW, wToSliderTick } from "../../helpers/BuildSizing";
import { formatWatts, formatWattHours } from "../../helpers/Format";
import { currentTick } from "../../helpers/GameSelectors";
import { getBuildAvailability } from "./BuildAvailability";
import { buildRailSiteReason } from "./BuildRailAvailability";
import {
  multiplayerAdjacentClaimQuotes,
  multiplayerBuildAvailability,
  multiplayerHydroAvailability,
  multiplayerOwnedTileIds,
  multiplayerTerritoryTile,
  withMultiplayerProjectClaims,
} from "../../helpers/MultiplayerTerritory";
import { purchaseTerms } from "../../helpers/Financials";
import { hasVisibleEscapeOverlay } from "./VisibleEscapeOverlay";
import { expectedMonthlyOutputShape } from "../../helpers/ExpectedOutput";
import {
  territoryBuildAvailability,
  tilePurchaseQuotes,
} from "../../helpers/Territories";
import {
  createTerritoryTileOwnership,
  getTerritoryTile,
  hasTerritoryNetwork,
  getTerritoryTiles,
  ownsTerritoryTile,
  territoryTileInventory,
  tileFitsFacility,
  tileSupportsFacilityTechnology,
} from "../../helpers/TerritoryTiles";
import {
  resilienceBuildOptions,
  withResilienceOptions,
} from "../../helpers/Hazards";
import {
  projectCatalogue,
  projectSiteQuote,
  selectProject,
  withTerritoryCatalogueLimits,
  type ProjectSelection,
} from "../../helpers/ProjectBuild";
import { GeneratorBuildItem } from "../views/BuildGenerators";
import { StorageBuildItem } from "../views/BuildStorage";
import { signature } from "./DeferredProjection";
import { useBuildForecast } from "./BuildForecast";
import {
  compareBuildPreview,
  typicalCapacityFactor,
} from "./BuildPreviewComparison";
import { useToolState } from "./GameToolMemory";
import { Tooltip } from "./ThemedTooltip";
import "./DesktopBuildRail.scss";

const technologyOrder = [
  "Solar",
  "Wind",
  "Offshore Wind",
  "Airborne Wind",
  "Hydro",
  "Geothermal",
  "Enhanced Geothermal",
  "Natural Gas Peaker",
  "Natural Gas Steam",
  "Natural Gas CC",
  "Oil",
  "Biomass",
  "Coal",
  "Nuclear",
  "Battery",
  "Iron-Air Battery",
  "Pumped Hydro",
];

const storageBounds = { min: 4, max: 37 };
const WHEEL_COMMIT_DELAY_MS = 200;
const sizeControlLabel = (storage: boolean) =>
  storage ? "Storage" : "Generators";

function catalogueSites(
  game: GameType,
  planningGame: GameType,
  options: FacilityShoppingType[],
  siteId?: TerritoryTileId,
) {
  const multiplayer = !!game.multiplayer?.territorial;
  const occupied = new Set(game.facilities.map(({ tileId }) => tileId));
  const territorialSites = multiplayer
    ? (siteId !== undefined
        ? [siteId]
        : [
            ...multiplayerOwnedTileIds(game),
            ...multiplayerAdjacentClaimQuotes(game)
              .sort((a, b) => a.price - b.price)
              .map(({ tileId }) => tileId),
          ]
      ).flatMap((id) => {
        const tile = multiplayerTerritoryTile(game, id);
        if (!tile || occupied.has(id)) return [];
        const landPrice = regionalLandPricePerAcre(
          tile.landMarket ?? game.location,
          game.date.year,
          isCityTerrain(tile),
        );
        return [{ tile, priceGroup: `${tile.terrain}:${landPrice}` }];
      })
    : undefined;
  const amountDue = (facility: FacilityShoppingType) =>
    purchaseTerms(
      isStorage(facility)
        ? facility.buildCost
        : withResilienceOptions(facility, game, {}).buildCost,
      !game.multiplayer?.buildingStartingGrid,
      game.interestRate,
    ).amountDue;
  const cheapestDue = (facility: FacilityShoppingType) => {
    if (!territorialSites) return amountDue(facility);
    const project = selectProject(facility);
    const pricedGroups = new Set<string>();
    let minimum = Infinity;
    for (const { tile, priceGroup } of territorialSites) {
      if (pricedGroups.has(priceGroup) || !tileFitsFacility(tile, project))
        continue;
      const quote = projectSiteQuote(game, project, tile.id);
      if (!quote.facility) continue;
      // For this terrain and land market, the first valid quote has the lowest claim fee.
      // Named Hydro sites have individual inventory and capacity checks.
      if (facility.name !== "Hydro") pricedGroups.add(priceGroup);
      minimum = Math.min(
        minimum,
        quote.connectionCost + amountDue(quote.facility),
      );
    }
    return minimum;
  };
  return new Map(
    options.map((facility) => {
      const storage = isStorage(facility);
      const availability = multiplayer
        ? multiplayerBuildAvailability(planningGame, facility, siteId)
        : undefined;
      const hydroAvailability =
        facility.name === "Hydro"
          ? multiplayer
            ? multiplayerHydroAvailability(planningGame, facility.peakW, siteId)
            : getHydroAvailability(game, facility.peakW)
          : undefined;
      const sizeBuildable = storage
        ? facility.peakWh <= facility.maxPeakWh
        : facility.peakW <= facility.maxPeakW;
      const availabilityDetails = getBuildAvailability({
        name: facility.name,
        description: facility.description,
        available: facility.available,
        sizeBuildable,
        maxSizeLabel: undefined,
        location: game.location,
        viableLocationsRemaining: facility.viableLocationsRemaining,
        siteInventory: availability,
        hydroAvailability,
      });
      const buildable =
        availabilityDetails.buildable && (availability?.buildable ?? true);
      const hydroTooLarge = hydroAvailability?.status === "too-large";
      return [
        facility.name,
        {
          minimumDue: buildable ? cheapestDue(facility) : Infinity,
          hydroTooLarge,
          // An oversized Hydro plant still previews how many sites fit.
          reason: buildable
            ? undefined
            : hydroTooLarge
              ? undefined
              : !facility.available
                ? "Not available here yet."
                : !sizeBuildable
                  ? "Too large for any remaining site."
                  : (availability?.reason ??
                    (typeof availabilityDetails.secondaryText === "string"
                      ? availabilityDetails.secondaryText
                      : "No suitable sites are available.")),
        },
      ] as const;
    }),
  );
}

function railSites(game: GameType, options: FacilityShoppingType[]) {
  const tiles = getTerritoryTiles(game);
  const owns = createTerritoryTileOwnership(game);
  const valleyDamNeeded =
    availableTerritorySpecialSites(game, "hydro").length === 0 &&
    tiles.some(
      (tile) =>
        !!tile.hydroSiteId &&
        !owns(tile) &&
        getHydroSite(tile.hydroSiteId)?.name === "Valley development",
    );
  const connections = tilePurchaseQuotes(game);
  const candidates = tiles
    .filter((tile) => owns(tile) || connections.has(tile.id))
    .filter((tile) => territoryTileInventory(game, tile.id).remaining)
    .sort(
      (a, b) =>
        (connections.get(a.id)?.price ?? 0) -
        (connections.get(b.id)?.price ?? 0),
    );
  return new Map(
    options
      .filter((facility) =>
        tiles.some((tile) => tileSupportsFacilityTechnology(tile, facility)),
      )
      .map((facility) => {
        const selection = selectProject(facility);
        let minimumDue = Infinity;
        // Within one terrain, the cheapest legal connection also has the cheapest project.
        const pricedSites = new Set<string>();
        let hasSuitableTerrain = false;
        let fitsTerrain = false;
        for (const tile of candidates) {
          if (!tileSupportsFacilityTechnology(tile, selection)) continue;
          hasSuitableTerrain = true;
          const siteType = `${tile.terrain}:${connections.has(tile.id)}`;
          if (pricedSites.has(siteType) || !tileFitsFacility(tile, selection))
            continue;
          fitsTerrain = true;
          const quote = projectSiteQuote(game, selection, tile.id, connections);
          if (!quote.facility) continue;
          pricedSites.add(siteType);
          const downpayment = quote.facility.buildCost * DOWNPAYMENT_PERCENT;
          minimumDue = Math.min(minimumDue, quote.connectionCost + downpayment);
        }
        const hydroTooLarge =
          facility.name === "Hydro" &&
          getHydroAvailability(game, facility.peakW).status === "too-large";
        const reason =
          minimumDue < Infinity
            ? undefined
            : facility.name === "Hydro" && valleyDamNeeded
              ? NEW_VALLEY_DAM_REASON
              : hydroTooLarge
                ? undefined
                : !facility.available
                  ? "Not available here yet."
                  : hasSuitableTerrain && !fitsTerrain
                    ? "Too large for any remaining site."
                    : "No suitable connected or adjacent sites are available.";
        return [facility.name, { minimumDue, reason, hydroTooLarge }] as const;
      }),
  );
}

/** The chosen dam owns the cap even when the open plant needs to shrink. */
function hydroSliderMaxTick(
  game: GameType,
  watts: number,
  siteId?: TerritoryTileId,
  regionalHydroSiteId?: string,
): number | undefined {
  if (regionalHydroSiteId !== undefined) {
    const site = getHydroSite(regionalHydroSiteId);
    return site && wToSliderTick(site.maxPeakW);
  }
  const tile = siteId !== undefined ? getTerritoryTile(siteId) : undefined;
  const availability = game.multiplayer?.territorial
    ? multiplayerHydroAvailability(game, watts, siteId)
    : getHydroAvailability(game, watts, tile?.territoryId, siteId);
  const cap = availability.pinnedToTile
    ? availability.tileSite?.maxPeakW
    : availability.largest?.maxPeakW;
  return cap && cap > 0 ? wToSliderTick(cap) : undefined;
}

/** A catalogue of technology identities; only the active preview mounts a full build card. */
export default function DesktopBuildRail({
  game,
  project,
  regionalHydroSiteId,
  siteId,
  buildGuide,
  busy,
  focusRequest,
  onGeneratorPowerCommit,
  onStorageEnergyCommit,
  onProject,
  onHydroSize,
  onProjectDrag,
}: {
  game: GameType;
  project?: ProjectSelection;
  regionalHydroSiteId?: string;
  siteId?: TerritoryTileId;
  buildGuide?: TutorialBuildGuide;
  busy: boolean;
  focusRequest: number;
  onGeneratorPowerCommit?: (watts: number) => void;
  onStorageEnergyCommit?: (wattHours: number) => void;
  onProject?: (project: ProjectSelection | undefined) => void;
  /** Resize the open Hydro project without writing the shared generator tick. */
  onHydroSize?: (project: ProjectSelection) => void;
  onProjectDrag?: (project: ProjectSelection | undefined) => void;
}) {
  const rail = React.useRef<HTMLElement>(null);
  const technologyList = React.useRef<HTMLDivElement>(null);
  const [condensed, setCondensed] = React.useState(false);
  const origin = React.useRef<HTMLButtonElement>();
  const previewPanel = React.useRef<HTMLElement>(null);
  const dismissTimer = React.useRef<ReturnType<typeof setTimeout>>();
  const suppressFocus = React.useRef(false);
  const [previewName, setPreviewName] = React.useState<string>();
  const [tooltipName, setTooltipName] = React.useState<string>();
  const tooltipRequest = React.useRef<{
    anchor: HTMLButtonElement;
    event: Event;
  }>();
  const [previewEntry, setPreviewEntry] = React.useState(0);
  const generatorSizeButton = React.useRef<HTMLButtonElement>(null);
  const storageSizeButton = React.useRef<HTMLButtonElement>(null);
  const sizingPanel = React.useRef<HTMLElement>(null);
  const sizingInput = React.useRef<HTMLInputElement>(null);
  const [sizing, setSizing] = React.useState<{
    category: "generator" | "storage";
    pinned: boolean;
  }>();
  const [sizingTop, setSizingTop] = React.useState("8px");
  const catalogueMode = !hasTerritoryNetwork(game);
  const territorial = !!game.multiplayer?.territorial;
  const legacyBounds = getLegacyBuildBounds(game);
  const generatorMin = legacyBounds ? wToSliderTick(legacyBounds.minW) : 0;
  const generatorMax = legacyBounds ? wToSliderTick(legacyBounds.maxW) : 34;
  const [generatorTick, setGeneratorSize] = useToolState(
    "project.generatorSize",
    legacyBounds ? wToSliderTick(legacyBounds.defaultW) : 10,
  );
  const generatorSize = Math.min(
    generatorMax,
    Math.max(generatorMin, generatorTick),
  );
  const [hydroTick, setHydroTick] = React.useState<number>();
  const hydroProject = project?.name === "Hydro" ? project : undefined;
  const hydroEngaged = previewName === "Hydro" || !!hydroProject;
  if (!hydroEngaged && hydroTick !== undefined) setHydroTick(undefined);
  const hydroWatts =
    hydroProject?.peakW ?? sliderTickToW(hydroTick ?? generatorSize);
  const hydroCapTick = hydroEngaged
    ? hydroSliderMaxTick(game, hydroWatts, siteId, regionalHydroSiteId)
    : undefined;
  const generatorControlMax =
    hydroCapTick === undefined
      ? generatorMax
      : Math.max(generatorMin, hydroCapTick);
  const generatorControlWatts = hydroEngaged
    ? hydroWatts
    : sliderTickToW(generatorSize);
  const generatorControlTick = hydroEngaged
    ? wToSliderTick(hydroWatts)
    : generatorSize;
  const generatorSliderTick = Math.min(
    generatorControlMax,
    Math.max(generatorMin, generatorControlTick),
  );
  const resizeHydro = (tick: number) => {
    if (hydroProject && onHydroSize)
      onHydroSize({ ...hydroProject, peakW: sliderTickToW(tick) });
    else setHydroTick(tick);
  };
  const generatorControls = {
    min: generatorMin,
    max: generatorControlMax,
    tick: generatorControlTick,
    resizeHydro: hydroEngaged ? resizeHydro : undefined,
  };
  const generatorBounds = React.useRef(generatorControls);
  generatorBounds.current = generatorControls;
  const currentGeneratorSize = React.useRef(generatorSize);
  React.useLayoutEffect(() => {
    currentGeneratorSize.current = generatorSize;
  }, [generatorSize]);
  const wheelCommitTimer = React.useRef<ReturnType<typeof setTimeout>>();
  const commitGeneratorPower = React.useCallback(
    (tick: number) => {
      clearTimeout(wheelCommitTimer.current);
      onGeneratorPowerCommit?.(sliderTickToW(tick));
    },
    [onGeneratorPowerCommit],
  );
  const [storageSize, setStorageSize] = useToolState("project.storageSize", 18);
  const currentStorageSize = React.useRef(storageSize);
  React.useLayoutEffect(() => {
    currentStorageSize.current = storageSize;
  }, [storageSize]);
  const commitStorageEnergy = React.useCallback(
    (tick: number) => {
      clearTimeout(wheelCommitTimer.current);
      onStorageEnergyCommit?.(sliderTickToW(tick));
    },
    [onStorageEnergyCommit],
  );
  const forecast = useBuildForecast(game);
  const previewId = React.useId();
  const previewHintId = React.useId();
  const sizingId = React.useId();
  const pricingKey = `${signature(game)}|${game.interestRate}|${!!game.multiplayer?.buildingStartingGrid}|${JSON.stringify(game.multiplayer?.tileOwners)}|${game.multiplayer?.territorial?.claims.length ?? 0}`;
  const planningGame = React.useMemo(
    () =>
      territorial
        ? withMultiplayerProjectClaims(
            game,
            multiplayerAdjacentClaimQuotes(game),
          )
        : game,
    // Quoting depends on current ownership and the facility planning inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pricingKey, territorial],
  );
  const options = React.useMemo<FacilityShoppingType[]>(() => {
    const catalogue = (watts: number) =>
      withTerritoryCatalogueLimits(planningGame, [
        ...GENERATORS(
          planningGame,
          watts,
          forecast?.windSpeeds ?? [],
          forecast?.solarIrradiances ?? [],
          forecast?.offshoreWindSpeeds ?? [],
          forecast?.airborneWindSpeeds ?? [],
          undefined,
          catalogueMode ? siteId : undefined,
        ),
        ...STORAGE(
          planningGame,
          buildGuide?.storage ? buildGuide.size : sliderTickToW(storageSize),
          catalogueMode ? siteId : undefined,
        ),
        // Planning inputs, rather than clock ticks or map focus, own catalogue pricing.
      ])
        .filter(({ name }) => !buildGuide || name === buildGuide.name)
        .sort(
          (a, b) =>
            technologyOrder.indexOf(a.name) - technologyOrder.indexOf(b.name),
        );
    const sharedWatts =
      buildGuide && !buildGuide.storage
        ? buildGuide.size
        : sliderTickToW(generatorSize);
    const sized = catalogue(sharedWatts);
    if (!hydroEngaged || buildGuide) return sized;
    if (hydroWatts === sharedWatts) return sized;
    const hydro = withTerritoryCatalogueLimits(
      planningGame,
      GENERATORS(
        planningGame,
        hydroWatts,
        forecast?.windSpeeds ?? [],
        forecast?.solarIrradiances ?? [],
        forecast?.offshoreWindSpeeds ?? [],
        forecast?.airborneWindSpeeds ?? [],
        undefined,
        catalogueMode ? siteId : undefined,
      ),
    ).find((item) => item.name === "Hydro");
    return hydro
      ? sized.map((item) => (item.name === "Hydro" ? hydro : item))
      : sized;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    planningGame,
    generatorSize,
    hydroEngaged,
    hydroWatts,
    storageSize,
    forecast,
    catalogueMode,
    siteId,
    buildGuide,
  ]);
  const sites = React.useMemo(
    () =>
      catalogueMode
        ? catalogueSites(game, planningGame, options, siteId)
        : railSites(game, options),
    // Cash changes every tick. Site eligibility and prices use the planning inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pricingKey, planningGame, options, catalogueMode, siteId],
  );
  React.useLayoutEffect(() => {
    const railElement = rail.current;
    const list = technologyList.current;
    if (!railElement || !list) return;
    const measure = () => {
      if (list.clientHeight <= 0) return;
      if (condensed) {
        // A list that overflows when compact cannot fit full-size buttons.
        if (list.scrollHeight > list.clientHeight) return;
        list.style.setProperty("--build-rail-scale", "1");
      }
      // Read both heights at full size so fixed padding is measured as-is.
      const shouldCondense = list.scrollHeight > list.clientHeight;
      if (condensed) list.style.removeProperty("--build-rail-scale");
      if (shouldCondense !== condensed) setCondensed(shouldCondense);
    };
    measure();
    const observer = new ResizeObserver(measure);
    // The compact list may stop growing before the rail does.
    observer.observe(railElement);
    if (generatorSizeButton.current)
      observer.observe(generatorSizeButton.current);
    observer.observe(list);
    for (const section of Array.from(list.children)) observer.observe(section);
    return () => observer.disconnect();
  }, [condensed, options]);
  const cash = currentTick(game)?.cash ?? 0;
  const canChoose = (facility: FacilityShoppingType) => {
    const site = sites.get(facility.name);
    return (
      !busy &&
      (project?.name === facility.name ||
        site?.hydroTooLarge ||
        (site?.minimumDue ?? Infinity) <= cash)
    );
  };
  const disabledReason = (facility: FacilityShoppingType) => {
    if (canChoose(facility) || busy) return undefined;
    const reason = sites.get(facility.name)?.reason;
    return reason
      ? buildRailSiteReason(reason, sizeControlLabel(isStorage(facility)))
      : "Not enough cash.";
  };
  const clearTimer = React.useCallback(() => {
    if (dismissTimer.current !== undefined) clearTimeout(dismissTimer.current);
  }, []);
  const clearPreview = React.useCallback(() => {
    tooltipRequest.current = undefined;
    setPreviewName(undefined);
    setTooltipName(undefined);
  }, []);
  const dismiss = React.useCallback(() => {
    clearTimer();
    clearPreview();
    setSizing(undefined);
  }, [clearPreview, clearTimer]);
  const dismissAndReturn = React.useCallback(
    (event: KeyboardEvent) => {
      dismiss();
      if (rail.current?.contains(document.activeElement)) {
        suppressFocus.current = true;
        restoreToolTriggerFocus(origin.current ?? null, event);
        suppressFocus.current = false;
      }
    },
    [dismiss],
  );
  const positionSizing = React.useCallback(() => {
    const button = origin.current?.getBoundingClientRect();
    const bounds = rail.current?.getBoundingClientRect();
    const panel = sizingPanel.current?.getBoundingClientRect();
    if (button && bounds && panel) {
      const centered =
        button.top - bounds.top + (button.height - panel.height) / 2;
      setSizingTop(
        `clamp(8px, ${centered}px, calc(100% - var(--game-dock-clearance, 80px) - ${panel.height}px))`,
      );
    }
  }, []);
  React.useEffect(() => () => clearTimer(), [clearTimer]);
  React.useLayoutEffect(() => {
    if (sizing?.pinned) sizingInput.current?.focus({ preventScroll: true });
  }, [sizing]);
  React.useLayoutEffect(() => {
    const panel = sizingPanel.current;
    const container = rail.current;
    const button = origin.current;
    if (!sizing || !panel || !container || !button) return;
    positionSizing();
    const observer = new ResizeObserver(positionSizing);
    observer.observe(panel);
    observer.observe(container);
    observer.observe(button);
    // The generator list can move the Storage button without resizing it.
    for (const section of Array.from(technologyList.current?.children ?? []))
      observer.observe(section);
    return () => observer.disconnect();
  }, [sizing, positionSizing]);
  const showSizeControls = !buildGuide;
  React.useEffect(() => {
    if (busy || !showSizeControls) return;
    const generator = generatorSizeButton.current;
    const storage = storageSizeButton.current;
    const technologies = technologyList.current;
    const adjustSize = (
      event: WheelEvent,
      target: "storage" | "shared-generator" | "hydro" | "active-generator",
    ) => {
      if (event.ctrlKey || event.metaKey) return;
      const controls = generatorBounds.current;
      const isStorageSize = target === "storage";
      const resizeHydro =
        target === "hydro" || target === "active-generator"
          ? controls.resizeHydro
          : undefined;
      if (target === "hydro" && !resizeHydro) return;
      const delta =
        Math.abs(event.deltaX) > Math.abs(event.deltaY)
          ? event.deltaX
          : -event.deltaY;
      if (!delta) return;

      event.preventDefault();
      event.stopPropagation();
      const { min, max } = isStorageSize
        ? storageBounds
        : resizeHydro
          ? controls
          : { min: generatorMin, max: generatorMax };
      const step = Math.sign(delta);
      if (isStorageSize)
        setStorageSize((tick) => Math.max(min, Math.min(max, tick + step)));
      else if (resizeHydro) {
        const tick = Math.max(min, Math.min(max, controls.tick + step));
        controls.tick = tick;
        resizeHydro(tick);
      } else
        setGeneratorSize((tick) => Math.max(min, Math.min(max, tick + step)));
      // Wheel and trackpad gestures can pass through the taught size before the player stops.
      if (!isStorageSize && onGeneratorPowerCommit && !resizeHydro) {
        clearTimeout(wheelCommitTimer.current);
        wheelCommitTimer.current = setTimeout(
          () => commitGeneratorPower(currentGeneratorSize.current),
          WHEEL_COMMIT_DELAY_MS,
        );
      } else if (isStorageSize && onStorageEnergyCommit) {
        clearTimeout(wheelCommitTimer.current);
        wheelCommitTimer.current = setTimeout(
          () => commitStorageEnergy(currentStorageSize.current),
          WHEEL_COMMIT_DELAY_MS,
        );
      }
    };
    const adjustPower = (event: WheelEvent) =>
      adjustSize(event, "active-generator");
    const adjustEnergy = (event: WheelEvent) => adjustSize(event, "storage");
    const adjustTechnologySize = (event: WheelEvent) => {
      if (
        !event.shiftKey ||
        !event.cancelable ||
        !(event.target instanceof Element)
      )
        return;
      const icon = event.target.closest<HTMLButtonElement>(
        "button[data-build-size]",
      );
      switch (icon?.dataset.buildSize) {
        case "storage":
          return adjustSize(event, "storage");
        case "hydro":
          return adjustSize(event, "hydro");
        case "shared-generator":
          return adjustSize(event, "shared-generator");
      }
    };
    // Cancel the native scroll before the list can scroll or dismiss the popover.
    generator?.addEventListener("wheel", adjustPower, { passive: false });
    storage?.addEventListener("wheel", adjustEnergy, { passive: false });
    technologies?.addEventListener("wheel", adjustTechnologySize, {
      passive: false,
    });
    return () => {
      generator?.removeEventListener("wheel", adjustPower);
      storage?.removeEventListener("wheel", adjustEnergy);
      technologies?.removeEventListener("wheel", adjustTechnologySize);
      clearTimeout(wheelCommitTimer.current);
    };
  }, [
    busy,
    commitGeneratorPower,
    commitStorageEnergy,
    generatorMin,
    generatorMax,
    onGeneratorPowerCommit,
    onStorageEnergyCommit,
    setGeneratorSize,
    setStorageSize,
    showSizeControls,
  ]);
  React.useLayoutEffect(() => {
    if (previewEntry) previewPanel.current?.focus({ preventScroll: true });
  }, [previewEntry]);
  React.useEffect(() => {
    if (focusRequest) {
      dismiss();
      rail.current?.focus({ preventScroll: true });
    }
  }, [focusRequest, dismiss]);
  React.useEffect(() => {
    if (busy) dismiss();
  }, [busy, dismiss]);
  React.useEffect(() => {
    if (!previewName && !sizing) return;
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (sizing) {
        if (
          !origin.current?.contains(event.target) &&
          !sizingPanel.current?.contains(event.target)
        )
          dismiss();
      } else if (!rail.current?.contains(event.target)) {
        dismiss();
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        hasVisibleEscapeOverlay(rail.current)
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      dismissAndReturn(event);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [previewName, sizing, dismiss, dismissAndReturn]);
  const show = (option: FacilityShoppingType, button: HTMLButtonElement) => {
    if (busy || suppressFocus.current || sizing?.pinned) return;
    clearTimer();
    if (origin.current !== button) {
      // The incoming button's mouseover can run before its row's mouseenter.
      // Retire the old hover or hold while keeping the incoming button's request.
      if (tooltipRequest.current?.anchor !== button)
        tooltipRequest.current = undefined;
      setTooltipName((name) => (name === option.name ? name : undefined));
    }
    origin.current = button;
    setSizing(undefined);
    setPreviewName(option.name);
  };
  const leave = () => {
    clearTimer();
    dismissTimer.current = setTimeout(() => {
      if (!rail.current?.contains(document.activeElement)) clearPreview();
    }, 160);
  };
  const rememberTooltipRequest = (
    event: React.SyntheticEvent<HTMLButtonElement>,
  ) => {
    if (!busy && !sizing?.pinned)
      tooltipRequest.current = {
        anchor: event.currentTarget,
        event: event.nativeEvent,
      };
  };
  const leaveSizing = () => {
    clearTimer();
    if (!sizing?.pinned) {
      dismissTimer.current = setTimeout(() => {
        if (
          !origin.current?.contains(document.activeElement) &&
          !sizingPanel.current?.contains(document.activeElement)
        )
          setSizing(undefined);
      }, 160);
    }
  };
  const choose = (option: FacilityShoppingType, exactSize?: number) => {
    if (busy) return;
    const requested = isStorage(option) ? option.peakWh : option.peakW;
    const size = buildGuide?.size ?? exactSize ?? requested;
    const selected: FacilityShoppingType | undefined =
      size === requested
        ? option
        : (catalogueMode
            ? isStorage(option)
              ? STORAGE(planningGame, size, siteId)
              : GENERATORS(
                  planningGame,
                  size,
                  [],
                  [],
                  [],
                  [],
                  undefined,
                  siteId,
                )
            : projectCatalogue(game, size, isStorage(option))
          ).find(({ name }) => name === option.name);
    if (!selected) return;
    const quoted = (
      size === requested
        ? sites
        : catalogueMode
          ? catalogueSites(game, planningGame, [selected], siteId)
          : railSites(game, [selected])
    ).get(selected.name);
    const due = quoted?.minimumDue;
    // An incoming size above every hydro site still opens the project at that size.
    if ((due ?? Infinity) <= cash || quoted?.hydroTooLarge) {
      dismiss();
      onProject?.(selectProject(selected));
    }
  };
  const option = options.find((item) => item.name === previewName);
  const hasPreview = !!option;
  const siteQuotes = React.useMemo(() => {
    if ((catalogueMode && !territorial) || !hasPreview || !siteId)
      return undefined;
    const connections = territorial ? undefined : tilePurchaseQuotes(game);
    return new Map(
      options.map((item) => [
        item.name,
        projectSiteQuote(game, selectProject(item), siteId, connections),
      ]),
    );
    // The same planning inputs own the inspected-site quotes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pricingKey, options, hasPreview, siteId, catalogueMode, territorial]);
  const quote = option && siteQuotes?.get(option.name);
  const inspectedTile = siteId ? getTerritoryTile(siteId) : undefined;
  const ownedSite =
    inspectedTile && ownsTerritoryTile(game, inspectedTile)
      ? inspectedTile
      : undefined;
  const siteAvailability =
    option && ownedSite
      ? territoryBuildAvailability(
          game,
          quote?.facility ?? option,
          ownedSite.territoryId,
          ownedSite.id,
        )
      : undefined;
  const facility = quote?.facility ?? option;
  // An inspected tile without a slot can explain why more precisely than the quote.
  const unavailableSiteReason =
    siteAvailability?.remaining === 0 ? siteAvailability.reason : undefined;
  const quotedSiteIssue =
    !quote?.facility && (unavailableSiteReason ?? quote?.reason);
  const paymentShare = game.multiplayer?.buildingStartingGrid
    ? 1
    : DOWNPAYMENT_PERCENT;
  const hydroFitLine =
    option?.name === "Hydro" &&
    !!sites.get(option.name)?.hydroTooLarge &&
    !quotedSiteIssue;
  const previewSiteIssue =
    !option || hydroFitLine
      ? undefined
      : quotedSiteIssue
        ? buildRailSiteReason(
            quotedSiteIssue,
            sizeControlLabel(isStorage(option)),
          )
        : quote?.facility && !catalogueMode
          ? quote.connectionCost + quote.facility.buildCost * paymentShare >
            cash
            ? "Not enough cash."
            : undefined
          : disabledReason(option);
  const { dollarsPerkWh } = game;
  const previewComparison = React.useMemo(() => {
    if (!facility || (!catalogueMode && siteId && !quote?.facility))
      return undefined;
    const sameTypeAndSize = (item: FacilityShoppingType) =>
      isStorage(facility)
        ? isStorage(item) && item.peakWh === facility.peakWh
        : !isStorage(item) && item.peakW === facility.peakW;
    const peers = options.filter(sameTypeAndSize).flatMap((item) => {
      if (siteQuotes) {
        const peerQuote = siteQuotes.get(item.name);
        return peerQuote?.facility &&
          peerQuote.connectionCost +
            peerQuote.facility.buildCost * paymentShare <=
            cash
          ? [peerQuote.facility]
          : [];
      }
      return (sites.get(item.name)?.minimumDue ?? Infinity) <= cash
        ? [item]
        : [];
    });
    if (peers.length < 2) return undefined;
    const markers = compareBuildPreview(
      facility,
      peers,
      !forecast,
      dollarsPerkWh,
      (generator) =>
        typicalCapacityFactor(
          generator,
          generator.fuel === "Hydro"
            ? expectedMonthlyOutputShape(generator, forecast?.timeline ?? [], {
                game,
                tileId: siteId,
              })
            : undefined,
        ),
    );
    return { markers };
    // As with the quotes, planning inputs own the forecast comparison.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    pricingKey,
    facility,
    options,
    siteQuotes,
    siteId,
    cash,
    sites,
    forecast,
    dollarsPerkWh,
    quote,
    catalogueMode,
  ]);
  const technologyGroups = buildGuide ? [!!buildGuide.storage] : [false, true];
  const sizeControl = (storage: boolean) => {
    const category = storage ? "storage" : "generator";
    const label = sizeControlLabel(storage);
    const value = storage
      ? formatWattHours(sliderTickToW(storageSize))
      : formatWatts(generatorControlWatts);
    const expanded = sizing?.category === category;
    const open = (button: HTMLButtonElement, pinned: boolean) => {
      if (busy || suppressFocus.current || (!pinned && sizing?.pinned)) return;
      clearTimer();
      origin.current = button;
      clearPreview();
      setSizing({ category, pinned });
    };
    return (
      <Button
        ref={storage ? storageSizeButton : generatorSizeButton}
        className="desktopBuildSize"
        disabled={busy}
        aria-label={`${label}: ${value}`}
        aria-expanded={expanded}
        aria-controls={expanded ? sizingId : undefined}
        onMouseEnter={(event) => open(event.currentTarget, false)}
        onMouseLeave={leaveSizing}
        onFocus={(event) => {
          if (hasNavigationFocus(event.currentTarget))
            open(event.currentTarget, false);
        }}
        onClick={(event) => {
          if (!expanded || !sizing?.pinned) open(event.currentTarget, true);
        }}
      >
        <span>{label}</span>
        <strong>{value}</strong>
      </Button>
    );
  };
  return (
    <aside
      className="desktopBuildRail"
      aria-label="Build facilities"
      aria-busy={busy}
      tabIndex={-1}
      ref={rail}
      onBlur={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          dismiss();
      }}
    >
      {!buildGuide?.storage && showSizeControls && (
        <div className="desktopBuildSizing">{sizeControl(false)}</div>
      )}
      <span className="srOnly" id={previewHintId}>
        Press Right Arrow to enter the technology preview, then Tab to move
        between its controls. Escape returns to the technology.
      </span>
      <div
        className="desktopBuildTechnologies"
        data-condensed={condensed ? "true" : undefined}
        ref={technologyList}
        role="group"
        aria-label="Construction technology list"
        onWheel={() => {
          if (!sizing?.pinned) dismiss();
        }}
        onPointerDown={(event) => {
          if (sizing) return;
          // Keep the active Hydro draft through the button's pointer activation.
          const target = event.target;
          if (
            previewName === "Hydro" &&
            target instanceof Element &&
            target.closest('button[data-build-size="hydro"]') === origin.current
          )
            return;
          dismiss();
        }}
        onScroll={(event) => {
          if (sizing) {
            positionSizing();
            return;
          }
          // A scroll notification can arrive after a row receives hover or focus.
          // Explicit wheel and scrollbar activity dismiss the preview separately.
          const button = origin.current;
          if (
            !event.currentTarget.contains(button ?? null) ||
            (button !== document.activeElement && !button?.matches(":hover"))
          )
            clearPreview();
        }}
      >
        {technologyGroups.map((storage) => (
          <section
            key={String(storage)}
            aria-label={
              storage ? "Storage technologies" : "Generator technologies"
            }
          >
            {storage && showSizeControls && (
              <div className="desktopBuildSizing">{sizeControl(true)}</div>
            )}
            {options
              .filter(
                (item) => isStorage(item) === storage && sites.has(item.name),
              )
              .map((item) => (
                <div
                  key={item.name}
                  onMouseEnter={(event) => {
                    const button = event.currentTarget.querySelector("button");
                    if (button) show(item, button);
                  }}
                  onMouseLeave={leave}
                >
                  <Tooltip
                    describeChild
                    disableFocusListener
                    enterDelay={500}
                    open={
                      previewName === item.name && tooltipName === item.name
                    }
                    onOpen={(event) => {
                      if (tooltipRequest.current?.event === event.nativeEvent)
                        setTooltipName(item.name);
                    }}
                    onClose={() =>
                      setTooltipName((name) =>
                        name === item.name ? undefined : name,
                      )
                    }
                    title={[
                      item.name,
                      disabledReason(item),
                      !busy &&
                        `Shift + scroll to adjust ${storage ? "energy" : "power"}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  >
                    <button
                      type="button"
                      className="desktopBuildTechnology"
                      data-build-size={
                        storage
                          ? "storage"
                          : item.name === "Hydro"
                            ? "hydro"
                            : "shared-generator"
                      }
                      aria-disabled={!canChoose(item)}
                      draggable={
                        !!onProjectDrag &&
                        !busy &&
                        (sites.get(item.name)?.minimumDue ?? Infinity) <= cash
                      }
                      onDragStart={(event) => {
                        if (!event.currentTarget.draggable || !onProjectDrag) {
                          event.preventDefault();
                          return;
                        }
                        event.dataTransfer.effectAllowed = "copy";
                        event.dataTransfer.setData(
                          "application/x-electrify-project",
                          "",
                        );
                        dismiss();
                        onProjectDrag(selectProject(item));
                      }}
                      onDragEnd={() => onProjectDrag?.(undefined)}
                      aria-label={`Choose sites for ${item.name}`}
                      aria-pressed={project?.name === item.name}
                      aria-keyshortcuts="ArrowRight"
                      aria-describedby={`${previewHintId}${previewName === item.name ? ` ${previewId}` : ""}`}
                      onMouseOver={rememberTooltipRequest}
                      onTouchStart={rememberTooltipRequest}
                      onFocus={(event) => show(item, event.currentTarget)}
                      onKeyDown={(event) => {
                        if (event.key !== "ArrowRight" || busy) return;
                        event.preventDefault();
                        show(item, event.currentTarget);
                        setPreviewEntry((value) => value + 1);
                      }}
                      onClick={() => {
                        if (busy) return;
                        if (project?.name === item.name) {
                          dismiss();
                          onProject?.(undefined);
                        } else {
                          choose(item);
                        }
                      }}
                    >
                      <img
                        src={`/images/${item.name.toLowerCase()}.svg`}
                        draggable={false}
                        alt=""
                      />
                    </button>
                  </Tooltip>
                </div>
              ))}
          </section>
        ))}
      </div>
      {sizing && !buildGuide && (
        <section
          className="desktopBuildSizePopover"
          data-category={sizing.category}
          data-escape-overlay="true"
          id={sizingId}
          ref={sizingPanel}
          aria-label={`${sizeControlLabel(sizing.category === "storage")} sizing`}
          style={{ top: sizingTop }}
          onMouseEnter={clearTimer}
          onMouseLeave={leaveSizing}
        >
          <input
            ref={sizingInput}
            type="range"
            aria-describedby={
              sizing.category === "storage" ? `${sizingId}-hint` : undefined
            }
            aria-label={
              sizing.category === "storage"
                ? "Storage capacity"
                : "Generator capacity"
            }
            aria-valuetext={
              sizing.category === "storage"
                ? formatWattHours(sliderTickToW(storageSize))
                : formatWatts(generatorControlWatts)
            }
            min={
              sizing.category === "storage" ? storageBounds.min : generatorMin
            }
            max={
              sizing.category === "storage"
                ? storageBounds.max
                : generatorControlMax
            }
            step={1}
            value={
              sizing.category === "storage" ? storageSize : generatorSliderTick
            }
            disabled={busy}
            onChange={(event) => {
              if (busy) return;
              const tick = Number(event.target.value);
              if (sizing.category === "storage") setStorageSize(tick);
              else {
                clearTimeout(wheelCommitTimer.current);
                if (hydroEngaged) resizeHydro(tick);
                else setGeneratorSize(tick);
              }
            }}
            onKeyDown={(event) => {
              if (sizing.category !== "generator") return;
              if (event.key !== "End" && event.key !== "Home") return;
              event.preventDefault();
              const tick =
                event.key === "End" ? generatorControlMax : generatorMin;
              if (hydroEngaged) resizeHydro(tick);
              else setGeneratorSize(tick);
            }}
            onPointerUp={(event) => {
              const tick = Number(event.currentTarget.value);
              if (sizing.category === "generator") commitGeneratorPower(tick);
              else commitStorageEnergy(tick);
            }}
            onKeyUp={(event) => {
              const tick = Number(event.currentTarget.value);
              if (sizing.category === "generator") commitGeneratorPower(tick);
              else commitStorageEnergy(tick);
            }}
          />
          {sizing.category === "storage" && (
            <p id={`${sizingId}-hint`}>
              Set energy capacity in MWh. Compare the resulting Discharge power
              (MW) and duration in the preview.
            </p>
          )}
        </section>
      )}
      {facility && (
        <section
          key={facility.name}
          className="desktopBuildPreview"
          data-escape-overlay="true"
          aria-label={`${facility.name} technology preview`}
          id={previewId}
          ref={previewPanel}
          tabIndex={-1}
          onMouseEnter={clearTimer}
          onMouseLeave={leave}
        >
          <div className="desktopBuildPreviewScroll">
            <ul>
              {isStorage(facility) ? (
                <StorageBuildItem
                  preview
                  previewSiteIssue={previewSiteIssue}
                  previewComparison={previewComparison}
                  game={game}
                  cash={cash}
                  interestRate={game.interestRate}
                  location={game.location}
                  storage={facility}
                  minimumBuildCost={Infinity}
                  territoryAvailability={siteAvailability}
                  territoryId={ownedSite?.territoryId}
                  tileId={ownedSite?.id}
                  lockedTile={!!ownedSite}
                  onUseMaxSize={(size) => choose(facility, size)}
                  onBuild={() => undefined}
                />
              ) : (
                <GeneratorBuildItem
                  preview
                  previewSiteIssue={previewSiteIssue}
                  previewComparison={previewComparison}
                  game={game}
                  generator={facility}
                  date={game.date}
                  seed={game.seed}
                  location={game.location}
                  cash={cash}
                  interestRate={game.interestRate}
                  hydroAvailability={
                    facility.name === "Hydro" &&
                    (!quote?.facility || quote.owned)
                      ? game.multiplayer?.territorial
                        ? multiplayerHydroAvailability(
                            planningGame,
                            facility.peakW,
                            siteId,
                          )
                        : getHydroAvailability(
                            game,
                            facility.peakW,
                            ownedSite?.territoryId,
                            ownedSite?.id ?? siteId,
                          )
                      : undefined
                  }
                  forecastPending={!forecast}
                  outputShape={expectedMonthlyOutputShape(
                    facility,
                    forecast?.timeline ?? [],
                    {
                      game,
                      tileId:
                        quote?.facility || catalogueMode ? siteId : undefined,
                    },
                  )}
                  territoryAvailability={siteAvailability}
                  territoryId={ownedSite?.territoryId}
                  tileId={ownedSite?.id}
                  lockedTile={!!ownedSite}
                  resilienceOptions={resilienceBuildOptions(facility, game)}
                  withResilience={
                    catalogueMode
                      ? (selection) =>
                          withResilienceOptions(facility, game, selection)
                      : undefined
                  }
                  onUseSiteMaximum={(size) => choose(facility, size)}
                  onUseMaxSize={(size) => choose(facility, size)}
                  onBuild={() => undefined}
                />
              )}
            </ul>
          </div>
        </section>
      )}
    </aside>
  );
}
