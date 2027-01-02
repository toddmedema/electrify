import {
  isControllerKey,
  inputScope,
  isVisibleInputElement,
} from "../../desktop/InputNavigation";
import { controllerMapPanEvent, type MapPan } from "../../desktop/MapPan";
import { restoreToolTriggerFocus } from "../../FocusVisibility";
import * as React from "react";
import { Button } from "@mui/material";
import ConceptIcon from "../base/ConceptIcon";
import UtilityLogoIcon from "../base/UtilityLogoIcon";
import { playerColor } from "../base/PlayerColor";
import { utilityBranding } from "../../helpers/UtilityBranding";
import type { GameType, TerrainType, TerritoryId } from "../../Types";
import { terrainLabel } from "../../data/TerrainLabels";
import type { TerritoryTileDefinition } from "../../data/TerritoryTiles";
import { getHydroSite } from "../../data/HydroSites";
import { formatWatts } from "../../helpers/Format";
import {
  territoryMapTileKey,
  type TerritoryMapTileKey,
  type TerritoryTileView,
} from "../../helpers/TerritoryMapState";
import { multiplayerTerritoryProjection } from "../../helpers/MultiplayerTerritory";
import {
  formatConnectionDuration,
  tileConnectionLabel,
  tileConnectionProgress,
} from "../../helpers/TerritoryConnections";
import { cityGrowthAt, type CityGrowthSector } from "../../helpers/CityDemand";
import {
  type ProjectSelection,
  type ReadyProjectSite,
  projectBuildMonths,
  projectSiteCapitalCost,
} from "../../helpers/ProjectBuild";
import {
  projectPlacementNote,
  projectSiteSizeIssue,
  supportingSizeLimit,
} from "../../helpers/SiteLimitCopy";
import { TUTORIAL_MAP_FOCUS } from "../../data/TutorialMap";
import { getSunriseSunset, MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { currentTick } from "../../helpers/GameSelectors";
import { isSoloRegionalGame } from "../../helpers/SoloMapVersion";
import type { RendererState } from "../base/territory-3d/TerritoryCanvas3D";
import useTerritoryCamera, { PAN_OVERSCAN } from "./useTerritoryCamera";
import { isRegionalMultiplayerVersion } from "../../data/MultiplayerRegions";
import { goldenGateCrossing } from "../base/MapLandmarks";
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
import { getScenario } from "../../data/Scenarios";
import { acquisitionMarketFor } from "../../helpers/UtilityMarket";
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
  type MapPoint,
  type HexWire,
} from "../base/TerritoryHexGeometry";
import {
  TERRITORY_OWNER_PALETTE,
  territoryTileLabel,
  compactTownLabels,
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
    next !== retained.current &&
    (next.length !== retained.current.length ||
      next.some((item, i) => !equal(item, retained.current[i])))
  )
    retained.current = next;
  return retained.current;
}
/** Co-op sites explain a size limit; the regional board offers only the sites that fit. */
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
    (game.multiplayer?.territorial || namedHydro) &&
    !view.reserved &&
    !view.connection &&
    (view.owned || !view.ownerKey)
  ) {
    const sizeIssue = projectSiteSizeIssue(view.tile, project);
    if (sizeIssue) return sizeIssue;
  }
  return "Unavailable for this project";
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
      a.landmarkCity === b.landmarkCity &&
      a.urbanRiver === b.urbanRiver &&
      a.waterMask === b.waterMask &&
      a.damOutlet === b.damOutlet &&
      a.damBankMask === b.damBankMask &&
      a.narrowWaterMask === b.narrowWaterMask &&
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

// Use the same off-board backdrop during WebGL initialization and fallback.
const MAP_BACKGROUND = [0.035, 0.055, 0.07] as const;
const MAP_BACKGROUND_CSS = `rgb(${MAP_BACKGROUND.map((channel) => `${Math.round(channel * 1000) / 10}%`).join(", ")})`;

type MapStyle = React.CSSProperties & {
  "--territory-owner-color"?: string;
  "--territory-hover-color"?: string;
};
export interface MapTileMenuTarget {
  key: TerritoryMapTileKey;
  top: number;
  left: number;
}

/** The largest part of the map no panel covers: its offset from the map center and its size. */
function uncoveredMapArea(viewport: HTMLElement | null, scale: number) {
  if (!viewport || scale <= 0) return undefined;
  const map = viewport.getBoundingClientRect();
  if (map.width <= 0 || map.height <= 0) return undefined;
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
    width: (right - left) / scale,
    height: (bottom - top) / scale,
  };
}

function uncoveredMapCenterShift(viewport: HTMLElement | null, scale: number) {
  const area = uncoveredMapArea(viewport, scale);
  return { x: area?.x ?? 0, y: area?.y ?? 0 };
}

interface Props {
  game: GameType;
  views: readonly TerritoryTileView[];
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
  project?: ProjectSelection;
  projectSites?: ReadonlyMap<TerritoryMapTileKey, ReadyProjectSite>;
  guidedSite?: TerritoryMapTileKey;
  guidedSitePrompt?: HTMLParagraphElement | null;
  onProjectDrop?: (key: TerritoryMapTileKey) => void;
  projectWindOutput?: Partial<Record<TerrainType, number>>;
}
// On a phone a bounding-box midpoint can clip both sides of the grid.
// Slide the visible window between tile edges, keeping home and its neighbors.
function phoneOpeningX(
  views: readonly TerritoryTileView[],
  home: HexPosition,
  y: number,
  halfWidth: number,
  halfHeight: number,
) {
  const focus = hexCenter(home).x;
  const reach = halfWidth - HEX_WIDTH / 2;
  let left = focus - Math.max(0, halfWidth - HEX_WIDTH);
  let right = 2 * focus - left;
  const xs: number[] = [];
  for (const { tile, owned } of views) {
    if (!owned) continue;
    const point = hexCenter(tile);
    if (Math.abs(point.y - y) + HEX_HEIGHT / 2 > halfHeight) continue;
    xs.push(point.x);
    const q = tile.q - home.q,
      r = tile.r - home.r;
    if (Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) === 1) {
      left = Math.max(left, point.x - reach);
      right = Math.min(right, point.x + reach);
    }
  }
  if (left > right) return focus;
  let best = focus,
    count = -1;
  for (const x of [focus, ...xs.flatMap((x) => [x - reach, x + reach])]) {
    const candidate = Math.max(left, Math.min(right, x));
    const visible = xs.filter(
      (value) => Math.abs(value - candidate) <= reach,
    ).length;
    if (
      visible > count ||
      (visible === count &&
        Math.abs(candidate - focus) < Math.abs(best - focus))
    ) {
      best = candidate;
      count = visible;
    }
  }
  return best;
}

export default function TerritoryHexMap({
  game,
  views,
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
  project,
  projectSites,
  guidedSite,
  guidedSitePrompt,
  onProjectDrop,
  projectWindOutput,
}: Props) {
  const territorial = game.multiplayer?.territorial;
  // Browsing the catalogue has no site restrictions until a project is selected.
  const showingProjectSites = projectSites !== undefined;
  const mapId = React.useId();
  const workspace = useGameWorkspaceLayout();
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
      utilityId: view.utilityId,
      developed: view.developed,
      submerged: needsSubmergedCable(view),
    })),
    (a, b) =>
      sameTile(a.tile, b.tile) &&
      a.offMapRiverEdge === b.offMapRiverEdge &&
      a.ownerKey === b.ownerKey &&
      a.utilityId === b.utilityId &&
      a.developed === b.developed &&
      a.submerged === b.submerged,
  );
  const tiles = React.useMemo(
    () => topology.map((view) => view.tile),
    [topology],
  );
  const crossing = React.useMemo(() => goldenGateCrossing(tiles), [tiles]);
  /** Board coordinates in hex space, so the controller hover only steps onto real tiles. */
  const board = React.useMemo(() => {
    const coordinates = new Set<string>();
    const keys = new Map<string, TerritoryMapTileKey>();
    const centers = new Map<TerritoryMapTileKey, MapPoint>();
    for (const view of topology) {
      const { q, r } = view.tile;
      const coordinate = `${q},${r}`;
      coordinates.add(coordinate);
      const key = territoryMapTileKey(view.tile);
      keys.set(coordinate, key);
      centers.set(key, hexCenter(view.tile));
    }
    return { coordinates, keys, centers };
  }, [topology]);
  const {
    seed,
    startingYear,
    location,
    scenarioId,
    customScenario,
    utilityLogo,
    municipalUtilities,
    startingDemandScale,
    demandShapeExponent,
    campaign,
    date: { year },
  } = game;
  const market = acquisitionMarketFor(game);
  const compactLesson = !!getScenario(scenarioId, customScenario)?.guidedMap;
  const seat = game.multiplayer?.seat;
  const utilityLogos = game.multiplayer?.utilityLogos;
  const branding = React.useMemo(
    () => utilityBranding(seed, utilityLogo, utilityLogos, seat, market),
    [seed, utilityLogo, utilityLogos, seat, market],
  );
  const cityGrowth = React.useMemo(() => {
    const growth = new Map<TerritoryId, readonly CityGrowthSector[]>();
    const profileGame = {
      seed,
      startingYear,
      location,
      scenarioId,
      customScenario,
      municipalUtilities,
      startingDemandScale,
      demandShapeExponent,
      campaign,
    };
    // Only a market names its cities' own demand profiles.
    for (const { tile, utilityId } of topology) {
      if (!utilityId) continue;
      const sectors = cityGrowthAt(profileGame, year, utilityId);
      if (sectors.length) growth.set(tile.territoryId, sectors);
    }
    return growth;
  }, [
    topology,
    seed,
    startingYear,
    location,
    scenarioId,
    customScenario,
    municipalUtilities,
    startingDemandScale,
    demandShapeExponent,
    campaign,
    year,
  ]);
  const byKey = React.useMemo(
    () => new Map(views.map((view) => [territoryMapTileKey(view.tile), view])),
    [views],
  );
  const showCityLabels = showNames && !projectSites?.size;
  const activeSelected = selected && byKey.has(selected) ? selected : undefined;
  React.useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.repeat ||
        event.defaultPrevented ||
        // Keyboard dismissal belongs to the window stack. Controller Back exits
        // a front inspector to the toolbar.
        (inspectionWindow &&
          (inspectionWindow !== "front" || !isControllerKey(event))) ||
        !(
          onCloseInspection ||
          onCloseProject ||
          activeSelected ||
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
      if (onCloseProject) {
        onCloseProject(event);
        return;
      }
      const objective = inputScope().querySelector<HTMLElement>(
        "[data-tutorial-controller-objective]",
      );
      const entry = map.querySelector<HTMLButtonElement>(
        ".territoryMapLayerToggle",
      );
      if (
        (!entry || !isVisibleInputElement(entry)) &&
        objective &&
        isVisibleInputElement(objective)
      ) {
        restoreToolTriggerFocus(objective, event);
        return;
      }
      onCloseInspection?.(false);
      onDeselect?.();
      restoreToolTriggerFocus(entry ?? null, event);
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [
    activeSelected,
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
    readViewportCenter,
    zoomAt,
  } = useTerritoryCamera({
    stage,
    viewport,
    baseScale,
    tiles,
    initialTile: (selected ? byKey.get(selected)?.tile : undefined) ?? homeTile,
  });
  const compactLabels = React.useMemo(
    () => compactTownLabels(topology, scale, activeSelected),
    [topology, scale, activeSelected],
  );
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
  const pinchCenter = React.useRef<ReturnType<typeof readViewportCenter>>();
  const gestureScale = React.useRef<number>();
  const suppressClick = React.useRef(false);
  const activation = React.useRef<{
    tileKey: TerritoryMapTileKey;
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
    pinchCenter.current = undefined;
    pointer.current = undefined;
    activation.current = undefined;
    suppressClick.current = true;
  };
  const legacyGeneration = game.campaign?.generationIndex;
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
    if (compactLesson) {
      // The lesson opens on home. On a screen too narrow for the company's whole opening grid,
      // zoom out until its farthest tile is in view, since a lesson's first target can be there.
      const home = hexCenter(TUTORIAL_MAP_FOCUS);
      const reach = views.reduce(
        (reach, { tile, owned }) => {
          if (!owned) return reach;
          const point = hexCenter(tile);
          return {
            x: Math.max(reach.x, Math.abs(point.x - home.x) + HEX_WIDTH / 2),
            y: Math.max(reach.y, Math.abs(point.y - home.y) + HEX_HEIGHT / 2),
          };
        },
        { x: HEX_WIDTH / 2, y: HEX_HEIGHT / 2 },
      );
      const fit =
        Math.min(size.width / (2 * reach.x), size.height / (2 * reach.y)) /
        baseScale;
      setCamera({ ...home, zoom: Math.max(minZoom, Math.min(1, fit)) });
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
    const y = Math.max(focus.y - rangeY, Math.min(center.y, focus.y + rangeY));
    const phoneOpening =
      !previous &&
      !game.multiplayer &&
      !legacy &&
      size.width < 600 &&
      homeTile &&
      activeRoving === homeKey;
    // Keep the capital visible while widening toward the established grid.
    // Frame once per run or generation. New purchases and resize keep the player's camera.
    setCamera(
      {
        x: phoneOpening
          ? phoneOpeningX(
              views,
              homeTile,
              y,
              size.width / halfScale,
              size.height / halfScale,
            )
          : Math.max(focus.x - rangeX, Math.min(center.x, focus.x + rangeX)),
        y,
        zoom: openingZoom,
      },
      handover && motion.allowed,
      HANDOVER_CAMERA_SHIFT_MS,
    );
  }, [
    cameraMemory,
    cameraScope,
    runId,
    game.seed,
    compactLesson,
    sceneId,
    legacyGeneration,
    legacyTermStart,
    game.multiplayer,
    homeKey,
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
  // A project can fit only land far from the company, such as a dam upriver. When the player
  // picks or resizes one and no highlighted site is in view, bring the nearest into view.
  const offered = projectSites?.values().next().value?.facility;
  const offeredProject =
    offered && `${offered.name}|${offered.peakW}|${offered.peakWh}`;
  const revealed = React.useRef<{
    project: string;
    sites: NonNullable<typeof projectSites>;
  }>();
  React.useLayoutEffect(() => {
    if (!offeredProject || !projectSites) {
      revealed.current = undefined;
      return;
    }
    const previous = revealed.current;
    if (!size.width || !size.height || previous?.project === offeredProject)
      return;
    revealed.current = { project: offeredProject, sites: projectSites };
    // Lessons frame their own taught site. A resize keeps a site the player chose.
    if (guidedSite || (selected && previous?.sites.has(selected))) return;
    const pose = camera.getSnapshot();
    const poseScale = baseScale * pose.zoom;
    const area = uncoveredMapArea(viewport.current, poseScale) ?? {
      x: 0,
      y: 0,
      width: size.width / poseScale,
      height: size.height / poseScale,
    };
    const center = { x: pose.x + area.x, y: pose.y + area.y };
    const points = [...projectSites.values()].map(({ tile }) =>
      hexCenter(tile),
    );
    if (
      points.some(
        (point) =>
          Math.abs(point.x - center.x) < area.width / 2 &&
          Math.abs(point.y - center.y) < area.height / 2,
      )
    )
      return;
    const span = (point: MapPoint) =>
      Math.hypot(point.x - center.x, point.y - center.y);
    const nearest = points.reduce((best, point) =>
      span(point) < span(best) ? point : best,
    );
    setCamera({ x: nearest.x - area.x, y: nearest.y - area.y });
  }, [
    baseScale,
    camera,
    guidedSite,
    offeredProject,
    projectSites,
    selected,
    setCamera,
    size.height,
    size.width,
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
    const invalidatePinchCenter = () => {
      pinchCenter.current = undefined;
    };
    const measure = () => {
      invalidatePinchCenter();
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
    // Scroll does not bubble, but an ancestor scroll can move the viewport.
    const visualViewport = window.visualViewport;
    window.addEventListener("scroll", invalidatePinchCenter, true);
    window.addEventListener("resize", invalidatePinchCenter);
    visualViewport?.addEventListener("scroll", invalidatePinchCenter);
    visualViewport?.addEventListener("resize", invalidatePinchCenter);
    return () => {
      window.removeEventListener("scroll", invalidatePinchCenter, true);
      window.removeEventListener("resize", invalidatePinchCenter);
      visualViewport?.removeEventListener("scroll", invalidatePinchCenter);
      visualViewport?.removeEventListener("resize", invalidatePinchCenter);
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
  // Power and status change every tick, but the camera and tile centers usually stay put.
  const visibleTiles = React.useMemo(
    () =>
      tiles.filter((tile) => {
        const key = territoryMapTileKey(tile);
        const point = board.centers.get(key)!;
        return (
          key === activeRoving ||
          (Math.abs(point.x - cullCenter.x) <
            worldWidth / 2 + HEX_WIDTH + PAN_OVERSCAN &&
            Math.abs(point.y - cullCenter.y) <
              worldHeight / 2 + HEX_WIDTH + PAN_OVERSCAN)
        );
      }),
    [
      tiles,
      board,
      activeRoving,
      cullCenter.x,
      cullCenter.y,
      worldWidth,
      worldHeight,
    ],
  );
  const renderedTiles = useStableArray(visibleTiles, (a, b) => a === b);
  React.useLayoutEffect(syncControllerHover, [
    renderedTiles,
    syncControllerHover,
  ]);
  const siteLimitsApply = !!game.multiplayer?.territorial;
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
  const competitorIds = React.useMemo(
    () => market?.competitors.map((competitor) => competitor.id),
    [market],
  );
  const peerColors = React.useMemo(
    () => territoryPeerColors(peerIds),
    [peerIds],
  );
  const color = (id: string) =>
    territoryOwnerColor(id, peerColors, competitorIds);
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
  const { utilityColor } = game;
  const utilityColors = game.multiplayer?.utilityColors;
  const ownerPalette = React.useMemo(() => {
    // Both the SVG overlay and the 3D borders resolve these same palette variables.
    const palette: Record<string, string> = {
      ...TERRITORY_OWNER_PALETTE.dark,
      "--territory-owner-you": playerColor(
        seatIndex ?? Math.max(0, seatOrder.indexOf(seatId ?? "")),
        seatId,
        seatId ? utilityColors?.[seatId] : utilityColor,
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
        slot >= 0 || utilityColors?.[id] || id.startsWith("local-p")
          ? playerColor(Math.max(0, slot), id, utilityColors?.[id])
          : undefined;
      if (peerColor) palette[variable.slice(4, -1)] = peerColor;
    }
    return palette;
  }, [
    orderedPeers,
    seatOrder,
    seatId,
    peerColors,
    seatIndex,
    utilityColor,
    utilityColors,
  ]);
  const tileHover = (view: TerritoryTileView) => {
    const { tile } = view;
    const missingHydroSite =
      !tile.hydroSiteId &&
      !tile.inheritedDam &&
      placingConventionalHydro(project) &&
      (!!territorial || isSoloRegionalGame(game));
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
    return available("");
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
  const selectedRoute =
    activeSelected &&
    (!showingProjectSites || projectSites?.get(activeSelected)?.connection)
      ? byKey.get(activeSelected)?.route
      : undefined;
  const routeTiles = React.useMemo(
    () =>
      selectedRoute?.tileIds.slice(0, -1).flatMap((id) => {
        const tile = byKey.get(id)?.tile;
        return tile ? [tile] : [];
      }),
    [byKey, selectedRoute],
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
          Math.max(40, map.height * (tile.city ? 0.6 : 0.35)),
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
    activation.current = key ? { tileKey: key, touch } : undefined;
  };
  const activateTile = (key: TerritoryMapTileKey, fromPointer = false) => {
    activation.current = undefined;
    const view = byKey.get(key);
    if (!view) return;
    const { tile } = view;
    onSelect(key);
    if (key === inspected) onDeselect?.();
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
  // The layer toggle is the map's entry control: up from it moves into the roving tile.
  const enterMapFromControl = React.useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (event.key !== "ArrowUp") return;
      // Let controller navigation reach the tutorial card during the layer lesson.
      if (
        isControllerKey(event.nativeEvent) &&
        event.currentTarget.classList.contains("tutorialTarget")
      )
        return;
      const entry = stage.current?.querySelector<HTMLButtonElement>(
        "[data-map-target][tabindex='0']",
      );
      if (!entry) return;
      event.preventDefault();
      entry.focus({ preventScroll: true });
    },
    [],
  );
  return (
    <div
      className="territoryMap"
      data-renderer={rendererState}
      data-live-peer-links={territorial ? activeInterties.length : undefined}
      aria-label="Terrain and grid facilities"
      style={{ ...ownerPalette, backgroundColor: MAP_BACKGROUND_CSS }}
      // Returning focus to a map control ends the previous stick aim.
      onFocusCapture={clearControllerHover}
    >
      <MapStatusLayers
        showStatus={showStatusLayer}
        onStatusChange={setShowStatusLayer}
        showNames={showNames}
        onNamesChange={setShowNames}
        onKeyDown={enterMapFromControl}
      />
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
        aria-label={territorial ? "Territorial map" : "Regional map"}
        data-camera-scale={scale}
        tabIndex={-1}
        ref={viewport}
        onBlur={(event) => {
          if (event.target === event.currentTarget) clearControllerHover();
        }}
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
            // Scroll or resize can invalidate this until the gesture ends.
            pinchCenter.current =
              pointers.current.size === 2 &&
              Array.from(pointers.current.values()).every(Boolean)
                ? readViewportCenter()
                : undefined;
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
                  (pinchCenter.current ??= readViewportCenter()),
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
          pinchCenter.current = undefined;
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
            pinchCenter.current = undefined;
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
                boardViews={views}
                tiles={tiles}
                location={location}
                sharedProjection={
                  regionalMultiplayer
                    ? multiplayerTerritoryProjection(game)
                    : undefined
                }
                cityGrowth={cityGrowth}
                ownership={topology}
                ownerPalette={ownerPalette}
                peerColors={peerColors}
                competitorIds={competitorIds}
                selectedTile={selectedTile}
                routeTiles={routeTiles}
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
                camera={camera}
                baseScale={baseScale}
                frame={{
                  width: size.width,
                  height: size.height,
                  dpr: window.devicePixelRatio || 1,
                  graphicsQuality: highQualityGraphics ? "high" : "standard",
                  background: MAP_BACKGROUND,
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
              point = board.centers.get(key)!;
            const status = facilityMapStatus(view, game.date.minute);
            const construction = view.connection
              ? tileConnectionProgress(view.connection, game.date.minute)
              : status?.progress;
            const utility = !!tile.city && !!view.ownerKey;
            const cityLabel =
              tile.city?.name ?? (tile.city && citySizeLabel(tile.city.size));
            const projectSite = projectSites?.get(key);
            const showName = showCityLabels && !!cityLabel;
            const cityLogo =
              showName && !view.utilityId?.startsWith("mun-")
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
                (!showingProjectSites && !territorial))
                ? hydroSiteHover(tile)
                : undefined;
            const ownerText = view.ownerKey
              ? view.ownerName
              : "Unclaimed territory";
            const subject = facility?.name ?? cityLabel ?? terrainLabel(tile);
            const label = territorial
              ? `Inspect ${subject}${ownerText ? ` · ${ownerText}` : ""}`
              : `Inspect ${facility?.name ?? cityLabel ?? hydroLabel ?? terrainLabel(tile)}${view.acquisitionId ? ` · ${view.ownerName}` : ""} on map`;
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
            // Nothing waits in the starting grid, so there is no total to state.
            const months = projectSite?.connection
              ? projectBuildMonths(game, projectSite)
              : 0;
            const totalWait = months
              ? ` · ${formatConnectionDuration(months)} total`
              : "";
            const projectLabel = projectSite
              ? `${siteNote ? `${siteNote} · ` : ""}Total project cost ${projectPrice} · ${projectSite.connection ? `Connection included · ${projectSite.connection.purchases.length === 1 ? "1 tile" : projectSite.connection.purchases.length + " tiles"}${totalWait}` : !territorial ? "Available site" : "Already connected"}${outputModifier ? ` · ${outputModifier} estimated output vs flat terrain` : ""}`
              : undefined;
            const growth = tile.city && cityGrowth.get(tile.territoryId);
            const terrainAndStatus = [
              cityLabel ?? hydroLabel ?? terrainLabel(tile),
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
            const tileDescription = [terrainAndStatus, hover.reason]
              .filter(Boolean)
              .join(" · ");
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
                data-town-marker={
                  (showName && compactLabels.has(tile.id)) || undefined
                }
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
                data-project-site={
                  projectSite
                    ? projectSite.owned
                      ? "owned"
                      : "connection"
                    : undefined
                }
                data-purchasable={territorial ? !!view.connectable : undefined}
                data-build-site={
                  view.buildSite ||
                  (territorial &&
                    view.owned &&
                    !facility &&
                    !view.reserved &&
                    tileHasConstructionTechnology(tile)) ||
                  undefined
                }
                data-tooltip={projectLabel ?? tileDescription}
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
                  <strong
                    className={
                      tile.id === crossing?.city ? "besideBridge" : undefined
                    }
                  >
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
