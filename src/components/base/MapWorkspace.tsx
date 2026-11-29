import * as React from "react";
import { TransitionGroup } from "react-transition-group";
import MapPanelSlide from "./MapPanelSlide";
import { useAppDispatch, useAppSelector } from "../../Store";
import { isStorage, type FacilityShoppingType } from "../../Types";
import { restoreToolTriggerFocus } from "../../FocusVisibility";
import { navigate, tutorialViewedMapTool } from "../../reducers/GameActions";
import { hasTerritoryNetwork } from "../../helpers/Territories";
import { useControllerInput } from "../../desktop/InputPresentation";
import { SIDE_TOOL_MIN_WIDTH, useWorkspaceLayout } from "../../WorkspaceLayout";
import { BuildForecastProvider } from "./BuildForecast";
import GameAppBar from "./GameAppBar";
import Navigation, { gameToolForCard, MapEventStatus } from "./Navigation";
import { GAME_TOOLS, type GameTool, type MapPanelView } from "./GameNavigation";
import { GameToolMemoryContext, useToolFocusMemory } from "./GameToolMemory";
import MapPanelWindow, { useMapWindowArea } from "./MapPanelWindow";
import {
  GameBuildCompleteContext,
  GameWorkspaceLayoutContext,
  GameToolCloseContext,
  MapWorkspacePanelContext,
} from "./GameWorkspaceContext";
import { hasVisibleEscapeOverlay } from "./VisibleEscapeOverlay";
import BuildFacilities from "../views/BuildFacilities";
import Facilities from "../views/FacilitiesContainer";
import Programs from "../views/Programs";
import Insights from "../views/InsightsContainer";
import EventLog from "../views/EventLogContainer";
import ScenarioDetails from "./ScenarioDetails";
import "./GameWorkspace.scss";

type MapWindow = GameTool | "TILE";
const isDockTool = (item: MapWindow): item is GameTool => item !== "TILE";
const TERRITORIAL_PANELS = GAME_TOOLS.filter(
  (tool) => tool.id !== "BUILD_GENERATORS",
);

const isMapView = (tool: GameTool): tool is MapPanelView =>
  tool === "FLEET" || tool === "AGREEMENTS";

/** Keep the terrain mounted beneath the open map tools. */
export default function MapWorkspace({
  memory: sharedMemory,
}: {
  memory?: Map<string, unknown>;
} = {}) {
  const dispatch = useAppDispatch();
  const card = useAppSelector((state) => state.card);
  const settings = useAppSelector((state) => state.settings);
  const tutorialStep = useAppSelector((state) => state.game.tutorialStep);
  const multiplayerTerritory = useAppSelector(
    (state) => !!state.game.multiplayer?.territorial,
  );
  const companyEnded = useAppSelector(
    (state) => !!state.game.multiplayer?.ending,
  );
  const territoryNetwork = useAppSelector((state) =>
    hasTerritoryNetwork(state.game),
  );
  const [agreementPeer, setAgreementPeer] = React.useState<string>();
  const candidate = gameToolForCard(card.name);
  const building = candidate === "BUILD_GENERATORS";
  const [buildSelection, setBuildSelection] =
    React.useState<FacilityShoppingType>();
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
  const area = useMapWindowArea(tray);
  const retainFocus = React.useRef(false);

  const [programBack, setProgramBack] = React.useState<() => void>();
  const presentation = useWorkspaceLayout(workspace, settings.interfaceScale);
  const { effectiveWidth } = presentation;
  const desktopMap = effectiveWidth >= SIDE_TOOL_MIN_WIDTH;
  const controllerInput = useControllerInput();
  const floating =
    desktopMap && !controllerInput && window.electrifyCouch?.role !== "seat";
  const usesMapProject = multiplayerTerritory
    ? !floating || companyEnded
    : territoryNetwork;
  const requestedProject = usesMapProject && building;
  const requestedPanel = requestedProject ? undefined : candidate;
  const destination = projectBusy ? undefined : requestedPanel;
  const panelTools = usesMapProject ? TERRITORIAL_PANELS : GAME_TOOLS;
  const tileClose = React.useRef<() => void>();
  const projectClose = React.useRef<() => void>();
  const [projectOpen, setProjectOpen] = React.useState(false);
  const showProject = React.useCallback((close: () => void) => {
    projectClose.current = close;
    setProjectOpen(true);
  }, []);
  const hideProject = React.useCallback(() => {
    projectClose.current = undefined;
    setProjectOpen(false);
  }, []);
  const [stack, setStack] = React.useState<{
    card: typeof card;
    destination?: GameTool;
    windows: MapWindow[];
    raisedToClose?: boolean;
  }>(() => ({ card, destination, windows: destination ? [destination] : [] }));
  // Territorial project selection replaces the Build window when using the dock.
  const eligible = usesMapProject
    ? stack.windows.filter((item) => item !== "BUILD_GENERATORS")
    : stack.windows;
  const windows = floating ? eligible : eligible.slice(-1);
  const openPanels = windows.filter(isDockTool);
  const active = windows.at(-1);
  // Navigation remembers the last dock tool even when a tile covers it. Teach
  // the tool the player actually sees, excluding the temporary raise on Close.
  const viewed = stack.raisedToClose ? undefined : active;
  React.useEffect(() => {
    if (tutorialStep >= 0 && viewed && isDockTool(viewed))
      dispatch(tutorialViewedMapTool(viewed));
  }, [dispatch, tutorialStep, viewed]);
  // Selecting a destination brings it forward. Closing a window can also change
  // the card, but the remaining windows keep their order.
  if (card !== stack.card || destination !== stack.destination) {
    const retained =
      floating && retainFocus.current
        ? windows
        : destination
          ? [
              ...(floating
                ? windows.filter((item) => item !== destination)
                : []),
              destination,
            ]
          : windows.filter((item) => item === "TILE");
    setStack({ card, destination, windows: retained });
  } else if (eligible.length !== stack.windows.length) {
    setStack({ card, destination, windows: eligible });
  }
  React.useLayoutEffect(() => {
    if (!desktopMap) return;
    const frame = workspace.current;
    const header = frame?.querySelector("#appbar");
    if (!frame || !header) return;
    // Both notification systems render outside the workspace, and the header can
    // gain or lose rows independently of the viewport size.
    const style = document.documentElement.style;
    const measure = () =>
      style.setProperty(
        "--desktop-map-notification-top",
        `${header.getBoundingClientRect().bottom + 8}px`,
      );
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(measure);
    observer?.observe(header);
    observer?.observe(frame);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      style.removeProperty("--desktop-map-notification-top");
    };
  }, [desktopMap, settings.screenEdgePadding]);
  useToolFocusMemory(workspace, memory, active ?? "map");
  const returnToMap = React.useCallback(
    () => dispatch(navigate("FACILITIES")),
    [dispatch],
  );
  React.useLayoutEffect(() => {
    if (projectBusy && (requestedPanel || requestedProject)) returnToMap();
  }, [projectBusy, requestedPanel, requestedProject, returnToMap]);
  const close = React.useCallback(
    (tool: GameTool, focusTrigger = true, dismissedBy?: KeyboardEvent) => {
      if (tool === "BUILD_GENERATORS") setBuildSelection(undefined);
      const remaining = windows.filter((item) => item !== tool);
      setStack({ card, destination, windows: remaining });
      if (!floating || tool === destination) {
        retainFocus.current = true;
        const next = remaining.findLast(isDockTool);
        dispatch(
          navigate(
            next === "BUILD_GENERATORS"
              ? buildCategory
              : (next ?? "FACILITIES"),
          ),
        );
      }
      if (!focusTrigger) return;
      const trigger = GAME_TOOLS.find((item) => item.id === tool)!.triggerId;
      restoreToolTriggerFocus(document.getElementById(trigger), dismissedBy);
    },
    [buildCategory, card, destination, dispatch, floating, windows],
  );
  const raise = React.useCallback(
    (item: MapWindow, raisedToClose = false) => {
      if (!floating) return;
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
  const focusHeading = React.useCallback((item: MapWindow) => {
    const panel = workspace.current?.querySelector(`#tool-${item}`);
    // In-panel actions such as inspecting a Fleet row already have a focus target.
    if (panel && !panel.contains(document.activeElement))
      panel
        .querySelector<HTMLElement>(".gameToolTitle")
        ?.focus({ preventScroll: true });
  }, []);
  const toggleTool = React.useCallback(
    (tool: GameTool) => {
      if (projectBusy) return;
      if (tool === "BUILD_GENERATORS") setBuildSelection(undefined);
      if (tool === "BUILD_GENERATORS" && projectClose.current) {
        projectClose.current();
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
      raise,
    ],
  );
  const catalogueRail = floating && (multiplayerTerritory || !territoryNetwork);
  const openBuild = openPanels.includes("BUILD_GENERATORS");
  const clearBuildSelection = React.useCallback(
    (selection: FacilityShoppingType) =>
      setBuildSelection((current) =>
        current === selection ? undefined : current,
      ),
    [],
  );
  const openCatalogue = React.useCallback(
    () => toggleTool("BUILD_GENERATORS"),
    [toggleTool],
  );
  const chooseBuild = React.useCallback(
    (selection: FacilityShoppingType) => {
      if (projectBusy) return;
      setBuildSelection(selection);
      dispatch(
        navigate(isStorage(selection) ? "BUILD_STORAGE" : "BUILD_GENERATORS"),
      );
    },
    [dispatch, projectBusy],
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
    else if (destination) focusHeading(destination);
  }, [card, destination, focusHeading]);
  React.useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.repeat ||
        event.defaultPrevented ||
        !active ||
        (active === "TILE" && !floating) ||
        hasVisibleEscapeOverlay()
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (active === "TILE") tileClose.current?.();
      else if (active === "PROGRAMS" && programBack) programBack();
      else close(active, true, event);
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [active, close, floating, programBack]);
  const panelOpen = openPanels.length > 0;
  const inspectionIndex = windows.indexOf("TILE");
  const inspectionFront = active === "TILE";
  const panel = React.useMemo(
    () => ({
      open: panelOpen,
      returnToMap,
      showTile,
      hideTile,
      tileWindow: floating
        ? {
            tray,
            stackingIndex: inspectionIndex,
            front: inspectionFront,
            raise: () => raise("TILE"),
          }
        : undefined,
      projectRequested: !projectBusy && requestedProject,
      buildCategory,
      setBuildCategory,
      buildCatalogue: catalogueRail
        ? { open: openBuild, onOpen: openCatalogue, onChoose: chooseBuild }
        : undefined,
      showProject,
      hideProject,
      onProjectBusyChange: setProjectBusy,
    }),
    [
      buildCategory,
      catalogueRail,
      chooseBuild,
      floating,
      hideTile,
      inspectionFront,
      inspectionIndex,
      panelOpen,
      openBuild,
      openCatalogue,
      projectBusy,
      raise,
      requestedProject,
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
          fleetVisible: openPanels.includes("FLEET"),
        }}
      >
        <MapWorkspacePanelContext.Provider value={panel}>
          <BuildForecastProvider>
            <div
              className="gameWorkspace"
              data-map-workspace="true"
              data-persistent-map="true"
              data-desktop-map={desktopMap || undefined}
              data-map-windows={floating || undefined}
              data-compact-dock={effectiveWidth < 700}
              data-dock-size={
                effectiveWidth >= 2200
                  ? "large"
                  : effectiveWidth >= 1600
                    ? "medium"
                    : "normal"
              }
              ref={workspace}
              style={{
                ["--game-tool-width" as string]: `${presentation.toolWidth}px`,
              }}
            >
              <GameAppBar
                scenarioOpen={openPanels.includes("SCENARIO")}
                onCloseScenario={() => close("SCENARIO", false)}
                eventStatus={
                  desktopMap && (
                    <MapEventStatus
                      open={openPanels.includes("EVENTS")}
                      onToggle={toggleTool}
                    />
                  )
                }
              />
              <div
                className="gameStage"
                data-layout="map"
                data-panel-count={floating ? windows.length : openPanels.length}
              >
                <div className="gameMapStage" data-chart-viewport>
                  <Facilities
                    paneId="mapPane"
                    territoryView="FACILITIES"
                    onTerritoryView={(view, peer) => {
                      if (view === "AGREEMENTS") setAgreementPeer(peer);
                      if (view !== "FACILITIES" && openPanels.includes(view)) {
                        raise(view);
                        focusHeading(view);
                      } else dispatch(navigate(view));
                    }}
                  />
                </div>
                <div className="gameToolTray" ref={tray}>
                  <TransitionGroup component={null}>
                    {panelTools.map((tool, slot) => {
                      const stackingIndex = windows.indexOf(tool.id);
                      if (stackingIndex < 0) return null;
                      const closePanel = () => close(tool.id);
                      return (
                        <MapPanelSlide key={tool.id}>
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
                                    slot,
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
                              {tool.id === "BUILD_GENERATORS" && (
                                <GameBuildCompleteContext.Provider
                                  value={() => {
                                    if (!floating) closePanel();
                                  }}
                                >
                                  <BuildFacilities
                                    category={buildCategory}
                                    railSelection={buildSelection}
                                    onRailSelectionApplied={clearBuildSelection}
                                  />
                                </GameBuildCompleteContext.Provider>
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
                showMapBuild={
                  !catalogueRail &&
                  (!territoryNetwork || multiplayerTerritory || !desktopMap)
                }
                showEventStatus={!desktopMap}
                buildDestination={usesMapProject ? undefined : buildCategory}
                openTools={[
                  ...openPanels,
                  ...(projectOpen ? (["BUILD_GENERATORS"] as const) : []),
                ]}
                onToggle={toggleTool}
              />
            </div>
          </BuildForecastProvider>
        </MapWorkspacePanelContext.Provider>
      </GameWorkspaceLayoutContext.Provider>
    </GameToolMemoryContext.Provider>
  );
}
