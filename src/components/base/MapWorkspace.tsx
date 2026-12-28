import * as React from "react";
import { TransitionGroup } from "react-transition-group";
import MapPanelSlide from "./MapPanelSlide";
import { useAppDispatch, useAppSelector } from "../../Store";
import { restoreToolTriggerFocus } from "../../FocusVisibility";
import { navigate, tutorialViewedMapTool } from "../../reducers/GameActions";
import { tutorialActionsForGame } from "../../reducers/Tutorial";
import { controllerReplacesPointer } from "../../desktop/InputPresentation";
import { SIDE_TOOL_MIN_WIDTH, useWorkspaceLayout } from "../../WorkspaceLayout";
import { BuildForecastProvider } from "./BuildForecast";
import { Button } from "@mui/material";
import GameAppBar from "./GameAppBar";
import Navigation, { gameToolForCard } from "./Navigation";
import { GAME_TOOLS, type GameTool, type MapPanelView } from "./GameNavigation";
import {
  GameToolMemoryContext,
  rememberedToolFocus,
  useToolFocusMemory,
} from "./GameToolMemory";
import MapPanelWindow, {
  focusMapPanelEntry,
  useMapWindowArea,
} from "./MapPanelWindow";
import {
  GameWorkspaceLayoutContext,
  GameToolCloseContext,
  MapWorkspacePanelContext,
} from "./GameWorkspaceContext";
import { hasVisibleEscapeOverlay } from "./VisibleEscapeOverlay";
import { FleetMapCueProvider } from "./FleetMapCue";
import Facilities from "../views/FacilitiesContainer";
import Programs from "../views/Programs";
import Insights from "../views/InsightsContainer";
import EventLog from "../views/EventLogContainer";
import ScenarioDetails from "./ScenarioDetails";
import "./GameWorkspace.scss";

type MapWindow = GameTool | "TILE";
const isDockTool = (item: MapWindow): item is GameTool => item !== "TILE";
const MAP_PANELS = GAME_TOOLS.filter((tool) => tool.id !== "BUILD_GENERATORS");

const isMapView = (tool: GameTool): tool is MapPanelView =>
  tool === "FLEET" || tool === "AGREEMENTS";

/** Keep the terrain mounted beneath the open map tools. */
export default function MapWorkspace({
  memory: sharedMemory,
}: {
  memory?: Map<string, unknown>;
}) {
  const dispatch = useAppDispatch();
  const card = useAppSelector((state) => state.card);
  const settings = useAppSelector((state) => state.settings);
  const tutorialStep = useAppSelector((state) => state.game.tutorialStep);
  const [agreementPeer, setAgreementPeer] = React.useState<string>();
  const candidate = gameToolForCard(card.name);
  const building = candidate === "BUILD_GENERATORS";
  const [rememberedBuildCategory, setBuildCategory] =
    React.useState<typeof card.name>("BUILD_GENERATORS");
  const buildCategory = building ? card.name : rememberedBuildCategory;
  React.useLayoutEffect(() => {
    if (building) setBuildCategory(card.name);
  }, [building, card.name]);
  const [projectBusy, setProjectBusy] = React.useState(false);
  const localMemory = React.useRef(new Map<string, unknown>());
  const memory = sharedMemory ?? localMemory.current;
  const workspace = React.useRef<HTMLDivElement>(null);
  const tray = React.useRef<HTMLDivElement>(null);
  const traySize = useMapWindowArea(tray);
  const [railWidth, setBuildRailWidth] = React.useState(0);
  const area = React.useMemo(
    () => ({ ...traySize, left: railWidth }),
    [traySize, railWidth],
  );
  const retainFocus = React.useRef(false);
  const retainWindows = React.useRef(false);

  const [programBack, setProgramBack] = React.useState<() => void>();
  const presentation = useWorkspaceLayout(workspace, settings.interfaceScale);
  const { effectiveWidth } = presentation;
  const desktopMap = effectiveWidth >= SIDE_TOOL_MIN_WIDTH;
  const floating = desktopMap && !controllerReplacesPointer();
  const tutorial = useAppSelector(
    (state) => !!tutorialActionsForGame(state.game),
  );
  const floatingProject = floating && !tutorial;
  const requestedPanel = building ? undefined : candidate;
  const destination = projectBusy ? undefined : requestedPanel;
  const [reviewingBuild, setReviewingBuild] = React.useState(false);
  const reviewingPlan = destination === "INSIGHTS" && reviewingBuild;
  React.useLayoutEffect(() => {
    if (destination !== "INSIGHTS") setReviewingBuild(false);
  }, [destination]);
  const tileClose = React.useRef<() => void>();
  const projectLauncher = React.useRef<() => void>(null);
  const projectClose = React.useRef<(dismissedBy?: KeyboardEvent) => void>();
  const [projectRaised, setProjectRaised] = React.useState(false);
  const raiseProject = React.useCallback(() => setProjectRaised(true), []);
  const closeProjectForInsights = React.useCallback(
    (dated: boolean) => {
      if (dated && projectClose.current) {
        setReviewingBuild(true);
        return;
      }
      if (!floating) projectClose.current?.();
    },
    [floating],
  );
  const [projectOpen, setProjectOpen] = React.useState(false);
  const [projectHeader, setProjectHeader] = React.useState<HTMLElement | null>(
    null,
  );
  const projectCoversTool = !floating && projectOpen;
  const showProject = React.useCallback(
    (close: (dismissedBy?: KeyboardEvent) => void) => {
      projectClose.current = close;
      setProjectOpen(true);
      setProjectRaised(true);
    },
    [],
  );
  const hideProject = React.useCallback(() => {
    projectClose.current = undefined;
    setProjectOpen(false);
  }, []);
  const [stack, setStack] = React.useState<{
    card: typeof card;
    destination?: GameTool;
    windows: MapWindow[];
    pinned: GameTool[];
    raisedToClose?: boolean;
  }>(() => ({
    card,
    destination,
    pinned: [],
    windows: destination ? [destination] : [],
  }));
  // Desktop pins stay in the stack while the compact map has no foreground tool.
  const windows = floating
    ? stack.windows
    : stack.windows
        .slice(-1)
        .filter(
          (item) =>
            item === "TILE" ||
            stack.destination !== undefined ||
            !stack.pinned.includes(item),
        );
  const topWindow = windows.at(-1);
  const dockTools = React.useMemo(
    () => stack.windows.filter(isDockTool),
    [stack.windows],
  );
  // Pin order stays stable when a click raises a window. The last tool
  // occupies the rightmost column, even when every open tool is pinned.
  const columns = [
    ...stack.pinned,
    ...dockTools.filter((tool) => !stack.pinned.includes(tool)),
  ];
  const openPanels = React.useMemo(
    () =>
      floating
        ? dockTools
        : topWindow && isDockTool(topWindow)
          ? [topWindow]
          : [],
    [dockTools, floating, topWindow],
  );
  const visiblePanels = projectCoversTool ? [] : openPanels;
  // Anchored tutorial projects always paint above the tray, even when a tile takes focus.
  const projectFront =
    projectOpen && (!floatingProject || projectRaised || !topWindow);
  const active = projectCoversTool || projectFront ? undefined : topWindow;
  // Navigation remembers the last dock tool even when a tile covers it. Teach
  // the tool the player actually sees, excluding the temporary raise on Close.
  const viewed = stack.raisedToClose ? undefined : active;
  React.useEffect(() => {
    if (tutorialStep >= 0 && viewed && isDockTool(viewed))
      dispatch(tutorialViewedMapTool(viewed));
  }, [dispatch, tutorialStep, viewed]);
  // Selecting a destination brings it forward. Closing a window can also change
  // the card. Build uses the same navigation to reach the map without replacing its windows.
  if (card !== stack.card || destination !== stack.destination) {
    const keepWindows = building || projectBusy || retainWindows.current;
    const retained =
      keepWindows || (floating && retainFocus.current)
        ? stack.windows
        : destination
          ? [
              ...stack.windows.filter(
                (item) =>
                  item !== destination &&
                  (item === "TILE" ? floating : stack.pinned.includes(item)),
              ),
              destination,
            ]
          : stack.windows.filter(
              (item) => item === "TILE" || stack.pinned.includes(item),
            );
    setStack({
      card,
      destination,
      windows: retained,
      pinned: stack.pinned.filter((item) => retained.includes(item)),
    });
  }
  React.useLayoutEffect(() => {
    const frame = workspace.current;
    const header = frame?.querySelector("#appbar");
    if (!frame || !header) return;
    // Both notification systems render outside the workspace, and the header can
    // gain or lose rows independently of the viewport size.
    const style = document.documentElement.style;
    const toolTray = tray.current;
    const toolHeader = desktopMap
      ? undefined
      : toolTray?.querySelector<HTMLElement>(
          ".mapPanelSlide:not([data-leaving]) .gameToolHeader",
        );
    const tileHeading = desktopMap
      ? undefined
      : frame.querySelector(".tileWorkspaceSurface > .tileWorkspaceHeading");
    const buildHeader = projectOpen ? projectHeader : null;
    const buildPanel = buildHeader?.closest<HTMLElement>(".gameToolPanel");
    const buildStage = buildPanel?.closest(".territoryNetwork");
    const measure = () => {
      const headerBottom = header.getBoundingClientRect().bottom;
      // The compact tray slides in. Measure from its stationary container.
      const toolBottom =
        toolTray && toolHeader
          ? toolTray.getBoundingClientRect().top + toolHeader.offsetHeight + 1
          : 0;
      const tile = tileHeading?.getBoundingClientRect();
      // Inspections near the bottom edge already clear the popup.
      const tileBottom =
        tile && tile.height > 0 && tile.top < headerBottom + 96
          ? tile.bottom
          : 0;
      // The project slide shares the stationary map stage's origin. Its layout
      // offset keeps the popup steady while Build moves into place.
      const buildTop =
        buildStage && buildPanel
          ? buildStage.getBoundingClientRect().top +
            buildPanel.offsetTop +
            buildPanel.clientTop
          : undefined;
      const buildBottom =
        buildHeader && buildTop !== undefined && buildTop < headerBottom + 96
          ? buildTop + buildHeader.offsetHeight
          : 0;
      const top = Math.max(headerBottom, toolBottom, tileBottom, buildBottom);
      style.setProperty("--game-notification-top", top + 8 + "px");
    };
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(measure);
    observer?.observe(header);
    if (toolHeader) observer?.observe(toolHeader);
    if (tileHeading) observer?.observe(tileHeading);
    if (buildHeader) observer?.observe(buildHeader);
    if (buildPanel) observer?.observe(buildPanel);
    observer?.observe(frame);
    // Dragging or moving with the keyboard changes position without resizing.
    const movement =
      buildPanel && typeof MutationObserver !== "undefined"
        ? new MutationObserver(measure)
        : undefined;
    if (buildPanel)
      movement?.observe(buildPanel, {
        attributes: true,
        attributeFilter: ["style"],
      });
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      movement?.disconnect();
      window.removeEventListener("resize", measure);
      style.removeProperty("--game-notification-top");
    };
  }, [
    active,
    desktopMap,
    projectOpen,
    projectHeader,
    settings.screenEdgePadding,
  ]);
  useToolFocusMemory(workspace, memory, active ?? "map");
  const returnToMap = React.useCallback(
    (keepWindows = false) => {
      if (keepWindows && card.name === "FACILITIES") return;
      retainWindows.current = keepWindows;
      dispatch(navigate("FACILITIES"));
    },
    [card.name, dispatch],
  );
  React.useLayoutEffect(() => {
    retainWindows.current = false;
  }, [card]);
  React.useLayoutEffect(() => {
    if (projectBusy && (requestedPanel || building)) returnToMap(true);
  }, [projectBusy, requestedPanel, building, returnToMap]);
  const close = React.useCallback(
    (tool: GameTool, focusTrigger = true, dismissedBy?: KeyboardEvent) => {
      const remaining = stack.windows.filter((item) => item !== tool);
      setStack({
        card,
        destination,
        windows: remaining,
        pinned: stack.pinned.filter((item) => remaining.includes(item)),
      });
      if (!floating || tool === destination) {
        retainFocus.current = true;
        const next = floating ? remaining.findLast(isDockTool) : undefined;
        dispatch(navigate(next ?? "FACILITIES"));
      }
      if (!focusTrigger) return;
      const trigger = GAME_TOOLS.find((item) => item.id === tool)!.triggerId;
      restoreToolTriggerFocus(document.getElementById(trigger), dismissedBy);
    },
    [card, destination, dispatch, floating, stack.windows, stack.pinned],
  );
  const togglePin = (tool: GameTool) => {
    // The released comparison becomes the active decision, replacing any
    // other unpinned tool even when pointer focus raised it before click.
    if (stack.pinned.includes(tool)) {
      const pinned = stack.pinned.filter((item) => item !== tool);
      setStack((current) => ({
        ...current,
        pinned,
        windows: [
          ...current.windows.filter(
            (item) => item === "TILE" || pinned.includes(item),
          ),
          tool,
        ],
      }));
      if (tool !== destination) dispatch(navigate(tool));
      return;
    }
    setStack((current) => ({
      ...current,
      pinned: [...current.pinned, tool],
    }));
  };
  const raise = React.useCallback(
    (item: MapWindow, raisedToClose = false) => {
      if (!floating) return;
      setProjectRaised(false);
      setStack((current) =>
        !current.windows.includes(item) ||
        (current.windows.at(-1) === item &&
          !!current.raisedToClose === raisedToClose)
          ? current
          : {
              ...current,
              raisedToClose,
              windows: [
                ...current.windows.filter((window) => window !== item),
                item,
              ],
            },
      );
    },
    [floating],
  );
  const focusHeading = React.useCallback(
    (item: MapWindow) => {
      const panel = workspace.current?.querySelector(`#tool-${item}`);
      // In-panel actions such as inspecting a Fleet row already have a focus target.
      if (panel && !panel.contains(document.activeElement))
        focusMapPanelEntry(
          panel.querySelector<HTMLElement>(".gameToolTitle"),
          // Leave the heading for the memory hook to replace on the next frame.
          rememberedToolFocus(memory, item)
            ? undefined
            : panel.querySelector<HTMLElement>(".gameToolBody"),
        );
    },
    [memory],
  );
  const toggleTool = React.useCallback(
    (tool: GameTool) => {
      if (projectBusy) return;
      if (tool === "BUILD_GENERATORS" && reviewingPlan) {
        returnToMap();
        return;
      }
      if (tool === "BUILD_GENERATORS" && projectClose.current) {
        if (floating && !projectFront) {
          raiseProject();
          focusHeading(tool);
        } else projectClose.current();
        return;
      }
      // A mounted planner can open directly, without a round trip through the card stack.
      // An open planner was raised or closed above. Never restart it.
      if (tool === "BUILD_GENERATORS" && projectLauncher.current) {
        projectLauncher.current();
        return;
      }
      if (projectCoversTool) {
        projectClose.current?.();
        dispatch(navigate(tool));
        return;
      }
      if (openPanels.includes(tool)) {
        if (floating && tool !== active) {
          raise(tool);
          focusHeading(tool);
        } else close(tool);
      } else
        dispatch(navigate(tool === "BUILD_GENERATORS" ? buildCategory : tool));
    },
    [
      active,
      buildCategory,
      close,
      dispatch,
      floating,
      focusHeading,
      openPanels,
      projectBusy,
      projectCoversTool,
      projectFront,
      raiseProject,
      reviewingPlan,
      returnToMap,
      raise,
    ],
  );
  const showTile = React.useCallback((dismiss: () => void) => {
    tileClose.current = dismiss;
    setStack((current) =>
      current.windows.includes("TILE")
        ? current
        : {
            ...current,
            raisedToClose: false,
            windows: [...current.windows, "TILE"],
          },
    );
  }, []);
  const hideTile = React.useCallback(() => {
    tileClose.current = undefined;
    setStack((current) =>
      current.windows.includes("TILE")
        ? {
            ...current,
            raisedToClose: false,
            windows: current.windows.filter(isDockTool),
          }
        : current,
    );
  }, []);
  React.useLayoutEffect(() => {
    if (active && !floating && document.activeElement === document.body)
      focusHeading(active);
  }, [active, floating, focusHeading]);
  React.useEffect(() => {
    if (retainFocus.current) retainFocus.current = false;
    else if (destination) {
      setProjectRaised(false);
      focusHeading(destination);
    }
  }, [card, destination, focusHeading]);
  React.useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.repeat ||
        event.defaultPrevented ||
        (!active && !projectClose.current) ||
        (active === "TILE" && !floating) ||
        hasVisibleEscapeOverlay()
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (projectClose.current && (!floating || projectFront))
        projectClose.current(event);
      else if (active === "TILE") tileClose.current?.();
      else if (active === "PROGRAMS" && programBack) programBack();
      else if (active) close(active, true, event);
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [active, close, floating, programBack, projectFront]);
  const panelOpen = openPanels.length > 0;
  const projectBlocked = !floating && destination !== undefined;
  const inspectionIndex = windows.indexOf("TILE");
  const inspectionFront = active === "TILE";
  const panel = React.useMemo(
    () => ({
      open: panelOpen,
      returnToMap,
      showTile,
      hideTile,
      openPanels: dockTools,
      projectWindow: floatingProject
        ? { area, front: projectFront, raise: raiseProject }
        : undefined,
      tileWindow: floating
        ? {
            tray,
            stackingIndex: inspectionIndex,
            topOfTray: topWindow === "TILE",
            front: inspectionFront,
            raise: () => raise("TILE"),
          }
        : undefined,
      reviewingPlan,
      projectLauncher,
      projectRequested: !projectBusy && building,
      projectBlocked,
      buildCategory,
      setBuildCategory,
      showProject,
      hideProject,
      setBuildRailWidth,
      setProjectHeader,
      onProjectBusyChange: setProjectBusy,
    }),
    [
      area,
      projectFront,
      raiseProject,
      buildCategory,
      dockTools,
      floating,
      floatingProject,
      hideTile,
      inspectionFront,
      inspectionIndex,
      topWindow,
      panelOpen,
      projectBusy,
      projectBlocked,
      reviewingPlan,
      raise,
      building,
      returnToMap,
      showTile,
      showProject,
      hideProject,
    ],
  );
  return (
    <GameToolMemoryContext.Provider value={memory}>
      <GameWorkspaceLayoutContext.Provider
        value={{
          ...presentation,
          fleetVisible: visiblePanels.includes("FLEET"),
        }}
      >
        <MapWorkspacePanelContext.Provider value={panel}>
          <FleetMapCueProvider>
            <BuildForecastProvider>
              <div
                className="gameWorkspace"
                data-map-workspace="true"
                data-persistent-map="true"
                data-desktop-map={desktopMap || undefined}
                data-map-windows={floating || undefined}
                data-compact-dock={effectiveWidth < 700}
                ref={workspace}
                style={{
                  ["--game-tool-width" as string]: `${presentation.toolWidth}px`,
                }}
              >
                <GameAppBar
                  beforeOpenInsights={closeProjectForInsights}
                  headerTools={{
                    openTools: visiblePanels,
                    onToggle: toggleTool,
                  }}
                />
                {reviewingPlan &&
                  active === "INSIGHTS" &&
                  !projectOpen &&
                  tutorialStep < 0 && (
                    <div className="returnToBuild">
                      <Button
                        autoFocus
                        disabled={projectBusy}
                        onClick={() => returnToMap()}
                      >
                        Back to Build
                      </Button>
                    </div>
                  )}
                <div
                  className="gameStage"
                  data-layout="map"
                  data-panel-count={
                    floating ? windows.length : openPanels.length
                  }
                >
                  <div className="gameMapStage" data-chart-viewport>
                    <Facilities
                      paneId="mapPane"
                      territoryView="FACILITIES"
                      onTerritoryView={(view, peer) => {
                        if (view === "AGREEMENTS") setAgreementPeer(peer);
                        if (
                          view !== "FACILITIES" &&
                          openPanels.includes(view)
                        ) {
                          raise(view);
                          focusHeading(view);
                        } else dispatch(navigate(view));
                      }}
                    />
                  </div>
                  <div
                    className="gameToolTray"
                    ref={tray}
                    hidden={projectCoversTool}
                  >
                    <TransitionGroup component={null}>
                      {MAP_PANELS.map((tool) => {
                        const stackingIndex = windows.indexOf(tool.id);
                        if (stackingIndex < 0) return null;
                        const closePanel = () => close(tool.id);
                        return (
                          <MapPanelSlide
                            key={tool.id}
                            pinned={stack.pinned.includes(tool.id)}
                          >
                            <MapPanelWindow
                              tool={tool.id}
                              label={tool.label}
                              icon={tool.icon}
                              stackingIndex={stackingIndex}
                              front={tool.id === active}
                              floating={
                                floating
                                  ? {
                                      area,
                                      slot:
                                        (projectOpen ? 1 : 0) +
                                        columns.length -
                                        1 -
                                        columns.indexOf(tool.id),
                                      pinned: stack.pinned.includes(tool.id),
                                      onTogglePin: () => togglePin(tool.id),
                                      defaultWidth: presentation.toolWidth,
                                      scale: presentation.scale,
                                    }
                                  : undefined
                              }
                              onRaise={(toClose) => raise(tool.id, toClose)}
                              onClose={closePanel}
                              onBack={
                                tool.id === "PROGRAMS" ? programBack : undefined
                              }
                            >
                              <GameToolCloseContext.Provider value={closePanel}>
                                {isMapView(tool.id) && (
                                  <Facilities
                                    territoryView={tool.id}
                                    agreementPeer={agreementPeer}
                                    paneId={
                                      tool.id === "AGREEMENTS"
                                        ? "agreementsPane"
                                        : undefined
                                    }
                                  />
                                )}
                                {tool.id === "PROGRAMS" && (
                                  <Programs
                                    onClose={closePanel}
                                    onBackChange={setProgramBack}
                                  />
                                )}
                                {tool.id === "INSIGHTS" && <Insights />}
                                {tool.id === "EVENTS" && <EventLog />}
                                {tool.id === "SCENARIO" && <ScenarioDetails />}
                              </GameToolCloseContext.Provider>
                            </MapPanelWindow>
                          </MapPanelSlide>
                        );
                      })}
                    </TransitionGroup>
                  </div>
                </div>
                <Navigation
                  showMapBuild
                  buildDestination={undefined}
                  openTools={[
                    ...visiblePanels,
                    ...(projectOpen ? (["BUILD_GENERATORS"] as const) : []),
                  ]}
                  onToggle={toggleTool}
                />
              </div>
            </BuildForecastProvider>
          </FleetMapCueProvider>
        </MapWorkspacePanelContext.Provider>
      </GameWorkspaceLayoutContext.Provider>
    </GameToolMemoryContext.Provider>
  );
}
