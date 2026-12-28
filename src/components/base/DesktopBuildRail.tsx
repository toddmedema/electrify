import { tileFitsFacility } from "../../helpers/TerritoryTiles";
import * as React from "react";
import { Button } from "@mui/material";
import {
  hasNavigationFocus,
  restoreToolTriggerFocus,
} from "../../FocusVisibility";
import type { TutorialBuildGuide } from "../../data/TutorialMap";
import { getLegacyBuildBounds } from "../../data/LegacyEra";

import { regionalLandPricePerAcre } from "../../data/RegionalLandValues";
import { GENERATORS, STORAGE } from "../../data/Facilities";
import { getHydroAvailability } from "../../data/HydroSites";
import {
  isStorage,
  type FacilityShoppingType,
  type GameType,
  type TerritoryTileId,
} from "../../Types";
import { isCityTerrain } from "../../helpers/CityTerrain";
import {
  sliderTickToW,
  wToSliderTick,
  forecastOrderTick,
  STORAGE_SLIDER_BOUNDS,
} from "../../helpers/BuildSizing";
import { formatWatts, formatWattHours } from "../../helpers/Format";
import { currentTick } from "../../helpers/GameSelectors";
import {
  catalogueSlider,
  catalogueSiteAvailability,
  oceanBuildSite,
  getBuildAvailability,
  NO_SITES,
  noBuildSites,
} from "./BuildAvailability";
import { buildRailSiteReason } from "./BuildRailAvailability";
import {
  multiplayerClaimQuotes,
  multiplayerClaimRoutes,
  multiplayerBuildAvailability,
  multiplayerHydroAvailability,
  multiplayerOwnedTileIds,
  multiplayerTerritoryTile,
  withMultiplayerProjectClaims,
} from "../../helpers/MultiplayerTerritory";
import { purchaseTerms } from "../../helpers/Financials";
import { offshoreDistance } from "../../helpers/OffshoreWind";
import { hasVisibleEscapeOverlay } from "./VisibleEscapeOverlay";
import { expectedMonthlyOutputShape } from "../../helpers/ExpectedOutput";
import {
  resilienceBuildOptions,
  withResilienceOptions,
} from "../../helpers/Hazards";
import {
  projectSiteQuote,
  selectProject,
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
import { useBuildSize, generatorSizeKey } from "./GameToolMemory";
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
        ? [{ tileId: siteId, claim: undefined }]
        : [
            ...multiplayerOwnedTileIds(game).map((tileId) => ({
              tileId,
              claim: undefined,
            })),
            ...multiplayerClaimQuotes(game)
              .sort((a, b) => a.price - b.price)
              .map((claim) => ({ tileId: claim.tileId, claim })),
          ]
      ).flatMap(({ tileId: id, claim }) => {
        const tile = multiplayerTerritoryTile(game, id);
        if (!tile || occupied.has(id)) return [];
        const landPrice = regionalLandPricePerAcre(
          tile.landMarket ?? game.location,
          game.date.year,
          isCityTerrain(tile),
        );
        return [{ tile, claim, priceGroup: `${tile.terrain}:${landPrice}` }];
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
  // Routing is a search of the whole board, so do it once for every option.
  const routes = multiplayer ? multiplayerClaimRoutes(game) : undefined;
  const cheapestDue = (facility: FacilityShoppingType) => {
    if (!territorialSites) return amountDue(facility);
    const project = selectProject(facility);
    const pricedGroups = new Set<string>();
    let minimum = Infinity;
    for (const { tile, claim, priceGroup } of territorialSites) {
      if (!tileFitsFacility(tile, project)) continue;
      let group = priceGroup;
      if (facility.fuel === "Offshore Wind" && siteId === undefined) {
        // A claim can reveal nearer land. Group by the coast that this
        // placement alone would reveal, just as projectSiteQuote prices it.
        const placement = claim
          ? withMultiplayerProjectClaims(game, [claim])
          : game;
        group += `:${offshoreDistance(placement, tile.id)}`;
      }
      if (pricedGroups.has(group)) continue;
      const quote = projectSiteQuote(
        game,
        project,
        tile.id,
        routes?.get(tile.id),
      );
      if (!quote.facility) continue;
      // For this terrain and land market, the first valid quote has the lowest claim fee.
      // Named Hydro sites have individual inventory and capacity checks.
      if (facility.name !== "Hydro") pricedGroups.add(group);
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
            : noBuildSites(facility, availability, hydroAvailability)
              ? NO_SITES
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

/** The chosen dam owns the cap even when the open plant needs to shrink. */
function hydroSliderMaxW(
  game: GameType,
  watts: number,
  siteId?: TerritoryTileId,
): number | undefined {
  const availability = game.multiplayer?.territorial
    ? multiplayerHydroAvailability(game, watts, siteId)
    : getHydroAvailability(game, watts, undefined, siteId);
  const cap = availability.pinnedToTile
    ? availability.tileSite?.maxPeakW
    : availability.largest?.maxPeakW;
  return cap && cap > 0 ? cap : undefined;
}

/** A catalogue of technology identities; only the active preview mounts a full build card. */
export default function DesktopBuildRail({
  slideIn,
  onWidthChange,
  game,
  project,
  siteId,
  buildGuide,
  busy,
  focusRequest,
  onFocusHandled,
  onGeneratorPowerCommit,
  onStorageEnergyCommit,
  onProject,
  onHydroSize,
  onProjectDrag,
}: {
  slideIn?: boolean;
  game: GameType;
  project?: ProjectSelection;
  siteId?: TerritoryTileId;
  buildGuide?: TutorialBuildGuide;
  busy: boolean;
  onWidthChange?: (width: number) => void;
  focusRequest: number;
  onFocusHandled?: () => void;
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

  const territorial = !!game.multiplayer?.territorial;
  const legacyBounds = getLegacyBuildBounds(game);
  const pricingKey = `${signature(game)}|${game.interestRate}|${!!game.multiplayer?.buildingStartingGrid}|${JSON.stringify(game.multiplayer?.tileOwners)}|${game.multiplayer?.territorial?.claims.length ?? 0}`;
  const planningGame = React.useMemo(
    () =>
      territorial
        ? withMultiplayerProjectClaims(game, multiplayerClaimQuotes(game))
        : game,
    // Quoting depends on current ownership and the facility planning inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pricingKey, territorial],
  );
  // Limit discovery depends on the planning inputs, never the currently selected size.
  const { power, energy } = React.useMemo(() => {
    const sites = catalogueSiteAvailability(planningGame, siteId);
    const era = getLegacyBuildBounds(planningGame);
    const minTick = era ? wToSliderTick(era.minW) : 0;
    return {
      power: catalogueSlider(
        GENERATORS(
          planningGame,
          sliderTickToW(minTick),
          [],
          [],
          [],
          [],
          undefined,
          siteId,
        ),
        sites,
        { minTick, maxTick: era ? wToSliderTick(era.maxW) : 34 },
      ),
      energy: catalogueSlider(
        STORAGE(
          planningGame,
          sliderTickToW(STORAGE_SLIDER_BOUNDS.minTick),
          siteId,
        ),
        sites,
        STORAGE_SLIDER_BOUNDS,
      ),
    };
  }, [planningGame, siteId]);
  const { minTick: generatorMin, maxTick: generatorMax } = power;
  const [generatorTick, setGeneratorSize] = useBuildSize(
    generatorSizeKey("project.generators", game.campaign?.generationIndex),
    legacyBounds ? forecastOrderTick(game, legacyBounds) : 10,
  );
  const generatorSize = Math.min(
    generatorMax,
    Math.max(generatorMin, generatorTick),
  );
  const [hydroSize, setHydroSize] = React.useState<number>();
  const hydroProject = project?.name === "Hydro" ? project : undefined;
  const hydroEngaged = previewName === "Hydro" || !!hydroProject;
  if (!hydroEngaged && hydroSize !== undefined) setHydroSize(undefined);
  const hydroWatts =
    hydroProject?.peakW ?? hydroSize ?? power.sizeAt(generatorSize);
  const hydroCapW = hydroEngaged
    ? hydroSliderMaxW(game, hydroWatts, siteId)
    : undefined;
  // A site limit between standard steps gets a final position of its own.
  const hydroCapTick =
    hydroCapW === undefined
      ? undefined
      : wToSliderTick(hydroCapW) +
        Number(sliderTickToW(wToSliderTick(hydroCapW)) < hydroCapW);
  const generatorWatts = React.useCallback(
    (tick: number) =>
      hydroCapW !== undefined && tick === hydroCapTick
        ? hydroCapW
        : hydroCapW !== undefined
          ? sliderTickToW(tick)
          : power.sizeAt(tick),
    [hydroCapTick, hydroCapW, power],
  );
  const generatorControlMax =
    hydroCapTick === undefined
      ? generatorMax
      : Math.max(generatorMin, hydroCapTick);
  const generatorControlWatts = hydroEngaged
    ? hydroWatts
    : power.sizeAt(generatorSize);
  const generatorControlTick = hydroEngaged
    ? hydroWatts === hydroCapW
      ? generatorControlMax
      : wToSliderTick(hydroWatts)
    : generatorSize;
  const generatorSliderTick = Math.min(
    generatorControlMax,
    Math.max(generatorMin, generatorControlTick),
  );
  const resizeHydro = (tick: number) => {
    if (hydroProject && onHydroSize)
      onHydroSize({ ...hydroProject, peakW: generatorWatts(tick) });
    else setHydroSize(generatorWatts(tick));
  };
  const generatorControls = {
    min: generatorMin,
    max: generatorControlMax,
    tick: generatorControlTick,
    resizeHydro: hydroEngaged ? resizeHydro : undefined,
  };
  const generatorBounds = React.useRef(generatorControls);
  generatorBounds.current = generatorControls;
  const wheelCommitTimer = React.useRef<ReturnType<typeof setTimeout>>();
  const commitGeneratorPower = React.useCallback(
    (watts: number) => {
      clearTimeout(wheelCommitTimer.current);
      onGeneratorPowerCommit?.(watts);
    },
    [onGeneratorPowerCommit],
  );
  const [storageTick, setStorageSize] = useBuildSize("project.storage", 18);
  const storageSize = Math.max(
    energy.minTick,
    Math.min(energy.maxTick, storageTick),
  );
  const commitStorageEnergy = React.useCallback(
    (tick: number) => {
      clearTimeout(wheelCommitTimer.current);
      onStorageEnergyCommit?.(energy.sizeAt(tick));
    },
    [onStorageEnergyCommit, energy],
  );
  const forecast = useBuildForecast(game);
  const previewId = React.useId();
  const previewHintId = React.useId();
  const sizingId = React.useId();
  const offshoreOnly = oceanBuildSite(planningGame, siteId);
  const options = React.useMemo<FacilityShoppingType[]>(() => {
    const catalogue = (watts: number) =>
      [
        ...GENERATORS(
          planningGame,
          watts,
          forecast?.windSpeeds ?? [],
          forecast?.solarIrradiances ?? [],
          forecast?.offshoreWindSpeeds ?? [],
          forecast?.airborneWindSpeeds ?? [],
          undefined,
          siteId,
        ),
        ...STORAGE(
          planningGame,
          buildGuide?.storage ? buildGuide.size : energy.sizeAt(storageSize),
          siteId,
        ),
        // Planning inputs, rather than clock ticks or map focus, own catalogue pricing.
      ]
        .filter(({ name }) => !offshoreOnly || name === "Offshore Wind")
        .filter(({ name }) => !buildGuide || name === buildGuide.name)
        .sort(
          (a, b) =>
            technologyOrder.indexOf(a.name) - technologyOrder.indexOf(b.name),
        );
    const sharedWatts =
      buildGuide && !buildGuide.storage
        ? buildGuide.size
        : power.sizeAt(generatorSize);
    const sized = catalogue(sharedWatts);
    if (!hydroEngaged || buildGuide) return sized;
    if (hydroWatts === sharedWatts) return sized;
    const hydro = GENERATORS(
      planningGame,
      hydroWatts,
      forecast?.windSpeeds ?? [],
      forecast?.solarIrradiances ?? [],
      forecast?.offshoreWindSpeeds ?? [],
      forecast?.airborneWindSpeeds ?? [],
      undefined,
      siteId,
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
    siteId,
    buildGuide,
  ]);
  const sites = React.useMemo(
    () => catalogueSites(game, planningGame, options, siteId),
    // Cash changes every tick. Site eligibility and prices use the planning inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pricingKey, planningGame, options, siteId],
  );
  React.useLayoutEffect(() => {
    const railElement = rail.current;
    const list = technologyList.current;
    if (!railElement || !list) return;
    const measure = () => {
      onWidthChange?.(railElement.offsetWidth);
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
    return () => {
      observer.disconnect();
      onWidthChange?.(0);
    };
  }, [condensed, options, onWidthChange]);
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
  // Rebinding wheel listeners for another site must preserve the gesture.
  // Commit the displayed size using the new site's limits and callbacks.
  const generatorWheelCommit = React.useRef<() => void>();
  const storageWheelCommit = React.useRef<() => void>();
  React.useLayoutEffect(() => {
    generatorWheelCommit.current = () =>
      commitGeneratorPower(power.sizeAt(generatorSize));
    storageWheelCommit.current = () => commitStorageEnergy(storageSize);
  });
  React.useEffect(
    () => () => clearTimeout(wheelCommitTimer.current),
    [busy, showSizeControls],
  );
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
        ? { min: energy.minTick, max: energy.maxTick }
        : resizeHydro
          ? controls
          : { min: generatorMin, max: generatorMax };
      const step = Math.sign(delta);
      const clamp = (tick: number) => Math.max(min, Math.min(max, tick));
      const advance = (tick: number) => clamp(clamp(tick) + step);
      if (isStorageSize) setStorageSize(advance);
      else if (resizeHydro) {
        const tick = Math.max(min, Math.min(max, controls.tick + step));
        controls.tick = tick;
        resizeHydro(tick);
      } else setGeneratorSize(advance);
      // Wheel and trackpad gestures can pass through the taught size before the player stops.
      if (!isStorageSize && onGeneratorPowerCommit && !resizeHydro) {
        clearTimeout(wheelCommitTimer.current);
        wheelCommitTimer.current = setTimeout(
          () => generatorWheelCommit.current?.(),
          WHEEL_COMMIT_DELAY_MS,
        );
      } else if (isStorageSize && onStorageEnergyCommit) {
        clearTimeout(wheelCommitTimer.current);
        wheelCommitTimer.current = setTimeout(
          () => storageWheelCommit.current?.(),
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
    };
  }, [
    busy,
    generatorMin,
    generatorMax,
    energy,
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
      onFocusHandled?.();
    }
  }, [focusRequest, dismiss, onFocusHandled]);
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
        : (isStorage(option)
            ? STORAGE(planningGame, size, siteId)
            : GENERATORS(planningGame, size, [], [], [], [], undefined, siteId)
          ).find(({ name }) => name === option.name);
    if (!selected) return;
    const quoted = (
      size === requested
        ? sites
        : catalogueSites(game, planningGame, [selected], siteId)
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
    if (!territorial || !hasPreview || !siteId) return undefined;

    return new Map(
      options.map((item) => [
        item.name,
        projectSiteQuote(game, selectProject(item), siteId),
      ]),
    );
    // The same planning inputs own the inspected-site quotes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pricingKey, options, hasPreview, siteId, territorial]);
  const quote = option && siteQuotes?.get(option.name);
  const facility = quote?.facility ?? option;
  const quotedSiteIssue = !quote?.facility && quote?.reason;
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
        : disabledReason(option);
  const { dollarsPerkWh } = game;
  const previewComparison = React.useMemo(() => {
    if (!facility) return undefined;
    const sameTypeAndSize = (item: FacilityShoppingType) =>
      isStorage(facility)
        ? isStorage(item) && item.peakWh === facility.peakWh
        : !isStorage(item) && item.peakW === facility.peakW;
    const peers = options
      .filter(sameTypeAndSize)
      .filter((item) => (sites.get(item.name)?.minimumDue ?? Infinity) <= cash);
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
    siteId,
    cash,
    sites,
    forecast,
    dollarsPerkWh,
  ]);
  const technologyGroups = offshoreOnly
    ? [false]
    : buildGuide
      ? [!!buildGuide.storage]
      : [false, true];
  const sizeControl = (storage: boolean) => {
    const category = storage ? "storage" : "generator";
    const label = sizeControlLabel(storage);
    const value = storage
      ? formatWattHours(energy.sizeAt(storageSize))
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
      data-slide-in={slideIn || undefined}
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
            aria-label={
              sizing.category === "storage"
                ? "Storage capacity"
                : "Generator capacity"
            }
            aria-valuetext={
              sizing.category === "storage"
                ? formatWattHours(energy.sizeAt(storageSize))
                : formatWatts(generatorControlWatts)
            }
            min={sizing.category === "storage" ? energy.minTick : generatorMin}
            max={
              sizing.category === "storage"
                ? energy.maxTick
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
              if (sizing.category === "generator")
                commitGeneratorPower(generatorWatts(tick));
              else commitStorageEnergy(tick);
            }}
            onKeyUp={(event) => {
              const tick = Number(event.currentTarget.value);
              if (sizing.category === "generator")
                commitGeneratorPower(generatorWatts(tick));
              else commitStorageEnergy(tick);
            }}
          />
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
                    facility.name === "Hydro"
                      ? game.multiplayer?.territorial
                        ? multiplayerHydroAvailability(
                            planningGame,
                            facility.peakW,
                            siteId,
                          )
                        : getHydroAvailability(
                            game,
                            facility.peakW,
                            undefined,
                            siteId,
                          )
                      : undefined
                  }
                  forecastPending={!forecast}
                  outputWeather={forecast?.timeline}
                  outputShape={expectedMonthlyOutputShape(
                    facility,
                    forecast?.timeline ?? [],
                    { game, tileId: siteId },
                  )}
                  resilienceOptions={resilienceBuildOptions(facility, game)}
                  withResilience={(selection) =>
                    withResilienceOptions(facility, game, selection)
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
