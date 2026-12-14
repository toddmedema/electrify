import {
  isControllerKey,
  isVisibleInputElement,
} from "../../desktop/InputNavigation";
import { controllerMapPanEvent, type MapPan } from "../../desktop/MapPan";
import { restoreToolTriggerFocus } from "../../FocusVisibility";
import { couchPlayerColor } from "../../couch/PlayerColor";
import * as React from "react";
import { Button, useTheme } from "@mui/material";
import { Tooltip } from "../base/ThemedTooltip";
import ConceptIcon from "../base/ConceptIcon";
import UtilityLogoIcon from "../base/UtilityLogoIcon";
import { playerColor } from "../base/PlayerColor";
import { utilityBranding } from "../../helpers/UtilityBranding";
import RapidConnectionIcon from "../base/RapidConnectionIcon";
import type { GameType, TerrainType, TerritoryId } from "../../Types";
import { isLandTerritoryId } from "../../data/Territories";
import {
  isValleyBoardTile,
  isValleyWaterScenery,
  type TerritoryTileDefinition,
} from "../../data/TerritoryTiles";
import { terrainLabel } from "../../data/TerrainLabels";
import { getHydroSite } from "../../data/HydroSites";
import { formatWatts } from "../../helpers/Format";
import {
  territoryMapTileKey,
  type TerritoryMapTileKey,
  type TerritoryTileView,
} from "../../helpers/TerritoryMapState";
import {
  formatConnectionDuration,
  tileConnectionLabel,
  tileConnectionProgress,
} from "../../helpers/TerritoryConnections";
import { mapConnectionQuotes } from "../../helpers/MapConnections";
import { cityGrowthAt, type CityGrowthSector } from "../../helpers/CityDemand";
import {
  projectSiteCapitalCost,
  type ProjectSelection,
  type ReadyProjectSite,
} from "../../helpers/ProjectBuild";
import {
  projectPlacementNote,
  projectSiteSizeIssue,
  supportingSizeLimit,
} from "../../helpers/SiteLimitCopy";
import { TUTORIAL_MAP_FOCUS } from "../../data/TutorialMap";
import { getSunriseSunset, MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { currentTick } from "../../helpers/GameSelectors";
import { isSoloRegionalGame } from "../../helpers/ExpansionContext";
import type { RendererState } from "../base/territory-3d/TerritoryCanvas3D";
import useTerritoryCamera, { PAN_OVERSCAN } from "./useTerritoryCamera";
import { isRegionalMultiplayerVersion } from "../../data/MultiplayerRegions";
import { readMapWeather } from "../base/territory-3d/MapWeather";
import WeatherAtmosphere from "../base/territory-3d/WeatherAtmosphere";
import { useAppDispatch, useAppSelector } from "../../Store";
import { setMapFocus } from "../../reducers/UI";
import {
  citySizeLabel,
  formatTerrainPercent,
  tileHasConstructionTechnology,
} from "../base/TerritoryTileFacts";
import {
  hasTerritoryNetwork,
  tileFitsFacility,
} from "../../helpers/TerritoryTiles";
import {
  facilityMapStatus,
  needsSubmergedCable,
} from "../base/FacilityMapStatus";
import useFacilityMapMotion from "../base/useFacilityMapMotion";
import { useMapCovered } from "../base/WorkspaceMapRendering";
import FacilityMapStatusArtwork from "../base/FacilityMapStatusArtwork";
import MapStatusLayers from "../base/MapStatusLayers";
import { GameToolMemoryContext, useToolState } from "../base/GameToolMemory";
import { hasVisibleEscapeOverlay } from "../base/VisibleEscapeOverlay";
import { useGameWorkspaceLayout } from "../base/GameWorkspaceContext";
import { useMoney } from "../base/CurrencyContext";
import { useTerritoryTilePurchases } from "../base/TerritoryTilePurchases";
import {
  HEX_WIDTH,
  HEX_HEIGHT,
  hexCenter,
  hexFacePath,
  hexNearestTo,
  hexStepToward,
  hexWires,
  foregroundOrigin,
  type HexPosition,
  type HexWire,
} from "../base/TerritoryHexGeometry";
import {
  TERRITORY_OWNER_PALETTE,
  territoryTileLabel,
  valleyDevelopmentLabel,
  tilePurchaseBenefitLabel,
  territoryOwnerColor,
  territoryPeerColors,
} from "../base/TerritoryMapLayout";
import "./TerritoryMapWorkspace.scss";

const TerritoryScene3D = React.lazy(
  () =>
    import(
      /* webpackChunkName: "territory-scene" */ "../base/territory-3d/TerritoryScene3D"
    ),
);
const RENDERER_MESSAGES = {
  loading: "Loading 3D map…",
  lost: "3D graphics disconnected. Waiting to reconnect.",
  unavailable: "The 3D map is unavailable. WebGL2 is required.",
  failed: "The 3D map couldn’t load.",
};
const COMPLETION_FLASH_MS = 900;
const HANDOVER_CAMERA_SHIFT_MS = 600;
// Widen all nine openings while keeping the final board's phone targets at least 44px high.
const LEGACY_ZOOM_STEP = 0.045;
// One arrow-key press moves the map about a hex. Key repeat carries it across the territory.
const ARROW_PAN_PX = 120;
const MAP_CAMERA_MEMORY = "network.camera";

const CITY_GROWTH_LABEL: Record<CityGrowthSector, string> = {
  Residential: "homes",
  Commercial: "shops",
  Industrial: "workshops",
};

class MapSceneBoundary extends React.Component<
  { children: React.ReactNode; onError: () => void },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Preserve semantic topology/membership across tick snapshots and small camera moves. */
function useStableArray<T>(next: T[], equal: (a: T, b: T) => boolean): T[] {
  const retained = React.useRef(next);
  if (
    next.length !== retained.current.length ||
    next.some((item, i) => !equal(item, retained.current[i]))
  )
    retained.current = next;
  return retained.current;
}
/** Unclaimed board land the player can connect to once their territory reaches it. */
function isConnectableBuildLand(tile: TerritoryTileDefinition): boolean {
  return (
    isLandTerritoryId(tile.territoryId) &&
    isValleyBoardTile(tile.id) &&
    !isValleyWaterScenery(tile)
  );
}
/** Distant unclaimed build land earns a connect-first hint instead of a dead end. */
export function projectSiteHoverReason(
  game: GameType,
  view: TerritoryTileView,
  project?: ProjectSelection,
): string {
  const namedHydro =
    project?.fuel === "Hydro" &&
    project.peakWh === undefined &&
    !!(view.tile.hydroSiteId || view.tile.inheritedDam);
  if (
    project &&
    (hasTerritoryNetwork(game) ||
      !!game.multiplayer?.territorial ||
      namedHydro) &&
    !view.reserved &&
    !view.connection &&
    (view.owned || !view.ownerKey)
  ) {
    const sizeIssue = projectSiteSizeIssue(view.tile, project);
    if (sizeIssue) return sizeIssue;
  }
  return project &&
    hasTerritoryNetwork(game) &&
    !view.owned &&
    !view.ownerKey &&
    !view.reserved &&
    view.visibilityDistance > 1 &&
    isConnectableBuildLand(view.tile) &&
    tileFitsFacility(view.tile, project)
    ? "Connect to this tile to build here"
    : "Unavailable for this project";
}
function placingConventionalHydro(project?: ProjectSelection): boolean {
  return project?.fuel === "Hydro" && project.peakWh === undefined;
}
function hydroSiteHover(tile: TerritoryTileDefinition): string | undefined {
  if (!tile.hydroSiteId) return undefined;
  const site = getHydroSite(tile.hydroSiteId);
  return site
    ? `${site.name} · ${formatWatts(tile.maxPeakW, 6)} max`
    : undefined;
}
function waterCrossing(tile: TerritoryTileDefinition): boolean {
  return (
    (tile as TerritoryTileDefinition & { waterRightOfWay?: boolean })
      .waterRightOfWay === true
  );
}
function sameTile(a: TerritoryTileView["tile"], b: TerritoryTileView["tile"]) {
  return (
    a === b ||
    (a.id === b.id &&
      a.territoryId === b.territoryId &&
      a.q === b.q &&
      a.r === b.r &&
      a.terrain === b.terrain &&
      a.urbanRiver === b.urbanRiver &&
      a.waterMask === b.waterMask &&
      a.passageOnly === b.passageOnly &&
      a.bankedWater === b.bankedWater &&
      a.seasonalLake === b.seasonalLake &&
      a.schematicResource === b.schematicResource &&
      (a.city
        ? a.city.size === b.city?.size && a.city.name === b.city.name
        : !b.city &&
          a.siteKind === b.siteKind &&
          a.maxPeakW === b.maxPeakW &&
          a.startingAssetId === b.startingAssetId &&
          a.hydroSiteId === b.hydroSiteId &&
          a.inheritedDam?.hydroSiteId === b.inheritedDam?.hydroSiteId))
  );
}

type MapStyle = React.CSSProperties & {
  "--territory-owner-color"?: string;
  "--territory-hover-color"?: string;
};
export interface MapTileMenuTarget {
  key: TerritoryMapTileKey;
  top: number;
  left: number;
}

function uncoveredMapCenterShift(viewport: HTMLElement | null, scale: number) {
  if (!viewport || scale <= 0) return { x: 0, y: 0 };
  const map = viewport.getBoundingClientRect();
  if (map.width <= 0 || map.height <= 0) return { x: 0, y: 0 };
  type Region = Pick<DOMRect, "left" | "right" | "top" | "bottom">;
  let free: Region[] = [map];
  const panels = viewport
    .closest(".gameStage")
    ?.querySelectorAll<HTMLElement>(".gameToolPanel, .desktopBuildRail");
  const area = ({ left, right, top, bottom }: Region) =>
    Math.max(0, right - left) * Math.max(0, bottom - top);
  panels?.forEach((panel) => {
    if (panel.closest("[hidden]")) return;
    const box = panel.getBoundingClientRect();
    if (box.width < 8 || box.height < 8) return;
    free = free.flatMap((region) => {
      const { left, right, top, bottom } = region;
      if (
        box.right <= left ||
        box.left >= right ||
        box.bottom <= top ||
        box.top >= bottom
      )
        return [region];
      // Each strip excludes the panel while keeping the full span along the open edge.
      return [
        { left, right: box.left, top, bottom },
        { left: box.right, right, top, bottom },
        { left, right, top, bottom: box.top },
        { left, right, top: box.bottom, bottom },
      ].filter((region) => area(region) > 0);
    });
  });
  const { left, right, top, bottom } =
    free.reduce<Region | undefined>(
      (largest, region) =>
        !largest || area(region) > area(largest) ? region : largest,
      undefined,
    ) ?? map;
  return {
    x: ((left + right) / 2 - (map.left + map.right) / 2) / scale,
    y: ((top + bottom) / 2 - (map.top + map.bottom) / 2) / scale,
  };
}

interface Props {
  game: GameType;
  views: readonly TerritoryTileView[];
  authoredInland?: true;
  regional?: boolean;
  highlightedFacilityId?: number | null;
  detailFacilityId?: number | null;
  selected?: TerritoryMapTileKey;
  inspected?: TerritoryMapTileKey;
  onSelect: (id: TerritoryMapTileKey, inspect?: boolean) => false | void;
  onCloseInspection?: (restoreTileFocus?: boolean) => void;
  onCloseProject?: (event: KeyboardEvent) => void;
  inspectionWindow?: "front" | "background";
  onDeselect?: () => void;
  onTileMenu?: (anchor: MapTileMenuTarget) => void;
  dismissInspectionOnBlank?: boolean;
  projectPlanning?: boolean;
  projectPending?: boolean;
  previewConnections?: boolean;
  canBuyConnection?: boolean;
  project?: ProjectSelection;
  projectSites?: ReadonlyMap<TerritoryMapTileKey, ReadyProjectSite>;
  guidedSite?: TerritoryMapTileKey;
  guidedSitePrompt?: HTMLParagraphElement | null;
  onProjectDrop?: (key: TerritoryMapTileKey) => void;
  projectWindOutput?: Partial<Record<TerrainType, number>>;
}
export default function TerritoryHexMap({
  game,
  views,
  authoredInland,
  regional = false,
  highlightedFacilityId,
  detailFacilityId,
  selected,
  inspected,
  onSelect,
  onCloseInspection,
  onCloseProject,
  inspectionWindow,
  onDeselect,
  onTileMenu,
  dismissInspectionOnBlank,
  projectPlanning = false,
  projectPending = false,
  previewConnections = false,
  canBuyConnection = true,
  project,
  projectSites,
  guidedSite,
  guidedSitePrompt,
  onProjectDrop,
  projectWindOutput,
}: Props) {
  const territorial = game.multiplayer?.territorial;
  const showingProjectSites = projectPlanning || !!onProjectDrop;
  const mapId = React.useId();
  const workspace = useGameWorkspaceLayout();
  const dark = useTheme().palette.mode === "dark";
  const webGLAvailable = typeof WebGL2RenderingContext !== "undefined";
  const [rendererState, setRendererState] = React.useState<
    RendererState | "failed"
  >(webGLAvailable ? "loading" : "unavailable");
  const threeDReady = rendererState === "ready";
  const covered = useMapCovered();
  const motion = useFacilityMapMotion(game.speed, covered);
  const weather = React.useMemo(() => readMapWeather(game), [game]);
  const now = currentTick(game);
  const cityService =
    now && now.demandW > 0
      ? Math.max(0, Math.min(1, now.supplyW / now.demandW))
      : 1;
  const viewport = React.useRef<HTMLDivElement>(null);
  const stage = React.useRef<HTMLDivElement>(null);
  const buyingControl = React.useRef<HTMLButtonElement>(null);
  const dispatch = useAppDispatch();
  const mapFocus = useAppSelector((state) => state.ui?.mapFocus);
  const highQualityGraphics = useAppSelector(
    (state) => state.settings?.highQualityGraphics ?? false,
  );
  const [completionFlash, setCompletionFlash] = React.useState<{
    tile: TerritoryTileView["tile"];
    sequence: number;
  }>();
  const completionSequence = React.useRef(0);
  React.useEffect(() => {
    if (!completionFlash) return;
    const timeout = window.setTimeout(
      () => setCompletionFlash(undefined),
      COMPLETION_FLASH_MS,
    );
    return () => window.clearTimeout(timeout);
  }, [completionFlash]);
  const runId = useAppSelector((state) => state.ui?.evidenceRunId);
  const { formatPurchasePrice: money } = useMoney();
  const { pendingIds, availableCash, message, purchase } =
    useTerritoryTilePurchases(!regional);
  const [buying, setBuying] = React.useState(false);
  const [previewing, setPreviewing] = React.useState(false);
  const pricePreview = previewConnections && previewing;
  const buyMode = previewConnections
    ? pricePreview
    : canBuyConnection && buying;
  const toggleBuyMode = previewConnections ? setPreviewing : setBuying;
  const closeBuyMode = React.useCallback(() => {
    setBuying(false);
    setPreviewing(false);
  }, []);
  const connectionControlDisabled =
    projectPending || (!previewConnections && !canBuyConnection);
  React.useEffect(() => {
    if (!previewConnections) setPreviewing(false);
    if (!canBuyConnection) setBuying(false);
  }, [canBuyConnection, previewConnections]);
  const [showStatusLayer, setShowStatusLayer] = useToolState(
    "network.showStatusLayer",
    false,
  );
  const [showNames, setShowNames] = useToolState("network.showNames", true);
  const topology = useStableArray(
    views.map((view) => ({
      tile: view.tile,
      offMapRiverEdge: view.offMapRiverEdge,
      ownerKey: view.ownerKey,
      developed: view.developed,
      submerged: needsSubmergedCable(view),
    })),
    (a, b) =>
      sameTile(a.tile, b.tile) &&
      a.offMapRiverEdge === b.offMapRiverEdge &&
      a.ownerKey === b.ownerKey &&
      a.developed === b.developed &&
      a.submerged === b.submerged,
  );
  const tiles = React.useMemo(
    () => topology.map((view) => view.tile),
    [topology],
  );
  /** Board coordinates in hex space, so the controller hover only steps onto real tiles. */
  const board = React.useMemo(() => {
    const coordinates = new Set<string>();
    const keys = new Map<string, TerritoryMapTileKey>();
    for (const view of topology) {
      const { q, r } = view.tile;
      const coordinate = `${q},${r}`;
      coordinates.add(coordinate);
      keys.set(coordinate, territoryMapTileKey(view.tile));
    }
    return { coordinates, keys };
  }, [topology]);
  const {
    seed,
    startingYear,
    location,
    utilityLogo,
    date: { year },
  } = game;
  const seat = game.multiplayer?.seat;
  const utilityLogos = game.multiplayer?.utilityLogos;
  const branding = React.useMemo(
    () => utilityBranding(seed, utilityLogo, utilityLogos, seat),
    [seed, utilityLogo, utilityLogos, seat],
  );
  const cityGrowth = React.useMemo(() => {
    const growth = new Map<TerritoryId, readonly CityGrowthSector[]>();
    if (regional) return growth;
    for (const tile of tiles) {
      if (!tile.city) continue;
      const sectors = cityGrowthAt(
        { seed, startingYear, location },
        year,
        tile.territoryId,
      );
      if (sectors.length) growth.set(tile.territoryId, sectors);
    }
    return growth;
  }, [tiles, seed, startingYear, location, year, regional]);
  const byKey = React.useMemo(
    () => new Map(views.map((view) => [territoryMapTileKey(view.tile), view])),
    [views],
  );
  const purchaseQuotes = React.useMemo(
    () =>
      buyMode && !showingProjectSites
        ? mapConnectionQuotes(game, views)
        : undefined,
    [buyMode, showingProjectSites, game, views],
  );
  const showCityLabels =
    showNames && !pricePreview && !projectSites?.size && !purchaseQuotes?.size;
  React.useEffect(() => {
    if (projectPlanning) closeBuyMode();
  }, [closeBuyMode, projectPlanning]);
  const activeSelected = selected && byKey.has(selected) ? selected : undefined;
  React.useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.repeat ||
        event.defaultPrevented ||
        // Keyboard dismissal belongs to the window stack. Controller Back
        // exits a front inspector to the toolbar, just like rapid connection.
        (inspectionWindow &&
          (inspectionWindow !== "front" ||
            (!buyMode && !isControllerKey(event)))) ||
        !(
          onCloseInspection ||
          onCloseProject ||
          activeSelected ||
          buyMode ||
          (event.target === viewport.current && controllerHoverHex.current)
        ) ||
        hasVisibleEscapeOverlay()
      )
        return;
      const map = viewport.current?.closest(".territoryMap");
      if (!map || map.closest('[hidden], [inert], [aria-hidden="true"]'))
        return;
      const workspace =
        map.closest(".gameWorkspace") ??
        map.closest(".territoryNetwork") ??
        map;
      if (!(event.target instanceof Node) || !workspace.contains(event.target))
        return;
      const tool =
        event.target instanceof Element &&
        event.target.closest<HTMLElement>("[data-game-tool], .gameToolPanel");
      if (
        tool &&
        !map.contains(event.target) &&
        tool.dataset.gameTool !== "TILE"
      )
        return;
      for (
        let element: Element | null = map;
        element;
        element = element.parentElement
      ) {
        const style = getComputedStyle(element);
        if (
          style.display === "none" ||
          style.visibility === "hidden" ||
          style.visibility === "collapse"
        )
          return;
      }
      // The nonmodal inspector permits focus in the map and workspace footer.
      // Own one dismissal before the game's document-level navigation sees Escape.
      event.preventDefault();
      event.stopPropagation();
      closeBuyMode();
      if (onCloseProject) {
        onCloseProject(event);
        return;
      }
      onCloseInspection?.(false);
      onDeselect?.();
      const rapidConnection = buyingControl.current;
      const entry =
        rapidConnection && isVisibleInputElement(rapidConnection)
          ? rapidConnection
          : map.querySelector<HTMLButtonElement>(".territoryMapLayerToggle");
      restoreToolTriggerFocus(entry ?? null, event);
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [
    activeSelected,
    buyMode,
    closeBuyMode,
    inspectionWindow,
    onCloseInspection,
    onCloseProject,
    onDeselect,
  ]);
  const homeTile =
    views.find(({ owned, tile }) => owned && tile.city)?.tile ??
    views.find(({ owned }) => owned)?.tile ??
    tiles[0];
  const homeKey = homeTile && territoryMapTileKey(homeTile);
  const regionalMultiplayer = isRegionalMultiplayerVersion(
    game.multiplayer?.territorial?.version,
  );
  const [rovingId, setRovingId] = React.useState(
    () => activeSelected ?? homeKey,
  );
  const activeRoving =
    activeSelected ?? (rovingId && byKey.has(rovingId) ? rovingId : homeKey);
  const [size, setSize] = React.useState({
    width: 0,
    height: 0,
    openingWidth: 0,
  });
  // Fit the starting view to the screen, then leave zoom under the player's control.
  const baseScale =
    size.openingWidth > 0 && size.openingWidth < 600 ? 0.75 : 0.875;
  const {
    camera,
    minZoom,
    scale,
    cullCenter,
    setCamera,
    cancelCameraShift,
    panBy,
    zoomAt,
  } = useTerritoryCamera({
    stage,
    viewport,
    baseScale,
    tiles,
    initialTile: (selected ? byKey.get(selected)?.tile : undefined) ?? homeTile,
  });
  const worldWidth = size.width / scale;
  const worldHeight = size.height / scale;
  const focusAfterNavigation = React.useRef<TerritoryMapTileKey>();
  const pointer = React.useRef<{
    id: number;
    x: number;
    y: number;
    dragging: boolean;
  }>();
  const pointers = React.useRef(
    new Map<number, { clientX: number; clientY: number } | null>(),
  );
  const gestureScale = React.useRef<number>();
  const suppressClick = React.useRef(false);
  const activation = React.useRef<{
    tileKey: TerritoryMapTileKey;
    quoteKey?: string;
    touch: boolean;
  }>();
  const tooltip = React.useRef<HTMLDivElement>(null);
  const tooltipAnchor = React.useRef<{
    source: HTMLElement;
    clientX: number;
    clientY: number;
  }>();
  const pointerHover = React.useRef<HTMLElement>();
  const hoverFrame = React.useRef<number>();
  const hoverPoint = React.useRef<{
    target: EventTarget;
    clientX: number;
    clientY: number;
  }>();
  /** Keep the logical target while the camera catches up and its button mounts. */
  const controllerHoverHex = React.useRef<
    Pick<HexPosition, "q" | "r"> & { key: TerritoryMapTileKey }
  >();
  const controllerHover = React.useRef<HTMLButtonElement>();
  const syncControllerHover = React.useCallback(() => {
    const key = controllerHoverHex.current?.key;
    const target = key
      ? (stage.current?.querySelector<HTMLButtonElement>(
          `[data-map-target="${key}"]`,
        ) ?? undefined)
      : undefined;
    if (target === controllerHover.current) return;
    if (controllerHover.current)
      delete controllerHover.current.dataset.controllerHovered;
    if (target) target.dataset.controllerHovered = "true";
    controllerHover.current = target;
  }, []);
  const clearControllerHover = React.useCallback(() => {
    controllerHoverHex.current = undefined;
    syncControllerHover();
  }, [syncControllerHover]);
  const clearPointerHover = React.useCallback(() => {
    if (hoverFrame.current !== undefined)
      cancelAnimationFrame(hoverFrame.current);
    hoverFrame.current = undefined;
    hoverPoint.current = undefined;
    if (pointerHover.current) delete pointerHover.current.dataset.modelHovered;
    pointerHover.current = undefined;
    tooltipAnchor.current = undefined;
    if (tooltip.current) tooltip.current.hidden = true;
  }, []);
  const clearHover = React.useCallback(() => {
    clearPointerHover();
    clearControllerHover();
  }, [clearPointerHover, clearControllerHover]);
  React.useEffect(() => clearHover, [clearHover]);
  React.useEffect(() => {
    const element = viewport.current;
    if (!element || covered) return;
    const move = (event: Event) => {
      const { x, y, continuous, fromTile } = (event as CustomEvent<MapPan>)
        .detail;
      const length = Math.hypot(x, y);
      if (!length) return;
      clearPointerHover();
      const pose = camera.getSnapshot();
      const focusedTile =
        !continuous && fromTile
          ? byKey.get(fromTile as TerritoryMapTileKey)?.tile
          : undefined;
      const origin =
        controllerHoverHex.current ?? focusedTile ?? hexNearestTo(pose, tiles);
      if (!origin) return;
      if (continuous) {
        // Steam samples at 30 Hz. Full deflection moves half the old maximum
        // of one hex width per sample. Partial deflection scales it linearly.
        setCamera({
          x: pose.x + (x * HEX_WIDTH) / 2,
          y: pose.y + (y * HEX_WIDTH) / 2,
        });
      }
      const next = continuous
        ? hexNearestTo(camera.getSnapshot(), tiles)
        : (hexStepToward(origin, board.coordinates, {
            x: x / length,
            y: y / length,
          }) ?? origin);
      if (!next) return;
      const key = board.keys.get(`${next.q},${next.r}`);
      if (!key) return;
      controllerHoverHex.current = { ...next, key };
      syncControllerHover();
      // The hovered tile is the view's center, so the view moves with it.
      if (!continuous) setCamera(hexCenter(next), motion.allowed);
    };
    element.addEventListener(controllerMapPanEvent, move);
    return () => element.removeEventListener(controllerMapPanEvent, move);
  }, [
    board,
    byKey,
    camera,
    clearPointerHover,
    covered,
    motion,
    setCamera,
    syncControllerHover,
    tiles,
  ]);
  const cancelPointer = (id: number) => {
    clearHover();
    pointers.current.delete(id);
    pointer.current = undefined;
    activation.current = undefined;
    suppressClick.current = true;
  };
  const legacyGeneration = regional
    ? game.campaign?.generationIndex
    : undefined;
  const legacyTermStart =
    (game.campaign?.termStartMonth ?? 0) * MINUTES_PER_MONTH;
  // A compatible tutorial chapter keeps the same run and camera. Isolated exercises load a
  // new run, so their authored opening still gets its own framing.
  const sceneId = game.tutorialCampaign ? "tutorial-campaign" : game.scenarioId;
  const sceneRunKey = `${runId}:${game.seed}:${legacyGeneration === undefined ? sceneId : game.startingYear}`;
  const cameraMemory = React.useContext(GameToolMemoryContext);
  const cameraScope = `${sceneRunKey}:${legacyGeneration ?? ""}`;
  type RememberedCamera = {
    scope: string;
    pose: ReturnType<typeof camera.getSnapshot>;
  };
  const framedRun = React.useRef<{
    runId?: number;
    seed: number;
    sceneId: number | string;
    legacyGeneration?: number;
  }>();
  // Settings unmounts this map. Keep the last view in the active workspace's memory.
  React.useLayoutEffect(
    () => () => {
      if (framedRun.current)
        cameraMemory?.set(MAP_CAMERA_MEMORY, {
          scope: cameraScope,
          pose: camera.getSnapshot(),
        } satisfies RememberedCamera);
    },
    [camera, cameraMemory, cameraScope],
  );
  React.useLayoutEffect(() => {
    const previous = framedRun.current;
    const sameRun = previous?.runId === runId && previous?.seed === game.seed;
    if (
      !size.width ||
      !size.height ||
      (sameRun && previous?.sceneId === sceneId)
    )
      return;
    framedRun.current = {
      runId,
      seed: game.seed,
      sceneId,
      legacyGeneration,
    };
    const remembered = !previous
      ? (cameraMemory?.get(MAP_CAMERA_MEMORY) as RememberedCamera | undefined)
      : undefined;
    if (remembered?.scope === cameraScope) {
      setCamera({
        ...remembered.pose,
        zoom: Math.max(minZoom, remembered.pose.zoom),
      });
      return;
    }
    const legacy = legacyGeneration ?? 0;
    const handover = sameRun && previous?.legacyGeneration === legacy - 1;
    const focus = hexCenter(
      (legacy > 0
        ? homeTile
        : byKey.get(activeSelected ?? activeRoving!)?.tile) ?? { q: 0, r: 0 },
    );
    if (game.territoryNetwork?.tutorialStarter) {
      setCamera({
        ...hexCenter(TUTORIAL_MAP_FOCUS),
        zoom: Math.max(minZoom, 1),
      });
      closeBuyMode();
      return;
    }
    const bounds = views.reduce(
      (bounds, { tile, owned, operatingFacility }) => {
        if (regionalMultiplayer ? !tile.city : !owned) return bounds;
        // At handover the city and surviving sites form the inherited grid. Frame
        // the same grid when opening a mid-term save, without chasing new work.
        if (
          legacy > 0 &&
          !tile.city &&
          !(
            operatingFacility &&
            operatingFacility.minuteCreated < legacyTermStart
          )
        )
          return bounds;
        const point = hexCenter(tile);
        return {
          minX: Math.min(bounds.minX, point.x),
          maxX: Math.max(bounds.maxX, point.x),
          minY: Math.min(bounds.minY, point.y),
          maxY: Math.max(bounds.maxY, point.y),
        };
      },
      { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity },
    );
    const fitRegion =
      regionalMultiplayer && Number.isFinite(bounds.minX)
        ? Math.min(
            size.width / (bounds.maxX - bounds.minX + 2 * HEX_WIDTH),
            size.height / (bounds.maxY - bounds.minY + 2 * HEX_HEIGHT),
          ) / baseScale
        : 1;
    const openingZoom = Math.max(
      minZoom,
      Math.min(fitRegion, 1 - legacy * LEGACY_ZOOM_STEP),
    );
    const center = Number.isFinite(bounds.minX)
      ? {
          x: (bounds.minX + bounds.maxX) / 2,
          y: (bounds.minY + bounds.maxY) / 2,
        }
      : focus;
    const halfScale = 2 * baseScale * openingZoom;
    const homeMargin = regionalMultiplayer ? HEX_WIDTH / 2 : HEX_WIDTH;
    const rangeX = Math.max(0, size.width / halfScale - homeMargin);
    const rangeY = Math.max(0, size.height / halfScale - homeMargin);
    // Keep the capital visible while widening toward the established grid.
    // Frame once per run or generation. New purchases and resize keep the player's camera.
    setCamera(
      {
        x: Math.max(focus.x - rangeX, Math.min(center.x, focus.x + rangeX)),
        y: Math.max(focus.y - rangeY, Math.min(center.y, focus.y + rangeY)),
        zoom: openingZoom,
      },
      handover && motion.allowed,
      HANDOVER_CAMERA_SHIFT_MS,
    );
    closeBuyMode();
  }, [
    cameraMemory,
    cameraScope,
    runId,
    game.seed,
    game.territoryNetwork?.tutorialStarter,
    closeBuyMode,
    sceneId,
    legacyGeneration,
    legacyTermStart,
    regionalMultiplayer,
    homeTile,
    minZoom,
    motion.allowed,
    size.width,
    size.height,
    baseScale,
    activeSelected,
    activeRoving,
    byKey,
    views,
    setCamera,
  ]);
  const narrowMap = (workspace?.effectiveWidth ?? size.width) <= 740;
  const guidedProjectTile = guidedSite && projectSites?.get(guidedSite)?.tile;
  React.useLayoutEffect(() => {
    const map = viewport.current;
    const quote = guidedSitePrompt?.closest(".tileWorkspaceProject");
    if (!narrowMap || !map || !quote || !guidedProjectTile) return;

    const point = hexCenter(guidedProjectTile);
    const reveal = () => {
      const bounds = map.getBoundingClientRect();
      const freeHeight =
        Math.min(bounds.bottom, quote.getBoundingClientRect().top) - bounds.top;
      if (freeHeight <= 0) return;
      // Center this single taught site in the map above the project sheet.
      setCamera({
        x: point.x,
        y: point.y + (bounds.height - freeHeight) / (2 * scale),
      });
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(map);
    observer.observe(quote);
    return () => observer.disconnect();
  }, [guidedProjectTile, guidedSitePrompt, narrowMap, scale, setCamera]);
  React.useLayoutEffect(() => {
    if (!mapFocus || !size.width || !size.height || !homeTile) return;
    // Let an old inspector restore its focus before moving the camera to the news.
    if (
      !projectPending &&
      onDeselect &&
      (selected || inspected || projectPlanning)
    ) {
      onDeselect();
      return;
    }
    const facilityToInspect =
      mapFocus.inspectFacilityId === undefined
        ? undefined
        : views.find(
            ({ operatingFacility }) =>
              operatingFacility?.id === mapFocus.inspectFacilityId,
          );
    const facilityToFlash =
      mapFocus.flashFacilityId === undefined
        ? undefined
        : views.find(
            ({ operatingFacility }) =>
              operatingFacility?.id === mapFocus.flashFacilityId,
          );
    const focusedFacility = facilityToInspect ?? facilityToFlash;
    const affected = focusedFacility
      ? [focusedFacility]
      : views.filter(
          ({ tile, operatingFacility }) =>
            tile.id === mapFocus.tileId ||
            (operatingFacility &&
              mapFocus.facilityIds?.includes(operatingFacility.id)),
        );
    const points = affected.length
      ? affected.map(({ tile }) => hexCenter(tile))
      : [hexCenter(homeTile)];
    const xs = points.map(({ x }) => x);
    const ys = points.map(({ y }) => y);
    const left = Math.min(...xs);
    const right = Math.max(...xs);
    const top = Math.min(...ys);
    const bottom = Math.max(...ys);
    const fit =
      Math.min(
        size.width / (right - left + 2 * HEX_WIDTH),
        size.height / (bottom - top + 2 * HEX_HEIGHT),
      ) / baseScale;

    dispatch(setMapFocus(undefined));
    clearHover();
    closeBuyMode();
    setCamera({
      x: (left + right) / 2,
      y: (top + bottom) / 2,
      zoom: Math.min(camera.getSnapshot().zoom, Math.max(minZoom, fit)),
    });
    if (facilityToFlash)
      setCompletionFlash({
        tile: facilityToFlash.tile,
        sequence: ++completionSequence.current,
      });
    if (facilityToInspect)
      onSelect(territoryMapTileKey(facilityToInspect.tile), true);
    else viewport.current?.focus({ preventScroll: true });
  }, [
    baseScale,
    camera,
    clearHover,
    closeBuyMode,
    dispatch,
    homeTile,
    inspected,
    mapFocus,
    minZoom,
    onDeselect,
    onSelect,
    projectPending,
    projectPlanning,
    selected,
    setCamera,
    size.height,
    size.width,
    views,
  ]);
  React.useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const gameStage = element.closest<HTMLElement>(".gameStage");
    const workspace = gameStage?.closest(".gameWorkspace");
    let dock = workspace?.querySelector(".gameActionDock");
    const measure = () => {
      const { clientWidth: width, clientHeight: height, offsetTop } = element;
      const bounds = element.getBoundingClientRect();
      const dockBounds = dock?.getBoundingClientRect();
      const dockTop =
        dockBounds && dockBounds.width > 0 && dockBounds.height > 0
          ? dockBounds.top
          : undefined;
      const available = Math.max(
        0,
        Math.min(bounds.bottom, dockTop ?? bounds.bottom) - bounds.top - 16,
      );
      // Compact Details uses the actual dock edge, not the larger clearance
      // we reserve for map controls and notifications.
      gameStage?.style.setProperty(
        "--territory-inspector-expanded-height",
        `${available}px`,
      );
      // Share the row height with both the map and portaled inspector layouts.
      gameStage?.style.setProperty("--territory-map-inset", `${offsetTop}px`);
      setSize((previous) =>
        previous.width === width && previous.height === height
          ? previous
          : { width, height, openingWidth: previous.openingWidth || width },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (dock) observer.observe(dock);
    const dockLifecycle = new MutationObserver(() => {
      // The dock is a direct workspace child and can appear during a lesson.
      const next = workspace?.querySelector(".gameActionDock");
      if (next === dock) return;
      if (dock) observer.unobserve(dock);
      dock = next;
      if (dock) observer.observe(dock);
      measure();
    });
    if (workspace) dockLifecycle.observe(workspace, { childList: true });
    return () => {
      dockLifecycle.disconnect();
      observer.disconnect();
      gameStage?.style.removeProperty("--territory-inspector-expanded-height");
      gameStage?.style.removeProperty("--territory-map-inset");
    };
  }, []);
  React.useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const deltaMode = event.deltaMode;
      const unit =
        deltaMode === 1 ? 16 : deltaMode === 2 ? element.clientHeight : 1;
      clearHover();
      if ((event.ctrlKey || !event.shiftKey) && event.deltaY) {
        zoomAt(Math.exp((-event.deltaY * unit) / 600), event);
        return;
      }
      const horizontal = event.shiftKey && !event.deltaX;
      panBy(
        (horizontal ? event.deltaY : event.deltaX) * unit,
        (horizontal ? 0 : event.deltaY) * unit,
      );
    };
    // Safari sends trackpad pinches as GestureEvents. Touch pinches already
    // use pointer events below, so only apply the gesture scale for a trackpad.
    const gestureStart = (event: Event) => {
      event.preventDefault();
      gestureScale.current = 1;
    };
    const gestureChange = (event: Event) => {
      event.preventDefault();
      const gesture = event as MouseEvent & { scale: number };
      const previous = gestureScale.current;
      if (!previous || !Number.isFinite(gesture.scale) || gesture.scale <= 0)
        return;
      gestureScale.current = gesture.scale;
      if (pointers.current.size) return;
      clearHover();
      zoomAt(gesture.scale / previous, gesture);
    };
    const gestureEnd = () => {
      gestureScale.current = undefined;
    };
    element.addEventListener("wheel", wheel, { passive: false });
    element.addEventListener("gesturestart", gestureStart, { passive: false });
    element.addEventListener("gesturechange", gestureChange, {
      passive: false,
    });
    element.addEventListener("gestureend", gestureEnd);
    return () => {
      element.removeEventListener("wheel", wheel);
      element.removeEventListener("gesturestart", gestureStart);
      element.removeEventListener("gesturechange", gestureChange);
      element.removeEventListener("gestureend", gestureEnd);
    };
  }, [clearHover, panBy, zoomAt]);
  const renderedTiles = useStableArray(
    tiles.filter((tile) => {
      const point = hexCenter(tile);
      return (
        territoryMapTileKey(tile) === activeRoving ||
        (Math.abs(point.x - cullCenter.x) <
          worldWidth / 2 + HEX_WIDTH + PAN_OVERSCAN &&
          Math.abs(point.y - cullCenter.y) <
            worldHeight / 2 + HEX_WIDTH + PAN_OVERSCAN)
      );
    }),
    (a, b) => a === b,
  );
  React.useLayoutEffect(syncControllerHover, [
    renderedTiles,
    syncControllerHover,
  ]);
  const siteLimitsApply =
    !!game.multiplayer?.territorial || hasTerritoryNetwork(game);
  const placementCatalogue = React.useMemo(
    () =>
      project && siteLimitsApply
        ? supportingSizeLimit(
            views.map((view) => view.tile),
            project,
            game,
          )
        : 0,
    [project, views, game, siteLimitsApply],
  );
  const renderedViews = React.useMemo(
    () =>
      renderedTiles.map((tile) => ({
        ...byKey.get(territoryMapTileKey(tile))!,
        tile,
      })),
    [renderedTiles, byKey],
  );
  const peerIds = useStableArray(
    [
      ...(game.multiplayer?.peers?.map((peer) => peer.id) ?? []),
      ...views.flatMap((view) =>
        view.ownerKey?.startsWith("peer:") ? [view.ownerKey.slice(5)] : [],
      ),
    ].filter((id) => id !== game.multiplayer?.seat),
    (a, b) => a === b,
  );
  const mode = dark ? "dark" : "light";
  const peerColors = React.useMemo(
    () => territoryPeerColors(peerIds),
    [peerIds],
  );
  const color = (id: string) => territoryOwnerColor(id, peerColors);
  const seatId = game.multiplayer?.seat;
  const seatIndex = territorial?.seatIndex;
  // Replicas keep peers in seat order. Use that order so company colors agree across views.
  const orderedPeers = useStableArray(
    game.multiplayer?.peers?.map(({ id }) => id) ?? [],
    (a, b) => a === b,
  );
  const seatOrder = useStableArray(
    seatIndex === undefined
      ? (game.multiplayer?.seatOrder ??
          game.multiplayer?.clock?.players.map(({ id }) => id) ??
          [])
      : [],
    (a, b) => a === b,
  );
  const ownerPalette = React.useMemo(() => {
    // Both the SVG overlay and the 3D borders resolve these same palette variables.
    const palette: Record<string, string> = {
      ...TERRITORY_OWNER_PALETTE[mode],
      "--territory-owner-you": playerColor(
        mode,
        seatIndex ?? Math.max(0, seatOrder.indexOf(seatId ?? "")),
        seatId,
      ),
    };
    for (const [id, variable] of Object.entries(peerColors)) {
      const index = orderedPeers.indexOf(id);
      const slot =
        seatIndex !== undefined && index >= 0
          ? index >= seatIndex
            ? index + 1
            : index
          : seatOrder.indexOf(id);
      const peerColor =
        slot >= 0 ? playerColor(mode, slot, id) : couchPlayerColor(id, mode);
      if (peerColor) palette[variable.slice(4, -1)] = peerColor;
    }
    return palette;
  }, [mode, orderedPeers, seatOrder, seatId, peerColors, seatIndex]);
  const tileHover = (view: TerritoryTileView) => {
    const { tile } = view;
    const missingHydroSite =
      !tile.hydroSiteId &&
      !tile.inheritedDam &&
      placingConventionalHydro(project) &&
      (!regional || territorial || isSoloRegionalGame(game));
    const unavailable = (reason: string) => ({
      color: "var(--blackout-red)",
      reason,
    });
    const available = (reason: string) => ({
      color: "var(--interactive-blue)",
      reason,
    });
    if (showingProjectSites && projectSites?.has(territoryMapTileKey(tile)))
      return available("Compatible site");
    if (view.ownerKey && !view.owned)
      return { color: color(view.ownerKey), reason: "" };
    if (showingProjectSites && !view.facility && !tile.city) {
      if (missingHydroSite && view.connectable && waterCrossing(tile))
        return available("Connect to cross. Not a hydro site.");
      if (
        missingHydroSite &&
        (tile.terrain === "river" || tile.terrain === "lake")
      )
        return unavailable("Not a hydro site.");
      const siteProject =
        guidedSite && tile.id !== guidedSite ? undefined : project;
      return unavailable(projectSiteHoverReason(game, view, siteProject));
    }
    if (territorial || regional) return available("");
    if (buyMode && view.connectable) return available("");
    if (view.connection) return unavailable("");
    if (buyMode || tile.city) return unavailable("");
    if (view.reserved)
      return unavailable(view.facility ? "" : "Site already used");
    if (!view.facility && valleyDevelopmentLabel(tile)) return available("");
    if (!tileHasConstructionTechnology(tile))
      return unavailable("No compatible technology");
    return !view.owned && !view.connectable ? unavailable("") : available("");
  };
  const activeInterties = useStableArray(
    territorial
      ? (game.multiplayer?.peers ?? []).flatMap<HexWire<TerritoryMapTileKey>>(
          ({ connected, corridor, endpoints }) =>
            connected && endpoints
              ? [
                  {
                    id: corridor.id,
                    from: endpoints.here,
                    to: endpoints.there,
                    kind: "overhead",
                  },
                ]
              : [],
        )
      : [],
    (a, b) => a.id === b.id && a.from === b.from && a.to === b.to,
  );
  const allWires = React.useMemo(() => {
    const index = new Map(
      topology.map((view) => [territoryMapTileKey(view.tile), view]),
    );
    return [
      ...hexWires(
        tiles.map((tile) => ({
          q: tile.q,
          r: tile.r,
          id: territoryMapTileKey(tile),
        })),
        (tile) => !!index.get(tile.id)?.developed,
        (a, b) => index.get(a.id)?.ownerKey === index.get(b.id)?.ownerKey,
        (tile) => !!index.get(tile.id)?.submerged,
      ),
      ...activeInterties,
    ];
  }, [activeInterties, tiles, topology]);
  const selectedTile = React.useMemo(
    () => tiles.find((tile) => territoryMapTileKey(tile) === activeSelected),
    [tiles, activeSelected],
  );
  const highlightedView = React.useMemo(
    () =>
      highlightedFacilityId == null
        ? undefined
        : views.find(
            (view) => view.operatingFacility?.id === highlightedFacilityId,
          ),
    [highlightedFacilityId, views],
  );
  const highlightedKey = highlightedView
    ? territoryMapTileKey(highlightedView.tile)
    : undefined;
  const centeredDetail = React.useRef<number | null>(null);
  React.useLayoutEffect(() => {
    if (detailFacilityId == null) {
      centeredDetail.current = null;
      return;
    }
    if (
      !size.width ||
      !size.height ||
      centeredDetail.current === detailFacilityId
    )
      return;
    const view = views.find(
      (item) => item.operatingFacility?.id === detailFacilityId,
    );
    if (!view) return;
    centeredDetail.current = detailFacilityId;
    const point = hexCenter(view.tile);
    const shift = uncoveredMapCenterShift(viewport.current, scale);
    setCamera({ x: point.x - shift.x, y: point.y - shift.y });
  }, [detailFacilityId, scale, setCamera, size.height, size.width, views]);
  const wires = React.useMemo(() => {
    const rendered = new Set(renderedTiles.map(territoryMapTileKey));
    return allWires.filter(
      (wire) => rendered.has(wire.from) && rendered.has(wire.to),
    );
  }, [allWires, renderedTiles]);
  const revealTile = React.useCallback(
    (tile: { q: number; r: number }) => {
      const target = hexCenter(tile);
      const railWidth =
        viewport.current
          ?.closest(".territoryNetwork")
          ?.querySelector<HTMLElement>(".desktopBuildRail")?.offsetWidth ?? 0;
      setCamera((current) => ({
        x:
          current.x +
          Math.max(
            0,
            target.x - current.x - Math.max(0, worldWidth / 2 - HEX_WIDTH),
          ) +
          Math.min(
            0,
            target.x -
              current.x +
              Math.max(0, worldWidth / 2 - HEX_WIDTH - railWidth / scale),
          ),
        y:
          current.y +
          Math.max(
            0,
            target.y - current.y - Math.max(0, worldHeight / 2 - 160 / scale),
          ) +
          Math.min(
            0,
            target.y - current.y + Math.max(0, worldHeight / 2 - 160 / scale),
          ),
      }));
    },
    [scale, setCamera, worldHeight, worldWidth],
  );
  React.useLayoutEffect(() => {
    if (!focusAfterNavigation.current) return;
    const target = stage.current?.querySelector<HTMLButtonElement>(
      `[data-map-target="${focusAfterNavigation.current}"]`,
    );
    target?.focus({ preventScroll: true });
    if (target) focusAfterNavigation.current = undefined;
  }, [selected, cullCenter]);
  const inspectTile = (
    tile: TerritoryTileView["tile"],
    fromPointer: boolean,
  ) => {
    if ((workspace?.effectiveWidth ?? size.width) <= 740) {
      const point = hexCenter(tile);
      let offsetY = worldHeight * (projectPlanning ? 0.3 : 0.15);
      const map = viewport.current?.getBoundingClientRect();
      if (!projectPlanning && map?.height) {
        // Keep the marker tappable just below the top-aligned inspector.
        // Cities have a taller card to show the demand chart; other tiles keep the
        // existing focus point so the current map context stays visible.
        const targetY = Math.min(
          map.height - 40,
          Math.max(40, map.height * (tile.city ? 0.58 : 0.35)),
        );
        offsetY = (map.height / 2 - targetY) / scale;
      }
      setCamera(
        { x: point.x, y: point.y + offsetY },
        fromPointer && motion.allowed,
      );
    }
    onSelect(territoryMapTileKey(tile), true);
  };
  const rememberActivation = (key?: TerritoryMapTileKey, touch = false) => {
    const tile = key && byKey.get(key)?.tile;
    const quote = tile && purchaseQuotes?.get(tile.id);
    activation.current = key
      ? {
          tileKey: key,
          touch,
          quoteKey:
            quote &&
            quote.price <= availableCash &&
            !pendingIds.has(quote.tileId)
              ? quote.quoteKey
              : undefined,
        }
      : undefined;
  };
  const activateTile = (key: TerritoryMapTileKey, fromPointer = false) => {
    const started = activation.current;
    activation.current = undefined;
    const view = byKey.get(key);
    if (!view) return;
    const { tile } = view;
    const quote = purchaseQuotes?.get(tile.id),
      expectedQuote =
        started?.tileKey === key ? started.quoteKey : quote?.quoteKey;
    onSelect(key);
    if (
      pendingIds.has(tile.id) ||
      (quote && (!canBuyConnection || pricePreview))
    )
      return;
    if (
      expectedQuote &&
      quote &&
      quote.price <= availableCash &&
      !projectPlanning
    )
      void purchase(tile.id, expectedQuote);
    else if (key === inspected) onDeselect?.();
    else inspectTile(tile, fromPointer);
  };
  // Hover and selection follow the hex grid's own hit areas, so terrain relief
  // and facility models never steal a tile from the hex under the pointer.
  const pointerTarget = (event: { target: EventTarget }) => {
    const element = event.target instanceof Element ? event.target : undefined;
    return element?.closest<HTMLButtonElement>("[data-map-target]");
  };
  const pointerTile = (event: { target: EventTarget }) =>
    pointerTarget(event)?.dataset.mapTarget as TerritoryMapTileKey | undefined;
  const showTooltip = React.useCallback(
    (anchor?: NonNullable<typeof tooltipAnchor.current>) => {
      tooltipAnchor.current = anchor;
      const node = tooltip.current;
      if (!node) return;
      const text = anchor?.source.isConnected
        ? anchor.source.dataset.tooltip
        : undefined;
      if (node.hidden === Boolean(text)) node.hidden = !text;
      if (!text || !anchor) return;
      const rect = viewport.current?.getBoundingClientRect();
      if (!rect) return;
      if (node.textContent !== text) node.textContent = text;
      const width = node.offsetWidth;
      const height = node.offsetHeight;
      const x = anchor.clientX - rect.left;
      const y = anchor.clientY - rect.top;
      const left = Math.max(8, Math.min(x + 12, rect.width - width - 8));
      const top =
        y + 16 + height <= rect.height - 8
          ? y + 16
          : Math.max(8, y - height - 8);
      const transform = `translate(${left}px, ${top}px)`;
      if (node.style.transform !== transform) node.style.transform = transform;
    },
    [],
  );
  React.useLayoutEffect(() => {
    // Ownership, project quotes and status can change under a stationary pointer.
    if (tooltipAnchor.current) showTooltip(tooltipAnchor.current);
  });
  const hoverTile = (event: NonNullable<typeof hoverPoint.current>) => {
    const source = pointerTarget(event);
    const target =
      source && stage.current?.contains(source) ? source : undefined;
    const model = threeDReady ? target : undefined;
    if (model !== pointerHover.current) {
      if (pointerHover.current)
        delete pointerHover.current.dataset.modelHovered;
      if (model) model.dataset.modelHovered = "true";
      pointerHover.current = model ?? undefined;
    }
    showTooltip(
      target
        ? { source: target, clientX: event.clientX, clientY: event.clientY }
        : undefined,
    );
  };
  const openTileMenu = (
    key: TerritoryMapTileKey,
    left: number,
    top: number,
  ) => {
    activation.current = undefined;
    suppressClick.current = true;
    stage.current
      ?.querySelector<HTMLButtonElement>(`[data-map-target="${key}"]`)
      ?.focus({ preventScroll: true });
    clearHover();
    onTileMenu?.({ key, left, top });
  };
  const navigate = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    id: TerritoryMapTileKey,
  ) => {
    if ((event.key === "Enter" || event.key === " ") && event.repeat) {
      event.preventDefault();
      return;
    }
    const direction =
      event.key === "ArrowLeft"
        ? [-1, 0]
        : event.key === "ArrowRight"
          ? [1, 0]
          : event.key === "ArrowUp"
            ? [0, -1]
            : event.key === "ArrowDown"
              ? [0, 1]
              : undefined;
    const tile = byKey.get(id)?.tile;
    if (!direction || !tile) return;
    const point = hexCenter(tile);
    const next = tiles
      .filter((other) => territoryMapTileKey(other) !== id)
      .map((other) => {
        const target = hexCenter(other),
          dx = target.x - point.x,
          dy = target.y - point.y;
        return {
          tile: other,
          forward: dx * direction[0] + dy * direction[1],
          distance:
            dx * dx * (direction[0] ? 1 : 4) + dy * dy * (direction[1] ? 1 : 4),
        };
      })
      .filter((other) => other.forward > 1)
      .sort((a, b) => a.distance - b.distance)[0];
    if (!next) return;
    event.preventDefault();
    // Directional input re-aims the map, so the stick's hover no longer matches the view.
    clearControllerHover();
    const key = territoryMapTileKey(next.tile);
    if (onSelect(key) === false) {
      focusAfterNavigation.current = undefined;
      return;
    }
    // The arrows are the map's pan keys: move the camera with the key, about a hex per
    // press. revealTile still runs afterwards and pulls a selection back into view only
    // when the fixed step is not enough.
    panBy(-direction[0] * ARROW_PAN_PX, -direction[1] * ARROW_PAN_PX);
    focusAfterNavigation.current = key;
    revealTile(next.tile);
  };
  return (
    <div
      className="territoryMap"
      data-buy-mode={buyMode}
      data-renderer={rendererState}
      data-live-peer-links={territorial ? activeInterties.length : undefined}
      aria-label={
        regional
          ? "Terrain and grid facilities"
          : "Terrain, structures and utility ownership"
      }
      style={ownerPalette as MapStyle}
      // Returning focus to a map control ends the previous stick aim.
      onFocusCapture={clearControllerHover}
    >
      <MapStatusLayers
        showStatus={showStatusLayer}
        onStatusChange={setShowStatusLayer}
        showNames={showNames}
        onNamesChange={setShowNames}
      />
      <>
        <Tooltip
          title={
            buyMode
              ? "Rapid connection mode is on · Select again to exit."
              : "Rapid connection mode · Show connection prices."
          }
          placement="top"
          arrow
        >
          <button
            type="button"
            className="territoryMapControl territoryMapBuyToggle"
            ref={buyingControl}
            aria-label="Rapid connection mode"
            aria-pressed={buyMode}
            aria-disabled={connectionControlDisabled || undefined}
            aria-describedby={`${mapId}-buy-status`}
            onClick={() => {
              if (connectionControlDisabled) return;
              if (projectPlanning) onDeselect?.();
              if (previewConnections && !buyMode) {
                setCamera({ ...hexCenter(TUTORIAL_MAP_FOCUS), zoom: minZoom });
              }
              toggleBuyMode((value) => !value);
            }}
            onKeyDown={(event) => {
              if (event.key !== "ArrowUp") return;
              const entry = stage.current?.querySelector<HTMLButtonElement>(
                "[data-map-target][tabindex='0']",
              );
              if (!entry) return;
              event.preventDefault();
              entry.focus({ preventScroll: true });
            }}
          >
            <RapidConnectionIcon aria-hidden="true" />
          </button>
        </Tooltip>
        <span
          className="srOnly"
          id={`${mapId}-buy-status`}
          role="status"
          aria-label="Rapid connection instructions"
          aria-live="polite"
          aria-atomic="true"
        >
          {pricePreview
            ? "Previewing connection prices. Pan the map to compare sites."
            : buyMode
              ? "Rapid connection mode is on. Select a priced site to pay the displayed connection cost."
              : ""}
        </span>
        <span
          className="srOnly"
          role="status"
          aria-label="Connection result"
          aria-live="polite"
          aria-atomic="true"
        >
          {message}
        </span>
      </>
      {rendererState !== "ready" && (
        <div className="territoryRendererMessage">
          <span role="status" aria-label="3D map">
            {RENDERER_MESSAGES[rendererState]}
          </span>
          {rendererState === "failed" && (
            <Button size="small" onClick={() => window.location.reload()}>
              Reload page
            </Button>
          )}
        </div>
      )}
      <div
        className="territoryMapViewport"
        role="region"
        aria-label={
          territorial
            ? "Territorial map"
            : regional
              ? "Regional map"
              : "Territory map"
        }
        data-camera-scale={scale}
        tabIndex={-1}
        ref={viewport}
        onKeyDown={(event) => {
          // The region itself holds focus after the map jumps to news. Arrow keys then pan
          // exactly as they do over a focused tile; keys aimed at a child control pass on.
          if (event.target !== viewport.current || covered) return;
          const direction =
            event.key === "ArrowLeft"
              ? [-1, 0]
              : event.key === "ArrowRight"
                ? [1, 0]
                : event.key === "ArrowUp"
                  ? [0, -1]
                  : event.key === "ArrowDown"
                    ? [0, 1]
                    : undefined;
          if (!direction) return;
          event.preventDefault();
          clearControllerHover();
          panBy(-direction[0] * ARROW_PAN_PX, -direction[1] * ARROW_PAN_PX);
        }}
        onDragOver={(event) => {
          if (!onProjectDrop) return;
          const key = pointerTile(event);
          if (!key || !projectSites?.has(key)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        }}
        onDrop={(event) => {
          if (!onProjectDrop) return;
          const key = pointerTile(event);
          if (!key || !projectSites?.has(key)) return;
          event.preventDefault();
          onProjectDrop(key);
        }}
        onPointerDown={(event) => {
          const middle = event.button === 1;
          if (event.button !== 0 && !middle) return;
          cancelCameraShift();
          clearHover();
          const id = middle ? undefined : pointerTile(event);
          if (middle) event.preventDefault();
          const { pointerId, pointerType, clientX, clientY } = event;
          rememberActivation(id, pointerType === "touch");
          pointers.current.set(
            pointerId,
            pointerType === "touch" ? { clientX, clientY } : null,
          );
          if (pointers.current.size > 1) {
            // The camera can cull the original touch targets while pinching.
            for (const [id, point] of pointers.current) {
              if (point) event.currentTarget.setPointerCapture?.(id);
            }
            suppressClick.current = true;
            activation.current = undefined;
            pointer.current = undefined;
            return;
          }
          suppressClick.current = false;
          pointer.current = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            dragging: false,
          };
        }}
        onAuxClick={(event) => {
          if (event.button === 1) event.preventDefault();
        }}
        onPointerMove={(event) => {
          const { pointerId, clientX, clientY } = event;
          const previous = pointers.current.get(pointerId);
          if (previous) {
            pointers.current.set(pointerId, { clientX, clientY });
            if (pointers.current.size === 2) {
              const other = [...pointers.current].find(
                ([id]) => id !== pointerId,
              )?.[1];
              if (!other) return;
              const distance = Math.hypot(
                previous.clientX - other.clientX,
                previous.clientY - other.clientY,
              );
              const nextDistance = Math.hypot(
                clientX - other.clientX,
                clientY - other.clientY,
              );
              if (distance > 0 && nextDistance > 0) {
                zoomAt(
                  nextDistance / distance,
                  {
                    clientX: (previous.clientX + other.clientX) / 2,
                    clientY: (previous.clientY + other.clientY) / 2,
                  },
                  {
                    clientX: (clientX + other.clientX) / 2,
                    clientY: (clientY + other.clientY) / 2,
                  },
                );
              }
              return;
            }
          }
          const drag = pointer.current;
          if (
            !drag ||
            drag.id !== event.pointerId ||
            pointers.current.size !== 1
          ) {
            if (event.pointerType !== "touch" && !pointers.current.size) {
              clearControllerHover();
              const { target, clientX, clientY } = event;
              hoverPoint.current = { target, clientX, clientY };
              hoverFrame.current ??= requestAnimationFrame(() => {
                hoverFrame.current = undefined;
                const point = hoverPoint.current;
                hoverPoint.current = undefined;
                if (point) hoverTile(point);
              });
            }
            return;
          }
          const dx = event.clientX - drag.x,
            dy = event.clientY - drag.y;
          if (!drag.dragging && dx * dx + dy * dy < 36) return;
          if (!drag.dragging)
            event.currentTarget.setPointerCapture?.(event.pointerId);
          clearHover();
          drag.dragging = true;
          suppressClick.current = true;
          drag.x = event.clientX;
          drag.y = event.clientY;
          event.preventDefault();
          panBy(-dx, -dy);
        }}
        onPointerUp={(event) => {
          pointers.current.delete(event.pointerId);
          if (pointer.current?.id === event.pointerId)
            pointer.current = undefined;
          if (event.currentTarget.hasPointerCapture?.(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={(event) => cancelPointer(event.pointerId)}
        onLostPointerCapture={(event) => {
          if (
            event.target === event.currentTarget &&
            pointers.current.has(event.pointerId)
          ) {
            cancelPointer(event.pointerId);
          }
        }}
        onPointerLeave={(event) => {
          clearHover();
          const drag = pointer.current;
          if (
            event.pointerType === "mouse" &&
            drag?.id === event.pointerId &&
            !drag.dragging
          ) {
            pointers.current.delete(event.pointerId);
            pointer.current = undefined;
            activation.current = undefined;
            suppressClick.current = true;
          }
        }}
        onContextMenu={(event) => {
          const key = pointerTile(event);
          if (!key || !onTileMenu) return;
          event.preventDefault();
          openTileMenu(key, event.clientX, event.clientY);
        }}
        onClickCapture={(event) => {
          if (suppressClick.current && event.detail !== 0) {
            activation.current = undefined;
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          if (event.detail === 0) return;
          const id = pointerTile(event);
          const started = activation.current;
          if (started?.tileKey !== id) {
            activation.current = undefined;
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          if (id) {
            event.preventDefault();
            event.stopPropagation();
            activateTile(id, true);
            // A touch tap can arrive as a mouse click, so use the pointerdown
            // input when showing a rejected site's reason.
            const view = byKey.get(id);
            const target = pointerTarget(event);
            if (
              target &&
              showingProjectSites &&
              !projectSites?.has(id) &&
              view &&
              !view.connection &&
              !view.facility &&
              !view.tile.city &&
              started?.touch
            )
              showTooltip({
                source: target,
                clientX: event.clientX,
                clientY: event.clientY,
              });
          } else if (dismissInspectionOnBlank) {
            onCloseInspection?.();
          }
        }}
      >
        {webGLAvailable && (
          <MapSceneBoundary onError={() => setRendererState("failed")}>
            <React.Suspense fallback={null}>
              <TerritoryScene3D
                views={renderedViews}
                tiles={tiles}
                authoredInland={authoredInland}
                location={location}
                cityGrowth={cityGrowth}
                ownership={topology}
                ownerPalette={ownerPalette}
                peerColors={peerColors}
                selectedTile={selectedTile}
                highlightedTile={
                  highlightedView &&
                  highlightedView.tile.id !== selectedTile?.id
                    ? highlightedView.tile
                    : undefined
                }
                wires={wires}
                minute={game.date.minute}
                minuteOfDay={game.date.minuteOfDay}
                speed={game.speed}
                runKey={sceneRunKey}
                daylight={getSunriseSunset(game.date, game.location)}
                dark={dark}
                camera={camera}
                baseScale={baseScale}
                frame={{
                  width: size.width,
                  height: size.height,
                  dpr: window.devicePixelRatio || 1,
                  graphicsQuality: highQualityGraphics ? "high" : "standard",
                  background: dark ? [0.035, 0.055, 0.07] : [0.86, 0.9, 0.9],
                  cityService,
                  visible: !covered && size.width > 0 && size.height > 0,
                  motionAllowed: motion.allowed,
                  prefersReducedMotion: motion.prefersReducedMotion,
                  playbackRate: motion.rate,
                  weather,
                }}
                onState={setRendererState}
              />
            </React.Suspense>
          </MapSceneBoundary>
        )}
        <WeatherAtmosphere
          weather={weather}
          motion={motion}
          dark={dark}
          tutorialFocus={game.tutorialStep >= 0}
          highQuality={threeDReady && highQualityGraphics}
        />
        <div className="territoryMapStage" ref={stage}>
          {!threeDReady && activeInterties.length > 0 && (
            <svg className="territoryFacilityStatusLayer" aria-hidden="true">
              <g transform={`scale(${scale})`}>
                {activeInterties.map(({ id, from, to }) => {
                  const start = byKey.get(from)?.tile;
                  const end = byKey.get(to)?.tile;
                  if (!start || !end) return null;
                  const a = hexCenter(start);
                  const b = hexCenter(end);
                  return (
                    <line
                      key={id}
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      stroke="var(--font-color-primary)"
                      strokeWidth={4}
                      strokeDasharray="6 3"
                    />
                  );
                })}
              </g>
            </svg>
          )}
          {showStatusLayer && (
            <svg className="territoryFacilityStatusLayer" aria-hidden="true">
              <g transform={`scale(${scale})`}>
                {renderedViews.map((view) => {
                  const status = facilityMapStatus(view, game.date.minute);
                  const kind = view.connection ? "construction" : status?.kind;
                  if (!kind || kind === "unknown") return null;
                  const progress = view.connection
                    ? tileConnectionProgress(view.connection, game.date.minute)
                    : status?.progress;
                  const key = territoryMapTileKey(view.tile);
                  const origin = foregroundOrigin(view.tile);
                  return (
                    <svg
                      key={key}
                      className="territoryFog"
                      data-visibility-distance={view.visibilityDistance}
                      data-facility-status={view.connection ? undefined : kind}
                      data-connection-status={
                        view.connection ? kind : undefined
                      }
                      data-status-tile={key}
                      x={origin.x}
                      y={origin.y}
                      width={HEX_WIDTH}
                      height={HEX_WIDTH}
                      viewBox="0 0 500 500"
                      overflow="visible"
                    >
                      <FacilityMapStatusArtwork
                        kind={kind}
                        progress={progress}
                        monthsLeft={
                          view.connection
                            ? Math.max(
                                1,
                                Math.ceil(
                                  (view.connection.connectionMinute -
                                    game.date.minute) /
                                    MINUTES_PER_MONTH,
                                ),
                              )
                            : status?.monthsLeft
                        }
                      />
                    </svg>
                  );
                })}
              </g>
            </svg>
          )}
          {completionFlash && (
            <svg className="territoryFacilityStatusLayer" aria-hidden="true">
              <g transform={`scale(${scale})`}>
                <path
                  key={completionFlash.sequence}
                  className="territoryCompletionFlash"
                  data-completion-tile={territoryMapTileKey(
                    completionFlash.tile,
                  )}
                  data-motion={motion.allowed}
                  d={hexFacePath}
                  transform={`translate(${hexCenter(completionFlash.tile).x} ${hexCenter(completionFlash.tile).y})`}
                  style={{ animationDuration: `${COMPLETION_FLASH_MS}ms` }}
                />
              </g>
            </svg>
          )}
          {renderedViews.map((view) => {
            const { tile, facility, disaster } = view,
              key = territoryMapTileKey(tile),
              point = hexCenter(tile);
            const status = facilityMapStatus(view, game.date.minute);
            const construction = view.connection
              ? tileConnectionProgress(view.connection, game.date.minute)
              : status?.progress;
            const utility = !!tile.city && !!view.ownerKey;
            const cityLabel =
              tile.city?.name ?? (tile.city && citySizeLabel(tile.city.size));
            const quote = purchaseQuotes?.get(tile.id);
            const projectSite = projectSites?.get(key);
            const showName = showCityLabels && !!cityLabel;
            const cityLogo = showName
              ? branding.forOwner(view.ownerKey)
              : undefined;
            const cityLogoColor =
              view.ownerKey === "you" || view.ownerKey?.startsWith("peer:")
                ? ownerPalette[color(view.ownerKey).slice(4, -1)]
                : undefined;
            const projectPrice = projectSite
              ? money(projectSiteCapitalCost(projectSite))
              : undefined;
            const hover = tileHover(view);
            const hydroLabel =
              !view.reserved &&
              !facility &&
              (placingConventionalHydro(project) ||
                (!showingProjectSites && regional && !territorial))
                ? hydroSiteHover(tile)
                : undefined;
            const pending = pendingIds.has(tile.id);
            const unaffordable = !!quote && quote.price > availableCash;
            const ownerText = view.ownerKey
              ? view.ownerName
              : "Unclaimed territory";
            const label = territorial
              ? `Inspect ${facility?.name ?? cityLabel ?? terrainLabel(tile)}${ownerText ? ` · ${ownerText}` : ""}`
              : regional
                ? `Inspect ${facility?.name ?? cityLabel ?? hydroLabel ?? terrainLabel(tile)} on map`
                : utility
                  ? `Inspect ${[view.owned ? "" : view.ownerName, "territory"].filter(Boolean).join(" ")}${cityLabel ? ` · ${cityLabel}` : ""}`
                  : `Inspect ${territoryTileLabel(tile)}`;
            const outputFactor = projectWindOutput?.[tile.terrain] ?? 1;
            const outputModifier =
              Math.abs(outputFactor - 1) >= 0.005
                ? formatTerrainPercent(outputFactor)
                : undefined;
            const siteNote =
              hydroLabel ??
              (project && projectSite
                ? projectPlacementNote(tile, project, placementCatalogue)
                : undefined);
            const projectLabel = projectSite
              ? `${siteNote ? `${siteNote} · ` : ""}Total project cost ${projectPrice} · ${projectSite.connection ? "Connection included" : regional && !territorial ? "Available site" : "Already connected"}${outputModifier ? ` · ${outputModifier} estimated output vs flat terrain` : ""}`
              : undefined;
            const growth = tile.city && cityGrowth.get(tile.territoryId);
            const terrainAndStatus = [
              valleyDevelopmentLabel(tile) ??
                cityLabel ??
                hydroLabel ??
                terrainLabel(tile),
              growth &&
                `New buildings: ${growth.map((sector) => CITY_GROWTH_LABEL[sector]).join(", ")}`,
              facility?.name,
              status?.kind === "unknown" ? undefined : status?.label,
              !view.connection && status?.monthsLeft !== undefined
                ? `${status.monthsLeft} ${status.monthsLeft === 1 ? "month" : "months"} left`
                : undefined,
              view.connection &&
                tileConnectionLabel(view.connection, game.date.minute),
              construction !== undefined &&
                `${Math.min(99, Math.floor(construction * 100))}% complete`,
              disaster?.condition,
              disaster?.facilityImpact,
              view.owned || !view.ownerKey ? undefined : view.ownerName,
            ]
              .filter(Boolean)
              .join(" · ");
            const unconnected =
              !regional && !view.owned && !view.ownerKey
                ? "Unconnected"
                : undefined;
            const tileDescription = [
              terrainAndStatus,
              unconnected,
              hover.reason,
            ]
              .filter(Boolean)
              .join(" · ");
            const tileTooltip =
              threeDReady && unconnected
                ? [terrainAndStatus, hover.reason].filter(Boolean).join(" · ")
                : tileDescription;
            // The city is already named in the button label.
            const descriptionId =
              utility && tileDescription === cityLabel
                ? undefined
                : `${mapId}-${key}-status`;
            return (
              <button
                key={key}
                type="button"
                data-map-target={key}
                data-fleet-highlight={key === highlightedKey || undefined}
                data-map-facility={view.facility?.name}
                data-map-construction={
                  view.facility?.yearsToBuildLeft ? true : undefined
                }
                data-map-inspected={key === inspected || undefined}
                data-territory={tile.territoryId}
                data-owner={view.ownerKey}
                data-owned={view.owned}
                data-connection-building={view.connection ? true : undefined}
                data-terrain={tile.terrain}
                data-ground-condition={disaster?.ground}
                data-municipal-city={
                  !regional && tile.city && isLandTerritoryId(tile.territoryId)
                }
                data-project-site={
                  projectSite
                    ? projectSite.owned
                      ? "owned"
                      : "connection"
                    : undefined
                }
                data-purchasable={territorial ? !!view.connectable : !!quote}
                data-build-site={
                  view.buildSite ||
                  (territorial &&
                    view.owned &&
                    !facility &&
                    !view.reserved &&
                    tileHasConstructionTechnology(tile)) ||
                  undefined
                }
                data-unaffordable={unaffordable}
                data-tooltip={projectLabel ?? tileTooltip}
                aria-busy={pending || undefined}
                className={`territoryTileTarget${showName ? " territoryUtilityLabel" : ""}`}
                style={
                  {
                    left: point.x * scale,
                    top: point.y * scale,
                    width: HEX_WIDTH * scale,
                    height: HEX_HEIGHT * scale,
                    "--territory-hover-color": hover.color,
                    ...(view.ownerKey
                      ? { "--territory-owner-color": color(view.ownerKey) }
                      : {}),
                  } as MapStyle
                }
                tabIndex={key === activeRoving ? 0 : -1}
                aria-label={
                  showingProjectSites
                    ? projectLabel
                      ? `Inspect ${hydroLabel ? projectLabel : `${territoryTileLabel(tile)} · ${projectLabel}`}`
                      : facility || tile.city
                        ? label
                        : `Inspect ${hydroLabel ?? territoryTileLabel(tile)} · ${hover.reason || "unavailable for this project"}`
                    : quote && pricePreview
                      ? `Connection price for ${territoryTileLabel(tile)} · ${money(quote.price)}`
                      : quote
                        ? `${unaffordable ? "Inspect" : "Connect"} ${territoryTileLabel(tile)} · ${money(quote.price)} · ${tilePurchaseBenefitLabel(quote)}${"buildMonths" in quote ? ` · ${formatConnectionDuration(quote.buildMonths)}` : ""}${unaffordable ? "; not enough available cash" : ""}`
                        : label
                }
                aria-pressed={key === activeSelected}
                aria-describedby={descriptionId}
                onFocus={(event) => {
                  setRovingId(key);
                  if (key !== selected) onSelect(key);
                  // Touch focus can arrive between pointerup and click.
                  if (
                    !pointer.current &&
                    !pointers.current.size &&
                    activation.current?.tileKey !== key
                  ) {
                    clearHover();
                    revealTile(tile);
                    const rect = event.currentTarget.getBoundingClientRect();
                    showTooltip({
                      source: event.currentTarget,
                      clientX: rect.left + rect.width / 2,
                      clientY: rect.top + rect.height / 2,
                    });
                  }
                }}
                onBlur={clearHover}
                onClick={() => {
                  activateTile(key);
                }}
                onKeyDown={(event) => {
                  if (
                    onTileMenu &&
                    (event.key === "ContextMenu" ||
                      (event.shiftKey && event.key === "F10"))
                  ) {
                    event.preventDefault();
                    event.stopPropagation();
                    const rect = event.currentTarget.getBoundingClientRect();
                    openTileMenu(
                      key,
                      rect.left + rect.width / 2,
                      rect.top + rect.height / 2,
                    );
                    return;
                  }
                  if (
                    (event.key === "Enter" || event.key === " ") &&
                    !event.repeat
                  )
                    rememberActivation(key);
                  navigate(event, key);
                }}
              >
                <span className="territoryTileHitArea" aria-hidden="true" />
                {projectSite && (
                  <svg
                    className="projectSiteOutline"
                    aria-hidden="true"
                    viewBox={`${-HEX_WIDTH / 2} ${-HEX_HEIGHT / 2} ${HEX_WIDTH} ${HEX_HEIGHT}`}
                  >
                    <path d={hexFacePath} />
                    {key === activeSelected && (
                      <path
                        className="projectSiteInnerOutline"
                        d={hexFacePath}
                        transform="scale(.85)"
                      />
                    )}
                  </svg>
                )}
                {showName && (
                  <strong>
                    {cityLogo && (
                      <UtilityLogoIcon
                        logo={cityLogo}
                        color={cityLogoColor}
                        className="territoryCityLogo"
                      />
                    )}
                    <span>{cityLabel}</span>
                  </strong>
                )}
                {projectSite && (
                  <span className="territoryTilePrice" aria-hidden="true">
                    <b>{projectPrice}</b>
                    {outputModifier && (
                      <span
                        className="territoryTileProduction"
                        data-favorable={outputFactor > 1}
                      >
                        {outputModifier}
                        <ConceptIcon
                          concept="supply"
                          fontSize="small"
                          color="inherit"
                          decorative
                        />
                      </span>
                    )}
                  </span>
                )}
                {quote && !projectPlanning && (
                  <span className="territoryTilePrice" aria-hidden="true">
                    <b>{pending ? "Connecting…" : money(quote.price)}</b>
                    {quote.benefit !== "general" && (
                      <span>{tilePurchaseBenefitLabel(quote)}</span>
                    )}
                  </span>
                )}
                {descriptionId && (
                  <span className="srOnly" id={descriptionId}>
                    {tileDescription}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div
          ref={tooltip}
          className="themedTooltipSurface territoryMapTooltip"
          role="tooltip"
          hidden
        />
      </div>
    </div>
  );
}
