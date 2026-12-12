import { tutorialPresentation } from "../tutorials/Presentation";
import {
  initDataCenterCustomers,
  type DataCenterCustomerSources,
} from "../../data/DataCenterCustomers";
import { getHydroAvailability, getHydroSite } from "../../data/HydroSites";
import {
  multiplayerHydroAvailability,
  multiplayerTerritoryViews,
} from "../../helpers/MultiplayerTerritory";
import { regionalMapViews } from "../../helpers/RegionalMap";
import { unavailableMapConnectionReason } from "../../helpers/MapConnections";
import "./MultiplayerTerritory.scss";
import { CouchPlayerText } from "../../couch/PlayerColor";
import * as React from "react";
import { TransitionGroup } from "react-transition-group";
import MapPanelSlide from "../base/MapPanelSlide";
import { MapProjectPanel, ProjectFocusHandoff } from "../base/MapPanelWindow";
import RemovalCollapse from "../base/RemovalCollapse";
import { Button, Typography, useMediaQuery } from "@mui/material";
import { SIDE_TOOL_MIN_WIDTH } from "../../WorkspaceLayout";
import { CUSTOMER_MARKET_MULTIPLIER } from "../../helpers/Customers";
import {
  reviewTutorialStep,
  tutorialActionsForGame,
} from "../../reducers/Tutorial";
import { getTutorialStep } from "../../data/Scenarios";
import { showsGuidedTutorialMap } from "../../data/TutorialMap";
import DesktopBuildRail from "../base/DesktopBuildRail";
import { restoreToolTriggerFocus } from "../../FocusVisibility";
import {
  landTransferredCustomers,
  unavailableTileConnectionReason,
} from "../../helpers/Territories";
import { utilityOffer } from "../../helpers/Expansion";
import TileConnectionBuildStatus from "../base/TileConnectionBuildStatus";
import { currentTick } from "../../helpers/GameSelectors";
import { facilityIconSrc } from "../../helpers/FacilityIcon";
import {
  formatCount,
  formatFacilitySize,
  formatWatts,
} from "../../helpers/Format";
import type {
  DemandByTypeType,
  TerritoryId,
  TerritoryTileId,
  UtilityAcquisitionId,
} from "../../Types";
import { UTILITY_AREAS } from "../../data/UtilityExpansion";
import { terrainLabel } from "../../data/TerrainLabels";
import {
  hasTerritoryNetwork,
  tileFitsFacility,
} from "../../helpers/TerritoryTiles";
import {
  territoryMapBoard,
  territoryMapTileKey,
  type TerritoryMapTileKey,
  type TerritoryTileView,
} from "../../helpers/TerritoryMapState";
import type { GameType } from "../../Types";
import { useToolState } from "../base/GameToolMemory";
import { useBuildForecast } from "../base/BuildForecast";
import { windOutputByTerrain } from "../../helpers/ExpectedOutput";
import {
  formatConnectionDuration,
  tileConnectionStatus,
} from "../../helpers/TerritoryConnections";
import { terrainModifiers } from "../../helpers/TerrainModifiers";
import { tileSiteLimitLabel } from "../../helpers/SiteLimitCopy";
import { customerMarketSizeAt } from "../../helpers/Customers";
import { cityCustomerCount } from "../../helpers/CityProfiles";
import {
  citySizeLabel,
  formatTerrainPercent,
  tileHasConstructionTechnology,
} from "../base/TerritoryTileFacts";
import { cityDemandByType } from "../../helpers/CityDemand";
import { facilityMapStatus } from "../base/FacilityMapStatus";
import TerritoryHexMap, { type MapTileMenuTarget } from "./TerritoryHexMap";
import TerritoryTileMenu from "./TerritoryTileMenu";
import AcquisitionReviewDialog from "../base/AcquisitionReviewDialog";
import ConceptIcon from "../base/ConceptIcon";
import { useMoney } from "../base/CurrencyContext";
import { useFleetMapCue } from "../base/FleetMapCue";
import { useAppDispatch, useAppSelector } from "../../Store";
import {
  tutorialViewedMapTool,
  tutorialInspectedMapFacility,
  tutorialGeneratorPowerChanged,
  tutorialStorageEnergyChanged,
} from "../../reducers/GameActions";
import {
  findTileControl,
  TileInspectionSurface,
} from "../base/TileWorkspaceSurface";
import ExpandedFacilityDetails, {
  FacilityDetailActions,
} from "../base/ExpandedFacilityDetails";
import { signature } from "../base/DeferredProjection";
import {
  projectMapSites,
  projectSiteQuote,
  type ProjectSelection,
  type ReadyProjectSite,
} from "../../helpers/ProjectBuild";
import {
  GameToolCloseContext,
  GameBuildCompleteContext,
  GameWorkspaceLayoutContext,
  MapWorkspacePanelContext,
} from "../base/GameWorkspaceContext";
import ChartForecastDemandByType, {
  demandTypesBySizeAtStart,
} from "../base/ChartForecastDemandByType";
import ChartLegend from "../base/ChartLegend";
import { demandTypeColors } from "../../Theme";
import {
  mapConnectionQuote,
  TerritoryTilePurchasesProvider,
  useTerritoryTilePurchases,
} from "../base/TerritoryTilePurchases";

function ProjectBuildUnavailable({
  onClose,
}: {
  onClose: (dismissedBy?: KeyboardEvent) => void;
}) {
  return (
    <MapProjectPanel
      catalogue
      title="Project planner unavailable"
      focusKey="project-unavailable"
      onClose={onClose}
    >
      <p role="status">
        The project planner could not load. Close this panel and open Build to
        try again.
      </p>
    </MapProjectPanel>
  );
}

function DeferredProjectBuild({
  onLoadFailure,
  ...props
}: React.ComponentProps<typeof import("../base/ProjectBuild").default> & {
  onLoadFailure: () => void;
}) {
  // A new opening can retry a failed chunk without disturbing the map or saved project.
  const [ProjectBuild] = React.useState(() =>
    React.lazy(() =>
      import(
        /* webpackChunkName: "project-build" */ "../base/ProjectBuild"
      ).catch(() => {
        onLoadFailure();
        return { default: ProjectBuildUnavailable };
      }),
    ),
  );
  const focusHandoff = React.useRef(false);
  return (
    <ProjectFocusHandoff.Provider value={focusHandoff}>
      <React.Suspense
        fallback={
          <MapProjectPanel
            catalogue={props.catalogue}
            title={
              !props.catalogue && props.project
                ? `${props.project.name} · ${formatWatts(props.project.peakW)}`
                : "Build"
            }
            focusKey="project-loading"
            onClose={props.onClose}
          >
            <p role="status">Loading project planner…</p>
          </MapProjectPanel>
        }
      >
        <ProjectBuild {...props} />
      </React.Suspense>
    </ProjectFocusHandoff.Provider>
  );
}

type Props = {
  game: GameType;
  facilityActions: FacilityDetailActions;
  onAcquire?: React.ComponentProps<typeof AcquisitionReviewDialog>["onAcquire"];
  onAgreements?: (peer: string) => void;
};

/** Shared purchase coordination lets the inspector and rapid-buy map use one pending budget. */
export default function TerritoryNetwork(props: Props) {
  return (
    <TerritoryTilePurchasesProvider game={props.game}>
      <TileNetwork {...props} />
    </TerritoryTilePurchasesProvider>
  );
}

function TileNetwork(props: Props) {
  const { game } = props;
  const panel = React.useContext(MapWorkspacePanelContext);
  const {
    showTile,
    hideTile,
    tileWindow,
    openPanels,
    showProject,
    hideProject,
    returnToMap,
  } = panel ?? {};
  const network = hasTerritoryNetwork(game);
  const territorial = !!game.multiplayer?.territorial;
  const regional = !network && !territorial;
  const companyEnded = !!game.multiplayer?.ending;
  const [sources, setSources] = React.useState<DataCenterCustomerSources>();
  React.useEffect(() => {
    if (!regional) return;
    let active = true;
    initDataCenterCustomers().then(
      (loaded) => {
        if (active) setSources(loaded);
      },
      () => {}, // Geography is playable without the optional utility names.
    );
    return () => {
      active = false;
    };
  }, [regional]);
  const map = React.useRef<HTMLElement>(null);
  const lastTile = React.useRef<TerritoryMapTileKey>();
  const focusAfterClose = React.useRef<TerritoryMapTileKey>();
  const restoringFocus = React.useRef(false);
  const layout = React.useContext(GameWorkspaceLayoutContext);
  const desktopRail = (layout?.effectiveWidth ?? 0) >= SIDE_TOOL_MIN_WIDTH;
  const tutorialActions = tutorialActionsForGame(game);
  const tutorialStep = tutorialActions && getTutorialStep(game);
  const tutorialUi = tutorialPresentation(tutorialStep);
  const openingTutorialBuild = tutorialStep?.phase === "OPEN_BUILD";
  const guidedMap = showsGuidedTutorialMap(
    game.tutorialStep,
    !!game.territoryNetwork?.tutorialStarter,
    !!tutorialStep,
  );
  const reviewedStep = useAppSelector(
    (state) => state.ui?.tutorialReview?.step,
  );
  const reviewedPhase =
    reviewedStep === undefined
      ? undefined
      : getTutorialStep({
          scenarioId: game.scenarioId,
          customScenario: game.customScenario,
          tutorialStep: reviewedStep,
        })?.phase;
  const previewConnections =
    tutorialStep?.phase === "CONNECTION_PRICES" ||
    reviewedPhase === "CONNECTION_PRICES";
  const canBuyConnection =
    !previewConnections &&
    reviewedStep === undefined &&
    !tutorialUi?.hideUi?.includes("rapidConnection");
  const canOperateFacility =
    reviewedStep === undefined &&
    !tutorialUi?.hideUi?.includes("facilityActions");
  const buildGuide =
    reviewedStep === undefined && game.territoryNetwork?.tutorialStarter
      ? tutorialStep?.buildGuide
      : undefined;
  const guidedBuildHidden = tutorialUi?.hideUi?.includes("build");
  const buildAllowed =
    !companyEnded &&
    (!tutorialActions || tutorialActions.includes("BUILD_GENERATORS")) &&
    (!guidedBuildHidden || reviewedStep !== undefined);
  const reviewingBuildOpening = reviewedPhase === "OPEN_BUILD";
  const reviewingBuildPower = reviewedPhase === "GENERATOR_POWER";
  const showBuildRail =
    desktopRail &&
    buildAllowed &&
    !openingTutorialBuild &&
    !reviewingBuildOpening &&
    !guidedBuildHidden;
  const [railFocusRequest, setRailFocusRequest] = React.useState(0);
  const [mapRevealRequest, setMapRevealRequest] = React.useState<{
    key: TerritoryMapTileKey;
  }>();
  const [railSite, setRailSite] = React.useState<TerritoryTileId>();
  const [projectPending, setProjectPending] = React.useState(false);
  const [selected, setSelected] = useToolState<TerritoryMapTileKey | undefined>(
    "network.tile",
    undefined,
  );
  const [planning, setPlanning] = React.useState(false);
  const [catalogue, setCatalogue] = React.useState(true);
  const [reviewCatalogueDismissed, setReviewCatalogueDismissed] =
    React.useState(false);
  React.useEffect(() => {
    if (!reviewingBuildPower) setReviewCatalogueDismissed(false);
  }, [reviewingBuildPower]);
  // Review swaps only the visible controls. Resume brings back the live project and quote.
  const retainingProject =
    planning && !projectPending && reviewedStep !== undefined;
  const showingLiveProject = planning && !retainingProject;
  const reviewingPowerCatalogue =
    reviewingBuildPower && !desktopRail && !projectPending;
  const showingCatalogue = reviewingPowerCatalogue || catalogue;
  const projectLoadFailed = React.useRef(false);
  const [projectLoadAttempt, setProjectLoadAttempt] = React.useState(0);
  const retryFailedProjectLoad = React.useCallback(() => {
    if (!projectLoadFailed.current) return;
    projectLoadFailed.current = false;
    setProjectLoadAttempt((attempt) => attempt + 1);
  }, []);
  const [project, setProject] = useToolState<ProjectSelection | undefined>(
    "network.project",
    undefined,
  );
  const [draggedProject, setDraggedProject] =
    React.useState<ProjectSelection>();
  React.useEffect(() => {
    if (!desktopRail || reviewedStep !== undefined)
      setDraggedProject(undefined);
  }, [desktopRail, reviewedStep]);
  const dragProject =
    desktopRail && reviewedStep === undefined ? draggedProject : undefined;
  const mapProject =
    dragProject ?? (showingLiveProject && !catalogue ? project : undefined);
  const windSpeeds = useBuildForecast(
    game,
    !regional && mapProject?.fuel === "Wind",
  )?.windSpeeds;
  const projectWindOutput = React.useMemo(
    () =>
      !regional && windSpeeds ? windOutputByTerrain(windSpeeds) : undefined,
    [regional, windSpeeds],
  );
  const [candidate, setCandidate] = React.useState<TerritoryTileId>();
  const [guidedSitePrompt, setGuidedSitePrompt] =
    React.useState<HTMLParagraphElement | null>(null);
  const projectBusy = React.useRef(false);
  const projectOrigin = React.useRef<{
    rail: boolean;
    inspection?: TerritoryMapTileKey;
  }>({ rail: false });
  const [inspected, setInspected] = React.useState<TerritoryMapTileKey>();
  const [activation, setActivation] = React.useState(0);
  const [inspectedFacilityId, setInspectedFacilityId] =
    React.useState<number>();
  const [review, setReview] = React.useState<UtilityAcquisitionId>();
  const [menu, setMenu] = React.useState<MapTileMenuTarget | null>(null);
  const [connectionError, setConnectionError] = React.useState<{
    tileId: TerritoryTileId;
    message: string;
  }>();
  const [expandRequest, setExpandRequest] = React.useState<number>();
  // The details layer the player last left on the tile card, so the next facility opens the
  // same way instead of always starting collapsed
  const [detailsOpen, setDetailsOpen] = React.useState(false);
  const { purchase, pendingIds, availableCash } = useTerritoryTilePurchases();
  const dispatch = useAppDispatch();
  const commitTutorialPower = React.useCallback(
    (watts: number) => dispatch(tutorialGeneratorPowerChanged(watts)),
    [dispatch],
  );
  const commitTutorialEnergy = React.useCallback(
    (wattHours: number) => dispatch(tutorialStorageEnergyChanged(wattHours)),
    [dispatch],
  );
  const detailFacilityId = useAppSelector(
    (state) => state.ui.selectedFacilityId,
  );
  const { hoveredFacilityId } = useFleetMapCue();
  const { formatMoneyConcise: money, formatPurchasePrice } = useMoney();
  const { views, authoredInland } = React.useMemo(() => {
    if (territorial)
      return {
        views: multiplayerTerritoryViews(game),
        authoredInland: undefined,
      };
    if (!network)
      return {
        views: regionalMapViews(game, sources),
        authoredInland: undefined,
      };
    return territoryMapBoard(game, guidedMap);
  }, [game, guidedMap, network, sources, territorial]);
  const view =
    inspected && (!panel?.open || tileWindow || planning)
      ? views.find(
          ({ tile, operatingFacility: plant }) =>
            territoryMapTileKey(tile) === inspected &&
            (!regional || plant?.id === inspectedFacilityId),
        )
      : undefined;
  const tile = view?.tile;
  const inspectionHidden = planning && !tileWindow;
  // Let the purchase dialog finish before moving focus to the updated inspector.
  const inspectorOwner = review ? tile?.territoryId : view?.ownerKey;
  const operatingFacility = view?.operatingFacility;
  const buildingFacility =
    operatingFacility && operatingFacility.yearsToBuildLeft > 0
      ? operatingFacility
      : undefined;
  const peerId = view?.ownerKey?.startsWith("peer:")
    ? view.ownerKey.slice(5)
    : undefined;
  const peer = game.multiplayer?.peers?.find(({ id }) => id === peerId);
  const soldMapFacility = React.useRef<string>();
  const sellMapFacility = (id: number) => {
    soldMapFacility.current = String(id);
    props.facilityActions.onSell(id);
  };
  const facilityStatus = view?.facility
    ? facilityMapStatus(view, game.date.minute)
    : undefined;
  const utility = tile
    ? Object.values(UTILITY_AREAS).find(({ id }) => id === tile.territoryId)
    : undefined;
  const acquisition = game.utilityExpansion?.acquisitions.find(
    ({ targetId }) => targetId === tile?.territoryId,
  );
  const offer = view?.acquisitionId
    ? utilityOffer(game, view.acquisitionId)
    : undefined;
  const quote =
    tile && view?.connectable ? mapConnectionQuote(game, tile.id) : undefined;
  const connectionBlocked =
    network &&
    tile &&
    view &&
    !view.owned &&
    !view.ownerKey &&
    !view.acquisitionId &&
    !quote &&
    !companyEnded
      ? unavailableTileConnectionReason(game, tile.id)
      : undefined;
  const tick = currentTick(game);
  const openingCustomers =
    tutorialActions &&
    !game.utilityExpansion &&
    tile?.territoryId === "champlain"
      ? game.customerMarketSize / CUSTOMER_MARKET_MULTIPLIER
      : utility?.customers;
  const customers =
    tile?.city && network
      ? view?.owned && view.developed
        ? (acquisition?.transferredCustomers ??
          openingCustomers ??
          landTransferredCustomers(game, tile.territoryId))
        : ((quote && "customers" in quote ? quote.customers : undefined) ??
          customerMarketSizeAt(
            cityCustomerCount(tile.territoryId),
            game.date.minute,
          ))
      : 0;
  const ownedCity = !!(view?.owned && view.developed);
  const localTerritorialCity = territorial && !!(tile?.city && view?.owned);
  const acquirableCity = !!(tile?.city && view?.acquisitionId && !ownedCity);
  const cityTimeline = useCityDemandTimeline(
    game,
    tile?.city && (network || regional)
      ? network
        ? tile.territoryId
        : "champlain"
      : undefined,
    ownedCity,
    localTerritorialCity,
  );
  const peakDemandW = React.useMemo(
    () =>
      acquirableCity
        ? cityTimeline.reduce(
            (peak, { demandByType }) =>
              Math.max(peak, sumCityDemand(demandByType)),
            0,
          )
        : 0,
    [acquirableCity, cityTimeline],
  );
  const demandW = acquirableCity
    ? peakDemandW
    : tick && tile?.city && network
      ? sumCityDemand(cityDemandByType(game, tick, tile.territoryId, ownedCity))
      : 0;
  const building = !!(
    view?.owned &&
    tile &&
    !view.reserved &&
    !view.facility &&
    (regional
      ? view.buildSite
      : view.developed && tileHasConstructionTechnology(tile))
  );
  const canConnectHere =
    canBuyConnection && !view?.owned && !view?.acquisitionId && !companyEnded;
  const canPlanHere = !!(
    network &&
    buildAllowed &&
    tile &&
    view &&
    quote &&
    !view.reserved &&
    !view.facility &&
    tileHasConstructionTechnology(tile)
  );
  const buildConnection =
    buildAllowed &&
    view?.owned &&
    view.connection &&
    !view.reserved &&
    !view.facility &&
    tile &&
    tileHasConstructionTechnology(tile)
      ? view.connection
      : undefined;
  const clearInspection = React.useCallback(() => {
    soldMapFacility.current = undefined;
    setInspected(undefined);
    setExpandRequest(undefined);
    setMenu(null);
  }, []);
  const clearProject = React.useCallback(() => {
    setPlanning(false);
    setCandidate(undefined);
    setRailSite(undefined);
  }, []);
  const close = React.useCallback(() => {
    if (projectBusy.current) return;
    clearInspection();
    clearProject();
    setSelected(undefined);
  }, [clearInspection, clearProject, setSelected]);
  const closeTileWindow = React.useCallback(
    (restoreTileFocus = true) => {
      if (projectBusy.current) return;
      focusAfterClose.current = restoreTileFocus ? lastTile.current : undefined;
      if (planning) clearInspection();
      else close();
    },
    [clearInspection, close, planning],
  );
  const inspecting = !!view;
  React.useLayoutEffect(() => {
    if (inspecting) showTile?.(closeTileWindow);
  }, [closeTileWindow, inspecting, showTile]);
  React.useLayoutEffect(
    () => (inspecting ? hideTile : undefined),
    [hideTile, inspecting],
  );
  React.useLayoutEffect(() => {
    const previous = focusAfterClose.current;
    if (inspected || !previous || !map.current) return;
    focusAfterClose.current = undefined;
    const tile = findTileControl(map.current, previous);
    const box = tile?.getBoundingClientRect();
    const hit =
      box &&
      document.elementFromPoint?.(
        box.left + box.width / 2,
        box.top + box.height / 2,
      );
    const target =
      regional || territorial || tile?.contains(hit ?? null)
        ? tile
        : map.current.querySelector<HTMLElement>(".territoryMapBuyToggle");
    restoringFocus.current = true;
    target?.focus({ preventScroll: true });
    restoringFocus.current = false;
  }, [inspected, regional, territorial]);
  const blocksInspection =
    panel?.open && !tileWindow && (!planning || panel.projectBlocked);
  React.useEffect(() => {
    if (blocksInspection && !retainingProject) close();
  }, [blocksInspection, close, retainingProject]);
  const previousPanels = React.useRef(openPanels);
  React.useEffect(() => {
    const previous = previousPanels.current;
    previousPanels.current = openPanels;
    // Closing or raising an existing dock window leaves the inspection in place.
    // Opening a dock tool dismisses the inspection and preserves floating Build.
    if (
      !retainingProject &&
      openPanels?.some((tool) => !previous?.includes(tool))
    )
      closeTileWindow(false);
  }, [closeTileWindow, openPanels, retainingProject]);
  const startProject = React.useCallback(
    (site?: TerritoryTileView) => {
      if (!buildAllowed) {
        returnToMap?.(true);
        return;
      }
      // A connection or purchase already in flight should not dismiss Build.
      if (projectBusy.current || pendingIds.size > 0) return;
      if (reviewingBuildOpening && reviewedStep !== undefined) {
        dispatch(reviewTutorialStep(reviewedStep + 1));
        return;
      }
      returnToMap?.(true);
      if (reviewingBuildPower) {
        if (desktopRail) setRailFocusRequest((value) => value + 1);
        else setReviewCatalogueDismissed(false);
        return;
      }
      retryFailedProjectLoad();
      projectOrigin.current = { rail: false };
      setSelected(site && territoryMapTileKey(site.tile));
      setCandidate(site?.tile.id);
      setCatalogue(true);
      setRailSite(undefined);
      // On desktop this lesson opens the rail. On narrow layouts it opens the catalogue.
      const introduceRail = desktopRail && openingTutorialBuild;
      setPlanning(!introduceRail);
      if (introduceRail) setRailFocusRequest((value) => value + 1);
      if (tutorialActions) dispatch(tutorialViewedMapTool("BUILD_GENERATORS"));
    },
    [
      buildAllowed,
      desktopRail,
      dispatch,
      openingTutorialBuild,
      returnToMap,
      reviewedStep,
      reviewingBuildOpening,
      reviewingBuildPower,
      retryFailedProjectLoad,
      setSelected,
      tutorialActions,
      pendingIds.size,
    ],
  );
  React.useEffect(() => {
    if (panel?.projectRequested) startProject();
  }, [panel?.projectRequested, startProject]);
  const generation = game.campaign?.generationIndex;
  React.useEffect(() => {
    if (generation !== undefined) close();
  }, [close, generation]);
  React.useEffect(() => {
    if (regional && inspected && !view && !planning) setInspected(undefined);
  }, [inspected, planning, regional, view]);
  const showLargestHydroSite = React.useCallback(() => {
    const focus = (site: (typeof views)[number]) => {
      const key = territoryMapTileKey(site.tile);
      setSelected(key);
      setMapRevealRequest({ key });
      if (!desktopRail) {
        clearProject();
        lastTile.current = key;
        setInspected(key);
        setInspectedFacilityId(undefined);
        returnToMap?.(true);
      }
    };
    const largest = (
      territorial
        ? multiplayerHydroAvailability(game, 1)
        : getHydroAvailability(game, 1)
    ).largest;
    if (!largest) {
      const parcel = views
        .filter((view) => {
          if (view.owned || view.reserved || !view.tile.hydroSiteId)
            return false;
          return (
            getHydroSite(view.tile.hydroSiteId)?.name === "Valley development"
          );
        })
        .sort(
          (a, b) =>
            Number(!!b.connectable) - Number(!!a.connectable) ||
            a.visibilityDistance - b.visibilityDistance,
        )[0];
      if (parcel) focus(parcel);
      return;
    }
    const site = views.find(
      (view) => view.tile.hydroSiteId === largest.id && !view.reserved,
    );
    if (site) focus(site);
  }, [
    clearProject,
    desktopRail,
    game,
    returnToMap,
    setSelected,
    territorial,
    views,
  ]);
  const projectVisible =
    (showingLiveProject ||
      (reviewingPowerCatalogue && !reviewCatalogueDismissed)) &&
    (!panel?.projectBlocked || projectPending);
  const closeProject = React.useCallback(
    (dismissedBy?: KeyboardEvent, returnToInspection = false) => {
      if (projectBusy.current) return;
      const origin = projectOrigin.current;
      if (reviewingPowerCatalogue) setReviewCatalogueDismissed(true);
      else {
        clearProject();
        setSelected(inspected);
        // Explicit dismissal can reactivate the inspector that supplied the
        // project's opening site, when that inspector is still frontmost.
        if (
          returnToInspection &&
          tileWindow?.front &&
          inspected &&
          inspected === origin.inspection
        ) {
          setActivation((value) => value + 1);
          return;
        }
      }
      const rail = origin.rail
        ? map.current?.querySelector<HTMLElement>(".desktopBuildRail")
        : undefined;
      const trigger =
        rail ??
        map.current
          ?.closest(".gameWorkspace")
          ?.querySelector<HTMLElement>("#buildNav");
      restoreToolTriggerFocus(trigger ?? null, dismissedBy);
    },
    [
      clearProject,
      inspected,
      reviewingPowerCatalogue,
      setSelected,
      tileWindow?.front,
    ],
  );
  const dismissProject = React.useCallback(
    (event?: KeyboardEvent) => closeProject(event, true),
    [closeProject],
  );
  React.useLayoutEffect(() => {
    if (!projectVisible || !showProject) return;
    showProject(dismissProject);
    return hideProject;
  }, [projectVisible, showProject, hideProject, dismissProject]);
  const projectPricingKey = mapProject
    ? `${signature(game)}|${game.interestRate}|${JSON.stringify(views.map(({ tile }) => territoryMapTileKey(tile)))}|${JSON.stringify(game.multiplayer?.tileOwners)}|${game.multiplayer?.territorial?.claims.length ?? 0}`
    : undefined;
  const projectSites = React.useMemo(
    () =>
      mapProject &&
      projectMapSites(
        game,
        mapProject,
        buildGuide
          ? views.filter(({ tile }) => tile.id === buildGuide.site)
          : views,
      ),
    // The planning signature tracks changes that affect site pricing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [buildGuide, mapProject, projectPricingKey],
  );
  const siteConstructionMonths = React.useMemo(() => {
    if (!projectSites?.size) return undefined;
    let shortest = Infinity;
    let longest = 0;
    for (const { facility } of projectSites.values()) {
      const months = Math.round(facility.yearsToBuild * 12);
      shortest = Math.min(shortest, months);
      longest = Math.max(longest, months);
    }
    return shortest === longest ? String(shortest) : `${shortest}–${longest}`;
  }, [projectSites]);
  const inspect = (
    key: TerritoryMapTileKey,
    activate = false,
    mode?: "expand",
  ) => {
    if (retainingProject || projectBusy.current || restoringFocus.current)
      return;
    const offered = views.find(({ tile }) => territoryMapTileKey(tile) === key);
    const buyingHydro =
      mapProject?.fuel === "Hydro" &&
      mapProject.peakWh === undefined &&
      candidate !== undefined;
    // Scenery water can be read, but it must not leave the site being bought.
    if (
      buyingHydro &&
      offered &&
      !offered.tile.hydroSiteId &&
      (offered.tile.terrain === "river" || offered.tile.terrain === "lake")
    )
      return;
    // Site planning only accepts highlighted plots and tiles already being connected.
    // A named hydro site that cannot hold the plant still opens its explanation.
    // An operating plant or the city stays inspectable later and must not replace the prompt.
    if (activate && !mode && planning && !catalogue) {
      const namedHydro =
        mapProject?.fuel === "Hydro" &&
        mapProject.peakWh === undefined &&
        !!offered?.tile.hydroSiteId &&
        !offered.reserved &&
        !offered.facility;
      if (
        !offered ||
        !(
          projectSites?.has(key) ||
          (!buildGuide && offered.connection) ||
          namedHydro
        )
      )
        return;
    }
    setSelected(key);
    if (!activate) return;
    const activated = views.find(
      ({ tile }) => territoryMapTileKey(tile) === key,
    );
    if (!activated) return;
    if (key !== inspected) {
      soldMapFacility.current = undefined;
      setConnectionError(undefined);
    }
    const id = activated.tile.id;
    if (!mode && planning && !catalogue) {
      // A peer's retained alias can share an economic ID with a local site.
      const site = activated.owned || id === key ? id : undefined;
      if (site && site === candidate) {
        setSelected(undefined);
        setCandidate(undefined);
      } else setCandidate(site);
      return;
    }
    if (tileWindow) tileWindow.raise();
    else panel?.returnToMap();
    lastTile.current = key;
    if (planning) {
      setPlanning(false);
      setCandidate(undefined);
    }
    setExpandRequest(mode === "expand" ? activation + 1 : undefined);
    setActivation((value) => value + 1);
    setInspected(key);
    setInspectedFacilityId(activated.operatingFacility?.id);
    if (tutorialActions && activated.operatingFacility)
      dispatch(tutorialInspectedMapFacility(activated.operatingFacility.id));
    setRailSite(undefined);
    const couchController =
      window.electrifyCouch?.role === "seat" &&
      document.documentElement.hasAttribute("data-controller-input");
    if (
      showBuildRail &&
      !couchController &&
      activated.owned &&
      (regional
        ? activated.buildSite
        : activated.developed &&
          tileHasConstructionTechnology(activated.tile)) &&
      !activated.reserved &&
      !activated.facility
    ) {
      setRailSite(id);
      setRailFocusRequest((value) => value + 1);
    }
  };
  const planAtSite = (key: TerritoryMapTileKey) => {
    const site = views.find(({ tile }) => territoryMapTileKey(tile) === key);
    if (!site?.connectable || projectBusy.current || pendingIds.size > 0)
      return;
    if (showBuildRail) {
      setRailSite(site.tile.id);
      setRailFocusRequest((value) => value + 1);
    } else startProject(site);
  };
  const title = tile
    ? (operatingFacility?.name ??
      (tile.city
        ? (tile.city.name ?? citySizeLabel(tile.city.size))
        : (view?.facility?.name ?? terrainLabel(tile))))
    : "Tile";
  const preferredSite =
    candidate ??
    (building || (view?.owned && view.connection) ? tile?.id : railSite);
  const openRailProject = (
    selection: ProjectSelection | undefined,
    dropSite?: ReadyProjectSite,
    fromRail = true,
  ) => {
    if (
      reviewedStep !== undefined ||
      projectBusy.current ||
      pendingIds.size > 0
    )
      return;
    panel?.returnToMap(true);
    setProject(selection);
    if (!selection) {
      clearProject();
      setSelected(inspected);
      return;
    }
    retryFailedProjectLoad();
    setCatalogue(false);
    setPlanning(true);
    if (tutorialActions) dispatch(tutorialViewedMapTool("BUILD_GENERATORS"));
    const siteId = fromRail ? preferredSite : candidate;
    const preferred =
      dropSite ??
      (!buildGuide && siteId
        ? projectSiteQuote(game, selection, siteId)
        : undefined);
    const pendingTile =
      preferred?.pendingConnection &&
      views.find(({ tile }) => tile.id === siteId)?.tile;
    const preferredTile = preferred?.facility
      ? preferred.tile
      : pendingTile && tileFitsFacility(pendingTile, selection)
        ? pendingTile
        : undefined;
    const preferredKey = preferredTile && territoryMapTileKey(preferredTile);
    projectOrigin.current = {
      rail: fromRail,
      inspection:
        fromRail && preferredKey === inspected ? inspected : undefined,
    };
    setCandidate(preferredTile?.id);
    setSelected(preferredKey);
  };
  return (
    <section
      ref={map}
      className={`territoryNetwork${regional ? " regionalMapWorkspace" : territorial ? " multiplayerTerritoryMap" : ""}`}
      data-tile-inspection={view && !inspectionHidden ? "open" : undefined}
      data-desktop-build-rail={desktopRail || undefined}
      aria-label={
        regional
          ? "Regional map workspace"
          : territorial
            ? "Territorial map workspace"
            : "Territory map workspace"
      }
    >
      {showBuildRail && views.length > 0 && (
        <DesktopBuildRail
          game={game}
          project={showingLiveProject && !catalogue ? project : undefined}
          siteId={buildGuide ? undefined : preferredSite}
          buildGuide={buildGuide}
          busy={projectPending || pendingIds.size > 0}
          focusRequest={railFocusRequest}
          onGeneratorPowerCommit={
            tutorialStep?.phase === "GENERATOR_POWER"
              ? commitTutorialPower
              : undefined
          }
          onStorageEnergyCommit={
            tutorialStep?.phase === "STORAGE_ENERGY"
              ? commitTutorialEnergy
              : undefined
          }
          onProject={openRailProject}
          onHydroSize={(selection) => {
            if (!projectBusy.current) setProject(selection);
          }}
          onShowMap={showLargestHydroSite}
          onProjectDrag={
            reviewedStep === undefined ? setDraggedProject : undefined
          }
        />
      )}
      {views.length > 0 && (
        <TerritoryHexMap
          regional={!network}
          revealRequest={mapRevealRequest}
          onCloseInspection={view ? closeTileWindow : undefined}
          onCloseProject={showingLiveProject ? dismissProject : undefined}
          inspectionWindow={
            view && tileWindow
              ? tileWindow.front
                ? "front"
                : "background"
              : undefined
          }
          dismissInspectionOnBlank={!!view && !planning}
          projectPlanning={showingLiveProject}
          projectPending={projectPending}
          previewConnections={previewConnections}
          canBuyConnection={canBuyConnection}
          project={mapProject}
          projectSites={projectSites}
          onProjectDrop={
            dragProject && !projectPending && pendingIds.size === 0
              ? (key) => {
                  const site = projectSites?.get(key);
                  if (site) openRailProject(dragProject, site);
                  setDraggedProject(undefined);
                }
              : undefined
          }
          guidedSite={buildGuide?.site}
          guidedSitePrompt={guidedSitePrompt}
          projectWindOutput={projectWindOutput}
          onDeselect={
            retainingProject ? undefined : planning ? closeProject : close
          }
          game={game}
          views={views}
          authoredInland={authoredInland}
          highlightedFacilityId={hoveredFacilityId}
          detailFacilityId={detailFacilityId}
          selected={selected}
          inspected={view && !planning ? inspected : undefined}
          onSelect={inspect}
          onTileMenu={(target) => {
            if (projectBusy.current) return;
            const targetView = views.find(
              ({ tile }) => territoryMapTileKey(tile) === target.key,
            );
            if (targetView?.operatingFacility && !canOperateFacility) return;
            if (targetView?.connectable && !canBuyConnection) return;
            setMenu(target);
          }}
        />
      )}
      <TerritoryTileMenu
        game={game}
        anchor={menu}
        view={
          menu
            ? views.find(({ tile }) => territoryMapTileKey(tile) === menu.key)
            : undefined
        }
        actions={{ ...props.facilityActions, onSell: sellMapFacility }}
        busy={projectPending}
        canAcquire={!!props.onAcquire}
        canBuyConnection={canBuyConnection}
        canOperateFacility={canOperateFacility}
        projectSite={!!menu && !!projectSites?.has(menu.key)}
        onClose={() => setMenu(null)}
        onChooseSite={() => menu && inspect(menu.key, true)}
        onBuild={
          buildAllowed
            ? () => {
                const site = views.find(
                  ({ tile }) => territoryMapTileKey(tile) === menu?.key,
                );
                if (site) startProject(site);
              }
            : undefined
        }
        onPlan={
          network && buildAllowed
            ? () => menu && planAtSite(menu.key)
            : undefined
        }
        onExpand={() => menu && inspect(menu.key, true, "expand")}
        onAcquire={setReview}
      />
      <TransitionGroup component={null}>
        {projectVisible && (
          <MapPanelSlide key="project">
            <GameToolCloseContext.Provider value={closeProject}>
              <GameBuildCompleteContext.Provider value={closeProject}>
                <DeferredProjectBuild
                  key={projectLoadAttempt}
                  onLoadFailure={() => {
                    projectLoadFailed.current = true;
                  }}
                  game={game}
                  project={project}
                  candidate={candidate}
                  compatibleSites={projectSites?.size ?? 0}
                  siteConstructionMonths={siteConstructionMonths}
                  catalogue={showingCatalogue}
                  buildGuide={buildGuide}
                  sitePromptRef={buildGuide ? setGuidedSitePrompt : undefined}
                  buildCategory={panel?.buildCategory}
                  onCategoryChange={panel?.setBuildCategory}
                  onProject={(selection) =>
                    openRailProject(selection, undefined, false)
                  }
                  onUpdateProject={(selection) => {
                    if (!projectBusy.current) setProject(selection);
                  }}
                  onClose={dismissProject}
                  onShowMap={showLargestHydroSite}
                  onBuilt={({ tile, connection }, facilityId) => {
                    const key = territoryMapTileKey(tile);
                    if (regional && inspected === key)
                      setInspectedFacilityId(facilityId);
                    if (!connection) {
                      closeProject();
                      return;
                    }
                    clearProject();
                    if (inspected) {
                      setSelected(inspected);
                      return;
                    }
                    lastTile.current = key;
                    setSelected(key);
                    setInspected(key);
                  }}
                  onBusy={(busy) => {
                    projectBusy.current = busy;
                    setProjectPending(busy);
                    panel?.onProjectBusyChange?.(busy);
                  }}
                />
              </GameBuildCompleteContext.Provider>
            </GameToolCloseContext.Provider>
          </MapPanelSlide>
        )}
      </TransitionGroup>
      {view && tile && inspected && (
        <TileInspectionSurface
          map={map}
          showClose
          hidden={inspectionHidden}
          title={title}
          titleIconSrc={buildingFacility && facilityIconSrc(buildingFacility)}
          operatingFacility={
            operatingFacility && !buildingFacility
              ? { facility: operatingFacility, minute: game.date.minute }
              : undefined
          }
          focusKey={`${inspected}:${activation}:${inspectorOwner ?? "unowned"}:${operatingFacility?.id ?? (view.facility ? "facility" : "empty")}`}
          subtitle={
            regional && !view.facility
              ? tile.city || view.owned
                ? undefined
                : "Unconnected"
              : !view.owned &&
                (view.facility || view.ownerKey || territorial) && (
                  <CouchPlayerText seatId={peerId}>
                    {view.ownerName}
                  </CouchPlayerText>
                )
          }
          wide={
            !!(tile.city || view.facility || (view.ownerKey && !view.owned))
          }
          initialFocusSelector={
            building && desktopRail && railSite === tile.id
              ? ".desktopBuildRail"
              : undefined
          }
          onClose={() => closeTileWindow()}
        >
          {connectionBlocked && (
            <Typography variant="body2">{connectionBlocked}</Typography>
          )}
          {canConnectHere && quote && (
            <div className="tilePurchaseSummary">
              <Button
                variant="contained"
                disabled={pendingIds.size > 0 || availableCash < quote.price}
                onClick={() => {
                  setConnectionError(undefined);
                  void purchase(tile.id, quote.quoteKey).then((result) => {
                    if (result.status === "rejected")
                      setConnectionError({
                        tileId: tile.id,
                        message: result.message,
                      });
                  });
                }}
              >
                {pendingIds.has(tile.id)
                  ? "Connecting…"
                  : `Connect (${formatPurchasePrice(quote.price)})`}
              </Button>
              {canPlanHere && (
                <Button
                  disabled={pendingIds.size > 0}
                  onClick={() => planAtSite(inspected)}
                >
                  Plan project here
                </Button>
              )}
              {quote && "buildMonths" in quote && (
                <Typography variant="body2">
                  {formatConnectionDuration(quote.buildMonths)} to connect
                </Typography>
              )}
              {quote && availableCash < quote.price && (
                <Typography role="status" variant="body2">
                  {money(quote.price - availableCash)} more cash needed.
                </Typography>
              )}
            </div>
          )}
          {connectionError?.tileId === tile.id && (
            <Typography variant="body2" color="error" role="alert">
              {connectionError.message}
            </Typography>
          )}
          {view.disaster?.condition && (
            <Typography variant="body2" className="tileFacilityStatus">
              {view.disaster.condition}
            </Typography>
          )}
          <TransitionGroup
            key={inspected}
            component={null}
            childFactory={(
              child: React.ReactElement<
                React.ComponentProps<typeof RemovalCollapse>
              >,
            ) =>
              React.cloneElement(child, {
                animate: child.props.id === soldMapFacility.current,
              })
            }
          >
            {operatingFacility && (
              <RemovalCollapse
                key={operatingFacility.id}
                id={String(operatingFacility.id)}
                onExited={() => {
                  if (soldMapFacility.current === String(operatingFacility.id))
                    soldMapFacility.current = undefined;
                }}
              >
                <ExpandedFacilityDetails
                  mapInspector
                  connectionMinute={view.connection?.connectionMinute}
                  facility={operatingFacility}
                  game={game}
                  expandRequest={expandRequest}
                  detailsOpen={detailsOpen}
                  onDetailsToggle={setDetailsOpen}
                  {...props.facilityActions}
                  onSell={sellMapFacility}
                />
              </RemovalCollapse>
            )}
          </TransitionGroup>
          {!operatingFacility && view.facility && !tile.city && (
            <div className="tileFacilitySummary">
              {facilityStatus && facilityStatus.kind !== "unknown" && (
                <Typography variant="body2" className="tileFacilityStatus">
                  {facilityStatus.label}
                </Typography>
              )}
              <div className="tileFacilityReading">
                <span>Capacity</span>
                <strong>{formatFacilitySize(view.facility)}</strong>
              </div>
            </div>
          )}
          {view.connection &&
            !(network && buildConnection) &&
            (view.facility ? (
              <TileConnectionBuildStatus
                connection={view.connection}
                minute={game.date.minute}
                paused={game.speed === "PAUSED"}
                announce
                showBuildButton={false}
              />
            ) : (
              <Typography role="status" variant="body2">
                {tileConnectionStatus(view.connection, game)}
              </Typography>
            ))}
          {!network ? (
            <div className="multiplayerTileDetails">
              {territorial && (
                <TileSiteLimit tile={tile} occupied={!!view.facility} />
              )}
              {tile.city && view.owned && tick && (
                <div className="tileCityMetrics">
                  <div>
                    <span>Grid customers</span>
                    <strong>{formatCount(tick.customers)}</strong>
                  </div>
                  <div>
                    <span>Grid demand</span>
                    <strong>{formatWatts(tick.demandW)}</strong>
                  </div>
                </div>
              )}
              {((regional && tile.city) || localTerritorialCity) && (
                <CityDemand game={game} timeline={cityTimeline} />
              )}
              {building && buildAllowed && (
                <Button variant="contained" onClick={() => startProject(view)}>
                  Build here
                </Button>
              )}
              {!view.owned && !view.ownerKey && !quote && !companyEnded && (
                <Typography variant="body2">
                  {unavailableMapConnectionReason(game, view)}
                </Typography>
              )}
              {peer && (
                <Button
                  onClick={() => {
                    close();
                    props.onAgreements?.(peer.id);
                  }}
                >
                  {peer.border && !peer.endpoints
                    ? "Review connection"
                    : "View connection"}
                </Button>
              )}
            </div>
          ) : building ? (
            <>
              <TileSiteLimit tile={tile} occupied={false} />
              <TileTerrainModifiers terrain={tile.terrain} />
              {buildAllowed && !desktopRail && (
                <Button variant="contained" onClick={() => startProject(view)}>
                  Build here
                </Button>
              )}
            </>
          ) : (
            <>
              {buildConnection ? (
                <div className="tilePurchaseSummary">
                  <TileConnectionBuildStatus
                    connection={buildConnection}
                    minute={game.date.minute}
                    paused={game.speed === "PAUSED"}
                  />
                </div>
              ) : null}
              {tile.city ? (
                <div className="tileCityMetrics">
                  <div>
                    <span>
                      {!view.developed || !view.owned
                        ? "Customers"
                        : utility && !acquisition
                          ? "Opening customers"
                          : "Customers transferred"}
                    </span>
                    <strong>{formatCount(customers)}</strong>
                  </div>
                  <div>
                    <span>
                      {ownedCity
                        ? "Current demand"
                        : acquirableCity
                          ? "Peak demand"
                          : "Estimated demand"}
                    </span>
                    <strong>{formatWatts(demandW)}</strong>
                  </div>
                </div>
              ) : null}
              {!view.owned && !tile.city && (
                <>
                  <TileSiteLimit tile={tile} occupied={!!view.facility} />
                  <TileTerrainModifiers terrain={tile.terrain} />
                </>
              )}
              {view.acquisitionId && props.onAcquire ? (
                <div className="tilePurchaseSummary">
                  <Button
                    variant="contained"
                    startIcon={
                      <ConceptIcon concept="buy" fontSize="small" decorative />
                    }
                    onClick={() => setReview(view.acquisitionId)}
                  >
                    {offer
                      ? `Acquire (${formatPurchasePrice(offer.equityPrice)})`
                      : "Acquire"}
                  </Button>
                </div>
              ) : null}
              {tile.city && (
                <CityDemand
                  game={game}
                  timeline={cityTimeline}
                  showHeading={!acquirableCity}
                />
              )}
            </>
          )}
        </TileInspectionSurface>
      )}
      {review && props.onAcquire && (
        <AcquisitionReviewDialog
          game={game}
          targetId={review}
          onClose={() => setReview(undefined)}
          onAcquire={props.onAcquire}
        />
      )}
    </section>
  );
}

function sumCityDemand(demandByType: DemandByTypeType) {
  return Object.values(demandByType).reduce((sum, watts) => sum + watts, 0);
}

function useCityDemandTimeline(
  game: Props["game"],
  territoryId: TerritoryId | undefined,
  owned: boolean,
  localTerritorialCity: boolean,
) {
  const runId = useAppSelector((state) => state.ui?.evidenceRunId);
  const forecastKey = (territoryId || localTerritorialCity) && signature(game);
  const first = game.timeline[0]?.minute;
  const last = game.timeline.at(-1)?.minute;
  return React.useMemo(
    () =>
      territoryId || localTerritorialCity
        ? game.timeline.map((tick) => ({
            minute: tick.minute,
            demandByType: territoryId
              ? cityDemandByType(game, tick, territoryId, owned)
              : tick.demandByType,
          }))
        : [],
    // The forecast signature and minute bounds track the chart inputs across live ticks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [forecastKey, runId, first, last, territoryId, owned, localTerritorialCity],
  );
}

function CityDemand({
  game,
  timeline,
  showHeading = true,
}: {
  game: Props["game"];
  timeline: ReturnType<typeof useCityDemandTimeline>;
  showHeading?: boolean;
}) {
  const compact = useMediaQuery("(max-width: 599px) and (max-height: 720px)");
  const first = timeline[0]?.minute ?? game.date.minute;
  const last = timeline.at(-1)?.minute ?? first + 1;
  const { domain, types } = React.useMemo(
    () => ({
      domain: { x: [first, Math.max(first + 1, last)] as [number, number] },
      types: demandTypesBySizeAtStart(timeline, first),
    }),
    [first, last, timeline],
  );
  return (
    <section className="tileCityDemand" aria-label="City demand by use">
      {showHeading && (
        <Typography component="h4" variant="subtitle2">
          Demand by use
        </Typography>
      )}
      <ChartLegend
        items={types.map((type) => ({
          name: type,
          color: demandTypeColors()[type],
        }))}
      />
      <ChartForecastDemandByType
        height={compact ? 120 : 160}
        timeline={timeline}
        domain={domain}
        displayTypes={types}
        startingYear={game.startingYear}
        multiyear={false}
        xAxis="hour"
      />
    </section>
  );
}

function TileSiteLimit({
  tile,
  occupied,
}: {
  tile: TerritoryTileView["tile"];
  occupied: boolean;
}) {
  if (occupied) return null;
  const label = tileSiteLimitLabel(tile);
  if (!label) return null;
  return (
    <Typography variant="body2" className="tileSiteLimit">
      {label}
    </Typography>
  );
}

function TileTerrainModifiers({
  terrain,
}: {
  terrain: TerritoryTileView["tile"]["terrain"];
}) {
  const { onshoreWindSpeed, buildCost, buildTime } = terrainModifiers(
    terrain,
    "Wind",
  );
  const modifiers = [
    {
      label: "wind speed",
      value: onshoreWindSpeed,
      good: onshoreWindSpeed > 1,
    },
    { label: "build cost", value: buildCost, good: buildCost < 1 },
    { label: "build time", value: buildTime, good: buildTime < 1 },
  ].filter(({ value }) => value !== 1);
  if (!modifiers.length) return null;
  return (
    <section aria-label="Terrain modifiers">
      <ul className="tileTerrainModifiers">
        {modifiers.map(({ label, value, good }) => (
          <li key={label}>
            <strong data-favorable={good}>{formatTerrainPercent(value)}</strong>{" "}
            {label}
          </li>
        ))}
      </ul>
    </section>
  );
}
