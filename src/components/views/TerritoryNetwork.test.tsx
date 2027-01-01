import { tutorialPresentation } from "../tutorials/Presentation";
import userEvent from "@testing-library/user-event";
import * as React from "react";
import cloneDeep from "lodash.clonedeep";
import {
  act,
  fireEvent,
  isInaccessible,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider, useSelector } from "react-redux";
import { createGame } from "../../testing/Simulator";
import { loadSimData } from "../../testing/SimData";
import {
  ownsRegionalTile,
  regionalConnectionQuote,
} from "../../helpers/RegionalConnections";
import {
  regionalCompetitorSites,
  regionalMapViews,
  regionalProjectSites,
} from "../../helpers/RegionalMap";
import { unavailableMapConnectionReason } from "../../helpers/MapConnections";
import {
  territoryMapTileKey as mockTerritoryMapTileKey,
  type TerritoryMapTileKey,
  type TerritoryTileView,
} from "../../helpers/TerritoryMapState";
import { guidedMapViews } from "../../data/TutorialMap";
import { borderingGame } from "../../testing/AcquisitionFixtures";
import { coopBoardGame } from "../../testing/CoopBoardFixtures";
import {
  projectSiteQuote,
  type ReadyProjectSite,
} from "../../helpers/ProjectBuild";
import { currentTick } from "../../helpers/GameSelectors";
import { cityDemandByType } from "../../helpers/CityDemand";
import {
  formatCount,
  formatPurchasePrice,
  formatWatts,
} from "../../helpers/Format";
import {
  formatSummaryWatts,
  formatSummaryMoney,
} from "../../helpers/SummaryFormat";
import type { GameToolType, GameType, TerritoryTileId } from "../../Types";
import { GameToolMemoryContext } from "../base/GameToolMemory";
import {
  MapWorkspacePanelContext,
  GameWorkspaceLayoutContext,
} from "../base/GameWorkspaceContext";
import { workspaceLayout } from "../../WorkspaceLayout";
import TerritoryNetwork from "./TerritoryNetwork";
import gameReducer, { buildFacility, delta } from "../../reducers/Game";
import cardReducer from "../../reducers/Card";
import uiReducer, { delta as uiDelta, setMapFocus } from "../../reducers/UI";
import { GENERATORS } from "../../data/Facilities";
import { getScenario } from "../../data/Scenarios";
import { wToSliderTick } from "../../helpers/BuildSizing";
import { getHydroAvailability } from "../../data/HydroSites";
import { acquisitionQuote, transferUtility } from "../../helpers/Expansion";
import {
  acquireUtility,
  tutorialGeneratorPowerChanged,
  tutorialStorageEnergyChanged,
} from "../../reducers/GameActions";
import { registerMultiplayerRuntime } from "../../multiplayer/Registry";
import type { Command } from "../../multiplayer/Types";

import {
  LEGACY_DAM_TEST_SPEC,
  coopSeats,
} from "../../testing/MultiplayerFixtures";
import { createWorld } from "../../multiplayer/World";
import * as multiplayerTerritory from "../../helpers/MultiplayerTerritory";

let mockProjectLoadFailure = false;
// The mocked map draws only the first ring of connections, which keeps role
// queries fast. A test that inspects a farther site names it here.
const mockFarSites = new Set<TerritoryTileId>();
function setControllerInput() {
  document.documentElement.dataset.controllerInput = "true";
}
afterEach(() => {
  localStorage.removeItem("buildRailPinned");
  delete document.documentElement.dataset.controllerInput;
  registerMultiplayerRuntime(undefined);
  mockProjectLoadFailure = false;
  mockFarSites.clear();
  jest.restoreAllMocks();
});

jest.mock("../base/ProjectBuild", () => {
  if (mockProjectLoadFailure) throw new Error("Project chunk unavailable");
  return jest.requireActual("../base/ProjectBuild");
});

jest.mock("../base/BuildForecast", () => {
  const forecast = {
    timeline: [],
    windSpeeds: [24],
    offshoreWindSpeeds: [],
    airborneWindSpeeds: [],
    solarIrradiances: [450],
  };
  return {
    useBuildForecast: (_game: unknown, enabled = true) =>
      enabled ? forecast : undefined,
  };
});

jest.mock(
  "../base/ManualLink",
  () => (props: { children?: React.ReactNode }) => <>{props.children}</>,
);
// Keep this suite on the public selection/activation boundary; map geometry owns its own tests.
jest.mock("./TerritoryHexMap", () => {
  const ReactActual = jest.requireActual<typeof import("react")>("react");
  const { useSelector: useMockSelector, useDispatch: useMockDispatch } =
    jest.requireActual<typeof import("react-redux")>("react-redux");
  const { setMapFocus: clearMapFocus } =
    jest.requireActual<typeof import("../../reducers/UI")>("../../reducers/UI");
  // Mirror the map's boundary contract: a new map-focus request releases the
  // selected tile and closes the live project with it.
  function ReleaseOnMapFocus({
    projectPlanning,
    projectPending,
    selected,
    onDeselect,
  }: {
    projectPlanning?: boolean;
    projectPending?: boolean;
    selected?: TerritoryMapTileKey;
    onDeselect?: () => void;
  }) {
    const mapFocus = useMockSelector(
      (state: { ui?: { mapFocus?: unknown } }) => state.ui?.mapFocus,
    );
    const dispatch = useMockDispatch();
    const fired = ReactActual.useRef<unknown>();
    ReactActual.useEffect(() => {
      if (mapFocus === undefined) {
        fired.current = undefined;
        return;
      }
      if (fired.current === mapFocus) return;
      fired.current = mapFocus;
      if (!projectPending && onDeselect && (selected || projectPlanning))
        onDeselect();
      dispatch(clearMapFocus(undefined));
    }, [
      mapFocus,
      projectPlanning,
      projectPending,
      selected,
      onDeselect,
      dispatch,
    ]);
    return null;
  }
  return {
    __esModule: true,
    default: (props: {
      views: readonly TerritoryTileView[];
      selected?: TerritoryMapTileKey;
      onSelect: (key: TerritoryMapTileKey, activate?: boolean) => void;
      projectSites?: ReadonlyMap<TerritoryMapTileKey, ReadyProjectSite>;
      projectPlanning?: boolean;
      projectPending?: boolean;
      onDeselect?: () => void;
      onProjectDrop?: (key: TerritoryMapTileKey) => void;
      onTileMenu: (anchor: {
        key: TerritoryMapTileKey;
        top: number;
        left: number;
      }) => void;
    }) => (
      <div aria-label="Tile map">
        <ReleaseOnMapFocus
          projectPlanning={props.projectPlanning}
          projectPending={props.projectPending}
          selected={props.selected}
          onDeselect={props.onDeselect}
        />
        <button className="territoryMapLayerToggle" aria-label="Map layers" />
        {props.views
          .filter(
            ({ tile, owned, route }) =>
              owned ||
              tile.city ||
              !!tile.hydroSiteId ||
              route?.tileIds.length === 1 ||
              mockFarSites.has(tile.id) ||
              mockTerritoryMapTileKey(tile) === props.selected,
          )
          .map(({ tile }) => {
            const key = mockTerritoryMapTileKey(tile);
            return (
              <button
                className="territoryTileTarget"
                data-map-target={key}
                data-testid={`tile-${key}`}
                tabIndex={props.selected === key ? 0 : -1}
                key={key}
                aria-pressed={props.selected === key}
                aria-label={`Inspect ${key}`}
                onFocus={() => props.onSelect(key)}
                onClick={() => props.onSelect(key, true)}
                onDrop={() => {
                  if (props.projectSites?.has(key)) props.onProjectDrop?.(key);
                }}
                onContextMenu={() =>
                  props.onTileMenu({ key, top: 100, left: 100 })
                }
              >
                {tile.terrain}
              </button>
            );
          })}
      </div>
    ),
  };
});

let opening: GameType | undefined;
function ready() {
  opening ??= createGame({ scenarioId: 116, seed: 188 });
  const game = cloneDeep(opening);
  currentTick(game)!.cash = 1e9;
  return game;
}
function show(
  game = ready(),
  width?: number,
  scale = 1,
  selectedTile?: TerritoryMapTileKey,
  floatingInspection = false,
) {
  const memory = new Map<string, unknown>(
    selectedTile ? [["network.tile", selectedTile]] : undefined,
  );
  const store = configureStore({
    reducer: { game: gameReducer, card: cardReducer, ui: uiReducer },
    preloadedState: { game },
    middleware: (getDefaultMiddleware) =>
      getDefaultMiddleware({ serializableCheck: false, immutableCheck: false }),
  });
  const facilityActions = {
    onSell: jest.fn(),
    onTogglePause: jest.fn(),
    onRetrofit: jest.fn(),
    onExpand: jest.fn(),
    onCancelRetrofit: jest.fn(),
  };
  const onAcquire = jest.fn();
  function Connected() {
    const state = useSelector((state: { game: GameType }) => state.game);
    return (
      <TerritoryNetwork
        game={state}
        facilityActions={facilityActions}
        onAcquire={onAcquire}
      />
    );
  }
  const onInspect = jest.fn();
  let requestProject: () => void;
  function Workspace({
    open,
    openPanels = [],
  }: {
    open: boolean;
    openPanels?: GameToolType[];
  }) {
    const [projectRequested, setProjectRequested] = React.useState(false);
    const tray = React.useRef<HTMLDivElement>(null);
    const returnToMap = React.useCallback(() => {
      onInspect();
      setProjectRequested(false);
    }, []);
    requestProject = () => setProjectRequested(true);
    return (
      <MapWorkspacePanelContext.Provider
        value={{
          open,
          returnToMap,
          projectRequested,
          openPanels,
          projectWindow:
            width && width >= 900
              ? { area: { width, height: 720 }, front: true, raise: jest.fn() }
              : undefined,
          tileWindow: floatingInspection
            ? {
                tray,
                stackingIndex: 0,
                topOfTray: true,
                front: true,
                raise: jest.fn(),
              }
            : undefined,
        }}
      >
        <GameWorkspaceLayoutContext.Provider
          value={
            width
              ? {
                  ...workspaceLayout(width, scale),
                  fleetVisible: true,
                }
              : undefined
          }
        >
          <div className="gameWorkspace">
            <button id="buildNav" onClick={requestProject}>
              Build
            </button>
            <Connected />
          </div>
          <div ref={tray} />
        </GameWorkspaceLayoutContext.Provider>
      </MapWorkspacePanelContext.Provider>
    );
  }
  const content = (open = false, openPanels: GameToolType[] = []) => (
    <Provider store={store}>
      <GameToolMemoryContext.Provider value={memory}>
        <Workspace open={open} openPanels={openPanels} />
      </GameToolMemoryContext.Provider>
    </Provider>
  );
  const dispatch = jest.spyOn(store, "dispatch");
  const utils = render(content());
  return {
    store,
    dispatch,
    facilityActions,
    onAcquire,
    onInspect,
    showPanel: (open: boolean) => utils.rerender(content(open)),
    // open stays false so this exercises the nav-bar edge detection, not the
    // non-floating blocksInspection path that panel.open already covers.
    setOpenPanels: (openPanels: GameToolType[]) =>
      utils.rerender(content(false, openPanels)),
    requestProject: () => act(() => requestProject()),
    ...utils,
  };
}
// Check the target's accessible role and name without scanning every map button.
const labelledButton = (container: HTMLElement, name: string | RegExp) => {
  const button = within(container).getByLabelText(name, { selector: "button" });
  expect(button).toHaveRole("button");
  expect(button).toHaveAccessibleName(name);
  expect(isInaccessible(button)).toBe(false);
  return button;
};
const inspectButton = (id: TerritoryTileId) => {
  const button = screen.getByTestId(`tile-${id}`);
  expect(button).toHaveRole("button");
  expect(button).toHaveAccessibleName(`Inspect ${id}`);
  expect(isInaccessible(button)).toBe(false);
  return button;
};
const inspect = (id: TerritoryTileId) =>
  fireEvent.click(screen.getByTestId(`tile-${id}`));
const surface = () => screen.getByRole("dialog");
const catalogue = () => screen.getByRole("region", { name: "Build" });
async function openProjectPlanner(button: HTMLElement) {
  fireEvent.click(button);
  // Let the mocked lazy import settle and flush the Suspense retry before reading the panel.
  await act(async () => Promise.resolve());
}
/** Across the Valley's home city, at the centre of its regional board. */
const HOME = "frontier:0:0";
/** The vacant, connected land a project can use, in board order. */
function buildSites(game: GameType) {
  const wind = GENERATORS(game, 30e6, [], []).find(
    (item) => item.name === "Wind",
  )!;
  return regionalProjectSites(regionalMapViews(game), wind);
}
const freeTile = (game: GameType) => buildSites(game)[0];
/** Land beside the company's grid that it has not connected yet. */
const connectableTiles = (game: GameType) =>
  regionalMapViews(game).flatMap(({ tile, route }) =>
    route?.tileIds.length === 1 && !tile.city ? [tile] : [],
  );
/** Connectable building land (rivers carry wires but aren't building sites). */
const connectableHills = (game: GameType) =>
  connectableTiles(game).find(({ terrain }) => terrain === "hills")!.id;
const townTile = (game: GameType, competitorId: string) =>
  [...regionalCompetitorSites(game)].find(
    ([, site]) => site.competitorId === competitorId && !site.assetId,
  )![0];
/** Where a starting or acquired plant stands. */
const plantTile = (
  game: GameType,
  matches: (
    plant: NonNullable<TerritoryTileView["operatingFacility"]>,
  ) => boolean,
) => {
  const view = regionalMapViews(game).find(
    ({ operatingFacility }) => operatingFacility && matches(operatingFacility),
  )!;
  return { id: view.tile.id, plant: view.operatingFacility! };
};

it.each([false, true])(
  "keeps the map clear until activation and deselects the tile on Escape (controller: %s)",
  (controller) => {
    if (controller) setControllerInput();
    const game = ready();
    show(game);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const tile = screen.getByRole("button", { name: `Inspect ${HOME}` });
    act(() => tile.focus());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(tile);
    expect(surface()).not.toHaveAttribute("aria-modal", "true");
    const inspector = within(surface());
    const entry = controller
      ? inspector.getByRole("button", { name: "Close tile" })
      : inspector.getByRole("heading", { name: "Burlington" });
    expect(entry).toHaveFocus();
    fireEvent.keyDown(surface(), { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(tile).toHaveFocus();
    expect(tile).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.queryByText(
        /company power pool|one project per tile|Territories$/i,
      ),
    ).not.toBeInTheDocument();
  },
);

it("keeps inspection on its activated tile while map focus moves", () => {
  setControllerInput();
  const game = ready();
  show(game);
  inspect(HOME);
  const other = screen.getByRole("button", {
    name: `Inspect ${freeTile(game).id}`,
  });
  act(() => other.focus());
  expect(
    within(surface()).getByRole("heading", { level: 3 }),
  ).toHaveTextContent("Burlington");
  expect(
    within(surface()).queryByRole("tab", { name: "Generators" }),
  ).not.toBeInTheDocument();
  expect(other).toHaveFocus();
  fireEvent.click(other);
  expect(
    within(surface()).getByRole("button", { name: "Build here" }),
  ).toBeEnabled();
  expect(
    within(surface()).getByRole("button", { name: "Build here" }),
  ).toHaveFocus();
});

it("exposes only the guided Fleet action during the solar decision even from the map menu", () => {
  const game = createGame({ scenarioId: 0 });
  const steps = getScenario(game.scenarioId)!.tutorialSteps!;
  const tutorialStep = steps.findIndex(
    (step) => tutorialPresentation(step).action === "Pause Solar",
  );
  expect(tutorialStep).toBeGreaterThanOrEqual(0);
  const solar = plantTile(game, ({ name }) => name === "Solar");
  const { store } = show({ ...game, inGame: true, tutorialStep });
  const mapTile = screen.getByRole("button", {
    name: `Inspect ${solar.id}`,
  });

  fireEvent.contextMenu(mapTile);
  expect(
    screen.queryByRole("menuitem", { name: "Pause" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("menuitem", { name: "Sell" }),
  ).not.toBeInTheDocument();

  act(() => store.dispatch(delta({ tutorialStep: steps.length })));
  fireEvent.contextMenu(mapTile);
  expect(screen.getByRole("menuitem", { name: "Sell" })).toBeVisible();
});

it("keeps connection purchases out of a reviewed tutorial's menu and inspector", () => {
  const game = createGame({ scenarioId: 1 });
  const steps = getScenario(game.scenarioId)!.tutorialSteps!;
  const tutorialStep = steps.findIndex(
    (step) => step.id === "generators.openBuild",
  );
  expect(tutorialStep).toBeGreaterThanOrEqual(0);
  const { store } = show({ ...game, inGame: true, tutorialStep });
  act(() =>
    store.dispatch(
      uiDelta({
        tutorialReview: {
          step: tutorialStep,
          returnCard: "FACILITIES",
          returnSpeed: "PAUSED",
        },
      }),
    ),
  );
  const views = guidedMapViews(regionalMapViews(game));
  const view = views.find(
    ({ tile, route }) => route?.tileIds.length === 1 && !tile.city,
  )!;
  const tile = screen.getByRole("button", { name: `Inspect ${view.tile.id}` });

  fireEvent.contextMenu(tile);
  expect(
    screen.queryByRole("menuitem", { name: /^Connect/ }),
  ).not.toBeInTheDocument();
  fireEvent.click(tile);
  expect(
    within(surface()).queryByRole("button", { name: /^Connect/ }),
  ).not.toBeInTheDocument();

  fireEvent.keyDown(surface(), { key: "Escape" });
  act(() => store.dispatch(uiDelta({ tutorialReview: undefined })));
  fireEvent.contextMenu(
    screen.getByRole("button", { name: `Inspect ${view.tile.id}` }),
  );
  expect(screen.getByRole("menuitem", { name: /^Connect/ })).toBeVisible();
});

it.each([
  { scenarioId: 1, action: "Select 1× to watch construction advance" },
  { scenarioId: 5, action: "Find the summer shortage" },
])(
  "keeps the Generators catalogue closed while players %action",
  async ({ scenarioId, action }) => {
    const game = createGame({ scenarioId });
    const steps = getScenario(game.scenarioId)!.tutorialSteps!;
    const tutorialStep = steps.findIndex(
      (step) => tutorialPresentation(step).action === action,
    );
    expect(tutorialStep).toBeGreaterThanOrEqual(0);
    const { requestProject } = show({ ...game, tutorialStep });

    requestProject();
    await act(async () => Promise.resolve());
    expect(
      screen.queryByRole("region", { name: "Build" }),
    ).not.toBeInTheDocument();
  },
);

it("retries a failed planner load when Build reopens during the compact exit transition", async () => {
  const matchMedia = window.matchMedia;
  jest.spyOn(window, "matchMedia").mockImplementation((query) => ({
    ...matchMedia(query),
    matches: query === "(max-width: 699px), (pointer: coarse)",
  }));
  mockProjectLoadFailure = true;
  const { store } = show(ready(), 390);
  const cash = currentTick(store.getState().game)!.cash;
  const build = screen.getByRole("button", { name: "Build" });
  await openProjectPlanner(build);
  const unavailable = screen.getByRole("region", {
    name: "Project planner unavailable",
  });
  expect(unavailable).toBeVisible();
  expect(screen.getByLabelText("Tile map")).toBeVisible();
  fireEvent.keyDown(unavailable, { key: "Escape" });
  expect(
    screen.queryByRole("region", { name: "Project planner unavailable" }),
  ).not.toBeInTheDocument();
  expect(unavailable).toBeInTheDocument();
  mockProjectLoadFailure = false;
  await openProjectPlanner(build);
  expect(
    screen.getByLabelText("Select site for Wind", {
      selector: "button",
    }),
  ).toBeEnabled();
  expect(catalogue()).toBeVisible();
  expect(currentTick(store.getState().game)!.cash).toBe(cash);
  expect(store.getState().game.regionalConnections).toBeUndefined();
});

it("focuses every explicit activation, including another tile with the same heading", async () => {
  setControllerInput();
  const game = ready();
  const sites = regionalMapViews(game).filter(
    ({ tile, route, facility }) =>
      route?.tileIds.length === 1 && !tile.city && !facility,
  );
  const first = sites.find(({ tile }) =>
    sites.some(
      ({ tile: other }) =>
        other.id !== tile.id && other.terrain === tile.terrain,
    ),
  )!.tile;
  const second = sites.find(
    ({ tile }) => tile.id !== first.id && tile.terrain === first.terrain,
  )!.tile;
  show(game);
  inspect(first.id);
  const heading = within(surface()).getByRole("heading", { level: 3 });
  const title = heading.textContent;
  const other = screen.getByRole("button", { name: `Inspect ${second.id}` });
  act(() => other.focus());
  expect(other).toHaveFocus();
  fireEvent.click(other);
  expect(heading).toHaveTextContent(title!);
  expect(
    within(surface()).getByRole("button", { name: /^Connect \(/ }),
  ).toHaveFocus();
  act(() => other.focus());
  fireEvent.click(other);
  expect(
    within(surface()).getByRole("button", { name: /^Connect \(/ }),
  ).toHaveFocus();
  inspect(freeTile(game).id);
  await openProjectPlanner(
    within(surface()).getByRole("button", { name: "Build here" }),
  );
  const slider = within(catalogue()).getByRole("slider");
  act(() => slider.focus());
  fireEvent.change(slider, { target: { value: 9 } });
  expect(slider).toHaveFocus();
});

it("opens the shared catalogue from the compact inspector and switches between generators and storage", async () => {
  const game = ready();
  // Burlington has no storage options in its opening year.
  game.date.year = 2025;
  const tile = freeTile(game);
  show(game);
  inspect(tile.id);
  expect(surface()).toHaveClass("tileWorkspaceInspector");
  expect(within(surface()).queryByRole("tab")).not.toBeInTheDocument();
  expect(
    within(surface()).getByRole("button", { name: "Close tile" }),
  ).toBeEnabled();
  await openProjectPlanner(
    within(surface()).getByRole("button", { name: "Build here" }),
  );
  const build = within(catalogue());
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(build.getByRole("tab", { name: "Generators" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(
    build.getByRole("button", { name: "Review purchase of Solar" }),
  ).toBeEnabled();
  fireEvent.click(build.getByRole("tab", { name: "Storage" }));
  expect(build.getByRole("tab", { name: "Storage" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(build.getByRole("slider")).toBeInTheDocument();
  expect(
    build.queryByRole("combobox", { name: /Build destination|Build tile/ }),
  ).not.toBeInTheDocument();
});

it("builds on the activated tile and shows the project in the shared facility controls", async () => {
  setControllerInput();
  const game = ready();
  const tile = freeTile(game);
  const { store } = show(game);
  inspect(tile.id);
  await openProjectPlanner(
    within(surface()).getByRole("button", { name: "Build here" }),
  );
  fireEvent.click(
    within(catalogue()).getByRole("button", {
      name: "Review purchase of Wind",
    }),
  );
  fireEvent.click(within(surface()).getByRole("button", { name: "Cash" }));
  // The inspector follows the new project onto the same tile.
  await waitFor(() =>
    expect(surface()).toHaveTextContent("Under construction"),
  );
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(
    store.getState().game.facilities.find((item) => item.tileId === tile.id),
  ).toMatchObject({ name: "Wind" });
  inspect(tile.id);
  expect(
    within(surface()).getByRole("button", {
      name: /Cancel construction of Wind/,
    }),
  ).toHaveFocus();
  expect(
    within(surface()).getByRole("button", {
      name: /Cancel construction of Wind/,
    }),
  ).toBeEnabled();
  expect(
    within(surface()).queryByRole("tab", { name: "Generators" }),
  ).not.toBeInTheDocument();
});

it("shows the city's real sector demand in the existing demand-by-use chart", () => {
  const game = ready();
  show(game);
  inspect(HOME);
  const tick = currentTick(game)!;
  expect(surface()).toHaveTextContent(
    `Grid customers${formatCount(tick.customers, 2)}`,
  );
  expect(surface()).toHaveTextContent(
    `Grid demand${formatSummaryWatts(tick.demandW)}`,
  );
  expect(
    within(surface()).getByRole("img", {
      name: /predicted electricity demand by customer or use type/,
    }),
  ).toBeInTheDocument();
  expect(
    within(surface()).queryByRole("tab", { name: "Generators" }),
  ).not.toBeInTheDocument();
});

it.each(["valley-electric", "ridge-electric", "vergennes-electric"] as const)(
  "shows peak demand for %s before purchase",
  (competitorId) => {
    const game = ready();
    show(game);
    inspect(townTile(game, competitorId));
    const profile = game.timeline.map((tick) =>
      Object.values(cityDemandByType(game, tick, competitorId, false)).reduce(
        (sum, watts) => sum + watts,
        0,
      ),
    );
    const peak = formatSummaryWatts(Math.max(...profile));
    expect(peak).not.toBe(formatSummaryWatts(profile[0]));
    expect(surface()).toHaveTextContent(`Peak demand${peak}`);
    const chart = within(surface()).getByRole("region", {
      name: "City demand by use",
    });
    expect(within(chart).queryByRole("heading")).not.toBeInTheDocument();
    expect(
      within(chart).getByRole("img", {
        name: /predicted electricity demand by customer or use type/,
      }),
    ).toHaveAccessibleName(/Residential:/);
    expect(surface()).not.toHaveTextContent(
      /Build a generator or storage|construction is purchased separately|general construction/,
    );
  },
);

it("shows a vacant co-op tile's site limits before building", () => {
  const { game, tiles } = coopBoardGame(["forest"]);
  show(game);
  inspect(tiles.forest);
  expect(surface()).toHaveTextContent(
    "Site limit · solar 75MW, wind 200MW, other plants and storage 600MW",
  );
  expect(surface()).not.toHaveTextContent(
    /MW max|Build a generator or storage|general construction/,
  );
});

it("reviews the forest's exact Solar maximum and price without choosing another site", async () => {
  const { game, tiles } = coopBoardGame(["forest", "plains"]);
  show(game);
  inspect(tiles.forest);
  await openProjectPlanner(
    within(surface()).getByRole("button", { name: "Build here" }),
  );
  const build = within(catalogue());
  expect(build.getByText("Forest")).toBeVisible();
  fireEvent.click(
    build.getByRole("button", { name: "Use max size for Solar" }),
  );
  const quote = projectSiteQuote(
    game,
    { name: "Solar", fuel: "Sun", peakW: 75e6 },
    tiles.forest,
  );
  const review = build.getByRole("button", {
    name: "Review purchase of Solar",
  });
  const solar = build
    .getAllByRole("listitem")
    .find((item) => item.getAttribute("data-build-option") === "Solar");
  expect(solar).toHaveTextContent(
    formatSummaryMoney(quote.facility!.buildCost),
  );
  expect(catalogue()).not.toHaveTextContent("Before site costs");
  fireEvent.click(review);
  expect(
    within(surface()).getByRole("heading", { name: "75MW Solar" }),
  ).toBeVisible();
  inspect(tiles.plains);
  expect(screen.getByTestId(`tile-${tiles.forest}`)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  inspect(tiles.forest);
  expect(surface()).toHaveTextContent(
    formatPurchasePrice(quote.facility!.buildCost),
  );
  expect(within(surface()).getByRole("button", { name: "Cash" })).toBeEnabled();
});

it("keeps storage on the selected forest when switching tabs", async () => {
  const { game, tiles } = coopBoardGame(["forest", "plains"]);
  show(game);
  inspect(tiles.forest);
  await openProjectPlanner(
    within(surface()).getByRole("button", { name: "Build here" }),
  );
  const build = within(catalogue());
  fireEvent.click(build.getByRole("tab", { name: "Storage" }));
  expect(catalogue()).not.toHaveTextContent("Before site costs");
  fireEvent.click(
    build.getByRole("button", { name: "Review purchase of Lithium Battery" }),
  );
  expect(within(surface()).getByRole("button", { name: "Cash" })).toBeEnabled();
});

it("explains an unowned tile instead of offering a disabled connection", () => {
  const game = ready();
  const blocked = regionalMapViews(game).find(
    (view) =>
      !view.owned &&
      !view.ownerKey &&
      !view.connectable &&
      !view.acquisitionId &&
      unavailableMapConnectionReason(game, view),
  );
  expect(blocked).toBeDefined();
  const reason = unavailableMapConnectionReason(game, blocked!)!;
  const key = mockTerritoryMapTileKey(blocked!.tile);
  show(game, undefined, 1, key);
  fireEvent.click(screen.getByRole("button", { name: `Inspect ${key}` }));
  expect(surface()).toHaveTextContent(reason);
  expect(
    within(surface()).queryByRole("button", { name: /Connect/ }),
  ).not.toBeInTheDocument();
});

it("shows a town's plant capacity without a vacant site limit", () => {
  const game = ready();
  const [id] = [...regionalCompetitorSites(game)].find(
    ([, site]) => site.assetId === "scenario-116-vergennes-peaker",
  )!;
  show(game, undefined, 1, id);
  inspect(id);
  expect(surface()).toHaveTextContent("Capacity55MW");
  expect(surface()).not.toHaveTextContent("Site limit");
});

it("starts construction along the inspected route and keeps building locked", () => {
  setControllerInput();
  const game = ready();
  // Rivers and single lakes carry wires but are not building sites.
  const tile = regionalMapViews(game).find(
    ({ tile, route }) =>
      route?.tileIds.length === 3 &&
      tile.terrain !== "river" &&
      tile.terrain !== "lake",
  )!.tile;
  mockFarSites.add(tile.id);
  const quote = regionalConnectionQuote(game, tile.id)!;
  const before = currentTick(game)!.cash;
  const { store } = show(game);
  inspect(tile.id);
  expect(surface()).not.toHaveTextContent("Cash after connection");
  const buy = within(surface()).getByRole("button", { name: /^Connect \(/ });
  act(() => buy.focus());
  fireEvent.click(buy);
  expect(currentTick(store.getState().game)!.cash).toBe(before - quote.price);
  expect(ownsRegionalTile(store.getState().game, tile.id)).toBe(true);
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(quote.buildMonths).toBe(2);
  expect(surface()).toHaveTextContent(
    "Connection under construction · Connects Mar 2005",
  );
  expect(
    within(surface()).queryByRole("button", { name: "Build here" }),
  ).not.toBeInTheDocument();
  expect(
    within(surface()).getByRole("button", { name: "Close tile" }),
  ).toHaveFocus();
  expect(store.getState().game.regionalConnections).toEqual(
    quote.purchases.map((step) => ({ ...step, minute: game.date.minute })),
  );
});

it("says how many tiles a one-click Connect buys", () => {
  const game = ready();
  const view = regionalMapViews(game).find(
    ({ tile, route }) => route?.tileIds.length === 3 && !tile.city,
  )!;
  mockFarSites.add(view.tile.id);
  show(game);
  fireEvent.contextMenu(
    screen.getByRole("button", { name: `Inspect ${view.tile.id}` }),
  );
  expect(
    screen.getByRole("menuitem", { name: /^Connect \(/ }),
  ).toHaveTextContent("3 tiles");
});

it("states no wait for a route bought with the starting grid", () => {
  loadSimData("SF");
  const game = createWorld(
    LEGACY_DAM_TEST_SPEC,
    coopSeats(4),
    "starting-route",
    "opening",
  ).grids[0];
  expect(game.multiplayer?.buildingStartingGrid).toBe(true);
  const view = multiplayerTerritory
    .multiplayerTerritoryViews(game)
    .find(
      ({ tile, route }) =>
        route?.tileIds.length === 2 && tile.terrain === "plains",
    )!;
  mockFarSites.add(view.tile.id);
  show(game);
  inspect(view.tile.id);
  expect(surface()).toHaveTextContent("2 tiles");
  expect(surface()).not.toHaveTextContent("Instant to connect");
});

it("keeps unaffordable tiles inspectable without spending", () => {
  const game = ready();
  const tile = connectableTiles(game)[0];
  currentTick(game)!.cash = 1;
  const { store } = show(game);
  inspect(tile.id);
  expect(
    within(surface()).getByRole("button", { name: /^Connect \(/ }),
  ).toBeDisabled();
  expect(within(surface()).getByRole("status")).toHaveTextContent(
    "more cash needed",
  );
  expect(store.getState().game.regionalConnections).toBeUndefined();
});

it("acquires a town its land borders and shows it as customers rather than a build destination", async () => {
  const game = borderingGame(["vergennes-electric"], { seed: 188 });
  const target = townTile(game, "vergennes-electric");
  const offer = acquisitionQuote(game, "vergennes-electric")!;
  expect(offer).toBeDefined();
  const { onAcquire, store } = show(game);
  onAcquire.mockImplementation((payload) => {
    store.dispatch(acquireUtility(payload));
    return true;
  });
  inspect(target);
  fireEvent.click(
    within(surface()).getByRole("button", {
      name: `Acquire (${formatPurchasePrice(offer.equityPrice)})`,
    }),
  );
  const review = screen.getByRole("dialog", { name: /^Acquire Vergennes/ });
  expect(
    within(review).queryByText("Sites transferred"),
  ).not.toBeInTheDocument();
  expect(
    within(within(review).getByLabelText("Operating plants")).getByText(
      "Natural Gas Peaker",
    ),
  ).toBeVisible();
  fireEvent.click(within(review).getByText("Financing breakdown"));
  expect(
    within(review).getByLabelText("Financing breakdown"),
  ).toHaveTextContent(
    `Purchase price${formatPurchasePrice(offer.equityPrice)}`,
  );
  expect(ownsRegionalTile(store.getState().game, target)).toBe(false);
  fireEvent.click(within(review).getByRole("button", { name: "Pay cash" }));
  await waitFor(() => expect(review).not.toBeInTheDocument());
  expect(
    screen.queryByRole("dialog", { name: "Acquisition unavailable" }),
  ).not.toBeInTheDocument();
  expect(store.getState().game.utilityExpansion!.acquisitions).toMatchObject([
    { targetId: "vergennes-electric" },
  ]);
  expect(surface()).toHaveTextContent("Customers transferred");
  expect(
    within(surface()).queryByRole("tab", { name: "Generators" }),
  ).not.toBeInTheDocument();
});

it("shows the same grown customer count before and after a delayed utility acquisition", () => {
  const game = borderingGame(["ridge-electric"], { seed: 188, cash: 1e12 });
  game.date.minute += 5 * 365 * 24 * 60;
  game.date.monthsElapsed += 60;
  game.date.year += 5;
  currentTick(game)!.cash = 1e12;
  const quote = acquisitionQuote(game, "ridge-electric")!;
  const app = show(game);
  inspect(townTile(game, "ridge-electric"));
  expect(
    within(surface()).getByText("Customers", { exact: true }),
  ).toBeVisible();
  expect(surface()).toHaveTextContent(formatCount(quote.customers, 2));
  act(() =>
    app.store.dispatch(
      acquireUtility({
        targetId: quote.targetId,
        financed: false,
        quoteKey: quote.quoteKey,
      }),
    ),
  );
  expect(surface()).toHaveTextContent("Customers transferred");
  expect(surface()).toHaveTextContent(formatCount(quote.customers, 2));
});

it("keeps fleet controls reachable after buying a utility", () => {
  const game = borderingGame(["ridge-electric"], { seed: 188 });
  const quote = acquisitionQuote(game, "ridge-electric")!;
  expect(
    transferUtility(game, {
      targetId: "ridge-electric",
      financed: false,
      quoteKey: quote.quoteKey,
    }),
  ).toBe(true);
  const { id, plant } = plantTile(
    game,
    ({ startingAssetId }) => startingAssetId === "scenario-116-ridge-gas-cc",
  );
  show(game);
  inspect(id);
  expect(
    within(surface()).getByRole("button", { name: `Pause ${plant.name}` }),
  ).toBeEnabled();
});

it("replaces tile inspection with a dock panel, without resurrecting the old inspector", () => {
  const app = show();
  inspect(HOME);
  expect(surface()).toBeVisible();
  expect(app.onInspect).toHaveBeenCalledTimes(1);
  app.showPanel(true);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: `Inspect ${HOME}` }),
  ).toHaveAttribute("aria-pressed", "false");
  app.showPanel(false);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  inspect(HOME);
  expect(surface()).toBeVisible();
  expect(app.onInspect).toHaveBeenCalledTimes(2);
});

it("deselects the current tile when a page opens from the nav bar", () => {
  const app = show();
  inspect(HOME);
  expect(surface()).toBeVisible();
  app.setOpenPanels(["FLEET"]);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: `Inspect ${HOME}` }),
  ).toHaveAttribute("aria-pressed", "false");
});

it("keeps the selected tile when closing one of several already-open pages", () => {
  const app = show();
  app.setOpenPanels(["FLEET", "AGREEMENTS"]);
  inspect(HOME);
  expect(surface()).toBeVisible();
  // Closing the front page reveals another already-open page; no new page opened,
  // so the selection survives.
  app.setOpenPanels(["FLEET"]);
  expect(surface()).toBeVisible();
});

it.each([undefined, 1280])(
  "keeps the confirmed project locked when Build is activated during a host build (%s)",
  async (width) => {
    const game = ready();
    game.multiplayer = { seat: "0" };
    const [site, other] = buildSites(game);
    const { store, requestProject, showPanel } = show(game, width);
    const commands: Command[] = [];
    registerMultiplayerRuntime({
      submit: async (command) => {
        commands.push(command);
      },
      command: jest.fn(),
      activity: jest.fn(),
      leave: async () => undefined,
    });
    await openProjectPlanner(buildNavigation());
    await openProjectPlanner(
      screen.getByLabelText(
        width ? "Choose sites for Wind" : "Select site for Wind",
        { selector: "button" },
      ),
    );
    inspect(site.id);
    fireEvent.click(within(surface()).getByRole("button", { name: "Cash" }));
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(buildNavigation());
    requestProject();
    inspect(other.id);
    fireEvent.keyDown(surface(), { key: "Escape" });
    showPanel(true);
    expect(within(surface()).getByText("Starting construction…")).toBeVisible();
    expect(
      within(surface()).getByRole("button", { name: "Cash" }),
    ).toBeDisabled();
    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "20MW Wind" })).toBeVisible();
    expect(commands).toHaveLength(1);
    expect(store.getState().game.facilities).toHaveLength(
      game.facilities.length,
    );
    const command = commands[0];
    if (command.kind !== "action" || command.name !== "buildFacility")
      throw new Error("Expected a construction command");
    act(() => {
      showPanel(false);
      store.dispatch(
        buildFacility(command.payload as Parameters<typeof buildFacility>[0]),
      );
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(
      store.getState().game.facilities.find(({ tileId }) => tileId === site.id),
    ).toMatchObject({ name: "Wind" });
    expect(commands).toHaveLength(1);
  },
);

it("shows why an unavailable map technology cannot pick a site", async () => {
  const game = ready();
  currentTick(game)!.cash = 0;
  const { store } = show(game);
  await openProjectPlanner(screen.getByRole("button", { name: "Build" }));
  const pick = within(catalogue()).getByRole("button", {
    name: "Select site for Geothermal",
  });
  expect(pick).toBeDisabled();
  const card = within(catalogue())
    .getAllByRole("listitem")
    .find((item) => within(item).queryByText("Geothermal"));
  expect(card).not.toHaveTextContent("Build cost");
  expect(pick).toHaveAccessibleDescription("No sites available");
  expect(store.getState().game.regionalConnections).toBeUndefined();
  expect(currentTick(store.getState().game)!.cash).toBe(0);
});

it.each([
  {
    scenarioId: 5,
    seed: 249006,
    step: "forecasting.setPower",
    control: /^Generators:/,
    before: "Generators: 40MW",
    after: "Generators: 50MW",
    action: tutorialGeneratorPowerChanged(50e6),
  },
  {
    scenarioId: 2,
    seed: 249003,
    step: "storage.setEnergy",
    control: /^Storage:/,
    before: "Storage: 100MWh",
    after: "Storage: 200MWh",
    action: tutorialStorageEnergyChanged(200e6),
  },
])(
  "commits wheel sizing for $step after hovering Hydro",
  ({ scenarioId, seed, step, control, before, after, action }) => {
    jest.useFakeTimers();
    try {
      const game = createGame({ scenarioId, seed });
      const tutorialStep = getScenario(scenarioId)!.tutorialSteps!.findIndex(
        ({ id }) => id === step,
      );
      const { dispatch } = show({ ...game, inGame: true, tutorialStep }, 1280);
      const size = screen.getByRole("button", { name: control });
      const increase = () => fireEvent.wheel(size, { deltaY: -100 });
      fireEvent.mouseEnter(size);
      if (scenarioId === 5) {
        increase();
        increase();
      }
      expect(size).toHaveAccessibleName(before);
      increase();
      expect(size).toHaveAccessibleName(after);
      fireEvent.mouseEnter(
        screen.getByRole("button", { name: "Choose sites for Hydro" }),
      );
      expect(screen.getByLabelText("Hydro technology preview")).toBeVisible();
      expect(dispatch).not.toHaveBeenCalledWith(action);
      act(() => jest.advanceTimersByTime(200));
      expect(dispatch).toHaveBeenCalledWith(action);
    } finally {
      jest.useRealTimers();
    }
  },
);

it("returns focus to Build when deselecting a technology closes the rail", async () => {
  show(ready(), 1280);
  const build = screen.getByRole("button", { name: "Build" });
  await openProjectPlanner(build);
  const wind = screen.getByRole("button", { name: "Choose sites for Wind" });
  await openProjectPlanner(wind);
  expect(wind).toHaveAttribute("aria-pressed", "true");
  act(() => wind.focus());
  await userEvent.keyboard("{Enter}");
  expect(wind).not.toBeInTheDocument();
  expect(build).toHaveFocus();
});

it("focuses the rail for each inspection without stealing focus on Build reopen", async () => {
  const game = ready();
  show(game, 1280);
  const inspectSite = () => {
    inspect(freeTile(game).id);
    expect(
      screen.getByRole("complementary", { name: "Build facilities" }),
    ).toHaveFocus();
  };
  inspectSite();
  fireEvent.click(
    within(surface()).getByRole("button", { name: "Close tile" }),
  );
  expect(
    screen.queryByRole("complementary", { name: "Build facilities" }),
  ).toBeNull();
  await openProjectPlanner(screen.getByRole("button", { name: "Build" }));
  expect(
    within(catalogue()).getByRole("heading", { name: "Build" }),
  ).toHaveFocus();
  fireEvent.click(
    within(catalogue()).getByRole("button", { name: "Close Build" }),
  );
  inspectSite();
});

// Locate the toolbar controls before computing accessible names. A role
// search would compute the name of every technology and map button.
function buildNavigation() {
  const build = screen.getByText("Build", { selector: "#buildNav" });
  expect(build).toHaveRole("button");
  expect(build).toHaveAccessibleName("Build");
  expect(isInaccessible(build)).toBe(false);
  return build;
}

it("pins the rail across project dismissal and lets a keyboard player unpin it", async () => {
  show(ready(), 1280);
  const build = buildNavigation();
  await openProjectPlanner(build);
  const pin = labelledButton(catalogue(), "Pin Build");
  pin.focus();
  await userEvent.keyboard("{Enter}");
  expect(pin).toHaveAttribute("aria-pressed", "true");
  expect(localStorage.getItem("buildRailPinned")).toBe("true");
  fireEvent.click(labelledButton(catalogue(), "Close Build"));
  const rail = screen.getByRole("complementary", { name: "Build facilities" });
  expect(rail).toBeVisible();
  expect(within(rail).queryByRole("button", { name: /pin/i })).toBeNull();
  await openProjectPlanner(build);
  const pinned = labelledButton(catalogue(), "Pin Build");
  expect(pinned).toHaveAttribute("aria-pressed", "true");
  pinned.focus();
  await userEvent.keyboard("{Enter}");
  fireEvent.click(labelledButton(catalogue(), "Close Build"));
  expect(rail).not.toBeInTheDocument();
  expect(buildNavigation()).toHaveFocus();
  expect(localStorage.getItem("buildRailPinned")).toBe("false");
});

it("uses the contextual desktop rail for Build and owned empty tiles, preselecting that site without spending", async () => {
  const game = ready();
  const { store } = show(game, 1280);
  const rail = () =>
    screen.queryByRole("complementary", { name: "Build facilities" });
  expect(rail()).toBeNull();
  const build = buildNavigation();
  await openProjectPlanner(build);
  expect(catalogue()).toBeVisible();
  expect(rail()).toBeVisible();
  fireEvent.click(labelledButton(catalogue(), "Close Build"));
  expect(rail()).toBeNull();
  const id = freeTile(game).id;
  inspect(id);
  const inspector = surface();
  expect(
    within(inspector).queryByRole("tab", { name: "Generators" }),
  ).not.toBeInTheDocument();
  const wind = labelledButton(rail()!, "Choose sites for Wind");
  await openProjectPlanner(wind);
  expect(wind).toHaveAttribute("aria-pressed", "true");
  expect(within(surface()).getByRole("button", { name: "Cash" })).toBeEnabled();
  expect(inspectButton(id)).toHaveAttribute("aria-pressed", "true");
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  fireEvent.click(wind);
  expect(wind).toHaveAttribute("aria-pressed", "false");
  expect(surface()).toBe(inspector);
  expect(inspectButton(id)).toHaveAttribute("aria-pressed", "true");
  await openProjectPlanner(wind);
  expect(wind).toHaveAttribute("aria-pressed", "true");
  expect(store.getState().game.facilities).toHaveLength(game.facilities.length);
  expect(currentTick(store.getState().game)!.cash).toBe(1e9);
});

it.each(["Escape", "Cancel", "map focus redirect"])(
  "leaves focus on the appropriate surface when %s closes a tile project",
  async (action) => {
    const game = ready();
    const { store } = show(game, 1280, 1, undefined, true);
    inspect(freeTile(game).id);
    const heading = within(surface()).getByRole("heading", { level: 3 });
    const rail = screen.getByRole("complementary", {
      name: "Build facilities",
    });
    expect(rail).toHaveFocus();
    await openProjectPlanner(
      within(rail).getByRole("button", { name: "Choose sites for Wind" }),
    );
    const project = screen.getByRole("dialog", { name: /^\S+W Wind$/ });
    expect(
      within(project).getByRole("heading", { level: 2, name: /^\S+W Wind$/ }),
    ).toHaveFocus();
    expect(within(project).getByRole("button", { name: "Cash" })).toBeEnabled();
    const cancel = within(project).getByRole("button", { name: "Cancel" });
    if (action === "Escape") fireEvent.keyDown(cancel, { key: "Escape" });
    else if (action === "Cancel") fireEvent.click(cancel);
    else act(() => store.dispatch(setMapFocus({ tileId: freeTile(game).id })));
    expect(project).not.toBeInTheDocument();
    expect(action === "map focus redirect" ? rail : heading).toHaveFocus();
  },
);

it("returns focus to the rail when a project was dropped on a different tile", async () => {
  const game = ready();
  const [site, other] = buildSites(game);
  show(game, 1280, 1, undefined, true);
  inspect(site.id);
  const rail = screen.getByRole("complementary", { name: "Build facilities" });
  expect(rail).toHaveFocus();
  const wind = within(rail).getByRole("button", {
    name: "Choose sites for Wind",
  });
  const dropTarget = screen.getByRole("button", {
    name: `Inspect ${other.id}`,
  });
  fireEvent.dragStart(wind, { dataTransfer: { setData: jest.fn() } });
  fireEvent.drop(dropTarget);
  await act(async () => Promise.resolve());
  const project = screen.getByRole("dialog", { name: /^\S+W Wind$/ });
  expect(dropTarget).toHaveAttribute("aria-pressed", "true");
  fireEvent.keyDown(within(project).getByRole("button", { name: "Cancel" }), {
    key: "Escape",
  });
  expect(project).not.toBeInTheDocument();
  expect(rail).toHaveFocus();
});

it.each([
  [899, 1],
  [1280, 1.5],
  [390, 1],
  [360, 1],
])(
  "retains the catalogue below 900 effective pixels (%s px at %s scale)",
  async (width, scale) => {
    show(ready(), width, scale);
    expect(
      screen.queryByRole("complementary", { name: "Build facilities" }),
    ).not.toBeInTheDocument();
    await openProjectPlanner(screen.getByRole("button", { name: "Build" }));
    expect(
      within(catalogue()).getByRole("slider", { name: "Generator capacity" }),
    ).toBeInTheDocument();
  },
);

function pendingRailBuild() {
  const game = ready();
  game.date.year = 2025;
  game.startingYear = 2025;
  game.multiplayer = { seat: "0" };
  const [site, other] = buildSites(game);
  localStorage.setItem("buildRailPinned", "true");
  const { store } = show(game, 1280);
  let finishBuild: () => void = () => undefined;
  const pending = new Promise<void>((resolve) => {
    finishBuild = resolve;
  });
  const commands: Command[] = [];
  registerMultiplayerRuntime({
    submit: async (command) => {
      commands.push(command);
      await pending;
      if (command.kind === "action" && command.name === "buildFacility")
        store.dispatch(
          buildFacility(command.payload as Parameters<typeof buildFacility>[0]),
        );
    },
    command: jest.fn(),
    activity: jest.fn(),
    leave: async () => undefined,
  });
  const rail = screen.getByRole("complementary", { name: "Build facilities" });
  return { store, rail, site, other, commands, finishBuild };
}

async function acceptRailPurchase(unpin: boolean) {
  const { store, rail, site, commands, finishBuild } = pendingRailBuild();
  const build = buildNavigation();
  await openProjectPlanner(
    within(rail).getByRole("button", { name: "Choose sites for Wind" }),
  );
  inspect(site.id);
  await userEvent.click(
    within(surface()).getByRole("button", { name: "Loan" }),
  );
  expect(commands).toHaveLength(1);
  if (unpin) {
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Pin Build",
        pressed: true,
      }),
    );
    expect(rail).toBeVisible();
  }
  await act(async () => finishBuild());
  expect(
    store.getState().game.facilities.find(({ tileId }) => tileId === site.id),
  ).toMatchObject({ name: "Wind" });
  return { build, rail };
}

it("restores focus to Build after the host accepts a rail purchase", async () => {
  const { build, rail } = await acceptRailPurchase(true);
  expect(rail).not.toBeInTheDocument();
  expect(build).toHaveFocus();
});

it("restores focus to rail after the host accepts a rail purchase", async () => {
  const { rail } = await acceptRailPurchase(false);
  expect(rail).toHaveFocus();
});

it("keeps a candidate and canonical quote when generator upgrades change, then locks editing during host build", async () => {
  const { store, rail, site, other, commands, finishBuild } =
    pendingRailBuild();
  await openProjectPlanner(
    within(rail).getByRole("button", { name: "Choose sites for Solar" }),
  );
  inspect(site.id);
  const option = within(surface()).getByRole("checkbox", { name: /trackers/i });
  const selected = inspectButton(site.id);
  expect(selected).toHaveAttribute("aria-pressed", "true");
  expect(option).not.toBeChecked();
  fireEvent.click(option);
  expect(option).toBeChecked();
  expect(selected).toHaveAttribute("aria-pressed", "true");
  const cash = within(surface()).getByRole("button", { name: "Cash" });
  expect(cash).toBeEnabled();
  fireEvent.click(cash);
  expect(option).toBeDisabled();
  fireEvent.click(option);
  inspect(other.id);
  fireEvent.click(
    within(rail).getByRole("button", { name: "Choose sites for Wind" }),
  );
  expect(selected).toHaveAttribute("aria-pressed", "true");
  expect(option).toBeChecked();
  expect(commands).toHaveLength(1);
  await act(async () => finishBuild());
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(
    store.getState().game.facilities.find(({ tileId }) => tileId === site.id),
  ).toMatchObject({ name: "Solar" });
});

it.each(["planner heading", "map site"])(
  "leaves focus on the %s once the planner has loaded",
  async (left) => {
    const game = ready();
    localStorage.setItem("buildRailPinned", "true");
    show(game, 1280);
    fireEvent.click(
      screen.getByRole("button", { name: "Choose sites for Solar" }),
    );
    expect(surface()).toHaveTextContent("Loading project planner");
    const heading = () => within(surface()).getByRole("heading");
    expect(heading()).toHaveFocus();
    const site = screen.getByRole("button", {
      name: `Inspect ${freeTile(game).id}`,
    });
    if (left === "map site") act(() => site.focus());
    await act(async () => Promise.resolve());
    expect(surface()).not.toHaveTextContent("Loading project planner");
    expect(left === "map site" ? site : heading()).toHaveFocus();
  },
);

it("ignores an operating plant while a highlighted site is still required", async () => {
  const game = ready();
  const { id, plant } = plantTile(
    game,
    ({ yearsToBuildLeft }) => yearsToBuildLeft <= 0,
  );
  expect(plant).toBeDefined();
  localStorage.setItem("buildRailPinned", "true");
  show(game, 1280);
  await openProjectPlanner(
    screen.getByRole("button", { name: "Choose sites for Solar" }),
  );
  expect(
    within(surface()).getByText("Choose a highlighted site."),
  ).toBeVisible();
  inspect(id);
  expect(
    within(surface()).getByText("Choose a highlighted site."),
  ).toBeVisible();
  expect(
    within(surface()).queryByText(/unavailable at this site/i),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: `Inspect ${id}` })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});

it("allows a generator upgrade in the phone site review", async () => {
  const game = ready();
  game.date.year = 2025;
  game.startingYear = 2025;
  show(game, 390);
  await openProjectPlanner(screen.getByRole("button", { name: "Build" }));
  fireEvent.click(
    within(catalogue()).getByLabelText("Select site for Solar", {
      selector: "button",
    }),
  );
  inspect(freeTile(game).id);
  const review = within(surface());
  const trackers = review.getByRole("checkbox", { name: /trackers/i });
  expect(trackers).not.toBeChecked();
  fireEvent.click(trackers);
  expect(trackers).toBeChecked();
  expect(review.getByRole("button", { name: "Cash" })).toBeEnabled();
  expect(
    screen.getByRole("button", { name: `Inspect ${freeTile(game).id}` }),
  ).toHaveAttribute("aria-pressed", "true");
});

it("retains an inspected site when its oversized rail preview chooses the technology maximum", async () => {
  const game = ready();
  currentTick(game)!.cash = 1e12;
  const siteId = freeTile(game).id;
  const maximum = GENERATORS(game, 800e6, [], []).find(
    ({ name }) => name === "Biomass",
  )!.maxPeakW;
  expect(maximum).toBeLessThan(800e6);
  const { store } = show(game, 1280);
  inspect(siteId);
  fireEvent.click(screen.getByRole("button", { name: /Generators:/ }));
  fireEvent.change(screen.getByRole("slider", { name: "Generator capacity" }), {
    target: { value: wToSliderTick(800e6) },
  });
  fireEvent.keyDown(
    screen.getByRole("slider", { name: "Generator capacity" }),
    { key: "Escape" },
  );
  fireEvent.mouseEnter(
    screen.getByRole("button", { name: "Choose sites for Biomass" }),
  );
  await openProjectPlanner(
    within(screen.getByLabelText("Biomass technology preview")).getByRole(
      "button",
      { name: /^Use max size/ },
    ),
  );
  expect(screen.getByRole("button", { name: "Cash" })).toBeEnabled();
  expect(
    screen.getByRole("heading", { name: `${formatWatts(maximum)} Biomass` }),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: `Inspect ${siteId}` }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(currentTick(store.getState().game)!.cash).toBe(1e12);
  expect(store.getState().game.facilities).toHaveLength(game.facilities.length);
});

it.each([360, 900])(
  "reviews a combined purchase on the inspected tile at %i px",
  async (width) => {
    const game = ready();
    const site = connectableHills(game);
    const { store } = show(game, width);
    inspect(site);
    await openProjectPlanner(
      within(surface()).getByRole("button", { name: "Connect & build" }),
    );
    const review = within(catalogue()).getByRole("button", {
      name: "Review purchase of Wind",
    });
    expect(review).toBeEnabled();
    fireEvent.click(review);
    expect(
      within(surface()).getByRole("heading", {
        name: /MW Wind \+ Connection$/,
      }),
    ).toBeVisible();
    expect(
      within(surface()).getByRole("button", { name: "Cash" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: `Inspect ${site}` }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(store.getState().game.regionalConnections).toBeUndefined();
  },
);

it("clears a rejected connection after Connect & build succeeds on the same tile", async () => {
  const game = ready();
  const site = connectableHills(game);
  const { store, dispatch } = show(game, 900);
  inspect(site);
  dispatch.mockImplementationOnce(() => {
    throw new Error("Connection rejected");
  });
  fireEvent.click(
    within(surface()).getByRole("button", { name: /^Connect \(/ }),
  );
  expect(await within(surface()).findByRole("alert")).toHaveTextContent(
    "Connection rejected",
  );
  expect(ownsRegionalTile(store.getState().game, site)).toBe(false);

  await openProjectPlanner(
    within(surface()).getByRole("button", { name: "Connect & build" }),
  );
  fireEvent.click(
    within(catalogue()).getByRole("button", {
      name: "Review purchase of Wind",
    }),
  );
  fireEvent.click(within(surface()).getByRole("button", { name: "Cash" }));
  await waitFor(() =>
    expect(surface()).toHaveTextContent("Under construction"),
  );
  expect(ownsRegionalTile(store.getState().game, site)).toBe(true);
  expect(store.getState().game.facilities).toContainEqual(
    expect.objectContaining({ name: "Wind", tileId: site }),
  );
  expect(inspectButton(site)).toHaveAttribute("aria-pressed", "true");
  expect(within(surface()).queryByRole("alert")).not.toBeInTheDocument();
});

it("offers no project on a tile while its connection is being built", async () => {
  const game = ready();
  const site = connectableHills(game);
  localStorage.setItem("buildRailPinned", "true");
  const { store } = show(game, 1280);
  inspect(site);
  fireEvent.click(
    within(surface()).getByRole("button", { name: /^Connect \(/ }),
  );
  expect(ownsRegionalTile(store.getState().game, site)).toBe(true);
  const inspector = within(surface());
  expect(inspector.getByRole("status")).toHaveTextContent(
    /^Connection under construction · Connects /,
  );
  expect(
    inspector.queryByRole("button", { name: "Build here" }),
  ).not.toBeInTheDocument();
  expect(
    inspector.queryByRole("tab", { name: "Generators" }),
  ).not.toBeInTheDocument();
  await openProjectPlanner(
    screen.getByRole("button", { name: "Choose sites for Wind" }),
  );
  expect(
    within(surface()).getByText("Choose a highlighted site."),
  ).toBeVisible();
  expect(
    within(surface()).queryByRole("button", { name: "Cash" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: `Inspect ${site}` }),
  ).toHaveAttribute("aria-pressed", "false");
});

it("takes facility actions from the map and confirms a sale of the same facility", () => {
  const game = ready();
  const { id, plant: facility } = plantTile(
    game,
    (item) =>
      !item.saleRestricted && !item.paused && item.yearsToBuildLeft <= 0,
  );
  const { facilityActions } = show(game);
  const tile = screen.getByRole("button", { name: `Inspect ${id}` });
  fireEvent.contextMenu(tile);
  let menu = screen.getByRole("menu", { name: "Tile actions" });
  fireEvent.click(within(menu).getByRole("menuitem", { name: "Pause" }));
  expect(facilityActions.onTogglePause).toHaveBeenCalledWith(facility.id);
  expect(facilityActions.onSell).not.toHaveBeenCalled();

  fireEvent.contextMenu(tile);
  menu = screen.getByRole("menu", { name: "Tile actions" });
  fireEvent.click(within(menu).getByRole("menuitem", { name: "Sell" }));
  const confirmation = screen.getByRole("dialog", { name: /^Sell:/ });
  expect(facilityActions.onSell).not.toHaveBeenCalled();
  fireEvent.click(within(confirmation).getByRole("button", { name: "Sell" }));
  expect(facilityActions.onSell).toHaveBeenCalledWith(facility.id);
});

it("keeps inspection available through primary activation", async () => {
  const game = ready();
  show(game);
  const tile = screen.getByRole("button", {
    name: `Inspect ${connectableHills(game)}`,
  });
  act(() => tile.focus());
  fireEvent.contextMenu(tile);
  const actions = within(screen.getByRole("menu", { name: "Tile actions" }));
  expect(actions.getByRole("menuitem", { name: /^Connect/ })).toBeVisible();
  expect(
    actions.queryByRole("menuitem", { name: "Inspect" }),
  ).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  setControllerInput();
  fireEvent.click(tile);
  expect(await screen.findByRole("heading", { name: "Hills" })).toHaveAttribute(
    "tabindex",
    "-1",
  );
  expect(
    within(surface()).getByRole("button", { name: /^Connect \(/ }),
  ).toHaveFocus();
});

function openConnectMenu(game: GameType, tileId: TerritoryTileId) {
  const { store } = show(game);
  const tile = screen.getByRole("button", { name: `Inspect ${tileId}` });
  act(() => tile.focus());
  fireEvent.contextMenu(tile);
  const menu = screen.getByRole("menu", { name: "Tile actions" });
  const connect = within(menu).getByRole("menuitem", { name: /^Connect/ });
  return { store, menu, connect };
}

it("lets keyboard players read the Connect shortfall without activating it", async () => {
  const game = ready();
  const tileId = connectableHills(game);
  currentTick(game)!.cash = 1;
  const { store, menu, connect } = openConnectMenu(game, tileId);
  await userEvent.keyboard("{ArrowDown}");
  expect(connect).toHaveFocus();
  expect(connect).toHaveAttribute("aria-disabled", "true");
  expect(connect).toHaveAccessibleName(/more cash needed/);
  await userEvent.keyboard("{Enter}[Space]");
  expect(menu).toBeVisible();
  expect(ownsRegionalTile(store.getState().game, tileId)).toBe(false);
  expect(currentTick(store.getState().game)!.cash).toBe(1);
});

it("connects an affordable tile from the keyboard", async () => {
  const game = ready();
  const tileId = connectableHills(game);
  currentTick(game)!.cash = regionalConnectionQuote(game, tileId)!.price;
  const { store, connect } = openConnectMenu(game, tileId);
  await userEvent.keyboard("{ArrowDown}");
  expect(connect).toHaveFocus();
  expect(connect).not.toHaveAttribute("aria-disabled", "true");
  expect(connect).not.toHaveAccessibleName(/more cash needed/);
  await userEvent.keyboard("{Enter}");
  await waitFor(() =>
    expect(ownsRegionalTile(store.getState().game, tileId)).toBe(true),
  );
});

it("opens the capacity upgrade directly from the tile actions", async () => {
  const game = ready();
  const { id } = plantTile(game, ({ name }) => name === "Wind");
  show(game);
  fireEvent.contextMenu(screen.getByRole("button", { name: `Inspect ${id}` }));
  const menu = screen.getByRole("menu", { name: "Tile actions" });
  fireEvent.click(
    within(menu).getByRole("menuitem", {
      name: "Upgrade",
    }),
  );
  expect(
    await screen.findByRole("dialog", { name: "Upgrade Wind capacity?" }),
  ).toBeVisible();
});

const buildRail = () =>
  within(screen.getByRole("complementary", { name: "Build facilities" }));

function setGeneratorCapacity(tick: number) {
  fireEvent.click(buildRail().getByRole("button", { name: /Generators:/ }));
  const slider = buildRail().getByRole("slider", {
    name: "Generator capacity",
  });
  fireEvent.change(slider, {
    target: { value: String(tick) },
  });
  fireEvent.keyDown(slider, { key: "Escape" });
}

it("sizes an oversized Hydro project to the largest site and restores the previous generator tick", async () => {
  const game = createGame({ scenarioId: 103, seed: 123 });
  currentTick(game)!.cash = 1e9;
  const cap = getHydroAvailability(game, 8e9).largest!.maxPeakW;
  const tick = wToSliderTick(8e9);
  localStorage.setItem("buildRailPinned", "true");
  show(game, 1280);
  setGeneratorCapacity(tick);
  const hydro = buildRail().getByRole("button", {
    name: "Choose sites for Hydro",
  });
  expect(hydro).toHaveAttribute("aria-disabled", "false");
  fireEvent.mouseEnter(hydro);
  const preview = screen.getByLabelText("Hydro technology preview");
  expect(preview).toHaveTextContent(
    `0 hydro sites fit · largest ${formatWatts(cap, 6)}`,
  );
  expect(preview).not.toHaveTextContent(
    /Not available here yet|Not enough cash/,
  );
  expect(
    within(preview).queryByRole("button", { name: /^Show .* on map$/i }),
  ).not.toBeInTheDocument();
  await openProjectPlanner(
    buildRail().getByRole("button", { name: "Choose sites for Hydro" }),
  );
  fireEvent.click(buildRail().getByRole("button", { name: /Generators:/ }));
  fireEvent.keyDown(
    screen.getByRole("slider", { name: "Generator capacity" }),
    { key: "End" },
  );
  await act(async () => Promise.resolve());
  expect(
    within(surface()).getByRole("heading", {
      name: `${formatWatts(cap)} Hydro`,
    }),
  ).toBeVisible();
  inspect(
    regionalMapViews(game).find(
      (view) => view.tile.hydroSiteId === "racine-us",
    )!.tile.id,
  );
  expect(within(surface()).getByRole("button", { name: "Cash" })).toBeEnabled();
  fireEvent.click(
    buildRail().getByRole("button", { name: "Choose sites for Hydro" }),
  );
  fireEvent.mouseEnter(
    buildRail().getByRole("button", { name: "Choose sites for Coal" }),
  );
  fireEvent.click(buildRail().getByRole("button", { name: /Generators:/ }));
  const slider = screen.getByRole("slider", { name: "Generator capacity" });
  expect(slider).toHaveAttribute("max", String(tick));
  expect(slider).toHaveValue(String(tick));
});

it("switches a Hydro review directly to owned water with an inherited dam", async () => {
  loadSimData("SF");
  const game = createWorld(
    LEGACY_DAM_TEST_SPEC,
    coopSeats(4),
    "hydro-placement",
    "opening",
  ).grids[0];
  const water = "frontier:-1:-1";
  const other = "frontier:-3:-3";
  mockFarSites.add(other);
  const readViews = multiplayerTerritory.multiplayerTerritoryViews;
  const inherited = readViews(game).find(({ tile }) => tile.id === water)!;
  expect(inherited).toMatchObject({
    owned: true,
    tile: { inheritedDam: { hydroSiteId: "kelly-ridge-us" } },
  });
  expect(inherited.tile.hydroSiteId).toBeUndefined();
  // Exercise freshwater at the selection boundary. The real inherited-dam quote
  // is independent of the ground this opening assigns to the old dam's plot.
  jest
    .spyOn(multiplayerTerritory, "multiplayerTerritoryViews")
    .mockImplementation((state) =>
      readViews(state).map((view) =>
        view.tile.id === water
          ? { ...view, tile: { ...view.tile, terrain: "lake" } }
          : view,
      ),
    );
  localStorage.setItem("buildRailPinned", "true");
  show(game, 1280);
  setGeneratorCapacity(wToSliderTick(1e6));
  await openProjectPlanner(
    buildRail().getByRole("button", { name: "Choose sites for Hydro" }),
  );
  inspect(other);
  expect(screen.getByTestId(`tile-${other}`)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  inspect(water);
  expect(screen.getByTestId(`tile-${water}`)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(
    within(surface()).getByRole("button", { name: "Build now" }),
  ).toBeEnabled();
});

async function planNamedDams() {
  const game = createGame({ scenarioId: 103, seed: 123 });
  currentTick(game)!.cash = 1e9;
  const views = regionalMapViews(game);
  const conemaugh = views.find(
    (view) => view.tile.hydroSiteId === "conemaugh-hydro-plant-us",
  )!.tile;
  const river = views.find(
    (view) => view.tile.terrain === "river" && !view.tile.hydroSiteId,
  )!.tile;
  localStorage.setItem("buildRailPinned", "true");
  mockFarSites.add(conemaugh.id);
  mockFarSites.add(river.id);
  show(game, 1280);
  const rail = screen.getByRole("complementary", { name: "Build facilities" });
  setGeneratorCapacity(wToSliderTick(20e6));
  await openProjectPlanner(labelledButton(rail, "Choose sites for Hydro"));
  const racine = views.find(
    (view) => view.tile.hydroSiteId === "racine-us",
  )!.tile;
  return { rail, conemaugh, river, racine };
}

it("switches between two named dams at the project size", async () => {
  const { rail, conemaugh, river, racine } = await planNamedDams();
  inspect(conemaugh.id);
  const surveyed = within(surface());
  expect(surveyed.getByText("Online date")).toBeVisible();
  expect(surveyed.getByRole("button", { name: "Cash" })).toBeEnabled();
  const conemaughButton = inspectButton(conemaugh.id);
  const riverButton = inspectButton(river.id);
  fireEvent.focus(riverButton);
  fireEvent.click(riverButton);
  expect(conemaughButton).toHaveAttribute("aria-pressed", "true");
  const retained = within(surface());
  expect(retained.getByRole("button", { name: "Cash" })).toBeEnabled();
  fireEvent.click(retained.getByRole("button", { name: "Cancel" }));
  await openProjectPlanner(labelledButton(rail, "Choose sites for Hydro"));
  inspect(racine.id);
  const reopened = within(surface());
  expect(reopened.getByText("Online date")).toBeVisible();
  expect(
    reopened.getByRole("heading", { name: "20MW Hydro + Connection" }),
  ).toHaveFocus();
  expect(conemaughButton).toHaveAttribute("aria-pressed", "false");
  expect(inspectButton(racine.id)).toHaveAttribute("aria-pressed", "true");
});

it("caps a resized Hydro project when switching from Racine to Conemaugh", async () => {
  const { rail, conemaugh, racine } = await planNamedDams();
  inspect(racine.id);
  expect(
    within(surface()).getByRole("heading", { name: "20MW Hydro + Connection" }),
  ).toHaveFocus();
  setGeneratorCapacity(wToSliderTick(30e6));
  const resized = within(surface());
  expect(
    resized.getByRole("heading", { name: "30MW Hydro + Connection" }),
  ).toBeVisible();
  expect(resized.getByText("Online date")).toBeVisible();
  inspect(conemaugh.id);
  expect(
    screen.queryByText("Site max", { exact: true }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByText("Hydro is too large for this site. Up to 20MW here."),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: /^(Cash|Loan)$/ }),
  ).not.toBeInTheDocument();

  fireEvent.click(labelledButton(rail, /Generators:/));
  const slider = screen.getByRole("slider", { name: "Generator capacity" });
  fireEvent.keyDown(slider, { key: "End" });
  await act(async () => Promise.resolve());
  expect(slider).toHaveValue(String(wToSliderTick(20e6)));
  const capped = within(surface());
  expect(
    capped.getByRole("heading", { name: "20MW Hydro + Connection" }),
  ).toBeVisible();
  expect(inspectButton(conemaugh.id)).toHaveAttribute("aria-pressed", "true");
  expect(capped.getByRole("button", { name: "Cash" })).toBeEnabled();
});

it.each([360, 390])(
  "uses only Select site to reach a named dam from the %i px catalogue",
  async (width) => {
    const game = createGame({ scenarioId: 103, seed: 123 });
    currentTick(game)!.cash = 1e9;
    show(game, width);
    await openProjectPlanner(screen.getByRole("button", { name: "Build" }));
    const build = within(catalogue());
    expect(
      build.queryByRole("button", { name: /^Show .* on map$/i }),
    ).not.toBeInTheDocument();
    const selectSite = build.getByRole("button", {
      name: "Select site for Hydro",
    });
    expect(selectSite).toBeEnabled();
    fireEvent.click(selectSite);
    inspect(
      regionalMapViews(game).find(
        (view) => view.tile.hydroSiteId === "racine-us",
      )!.tile.id,
    );
    expect(
      within(surface()).getByRole("button", { name: "Cash" }),
    ).toBeEnabled();
  },
);

it("offers only Offshore Wind when building from an ocean tile", async () => {
  const game = createGame({ scenarioId: 100, seed: 188 });
  currentTick(game)!.cash = 1e10;
  const site = regionalProjectSites(regionalMapViews(game), {
    name: "Offshore Wind",
    fuel: "Offshore Wind",
  })[0];
  mockFarSites.add(site.id);
  show(game);
  inspect(site.id);
  await openProjectPlanner(
    within(surface()).getByRole("button", { name: "Build Offshore Wind" }),
  );
  const build = within(catalogue());
  expect(build.queryByRole("tab", { name: "Storage" })).toBeNull();
  expect(
    build.getAllByRole("button", { name: /Review purchase of/ }),
  ).toHaveLength(1);
  expect(
    build.getByRole("button", { name: "Review purchase of Offshore Wind" }),
  ).toBeEnabled();
});
