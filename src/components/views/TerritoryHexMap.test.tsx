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
import { getDateFromMinute, MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { tilePurchaseQuote } from "../../helpers/Territories";
import {
  territoryTileViews,
  type TerritoryMapTileKey,
} from "../../helpers/TerritoryMapState";
import { ownsTerritoryTile } from "../../helpers/TerritoryTiles";
import { isValleyWaterScenery } from "../../data/TerritoryTiles";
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
import { controllerMapPanEvent } from "../../desktop/MapPan";
import * as HexGeometry from "../base/TerritoryHexGeometry";
import type { RendererState } from "../base/territory-3d/TerritoryCanvas3D";
import {
  projectCatalogue,
  projectMapSites,
  projectSiteQuote,
  projectSiteCapitalCost,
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
  return {
    __esModule: true,
    default: function MockScene({
      frame,
      onState,
      highlightedTile,
    }: {
      frame: Pick<MapFrame, "cityService">;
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
          min={0}
          max={1}
          value={frame.cityService}
        />
      );
    },
  };
});

it("releases arrow navigation to surrounding controls at the known map boundary", () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const north = territoryTileViews(game)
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
          regional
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
  initialSelected: TerritoryTileId = "champlain:city",
  projectSites?: ReadonlyMap<TerritoryTileId, ReadyProjectSite>,
  projectPending = false,
  project?: ProjectSelection,
  floatingFleet = false,
  veto?: (id: TerritoryMapTileKey) => boolean,
) {
  const game = createGame({ scenarioId: 116, seed: 188 });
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
    const { purchase, pendingCost } = useTerritoryTilePurchases();
    return (
      <button onClick={() => void purchase(otherTile!)} data-testid="other-buy">
        Surface buy · committed {pendingCost}
      </button>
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
          views={territoryTileViews(activeGame)}
          highlightedFacilityId={cue.highlightedFacilityId}
          detailFacilityId={cue.detailFacilityId}
          project={project}
          projectPlanning={!!projectSites}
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
  const viewport = screen.getByRole("region", { name: "Territory map" });
  // jsdom cannot compute layout. Read the camera transform to recover tile positions.
  // eslint-disable-next-line testing-library/no-node-access
  const stage = viewport.querySelector<HTMLElement>(".territoryMapStage")!;
  const isExposedButton = (element: HTMLElement) =>
    getRoles(element).button?.includes(element) ?? false;
  // Narrow the lookup before checking accessibility on a map with hundreds of buttons.
  const tiles = (filter: string) =>
    Array.from(
      // eslint-disable-next-line testing-library/no-node-access
      stage.querySelectorAll<HTMLButtonElement>(
        `button[data-map-target]${filter}`,
      ),
    ).filter(isExposedButton);
  const target = (id: TerritoryTileId) =>
    tiles(`[data-map-target="${id}"]`)[0]!;
  const candidates = () => tiles('[data-purchasable="true"]');
  const buyMode = () =>
    fireEvent.click(
      screen.getByRole("button", { name: "Rapid connection mode" }),
    );
  return {
    ...utils,
    store,
    stage,
    viewport,
    target,
    candidates,
    buyMode,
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
    const facility = territoryTileViews(map.store.getState().game).find(
      (view) => view.operatingFacility && view.tile.id !== "champlain:city",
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
  const map = show(
    1e9,
    false,
    "champlain:city",
    undefined,
    false,
    undefined,
    true,
  );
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
  const facility = territoryTileViews(map.store.getState().game).find(
    (view) => view.operatingFacility && view.tile.id !== "champlain:city",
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
  map.buyMode();
  const tile = map.candidates()[0];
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
  expect(map.store.getState().game.territoryNetwork!.tilePurchases).toEqual([]);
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
  const tiles = territoryTileViews(map.store.getState().game).map(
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

it("keeps the controller's confirm target when an outward step hits the board edge", () => {
  const matchMedia = window.matchMedia;
  jest.spyOn(window, "matchMedia").mockImplementation((query) => ({
    ...matchMedia(query),
    matches: query === "(prefers-reduced-motion: reduce)",
  }));
  const { viewport, target, onSelect } = show();
  // Continue east past Valley Electric and along the rim to the corner.
  for (let step = 0; step < 14; step++) controllerPan(viewport, 1);
  const corner = "frontier:8:1";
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
    const { viewport, stage, target, onSelect } = show();
    const transform = stage.style.transform;
    expect(target("valley-electric:site-6")).toBeUndefined();

    // Each sample arrives before the camera can paint, and the last tile is
    // outside the initial set of mounted buttons.
    for (let step = 0; step < 4; step++) controllerPan(viewport, 1);
    expect(stage.style.transform).toBe(transform);
    expect(target("valley-electric:site-6")).toBeUndefined();

    act(() => jest.advanceTimersByTime(250));
    const destination = target("valley-electric:site-6");
    expect(destination).toBeInTheDocument();
    expect(controllerHoverTargets()).toEqual([destination]);
    fireEvent.click(destination);
    expect(onSelect).toHaveBeenLastCalledWith("valley-electric:site-6", true);
  } finally {
    jest.useRealTimers();
  }
});

it("releases controller hover when pointer hover takes over", async () => {
  const { viewport, target } = show();
  controllerPan(viewport, 1);
  expect(controllerHoverTargets()).toHaveLength(1);

  fireEvent.pointerMove(target("champlain:site-13"), {
    clientX: 130,
    clientY: 120,
  });
  expect(await screen.findByRole("tooltip")).toBeVisible();
  expect(controllerHoverTargets()).toHaveLength(0);
});

it("explains and colors physical building eligibility without guessing from terrain", () => {
  const map = show();
  const vacant = map.target("champlain:site-13"),
    occupied = territoryTileViews(map.store.getState().game).find(
      (view) => view.operatingFacility,
    )!;
  expect(hoverColor(vacant)).toBe("var(--interactive-blue)");
  expect(vacant).toHaveAccessibleDescription("Plains");
  expect(hoverColor(map.target("champlain:city"))).toBe("var(--blackout-red)");
  const capital = map.target("champlain:city");
  expect(capital).toHaveAccessibleName("Inspect territory · Burlington");
  expect(capital).not.toHaveAccessibleDescription();
  expect(capital).toHaveAttribute("data-tooltip", "Burlington");
  expect(hoverColor(map.target(occupied.tile.id))).toBe("var(--blackout-red)");
  expect(map.target(occupied.tile.id)).toHaveAccessibleDescription(
    new RegExp(occupied.facility!.name),
  );
  expect(hoverColor(map.target("champlain:site-14"))).toBe(
    "var(--blackout-red)",
  );
  expect(map.target("champlain:site-14")).toHaveAccessibleDescription(
    /No compatible technology/,
  );
  expect(hoverColor(map.target("green-uplands:site-0"))).toBe(
    "var(--interactive-blue)",
  );
  expect(map.target("green-uplands:site-0")).toHaveAccessibleDescription(
    "Plains · Unconnected",
  );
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

it("hides city names while rapid connection prices are visible and restores them on exit", () => {
  const map = show();
  const capital = within(map.target("champlain:city"));
  expect(capital.getByText("Burlington", { exact: true })).toBeVisible();

  map.buyMode();
  expect(
    within(map.target("green-uplands:site-0")).getByText(/^\$/),
  ).toBeVisible();
  expect(capital.queryByText("Burlington", { exact: true })).toBeNull();

  map.buyMode();
  expect(capital.getByText("Burlington", { exact: true })).toBeVisible();
});

it("uses project candidates for construction and connection quotes for Rapid eligibility", () => {
  const sites = readySites("champlain:site-13", "green-uplands:site-0");
  const project = show(1e9, false, "champlain:city", sites);
  expect(hoverColor(project.target("champlain:site-13"))).toBe(
    "var(--interactive-blue)",
  );
  expect(hoverColor(project.target("green-uplands:site-0"))).toBe(
    "var(--interactive-blue)",
  );
  expect(hoverColor(project.target("champlain:site-12"))).toBe(
    "var(--blackout-red)",
  );
  expect(project.target("champlain:site-12")).toHaveAccessibleDescription(
    /Unavailable for this project/,
  );
  const occupied = screen
    .getAllByRole("button")
    .find((button) => button.dataset.mapFacility);
  expect(occupied).toBeDefined();
  expect(occupied).not.toHaveAccessibleName(/unavailable for this project/i);
  project.unmount();

  const rapid = show();
  rapid.buyMode();
  expect(hoverColor(rapid.target("green-uplands:site-0"))).toBe(
    "var(--interactive-blue)",
  );
  expect(hoverColor(rapid.target("champlain:site-13"))).toBe(
    "var(--blackout-red)",
  );
  expect(rapid.target("champlain:site-13")).toHaveAccessibleDescription(
    /^Plains/,
  );
  expect(
    rapid.store.getState().game.territoryNetwork!.tilePurchases,
  ).toHaveLength(0);
});

const solarProject: ProjectSelection = {
  name: "Solar",
  fuel: "Sun",
  peakW: 6e6,
};

it("swaps the project dead end for a connect-first hint on distant unclaimed build land", () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const views = territoryTileViews(game);
  const unclaimed = (view: (typeof views)[number]) =>
    !view.owned && !view.ownerKey;
  const distantLand = views.find(
    (view) =>
      unclaimed(view) &&
      view.visibilityDistance > 1 &&
      view.tile.terrain === "plains",
  )!;
  const sceneryWater = views.find(
    (view) =>
      unclaimed(view) &&
      view.visibilityDistance > 1 &&
      isValleyWaterScenery(view.tile),
  )!;
  const adjacentLand = views.find(
    (view) =>
      unclaimed(view) &&
      view.visibilityDistance === 1 &&
      !isValleyWaterScenery(view.tile),
  )!;
  const ownedVacant = views.find(
    (view) => view.owned && !view.facility && !view.tile.city,
  )!;
  for (const view of [distantLand, sceneryWater, adjacentLand, ownedVacant])
    expect(view).toBeDefined();
  // Only unclaimed land beyond the player's border earns the connect hint.
  expect(projectSiteHoverReason(game, distantLand, solarProject)).toBe(
    "Connect to this tile to build here",
  );
  for (const view of [
    sceneryWater,
    adjacentLand,
    ownedVacant,
    { ...distantLand, reserved: true },
  ])
    expect(projectSiteHoverReason(game, view, solarProject)).toBe(
      "Unavailable for this project",
    );
  // Outside a territory-network game the connect mechanic does not exist.
  const noNetwork = { ...game, territoryNetwork: undefined };
  expect(projectSiteHoverReason(noNetwork, distantLand, solarProject)).toBe(
    "Unavailable for this project",
  );
});

it("explains the size limit on an empty site that supports the selected technology", () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const site = territoryTileViews(game).find(
    (view) =>
      !view.reserved && !view.tile.city && view.tile.terrain === "mountain",
  )!;
  const project = { ...solarProject, peakW: 40e6 };
  expect(projectSiteHoverReason(game, site, project)).toBe(
    "Solar is too large for this site. Up to 25MW here.",
  );
  expect(
    projectSiteHoverReason(game, { ...site, reserved: true }, project),
  ).toBe("Unavailable for this project");
});

it("uses the pointerdown input to explain rejection when touch sends a mouse click", () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const site = territoryTileViews(game).find(
    (view) =>
      !view.reserved && view.connectable && view.tile.terrain === "mountain",
  )!;
  const project = { ...solarProject, peakW: 40e6 };
  const map = show(1e9, false, site.tile.id, new Map(), false, project);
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

it.each([
  {
    project: solarProject,
    message: "Connect to this tile to build here",
  },
  {
    project: { name: "Hydro", fuel: "Hydro", peakW: 6e6 },
    message: "Unavailable for this project",
  },
] satisfies { project: ProjectSelection; message: string }[])(
  "describes a distant plains site while choosing a site for $project.name",
  async ({ project, message }) => {
    const game = createGame({ scenarioId: 116, seed: 188 });
    const land = territoryTileViews(game).find(
      (view) =>
        !view.owned &&
        !view.ownerKey &&
        view.visibilityDistance > 1 &&
        view.tile.terrain === "plains",
    )!;
    expect(land).toBeDefined();
    // Center the camera on the site so the culled map renders it.
    const map = show(1e9, false, land.tile.id, new Map(), false, project);
    const target = map.target(land.tile.id);
    expect(target).toHaveAccessibleDescription(
      expect.stringContaining(message),
    );
    fireEvent.pointerMove(target, { pointerId: 1, clientX: 100, clientY: 100 });
    expect(await screen.findByRole("tooltip")).toHaveTextContent(message);
  },
);

it("keeps foreign company hover colors ahead of project eligibility", () => {
  const map = show(1e9, false, "champlain:city", new Map());
  expect(hoverColor(map.target("valley-electric:city"))).toBe(
    "var(--territory-owner-valley)",
  );
  expect(hoverColor(map.target("ridge-electric:city"))).toBe(
    "var(--territory-owner-ridge)",
  );
});

it("shows full terrain-specific capital costs on owned and unconnected project markers without spending", async () => {
  const restore = enable3D();
  try {
    const sites = readySites("champlain:site-13", "green-uplands:site-0");
    const map = show(1e9, false, "champlain:city", sites);
    await screen.findByTestId("map-scene");
    const capital = map.target("champlain:city");
    expect(capital).toHaveAccessibleName("Inspect territory · Burlington");
    expect(
      within(capital).queryByText("Burlington", { exact: true }),
    ).toBeNull();
    for (const [id, quote] of sites) {
      const target = map.target(id);
      const price = formatPurchasePrice(projectSiteCapitalCost(quote));
      const title = `Total project cost ${price} · ${quote.owned ? "Already connected" : "Connection included"}`;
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
    expect(map.store.getState().game.territoryNetwork!.tilePurchases).toEqual(
      [],
    );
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
    name: "Territory map",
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
  "inspects normally, then buys exactly one physical tile without shifting the camera or leaving buying mode at %ipx",
  (width) => {
    jest
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockReturnValue(width);
    const map = show();
    map.buyMode();
    const candidate = map
      .candidates()
      .find(
        (button) =>
          territoryTileViews(map.store.getState().game).find(
            ({ tile }) => tile.id === idOf(button),
          )?.visibilityDistance === 1,
      )!;
    const id = idOf(candidate);
    fireEvent.click(
      screen.getByRole("button", { name: "Rapid connection mode" }),
    );
    tap(candidate);
    expect(map.onSelect).toHaveBeenLastCalledWith(id, true);
    expect(ownsTerritoryTile(map.store.getState().game, id)).toBe(false);
    map.buyMode();
    const initialCount = territoryTileViews(map.store.getState().game).length;
    const position = { left: candidate.style.left, top: candidate.style.top };
    const camera = map.stage.style.transform;
    tap(candidate);
    expect(ownsTerritoryTile(map.store.getState().game, id)).toBe(true);
    expect(
      map.store.getState().game.territoryNetwork!.tilePurchases,
    ).toHaveLength(1);
    expect(map.target(id)).toHaveAttribute("aria-pressed", "true");
    expect(map.target(id).style.left).toBe(position.left);
    expect(map.target(id).style.top).toBe(position.top);
    expect(map.stage.style.transform).toBe(camera);
    expect(territoryTileViews(map.store.getState().game).length).toBe(
      initialCount,
    );
    expect(
      screen.getByRole("button", { name: "Rapid connection mode" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("status", { name: "Connection result" }),
    ).toHaveTextContent("Connection construction started");
  },
);

it("describes unconnected land without repeating local ownership", () => {
  const map = show();
  map.buyMode();
  tap(map.target("green-uplands:site-0"));
  expect(map.target("green-uplands:site-0")).toHaveAccessibleDescription(
    /^Plains(?!.*Unconnected)/,
  );
  expect(map.target("green-uplands:site-1")).toHaveAccessibleDescription(
    "Forest · Unconnected",
  );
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
    ({ tile }) =>
      multiplayerClaimQuote(peer, tile.id) &&
      !multiplayerClaimQuote(local, tile.id),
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
  await waitFor(() =>
    expect(screen.getByRole("tooltip")).toHaveTextContent("Unconnected"),
  );

  expect(
    applyCommand(world, "1", {
      matchId: world.matchId,
      epoch: world.epoch,
      sequence: 1,
      command: { kind: "action", name: "acquireTile", payload: quote },
    }),
  ).toBeUndefined();
  const view = roomView(world, "0");
  rerender(surface(view.game!));
  const owner = view.grids[1].seat.name;
  expect(tile).toHaveAccessibleDescription(new RegExp(owner));
  expect(screen.getByRole("tooltip")).toHaveTextContent(owner);
  expect(hoverColor(tile)).toBe("var(--territory-owner-peer-0)");
});

it("keeps surviving company badge and map colors after an earlier seat retires", () => {
  loadSimData("SF");
  const seats: Seat[] = [
    { id: "2", name: "Player 2", utilityLogo: "heavy-flywheel" },
    { id: "1", name: "Player 1", utilityLogo: "sunburst" },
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
        <TerritoryHexMap
          game={game}
          views={territoryTileViews(game)}
          onSelect={noop}
        />
      </TerritoryTilePurchasesProvider>
    </Provider>
  );
  const colors = (game: GameType) => {
    const cash = screen.getByText(formatMoneyStable(currentTick(game)!.cash));
    // eslint-disable-next-line testing-library/no-node-access -- The decorative badge sits beside cash.
    const badge = cash.previousElementSibling as HTMLElement;
    const map = screen.getByLabelText(
      "Terrain, structures and utility ownership",
    );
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
  expect(before.local).toMatch(/^#[0-9a-f]{6}$/);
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
  const tile = map.target("green-uplands:site-2");
  act(() => tile.focus());
  expect(tile).toHaveFocus();
  expect(screen.getByRole("tooltip")).toHaveTextContent("Plains · Unconnected");
  expect(tile).toHaveAccessibleDescription(
    screen.getByRole("tooltip").textContent!,
  );
  act(() =>
    screen.getByRole("button", { name: "Rapid connection mode" }).focus(),
  );
  expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  expect(
    map.store.getState().game.territoryNetwork!.tilePurchases,
  ).toHaveLength(0);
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
    expect(
      owned.filter((tile) => fullyVisible(tile, map.stage, width)).length,
    ).toBeGreaterThanOrEqual(8);
    const capital = map.target("champlain:city");
    expect(fullyVisible(capital, map.stage, width)).toBe(true);
    // Keep a full cell from the edge to its center, including the city artwork.
    expect(tileCenter(capital, map.stage).x).toBeGreaterThanOrEqual(
      Number.parseFloat(capital.style.width),
    );
    expect(Number.parseFloat(capital.style.width)).toBe(96);
  },
);

it("initially shows the owned land and named utilities on desktop", () => {
  const map = show();
  const owned = screen
    .getAllByRole<HTMLButtonElement>("button")
    .filter((tile) => tile.dataset.owned === "true");
  expect(
    owned.filter((tile) => fullyVisible(tile, map.stage, 1280)),
  ).toHaveLength(16);
  expect(
    fullyVisible(map.target("valley-electric:city"), map.stage, 1280),
  ).toBe(true);
  expect(fullyVisible(map.target("ridge-electric:city"), map.stage, 1280)).toBe(
    true,
  );
});

it("keeps a resumed selected tile a full cell from the phone viewport edges", () => {
  jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(360);
  const map = show(1e9, false, "champlain:site-13");
  const selected = map.target("champlain:site-13");
  const cellWidth = Number.parseFloat(selected.style.width);
  expect(selected).toHaveAttribute("aria-pressed", "true");
  expect(tileCenter(selected, map.stage).x).toBeGreaterThanOrEqual(cellWidth);
  expect(tileCenter(selected, map.stage).x).toBeLessThanOrEqual(
    360 - cellWidth,
  );
});

it("keeps focus from following a rejected map arrow", () => {
  const first = "champlain:site-13";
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
  map.buyMode();
  const tile = map.candidates()[0];
  act(() => tile.focus());
  expect(fireEvent.keyDown(tile, { key: "Enter", repeat: true })).toBe(false);
  expect(fireEvent.keyDown(tile, { key: " ", repeat: true })).toBe(false);
  fireEvent.keyDown(tile, { key: "ArrowRight" });
  const selectedId =
    map.onSelect.mock.calls[map.onSelect.mock.calls.length - 1][0];
  expect(map.target(selectedId)).toHaveFocus();
  expect(map.target(selectedId)).not.toBe(tile);
  expect(
    map.store.getState().game.territoryNetwork!.tilePurchases,
  ).toHaveLength(0);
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
  expect(
    screen.getByRole("button", { name: "Rapid connection mode" }),
  ).toHaveAttribute("aria-pressed", "false");
});

it("suppresses clicks after panning and a second touch, and allows the next deliberate tap", () => {
  const map = show();
  map.buyMode();
  const tile = map.candidates()[0];
  fireEvent.pointerDown(tile, { pointerId: 1, clientX: 100, clientY: 100 });
  fireEvent.pointerMove(tile, { pointerId: 1, clientX: 130, clientY: 120 });
  fireEvent.pointerUp(tile, { pointerId: 1, clientX: 130, clientY: 120 });
  fireEvent.click(tile, { detail: 1 });
  expect(
    map.store.getState().game.territoryNetwork!.tilePurchases,
  ).toHaveLength(0);
  fireEvent.pointerDown(tile, { pointerId: 1 });
  fireEvent.pointerDown(tile, { pointerId: 2 });
  fireEvent.pointerUp(tile, { pointerId: 2 });
  fireEvent.pointerUp(tile, { pointerId: 1 });
  fireEvent.click(tile, { detail: 1 });
  expect(
    map.store.getState().game.territoryNetwork!.tilePurchases,
  ).toHaveLength(0);
  tap(tile);
  expect(
    map.store.getState().game.territoryNetwork!.tilePurchases,
  ).toHaveLength(1);
});

it("shares pending cash with surface purchases, prevents duplicates, and waits for authoritative ownership after the receipt", async () => {
  const cash = 5e6;
  const map = show(cash);
  const host = fakeHost();
  map.buyMode();
  const game = map.store.getState().game;
  const prices = (button: HTMLButtonElement) =>
    tilePurchaseQuote(game, idOf(button))!.price;
  const [tile, other] = map
    .candidates()
    .filter((button) => prices(button) <= cash);
  expect(prices(tile) + prices(other)).toBeGreaterThan(cash);
  const id = idOf(tile);
  const otherId = idOf(other);
  map.setOtherTile(otherId);
  tap(tile);
  tap(tile);
  fireEvent.click(screen.getByTestId("other-buy"));
  expect(host.submit).toHaveBeenCalledTimes(1);
  expect(
    screen.getByRole("status", { name: "Connection result" }),
  ).toHaveTextContent("Not enough available cash");
  expect(tile).toHaveAttribute("aria-busy", "true");
  await act(async () => host.complete());
  expect(tile).toHaveAttribute("aria-busy", "true");
  expect(ownsTerritoryTile(map.store.getState().game, id)).toBe(false);
  const quote = tilePurchaseQuote(map.store.getState().game, id)!;
  act(() => {
    map.store.dispatch(acquireTile({ tileId: id, quoteKey: quote.quoteKey }));
  });
  expect(map.target(id)).not.toHaveAttribute("aria-busy");
  expect(
    screen.getByRole("status", { name: "Connection result" }),
  ).toHaveTextContent("Connection construction started");
  expect(screen.getByTestId("other-buy")).toHaveTextContent("committed 0");
});

it("keeps buying mode and releases commitments when the host rejects, then resets the mode on loading another run", async () => {
  const map = show();
  const host = fakeHost();
  map.buyMode();
  const tile = map.candidates()[0];
  tap(tile);
  await act(async () => host.reject());
  expect(
    screen.getByRole("status", { name: "Connection result" }),
  ).toHaveTextContent("Another utility claimed this tile");
  expect(tile).not.toHaveAttribute("aria-busy");
  expect(screen.getByTestId("other-buy")).toHaveTextContent("committed 0");
  expect(
    screen.getByRole("button", { name: "Rapid connection mode" }),
  ).toHaveAttribute("aria-pressed", "true");
  act(() => {
    map.store.dispatch({ type: "test/load" });
  });
  expect(
    screen.getByRole("button", { name: "Rapid connection mode" }),
  ).toHaveAttribute("aria-pressed", "false");
});

it("does not spend when an Inspect gesture becomes affordable before release", async () => {
  const map = show(5e6);
  const host = fakeHost();
  map.buyMode();
  const affordable = map.candidates().filter((button) => {
    const price = tilePurchaseQuote(
      map.store.getState().game,
      idOf(button),
    )!.price;
    return price > 2.5e6 && price <= 5e6;
  });
  const [first, second] = affordable;
  const id = idOf(second);
  tap(first);
  const inspected = map.target(id);
  expect(inspected).toHaveAccessibleName(/^Inspect.*not enough available cash/);
  fireEvent.pointerDown(inspected, { pointerId: 1 });
  await act(async () => host.reject());
  expect(map.target(id)).toHaveAccessibleName(/^(Connect|Acquire)/);
  fireEvent.pointerUp(map.target(id), { pointerId: 1 });
  fireEvent.click(map.target(id), { detail: 1 });
  expect(map.onSelect).toHaveBeenLastCalledWith(id, true);
  expect(host.submit).toHaveBeenCalledTimes(1);
  tap(map.target(id));
  expect(host.submit).toHaveBeenCalledTimes(2);
});

it("keeps Rapid connection off during a pending project confirmation", () => {
  const map = show(undefined, false, undefined, new Map(), true);
  const rapid = screen.getByRole("button", { name: "Rapid connection mode" });
  expect(rapid).toHaveAttribute("aria-disabled", "true");
  map.buyMode();
  expect(rapid).toHaveAttribute("aria-pressed", "false");
});

function giveRapidConnectionLayout() {
  // JSDOM has no layout. Only the visible toolbar button needs a client rect.
  const buy = screen.getByRole("button", { name: "Rapid connection mode" });
  expect(buy).toBeVisible();
  jest
    .spyOn(buy, "getClientRects")
    .mockReturnValue([{}] as unknown as DOMRectList);
}

it("closes inspection, exits buying and deselects with one Escape on the map", () => {
  const map = show(1e9, true);
  map.buyMode();
  giveRapidConnectionLayout();
  const tile = map.candidates()[0];
  fireEvent.keyDown(tile, { key: "Escape" });
  expect(map.closeInspection).toHaveBeenCalledTimes(1);
  expect(
    screen.getByRole("button", { name: "Rapid connection mode" }),
  ).toHaveAttribute("aria-pressed", "false");
  expect(map.target("champlain:city")).toHaveAttribute("aria-pressed", "false");
  expect(
    screen.getByRole("button", { name: "Rapid connection mode" }),
  ).toHaveFocus();
});

it("returns from map geography to its buying control after closing inspection and buying mode, then releases Escape", () => {
  const map = show(1e9, true);
  map.buyMode();
  giveRapidConnectionLayout();
  const tile = map.target("champlain:city");
  act(() => tile.focus());
  expect(fireEvent.keyDown(tile, { key: "Escape" })).toBe(false);
  expect(map.closeInspection).toHaveBeenCalledTimes(1);
  expect(
    screen.getByRole("button", { name: "Rapid connection mode" }),
  ).toHaveAttribute("aria-pressed", "false");
  expect(tile).toHaveAttribute("aria-pressed", "false");
  const buy = screen.getByRole("button", { name: "Rapid connection mode" });
  expect(buy).toHaveFocus();
  // The next Back belongs to the game's global navigation again.
  expect(fireEvent.keyDown(buy, { key: "Escape" })).toBe(true);
});

it("requires a fresh activation if a displayed quote changes during a pointer gesture", () => {
  const map = show();
  const host = fakeHost();
  map.buyMode();
  const tile = map.candidates()[0];
  const id = idOf(tile);
  fireEvent.pointerDown(tile, { pointerId: 1, clientX: 100, clientY: 100 });
  const before = map.store.getState().game;
  const quotedPrice = tilePurchaseQuote(before, id)!.price;
  act(() => {
    map.store.dispatch(
      delta({
        date: getDateFromMinute(
          before.date.minute + MINUTES_PER_MONTH,
          before.startingYear,
        ),
        timeline: before.timeline.map((tick) => ({
          ...tick,
          minute: tick.minute + MINUTES_PER_MONTH,
        })),
      }),
    );
  });
  expect(tilePurchaseQuote(map.store.getState().game, id)!.price).not.toBe(
    quotedPrice,
  );
  fireEvent.pointerUp(map.target(id), {
    pointerId: 1,
    clientX: 100,
    clientY: 100,
  });
  fireEvent.click(map.target(id), { detail: 1 });
  expect(host.submit).not.toHaveBeenCalled();
  expect(
    screen.getByRole("status", { name: "Connection result" }),
  ).toHaveTextContent("connection cost changed");
  map.buyMode();
  map.buyMode();
  expect(
    screen.getByRole("button", { name: "Rapid connection mode" }),
  ).toHaveAccessibleDescription(/Select a priced site to pay/);
  tap(map.target(id));
  expect(host.submit).toHaveBeenCalledTimes(1);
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

it("hands the phone camera back to a drag during a tile inspection shift", () => {
  jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(390);
  jest.useFakeTimers();
  try {
    const map = show();
    const initial = map.stage.style.transform;
    tap(map.target("champlain:city"));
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

it("keeps phone targets large and unaffordable land inspectable with its currency, benefit and reason", async () => {
  jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(360);
  const map = show(1e6);
  map.buyMode();
  const tile = screen.getAllByRole<HTMLButtonElement>("button", {
    name: /Inspect.*\$.*General site · 2 months; not enough available cash/,
  })[0];
  expect(Number.parseFloat(tile.style.width)).toBe(96);
  expect(Number.parseFloat(tile.style.height)).toBeGreaterThanOrEqual(44);
  expect(map.viewport).toHaveAttribute("data-camera-scale", "0.75");
  tap(tile);
  expect(map.onSelect).toHaveBeenLastCalledWith(idOf(tile), true);
  // The shared phone sheet occupies at most 62%; leave the selected hex above it.
  await waitFor(() => {
    expect(tileCenter(tile, map.stage).y).toBeLessThan(900 * 0.38);
  });
  expect(
    map.store.getState().game.territoryNetwork!.tilePurchases,
  ).toHaveLength(0);
});

it.each([
  { cash: 1e9, unaffordable: false, action: "Connect", reason: "" },
  {
    cash: 1e6,
    unaffordable: true,
    action: "Inspect",
    reason: "; not enough available cash",
  },
])(
  "keeps general-land price labels compact without losing cash-limited descriptions with $cash cash",
  ({ cash, unaffordable, action, reason }) => {
    const map = show(cash);
    map.buyMode();
    const tile = map
      .candidates()
      .find(
        (button) =>
          tilePurchaseQuote(map.store.getState().game, idOf(button))
            ?.benefit === "general",
      )!;
    expect(tile).toHaveTextContent(/\$/);
    expect(tile).not.toHaveTextContent(/General site|Not enough cash/);
    expect(tile).toHaveAttribute("data-unaffordable", String(unaffordable));
    expect(tile).toHaveAccessibleName(
      new RegExp(`^${action} .*General site · 2 months${reason}$`),
    );
  },
);

it("keeps an unselected map unselected across game updates with one reachable tile", () => {
  const map = show();
  const tile = map.target("champlain:city");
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
  const buy = screen.getByRole("button", { name: "Rapid connection mode" });
  expect(buy).not.toHaveTextContent(/Buy|available/);
  expect(buy).toHaveAttribute("aria-pressed", "false");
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
  act(() => {
    map.store.dispatch(delta({ speed: "NORMAL" }));
  });
  fireEvent.wheel(map.viewport, { deltaX: 1, deltaY: 1 });
  expect(topology).toHaveBeenCalledTimes(firstPasses);
  map.buyMode();
  tap(map.candidates()[0]);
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
  const tile = map.target("champlain:city");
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
    const facility = territoryTileViews(map.store.getState().game).find(
      (view) => view.operatingFacility,
    )!;
    map.buyMode();
    const ground = map.candidates()[0],
      model = map.target(facility.tile.id);
    fireEvent.pointerMove(model, { pointerId: 1, clientX: 90, clientY: 90 });
    fireEvent.pointerMove(model, { pointerId: 1, clientX: 100, clientY: 100 });
    await waitFor(() =>
      expect(model).toHaveAttribute("data-model-hovered", "true"),
    );
    expect(hoverColor(model)).toBe("var(--blackout-red)");
    expect(ground).not.toHaveAttribute("data-model-hovered");
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      facility.facility!.name,
    );
    expect(model).not.toHaveAttribute("title");
    tap(model);
    expect(map.onSelect).toHaveBeenLastCalledWith(facility.tile.id, true);
    expect(
      map.store.getState().game.territoryNetwork!.tilePurchases,
    ).toHaveLength(0);
    fireEvent.pointerLeave(map.viewport);
    expect(model).not.toHaveAttribute("data-model-hovered");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    const price = within(ground).getByText(/^\$/);
    fireEvent.pointerMove(price, { pointerId: 1, clientX: 100, clientY: 100 });
    await waitFor(() =>
      expect(ground).toHaveAttribute("data-model-hovered", "true"),
    );
    expect(model).not.toHaveAttribute("data-model-hovered");
    fireEvent.pointerDown(price, { pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerUp(price, { pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.click(price, { detail: 1 });
    expect(ownsTerritoryTile(map.store.getState().game, idOf(ground))).toBe(
      true,
    );
    const keyboard = map.candidates()[0];
    fireEvent.click(keyboard, { detail: 0 });
    expect(ownsTerritoryTile(map.store.getState().game, idOf(keyboard))).toBe(
      true,
    );
    map.buyMode();
    const company = map.target("valley-electric:city"),
      companyLabel = within(company).getByText("Winooski");
    fireEvent.pointerMove(companyLabel, {
      pointerId: 1,
      clientX: 100,
      clientY: 100,
    });
    await waitFor(() =>
      expect(company).toHaveAttribute("data-model-hovered", "true"),
    );
    expect(hoverColor(company)).toBe("var(--territory-owner-valley)");
  } finally {
    restore();
  }
});

function changeMockRendererState(state: RendererState) {
  // The renderer callback updates React outside a DOM event.
  // eslint-disable-next-line testing-library/no-unnecessary-act
  act(() => mockSetRendererState(state));
}

it("requires a tile press before buying when the renderer recovers during a gesture", async () => {
  const restore = enable3D();
  try {
    const map = show();
    await screen.findByTestId("map-scene");
    map.buyMode();
    const candidate = map.candidates()[0];
    const id = idOf(candidate);
    const gesture = { pointerId: 1, clientX: 100, clientY: 100 };

    changeMockRendererState("lost");
    fireEvent.pointerDown(map.viewport, gesture);
    changeMockRendererState("ready");
    fireEvent.pointerUp(map.viewport, gesture);
    fireEvent.click(map.viewport, { detail: 1, ...gesture });
    expect(ownsTerritoryTile(map.store.getState().game, id)).toBe(false);

    tap(candidate);
    expect(ownsTerritoryTile(map.store.getState().game, id)).toBe(true);
  } finally {
    restore();
  }
});

it("binds a gesture to the quote shown at pointer down", async () => {
  const restore = enable3D();
  try {
    const map = show(),
      host = fakeHost();
    await screen.findByTestId("map-scene");
    map.buyMode();
    const candidate = map.candidates()[0];
    fireEvent.pointerDown(candidate, {
      pointerId: 1,
      clientX: 100,
      clientY: 100,
    });
    const before = map.store.getState().game;
    act(() => {
      map.store.dispatch(
        delta({
          date: getDateFromMinute(
            before.date.minute + MINUTES_PER_MONTH,
            before.startingYear,
          ),
          timeline: before.timeline.map((tick) => ({
            ...tick,
            minute: tick.minute + MINUTES_PER_MONTH,
          })),
        }),
      );
    });
    fireEvent.pointerUp(candidate, {
      pointerId: 1,
      clientX: 100,
      clientY: 100,
    });
    fireEvent.click(candidate, { detail: 1 });
    expect(host.submit).not.toHaveBeenCalled();
    expect(
      screen.getByRole("status", { name: "Connection result" }),
    ).toHaveTextContent("connection cost changed");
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
    const tile = map.target("champlain:site-13");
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
    const site = map.target("champlain:site-0"),
      city = map.target("champlain:city");

    expect(fireEvent.contextMenu(site, { clientX: 100, clientY: 120 })).toBe(
      false,
    );
    expect(map.onTileMenu).toHaveBeenLastCalledWith({
      key: "champlain:site-0",
      left: 100,
      top: 120,
    });
    expect(site).toHaveFocus();
    expect(fireEvent.keyDown(city, { key: "F10", shiftKey: true })).toBe(false);
    expect(map.onTileMenu).toHaveBeenLastCalledWith(
      expect.objectContaining({ key: "champlain:city" }),
    );
    // Opening the menu moves focus and its highlight, without activating inspection.
    expect(map.onSelect.mock.calls).toEqual([
      ["champlain:site-0", undefined],
      ["champlain:city", undefined],
    ]);
  } finally {
    restore();
  }
});

it.each([
  ["green-uplands:site-1", "−20%", "false"],
  ["champlain:site-9", "+29%", "true"],
] as const)(
  "shows the estimated wind output modifier on %s",
  (id, modifier, favorable) => {
    const game = createGame({ scenarioId: 116, seed: 188 });
    const wind = projectCatalogue(game, 20e6, false).find(
      ({ name }) => name === "Wind",
    )!;
    const quote = projectSiteQuote(game, selectProject(wind), id);
    if (!quote.facility) throw new Error(quote.reason);
    const map = show(1e9, false, "champlain:city", new Map([[id, quote]]));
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

it("offers Hydro crossing connections only when the river can be claimed", () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const views = territoryTileViews(game);
  const river = views.find(
    (view) => isValleyWaterScenery(view.tile) && view.tile.terrain === "river",
  )!;
  const tile = { ...river.tile, waterRightOfWay: true };
  const store = configureStore({ reducer: { game: () => game } });
  const surface = (owned: boolean) => (
    <Provider store={store}>
      <TerritoryTilePurchasesProvider game={game}>
        <TerritoryHexMap
          game={game}
          views={views.map((view) =>
            view === river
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
  const views = territoryTileViews(game);
  const shore = views.find(
    (view) => isValleyWaterScenery(view.tile) && view.tile.terrain === "lake",
  )!.tile;
  const river = views.find(
    (view) => isValleyWaterScenery(view.tile) && view.tile.terrain === "river",
  )!.tile;
  const idle = show(1e9, false, shore.id);
  expect(idle.target(shore.id)).toHaveAccessibleName("Inspect Lake");
  expect(idle.target(shore.id)).not.toHaveAccessibleName(/Building site/);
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

it("names the Valley development before a dam is placed", () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const parcel = territoryTileViews(game).find(
    (view) =>
      view.tile.hydroSiteId &&
      view.tile.siteKind === "hydro" &&
      !view.facility &&
      view.tile.maxPeakW === 20e6,
  )!.tile;
  const map = show(1e9, false, parcel.id);
  const button = map.target(parcel.id);
  expect(button).toHaveAccessibleName(/Valley development · 20MW/);
  expect(button).not.toHaveAccessibleName(/Building site/);
  expect(button).toHaveAccessibleDescription(/Valley development · 20MW/);
  expect(button).not.toHaveAccessibleDescription(/No compatible technology/);
  expect(button).not.toHaveAccessibleDescription(/Lake · Building site/);
  expect(button.getAttribute("data-tooltip")).toMatch(
    /Valley development · 20MW/,
  );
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
          regional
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
  return formatPurchasePrice(projectSiteCapitalCost(sites.get(tigerCreek)!));
}

it("prices only the named hydro sites that can hold the plant", () => {
  const price = showNamedHydroMap();
  const tigerCreekButton = screen.getByRole("button", {
    name: /Inspect Tiger Creek/,
  });
  expect(within(tigerCreekButton).getByText(price)).toBeVisible();
  expect(tigerCreekButton).toHaveAccessibleName(
    `Inspect Tiger Creek · 50MW max · Total project cost ${price} · Available site`,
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

it("offers Rapid connection mode on a regional map and starts a priced connection", async () => {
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
          regional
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
  const rapid = screen.getByRole("button", { name: "Rapid connection mode" });
  fireEvent.click(rapid);
  expect(rapid).toHaveAttribute("aria-pressed", "true");
  const offers = screen.getAllByRole("button", { name: /^Connect / });
  expect(offers[0]).toHaveAccessibleName(/ · General site · 2 months$/);
  fireEvent.click(offers[0]);
  await waitFor(() =>
    expect(store.getState().game.regionalConnections).toHaveLength(1),
  );
  expect(
    screen.getByRole("status", { name: "Connection result" }),
  ).toHaveTextContent("Connection construction started");
  expect(
    screen.getByRole("button", { name: "Rapid connection mode" }),
  ).toHaveAttribute("aria-pressed", "true");
});
