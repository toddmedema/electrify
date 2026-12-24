import * as React from "react";
import {
  act,
  createEvent,
  fireEvent,
  getRoles,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createTheme, ThemeProvider } from "@mui/material/styles";
import userEvent from "@testing-library/user-event";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { LOCATIONS } from "../../Constants";
import { useAppSelector } from "../../Store";
import { createGame } from "../../testing/Simulator";
import { loadSimData } from "../../testing/SimData";
import reducer, { delta } from "../../reducers/Game";
import { acquireTile } from "../../reducers/GameActions";
import { currentTick } from "../../helpers/GameSelectors";
import {
  LEGACY_GENERATIONS,
  LEGACY_GENERATION_MONTHS,
} from "../../data/LegacyCampaign";
import { regionalMapViews } from "../../helpers/RegionalMap";
import {
  getDateFromMinute,
  MINUTES_PER_MONTH,
  type getSunriseSunset,
} from "../../helpers/DateTime";
import {
  ownsRegionalTile,
  regionalConnectionQuote,
  regionalConnectionQuotes,
} from "../../helpers/RegionalConnections";
import type { TerritoryMapTileKey } from "../../helpers/TerritoryMapState";
import { coopBoardGame } from "../../testing/CoopBoardFixtures";
import {
  multiplayerClaimQuote,
  multiplayerTerritoryViews,
} from "../../helpers/MultiplayerTerritory";
import {
  applyCommand,
  checkpointWorld,
  createWorld,
  roomView,
  stepWorld,
} from "../../multiplayer/World";
import {
  COOP_TEST_SPEC,
  LEGACY_DAM_TEST_SPEC,
  coopSeats,
} from "../../testing/MultiplayerFixtures";
import { registerMultiplayerRuntime } from "../../multiplayer/Registry";
import type { Seat } from "../../multiplayer/Types";
import type { GameType, TerritoryTileId } from "../../Types";
import { TICK_MINUTES } from "../../Constants";
import type { MapFrame } from "../base/territory-3d/Types";
import {
  TerritoryTilePurchasesProvider,
  useTerritoryTilePurchases,
} from "../base/TerritoryTilePurchases";
import TerritoryHexMap, { projectSiteHoverReason } from "./TerritoryHexMap";
import {
  hexCenter,
  hexNearestTo,
  hexStepToward,
} from "../base/TerritoryHexGeometry";
import { moveInputFocus } from "../../desktop/InputNavigation";
import { controllerMapPanEvent } from "../../desktop/MapPan";
import * as HexGeometry from "../base/TerritoryHexGeometry";
import type { RendererState } from "../base/territory-3d/TerritoryCanvas3D";
import {
  projectCatalogue,
  projectMapSites,
  projectSiteCapitalCost,
  projectSiteQuote,
  selectProject,
} from "../../helpers/ProjectBuild";
import type {
  ProjectSelection,
  ReadyProjectSite,
} from "../../helpers/ProjectBuild";
import { formatPurchasePrice, formatMoneyStable } from "../../helpers/Format";
import { GameAppBar } from "../base/GameAppBar";

let mockSceneError = false;
let mockSceneGate: Promise<void> | undefined;
let mockSetRendererState: (state: RendererState) => void;
jest.mock("../base/territory-3d/TerritoryScene3D", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  const { mapLighting } = jest.requireActual<
    typeof import("../base/territory-3d/Lighting")
  >("../base/territory-3d/Lighting");
  return {
    __esModule: true,
    default: function MockScene({
      frame,
      onState,
      highlightedTile,
      minuteOfDay,
      daylight,
      ownerPalette,
      dark,
    }: {
      frame: Pick<MapFrame, "cityService" | "background">;
      minuteOfDay: number;
      daylight: ReturnType<typeof getSunriseSunset>;
      ownerPalette: Record<string, string>;
      dark?: boolean;
      highlightedTile?: { id: string };
      onState: (state: RendererState) => void;
    }) {
      React.useEffect(() => {
        mockSetRendererState = onState;
        onState("ready");
      }, [onState]);
      if (mockSceneError) throw new Error("3D chunk unavailable");
      if (mockSceneGate) throw mockSceneGate;
      return (
        <meter
          data-testid="map-scene"
          data-highlighted-tile={highlightedTile?.id ?? ""}
          data-map-background={frame.background.join(",")}
          data-owner-color={ownerPalette["--territory-owner-you"]}
          data-ambient={
            mapLighting({ ...{ dark }, minute: minuteOfDay, ...daylight })
              .ambient
          }
          min={0}
          max={1}
          value={frame.cityService}
        />
      );
    },
  };
});

/** Across the Valley's regional board with seed 188: its home city and nearby land. */
const HOME = "frontier:0:0";
/** Vacant land already wired to the city. */
const SITE = "frontier:2:-1";
const SECOND_SITE = "frontier:-2:1";
/** Land beside the grid that the company has not connected. */
const OPEN_HILLS = "frontier:1:3";
const OTHER_OPEN_HILLS = "frontier:2:0";
/** The first two competitors' towns. */
const VALLEY_TOWN = "frontier:-3:11";
const RIDGE_TOWN = "frontier:3:10";
/** Waterbury, two rings from the company's land. */
const NEAREST_TOWN = "frontier:3:1";

const boardViews = (game: GameType) =>
  game.multiplayer?.territorial
    ? multiplayerTerritoryViews(game)
    : regionalMapViews(game);

it("releases arrow navigation to surrounding controls at the known map boundary", () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const north = regionalMapViews(game)
    .map(({ tile }) => tile)
    .sort((a, b) => hexCenter(a).y - hexCenter(b).y)[0];
  const map = show(1e9, false, north.id);
  const target = map.target(north.id);
  const event = createEvent.keyDown(target, {
    key: "ArrowUp",
    bubbles: true,
    cancelable: true,
  });
  fireEvent(target, event);
  expect(event.defaultPrevented).toBe(false);
});

// jsdom has no PointerEvent; preserve the identity and coordinates used by map panning.
class TestPointerEvent extends MouseEvent {
  pointerId: number;
  pointerType: string;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
    this.pointerType = init.pointerType ?? "mouse";
  }
}
const originalPointerEvent = window.PointerEvent;
beforeAll(() => {
  window.PointerEvent = TestPointerEvent as typeof PointerEvent;
});
afterAll(() => {
  window.PointerEvent = originalPointerEvent;
});
beforeEach(() => {
  jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1280);
  jest.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(900);
});
afterEach(() => {
  registerMultiplayerRuntime(undefined);
  jest.restoreAllMocks();
  mockSceneError = false;
});

it("shows the Golden Gate on the mounted map at the 1937 rollover", () => {
  const game = {
    ...createGame({ scenarioId: 117, seed: 188 }),
    scenarioId: 119,
  };
  const store = configureStore({ reducer: { game: () => game } });
  const surface = (year: number) => {
    const current = { ...game, date: { ...game.date, year } };
    return (
      <Provider store={store}>
        <TerritoryHexMap
          game={current}
          views={regionalMapViews(current)}
          onSelect={jest.fn()}
        />
      </Provider>
    );
  };
  const { rerender } = render(surface(1936));
  expect(
    screen.queryByText("San Francisco", { selector: ".besideBridge span" }),
  ).toBeNull();
  rerender(surface(1937));
  expect(
    screen.queryByText("San Francisco", { selector: ".besideBridge span" }),
  ).toHaveTextContent("San Francisco");
});

it("widens the Legacy map at every handover and restores the same view on a cold load", () => {
  jest.useFakeTimers();
  jest.spyOn(document, "hidden", "get").mockReturnValue(false);
  jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(390);
  try {
    const opening = createGame({ scenarioId: 117, seed: 188 });
    const store = configureStore({ reducer: { game: () => opening } });
    const surface = (game: GameType) => (
      <Provider store={store}>
        <TerritoryHexMap
          game={game}
          views={regionalMapViews(game)}
          onSelect={jest.fn()}
        />
      </Provider>
    );
    const scale = () =>
      Number(
        screen.getByRole("region", { name: "Regional map" }).dataset
          .cameraScale,
      );
    const { rerender, unmount } = render(surface(opening));
    let priorScale = scale();
    let current = opening;
    for (const { index, scenarioId } of LEGACY_GENERATIONS.slice(1)) {
      current = {
        ...opening,
        scenarioId,
        campaign: {
          ...opening.campaign!,
          generationIndex: index,
          termStartMonth: index * LEGACY_GENERATION_MONTHS,
        },
      };
      rerender(surface(current));
      expect(scale()).toBe(priorScale);
      act(() => jest.advanceTimersByTime(300));
      const halfway = scale();
      expect(halfway).toBeLessThan(priorScale);
      act(() => jest.advanceTimersByTime(400));
      const settled = scale();
      expect(settled).toBeLessThan(halfway);
      priorScale = settled;
    }
    expect(
      screen.getByRole("button", {
        name: /^Inspect San Francisco on map$/,
      }),
    ).toHaveStyle({
      height: `${HexGeometry.HEX_HEIGHT * priorScale}px`,
    });
    expect(HexGeometry.HEX_HEIGHT * priorScale).toBeGreaterThanOrEqual(44);
    unmount();
    render(surface(current));
    expect(scale()).toBe(priorScale);
  } finally {
    jest.useRealTimers();
  }
});

function show(
  cash = 1e9,
  inspectionInitiallyOpen = false,
  initialSelected: TerritoryTileId = HOME,
  planning?: ReadonlyMap<TerritoryTileId, ReadyProjectSite> | "browsing",
  projectPending = false,
  project?: ProjectSelection,
  floatingFleet = false,
  veto?: (id: TerritoryMapTileKey) => boolean,
  game = createGame({ scenarioId: 116, seed: 188 }),
) {
  const projectSites = planning === "browsing" ? undefined : planning;
  currentTick(game)!.cash = cash;
  const store = configureStore({
    reducer: {
      game: reducer,
      ui: (
        state: { evidenceRunId: number } = { evidenceRunId: 1 },
        action: { type: string },
      ) =>
        action.type === "test/load"
          ? { evidenceRunId: state.evidenceRunId + 1 }
          : state,
    },
    preloadedState: { game, ui: { evidenceRunId: 1 } },
  });
  const onSelect = jest.fn();
  const onTileMenu = jest.fn();
  const closeInspection = jest.fn();
  function OtherPurchaseControl() {
    const { purchase, pendingCost, message } = useTerritoryTilePurchases();
    const [result, setResult] = React.useState("");
    return (
      <>
        <button
          onClick={() =>
            void purchase(otherTile!).then((r) =>
              setResult(r.status === "started" ? "" : r.message),
            )
          }
          data-testid="other-buy"
        >
          Surface buy · committed {pendingCost}
          {result ? ` · ${result}` : ""}
        </button>
        <span
          role="status"
          aria-label="Surface purchase result"
          aria-live="polite"
          aria-atomic="true"
        >
          {message}
        </span>
      </>
    );
  }
  let otherTile: TerritoryTileId | undefined;
  const fleetCue: {
    set?: (cue: {
      highlightedFacilityId?: number;
      detailFacilityId?: number | null;
    }) => void;
  } = {};
  function Workspace() {
    const activeGame = useAppSelector((state) => state.game);
    const [cue, setCue] = React.useState<{
      highlightedFacilityId?: number;
      detailFacilityId?: number | null;
    }>({});
    fleetCue.set = setCue;
    const [inspectionOpen, setInspectionOpen] = React.useState(
      inspectionInitiallyOpen,
    );
    const [selected, select] = React.useState<TerritoryMapTileKey | undefined>(
      initialSelected,
    );
    return (
      <TerritoryTilePurchasesProvider game={activeGame}>
        <OtherPurchaseControl />
        <TerritoryHexMap
          game={activeGame}
          views={boardViews(activeGame)}
          highlightedFacilityId={cue.highlightedFacilityId}
          detailFacilityId={cue.detailFacilityId}
          project={project}
          projectPlanning={!!planning}
          projectPending={projectPending}
          projectSites={projectSites}
          projectWindOutput={projectSites && { forest: 0.8, mountain: 1.29 }}
          selected={selected}
          onCloseInspection={
            inspectionOpen
              ? () => {
                  closeInspection();
                  setInspectionOpen(false);
                }
              : undefined
          }
          onDeselect={() => select(undefined)}
          onTileMenu={onTileMenu}
          onSelect={(id, activate) => {
            onSelect(id, activate);
            if (veto?.(id)) return false;
            select(id);
          }}
        />
      </TerritoryTilePurchasesProvider>
    );
  }
  const utils = render(
    <Provider store={store}>
      <div className="gameStage" data-testid="game-stage">
        {floatingFleet && (
          <section className="gameToolPanel" aria-label="Floating Fleet" />
        )}
        <Workspace />
      </div>
    </Provider>,
  );
  const viewport = screen.getByRole("region", {
    name: /^(Regional|Territorial) map$/,
  });
  // jsdom cannot compute layout. Read the camera transform to recover tile positions.
  // eslint-disable-next-line testing-library/no-node-access
  const stage = viewport.querySelector<HTMLElement>(".territoryMapStage")!;
  const isExposedButton = (element: HTMLElement) =>
    getRoles(element).button?.includes(element) ?? false;
  // Narrow the lookup before checking accessibility on a map with hundreds of buttons.
  const tiles = (filter = "") =>
    Array.from(
      // eslint-disable-next-line testing-library/no-node-access
      stage.querySelectorAll<HTMLButtonElement>(
        `button[data-map-target]${filter}`,
      ),
    );
  const target = (id: TerritoryTileId) =>
    tiles(`[data-map-target="${id}"]`).find(isExposedButton)!;
  // Vacant land the company can connect, from the live game state.
  const firstCandidate = (matches?: (button: HTMLButtonElement) => boolean) => {
    const ids = new Set(
      regionalMapViews(store.getState().game)
        .filter(
          ({ tile, connectable, owned, facility }) =>
            connectable && !owned && !facility && !tile.city,
        )
        .map(({ tile }) => tile.id),
    );
    // Stop once the first accessible match is found on the board.
    return tiles().find(
      (button) =>
        ids.has(idOf(button)) &&
        isExposedButton(button) &&
        (!matches || matches(button)),
    )!;
  };
  return {
    ...utils,
    store,
    stage,
    viewport,
    tiles,
    target,
    firstCandidate,
    onSelect,
    onTileMenu,
    closeInspection,
    setOtherTile: (id: TerritoryTileId) => {
      otherTile = id;
    },
    setFleetCue: (cue: {
      highlightedFacilityId?: number;
      detailFacilityId?: number | null;
    }) => {
      act(() => fleetCue.set?.(cue));
    },
  };
}
it("highlights a fleet facility and centers the map when its details open", async () => {
  const restore3D = enable3D();
  const width = jest
    .spyOn(HTMLElement.prototype, "clientWidth", "get")
    .mockReturnValue(1280);
  const height = jest
    .spyOn(HTMLElement.prototype, "clientHeight", "get")
    .mockReturnValue(800);
  try {
    const map = show();
    const facility = regionalMapViews(map.store.getState().game).find(
      (view) => view.operatingFacility && view.tile.id !== HOME,
    )!;
    const button = map.target(facility.tile.id);
    map.setFleetCue({ highlightedFacilityId: facility.operatingFacility!.id });
    expect(button).toHaveAttribute("data-fleet-highlight", "true");
    expect(await screen.findByTestId("map-scene")).toHaveAttribute(
      "data-highlighted-tile",
      facility.tile.id,
    );
    map.setFleetCue({
      highlightedFacilityId: facility.operatingFacility!.id,
      detailFacilityId: facility.operatingFacility!.id,
    });
    const center = tileCenter(button, map.stage);
    expect(center.x).toBeCloseTo(640, 0);
    expect(center.y).toBeCloseTo(400, 0);
    map.setFleetCue({});
    expect(button).not.toHaveAttribute("data-fleet-highlight");
  } finally {
    width.mockRestore();
    height.mockRestore();
    restore3D();
  }
});
it("centers fleet details in a free part of the map when Fleet covers its midpoint", () => {
  jest.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800);
  const map = show(1e9, false, HOME, undefined, false, undefined, true);
  const rect = (left: number, top: number, width: number, height: number) => ({
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  });
  jest
    .spyOn(map.viewport, "getBoundingClientRect")
    .mockReturnValue(rect(0, 0, 1280, 800));
  const panel = screen.getByRole("region", { name: "Floating Fleet" });
  jest
    .spyOn(panel, "getBoundingClientRect")
    .mockReturnValue(rect(440, 200, 400, 400));
  const facility = regionalMapViews(map.store.getState().game).find(
    (view) => view.operatingFacility && view.tile.id !== HOME,
  )!;
  const button = map.target(facility.tile.id);
  map.setFleetCue({ detailFacilityId: facility.operatingFacility!.id });
  const center = tileCenter(button, map.stage);
  expect(center.x).toBeGreaterThan(0);
  expect(center.y).toBeGreaterThan(0);
  expect(center.x).toBeLessThan(1280);
  expect(center.y).toBeLessThan(800);
  expect(
    center.x < 440 || center.x > 840 || center.y < 200 || center.y > 600,
  ).toBe(true);
});

it("keeps map lighting and owner colors independent of chrome while the game clock changes the light", async () => {
  const restore = enable3D();
  try {
    const game = createGame({ scenarioId: 116, seed: 188 });
    const store = configureStore({ reducer: { game: () => game } });
    const surface = (mode: "light" | "dark", minuteOfDay: number) => {
      const next = { ...game, date: { ...game.date, minuteOfDay } };
      return (
        <ThemeProvider theme={createTheme({ palette: { mode } })}>
          <Provider store={store}>
            <TerritoryHexMap
              game={next}
              views={regionalMapViews(next)}
              onSelect={jest.fn()}
            />
          </Provider>
        </ThemeProvider>
      );
    };
    const { rerender } = render(surface("light", 720));
    const scene = await screen.findByTestId("map-scene");
    const noon = Number(scene.dataset.ambient);
    const owner = scene.dataset.ownerColor;
    rerender(surface("dark", 720));
    expect(Number(scene.dataset.ambient)).toBe(noon);
    expect(scene).toHaveAttribute("data-owner-color", owner);
    expect(scene).toHaveAttribute("data-map-background", "0.035,0.055,0.07");

    rerender(surface("dark", 0));
    expect(Number(scene.dataset.ambient)).toBeLessThan(noon);
    expect(scene).toHaveAttribute("data-owner-color", owner);
  } finally {
    restore();
  }
});

it("updates the mounted map from the current tick as service falls and returns", async () => {
  const restore = enable3D();
  try {
    const { store } = show();
    const game = store.getState().game;
    const start = game.date.minute;
    const timeline = game.timeline.map((tick) => {
      if (tick.minute === start + TICK_MINUTES)
        return { ...tick, supplyW: tick.demandW / 2 };
      return { ...tick, supplyW: tick.demandW };
    });
    act(() => {
      store.dispatch(delta({ timeline }));
    });
    const scene = await screen.findByTestId("map-scene");
    expect(scene).toHaveAttribute("value", "1");

    act(() => {
      store.dispatch(
        delta({
          date: getDateFromMinute(start + TICK_MINUTES, game.startingYear),
        }),
      );
    });
    expect(scene).toHaveAttribute("value", "0.5");

    act(() => {
      store.dispatch(
        delta({
          date: getDateFromMinute(start + 2 * TICK_MINUTES, game.startingYear),
        }),
      );
    });
    expect(scene).toHaveAttribute("value", "1");
    expect(screen.getByTestId("map-scene")).toBe(scene);
  } finally {
    restore();
  }
});

function idOf(button: HTMLButtonElement) {
  return button.dataset.mapTarget as TerritoryTileId;
}
function hoverColor(button: HTMLButtonElement) {
  return button.style.getPropertyValue("--territory-hover-color");
}
it("pans with the middle button without connecting or selecting a tile", () => {
  const map = show();
  const tile = map.target(SITE);
  const { stage } = map;
  const transform = stage.style.transform;
  const left = tile.style.left;
  const top = tile.style.top;
  fireEvent.pointerDown(tile, {
    button: 1,
    pointerId: 1,
    clientX: 100,
    clientY: 100,
  });
  fireEvent.pointerMove(tile, {
    buttons: 4,
    pointerId: 1,
    clientX: 130,
    clientY: 120,
  });
  fireEvent.pointerUp(tile, {
    button: 1,
    pointerId: 1,
    clientX: 130,
    clientY: 120,
  });
  expect(stage.style.transform).not.toBe(transform);
  expect(tile.style.left).toBe(left);
  expect(tile.style.top).toBe(top);
  expect(map.onSelect).not.toHaveBeenCalled();
  expect(
    screen.queryByRole("button", { name: "Build" }),
  ).not.toBeInTheDocument();
  expect(map.store.getState().game.regionalConnections).toBeUndefined();
});

const controllerHoverTargets = () =>
  screen
    .getAllByRole<HTMLButtonElement>("button")
    .filter((button) => button.dataset.controllerHovered === "true");

function controllerPan(viewport: HTMLElement, x: number, y = 0) {
  fireEvent(
    viewport,
    new CustomEvent(controllerMapPanEvent, { detail: { x, y } }),
  );
}

it("steps the controller hover one tile per stick input, with the view following", async () => {
  const map = show();
  const { viewport, stage, onSelect } = map;
  const tiles = regionalMapViews(map.store.getState().game).map(
    ({ tile }) => tile,
  );
  const board = new Set(tiles.map((tile) => `${tile.q},${tile.r}`));
  const cameraPoint = () => {
    const match = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(
      stage.style.transform,
    )!;
    const scale = Number(viewport.dataset.cameraScale);
    return { x: -Number(match[1]) / scale, y: -Number(match[2]) / scale };
  };
  const keyAt = (point: { q: number; r: number }) =>
    tiles.find((tile) => tile.q === point.q && tile.r === point.r)!.id;

  const origin = hexNearestTo(cameraPoint(), tiles)!;
  const direction = [
    { x: 1, y: 0 },
    { x: -1, y: 0 },
    { x: 0, y: 1 },
    { x: 0, y: -1 },
  ].find((candidate) => hexStepToward(origin, board, candidate))!;
  const first = hexStepToward(origin, board, direction)!;
  const transform = stage.style.transform;

  controllerPan(viewport, direction.x, direction.y);
  expect(
    controllerHoverTargets().map((button) => button.dataset.mapTarget),
  ).toEqual([keyAt(first)]);
  // The hovered tile is the view's center, so the view moves with it.
  await waitFor(() => expect(stage.style.transform).not.toBe(transform));

  const reverse = { x: -direction.x, y: -direction.y };
  const back = hexStepToward(first, board, reverse)!;
  expect([back.q, back.r]).toEqual([origin.q, origin.r]);
  controllerPan(viewport, reverse.x, reverse.y);
  expect(
    controllerHoverTargets().map((button) => button.dataset.mapTarget),
  ).toEqual([keyAt(origin)]);

  // A pointer-free click activates the hovered tile.
  fireEvent.click(controllerHoverTargets()[0]);
  expect(onSelect).toHaveBeenLastCalledWith(keyAt(origin), true);
});

/** The tiles the controller visits stepping east from where the camera starts. */
function eastwardSteps(game: GameType, map: ReturnType<typeof show>) {
  const tiles = regionalMapViews(game).map(({ tile }) => tile);
  const board = new Set(tiles.map((tile) => `${tile.q},${tile.r}`));
  const match = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(
    map.stage.style.transform,
  )!;
  const scale = Number(map.viewport.dataset.cameraScale);
  let point = hexNearestTo(
    { x: -Number(match[1]) / scale, y: -Number(match[2]) / scale },
    tiles,
  )!;
  const path: TerritoryTileId[] = [];
  for (let step = 0; step < 100; step++) {
    const next = hexStepToward(point, board, { x: 1, y: 0 });
    if (!next) return path;
    point = next;
    path.push(tiles.find(({ q, r }) => q === next.q && r === next.r)!.id);
  }
  throw new Error("The board has no eastern edge");
}

it("keeps the controller's confirm target when an outward step hits the board edge", () => {
  const matchMedia = window.matchMedia;
  jest.spyOn(window, "matchMedia").mockImplementation((query) => ({
    ...matchMedia(query),
    matches: query === "(prefers-reduced-motion: reduce)",
  }));
  const map = show();
  const { viewport, target, onSelect } = map;
  // Continue east along the rim to the corner.
  const path = eastwardSteps(map.store.getState().game, map);
  expect(path.length).toBeGreaterThan(0);
  for (let step = 0; step < path.length; step++) controllerPan(viewport, 1);
  const corner = path[path.length - 1];
  const edge = target(corner);
  expect(edge).toBeInTheDocument();
  expect(controllerHoverTargets()).toEqual([edge]);

  controllerPan(viewport, 1);
  expect(controllerHoverTargets()).toEqual([edge]);
  fireEvent.click(edge);
  expect(onSelect).toHaveBeenLastCalledWith(corner, true);
});

it("marks the controller target when a quick series of steps outruns the camera", () => {
  jest.useFakeTimers();
  jest.spyOn(document, "hidden", "get").mockReturnValue(false);
  jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(360);
  try {
    const map = show();
    const { viewport, stage, target, onSelect } = map;
    const transform = stage.style.transform;
    const path = eastwardSteps(map.store.getState().game, map);
    const distant = path.findIndex((id) => !target(id));
    expect(distant).toBeGreaterThanOrEqual(0);
    const destinationId = path[distant];

    // Each sample arrives before the camera can paint, and the last tile is
    // outside the initial set of mounted buttons.
    for (let step = 0; step <= distant; step++) controllerPan(viewport, 1);
    expect(stage.style.transform).toBe(transform);
    expect(target(destinationId)).toBeUndefined();

    act(() => jest.advanceTimersByTime(250));
    const destination = target(destinationId);
    expect(destination).toBeInTheDocument();
    expect(controllerHoverTargets()).toEqual([destination]);
    fireEvent.click(destination);
    expect(onSelect).toHaveBeenLastCalledWith(destinationId, true);
  } finally {
    jest.useRealTimers();
  }
});

it("releases controller hover when pointer hover takes over", async () => {
  const { viewport, target } = show();
  controllerPan(viewport, 1);
  expect(controllerHoverTargets()).toHaveLength(1);

  fireEvent.pointerMove(target(SITE), {
    clientX: 130,
    clientY: 120,
  });
  expect(await screen.findByRole("tooltip")).toBeVisible();
  expect(controllerHoverTargets()).toHaveLength(0);
});

it("names and describes land, plants and the home city", () => {
  const map = show();
  const vacant = map.target(SITE),
    occupied = regionalMapViews(map.store.getState().game).find(
      (view) => view.operatingFacility,
    )!;
  expect(hoverColor(vacant)).toBe("var(--interactive-blue)");
  expect(vacant).toHaveAccessibleDescription("Hills");
  const capital = map.target(HOME);
  expect(capital).toHaveAccessibleName("Inspect Burlington on map");
  expect(capital).not.toHaveAccessibleDescription();
  expect(capital).toHaveAttribute("data-tooltip", "Burlington");
  expect(map.target(occupied.tile.id)).toHaveAccessibleDescription(
    new RegExp(occupied.facility!.name),
  );
  expect(map.target(OPEN_HILLS)).toHaveAccessibleDescription("Hills");
});

it("keeps plain land inspectable while browsing Build without a project", () => {
  const map = show(1e9, false, HOME, "browsing");
  expect(map.target(OPEN_HILLS)).toHaveAccessibleDescription("Hills");
});

function readySites(...ids: TerritoryTileId[]) {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const facility = projectCatalogue(game, 20e6, false).find(
    (option) => option.name === "Solar",
  )!;
  return new Map(
    ids.map((id) => {
      const quote = projectSiteQuote(game, selectProject(facility), id);
      if (!quote.facility) throw new Error(`Invalid test site ${id}`);
      return [id, quote] as const;
    }),
  );
}

it("uses project candidates for construction and plain land for everything else", () => {
  const sites = readySites(SITE, SECOND_SITE);
  const project = show(1e9, false, HOME, sites);
  expect(hoverColor(project.target(SITE))).toBe("var(--interactive-blue)");
  expect(hoverColor(project.target(SECOND_SITE))).toBe(
    "var(--interactive-blue)",
  );
  expect(hoverColor(project.target(OPEN_HILLS))).toBe("var(--blackout-red)");
  expect(project.target(OPEN_HILLS)).toHaveAccessibleDescription(
    /Unavailable for this project/,
  );
  const occupied = screen
    .getAllByRole("button")
    .find((button) => button.dataset.mapFacility);
  expect(occupied).toBeDefined();
  expect(occupied).not.toHaveAccessibleName(/unavailable for this project/i);
  project.unmount();

  const plain = show();
  expect(hoverColor(plain.target(OPEN_HILLS))).toBe("var(--interactive-blue)");
  expect(plain.target(OPEN_HILLS)).toHaveAccessibleDescription("Hills");
  expect(plain.store.getState().game.regionalConnections).toBeUndefined();
});

const solarProject: ProjectSelection = {
  name: "Solar",
  fuel: "Sun",
  peakW: 6e6,
};

function coopMountain() {
  const { game, tiles } = coopBoardGame(["mountain"]);
  const site = multiplayerTerritoryViews(game).find(
    ({ tile }) => tile.id === tiles.mountain,
  )!;
  return { game, site };
}

it("explains the size limit on an empty co-op site that supports the selected technology", () => {
  const { game, site } = coopMountain();
  const project = { ...solarProject, peakW: 40e6 };
  expect(projectSiteHoverReason(game, site, project)).toBe(
    "Solar is too large for this site. Up to 25MW here.",
  );
  expect(
    projectSiteHoverReason(game, { ...site, reserved: true }, project),
  ).toBe("Unavailable for this project");
});

it("uses the pointerdown input to explain rejection when touch sends a mouse click", () => {
  const { game, site } = coopMountain();
  const project = { ...solarProject, peakW: 40e6 };
  const map = show(
    1e9,
    false,
    site.tile.id,
    new Map(),
    false,
    project,
    false,
    undefined,
    game,
  );
  const target = map.target(site.tile.id);
  const reason = "Solar is too large for this site. Up to 25MW here.";
  expect(target).toHaveAccessibleName(new RegExp("Up to 25MW here"));

  fireEvent.pointerDown(target, { pointerType: "touch" });
  fireEvent.pointerUp(target, { pointerType: "touch" });
  fireEvent.click(target, { detail: 1 });
  expect(screen.queryByRole("tooltip")).toHaveTextContent(reason);

  fireEvent.pointerDown(target, { pointerType: "mouse" });
  fireEvent.pointerUp(target, { pointerType: "mouse" });
  fireEvent.click(target, { detail: 1 });
  expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
});

it("describes a distant site while choosing where to build", async () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const land = regionalMapViews(game).find(
    (view) =>
      !view.owned &&
      !view.ownerKey &&
      view.visibilityDistance > 1 &&
      view.tile.terrain === "plains",
  )!;
  expect(land).toBeDefined();
  // Center the camera on the site so the culled map renders it.
  const map = show(1e9, false, land.tile.id, new Map(), false, solarProject);
  const target = map.target(land.tile.id);
  expect(target).toHaveAccessibleDescription(
    expect.stringContaining("Unavailable for this project"),
  );
  fireEvent.pointerMove(target, { pointerId: 1, clientX: 100, clientY: 100 });
  expect(await screen.findByRole("tooltip")).toHaveTextContent(
    "Unavailable for this project",
  );
});

it("keeps foreign company hover colors ahead of project eligibility", () => {
  // The towns are far south of Burlington, so each is selected to bring it into view.
  const valley = show(1e9, false, VALLEY_TOWN, new Map());
  expect(hoverColor(valley.target(VALLEY_TOWN))).toBe(
    "var(--territory-owner-valley)",
  );
  valley.unmount();
  const ridge = show(1e9, false, RIDGE_TOWN, new Map());
  expect(hoverColor(ridge.target(RIDGE_TOWN))).toBe(
    "var(--territory-owner-ridge)",
  );
});

it("shows the capital cost on every project marker without spending", async () => {
  const restore = enable3D();
  try {
    const sites = readySites(SITE, SECOND_SITE);
    const map = show(1e9, false, HOME, sites);
    await screen.findByTestId("map-scene");
    const capital = map.target(HOME);
    expect(capital).toHaveAccessibleName("Inspect Burlington on map");
    expect(
      within(capital).queryByText("Burlington", { exact: true }),
    ).toBeNull();
    for (const [id, quote] of sites) {
      const target = map.target(id);
      const price = formatPurchasePrice(quote.facility.buildCost);
      const title = `Total project cost ${price} · Available site`;
      expect(target).toHaveAccessibleName(expect.stringContaining(title));
      act(() => target.focus());
      expect(screen.getByRole("tooltip")).toHaveTextContent(title);
      act(() => target.blur());
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      const marker = within(target).getByText(price, { exact: true });
      expect(marker).toHaveTextContent(price);
      expect(marker).not.toHaveTextContent("$0");
      fireEvent.pointerMove(marker, {
        pointerId: 1,
        clientX: 100,
        clientY: 100,
      });
      await waitFor(() =>
        expect(screen.getByRole("tooltip")).toHaveTextContent(title),
      );
    }
    expect(map.store.getState().game.regionalConnections).toBeUndefined();
  } finally {
    restore();
  }
});
function tileCenter(tile: HTMLButtonElement, stage: HTMLElement) {
  const transform = stage.style.transform;
  const [x, y] = transform
    .slice("translate(".length)
    .split(", ")
    .map(Number.parseFloat);
  // CSS puts the stage origin at the viewport center, which jsdom does not lay out.
  const { clientWidth, clientHeight } = screen.getByRole("region", {
    name: /^(Regional|Territorial) map$/,
  });
  return {
    x: clientWidth / 2 + x + Number.parseFloat(tile.style.left),
    y: clientHeight / 2 + y + Number.parseFloat(tile.style.top),
  };
}
function fullyVisible(
  tile: HTMLButtonElement,
  stage: HTMLElement,
  width: number,
  height = 900,
) {
  const { x, y } = tileCenter(tile, stage);
  const halfWidth = Number.parseFloat(tile.style.width) / 2,
    halfHeight = Number.parseFloat(tile.style.height) / 2;
  return (
    x - halfWidth >= 0 &&
    x + halfWidth <= width &&
    y - halfHeight >= 0 &&
    y + halfHeight <= height
  );
}
function tap(button: HTMLButtonElement) {
  fireEvent.pointerDown(button, { pointerId: 1, clientX: 100, clientY: 100 });
  fireEvent.pointerUp(button, { pointerId: 1, clientX: 100, clientY: 100 });
  fireEvent.click(button, { detail: 1 });
}
function fakeHost() {
  let complete!: () => void;
  let reject!: (error: Error) => void;
  const submit = jest.fn(
    () =>
      new Promise<void>((resolve, fail) => {
        complete = resolve;
        reject = fail;
      }),
  );
  registerMultiplayerRuntime({
    submit,
    command: jest.fn(),
    activity: jest.fn(),
    leave: async () => undefined,
  });
  return {
    submit,
    complete: () => complete(),
    reject: () => reject(new Error("Another utility claimed this tile.")),
  };
}

it.each([1280, 360])(
  "a deliberate tap selects and inspects one tile without shifting the camera or purchasing at %ipx",
  (width) => {
    jest
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockReturnValue(width);
    const map = show();
    const candidate = map.firstCandidate(
      (button) =>
        regionalMapViews(map.store.getState().game).find(
          ({ tile }) => tile.id === idOf(button),
        )?.visibilityDistance === 1,
    );
    const id = idOf(candidate);
    const initialCount = regionalMapViews(map.store.getState().game).length;
    const position = { left: candidate.style.left, top: candidate.style.top };
    const camera = map.stage.style.transform;
    tap(candidate);
    expect(map.onSelect).toHaveBeenLastCalledWith(id, true);
    expect(ownsRegionalTile(map.store.getState().game, id)).toBe(false);
    expect(map.target(id)).toHaveAttribute("aria-pressed", "true");
    expect(map.target(id).style.left).toBe(position.left);
    expect(map.target(id).style.top).toBe(position.top);
    expect(map.stage.style.transform).toBe(camera);
    expect(regionalMapViews(map.store.getState().game).length).toBe(
      initialCount,
    );
    expect(map.store.getState().game.regionalConnections).toBeUndefined();
    expect(
      screen.queryByRole("button", { name: "Rapid connection mode" }),
    ).not.toBeInTheDocument();
  },
);

it("describes a connection under construction once it is bought", () => {
  const map = show();
  const game = map.store.getState().game;
  const quote = regionalConnectionQuote(game, OPEN_HILLS)!;
  act(() =>
    map.store.dispatch(
      acquireTile({ tileId: OPEN_HILLS, quoteKey: quote.quoteKey }),
    ),
  );
  expect(map.target(OPEN_HILLS)).toHaveAccessibleDescription(
    /^Hills · .*0% complete$/,
  );
  expect(map.target(OTHER_OPEN_HILLS)).toHaveAccessibleDescription("Hills");
});

it("updates the tooltip and company color after a peer claims a tile", async () => {
  loadSimData("SF");
  const world = createWorld(
    { ...COOP_TEST_SPEC, territorialVersion: 1 },
    coopSeats(2),
    "map-tooltip",
    "opening",
  );
  const local = roomView(world, "0").game!;
  const peer = roomView(world, "1").game!;
  const candidate = multiplayerTerritoryViews(peer).find(
    ({ route }) => route?.tileIds.length === 1,
  )!.tile;
  const quote = multiplayerClaimQuote(peer, candidate.id)!;
  const store = configureStore({ reducer: { game: () => local } });
  const surface = (game: GameType) => (
    <Provider store={store}>
      <TerritoryTilePurchasesProvider game={game}>
        <TerritoryHexMap
          game={game}
          views={multiplayerTerritoryViews(game)}
          selected={candidate.id}
          onSelect={jest.fn()}
        />
      </TerritoryTilePurchasesProvider>
    </Provider>
  );
  const { rerender } = render(surface(local));
  const tile = screen
    .getAllByRole<HTMLButtonElement>("button")
    .find((button) => button.dataset.mapTarget === candidate.id)!;
  fireEvent.pointerMove(tile, { pointerId: 1, clientX: 100, clientY: 100 });
  const owner = roomView(world, "0").grids[1].seat.name;
  await waitFor(() => expect(screen.getByRole("tooltip")).toBeVisible());
  expect(screen.getByRole("tooltip")).not.toHaveTextContent(owner);

  expect(
    applyCommand(world, "1", {
      matchId: world.matchId,
      epoch: world.epoch,
      sequence: 1,
      command: { kind: "action", name: "acquireTile", payload: quote },
    }),
  ).toBeUndefined();
  rerender(surface(roomView(world, "0").game!));
  expect(tile).toHaveAccessibleDescription(new RegExp(owner));
  expect(screen.getByRole("tooltip")).toHaveTextContent(owner);
  expect(hoverColor(tile)).toBe("var(--territory-owner-peer-0)");
});

it("keeps surviving company badge and map colors after an earlier seat retires", () => {
  loadSimData("SF");
  const seats: Seat[] = [
    { id: "2", name: "Player 2", utilityLogo: "heavy-flywheel" },
    {
      id: "1",
      name: "Player 1",
      utilityColor: "Gold",
      utilityLogo: "sunburst",
    },
    { id: "0", name: "Player 0", utilityLogo: "riven-peak" },
  ];
  const [retiring, local] = seats;
  const world = createWorld(COOP_TEST_SPEC, seats, "stable-colors", "opening");
  for (const { id } of seats) {
    expect(
      applyCommand(world, id, {
        matchId: world.matchId,
        epoch: world.epoch,
        sequence: 1,
        command: { kind: "ready" },
      }),
    ).toBeUndefined();
  }
  const opening = roomView(world, local.id).game!;
  const store = configureStore({ reducer: { game: () => opening } });
  const noop = () => undefined;
  const surface = (game: GameType) => (
    <Provider store={store}>
      <GameAppBar
        game={game}
        onManual={noop}
        onNextTutorial={noop}
        onQuit={noop}
        onSettings={noop}
        onSpeedChange={noop}
      />
      <TerritoryTilePurchasesProvider game={game}>
        <TerritoryHexMap game={game} views={boardViews(game)} onSelect={noop} />
      </TerritoryTilePurchasesProvider>
    </Provider>
  );
  const colors = (game: GameType) => {
    const cash = screen.getByText(formatMoneyStable(currentTick(game)!.cash));
    // eslint-disable-next-line testing-library/no-node-access -- The decorative badge sits beside cash.
    const badge = cash.previousElementSibling as HTMLElement;
    const map = screen.getByLabelText("Terrain and grid facilities");
    return {
      badge: badge.style.filter,
      local: map.style.getPropertyValue("--territory-owner-you"),
      // This peer's ID sorts before the retiring peer's ID in the map's palette variables.
      peer: map.style.getPropertyValue("--territory-owner-peer-0"),
    };
  };
  const speedControls = () =>
    screen.getByRole("group", { name: "your game speed" });
  const { rerender } = render(surface(opening));
  const before = colors(opening);
  expect(before.badge).toContain("url(");
  expect(before.local).toBe("#e8ad76");
  expect(before.peer).toMatch(/^#[0-9a-f]{6}$/);
  expect(before.peer).not.toBe(before.local);
  expect(speedControls()).toHaveAccessibleDescription(
    /Flywheel selected.*Sunburst \(you\) selected.*Peak selected/,
  );

  currentTick(world.grids[0])!.cash = -1e12;
  for (let tick = 0; tick < 2 * 96 && !world.outcomes[retiring.id]; tick++) {
    stepWorld(world);
  }
  expect(world.outcomes[retiring.id]?.outcome).toBe("bankrupt");
  expect(checkpointWorld(world).seats).toEqual(seats);

  const after = roomView(world, local.id).game!;
  rerender(surface(after));
  expect(speedControls()).not.toHaveAccessibleDescription(/Flywheel/);
  expect(speedControls()).toHaveAccessibleDescription(
    /Sunburst \(you\) selected.*Peak selected/,
  );
  const updated = colors(after);
  expect({
    badgeTintPreserved: updated.badge === before.badge,
    localMapColor: updated.local,
    peerMapColor: updated.peer,
  }).toEqual({
    badgeTintPreserved: true,
    localMapColor: before.local,
    peerMapColor: before.peer,
  });
});

it("shows the tile status tooltip on keyboard focus and dismisses it on blur", () => {
  const map = show();
  const tile = map.target(OPEN_HILLS);
  act(() => tile.focus());
  expect(tile).toHaveFocus();
  expect(screen.getByRole("tooltip")).toHaveTextContent("Hills");
  expect(tile).toHaveAccessibleDescription(
    screen.getByRole("tooltip").textContent!,
  );
  act(() => screen.getByRole("button", { name: "Map layers" }).focus());
  expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
});

it.each([360, 390])(
  "initially shows useful owned land while keeping the capital visible at %ipx",
  (width) => {
    jest
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockReturnValue(width);
    const map = show();
    const owned = screen
      .getAllByRole<HTMLButtonElement>("button")
      .filter((tile) => tile.dataset.owned === "true");
    const visible = owned.filter((tile) =>
      fullyVisible(tile, map.stage, width),
    );
    // No translation can fit more than a window of this many centers. Eight
    // centers span at least 288px on this board, plus the two half cells.
    expect(owned).toHaveLength(11);
    const xs = owned
      .map((tile) => {
        expect(Number.parseFloat(tile.style.width)).toBe(96);
        return tileCenter(tile, map.stage).x;
      })
      .sort((a, b) => a - b);
    const maximum = Math.max(
      ...xs.map(
        (left) => xs.filter((x) => x >= left && x <= left + width - 96).length,
      ),
    );
    expect(maximum).toBe(width === 360 ? 7 : 8);
    expect(visible).toHaveLength(maximum);
    // Every wired tile touching the capital is on screen.
    const beside = owned.filter((tile) => {
      const [q, r] = tile.dataset.mapTarget!.split(":").slice(1).map(Number);
      return Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) === 1;
    });
    expect(beside).toHaveLength(4);
    expect(beside.every((tile) => visible.includes(tile))).toBe(true);
    const capital = map.target(HOME);
    expect(fullyVisible(capital, map.stage, width)).toBe(true);
    // Keep a full cell from the edge to its center, including the city artwork.
    const { x, y } = tileCenter(capital, map.stage);
    expect(Math.min(x, width - x, y, 900 - y)).toBeGreaterThanOrEqual(96);
    expect(Number.parseFloat(capital.style.width)).toBe(96);
  },
);

it("initially shows all company land and the nearest town on desktop", () => {
  const map = show();
  const owned = screen
    .getAllByRole<HTMLButtonElement>("button")
    .filter((tile) => tile.dataset.owned === "true");
  expect(
    owned.filter((tile) => fullyVisible(tile, map.stage, 1280)),
  ).toHaveLength(
    regionalMapViews(map.store.getState().game).filter(({ owned }) => owned)
      .length,
  );
  expect(fullyVisible(map.target(NEAREST_TOWN), map.stage, 1280)).toBe(true);
});

it("keeps a resumed selected tile a full cell from the phone viewport edges", () => {
  jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(360);
  const map = show(1e9, false, SITE);
  const selected = map.target(SITE);
  const cellWidth = Number.parseFloat(selected.style.width);
  expect(selected).toHaveAttribute("aria-pressed", "true");
  expect(tileCenter(selected, map.stage).x).toBeGreaterThanOrEqual(cellWidth);
  expect(tileCenter(selected, map.stage).x).toBeLessThanOrEqual(
    360 - cellWidth,
  );
});

it("keeps focus from following a rejected map arrow", () => {
  const first = SITE;
  const map = show(
    1e9,
    false,
    first,
    undefined,
    false,
    undefined,
    false,
    (id) => id !== first,
  );
  const control = map.target(first);
  act(() => control.focus());
  fireEvent.keyDown(control, { key: "ArrowRight" });
  expect(map.onSelect).toHaveBeenCalledWith(
    expect.not.stringMatching(first),
    undefined,
  );
  expect(control).toHaveFocus();
});

it("keeps focus, arrows and repeated activation keys free of purchases", () => {
  const map = show();
  const tile = map.firstCandidate();
  act(() => tile.focus());
  expect(fireEvent.keyDown(tile, { key: "Enter", repeat: true })).toBe(false);
  expect(fireEvent.keyDown(tile, { key: " ", repeat: true })).toBe(false);
  fireEvent.keyDown(tile, { key: "ArrowRight" });
  const selectedId =
    map.onSelect.mock.calls[map.onSelect.mock.calls.length - 1][0];
  expect(map.target(selectedId)).toHaveFocus();
  expect(map.target(selectedId)).not.toBe(tile);
  expect(map.store.getState().game.regionalConnections).toBeUndefined();
  expect(map.onSelect.mock.calls.some((call) => call[1] === true)).toBe(false);
  expect(
    screen
      .getAllByRole("button")
      .filter(
        (button) =>
          button.tabIndex === 0 && button.hasAttribute("data-map-target"),
      ),
  ).toHaveLength(1);
  fireEvent.keyDown(map.target(selectedId), { key: "Escape" });
  expect(map.target(selectedId)).not.toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "Map layers" })).toHaveFocus();
});

it("suppresses clicks after panning and a second touch, and allows the next deliberate tap", () => {
  const map = show();
  const tile = map.firstCandidate();
  const id = idOf(tile);
  const activations = () =>
    map.onSelect.mock.calls.filter(([, activate]) => activate).length;
  fireEvent.pointerDown(tile, { pointerId: 1, clientX: 100, clientY: 100 });
  fireEvent.pointerMove(tile, { pointerId: 1, clientX: 130, clientY: 120 });
  fireEvent.pointerUp(tile, { pointerId: 1, clientX: 130, clientY: 120 });
  fireEvent.click(tile, { detail: 1 });
  expect(activations()).toBe(0);
  fireEvent.pointerDown(tile, { pointerId: 1 });
  fireEvent.pointerDown(tile, { pointerId: 2 });
  fireEvent.pointerUp(tile, { pointerId: 2 });
  fireEvent.pointerUp(tile, { pointerId: 1 });
  fireEvent.click(tile, { detail: 1 });
  expect(activations()).toBe(0);
  tap(tile);
  expect(activations()).toBe(1);
  expect(map.onSelect).toHaveBeenLastCalledWith(id, true);
  expect(map.store.getState().game.regionalConnections).toBeUndefined();
});

it("only reads the viewport again for touch pinch when its layout may have moved", () => {
  show();
  const viewport = screen.getByRole("region", { name: "Regional map" });
  const box = jest
    .spyOn(viewport, "getBoundingClientRect")
    .mockImplementation(
      () => ({ left: 0, top: 0, width: 1280, height: 900 }) as DOMRect,
    );
  const touch = (pointerId: number, clientX: number) => ({
    pointerId,
    clientX,
    clientY: 400,
    pointerType: "touch",
  });
  fireEvent.pointerDown(viewport, touch(1, 500));
  fireEvent.pointerDown(viewport, touch(2, 550));
  box.mockClear();
  fireEvent.pointerMove(viewport, touch(2, 560));
  fireEvent.pointerMove(viewport, touch(1, 490));
  expect(Number(viewport.getAttribute("data-camera-scale"))).toBeCloseTo(
    0.875 * 1.4,
  );
  expect(box).not.toHaveBeenCalled();

  box.mockImplementation(
    () => ({ left: 32, top: 0, width: 1280, height: 900 }) as DOMRect,
  );
  fireEvent.scroll(window);
  fireEvent.pointerMove(viewport, touch(2, 570));
  fireEvent.pointerMove(viewport, touch(2, 575));
  expect(box).toHaveBeenCalledTimes(1);

  fireEvent.pointerCancel(viewport, touch(2, 575));
  fireEvent.pointerDown(viewport, touch(3, 590));
  expect(box.mock.calls.length).toBeGreaterThan(1);
  box.mockClear();
  fireEvent.pointerMove(viewport, touch(3, 595));
  expect(box).not.toHaveBeenCalled();
});

it("shares pending cash with the surface, prevents duplicates, and waits for authoritative ownership after the receipt", async () => {
  const cash = 5e6;
  const map = show(cash);
  const host = fakeHost();
  const game = map.store.getState().game;
  const views = regionalMapViews(game);
  const quotes = regionalConnectionQuotes(game, views);
  const prices = (id: TerritoryTileId) => quotes.get(id)!.price;
  const ids = views
    .filter(
      ({ tile, connectable, owned, facility }) =>
        connectable && !owned && !facility && !tile.city,
    )
    .map(({ tile }) => tile.id)
    .filter((id) => prices(id) <= cash);
  const [other, tile] = ids;
  expect(prices(other) + prices(tile)).toBeGreaterThan(cash);
  const status = () =>
    screen.getByRole("status", { name: "Surface purchase result" });
  map.setOtherTile(other);
  fireEvent.click(screen.getByTestId("other-buy"));
  expect(host.submit).toHaveBeenCalledTimes(1);
  expect(status()).toHaveTextContent(/Connecting/);
  fireEvent.click(screen.getByTestId("other-buy"));
  await act(async () => Promise.resolve());
  expect(host.submit).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId("other-buy")).toHaveTextContent(/already pending/);
  map.setOtherTile(tile);
  fireEvent.click(screen.getByTestId("other-buy"));
  expect(host.submit).toHaveBeenCalledTimes(1);
  expect(status()).toHaveTextContent("Not enough available cash");
  await act(async () => host.complete());
  expect(ownsRegionalTile(map.store.getState().game, other)).toBe(false);
  const quote = regionalConnectionQuote(map.store.getState().game, other)!;
  act(() => {
    map.store.dispatch(
      acquireTile({ tileId: other, quoteKey: quote.quoteKey }),
    );
  });
  expect(status()).toHaveTextContent("Connection construction started");
  expect(screen.getByTestId("other-buy")).toHaveTextContent("committed 0");
});

it("releases a surface purchase commitment when the host rejects, and clears it on loading another run", async () => {
  const map = show();
  const host = fakeHost();
  const game = map.store.getState().game;
  const id = regionalMapViews(game).find(
    ({ tile, connectable, owned, facility }) =>
      connectable && !owned && !facility && !tile.city,
  )!.tile.id;
  const status = () =>
    screen.getByRole("status", { name: "Surface purchase result" });
  map.setOtherTile(id);
  fireEvent.click(screen.getByTestId("other-buy"));
  expect(host.submit).toHaveBeenCalledTimes(1);
  expect(status()).toHaveTextContent(/Connecting/);
  await act(async () => host.reject());
  expect(status()).toHaveTextContent("Another utility claimed this tile");
  expect(screen.getByTestId("other-buy")).toHaveTextContent("committed 0");
  act(() => {
    map.store.dispatch({ type: "test/load" });
  });
  expect(status()).not.toHaveTextContent("claimed");
});

function layerToggleLayout() {
  // JSDOM has no layout. Only the visible toolbar button needs a client rect.
  const layers = screen.getByRole("button", { name: "Map layers" });
  expect(layers).toBeVisible();
  jest
    .spyOn(layers, "getClientRects")
    .mockReturnValue([{}] as unknown as DOMRectList);
  return layers;
}

it("lets controller Up leave the highlighted Map layers lesson without taking away keyboard map entry", () => {
  render(<button>Next</button>);
  const next = screen.getByRole("button", { name: "Next" });
  const map = show();
  const layers = layerToggleLayout();
  jest
    .spyOn(next, "getClientRects")
    .mockReturnValue([{}] as unknown as DOMRectList);
  for (const [top, button] of [
    [0, next],
    [100, layers],
  ] as const) {
    jest.spyOn(button, "getBoundingClientRect").mockReturnValue({
      left: 0,
      right: 80,
      width: 80,
      top,
      bottom: top + 40,
      height: 40,
    } as DOMRect);
  }
  act(() => layers.focus());
  act(() => moveInputFocus("up", document.body));
  expect(map.target(HOME)).toHaveFocus();

  layers.classList.add("tutorialTarget");
  act(() => layers.focus());
  act(() => moveInputFocus("up", document.body));
  expect(next).toHaveFocus();

  act(() => layers.focus());
  fireEvent.keyDown(layers, { key: "ArrowUp" });
  expect(map.target(HOME)).toHaveFocus();
});

it("lets controller Up return from Map layers to an active Pan or Zoom objective", () => {
  render(
    <div className="tutorialHud">
      <button data-tutorial-controller-objective="">Next</button>
    </div>,
  );
  const next = screen.getByRole("button", { name: "Next" });
  jest
    .spyOn(next, "getClientRects")
    .mockReturnValue([{}] as unknown as DOMRectList);
  const map = show();
  const layers = layerToggleLayout();
  expect(layers).not.toHaveClass("tutorialTarget");
  const up = (scope = document.body) => {
    act(() => layers.focus());
    act(() => moveInputFocus("up", scope));
  };

  up(screen.getByLabelText("Terrain and grid facilities"));
  expect(map.target(HOME)).toHaveFocus();
  next.hidden = true;
  up();
  expect(map.target(HOME)).toHaveFocus();
  next.hidden = false;
  act(() => layers.focus());
  fireEvent.keyDown(layers, { key: "ArrowUp" });
  expect(map.target(HOME)).toHaveFocus();
  up();
  expect(next).toHaveFocus();
});

it("closes inspection and deselects with one Escape on the map", () => {
  const map = show(1e9, true);
  layerToggleLayout();
  const tile = map.firstCandidate();
  fireEvent.keyDown(tile, { key: "Escape" });
  expect(map.closeInspection).toHaveBeenCalledTimes(1);
  expect(map.target(HOME)).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("button", { name: "Map layers" })).toHaveFocus();
});

it("returns focus to the map layers control after closing inspection, then releases Escape", () => {
  const map = show(1e9, true);
  const layers = layerToggleLayout();
  const tile = map.target(HOME);
  act(() => tile.focus());
  expect(fireEvent.keyDown(tile, { key: "Escape" })).toBe(false);
  expect(map.closeInspection).toHaveBeenCalledTimes(1);
  expect(tile).toHaveAttribute("aria-pressed", "false");
  expect(layers).toHaveFocus();
  // The next Back belongs to the game's global navigation again.
  expect(fireEvent.keyDown(layers, { key: "Escape" })).toBe(true);
});

it("shifts weather with the ground when the camera pans", () => {
  const map = show();
  const initialTransform = map.stage.style.transform;
  const anchored = () => {
    const match = map.stage.style.transform.match(
      /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/,
    );
    expect(match).not.toBeNull();
    const style = map.viewport.style;
    const scale = Number(style.getPropertyValue("--map-weather-scale"));
    const offsetX = parseFloat(
      style.getPropertyValue("--map-weather-offset-x"),
    );
    const offsetY = parseFloat(
      style.getPropertyValue("--map-weather-offset-y"),
    );
    expect(scale).toBeCloseTo(Number(map.viewport.dataset.cameraScale), 8);
    expect(offsetX * scale).toBeCloseTo(Number(match![1]), 5);
    expect(offsetY * scale).toBeCloseTo(Number(match![2]), 5);
  };
  anchored();
  fireEvent.pointerDown(map.viewport, {
    clientX: 80,
    clientY: 80,
    pointerId: 1,
  });
  fireEvent.pointerMove(map.viewport, {
    clientX: 140,
    clientY: 30,
    pointerId: 1,
  });
  fireEvent.pointerUp(map.viewport, {
    clientX: 140,
    clientY: 30,
    pointerId: 1,
  });
  expect(map.stage.style.transform).not.toBe(initialTransform);
  anchored();
});

it("masks weather to the board's own footprint while the camera moves", () => {
  const map = show();
  const style = map.viewport.style;
  const ground = () =>
    (["left", "top", "right", "bottom"] as const).map((side) =>
      parseFloat(style.getPropertyValue(`--map-weather-ground-${side}`)),
    );
  const points = boardViews(map.store.getState().game).map(({ tile }) =>
    hexCenter(tile),
  );
  const margin = HexGeometry.HEX_WIDTH / 2;
  const footprint = [
    Math.min(...points.map(({ x }) => x)) - margin,
    Math.min(...points.map(({ y }) => y)) - margin,
    Math.max(...points.map(({ x }) => x)) + margin,
    Math.max(...points.map(({ y }) => y)) + margin,
  ];
  expect(ground()).toEqual(footprint);
  // The mask image is the union of the tiles' hex faces as a data URI, pinned to
  // the board box, not a gradient rectangle around it.
  const footprintMask = style.getPropertyValue("--map-weather-footprint");
  expect(footprintMask).toMatch(/^url\("data:image\/svg\+xml,/);
  const cameraBefore = style.getPropertyValue("--map-weather-offset-x");
  fireEvent.pointerDown(map.viewport, {
    clientX: 80,
    clientY: 80,
    pointerId: 1,
  });
  fireEvent.pointerMove(map.viewport, {
    clientX: 140,
    clientY: 30,
    pointerId: 1,
  });
  fireEvent.pointerUp(map.viewport, {
    clientX: 140,
    clientY: 30,
    pointerId: 1,
  });
  // Panning moves the camera variables while the ground rectangle stays on the board.
  expect(style.getPropertyValue("--map-weather-offset-x")).not.toBe(
    cameraBefore,
  );
  expect(ground()).toEqual(footprint);
});

it("hands the phone camera back to a drag during a tile inspection shift", () => {
  jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(390);
  jest.useFakeTimers();
  try {
    const map = show();
    const initial = map.stage.style.transform;
    tap(map.target(HOME));
    act(() => jest.advanceTimersByTime(64));
    const shifting = map.stage.style.transform;
    expect(shifting).not.toBe(initial);

    fireEvent.pointerDown(map.viewport, { clientX: 100 });
    fireEvent.pointerMove(map.viewport, { clientX: 140 });
    fireEvent.pointerUp(map.viewport, { clientX: 140 });
    const dragged = map.stage.style.transform;
    expect(dragged).not.toBe(shifting);
    act(() => jest.advanceTimersByTime(300));
    expect(map.stage.style.transform).toBe(dragged);
  } finally {
    jest.useRealTimers();
  }
});

it("keeps phone targets large and unaffordable land inspectable without spending", async () => {
  jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(360);
  const cash = 1e6;
  const map = show(cash);
  const game = map.store.getState().game;
  const tile = map.firstCandidate((button) => {
    const quote = regionalConnectionQuote(game, idOf(button));
    if (!quote) throw new Error(`Missing connection quote for ${idOf(button)}`);
    return quote.price > cash;
  });
  if (!tile) throw new Error("No exposed unaffordable connection at 360px");
  const id = idOf(tile);
  expect(Number.parseFloat(tile.style.width)).toBe(96);
  expect(Number.parseFloat(tile.style.height)).toBeGreaterThanOrEqual(44);
  expect(map.viewport).toHaveAttribute("data-camera-scale", "0.75");
  tap(tile);
  expect(map.onSelect).toHaveBeenLastCalledWith(id, true);
  // The shared phone sheet occupies at most 62%; leave the selected hex above it.
  await waitFor(() => {
    expect(tileCenter(tile, map.stage).y).toBeLessThan(900 * 0.38);
  });
  expect(ownsRegionalTile(map.store.getState().game, id)).toBe(false);
  expect(map.store.getState().game.regionalConnections).toBeUndefined();
});

it("keeps an unselected map unselected across game updates with one reachable tile", () => {
  const map = show();
  const tile = map.target(HOME);
  fireEvent.keyDown(tile, { key: "Escape" });
  const targets = () =>
    screen
      .getAllByRole<HTMLButtonElement>("button")
      .filter((button) => button.hasAttribute("data-map-target"));
  expect(
    targets().filter(
      (button) => button.getAttribute("aria-pressed") === "true",
    ),
  ).toHaveLength(0);
  expect(targets().filter((button) => button.tabIndex === 0)).toHaveLength(1);
  const camera = { ...map.viewport.dataset };
  act(() => {
    map.store.dispatch(delta({ speed: "NORMAL" }));
  });
  expect(
    targets().filter(
      (button) => button.getAttribute("aria-pressed") === "true",
    ),
  ).toHaveLength(0);
  expect({ ...map.viewport.dataset }).toEqual(camera);
  expect(map.onSelect).not.toHaveBeenCalled();
});

function enable3D() {
  const descriptor = Object.getOwnPropertyDescriptor(
    window,
    "WebGL2RenderingContext",
  );
  Object.defineProperty(window, "WebGL2RenderingContext", {
    configurable: true,
    value: class {},
  });
  return () => {
    if (descriptor)
      Object.defineProperty(window, "WebGL2RenderingContext", descriptor);
    else Reflect.deleteProperty(window, "WebGL2RenderingContext");
  };
}
it("retains wire topology through power ticks and camera movement, then updates after a connection", () => {
  const topology = jest.spyOn(HexGeometry, "hexWires");
  const map = show();
  const firstPasses = topology.mock.calls.length;
  const centers = jest.spyOn(HexGeometry, "hexCenter");
  centers.mockClear();
  act(() => {
    map.store.dispatch(delta({ speed: "NORMAL" }));
  });
  // A clock update leaves every tile where it was, so no center is recomputed.
  expect(centers).toHaveBeenCalledTimes(0);
  fireEvent.wheel(map.viewport, { deltaX: 1, deltaY: 1 });
  expect(topology).toHaveBeenCalledTimes(firstPasses);
  const game = map.store.getState().game;
  const connectable = regionalMapViews(game).find(
    ({ tile, connectable, owned }) => connectable && !owned && !tile.city,
  )!.tile.id;
  const quote = regionalConnectionQuote(game, connectable)!;
  act(() => {
    map.store.dispatch(
      acquireTile({ tileId: connectable, quoteKey: quote.quoteKey }),
    );
  });
  expect(topology.mock.calls.length).toBeGreaterThan(firstPasses);
});

it("consumes trackpad pinch without forwarding browser zoom", () => {
  const map = show();
  const before = Number(map.viewport.dataset.cameraScale);
  const zoom = new WheelEvent("wheel", {
    bubbles: true,
    cancelable: true,
    ctrlKey: true,
    deltaY: 50,
  });
  fireEvent(map.viewport, zoom);
  expect(zoom.defaultPrevented).toBe(true);
  expect(Number(map.viewport.dataset.cameraScale)).toBeLessThan(before);
});

it("applies Safari trackpad gesture scales across renders", () => {
  const map = show();
  const scale = Number(map.viewport.dataset.cameraScale);
  function gesture(type: string, magnification: number) {
    const event = Object.assign(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: 400,
        clientY: 300,
      }),
      { scale: magnification },
    );
    fireEvent(map.viewport, event);
    return event;
  }
  expect(gesture("gesturestart", 1).defaultPrevented).toBe(true);
  expect(gesture("gesturechange", 1.2).defaultPrevented).toBe(true);
  expect(Number(map.viewport.dataset.cameraScale)).toBeCloseTo(scale * 1.2);
  gesture("gesturechange", 1.5);
  expect(Number(map.viewport.dataset.cameraScale)).toBeCloseTo(scale * 1.5);
  gesture("gestureend", 1.5);
});

it("leaves uncaptured pointer exits to the browser", () => {
  const map = show();
  const before = { ...map.viewport.dataset };
  const tile = map.target(HOME);
  fireEvent.pointerDown(tile, { clientX: 20, clientY: 20, buttons: 1 });
  fireEvent.pointerLeave(map.viewport, {
    clientX: -1,
    clientY: 20,
    buttons: 1,
  });
  fireEvent.pointerMove(tile, { clientX: 65, clientY: 20, buttons: 0 });
  expect({ ...map.viewport.dataset }).toEqual(before);
});
it("clears the inspector inset from the owning stage when the map unmounts", () => {
  jest.spyOn(HTMLElement.prototype, "offsetTop", "get").mockReturnValue(56);
  const map = show();
  const gameStage = screen.getByTestId("game-stage");
  expect(gameStage).toHaveStyle("--territory-map-inset: 56px");
  map.unmount();
  expect(gameStage.style.getPropertyValue("--territory-map-inset")).toBe("");
});

it("announces loading before the scene draws and clears the notice when ready", async () => {
  const restore = enable3D();
  let resolveScene!: () => void;
  mockSceneGate = new Promise<void>((resolve) => {
    resolveScene = resolve;
  });
  try {
    show();
    expect(screen.getByRole("status", { name: "3D map" })).toHaveTextContent(
      "Loading 3D map",
    );
    mockSceneGate = undefined;
    resolveScene();
    await screen.findByTestId("map-scene");
    expect(
      screen.queryByRole("status", { name: "3D map" }),
    ).not.toBeInTheDocument();
  } finally {
    mockSceneGate = undefined;
    resolveScene();
    restore();
  }
});

it("hovers and activates the hex under the pointer while keyboard and explicit price labels keep their own targets", async () => {
  const restore = enable3D();
  try {
    const map = show();
    await screen.findByTestId("map-scene");
    const facility = regionalMapViews(map.store.getState().game).find(
      (view) => view.operatingFacility,
    )!;
    const ground = map.firstCandidate(),
      model = map.target(facility.tile.id);
    fireEvent.pointerMove(model, { pointerId: 1, clientX: 90, clientY: 90 });
    fireEvent.pointerMove(model, { pointerId: 1, clientX: 100, clientY: 100 });
    await waitFor(() =>
      expect(model).toHaveAttribute("data-model-hovered", "true"),
    );
    expect(hoverColor(model)).toBe("var(--interactive-blue)");
    expect(ground).not.toHaveAttribute("data-model-hovered");
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      facility.facility!.name,
    );
    expect(model).not.toHaveAttribute("title");
    tap(model);
    expect(map.onSelect).toHaveBeenLastCalledWith(facility.tile.id, true);
    expect(map.store.getState().game.regionalConnections).toBeUndefined();
    fireEvent.pointerLeave(map.viewport);
    expect(model).not.toHaveAttribute("data-model-hovered");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    const company = map.target(NEAREST_TOWN),
      companyLabel = within(company).getByText("Waterbury");
    fireEvent.pointerMove(companyLabel, {
      pointerId: 1,
      clientX: 100,
      clientY: 100,
    });
    await waitFor(() =>
      expect(company).toHaveAttribute("data-model-hovered", "true"),
    );
    expect(hoverColor(company)).toBe("var(--territory-owner-municipal)");
  } finally {
    restore();
  }
});

function changeMockRendererState(state: RendererState) {
  // The renderer callback updates React outside a DOM event.
  // eslint-disable-next-line testing-library/no-unnecessary-act
  act(() => mockSetRendererState(state));
}

it("requires a fresh tile press when the renderer recovers during a gesture", async () => {
  const restore = enable3D();
  try {
    const map = show();
    await screen.findByTestId("map-scene");
    const candidate = map.firstCandidate();
    const id = idOf(candidate);
    const gesture = { pointerId: 1, clientX: 100, clientY: 100 };

    changeMockRendererState("lost");
    fireEvent.pointerDown(map.viewport, gesture);
    changeMockRendererState("ready");
    fireEvent.pointerUp(map.viewport, gesture);
    fireEvent.click(map.viewport, { detail: 1, ...gesture });
    expect(ownsRegionalTile(map.store.getState().game, id)).toBe(false);

    tap(candidate);
    expect(map.target(id)).toHaveAttribute("aria-pressed", "true");
    expect(ownsRegionalTile(map.store.getState().game, id)).toBe(false);
  } finally {
    restore();
  }
});

it("offers a reload and keeps keyboard inspection available when the lazy scene fails", async () => {
  const restore = enable3D();
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  mockSceneError = true;
  try {
    const map = show();
    expect(
      await screen.findByText("The 3D map couldn’t load."),
    ).toHaveAttribute("role", "status");
    expect(screen.getByRole("button", { name: "Reload page" })).toBeEnabled();
    const tile = map.target(SITE);
    act(() => tile.focus());
    await userEvent.setup().keyboard("{Enter}");
    expect(map.onSelect).toHaveBeenLastCalledWith(idOf(tile), true);
  } finally {
    restore();
  }
});

it("opens the actions for the hovered tile on right-click and for the focused tile from the keyboard", async () => {
  const restore = enable3D();
  try {
    const map = show();
    await screen.findByTestId("map-scene");
    const site = map.target(SITE),
      city = map.target(HOME);

    expect(fireEvent.contextMenu(site, { clientX: 100, clientY: 120 })).toBe(
      false,
    );
    expect(map.onTileMenu).toHaveBeenLastCalledWith({
      key: SITE,
      left: 100,
      top: 120,
    });
    expect(site).toHaveFocus();
    expect(fireEvent.keyDown(city, { key: "F10", shiftKey: true })).toBe(false);
    expect(map.onTileMenu).toHaveBeenLastCalledWith(
      expect.objectContaining({ key: HOME }),
    );
    // Opening the menu moves focus and its highlight, without activating inspection.
    expect(map.onSelect.mock.calls).toEqual([
      [SITE, undefined],
      [HOME, undefined],
    ]);
  } finally {
    restore();
  }
});

it.each([
  ["forest", "−20%", "false"],
  ["mountain", "+29%", "true"],
] as const)(
  "shows the estimated wind output modifier on a co-op %s site",
  (terrain, modifier, favorable) => {
    const { game, tiles } = coopBoardGame(["forest", "mountain"]);
    const id = tiles[terrain];
    const wind = projectCatalogue(game, 20e6, false).find(
      ({ name }) => name === "Wind",
    )!;
    const quote = projectSiteQuote(game, selectProject(wind), id);
    if (!quote.facility) throw new Error(quote.reason);
    const map = show(
      1e9,
      false,
      id,
      new Map([[id, quote]]),
      false,
      undefined,
      false,
      undefined,
      game,
    );
    const target = map.target(id);
    expect(target).toHaveAccessibleName(
      expect.stringContaining(`${modifier} estimated output vs flat terrain`),
    );
    expect(within(target).getByText(modifier)).toHaveAttribute(
      "data-favorable",
      favorable,
    );
  },
);

it("shows the inherited dam capacity on water even when Hydro is too large", () => {
  loadSimData("SF");
  const game = createWorld(
    LEGACY_DAM_TEST_SPEC,
    coopSeats(4),
    "hydro-placement",
    "opening",
  ).grids[0];
  const water = "frontier:-1:-1";
  // Use the real inherited dam and quotes, with freshwater at the map boundary.
  const views = multiplayerTerritoryViews(game).map((view) =>
    view.tile.id === water
      ? { ...view, tile: { ...view.tile, terrain: "lake" as const } }
      : view,
  );
  const dam = views.find(({ tile }) => tile.id === water)!.tile;
  expect(dam.hydroSiteId).toBeUndefined();
  expect(dam.inheritedDam?.hydroSiteId).toBe("kelly-ridge-us");
  const store = configureStore({ reducer: { game: () => game } });
  const surface = (peakW: number) => {
    const project = { name: "Hydro", fuel: "Hydro", peakW } as const;
    return (
      <Provider store={store}>
        <TerritoryTilePurchasesProvider game={game}>
          <TerritoryHexMap
            game={game}
            views={views}
            project={project}
            projectPlanning
            projectSites={projectMapSites(game, project, views)}
            selected={water}
            onSelect={jest.fn()}
          />
        </TerritoryTilePurchasesProvider>
      </Provider>
    );
  };
  const { rerender } = render(surface(1e6));
  const selected = () =>
    screen.getByRole("button", { pressed: true, name: /Inspect/ });
  expect(selected()).toHaveAccessibleName(/Already connected/);
  rerender(surface(2e6));
  expect(selected()).toHaveAccessibleName(
    /Hydro is too large for this site\. Up to 1MW here\./,
  );
});

it("states no total wait for a route priced in the starting grid", () => {
  loadSimData("SF");
  const game = createWorld(
    LEGACY_DAM_TEST_SPEC,
    coopSeats(4),
    "starting-route",
    "opening",
  ).grids[0];
  const views = multiplayerTerritoryViews(game);
  const site = views.find(
    ({ tile, route }) =>
      route?.tileIds.length === 2 && tile.terrain === "plains",
  )!.tile.id;
  const project = { name: "Solar", fuel: "Sun", peakW: 1e6 } as const;
  const store = configureStore({ reducer: { game: () => game } });
  render(
    <Provider store={store}>
      <TerritoryTilePurchasesProvider game={game}>
        <TerritoryHexMap
          game={game}
          views={views}
          project={project}
          projectPlanning
          projectSites={projectMapSites(game, project, views)}
          selected={site}
          onSelect={jest.fn()}
        />
      </TerritoryTilePurchasesProvider>
    </Provider>,
  );
  const selected = screen.getByRole("button", {
    pressed: true,
    name: /Inspect/,
  });
  expect(selected).toHaveAccessibleName(/Connection included · 2 tiles/);
  expect(selected).not.toHaveAccessibleName(/Instant total/);
});

/** Water with no named dam, away from towns and other companies. */
const sceneryWater = (game: GameType, terrain: "lake" | "river") =>
  regionalMapViews(game).find(
    ({ tile, facility, reserved, ownerKey }) =>
      !facility &&
      !reserved &&
      !ownerKey &&
      !tile.city &&
      !tile.urbanRiver &&
      !tile.hydroSiteId &&
      tile.terrain === terrain,
  )!;

it("brings an off-screen project site into view without moving a chosen one", () => {
  // A short map, so the two farthest dams cannot share the screen.
  jest.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  const opening = createGame({ scenarioId: 117, seed: 123 });
  const game = { ...opening, date: { ...opening.date, year: 1942 } };
  const views = regionalMapViews(game);
  const store = configureStore({ reducer: { game: () => game } });
  const surface = (project?: ProjectSelection, selected?: TerritoryTileId) => (
    <Provider store={store}>
      <TerritoryTilePurchasesProvider game={game}>
        <TerritoryHexMap
          game={game}
          views={views}
          project={project}
          projectPlanning={!!project}
          projectSites={project && projectMapSites(game, project, views)}
          selected={selected}
          onSelect={jest.fn()}
        />
      </TerritoryTilePurchasesProvider>
    </Provider>
  );
  const { rerender } = render(surface());
  const viewport = screen.getByRole("region", { name: "Regional map" });
  // eslint-disable-next-line testing-library/no-node-access
  const stage = viewport.querySelector<HTMLElement>(".territoryMapStage")!;
  const camera = () => stage.style.transform;
  const opened = camera();

  // Coal can use land beside the city, which is already on screen.
  rerender(surface({ name: "Coal", fuel: "Coal", peakW: 1e6 }));
  expect(camera()).toBe(opened);
  rerender(surface());

  // Every dam is at least 13 hexes away. The nearest to hold 1MW is Upper River.
  const hydro = { name: "Hydro", fuel: "Hydro", peakW: 1e6 } as const;
  rerender(surface(hydro));
  const dam = "frontier:16:-11";
  // eslint-disable-next-line testing-library/no-node-access
  const site = stage.querySelector<HTMLButtonElement>(
    `[data-map-target="${dam}"][data-project-site]`,
  )!;
  expect(site).toBeInTheDocument();
  const center = tileCenter(site, stage);
  expect(center.x).toBeGreaterThan(0);
  expect(center.x).toBeLessThan(viewport.clientWidth);
  expect(center.y).toBeGreaterThan(0);
  expect(center.y).toBeLessThan(viewport.clientHeight);

  // Resizing past the chosen dam's limit leaves the camera on it.
  rerender(surface(hydro, dam));
  const chosen = camera();
  rerender(surface({ ...hydro, peakW: 100e6 }, dam));
  expect(camera()).toBe(chosen);
});

it("offers Hydro crossing connections only when the river can be claimed", () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const views = regionalMapViews(game);
  const river = sceneryWater(game, "river");
  const tile = { ...river.tile, waterRightOfWay: true };
  const store = configureStore({ reducer: { game: () => game } });
  const surface = (owned: boolean) => (
    <Provider store={store}>
      <TerritoryTilePurchasesProvider game={game}>
        <TerritoryHexMap
          game={game}
          views={views.map((view) =>
            view.tile.id === river.tile.id
              ? { ...view, tile, owned, connectable: !owned }
              : view,
          )}
          project={{ name: "Hydro", fuel: "Hydro", peakW: 20e6 }}
          projectPlanning
          projectSites={new Map()}
          selected={tile.id}
          onSelect={jest.fn()}
        />
      </TerritoryTilePurchasesProvider>
    </Provider>
  );
  const { rerender } = render(surface(false));
  const crossing = screen.getByRole("button", {
    name: /Inspect River · Connect to cross/,
    pressed: true,
  });
  rerender(surface(true));
  expect(crossing).toHaveAccessibleName("Inspect River · Not a hydro site.");
});

it("names scenery water without calling it a building site", () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const shore = sceneryWater(game, "lake").tile;
  const river = sceneryWater(game, "river").tile;
  const idle = show(1e9, false, shore.id);
  expect(idle.target(shore.id)).toHaveAccessibleName("Inspect Lake on map");
  idle.unmount();

  const hydro = {
    name: "Hydro" as const,
    fuel: "Hydro" as const,
    peakW: 20e6,
  };
  const placing = show(1e9, false, shore.id, new Map(), false, hydro);
  expect(placing.target(shore.id)).toHaveAccessibleName(
    /Inspect Lake · Not a hydro site/,
  );
  expect(placing.target(shore.id)).not.toHaveAccessibleName(/Building site/);
  placing.unmount();

  const channel = show(1e9, false, river.id, new Map(), false, hydro);
  expect(channel.target(river.id)).toHaveAccessibleName(
    /Inspect River · Not a hydro site/,
  );
  expect(channel.target(river.id)).not.toHaveAccessibleName(/Building site/);
});

it("names a hydro site and its cap before a dam is placed", () => {
  const game = createGame({ scenarioId: 107, seed: 123 });
  loadSimData("CAMountains");
  const austin = regionalMapViews(game).find(
    (view) => view.tile.hydroSiteId === "austin-us",
  )!.tile;
  const map = show(
    1e9,
    false,
    austin.id,
    undefined,
    false,
    undefined,
    false,
    undefined,
    game,
  );
  const button = map.target(austin.id);
  expect(button).toHaveAccessibleName(/Austin.* · 20MW/);
  expect(button).not.toHaveAccessibleName(/Building site/);
  expect(button).toHaveAccessibleDescription(/Austin.* · 20MW/);
  expect(button).not.toHaveAccessibleDescription(/No compatible technology/);
  expect(button.getAttribute("data-tooltip")).toMatch(/Austin.* · 20MW/);
  expect(button.getAttribute("data-tooltip")).not.toMatch(
    /Building site|No compatible technology/,
  );
});

function showNamedHydroMap() {
  const game = createGame({ scenarioId: 100, seed: 931 });
  loadSimData("CAMountains");
  game.location = LOCATIONS.CAMountains;
  currentTick(game)!.cash = 1e9;
  const project = {
    name: "Hydro" as const,
    fuel: "Hydro" as const,
    peakW: 50e6,
  };
  const views = regionalMapViews(game);
  const sites = projectMapSites(game, project, views);
  const tigerCreek = views.find(
    (view) => view.tile.hydroSiteId === "tiger-creek-us",
  )!.tile.id;
  const saltSprings = views.find(
    (view) => view.tile.hydroSiteId === "salt-springs-us",
  )!.tile.id;
  const store = configureStore({
    reducer: {
      game: reducer,
      ui: (state: { evidenceRunId: number } = { evidenceRunId: 1 }) => state,
    },
    preloadedState: { game, ui: { evidenceRunId: 1 } },
  });
  function Workspace() {
    const live = useAppSelector((state) => state.game);
    const [selected, select] = React.useState(tigerCreek);
    return (
      <TerritoryTilePurchasesProvider game={live}>
        <button type="button" onClick={() => select(saltSprings)}>
          Show Salt Springs
        </button>
        <TerritoryHexMap
          game={live}
          views={regionalMapViews(live)}
          project={project}
          projectPlanning
          projectSites={sites}
          selected={selected}
          onSelect={jest.fn()}
        />
      </TerritoryTilePurchasesProvider>
    );
  }
  render(
    <Provider store={store}>
      <Workspace />
    </Provider>,
  );
  const site = sites.get(tigerCreek)!;
  // All seven paid segments start together on Employee difficulty.
  const ready = game.date.minute + 2 * MINUTES_PER_MONTH;
  expect(
    site.connection?.purchases.map((step) => step.connectionMinute),
  ).toEqual(Array(7).fill(ready));
  return formatPurchasePrice(projectSiteCapitalCost(site));
}

it("prices only the named hydro sites that can hold the plant", () => {
  const price = showNamedHydroMap();
  const tigerCreekButton = screen.getByRole("button", {
    name: /Inspect Tiger Creek/,
  });
  expect(within(tigerCreekButton).getByText(price)).toBeVisible();
  expect(tigerCreekButton).toHaveAccessibleName(
    `Inspect Tiger Creek · 50MW max · Total project cost ${price} · Connection included · 7 tiles · 23 months total`,
  );
  expect(tigerCreekButton).toHaveAttribute(
    "data-tooltip",
    expect.stringContaining(`Total project cost ${price}`),
  );
  fireEvent.click(screen.getByRole("button", { name: "Show Salt Springs" }));
  const saltSpringsButton = screen.getByRole("button", {
    name: /Hydro is too large for this site\. Up to 40MW here\./,
    pressed: true,
  });
  expect(within(saltSpringsButton).queryByText(/^\$/)).not.toBeInTheDocument();
});

it("offers no map-side connection offers on a regional map", async () => {
  const game = createGame({ scenarioId: 111, seed: 4 });
  currentTick(game)!.cash = 1e12;
  const store = configureStore({
    reducer: {
      game: reducer,
      ui: (state: { evidenceRunId: number } = { evidenceRunId: 1 }) => state,
    },
    preloadedState: { game, ui: { evidenceRunId: 1 } },
  });
  function Workspace() {
    const live = useAppSelector((state) => state.game);
    return (
      <TerritoryTilePurchasesProvider game={live}>
        <TerritoryHexMap
          game={live}
          views={regionalMapViews(live)}
          onSelect={jest.fn()}
        />
      </TerritoryTilePurchasesProvider>
    );
  }
  render(
    <Provider store={store}>
      <Workspace />
    </Provider>,
  );
  expect(screen.queryByRole("button", { name: /^Connect / })).toBeNull();
  const connectable = regionalMapViews(game).find(
    ({ tile, connectable, owned }) => connectable && !owned && !tile.city,
  )!;
  const map = screen.getByRole("region", {
    name: "Regional map",
  });
  // eslint-disable-next-line testing-library/no-node-access
  const tile = map.querySelector<HTMLButtonElement>(
    `[data-map-target="${connectable.tile.id}"]`,
  )!;
  tap(tile);
  await act(async () => Promise.resolve());
  expect(ownsRegionalTile(store.getState().game, connectable.tile.id)).toBe(
    false,
  );
  expect(store.getState().game.regionalConnections ?? []).toEqual([]);
});
