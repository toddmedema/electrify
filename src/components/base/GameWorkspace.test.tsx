import createCache from "@emotion/cache";
import { CacheProvider } from "@emotion/react";
import { StrictMode } from "react";
import { configureStore } from "@reduxjs/toolkit";
import {
  act,
  fireEvent,
  isInaccessible,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import cardReducer, { initialCard, navigate } from "../../reducers/Card";
import gameReducer from "../../reducers/Game";
import uiReducer from "../../reducers/UI";
import settingsReducer, { initialSettings } from "../../reducers/Settings";
import type { FacilityShoppingType, GameType, SettingsType } from "../../Types";
import { createWorld } from "../../multiplayer/World";
import { COOP_TEST_SPEC, coopSeats } from "../../testing/MultiplayerFixtures";
import { loadSimData } from "../../testing/SimData";
import { createGame } from "../../testing/Simulator";
import { createMultiplayerTerritory } from "../../helpers/MultiplayerTerritory";
import { SIDE_TOOL_MIN_WIDTH } from "../../WorkspaceLayout";
import {
  updateInputPresentation,
  resetInputPresentation,
} from "../../desktop/InputPresentation";
import MapWorkspace from "./MapWorkspace";

jest.mock("../../data/DataCenterCustomers", () => ({
  ...jest.requireActual("../../data/DataCenterCustomers"),
  initDataCenterCustomers: () => Promise.resolve(undefined),
}));
jest.mock("./GameAppBar", () => {
  const { useDispatch } = jest.requireActual("react-redux");
  const { openEvidence } = jest.requireActual("../../helpers/Evidence");
  const { HeaderTools } = jest.requireActual("./Navigation");
  return function Status({
    headerTools,
    beforeOpenInsights,
  }: {
    headerTools: import("./Navigation").HeaderToolsProps;
    beforeOpenInsights: (dated: boolean) => void;
  }) {
    const dispatch = useDispatch();
    return (
      <div>
        Game status
        <HeaderTools {...headerTools} />
        <button
          onClick={() => {
            beforeOpenInsights(true);
            dispatch(
              openEvidence({
                card: "INSIGHTS",
                layer: "SPARE_CAPACITY",
                forecastMonth: 43,
              }),
            );
          }}
        >
          View shortage
        </button>
      </div>
    );
  };
});
jest.mock("../views/TerritoryHexMap", () => () => <div>Tile map</div>);
jest.mock("../views/FacilitiesContainer", () => {
  const { useSelector } = jest.requireActual("react-redux");
  const TerritoryNetwork = jest.requireActual(
    "../views/TerritoryNetwork",
  ).default;
  const TerritorialAgreements = jest.requireActual(
    "../views/TerritorialAgreements",
  ).default;
  const facilityActions = {
    onSell: jest.fn(),
    onTogglePause: jest.fn(),
    onRetrofit: jest.fn(),
    onExpand: jest.fn(),
    onCancelRetrofit: jest.fn(),
  };
  return function MockFacilities({ territoryView }: { territoryView: string }) {
    const game = useSelector((state: { game: GameType }) => state.game);
    return (
      <div
        data-testid={territoryView === "FACILITIES" ? "base-view" : undefined}
        data-territory-view={territoryView}
      >
        <label>
          Facility notes
          <input aria-label="Facility notes" defaultValue="" />
        </label>
        {territoryView === "AGREEMENTS" && game.multiplayer && (
          <TerritorialAgreements
            game={game}
            onBuyingRule={jest.fn()}
            onSellingRule={jest.fn()}
          />
        )}
        {territoryView === "FACILITIES" && (
          <TerritoryNetwork game={game} facilityActions={facilityActions} />
        )}
      </div>
    );
  };
});
jest.mock("../views/InsightsContainer", () => () => <div>Insight charts</div>);
jest.mock("../views/EventLogContainer", () => () => <div>Event history</div>);
jest.mock("./ScenarioDetails", () => () => <div>Scenario objectives</div>);
jest.mock("../views/Programs", () => () => (
  <input aria-label="Electricity rate" type="range" defaultValue="50" />
));
jest.mock("../views/BuildFacilities", () => {
  const { useContext } = jest.requireActual("react");
  const { GameBuildCompleteContext } = jest.requireActual(
    "./GameWorkspaceContext",
  );
  return function MockBuildFacilities({
    category,
    onPickSite,
    onCategoryChange,
  }: {
    category: string;
    onPickSite: (facility: FacilityShoppingType) => void;
    onCategoryChange: (category: string) => void;
  }) {
    const { GENERATORS } = jest.requireActual("../../data/Facilities");
    const { useSelector } = jest.requireActual("react-redux");
    const game = useSelector((state: { game: GameType }) => state.game);
    const complete = useContext(GameBuildCompleteContext);
    return (
      <>
        <div role="tablist" aria-label="Build categories">
          {["GENERATORS", "STORAGE"].map((name) => (
            <button
              key={name}
              role="tab"
              aria-selected={category === `BUILD_${name}`}
              onClick={() => onCategoryChange(`BUILD_${name}`)}
            >
              {name === "GENERATORS" ? "Generators" : "Storage"}
            </button>
          ))}
        </div>
        <button
          onClick={() =>
            onPickSite(
              GENERATORS(game, 20e6, [], []).find(
                (f: FacilityShoppingType) => f.name === "Wind",
              ),
            )
          }
        >
          Choose Wind
        </button>
        <button onClick={complete}>Finish purchase</button>
      </>
    );
  };
});

const originalWidth = window.innerWidth;

// jsdom scans every stylesheet rule on each computed style read. Keep the real
// workspace styles without carrying rules from earlier tests into the next one.
let styles: ReturnType<typeof createCache>;
beforeEach(() => {
  styles = createCache({ key: "css" });
});

function resize(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: width,
  });
  fireEvent(window, new Event("resize"));
}

function setup(
  width = 390,
  settings: Partial<SettingsType> = {},
  map: boolean | "multiplayer" | GameType = false,
  memory?: Map<string, unknown>,
) {
  resize(width);
  const solo = {
    ...gameReducer(undefined, { type: "workspace-test/init" }),
    inGame: true,
    scenarioId: map === true ? 116 : 100,
  };
  const game =
    map === "multiplayer"
      ? createMultiplayerTerritory(
          {
            ...createGame({ scenarioId: 100, seed: 188 }),
            multiplayer: { seat: "1" },
          },
          0,
          2,
          2,
        )
      : typeof map === "object"
        ? map
        : solo;
  const store = configureStore({
    reducer: {
      card: cardReducer,
      settings: settingsReducer,
      ui: uiReducer,
      game: () => game,
    },
    preloadedState: {
      card: { ...initialCard, name: "FACILITIES" as const },
      settings: {
        ...initialSettings,
        interfaceScale: 1,
        ...settings,
      },
    },
  });
  const workspace = (
    <StrictMode>
      <CacheProvider value={styles}>
        <Provider store={store}>
          <MapWorkspace memory={memory} />
        </Provider>
      </CacheProvider>
    </StrictMode>
  );
  const view = render(workspace);
  return {
    workspace,
    store,
    rerender: view.rerender,
    user: userEvent.setup({ delay: null }),
    action: (name: string) => {
      const trigger = within(
        ["Events", "Scenario"].includes(name)
          ? screen.getByRole("group", { name: "Game status tools" })
          : screen.getByRole("navigation", { name: "Game actions" }),
      ).getByRole("button", { name });
      // A late click from a timed-out journey must never toggle the next workspace.
      expect(view.container).toContainElement(trigger);
      return trigger;
    },
  };
}

afterEach(() => {
  // Testing Library registered its unmount before this hook.
  styles.sheet.flush();
  localStorage.removeItem("buildRailPinned");
  delete document.documentElement.dataset.controllerInput;
  act(() => resetInputPresentation());
  resize(originalWidth);
  jest.restoreAllMocks();
});

// Avoid computing names for every map and toolbar button on both routes.
function warningButton(name: string) {
  const button = screen.getByText(name, { selector: "button" });
  expect(button).toHaveRole("button");
  expect(button).toHaveAccessibleName(name);
  expect(isInaccessible(button)).toBe(false);
  return button;
}

it.each([360, 1280])(
  "preserves Build across a dated warning at %ipx",
  async (width) => {
    const app = setup(width, {}, createGame({ scenarioId: 108, seed: 263 }));
    await app.user.click(app.action("Build"));
    await app.user.click(await screen.findByRole("tab", { name: "Storage" }));
    await app.user.click(warningButton("View shortage"));
    expect(await screen.findByText("Insight charts")).toBeVisible();
    const back = warningButton("Back to Build");
    expect(back).toHaveFocus();
    await app.user.click(back);
    expect(
      await screen.findByRole("tab", { name: "Storage", selected: true }),
    ).toBeVisible();
  },
);

it.each([390, 1280])(
  "keeps the regional map mounted through Fleet and Build at %ipx",
  async (width) => {
    const app = setup(width);
    const map = screen.getByTestId("base-view");
    const notes = within(map).getByRole("textbox", { name: "Facility notes" });
    fireEvent.change(notes, { target: { value: "Keep the map state" } });

    await app.user.click(app.action("Fleet"));
    expect(screen.getByRole("region", { name: "Fleet" })).toBeVisible();
    await app.user.click(screen.getByRole("button", { name: /^Build$/ }));
    await app.user.click(await screen.findByRole("tab", { name: "Storage" }));
    const build = screen.getByRole("region", { name: "Build" });
    expect(within(build).getByRole("tab", { name: "Storage" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await app.user.click(
      within(build).getByRole("button", { name: "Finish purchase" }),
    );
    expect(screen.queryByRole("region", { name: "Build" })).toBeNull();
    await app.user.click(app.action("Build"));
    expect(
      await screen.findByRole("tab", { name: "Storage", selected: true }),
    ).toBeVisible();
    expect(map).toBeVisible();
    expect(notes).toHaveValue("Keep the map state");
  },
);

it.each([390, 1280])(
  "restores Close Agreements after Settings without suppressing fresh controller entry at %ipx",
  async (width) => {
    loadSimData("SF");
    const game = createWorld(COOP_TEST_SPEC, coopSeats(2), "match", "epoch")
      .grids[0];
    const peer = game.multiplayer!.peers![0];
    document.documentElement.dataset.controllerInput = "true";
    const app = setup(
      width,
      {},
      {
        ...game,
        multiplayer: {
          ...game.multiplayer!,
          peers: [
            {
              ...peer,
              connected: true,
            },
          ],
        },
      },
      new Map(),
    );
    fireEvent.click(app.action("Fleet"));
    act(() => screen.getByRole("button", { name: "Close Fleet" }).focus());
    fireEvent.click(app.action("Agreements"));
    const buying = () => screen.getByLabelText("Buying");
    expect(buying()).toHaveFocus();
    const close = screen.getByRole("button", { name: "Close Agreements" });
    act(() => close.focus());
    expect(close).toHaveFocus();

    // Settings replaces the workspace but the compositor retains the run's tool memory.
    app.rerender(<button>Settings</button>);
    expect(close).not.toBeInTheDocument();
    app.rerender(app.workspace);
    expect(buying()).toBeVisible();
    const restored = screen.getByRole("button", { name: "Close Agreements" });
    await waitFor(() => expect(restored).toHaveFocus());
  },
);

it.each([390, 1280])(
  "restores Buying focus after Settings when the controller left it there at %ipx",
  async (width) => {
    loadSimData("SF");
    const game = createWorld(COOP_TEST_SPEC, coopSeats(2), "match", "epoch")
      .grids[0];
    const peer = game.multiplayer!.peers![0];
    document.documentElement.dataset.controllerInput = "true";
    const app = setup(
      width,
      {},
      {
        ...game,
        multiplayer: {
          ...game.multiplayer!,
          peers: [
            {
              ...peer,
              connected: true,
            },
          ],
        },
      },
      new Map(),
    );
    // The trade panel opens with Buying focused, so the tool memory records the
    // Buying control, not the Close button.
    fireEvent.click(app.action("Agreements"));
    const buying = () => screen.getByLabelText("Buying");
    expect(buying()).toHaveFocus();

    app.rerender(<button>Settings</button>);
    expect(screen.queryByLabelText("Buying")).not.toBeInTheDocument();
    app.rerender(app.workspace);
    await waitFor(() => expect(buying()).toHaveFocus());
  },
);

it("opens the shared Build catalogue from the territorial multiplayer desktop dock and restores focus", async () => {
  const app = setup(1280, {}, "multiplayer");
  const trigger = app.action("Build");
  await app.user.click(trigger);
  // The planner loads lazily and replaces its loading panel with the real one. Wait for the
  // loaded catalogue so Close is clicked on the panel that stays.
  await screen.findByRole("tab", { name: "Generators" });
  const build = screen.getByRole("region", { name: "Build" });
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  await app.user.click(
    within(build).getByRole("button", { name: "Close Build" }),
  );
  expect(build).not.toBeInTheDocument();
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  expect(trigger).toHaveFocus();
});

it("pins the resizable Build window across tool changes and raises it from the dock", async () => {
  const app = setup(1280, {}, true);
  await app.user.click(app.action("Build"));
  await screen.findByRole("tab", { name: "Generators" });
  const build = screen.getByRole("region", { name: "Build" });
  expect(build).toHaveAttribute("data-resizable", "true");
  const pin = within(build).getByRole("button", { name: "Pin Build" });
  await app.user.click(pin);
  expect(pin).toHaveAttribute("aria-pressed", "true");
  await app.user.click(app.action("Fleet"));
  expect(build).toHaveAttribute("data-map-window-front", "false");
  await app.user.click(app.action("Build"));
  expect(build).toHaveAttribute("data-map-window-front", "true");
  await app.user.click(pin);
  await app.user.click(app.action("Agreements"));
  expect(build).not.toBeInTheDocument();
});

it("closes Build on a second dock press instead of restarting the planner", async () => {
  const app = setup(1280, {}, true);
  const trigger = app.action("Build");
  await app.user.click(trigger);
  await screen.findByRole("tab", { name: "Generators" });
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  await app.user.click(trigger);
  expect(screen.queryByRole("region", { name: "Build" })).toBeNull();
  expect(trigger).toHaveAttribute("aria-expanded", "false");
});

it("opens Build once and closes it again on a quick double press, before the planner has loaded", async () => {
  const app = setup(1280, {}, true);
  const trigger = app.action("Build");
  await app.user.dblClick(trigger);
  // Neither press may restart the planner, so it stays closed once the lazy chunk settles.
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(screen.queryByRole("region", { name: "Build" })).toBeNull();
  expect(trigger).toHaveAttribute("aria-expanded", "false");
});

it.each([
  ["single player", true],
  ["online multiplayer", "multiplayer"],
] as const)(
  "keeps mouse and keyboard controls working in %s while a controller is active",
  async (_label, map) => {
    const app = setup(1280, {}, map);
    // The map-window flag is layout state, not an accessible name.
    // eslint-disable-next-line testing-library/no-node-access -- layout flag
    const workspace = document.querySelector(".gameWorkspace")!;
    const notes = screen.getByRole("textbox", { name: "Facility notes" });
    await app.user.click(app.action("Build"));
    await screen.findByRole("tab", { name: "Generators" });
    act(() => updateInputPresentation({ active: true, connected: true }));
    expect(workspace).toHaveAttribute("data-map-windows", "true");
    expect(screen.getByRole("region", { name: "Build" })).toBeVisible();
    await app.user.click(screen.getByRole("button", { name: "Pin Build" }));
    await app.user.click(notes);
    await app.user.type(notes, "Still typing");
    expect(notes).toHaveValue("Still typing");
    await app.user.click(app.action("Fleet"));
    expect(screen.getByRole("region", { name: "Fleet" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Build" })).toBeVisible();
    await app.user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "Fleet" })).toBeNull();
    expect(screen.getByRole("region", { name: "Build" })).toBeVisible();
  },
);

it.each([360, SIDE_TOOL_MIN_WIDTH - 1])(
  "keeps the map mounted beneath exactly one compact panel at %ipx",
  async (width) => {
    const app = setup(width, {}, true);
    const map = screen.getByTestId("base-view");
    const openPanels = () =>
      screen.queryAllByRole("region").filter((panel) => !map.contains(panel));
    const notes = within(map).getByRole("textbox", { name: "Facility notes" });
    fireEvent.change(notes, { target: { value: "Keep this map position" } });
    expect(map).toHaveAttribute("data-territory-view", "FACILITIES");
    expect(
      screen.queryByRole("button", { name: "Map" }),
    ).not.toBeInTheDocument();
    for (const name of [
      "Fleet",
      "Agreements",
      "Programs",
      "Insights",
      "Events",
      "Scenario",
    ]) {
      await app.user.click(app.action(name));
      const panel = screen.getByRole("region", { name });
      expect(openPanels()).toHaveLength(1);
      expect(panel).toBeVisible();
      expect(map).toBeVisible();
      expect(map).toHaveAttribute("data-territory-view", "FACILITIES");
      expect(notes).toHaveValue("Keep this map position");
      expect(app.action(name)).toHaveAttribute("aria-expanded", "true");
    }
    await app.user.click(
      screen.getByRole("button", { name: "Close Scenario" }),
    );
    expect(app.store.getState().card.name).toBe("FACILITIES");
    expect(openPanels()).toHaveLength(0);
    expect(map).toBeVisible();
    expect(app.action("Scenario")).toHaveFocus();
    await app.user.click(app.action("Fleet"));
    await app.user.click(app.action("Fleet"));
    expect(app.store.getState().card.name).toBe("FACILITIES");
    expect(openPanels()).toHaveLength(0);
  },
);

it.each([390, 1280])(
  "keeps the open tools through Build at %ipx",
  async (width) => {
    const app = setup(width, {}, true);
    await app.user.click(app.action("Fleet"));
    const fleet = screen.getByRole("region", { name: "Fleet" });
    const notes = within(fleet).getByRole("textbox", {
      name: "Facility notes",
    });
    const pin = within(fleet).queryByRole("button", { name: "Pin Fleet" });
    expect(Boolean(pin)).toBe(width === 1280);
    if (pin) await app.user.click(pin);
    fireEvent.change(notes, { target: { value: "Inspect this plant" } });
    if (width === 1280) await app.user.click(app.action("Insights"));
    const visibleTools = () =>
      screen.queryAllByRole("region", { name: /^(Fleet|Insights)$/ });
    const openTools = visibleTools();

    await app.user.click(app.action("Build"));
    await screen.findByRole("tab", { name: "Generators" });
    const build = screen.getByRole("region", { name: "Build" });
    expect(fleet).toBeInTheDocument();
    expect(visibleTools()).toEqual(width === 1280 ? openTools : []);

    await app.user.click(
      within(build).getByRole("button", { name: "Finish purchase" }),
    );
    expect(build).not.toBeInTheDocument();
    expect(visibleTools()).toEqual(openTools);
    expect(notes).toHaveValue("Inspect this plant");
  },
);

it("retains a pinned tool when returning to the regional map", async () => {
  const app = setup(1280, {}, true);
  await app.user.click(app.action("Agreements"));
  await app.user.click(screen.getByRole("button", { name: "Pin Agreements" }));
  act(() => {
    app.store.dispatch(navigate("FACILITIES"));
  });
  await app.user.click(app.action("Fleet"));
  expect(
    screen.getByRole("button", { name: "Pin Agreements" }),
  ).toHaveAttribute("aria-pressed", "true");
});
it("replaces unpinned desktop tools and keeps only explicit comparisons", async () => {
  const app = setup(1280, {}, true);
  await app.user.click(app.action("Fleet"));
  const fleet = screen.getByRole("region", { name: "Fleet" });
  await app.user.click(app.action("Agreements"));
  expect(fleet).not.toBeInTheDocument();
  const pin = screen.getByRole("button", { name: "Pin Agreements" });
  await app.user.click(pin);
  expect(pin).toHaveAttribute("aria-pressed", "true");
  await app.user.click(app.action("Fleet"));
  await app.user.click(app.action("Insights"));
  expect(screen.queryByRole("region", { name: "Fleet" })).toBeNull();
  expect(screen.getByRole("region", { name: "Agreements" })).toBeVisible();
  await app.user.click(pin);
  expect(pin).toHaveAttribute("aria-pressed", "false");
  expect(screen.queryByRole("region", { name: "Insights" })).toBeNull();
  await app.user.click(app.action("Fleet"));
  expect(screen.queryByRole("region", { name: "Agreements" })).toBeNull();
});

it("keeps desktop map tools open and only closes the selected window", async () => {
  const app = setup(1280, {}, true);
  const map = screen.getByTestId("base-view");
  await app.user.click(app.action("Fleet"));
  const fleet = screen.getByRole("region", { name: "Fleet" });
  const notes = within(fleet).getByRole("textbox", { name: "Facility notes" });
  await app.user.click(
    within(fleet).getByRole("button", { name: "Pin Fleet" }),
  );
  fireEvent.change(notes, { target: { value: "Inspect this plant" } });
  await app.user.click(app.action("Agreements"));
  const agreements = screen.getByRole("region", { name: "Agreements" });
  expect(agreements).toHaveAttribute("data-map-window-front", "true");

  await app.user.click(notes);
  expect(notes).toHaveFocus();
  expect(fleet).toHaveAttribute("data-map-window-front", "true");
  expect(app.store.getState().card.name).toBe("AGREEMENTS");

  act(() => {
    app.store.dispatch(
      navigate({
        name: "AGREEMENTS",
        replaceCurrentCard: true,
      }),
    );
  });
  expect(agreements).toHaveAttribute("data-map-window-front", "true");
  await app.user.click(notes);
  act(() => resize(800));
  expect(notes).toHaveFocus();
  expect(agreements).not.toBeInTheDocument();
  act(() => resize(1280));
  expect(screen.getByRole("region", { name: "Agreements" })).toBeVisible();

  await app.user.click(app.action("Agreements"));
  expect(screen.getByRole("region", { name: "Agreements" })).toHaveAttribute(
    "data-map-window-front",
    "true",
  );
  await app.user.click(app.action("Agreements"));
  expect(
    screen.queryByRole("region", { name: "Agreements" }),
  ).not.toBeInTheDocument();
  expect(fleet).toBeVisible();
  expect(notes).toHaveValue("Inspect this plant");
  expect(app.action("Agreements")).toHaveFocus();
  expect(app.action("Fleet")).toHaveAttribute("aria-expanded", "true");
  await app.user.keyboard("{Escape}");
  expect(fleet).not.toBeInTheDocument();
  expect(app.action("Fleet")).toHaveFocus();
  expect(map).toBeVisible();
});

it.each(["navigate", "map", "close"])(
  "preserves hidden pins during compact %s",
  async (action) => {
    const app = setup(1280, {}, true);
    await app.user.click(app.action("Agreements"));
    await app.user.click(
      screen.getByRole("button", { name: "Pin Agreements" }),
    );
    await app.user.click(app.action("Fleet"));
    act(() => resize(360));
    if (action === "map")
      act(() => {
        app.store.dispatch(navigate("FACILITIES"));
      });
    else
      await app.user.click(
        app.action(action === "close" ? "Fleet" : "Insights"),
      );
    expect(screen.queryByRole("region", { name: "Agreements" })).toBeNull();
    act(() => resize(1280));
    expect(
      screen.getByRole("button", { name: "Pin Agreements" }),
    ).toHaveAttribute("aria-pressed", "true");
  },
);

it.each([360, 1280])(
  "resumes the selected Wind draft through Build at %ipx",
  async (width) => {
    const app = setup(width, {}, createGame({ scenarioId: 108, seed: 263 }));
    await app.user.click(app.action("Build"));
    await app.user.click(
      await screen.findByRole("button", { name: "Choose Wind" }),
    );
    const draft = () => screen.getByRole("heading", { name: "20MW Wind" });
    expect(draft()).toBeVisible();
    await app.user.click(screen.getByRole("button", { name: "View shortage" }));
    expect(await screen.findByText("Insight charts")).toBeVisible();
    await app.user.click(app.action("Build"));
    expect(draft()).toBeVisible();
  },
);
