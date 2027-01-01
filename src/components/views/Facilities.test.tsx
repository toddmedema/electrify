import { AWAITING_TILE_CONNECTION } from "../../helpers/TerritoryConnections";
import { configureStore } from "@reduxjs/toolkit";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as React from "react";
import { Provider } from "react-redux";
import cloneDeep from "lodash.clonedeep";
import {
  getDateFromMinute,
  MINUTES_PER_MONTH,
  getTimeFromTimeline,
} from "../../helpers/DateTime";
import gameReducer, {
  buildTransmissionLine,
  cancelTransmissionLine,
  tickState,
} from "../../reducers/Game";
import uiReducer from "../../reducers/UI";
import { createGame } from "../../testing/Simulator";
import {
  FacilityOperatingType,
  GameType,
  TerritoryTileId,
  MapWorkspaceView,
} from "../../Types";
import Facilities from "./Facilities";
import { FleetMapCueProvider, useFleetMapCue } from "../base/FleetMapCue";
import { rememberToolInput, useToolFocusMemory } from "../base/GameToolMemory";
import TransmissionPanel from "./TransmissionPanel";
import TerritoryNetwork from "./TerritoryNetwork";
import { CurrencyContext } from "../base/CurrencyContext";
import { currencyByCode } from "../../helpers/Currency";

import { TRANSMISSION_CORRIDORS } from "../../data/AdjacentMarkets";
import {
  COLD_DEFINITION_ID,
  HAIL_DEFINITION_ID,
  retrofitCost,
} from "../../helpers/Hazards";
import { formatMoneyConcise, formatPurchasePrice } from "../../helpers/Format";
import { GAME_TO_REAL_YEARS, TICKS_PER_HOUR } from "../../Constants";
import { modScenario } from "../../mods/ModScenario";
import { borderingGame } from "../../testing/AcquisitionFixtures";
import { acquisitionQuote, ownedUtility } from "../../helpers/Expansion";
import { connectionAgreements } from "../../helpers/PowerAgreements";
import { acquireUtility, expandFacility } from "../../reducers/GameActions";
import { facilityExpansionQuote } from "../../helpers/FacilityExpansion";
import { currentTick } from "../../helpers/GameSelectors";
import {
  regionalCompetitorSites,
  regionalMapViews,
} from "../../helpers/RegionalMap";

// Exercise Facilities/Network's selection contract; the map owns viewport culling and geometry.
jest.mock("./TerritoryHexMap", () => ({
  __esModule: true,
  default: (props: {
    game: GameType;
    selected: TerritoryTileId;
    onSelect: (id: TerritoryTileId, activate?: boolean) => void;
  }) => {
    const { regionalMapViews } = jest.requireActual<
      typeof import("../../helpers/RegionalMap")
    >("../../helpers/RegionalMap");
    return (
      <div aria-label="Tile map">
        {regionalMapViews(props.game).map(({ tile }) => (
          <button
            className="territoryTileTarget"
            tabIndex={props.selected === tile.id ? 0 : -1}
            key={tile.id}
            aria-label={`Inspect ${tile.id}`}
            onFocus={() => props.onSelect(tile.id)}
            onClick={() => props.onSelect(tile.id, true)}
          >
            {tile.terrain}
          </button>
        ))}
      </div>
    );
  },
}));

test("intertie flow distinguishes customer purchases from storage charging", () => {
  const initial = createGame({ scenarioId: 100, seed: 61 });
  getTimeFromTimeline(initial.date.minute, initial.timeline)!.cash = 1e9;
  const game = cloneDeep(
    gameReducer(
      initial,
      buildTransmissionLine({ corridorId: "california-north", financed: true }),
    ),
  );
  game.transmission!.lines[0].yearsToBuildLeft = 0;
  game.transmission!.buyingRule = "SHORTAGES_AND_STORAGE";
  const tick = getTimeFromTimeline(game.date.minute, game.timeline)!;
  tick.importedW = 60e6;
  tick.storageImportedW = 20e6;
  render(
    <Provider store={configureStore({ reducer: { ui: uiReducer } })}>
      <TransmissionPanel
        game={game}
        onBuild={jest.fn()}

        onBuyingRule={jest.fn()}
        onSellingRule={jest.fn()}
      />
    </Provider>,
  );
  expect(screen.getByRole("combobox", { name: "Buying" })).toHaveTextContent(
    "Shortages + Charging",
  );
  expect(screen.getByTestId("import-uses")).toHaveTextContent(
    "40MW for customers",
  );
  expect(screen.getByTestId("import-uses")).toHaveTextContent(
    "20MW for storage",
  );
});
// The pane renders its own supply chart, which jsdom never lays out; nothing here waits on
// anything, so a ceiling this high is a hang detector rather than something a loaded machine trips
jest.setTimeout(30000);

// The card chrome is connected to the store and hides its children until a game is running, none
// of which this is about
jest.mock("../base/GameCard", () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

// `delay: null` drops the timer userEvent otherwise waits on between the events of a click
const user = userEvent.setup({ delay: null });

function playedGame(ticks: number): GameType {
  // Carbon Fee, which starts with two generators.
  const state = createGame({ scenarioId: 100 });
  for (let i = 0; i < ticks; i++) {
    tickState(state);
  }
  return state;
}

interface Handlers {
  onTransmissionCancel: jest.Mock;
  onBuyingRule: jest.Mock;
  onSellingRule: jest.Mock;
  onTogglePause: jest.Mock;
  onSelect: jest.Mock;
  onReprioritize: jest.Mock;
  onSell: jest.Mock;
  onRetrofit: jest.Mock;
  onCancelRetrofit: jest.Mock;
  onExpand: jest.Mock;
  onCancelExpansion: jest.Mock;
}

test("fleet map cue returns to the focused row after the pointer leaves", () => {
  function Cue() {
    const { hoveredFacilityId } = useFleetMapCue();
    return <output aria-label="Map cue">{hoveredFacilityId}</output>;
  }
  const game = playedGame(0);
  const [first, second] = game.facilities;
  renderFacilities(game, null, undefined, "FLEET", <Cue />);
  const cue = screen.getByRole("status", { name: "Map cue" });
  const focused = screen.getByRole("button", { name: "Reorder " + first.name });
  const hovered = screen.getByRole("button", {
    name: "Reorder " + second.name,
  });
  act(() => focused.focus());
  expect(cue).toHaveTextContent(String(first.id));
  fireEvent.mouseEnter(focused);
  fireEvent.mouseLeave(focused);
  expect(cue).toHaveTextContent(String(first.id));
  fireEvent.mouseEnter(hovered);
  expect(cue).toHaveTextContent(String(second.id));
  fireEvent.mouseLeave(hovered);
  expect(cue).toHaveTextContent(String(first.id));
  act(() => focused.blur());
  expect(cue).toBeEmptyDOMElement();
});

function renderFacilities(
  game: GameType,
  selectedFacilityId: number | null,
  ref?: React.RefObject<Facilities>,
  initialView: MapWorkspaceView = "FLEET",
  cueProbe?: React.ReactNode,
): Handlers & {
  rerenderGame: (game: GameType, arrivingFacilityId?: number) => void;
} {
  const handlers: Handlers = {
    onTransmissionCancel: jest.fn(),
    onBuyingRule: jest.fn(),
    onSellingRule: jest.fn(),
    onTogglePause: jest.fn(),
    onSelect: jest.fn(),
    onReprioritize: jest.fn(),
    onSell: jest.fn(),
    onRetrofit: jest.fn(),
    onCancelRetrofit: jest.fn(),
    onExpand: jest.fn(async () => ({ status: "accepted" as const })),
    onCancelExpansion: jest.fn(async () => ({
      status: "accepted" as const,
      refund: 0,
    })),
  };
  const store = configureStore({ reducer: { ui: uiReducer } });
  function ControlledFacilities({
    game,
    arrivingFacilityId,
  }: {
    game: GameType;
    arrivingFacilityId?: number;
  }) {
    const [selected, setSelected] = React.useState(selectedFacilityId);
    const [territoryView, setTerritoryView] = React.useState(initialView);
    return (
      <Facilities
        ref={ref}
        territoryView={territoryView}
        onTerritoryView={setTerritoryView}
        game={game}
        arrivingFacilityId={arrivingFacilityId}
        selectedFacilityId={selected}

        onStorageBuild={() => undefined}
        onTransmissionBuild={() => undefined}
        onTransmissionCancel={handlers.onTransmissionCancel}
        onBuyingRule={handlers.onBuyingRule}
        onSellingRule={handlers.onSellingRule}
        onSell={handlers.onSell}
        onTogglePause={handlers.onTogglePause}
        onReprioritize={handlers.onReprioritize}
        onRetrofit={handlers.onRetrofit}
        onCancelRetrofit={handlers.onCancelRetrofit}
        onExpand={handlers.onExpand}
        onCancelExpansion={handlers.onCancelExpansion}
        onFacilityDragStart={() => undefined}
        onFacilityDragEnd={() => undefined}
        onAgreementDragEnd={() => undefined}
        onSelect={(id) => {
          handlers.onSelect(id);
          setSelected(id);
        }}
      />
    );
  }
  const view = render(<ControlledFacilities game={game} />, {
    wrapper: ({ children }) => (
      <Provider store={store}>
        <FleetMapCueProvider>
          {children}
          {cueProbe}
        </FleetMapCueProvider>
      </Provider>
    ),
  });
  return {
    ...handlers,
    rerenderGame: (next, arrivingFacilityId) =>
      view.rerender(
        <ControlledFacilities
          game={next}
          arrivingFacilityId={arrivingFacilityId}
        />,
      ),
  };
}

/** Where the regional board draws a plant. */
const plantTileId = (game: GameType, plantId: number) =>
  regionalMapViews(game).find(
    ({ operatingFacility }) => operatingFacility?.id === plantId,
  )!.tile.id;

it("opens the shared plant controls on the map without switching to the fleet", async () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const plant = game.facilities.find((facility) => facility.fuel === "Hydro")!;
  const { onSelect, onTogglePause } = renderFacilities(
    game,
    null,
    undefined,
    "FACILITIES",
  );
  await user.click(
    screen.getByRole("button", {
      name: `Inspect ${plantTileId(game, plant.id)}`,
    }),
  );
  const detail = screen.getByRole("dialog", { name: plant.name });
  await user.click(
    within(detail).getByRole("button", { name: `Pause ${plant.name}` }),
  );
  expect(onTogglePause).toHaveBeenCalledWith(plant.id);
  expect(onSelect).not.toHaveBeenCalled();
  expect(
    screen.queryByRole("tablist", { name: "Facility views" }),
  ).not.toBeInTheDocument();
  expect(screen.getByLabelText("Tile map")).toBeVisible();
});

it("keeps the map inspector open when a purchased facility arrives", async () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const plant = game.facilities.find((facility) => facility.fuel === "Hydro")!;
  const { rerenderGame } = renderFacilities(
    game,
    null,
    undefined,
    "FACILITIES",
  );
  await user.click(
    screen.getByRole("button", {
      name: `Inspect ${plantTileId(game, plant.id)}`,
    }),
  );
  rerenderGame(game, plant.id);
  expect(
    screen.queryByRole("tablist", { name: "Facility views" }),
  ).not.toBeInTheDocument();
  expect(screen.getByLabelText("Tile map")).toBeVisible();
  expect(screen.getByRole("dialog", { name: plant.name })).toBeVisible();
});

// Address inspection targets by their class; asking for a role by name computes an accessible
// name for every candidate, which over a rendered pane costs about a second a call.
function rows(): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>(".facilityRow .facilityDisclosure"),
  );
}

describe("the fleet list", () => {
  // Long enough that both generators have a record worth reporting in an expanded row
  const game = playedGame(60);

  it.each([
    [2000, 0, 0, false, "filling"],
    [500, 0, 0, false, "draining"],
    [1000, 0, 0, false, ""],
    [2000, 1000, 0, false, "spilling"],
    [500, 0, 1000, true, "draining"],
    [500, 0, 0, true, "filling"],
  ])(
    "reports hydro water movement on mount and selection",
    async (inflow, spill, bypass, paused, label) => {
      const hydroGame = createGame({ scenarioId: 108 });
      const hydro = hydroGame.facilities.find((f) => f.fuel === "Hydro")!;
      hydroGame.facilities = [hydro];
      hydro.reservoirWh = hydro.reservoirCapacityWh! / (spill ? 1 : 2);
      hydro.currentW = (1000 * TICKS_PER_HOUR) / GAME_TO_REAL_YEARS;
      hydro.hydroLastInflowWh = Number(inflow);
      hydro.hydroLastSpillWh = Number(spill);
      hydro.hydroLastBypassWh = Number(bypass);
      hydro.paused = Boolean(paused);
      renderFacilities(hydroGame, null);
      expect(rows()[0]).toHaveTextContent(label || hydro.name);
      expect(rows()[0]).not.toHaveTextContent("steady");
      expect(
        within(rows()[0]).queryAllByText("·", { exact: true }),
      ).toHaveLength(label ? 1 : 0);
      expect(rows()[0]).not.toHaveTextContent("50%");
      await user.click(rows()[0]);
      expect(rows()[0]).toHaveTextContent(label || hydro.name);
      expect(rows()[0]).not.toHaveTextContent("steady");
      expect(
        within(rows()[0]).queryAllByText("·", { exact: true }),
      ).toHaveLength(label ? 1 : 0);
    },
  );

  it("keeps facility icons inspectable while a tutorial hides reordering", async () => {
    const tutorial = createGame({ scenarioId: 0 });
    tutorial.inGame = true;
    tutorial.tutorialStep = 0;
    const { onSelect } = renderFacilities(tutorial, null);
    expect(screen.queryByRole("button", { name: /^Reorder / })).toBeNull();
    const icon = within(rows()[0]).getByRole("img", {
      name: tutorial.facilities[0].name,
    });
    await user.click(icon);
    expect(onSelect).toHaveBeenCalledWith(tutorial.facilities[0].id);
  });

  it.each([
    [-500000, "charging"],
    [500000, "discharging"],
  ])(
    "keeps storage activity aligned with %s W on mount and selection",
    async (currentW, label) => {
      const storageGame = createGame({ scenarioId: 100 });
      storageGame.facilities = [
        {
          ...storageGame.facilities[0],
          name: "Battery",
          peakWh: 2000000,
          currentWh: 1000000,
          peakW: 1000000,
          currentW: Number(currentW),
          yearsToBuildLeft: 0,
          paused: false,
          // Turn the scenario's generator into storage rather than build a full fixture
        } as unknown as FacilityOperatingType,
      ];
      renderFacilities(storageGame, null);
      expect(rows()[0]).toHaveTextContent(String(label));
      expect(rows()[0]).toHaveAccessibleName(
        `Inspect Battery, 1/2MWh stored · ${label}`,
      );
      await user.click(rows()[0]);
      expect(rows()[0]).toHaveTextContent(String(label));
      expect(rows()[0]).toHaveAccessibleName(
        `Inspect Battery, 1/2MWh stored · ${label}`,
      );
    },
  );

  it.each([
    [199.9e6, "<100% of 200MW"],
    [199e6, "199/200MW · <100%"],
    [200e6, "200/200MW · 100%"],
    [100e6, "100/200MW · 50%"],
  ] as const)(
    "keeps generator utilization consistent with its output (%d W)",
    (currentW, expected) => {
      const state = createGame({ scenarioId: 104, seed: 61 });
      Object.assign(state.facilities[0], {
        peakW: 200e6,
        currentW,
        minuteOperational: state.date.minute,
      });
      renderFacilities(state, null);
      expect(rows()[0]).toHaveTextContent(expected);
      expect(/·\s*100%/.test(rows()[0].textContent ?? "")).toBe(
        currentW === 200e6,
      );
    },
  );

  it("keeps a fractional output pair without appending a rounded utilization", () => {
    const state = createGame({ scenarioId: 104, seed: 61 });
    Object.assign(state.facilities[0], {
      peakW: 194.862e6,
      currentW: 194.852e6,
      minuteOperational: state.date.minute,
    });
    renderFacilities(state, null);
    expect(rows()[0]).toHaveTextContent("194.852/194.862MW");
    expect(rows()[0]).not.toHaveTextContent(/194.862MW · .*%/);
  });

  it("retains the actual charge and capacity on a nearly full meter", () => {
    const state = createGame({ scenarioId: 100, seed: 61 });
    Object.assign(state.facilities[0], {
      name: "Battery",
      peakWh: 69.35e6,
      currentWh: 69.2e6,
      currentW: 0,
      minuteOperational: state.date.minute,
    });
    renderFacilities(state, null);
    expect(
      screen.getByRole("meter", { name: "Stored energy" }),
    ).toHaveAttribute("aria-valuetext", "69.2/69.35MWh");
  });

  it("does not announce a partial charge as full when the rounded meter would reach 100", () => {
    const state = createGame({ scenarioId: 100, seed: 61 });
    Object.assign(state.facilities[0], {
      name: "Battery",
      peakWh: 200e6,
      currentWh: 199.9e6,
      currentW: 0,
      minuteOperational: state.date.minute,
    });
    renderFacilities(state, null);
    const meter = screen.getByRole("meter", { name: "Stored energy" });
    expect(meter).toHaveAttribute("aria-valuetext", "<100% of 200MWh");
    expect(Number(meter.getAttribute("aria-valuenow"))).toBeCloseTo(99.95);
  });

  it("storage meter preserves the remaining room below its limit", () => {
    const state = createGame({ scenarioId: 100, seed: 61 });
    const battery = state.facilities[0];
    Object.assign(battery, {
      name: "Battery",
      peakWh: 200e6,
      currentWh: 197e6,
      currentW: 0,
      minuteOperational: state.date.minute,
    });
    renderFacilities(state, null);
    const meter = screen.getByRole("meter", { name: "Stored energy" });
    expect(meter).toHaveAttribute("aria-valuenow", "99");
    expect(meter).toHaveAttribute("aria-valuetext", "197/200MWh");
    expect(rows()[0]).toHaveTextContent("197/200MWh stored");
  });

  it("opens a facility's record and closes it when its row is clicked again", async () => {
    const { onSelect } = renderFacilities(game, null);
    expect(
      screen.getByRole("img", {
        name: /electricity supply and demand over the day/i,
      }),
    ).toHaveAccessibleName(/MW/);
    await user.click(rows()[0]);
    expect(onSelect).toHaveBeenCalledWith(game.facilities[0].id);
    // One panel, not one per row -- getByText throws if a second facility opened too
    expect(screen.getByText("Lifetime profit")).toBeInTheDocument();
    expect(screen.getByText("Avg output")).toBeInTheDocument();
    expect(screen.getByText("Lifetime cost per MWh")).toBeInTheDocument();
    await user.click(rows()[0]);
    expect(onSelect).toHaveBeenLastCalledWith(null);
    expect(screen.queryByText("Lifetime profit")).not.toBeInTheDocument();
  });

  it("shows Coal starts and cost", () => {
    const coal = game.facilities.find((facility) => facility.name === "Coal")!;
    renderFacilities(game, coal.id);

    expect(screen.getByText("Starts")).toBeInTheDocument();
    expect(screen.getByText("Startup cost")).toBeInTheDocument();
  });

  it("shows Oil fixed and variable O&M without turbine start details", () => {
    // Rise of Renewables opens in 2002, so the 2023-dollar EIA figures are deflated by CPI-U
    // (179.9 / 304.702): $3.09M/yr and $25.71/MWh become $1.8M/yr and $15/MWh.
    const oilGame = createGame({ scenarioId: 101, difficulty: "CEO" });
    const oil = oilGame.facilities.find((facility) => facility.name === "Oil")!;
    renderFacilities(oilGame, oil.id);

    expect(screen.getByText("Fixed")).toBeInTheDocument();
    expect(screen.getByText("$1.8M/yr")).toBeInTheDocument();
    expect(screen.getByText("Variable")).toBeInTheDocument();
    expect(screen.getByText("$15/MWh")).toBeInTheDocument();
    expect(screen.queryByText("Starts")).toBeNull();
    expect(screen.queryByText("Startup cost")).toBeNull();
  });

  it("shows the available MW and explains only events limiting this facility", async () => {
    const constrained = createGame({ scenarioId: 104 });
    const facility = constrained.facilities[0];
    facility.peakW = 300e6;
    facility.minuteOperational = constrained.date.minute;
    facility.currentW = 0;
    constrained.worldEvents.active = [
      {
        key: "story:104:hurricane-2008:landfall",
        definitionId: "hurricane-2008:landfall",
        startsMinute: 0,
        endsMinute: MINUTES_PER_MONTH,
        attributes: {},
        title: "Extreme heat",
        effects: {
          facilityOutputMultipliersById: { [String(facility.id)]: 0.6 },
          facilityOutputMultipliersByFuel: { [facility.fuel!]: 0.5 },
        },
      },
      {
        key: "unrelated",
        definitionId: "unrelated",
        startsMinute: 0,
        endsMinute: MINUTES_PER_MONTH,
        attributes: {},
        title: "Fuel shortage",
        effects: { facilityOutputMultipliersById: { "-1": 0.5 } },
      },
    ];
    renderFacilities(constrained, null);
    expect(screen.getByText("30% limit")).toBeInTheDocument();
    expect(
      screen.getByLabelText("Temporarily limited to 30% of current maximum"),
    ).toBeInTheDocument();
    expect(rows()[0]).toHaveTextContent("0/300 90MW");
    expect(within(rows()[0]).getByText("300", { selector: "s" })).toBeVisible();
    await user.hover(screen.getByText("30% limit"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Limited due to Extreme heat",
    );
    expect(screen.getByRole("tooltip")).not.toHaveTextContent("Fuel shortage");
  });

  it.each([
    [1300e6, 0.0004, "700kW/1.3GW 520kW", "1.3GW", 700e3],
    [1300e6, 0.0004, "520kW/1.3GW 520kW", "1.3GW", 520e3],
    [1300e6, 0.0004, "400kW/1.3GW 520kW", "1.3GW", 400e3],
    [995e6, 0.0006, "700kW/995 0.597MW", "995", 700e3],
    [995e6, 0.0006, "597kW/995 0.597MW", "995", 597e3],
    [995e6, 0.0006, "500kW/995 0.597MW", "995", 500e3],
    [200e6, 0.98, ">196/200 196MW", "200", 196.1e6],
    [995e6, 0.0004, "398kW/995 0.398MW", "995", 398e3],
    [994e6, 0.0004, "400kW/990 0.4MW", "990", 397600],
    [200.6e6, 0.98, "196.7/200.6 196.588MW", "200.6", 196.7e6],
    [200.2e6, 0.98, "196.1/200.2 196.196MW", "200.2", 196.1e6],
    [200e6, 0.98, "<196/200 196MW", "200", 195.9e6],
    [200e6, 0.98, "196/200 196MW", "200", 196e6],
    [300e6, 0, "0/300 0MW", "300"],
    [300e6, 0.98, "0/300 290MW", "300"],
    [300e6, 1, "0/300MW", "300"],
    [1e9, 0.98, "0/1 0.98GW", "1"],
    [1.234e9, 0.98, "0/1.23 1.21GW", "1.23"],
  ] as const)(
    "shows a %sW facility with a %s output cap without changing nameplate MW",
    (peakW, limit, expected, rated, currentW: number = 0) => {
      const state = createGame({ scenarioId: 104, seed: 61 });
      const facility = state.facilities[0];
      facility.peakW = peakW;
      facility.minuteOperational = state.date.minute;
      facility.currentW = currentW;
      state.worldEvents.active = [
        {
          key: "limit",
          definitionId: "limit",
          startsMinute: 0,
          endsMinute: MINUTES_PER_MONTH,
          attributes: {},
          effects: { facilityOutputMultipliersById: { [facility.id]: limit } },
        },
      ];
      renderFacilities(state, null);
      expect(rows()[0]).toHaveTextContent(expected);
      expect(rows()[0]).not.toHaveTextContent("0.001GW");
      expect(
        within(rows()[0]).queryByText(rated, { selector: "s" }) !== null,
      ).toBe(limit < 1);
      expect(facility.peakW).toBe(peakW);
    },
  );

  it("scrolls live wheel input with its units while preserving zoom and edge gestures", () => {
    const initial = cloneDeep(game);
    initial.speed = "NORMAL";
    initial.facilities[0].currentW = initial.facilities[0].peakW;
    const noop = () => undefined;
    const props: React.ComponentProps<typeof Facilities> = {
      game: initial,
      selectedFacilityId: null,
      onStorageBuild: noop,
      onTransmissionBuild: noop,

      onBuyingRule: noop,
      onSellingRule: noop,
      onSell: noop,
      onTogglePause: noop,
      onReprioritize: noop,
      onFacilityDragStart: noop,
      onFacilityDragEnd: noop,
      onAgreementDragEnd: noop,
      onSelect: noop,
    };
    const store = configureStore({ reducer: { ui: uiReducer } });
    const pane = (nextGame = initial) => (
      <React.StrictMode>
        <Provider store={store}>
          <Facilities {...props} game={nextGame} />
        </Provider>
      </React.StrictMode>
    );
    const { rerender, unmount } = render(pane());
    // The scroller wraps the plants-and-storage list along with its section labels.
    const fleet = screen.getByRole("list", { name: "Plants and storage" });
    // eslint-disable-next-line testing-library/no-node-access
    const list = fleet.parentElement!;
    expect(within(fleet).getAllByRole("listitem")).toHaveLength(
      initial.facilities.length,
    );
    list.style.overflowY = "auto";
    list.style.lineHeight = "24px";
    Object.defineProperties(list, {
      clientHeight: { value: 200 },
      scrollHeight: { value: 800 },
    });
    const status = screen.getByRole("button", {
      name: /^Inspect Natural Gas CC/,
    });
    const wheel = (options: WheelEventInit) => {
      const event = new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        ...options,
      });
      status.dispatchEvent(event);
      return event;
    };
    expect(wheel({ deltaY: 120 }).defaultPrevented).toBe(true);
    expect(list.scrollTop).toBe(120);
    wheel({ deltaY: 2, deltaMode: WheelEvent.DOM_DELTA_LINE });
    expect(list.scrollTop).toBe(168);
    wheel({ deltaY: 1, deltaMode: WheelEvent.DOM_DELTA_PAGE });
    expect(list.scrollTop).toBe(368);
    list.scrollTop = 600;
    expect(wheel({ deltaY: 100 }).defaultPrevented).toBe(false);
    expect(wheel({ deltaY: -100, ctrlKey: true }).defaultPrevented).toBe(false);
    expect(wheel({ deltaY: -100, metaKey: true }).defaultPrevented).toBe(false);
    expect(wheel({ deltaY: -100, shiftKey: true }).defaultPrevented).toBe(
      false,
    );
    expect(wheel({ deltaY: -100, cancelable: false }).defaultPrevented).toBe(
      false,
    );
    expect(list.scrollTop).toBe(600);
    wheel({ deltaY: -500 });
    expect(list.scrollTop).toBe(100);

    const latest = cloneDeep(initial);
    latest.date.minute += 15;
    latest.facilities[0].currentW = 0;
    rerender(pane(latest));
    expect(status).toHaveTextContent("idle");
    expect(list.scrollTop).toBe(100);
    unmount();
    expect(wheel({ deltaY: 100 }).defaultPrevented).toBe(false);
  });
  it("keeps tick renders out of an active facility drag", () => {
    const fast = { ...game, speed: "FAST" as const };
    const ref = React.createRef<Facilities>();
    const onFacilityDragStart = jest.fn();
    const onFacilityDragEnd = jest.fn();
    const props: React.ComponentProps<typeof Facilities> = {
      game: fast,
      selectedFacilityId: null,
      onStorageBuild: () => undefined,
      onTransmissionBuild: () => undefined,

      onBuyingRule: () => undefined,
      onSellingRule: () => undefined,
      onSell: () => undefined,
      onTogglePause: () => undefined,
      onReprioritize: () => undefined,
      onFacilityDragStart,
      onFacilityDragEnd,
      onAgreementDragEnd: () => undefined,
      onSelect: () => undefined,
    };
    render(
      <Provider store={configureStore({ reducer: { ui: uiReducer } })}>
        <Facilities {...props} ref={ref} />
      </Provider>,
    );

    act(() => ref.current!.onBeforeDragStart());
    expect(onFacilityDragStart).toHaveBeenCalledWith("FAST");
    expect(
      ref.current!.shouldComponentUpdate(
        {
          ...props,
          game: {
            ...fast,
            date: { ...fast.date, minute: fast.date.minute + 1_000 },
          },
        },
        ref.current!.state,
      ),
    ).toBe(false);

    act(() =>
      ref.current!.onDragEnd({
        draggableId: `f${fast.facilities[0].id}`,
        type: "DEFAULT",
        source: { droppableId: "droppable", index: 0 },
        destination: null,
        reason: "CANCEL",
        mode: "FLUID",
        combine: null,
      }),
    );
    expect(onFacilityDragEnd).toHaveBeenCalledWith(0, null, "FAST");
    expect(
      ref.current!.shouldComponentUpdate(
        { ...props, game },
        ref.current!.state,
      ),
    ).toBe(true);
  });

  // Mission 6 pairs its coal plant with a small solar plant, so keep just the coal plant
  function onePlantFleet(): GameType {
    const game = createGame({ scenarioId: 5 });
    game.facilities = game.facilities.filter(
      (facility) => facility.fuel === "Coal",
    );
    expect(game.facilities).toHaveLength(1);
    return game;
  }

  it("can pause the only facility in a fleet", async () => {
    const onePlant = onePlantFleet();
    const { onTogglePause } = renderFacilities(onePlant, null);
    const facility = onePlant.facilities[0];
    await user.click(
      screen.getByRole("button", {
        name: new RegExp(`^Inspect ${facility.name}`),
      }),
    );

    await user.click(screen.getByLabelText(`Pause ${facility.name}`));
    expect(onTogglePause).toHaveBeenCalledWith(facility.id);
  });

  it("can sell the only facility left in a fleet", async () => {
    const onePlant = onePlantFleet();
    const { onSell } = renderFacilities(onePlant, onePlant.facilities[0].id);
    const facility = onePlant.facilities[0];

    await user.click(screen.getByLabelText(`Sell ${facility.name}`));
    await user.click(screen.getByRole("button", { name: "Sell" }));

    expect(onSell).toHaveBeenCalledWith(facility.id);
  });

  it.each([0, 150e6])(
    "shows capacity and the cash refund before cancelling a build with a %s loan",
    async (loanAmountLeft) => {
      const game = createGame({ scenarioId: 100 });
      const facility = game.facilities[0];
      facility.peakW = 320e6;
      facility.yearsToBuildLeft = 2;
      facility.buildCost = 200e6;
      facility.loanAmountLeft = loanAmountLeft;
      const { onSell } = renderFacilities(game, facility.id);
      const construction = screen.getByRole("region", { name: "Construction" });
      expect(construction).toHaveTextContent("Capacity320MW");
      const refund = formatMoneyConcise(200e6 - loanAmountLeft);
      expect(construction).toHaveTextContent(`Refund if canceled${refund}`);
      expect(
        within(construction).queryByText("After loan payoff") !== null,
      ).toBe(loanAmountLeft > 0);
      await user.click(
        screen.getByRole("button", {
          name: `Cancel construction of ${facility.name}`,
        }),
      );
      const dialog = screen.getByRole("dialog");
      expect(dialog).toHaveTextContent(`You will receive ${refund}`);
      await user.click(
        within(dialog).getByRole("button", { name: "Cancel construction" }),
      );
      expect(onSell).toHaveBeenCalledWith(facility.id);
    },
  );
});

function renderProjects(game: GameType, onBuild = jest.fn()) {
  render(
    <Provider store={configureStore({ reducer: { ui: uiReducer } })}>
      <TransmissionPanel
        game={game}
        projectsOnly
        onBuild={onBuild}

        onBuyingRule={jest.fn()}
        onSellingRule={jest.fn()}
      />
    </Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Build an intertie" }));
}

const startingGrid = (game: GameType): GameType => ({
  ...game,
  multiplayer: { buildingStartingGrid: true } as GameType["multiplayer"],
});

it("offers no upgrades the host would refuse while a starting grid is built", () => {
  const game = createGame({ scenarioId: 107 });
  const plant = game.facilities.find(({ fuel }) => fuel === "Natural Gas")!;
  plant.resilience = undefined;
  game.facilities = [plant];
  const offers = () => [
    screen.queryByRole("button", { name: "Upgrade" }),
    screen.queryByRole("button", { name: /cold-weather package/i }),
  ];
  const { rerenderGame } = renderFacilities(game, plant.id);
  for (const offer of offers()) expect(offer).toBeInTheDocument();
  rerenderGame(startingGrid(game));
  expect(offers()).toEqual([null, null]);
  rerenderGame(game);
  for (const offer of offers()) expect(offer).toBeInTheDocument();
});

it("says a dam sold from a starting grid frees its site", () => {
  const game = createGame({ scenarioId: 108 });
  const hydro = game.facilities.find((f) => f.hydroSiteId)!;
  game.facilities = [hydro];
  renderFacilities(startingGrid(game), hydro.id);
  fireEvent.click(screen.getByRole("button", { name: `Sell ${hydro.name}` }));
  expect(
    within(screen.getByRole("dialog")).getByText("Selling frees this site."),
  ).toBeInTheDocument();
});

it("shows that a built facility is waiting for its grid connection", () => {
  const game = createGame({ scenarioId: 116 });
  const plant = game.facilities.find(({ name }) => name === "Wind")!;
  plant.yearsToBuildLeft = AWAITING_TILE_CONNECTION;
  renderFacilities(game, null);
  const row = screen.getByRole("button", {
    name: /^Inspect Wind, .*Waiting for grid connection/,
  });
  expect(row).toHaveTextContent("Waiting for grid connection");
  expect(row).not.toHaveTextContent("month left");
});

describe("weather hazards in the fleet", () => {
  // Game minutes per real day: a representative game month stands for a real month.
  const DAY = MINUTES_PER_MONTH / (365 / 12);

  // Carbon Fee plus a standing solar farm, eligible for hail because it is not a tutorial
  function gameWithSolar(): GameType {
    const state = createGame({ scenarioId: 100 });
    const template = state.facilities[0];
    state.facilities.push({
      ...cloneDeep(template),
      id: 3,
      name: "Solar",
      fuel: "Sun",
      resilience: { solarTrackers: false },
    } as FacilityOperatingType);
    return state;
  }

  function hailOn(state: GameType, availableFraction: number, days: number) {
    state.worldEvents.active.push({
      key: `hail:${state.location.id}:0:f3`,
      definitionId: HAIL_DEFINITION_ID,
      startsMinute: state.date.minute,
      endsMinute: state.date.minute + Math.floor(days * DAY),
      attributes: { hazard: "HAIL", facilityId: 3 },
      effects: { facilityOutputMultipliersById: { "3": availableFraction } },
    });
  }

  it("shows capacity upgrade progress alongside the plant's output in Fleet", () => {
    const game = gameWithSolar();
    const facility = game.facilities[0];
    facility.yearsToBuildLeft = 0;
    facility.minuteOperational = game.date.minute;
    facility.currentW = facility.peakW / 2;
    facility.expansionInProgress = {
      projectSequence: 1,
      landCost: 0,
      targetSize: facility.peakW + 1e6,
      targetPeakW: facility.peakW + 1e6,
      cost: 1e6,
      annualOperatingCostDelta: 0,
      costPerStartDelta: 0,
      startsMinute: game.date.minute,
      yearsToBuild: 1,
      yearsToBuildLeft: 0.75,
      quoteKey: "capacity-upgrade",
    };
    renderFacilities(game, null);
    const row = screen.getByRole("button", {
      name: new RegExp(`^Inspect ${facility.name}`),
    });
    // The visual meter repeats progress from the row and is hidden from assistive technology.
    // eslint-disable-next-line testing-library/no-node-access
    expect(row.querySelector(".constructionProgressFill")).toHaveStyle({
      width: "25%",
    });
    expect(row).toHaveTextContent(/50%/);
  });

  it("shows an upgrading plant's progress and lets the player cancel it", async () => {
    const state = gameWithSolar();
    const gas = state.facilities.find((f) => f.fuel === "Natural Gas")!;
    (gas as { upgradeInProgress?: object }).upgradeInProgress = {
      upgrade: "coldWeatherPackage",
      cost: 1e6,
      startsMinute: state.date.minute - MINUTES_PER_MONTH / 2,
      completesMinute: state.date.minute + MINUTES_PER_MONTH / 2,
    };
    gas.currentW = gas.peakW / 2;
    const { onCancelRetrofit } = renderFacilities(state, gas.id);
    const gasRow = rows().find((row) =>
      row.getAttribute("aria-label")?.startsWith(`Inspect ${gas.name}`),
    )!;
    expect(gasRow).toHaveTextContent(
      "Winterizing 50% · 90% capacity available",
    );
    expect(
      screen.getByRole("img", {
        name: `${gas.name} installing winterization, 90% capacity available`,
      }),
    ).toBeInTheDocument();
    expect(gasRow).toHaveTextContent("16 days left");
    // The only plant out of service, so the only progress bar on the pane. The bar is
    // aria-hidden (the percentage is in the text), so there is no role to query it by.
    // eslint-disable-next-line testing-library/no-node-access
    const fills = document.querySelectorAll(".constructionProgressFill");
    expect(fills).toHaveLength(1);
    expect(fills[0]).toHaveStyle({ width: "50%" });
    expect(
      screen.queryByRole("button", { name: `Pause ${gas.name}` }),
    ).toBeNull();
    await user.click(
      screen.getByRole("button", { name: `Cancel upgrade of ${gas.name}` }),
    );
    expect(onCancelRetrofit).toHaveBeenCalledWith(gas.id);
  });

  it("returns focus to the row when cancelling a retrofit removes its button", async () => {
    const state = gameWithSolar();
    const gas = state.facilities.find((f) => f.fuel === "Natural Gas")!;
    (gas as { upgradeInProgress?: object }).upgradeInProgress = {
      upgrade: "renewal",
      cost: 1e6,
      startsMinute: state.date.minute,
      completesMinute: state.date.minute + MINUTES_PER_MONTH,
    };
    const { onCancelRetrofit } = renderFacilities(state, gas.id);

    await user.click(
      screen.getByRole("button", { name: `Cancel retrofit of ${gas.name}` }),
    );

    expect(onCancelRetrofit).toHaveBeenCalledWith(gas.id);
    expect(
      rows().find((row) =>
        row.getAttribute("aria-label")?.startsWith(`Inspect ${gas.name}`),
      ),
    ).toHaveFocus();
  });

  it("leads a hail-damaged row with the outage instead of a generic limit chip", async () => {
    const state = gameWithSolar();
    hailOn(state, 0.72, 9);
    renderFacilities(state, null);

    const lead = screen.getByText("Hail · 72% · 9d");
    expect(
      screen.getByText("Hail damage · 72% available · 9 days to repair"),
    ).toBeInTheDocument();
    fireEvent.pointerOver(lead);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Hail damage · 72% available · 9 days to repair",
    );
    expect(screen.queryByText("72% limit")).toBeNull();
    const solarRow = rows().find((row) =>
      row.getAttribute("aria-label")?.startsWith("Inspect Solar"),
    );
    expect(solarRow).toHaveAttribute(
      "aria-label",
      "Inspect Solar, Hail damage, 72% available, 9 days to repair",
    );
  });

  it("leads a cold-derated gas row with the month-long outage and no limit chip", () => {
    const state = gameWithSolar();
    const gas = state.facilities.find((f) => f.fuel === "Natural Gas")!;
    state.worldEvents.active.push({
      key: `cold:${state.location.id}:0`,
      definitionId: COLD_DEFINITION_ID,
      startsMinute: state.date.minute,
      endsMinute: state.date.minute + MINUTES_PER_MONTH,
      attributes: { hazard: "EXTREME_COLD" },
      effects: {
        facilityOutputMultipliersById: { [String(gas.id)]: 0.55 },
      },
    });
    renderFacilities(state, null);

    expect(
      screen.getByText("Extreme cold · 55% available"),
    ).toBeInTheDocument();
    expect(screen.getByText("Cold · 55%")).toBeInTheDocument();
    expect(screen.queryByText("55% limit")).toBeNull();
    const gasRow = rows().find((row) =>
      row.getAttribute("aria-label")?.startsWith(`Inspect ${gas.name}`),
    );
    expect(gasRow).toHaveAttribute(
      "aria-label",
      `Inspect ${gas.name}, Extreme cold, 55% available`,
    );
  });
});

describe("the interties view", () => {
  it.each(["Active", "History"])(
    "keeps inherited terms without a supplier intertie in %s",
    (section) => {
      const targetId = "valley-electric";
      const opening = borderingGame([targetId]);
      const { quoteKey } = acquisitionQuote(opening, targetId)!;
      const game = cloneDeep(
        gameReducer(
          opening,
          acquireUtility({ targetId, financed: true, quoteKey }),
        ),
      );
      expect(ownedUtility(game, targetId)).toBe(true);
      expect(game.transmission!.lines.map((line) => line.corridorId)).toEqual([
        "vt-champlain-regional",
      ]);
      const terms = connectionAgreements(game, targetId);
      expect(terms.map((term) => term.id)).toEqual([
        "valley-nuclear",
        "valley-quebec",
      ]);
      if (section === "History") {
        const end = Math.max(...terms.map((term) => term.endMinute));
        for (const tick of game.timeline) tick.minute += end - game.date.minute;
        game.date = getDateFromMinute(end, game.startingYear);
      }
      renderFacilities(game, null, undefined, "AGREEMENTS");
      if (section === "History") {
        for (const summary of screen.getAllByText("History", { exact: true }))
          fireEvent.click(summary);
      }
      // Champlain has terms with the same names. Each company must appear exactly once.
      for (const term of terms) {
        const cards = screen.getAllByRole("article", { name: term.name });
        expect(cards).toHaveLength(2);
        expect(
          cards.filter((card) => card.textContent?.includes("Valley Electric")),
        ).toHaveLength(1);
      }
      expect(
        screen.queryByRole("heading", { name: "Offers" }),
      ).not.toBeInTheDocument();
    },
  );

  it("shows the active local currency in an unaffordable intertie build warning", () => {
    const game = createGame({ scenarioId: 115 });
    game.transmission!.lines = [];
    game.timeline = game.timeline.map((tick) => ({ ...tick, cash: 1 }));
    render(
      <CurrencyContext.Provider value={currencyByCode("INR")}>
        <Provider store={configureStore({ reducer: { ui: uiReducer } })}>
          <TransmissionPanel
            game={game}
            projectsOnly
            onBuild={jest.fn()}

            onBuyingRule={jest.fn()}
            onSellingRule={jest.fn()}
          />
        </Provider>
      </CurrencyContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Build an intertie" }));
    const warnings = screen.getAllByText(/^Need .* down payment · you have/);
    expect(warnings.length).toBeGreaterThan(0);
    for (const warning of warnings) {
      expect(warning).toHaveTextContent(
        /^Need ₹[\d.]+[kMBT]? down payment · you have ₹89.9$/,
      );
      expect(warning).not.toHaveTextContent("$");
    }
    expect(
      screen.getAllByRole("button", { name: /Review purchase of .* intertie/ }),
    ).not.toHaveLength(0);
  });

  it("explains and offers California connection projects", async () => {
    const game = playedGame(0);
    renderProjects(game);
    expect(
      screen.queryByText("Share power with nearby grids"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Connection projects")).not.toBeInTheDocument();
    expect(screen.getByText("Pacific Northwest")).toBeInTheDocument();
    expect(screen.queryByLabelText("Buying")).toBeNull();
    expect(
      screen.getAllByRole("button", { name: /Review purchase of .* intertie/ }),
    ).not.toHaveLength(0);
    expect(screen.getAllByText("Total cost")).toHaveLength(2);
    const north = screen.getByTestId("transmission-project-california-north");
    await user.click(
      within(north).getByRole("button", { name: /^Show .* details$/ }),
    );
    expect(within(north).queryByText("Down payment")).not.toBeInTheDocument();
    await user.click(
      within(north).getByRole("button", { name: /Review purchase/ }),
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("$57.3M now");
    expect(dialog).toHaveTextContent("$11.5M now + ");
    expect(dialog).toHaveTextContent("Loan option");
    expect(dialog).not.toHaveTextContent("Payments start now");
  });

  it("tells the neighbours apart by kind, typical year, peak help and price", async () => {
    renderProjects(playedGame(0));
    const north = screen.getByTestId("transmission-project-california-north");
    const south = screen.getByTestId("transmission-project-california-south");
    expect(within(north).getByText("Seasonal hydro")).toBeInTheDocument();
    expect(within(south).getByText("Solar surplus")).toBeInTheDocument();
    expect(within(north).getByText("Existing corridor")).toBeInTheDocument();
    // Neighbour character and the typical year are comparison material, so they sit behind the
    // same disclosure the generator and storage cards use.
    for (const card of [north, south]) {
      await user.click(
        within(card).getByRole("button", { name: /^Show .* details$/ }),
      );
    }
    for (const card of [north, south]) {
      expect(
        within(card).getByRole("img", { name: /^Typical year of import room/ }),
      ).toBeInTheDocument();
      expect(
        within(card).getByText(/^Low \w{3} [\d.]+MW$/),
      ).toBeInTheDocument();
      expect(within(card).getByText("At your peak")).toBeInTheDocument();
      expect(within(card).getByText(/^~[\d.]+MW$/)).toBeInTheDocument();
      expect(within(card).getByText(/^\$\d+–\d+\/MWh$/)).toBeInTheDocument();
    }
    expect(
      within(south).getByText("Cheapest midday · priciest evening"),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", {
        name: "Review purchase of Desert Southwest intertie",
      }),
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Online in52 months");
    expect(dialog).not.toHaveTextContent("Portfolio outlook");
    expect(dialog).not.toHaveTextContent("Typical price");
    expect(dialog).not.toHaveTextContent("backup is not guaranteed");
  });

  it("keeps every earlier tutorial focused on plants", () => {
    for (const scenarioId of [0, 1, 2, 4, 3, 5]) {
      renderFacilities(createGame({ scenarioId }), null);
      expect(screen.queryByRole("tablist")).toBeNull();
      expect(screen.queryByText("Interties")).toBeNull();
      cleanup();
    }
  });

  it("shows researched local market names outside California", async () => {
    const game = createGame({ scenarioId: 103 });
    game.location = { ...game.location, id: "Dublin", name: "Dublin" };
    game.date = { ...game.date, year: 2024 };
    renderProjects(game);

    expect(screen.getByText("Great Britain")).toBeInTheDocument();
    expect(screen.getByText("Continental Europe")).toBeInTheDocument();
  });

  it("lists connections whose real path had not been built yet", () => {
    const game = createGame({ scenarioId: 103 });
    game.location = { ...game.location, id: "Dublin", name: "Dublin" };
    game.date = { ...game.date, year: 2008 };
    renderProjects(game);

    expect(screen.getByText("Continental Europe")).toBeInTheDocument();
    expect(screen.queryByText("Great Britain")).toBeNull();
    expect(
      screen.getByText("Opens later: Great Britain in 2012"),
    ).toBeInTheDocument();
  });

  it("gives the northern approval a stable target and specific name", async () => {
    renderProjects(createGame({ scenarioId: 100 }));

    const approval = screen.getByRole("button", {
      name: "Review purchase of Pacific Northwest intertie",
    });
    expect(approval).toHaveAttribute("id", "review-intertie-california-north");
    expect(
      screen.getByTestId("transmission-project-california-north"),
    ).toHaveAttribute("data-corridor-id", "california-north");
  });

  it("reviews and cancels before committing a financed intertie", async () => {
    const onBuild = jest.fn();
    renderProjects(createGame({ scenarioId: 100 }), onBuild);
    const review = screen.getByRole("button", {
      name: "Review purchase of Pacific Northwest intertie",
    });
    await user.click(review);
    expect(onBuild).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).not.toHaveTextContent(
      "Payments start now",
    );
    await user.click(screen.getByRole("button", { name: "close" }));
    expect(onBuild).not.toHaveBeenCalled();
    await user.click(review);
    await user.click(screen.getByRole("button", { name: "Take loan" }));
    expect(onBuild).toHaveBeenCalledTimes(1);
    expect(onBuild).toHaveBeenCalledWith("california-north", true);
  });

  it("shows usable directional capacities in the catalog and purchase review", async () => {
    renderProjects(createGame({ scenarioId: 115 }));
    const card = screen.getByTestId(
      "transmission-project-india-bangladesh-upgrade",
    );
    expect(card).toHaveTextContent("Import capacity30MW");
    expect(card).toHaveTextContent("Export capacity100MW");
    expect(card).not.toHaveTextContent("Line capacity");
    await user.click(
      within(card).getByRole("button", { name: /Review purchase/ }),
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Import capacity30MW");
    expect(dialog).toHaveTextContent("Export capacity100MW");
    expect(dialog).not.toHaveTextContent("105MW");
  });
});

describe("unified connections", () => {
  function connectedGame(): GameType {
    const game = playedGame(0);
    game.transmission!.lines = TRANSMISSION_CORRIDORS.filter((corridor) =>
      corridor.id.startsWith("california-"),
    ).map((corridor, i) => ({
      id: i + 1,
      corridorId: corridor.id,
      name: corridor.name,
      capacityW: corridor.capacityW,
      buildCost: corridor.buildCost,
      annualOperatingCost: corridor.annualOperatingCost,
      yearsToBuildLeft: i,
      minuteCreated: game.date.minute,
      financed: true,
      loanAmountLeft: 1000,
      loanMonthlyPayment: 10,
      interestRate: game.interestRate,
      currentFlowW: 0,
    }));
    return game;
  }

  describe.each(["FLEET", "AGREEMENTS"] as const)(
    "%s intertie selection",
    (pane) => {
      it.each([
        ["california-north", true],
        ["california-south", true],
        ["california-south", false],
      ] as const)(
        "does not expand a rebuilt %s with a reused ID (render removal: %s)",
        async (corridorId, renderRemoval) => {
          const initial = createGame({ scenarioId: 100, seed: 61 });
          currentTick(initial)!.cash = 1e9;
          const game = gameReducer(
            initial,
            buildTransmissionLine({
              corridorId: "california-north",
              financed: true,
            }),
          );
          const [line] = game.transmission!.lines;
          const { rerenderGame, onTransmissionCancel } = renderFacilities(
            game,
            null,
            undefined,
            pane,
          );
          const inspect = () =>
            screen.getByRole("button", { name: /^Inspect .*building/i });
          await user.click(inspect());
          const cancel = () =>
            screen.getByRole("button", { name: /^Cancel construction of/ });
          await user.click(cancel());
          await user.click(screen.getByRole("button", { name: "Never mind" }));
          expect(onTransmissionCancel).not.toHaveBeenCalled();
          expect(inspect()).toHaveAttribute("aria-expanded", "true");
          await user.click(cancel());
          await user.click(
            screen.getByRole("button", { name: "Cancel construction" }),
          );
          expect(onTransmissionCancel).toHaveBeenCalledWith(line.id);
          // Sending the command alone must not collapse the row if the host refuses.
          expect(inspect()).toHaveAttribute("aria-expanded", "true");
          const removed = gameReducer(game, cancelTransmissionLine(line.id));
          expect(removed.transmission!.lines).toHaveLength(0);
          // A batched update replaces the original row directly. Otherwise wait
          // for the removal animation to finish before rebuilding.
          const beforeRebuild = renderRemoval ? null : inspect();
          if (renderRemoval) rerenderGame(removed);
          await waitFor(() =>
            expect(
              screen.queryByRole("button", { name: /^Inspect .*building/i }),
            ).toBe(beforeRebuild),
          );
          const rebuilt = gameReducer(
            removed,
            buildTransmissionLine({ corridorId, financed: true }),
          );
          expect(rebuilt.transmission!.lines).toMatchObject([
            { id: line.id, corridorId },
          ]);
          rerenderGame(rebuilt);
          expect(inspect()).toHaveAttribute("aria-expanded", "false");
        },
      );
      it("keeps the active row through flow changes and removal of another line", async () => {
        const game = connectedGame();
        const [line, other] = game.transmission!.lines;
        const { rerenderGame } = renderFacilities(game, null, undefined, pane);
        await user.click(
          screen.getByRole("button", { name: /^Inspect .*idle/ }),
        );
        line.currentFlowW = 42e6;
        rerenderGame({ ...game });
        expect(
          screen.getByRole("button", { name: /^Inspect .*importing 42MW/ }),
        ).toHaveAttribute("aria-expanded", "true");
        const remaining = gameReducer(game, cancelTransmissionLine(other.id));
        expect(remaining.transmission!.lines).toHaveLength(1);
        rerenderGame(remaining);
        expect(
          screen.getByRole("button", {
            name: new RegExp("^Inspect " + line.name),
          }),
        ).toHaveAttribute("aria-expanded", "true");
      });
    },
  );

  it("gives the same intertie distinct Inspect IDs in Fleet and Agreements", () => {
    const game = connectedGame();
    renderFacilities(game, null, undefined, "FLEET");
    renderFacilities(game, null, undefined, "AGREEMENTS");
    const buttons = screen.getAllByRole("button", {
      name: /Inspect .*idle, 210MW available/,
    });
    expect(buttons).toHaveLength(2);
    expect(buttons[0].id).toBeTruthy();
    expect(buttons[1].id).toBeTruthy();
    expect(buttons[0].id).not.toBe(buttons[1].id);
  });

  it("restores Inspect after flow changes but not to another corridor reusing the line number", async () => {
    const memory = new Map<string, unknown>();
    const store = configureStore({ reducer: { ui: uiReducer } });
    function Workspace({ game }: { game?: GameType }) {
      const ref = React.useRef<HTMLDivElement>(null);
      useToolFocusMemory(ref, memory, game ? "AGREEMENTS" : "map");
      return (
        <div ref={ref}>
          {game && (
            <section data-game-tool="AGREEMENTS">
              <TransmissionPanel
                game={game}
                onBuild={jest.fn()}
                onBuyingRule={jest.fn()}
                onSellingRule={jest.fn()}
              />
            </section>
          )}
        </div>
      );
    }
    const game = connectedGame();
    const [line, other] = game.transmission!.lines;
    const stop = rememberToolInput(() => memory);
    try {
      const view = render(<Workspace game={game} />, {
        wrapper: ({ children }) => (
          <Provider store={store}>{children}</Provider>
        ),
      });
      const inspect = screen.getByRole("button", {
        name: `Inspect ${line.name}, idle, 210MW available`,
      });
      act(() => inspect.focus());
      fireEvent.keyDown(inspect, { key: "Escape" });
      view.rerender(<Workspace />);
      line.currentFlowW = 42e6;
      fireEvent.keyDown(document, { key: "t" });
      view.rerender(<Workspace game={game} />);
      const updated = screen.getByRole("button", {
        name: `Inspect ${line.name}, importing 42MW of 210MW`,
      });
      await waitFor(() => expect(updated).toHaveFocus());

      fireEvent.keyDown(updated, { key: "Escape" });
      view.rerender(<Workspace />);
      game.transmission!.lines = [{ ...other, id: line.id }];
      fireEvent.keyDown(document, { key: "t" });
      view.rerender(<Workspace game={game} />);
      const replacement = screen.getByRole("button", {
        name: /Inspect .*building/i,
      });
      expect(replacement.id).not.toBe(updated.id);
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      expect(replacement).not.toHaveFocus();
    } finally {
      stop();
    }
  });

  it("shows operating and unfinished interties in Agreements", async () => {
    const game = connectedGame();
    const [operating, building] = game.transmission!.lines;
    renderFacilities(game, null, undefined, "AGREEMENTS");

    expect(
      screen.getByRole("button", {
        name: `Inspect ${operating.name}, idle, 210MW available`,
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: /Inspect .*building/i }),
    ).toHaveTextContent("Building 0% · 12 months left");
    expect(
      screen.getByRole("button", { name: "Compare offers" }),
    ).toBeVisible();
    expect(screen.getByText("Pacific Northwest")).toBeVisible();
    expect(screen.queryByText("Desert Southwest")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Build an intertie" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByText(building.name));
    expect(screen.getByText("Refund if canceled")).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Buying" })).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Selling" })).toBeVisible();
  });

  it.each([
    [55, 0, 1],
    [90, 0, 1],
    [95, 0, 0],
    [55, 1, 0],
  ] as const)(
    "labels an operating intertie at %d%% capacity with %d years of construction left",
    (percent, yearsToBuildLeft, badgeCount) => {
      const game = connectedGame();
      const line = game.transmission!.lines[0];
      line.yearsToBuildLeft = yearsToBuildLeft;
      getTimeFromTimeline(
        game.date.minute,
        game.timeline,
      )!.transmissionCapacityLimitsWByCorridor = {
        [line.corridorId]: (line.capacityW * percent) / 100,
      };
      renderFacilities(game, null);
      expect(screen.queryAllByText(`${percent}% limit`)).toHaveLength(
        badgeCount,
      );
      expect(
        screen.queryAllByLabelText(
          `Temporarily limited to ${percent}% of rated capacity`,
        ),
      ).toHaveLength(badgeCount);
    },
  );

  it("keeps connections outside dispatch and reports network flow only once", async () => {
    const game = connectedGame();
    renderFacilities(game, null);
    expect(rows()).toHaveLength(game.facilities.length);
    // These assertions inspect the drag-library boundary, which has no accessible role.
    /* eslint-disable testing-library/no-node-access */
    const connections = document.querySelectorAll(".transmissionLine");
    expect(connections).toHaveLength(2);
    expect(document.querySelectorAll(".tradingControls")).toHaveLength(1);
    expect(
      within(connections[0] as HTMLElement).queryByRole("button", {
        name: /^Reorder /,
      }),
    ).not.toBeInTheDocument();
    /* eslint-enable testing-library/no-node-access */
    // A built line reports the power actually moving over it instead of a static "Connected"
    // that never changes
    expect(connections[0]).toHaveTextContent("Idle 0/210MW");
    expect(connections[0]).not.toHaveTextContent("Connected");
    expect(connections[1]).toHaveTextContent("Building");
    await user.click(screen.getByText(game.transmission!.lines[0].name));
    expect(
      screen.getByRole("button", {
        name: `Inspect ${game.transmission!.lines[0].name}, idle, 210MW available`,
      }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(connections[0]).toHaveTextContent("Loan balance");
    // The connected line reports what it can do right now beside its typical year
    expect(connections[0]).toHaveTextContent(/Price now\$\d+/);
    expect(connections[0]).toHaveTextContent(/Import available now[\d.]+MW/);
    expect(connections[0]).toHaveTextContent("Import capacity210MW");
    expect(connections[0]).toHaveTextContent("Export capacity150MW");
    expect(connections[0]).toHaveTextContent(/Typical price\$\d+–\d+\/MWh/);
    expect(connections[0]).not.toHaveTextContent("At your peak");
    expect(connections[0]).toHaveTextContent("Emissions");
    expect(
      within(connections[0] as HTMLElement).getByRole("img", {
        name: /^Typical year of import room/,
      }),
    ).toBeInTheDocument();
  });

  it("speaks the export magnitude against the unrounded directional limit", () => {
    const game = connectedGame();
    const line = game.transmission!.lines[0];
    Object.assign(line, { capacityW: 69.35e6, currentFlowW: -69.2e6 });
    renderFacilities(game, null);
    const button = screen.getByRole("button", {
      name: `Inspect ${line.name}, exporting 69.2MW of 69.35MW`,
    });
    expect(button).toHaveTextContent("Exporting 69.2/69.35MW");
  });

  it.each([
    [196e6, "Importing 196/200MW", "importing 196MW of 200MW"],
    [200e6, "Importing 200/200MW", "importing 200MW of 200MW"],
    [-146e6, "Exporting 146/150MW", "exporting 146MW of 150MW"],
    [-150e6, "Exporting 150/150MW", "exporting 150MW of 150MW"],
    [199.9e6, "Importing <100% of 200MW", "importing less than 100% of 200MW"],
  ] as const)(
    "distinguishes partial flow from the directional limit (%d W)",
    (currentFlowW, visible, spoken) => {
      const game = connectedGame();
      const line = game.transmission!.lines[0];
      Object.assign(line, { capacityW: 200e6, currentFlowW });
      renderFacilities(game, null);
      const button = screen.getByRole("button", {
        name: `Inspect ${line.name}, ${spoken}`,
      });
      expect(button).toHaveTextContent(visible);
    },
  );

  it.each([
    [42e6, "Importing", "42/210MW", "importing 42MW of 210MW"],
    [-42e6, "Exporting", "42/150MW", "exporting 42MW of 150MW"],
  ])(
    "names a line's flow direction in words (%d W)",
    (flowW, word, reading, spoken) => {
      const game = connectedGame();
      game.transmission!.lines[0].currentFlowW = flowW;
      renderFacilities(game, null);
      // eslint-disable-next-line testing-library/no-node-access
      const line = document.querySelector(".transmissionLine")!;
      // Unsigned: the word carries direction, not a minus sign against the rating
      expect(line).toHaveTextContent(`${word} ${reading}`);
      expect(line).not.toHaveTextContent("-42");
      expect(
        screen.getByRole("button", {
          name: `Inspect ${game.transmission!.lines[0].name}, ${spoken}`,
        }),
      ).toBeInTheDocument();
    },
  );

  it("shows a building line's outlook without claiming it can import yet", async () => {
    const game = connectedGame();
    game.transmission!.lines[1].minuteCreated -= 12 * MINUTES_PER_MONTH;
    renderFacilities(game, null);
    await user.click(screen.getByText(game.transmission!.lines[1].name));
    // eslint-disable-next-line testing-library/no-node-access
    const building = document.querySelectorAll(".transmissionLine")[1];
    expect(building).not.toHaveTextContent("Power can flow when construction");
    expect(building).toHaveTextContent("Building 50% · 12 months left");
    expect(building).not.toHaveTextContent("Line capacity");
    expect(building).toHaveTextContent("Import capacity140MW");
    expect(building).toHaveTextContent("Export capacity150MW");
    expect(building).toHaveTextContent(
      `Refund if canceled${formatMoneyConcise(game.transmission!.lines[1].buildCost - 1000)}`,
    );
    expect(building).toHaveTextContent("After loan payoff");
    expect(building).toHaveTextContent("Emissions");
    expect(building).not.toHaveTextContent("Import available now");
    expect(building).toHaveTextContent("Typical price");
  });

  it.each([
    ["PAUSED", "true"],
    ["FAST", "false"],
  ] as const)(
    "draws an intertie under construction with the same row anatomy as a plant (clock %s)",
    (speed, paused) => {
      const game = connectedGame();
      game.speed = speed;
      const plant = game.facilities[0];
      plant.yearsToBuild = 2;
      plant.yearsToBuildLeft = 1;
      // Half built, with a year to go: the same reading as the plant above
      game.transmission!.lines[1].minuteCreated -= 12 * MINUTES_PER_MONTH;
      renderFacilities(game, null);
      /* eslint-disable testing-library/no-node-access */
      const plantRow = document.querySelector(
        `.facilityRow[data-facility="${plant.name}"]`,
      )!;
      const lineRow = document.querySelectorAll(".transmissionLine")[1];
      const parts = (row: Element) => ({
        header: row.querySelector(".facilityRowHeader")!,
        text: row.querySelector(".facilityText")!,
        status: row.querySelector(".facilityStatus")!,
        detail: row.querySelector(".facilityStatusDetail")!,
        bar: row.querySelector(".constructionProgress")!,
        fill: row.querySelector(".constructionProgressFill")!,
        badge: row.querySelector(
          '.facilityActivity [data-concept="construction"]',
        ),
      });
      const [plantParts, lineParts] = [parts(plantRow), parts(lineRow)];

      // Same words, in the same two pieces: the reading, then the time left
      expect(plantParts.status).toHaveTextContent("Building 50%");
      expect(lineParts.status).toHaveTextContent("Building 50%");
      expect(plantParts.detail).toHaveTextContent("· 12 months left");
      expect(lineParts.detail).toHaveTextContent("· 12 months left");

      // The meter is the same decorative element, a child of the row's text, so one rule can
      // pin it across the foot of the whole header whatever kind of row it is in
      for (const row of [plantParts, lineParts]) {
        expect(row.bar.parentElement).toBe(row.text);
        expect(row.header).toContainElement(row.bar as HTMLElement);
        expect(row.bar).toHaveAttribute("aria-hidden", "true");
        expect(row.bar).toHaveAttribute("data-paused", paused);
        // Sized only: colour comes from the stylesheet, not from the row
        expect(row.fill.getAttribute("style")).toBe("width: 50%;");
        expect(row.badge).not.toBeNull();
      }

      // And so is everything around it, element for element and class for class
      const skeleton = (element: Element) =>
        Array.from(element.querySelectorAll("*"))
          .map((node) => `${node.tagName}.${node.getAttribute("class")}`)
          .join(" ");
      expect(skeleton(lineParts.text)).toBe(skeleton(plantParts.text));
      /* eslint-enable testing-library/no-node-access */
    },
  );
});

it.each([false, true])(
  "offers direct utility acquisition in a native or validated base-116 mod (mod: %s)",
  async (mod) => {
    const customScenario = mod
      ? modScenario({
          schemaVersion: 1,
          gameApi: 1,
          id: "community-valley",
          title: "Community Valley",
          creator: "Planner",
          version: "1",
          description: "Keep the regional utility supplied.",
          baseScenarioId: 116,
          seed: 12345,
        })
      : undefined;
    const state = createGame({
      scenarioId: customScenario?.id ?? 116,
      scenario: customScenario,
      seed: 12345,
    });
    const game = cloneDeep(state);
    const [targetId] = [...regionalCompetitorSites(game)].find(
      ([, site]) => site.competitorId === "ridge-electric" && !site.assetId,
    )!;
    const target = regionalMapViews(game).find(
      ({ tile }) => tile.id === targetId,
    )!.tile;
    const onAcquire = jest.fn();
    render(
      <Provider
        store={configureStore({ reducer: { ui: uiReducer, game: () => game } })}
      >
        <TerritoryNetwork
          game={game}
          facilityActions={{
            onSell: jest.fn(),
            onTogglePause: jest.fn(),
          }}
          onAcquire={onAcquire}
        />
      </Provider>,
    );
    const label = `Inspect ${target.id}`;
    const tile = screen.getByLabelText(label, { selector: "button" });
    expect(tile).toHaveAccessibleName(label);
    expect(tile).toBeVisible();
    await user.click(tile);
    const acquire = within(screen.getByRole("dialog")).getByRole("button", {
      name: /^Acquire \(\$/,
    });
    expect(acquire).toBeEnabled();
    expect(game.transmission!.lines.map((line) => line.corridorId)).toEqual([
      "vt-champlain-regional",
    ]);
    await user.click(acquire);
    const review = screen.getByRole("dialog", {
      name: "Acquire Ridge Electric?",
    });
    expect(review).toBeVisible();
    expect(onAcquire).not.toHaveBeenCalled();
    await user.click(within(review).getByRole("button", { name: "Cancel" }));
    expect(
      screen.queryByRole("dialog", { name: "Acquire Ridge Electric?" }),
    ).not.toBeInTheDocument();
    expect(onAcquire).not.toHaveBeenCalled();
  },
);

describe("mouse facility selection", () => {
  const matchMedia = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = (query) => ({
      ...matchMedia(query),
      matches: query === "(any-pointer: fine)",
    });
  });
  afterEach(() => {
    window.matchMedia = matchMedia;
  });

  function fleet(): GameType {
    const game = createGame({ scenarioId: 100 });
    game.facilities = Array.from({ length: 5 }, (_, i) => ({
      ...cloneDeep(game.facilities[i % 2]),
      id: i + 1,
      name: `Plant ${i + 1}`,
    }));
    return game;
  }

  it.each([
    ["Shift", "shiftKey"],
    ["Meta", "metaKey"],
    ["Control", "ctrlKey"],
  ])("never shows a row checkbox while %s is held", (key, flag) => {
    renderFacilities(fleet(), null);
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.keyDown(document.body, { key, [flag]: true });
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.keyUp(document.body, { key });
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Actions" })).toBeNull();
  });

  it("replaces generation with bulk actions, including without interties", async () => {
    const game = fleet();
    game.transmission = undefined;
    renderFacilities(game, null);
    expect(screen.getByText(/^Generating /)).toBeInTheDocument();
    expect(screen.queryByText(/^Facilities \(/)).toBeNull();
    fireEvent.click(rows()[0], { metaKey: true });
    expect(
      screen.getByRole("status", { name: "Facility selection" }),
    ).toHaveTextContent("1 facility selected");
    expect(screen.queryByText(/^Generating /)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Actions" }));
    expect(
      screen.getByRole("menu", { name: "Facility actions" }),
    ).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.getByText(/^Generating /)).toBeInTheDocument();
    await waitFor(() => expect(rows()[0]).toHaveFocus());
  });

  it("highlights selected rows without a checkmark and separates toggling from inspection", async () => {
    renderFacilities(fleet(), null);
    fireEvent.click(rows()[0]);
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(rows()[2], { metaKey: true });
    fireEvent.keyUp(document.body, { key: "Meta" });
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(rows()[0]).toHaveAttribute("aria-pressed", "true");
    expect(rows()[2]).toHaveAttribute("aria-pressed", "true");
    // The removed checkmark was decorative and had no accessible role.
    // eslint-disable-next-line testing-library/no-node-access
    expect(rows()[2].querySelector(".facilitySelectionSlot")).toBeNull();
    fireEvent.click(rows()[1], { metaKey: true });
    fireEvent.keyUp(document.body, { key: "Meta" });
    expect(
      screen.getByRole("status", { name: "Facility selection" }),
    ).toHaveTextContent("3 facilities selected");
    fireEvent.click(rows()[4]);
    expect(rows()[4]).toHaveAttribute("aria-expanded", "true");
    expect(rows()[4]).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.getByRole("status", { name: "Facility selection" }),
    ).toHaveTextContent("3 facilities selected");
    await user.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("opens the existing eligible actions from the selection bar without a context click", async () => {
    const game = fleet();
    game.facilities[1].paused = true;
    const view = renderFacilities(game, null);
    fireEvent.click(rows()[0], { ctrlKey: true });
    fireEvent.click(rows()[1], { ctrlKey: true });
    const actions = screen.getByRole("button", { name: "Actions" });
    expect(actions).toHaveAttribute("aria-haspopup", "menu");
    await user.click(actions);
    const menu = screen.getByRole("menu", { name: "Facility actions" });
    expect(
      within(menu).getByRole("menuitem", { name: "Resume (1)" }),
    ).toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: "Pause (1)" }));
    expect(view.onTogglePause).toHaveBeenCalledWith(1);
    await user.click(actions);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(rows()[0]).toHaveFocus());
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("clears a deliberate single selection and an empty selection mode with Escape", async () => {
    renderFacilities(fleet(), null);
    fireEvent.click(rows()[0], { metaKey: true });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(rows()[0]).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(rows()[0], { metaKey: true });
    fireEvent.click(rows()[0], { metaKey: true });
    expect(rows()[0]).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Actions" })).toBeDisabled();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Actions" })).toBeNull();
  });

  it("clears a deliberate single selection when Escape cancels a keyboard drag", () => {
    const ref = React.createRef<Facilities>();
    renderFacilities(fleet(), null, ref);
    fireEvent.click(rows()[0], { metaKey: true });
    act(() =>
      ref.current!.onBeforeDragStart({
        draggableId: "f1",
        type: "DEFAULT",
        source: { droppableId: "droppable", index: 0 },
        mode: "SNAP",
      }),
    );
    act(() =>
      ref.current!.onDragEnd({
        draggableId: "f1",
        type: "DEFAULT",
        source: { droppableId: "droppable", index: 0 },
        destination: null,
        reason: "CANCEL",
        mode: "SNAP",
        combine: null,
      }),
    );
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Actions" })).toBeNull();
    expect(rows()[0]).toHaveAttribute("aria-pressed", "false");
  });

  it("keeps focus on the reorder grip when releasing a modifier", () => {
    renderFacilities(fleet(), null);
    const grip = screen.getByRole("button", { name: "Reorder Plant 2" });
    fireEvent.keyDown(rows()[1], { key: "Shift", shiftKey: true });
    act(() => grip.focus());
    fireEvent.keyUp(grip, { key: "Shift" });
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(grip).toHaveFocus();
  });

  it("supports ranges from a row click as well as the inspection target", async () => {
    renderFacilities(fleet(), null);
    fireEvent.click(rows()[1]);
    fireEvent.click(rows()[3], { shiftKey: true });
    expect(rows().map((row) => row.getAttribute("aria-pressed"))).toEqual([
      "false",
      "true",
      "true",
      "true",
      "false",
    ]);
  });

  it("selects anchored ranges in either direction and toggles nonadjacent facilities with Ctrl or Cmd", () => {
    renderFacilities(fleet(), null);
    fireEvent.click(rows()[1]);
    fireEvent.click(rows()[4], { shiftKey: true });
    expect(rows().map((row) => row.getAttribute("aria-pressed"))).toEqual([
      "false",
      "true",
      "true",
      "true",
      "true",
    ]);
    fireEvent.click(rows()[0], { shiftKey: true });
    expect(rows().map((row) => row.getAttribute("aria-pressed"))).toEqual([
      "true",
      "true",
      "false",
      "false",
      "false",
    ]);
    fireEvent.click(rows()[3], { ctrlKey: true });
    fireEvent.click(rows()[1], { metaKey: true });
    expect(rows().map((row) => row.getAttribute("aria-pressed"))).toEqual([
      "true",
      "false",
      "false",
      "true",
      "false",
    ]);
    fireEvent.contextMenu(rows()[1], { button: 0, ctrlKey: true });
    expect(rows()[1]).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.keyDown(rows()[0], { key: "Escape" });
    expect(
      rows().every((row) => row.getAttribute("aria-pressed") === "false"),
    ).toBe(true);
  });

  it("clears multi-select with Escape when focus is outside the fleet", () => {
    const view = renderFacilities(fleet(), null);
    fireEvent.click(rows()[0]);
    fireEvent.click(rows()[2], { shiftKey: true });
    expect(
      rows().filter((row) => row.getAttribute("aria-pressed") === "true"),
    ).toHaveLength(3);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(
      rows().every((row) => row.getAttribute("aria-pressed") === "false"),
    ).toBe(true);
    fireEvent.click(rows()[0]);
    fireEvent.click(rows()[2], { shiftKey: true });
    const calls = view.onSelect.mock.calls.length;
    cleanup();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(view.onSelect).toHaveBeenCalledTimes(calls);
  });

  it("keeps single inspection intact outside the fleet and clears it locally", () => {
    renderFacilities(fleet(), null);
    fireEvent.click(rows()[0]);
    expect(rows()[0]).toHaveAttribute("aria-expanded", "true");
    expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(true);
    expect(rows()[0]).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(rows()[0], { key: "Escape" });
    expect(rows()[0]).toHaveAttribute("aria-expanded", "false");
    expect(rows()[0]).toHaveAttribute("aria-pressed", "false");
  });

  it("leaves Escape to the incoming screen while the fleet is inert", () => {
    const view = renderFacilities(fleet(), null);
    fireEvent.click(rows()[0]);
    fireEvent.click(rows()[2], { shiftKey: true });
    // Compositor marks the outgoing screen inert until its exit animation unmounts it.
    // eslint-disable-next-line testing-library/no-node-access
    const surface = rows()[0].closest(".facilitiesBody")!;
    surface.setAttribute("inert", "");
    const calls = view.onSelect.mock.calls.length;
    expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(true);
    expect(view.onSelect).toHaveBeenCalledTimes(calls);
  });

  it("keeps Escape available after selected facilities leave the fleet", () => {
    const game = fleet();
    const view = renderFacilities(game, null);
    fireEvent.click(rows()[0]);
    fireEvent.click(rows()[2], { shiftKey: true });
    game.facilities = [];
    const calls = view.onSelect.mock.calls.length;
    expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(true);
    expect(view.onSelect).toHaveBeenCalledTimes(calls);
  });

  it("collapses an expanded row when a drag starts, even if the drag is then canceled", () => {
    const game = fleet();
    const ref = React.createRef<Facilities>();
    const view = renderFacilities(game, null, ref);
    fireEvent.click(rows()[0]);
    fireEvent.click(rows()[2], { shiftKey: true });
    game.facilities = game.facilities.slice(3);
    act(() => ref.current!.props.onSelect(game.facilities[0].id));
    expect(rows()[0]).toHaveAttribute("aria-expanded", "true");
    const calls = view.onSelect.mock.calls.length;
    const grip = screen.getByRole("button", { name: "Reorder Plant 4" });
    act(() => grip.focus());
    fireEvent.keyDown(grip, { key: " ", keyCode: 32 });
    expect(rows()[0]).toHaveAttribute("aria-expanded", "false");
    expect(view.onSelect).toHaveBeenCalledTimes(calls + 1);
    expect(view.onSelect).toHaveBeenLastCalledWith(null);
    fireEvent.keyDown(grip, { key: "Escape", keyCode: 27 });
    expect(rows()[0]).toHaveAttribute("aria-expanded", "false");
    expect(view.onSelect).toHaveBeenCalledTimes(calls + 1);
  });

  it("clears multi-select when Escape closes its context menu", async () => {
    renderFacilities(fleet(), null);
    fireEvent.click(rows()[0]);
    fireEvent.click(rows()[2], { shiftKey: true });
    fireEvent.contextMenu(rows()[1]);
    expect(
      screen.getByRole("menu", { name: "Facility actions" }),
    ).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(
      rows().every((row) => row.getAttribute("aria-pressed") === "false"),
    ).toBe(true);
    await waitFor(() => expect(rows()[1]).toHaveFocus());
  });

  it("offers eligible bulk pause and resume actions without toggling the wrong state", async () => {
    const game = fleet();
    game.facilities[1].paused = true;
    game.facilities[2].yearsToBuildLeft = 1;
    const view = renderFacilities(game, null);
    fireEvent.click(rows()[0]);
    fireEvent.click(rows()[2], { shiftKey: true });
    fireEvent.contextMenu(rows()[1]);
    const menu = screen.getByRole("menu", { name: "Facility actions" });
    expect(menu).not.toHaveTextContent("facilities selected");
    expect(menu).not.toHaveTextContent("Counts show eligible facilities");
    expect(
      within(menu).getByRole("menuitem", { name: "Resume (1)" }),
    ).toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: "Pause (1)" }));
    expect(view.onTogglePause).toHaveBeenCalledWith(1);
    expect(view.onTogglePause).toHaveBeenCalledTimes(1);
  });

  it("right clicking an unselected row replaces the group and requires sale confirmation", async () => {
    const view = renderFacilities(fleet(), null);
    fireEvent.click(rows()[0]);
    fireEvent.click(rows()[2], { shiftKey: true });
    fireEvent.contextMenu(rows()[4]);
    const menu = screen.getByRole("menu", { name: "Facility actions" });
    expect(menu).toHaveTextContent("Plant 5");
    expect(menu).not.toHaveTextContent("3 facilities selected");
    await user.click(within(menu).getByRole("menuitem", { name: "Sell" }));
    expect(view.onSell).not.toHaveBeenCalled();
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Sell",
      }),
    );
    expect(view.onSell).toHaveBeenCalledWith(5);
    expect(view.onSell).toHaveBeenCalledTimes(1);
  });

  it("separates construction cancellation, upgrade cancellation, and sale in a mixed selection", async () => {
    const game = fleet();
    game.facilities[1].yearsToBuildLeft = 1;
    game.facilities[2].upgradeInProgress = {
      upgrade: "coldWeatherPackage",
      cost: 1e6,
      startsMinute: game.date.minute,
      completesMinute: game.date.minute + MINUTES_PER_MONTH,
    };
    const view = renderFacilities(game, null);
    fireEvent.click(rows()[0]);
    fireEvent.click(rows()[2], { shiftKey: true });
    fireEvent.contextMenu(rows()[0]);
    const menu = screen.getByRole("menu", { name: "Facility actions" });
    expect(
      within(menu).getByRole("menuitem", { name: "Sell (2)" }),
    ).toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitem", { name: "Cancel construction (1)" }),
    ).toBeInTheDocument();
    await user.click(
      within(menu).getByRole("menuitem", { name: "Cancel upgrade (1)" }),
    );
    expect(view.onCancelRetrofit).toHaveBeenCalledWith(3);
    expect(view.onSell).not.toHaveBeenCalled();
    fireEvent.contextMenu(rows()[0]);
    await user.click(
      screen.getByRole("menuitem", { name: "Cancel construction (1)" }),
    );
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Cancel construction",
      }),
    );
    expect(view.onSell).toHaveBeenCalledWith(2);
  });

  it("starts a new range at the clicked row after its anchor leaves the fleet", () => {
    const game = fleet();
    renderFacilities(game, null);
    fireEvent.click(rows()[1]);
    game.facilities.splice(1, 1);
    fireEvent.click(rows()[3], { shiftKey: true });
    expect(rows().map((row) => row.getAttribute("aria-pressed"))).toEqual([
      "false",
      "false",
      "true",
      "false",
    ]);
  });

  it("does not expose mouse actions while the tutorial hides facility actions", () => {
    const game = createGame({ scenarioId: 0 });
    game.inGame = true;
    game.tutorialStep = 0;
    renderFacilities(game, null);
    fireEvent.contextMenu(rows()[0]);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.queryByText(/Shift-click a range/)).toBeNull();
  });

  it("keeps touch-only devices on the existing inspection path", () => {
    window.matchMedia = matchMedia;
    const game = fleet();
    const view = renderFacilities(game, null);
    fireEvent.click(rows()[0]);
    fireEvent.click(rows()[2], { shiftKey: true });
    expect(view.onSelect).toHaveBeenLastCalledWith(3);
    fireEvent.contextMenu(rows()[0]);
    expect(screen.queryByRole("menu")).toBeNull();
    cleanup();
  });

  it("confirms the combined price of upgrades and blocks a cash shortfall", async () => {
    const game = fleet();
    game.scenarioId = 107;
    game.facilities = game.facilities.slice(0, 2).map(
      (f) =>
        ({
          ...f,
          name: "Gas",
          fuel: "Natural Gas",
          resilience: undefined,
        }) as FacilityOperatingType,
    );
    const total = game.facilities.reduce(
      (sum, f) => sum + retrofitCost(f, game, "coldWeatherPackage")!,
      0,
    );
    getTimeFromTimeline(game.date.minute, game.timeline)!.cash = total - 1;
    const view = renderFacilities(game, null);
    fireEvent.click(rows()[0]);
    fireEvent.click(rows()[1], { shiftKey: true });
    fireEvent.contextMenu(rows()[0]);
    expect(
      screen.queryByRole("menuitem", { name: /^Add cold-weather package/ }),
    ).toBeNull();
    expect(
      screen.getByText("These plants can't be winterized together."),
    ).toBeVisible();
    cleanup();
    getTimeFromTimeline(game.date.minute, game.timeline)!.cash = total;
    const utils = renderFacilities(game, null);
    fireEvent.click(rows()[0]);
    fireEvent.click(rows()[1], { shiftKey: true });
    fireEvent.contextMenu(rows()[0]);
    await user.click(
      screen.getByRole("menuitem", {
        name: "Add cold-weather package (2)",
      }),
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("90% of capacity available for a month");
    expect(view.onRetrofit).not.toHaveBeenCalled();
    await user.click(
      within(dialog).getByRole("button", {
        name: `Pay (${formatPurchasePrice(total)})`,
      }),
    );
    expect(utils.onRetrofit.mock.calls).toEqual([
      [{ facilityId: 1, upgrade: "coldWeatherPackage" }],
      [{ facilityId: 2, upgrade: "coldWeatherPackage" }],
    ]);
  });
});

it("hides sale for a retained facility while leaving its operating controls available", () => {
  const game = cloneDeep(createGame({ scenarioId: 100 }));
  const facility = game.facilities[0];
  facility.saleRestricted = true;
  const { onSell } = renderFacilities(game, facility.id);
  expect(
    screen.queryByRole("button", { name: `Sell ${facility.name}` }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: `Pause ${facility.name}` }),
  ).toBeEnabled();
  expect(screen.getByText("This plant can't be sold.")).toBeInTheDocument();
  expect(onSell).not.toHaveBeenCalled();
});

it("removes an already-paused reactor's resume control when its permanent shutdown starts", () => {
  const opening = createGame({ scenarioId: 126 });
  const unit = opening.facilities.find(
    (facility) => facility.startingAssetId === "chernobyl-unit-4",
  )!;
  unit.paused = true;
  const view = renderFacilities(opening, unit.id);
  expect(
    screen.getByRole("button", { name: "Resume Chernobyl Unit 4" }),
  ).toBeEnabled();

  const april = cloneDeep(opening);
  while (april.date.monthNumber === 3) tickState(april);
  // Paused plants can retain an internal spin-down setpoint without delivering electricity.
  april.facilities.find((facility) => facility.id === unit.id)!.currentW =
    400e6;
  view.rerenderGame(april);

  expect(
    screen.getByRole("button", { name: /^Inspect Chernobyl Unit 4/ }),
  ).toHaveTextContent("0/1 0GW · 0% · paused");

  expect(
    screen.queryByRole("button", { name: "Resume Chernobyl Unit 4" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Pause Chernobyl Unit 4" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Sell Chernobyl Unit 4" }),
  ).not.toBeInTheDocument();
  expect(screen.getByText("This plant can't be sold.")).toBeInTheDocument();
  expect(view.onTogglePause).not.toHaveBeenCalled();
});

it("distinguishes facility inspection actions by seller and opens them from the keyboard", async () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const wind = game.facilities.find(({ fuel }) => fuel === "Wind")!;
  game.utilityExpansion!.acquisitions.push({
    targetId: "valley-electric",
    minute: 0,
    financed: false,
    transferredCustomers: 159000,
  });
  game.facilities = [
    wind,
    { ...wind, id: 999, startingAssetId: "scenario-116-valley-hydro" },
  ];
  renderFacilities(game, null);
  const home = screen.getByRole("button", { name: "Inspect Wind" });
  const valley = screen.getByRole("button", {
    name: "Inspect Wind, Valley Electric",
  });
  home.focus();
  await user.keyboard("{Enter}");
  expect(home).toHaveAttribute("aria-expanded", "true");
  valley.focus();
  await user.keyboard("{Enter}");
  expect(valley).toHaveAttribute("aria-expanded", "true");
  expect(home).toHaveAttribute("aria-expanded", "false");
});

it.each(["FLEET", "FACILITIES"] as const)(
  "reviews capacity expansion from the public %s plant controls",
  async (initialView) => {
    const game = createGame({ scenarioId: 116, seed: 188 });
    currentTick(game)!.cash = 1e12;
    const plant = game.facilities.find(
      (candidate) =>
        facilityExpansionQuote(game, candidate.id, candidate.peakW + 1)
          .status === "ready",
    );
    if (!plant) throw new Error("Expected an expandable starting plant");
    const utils = renderFacilities(
      game,
      initialView === "FLEET" ? plant.id : null,
      undefined,
      initialView,
    );
    if (initialView === "FACILITIES") {
      await user.click(
        screen.getByRole("button", {
          name: `Inspect ${plantTileId(game, plant.id)}`,
        }),
      );
      const inspector = screen.getByRole("dialog", { name: plant.name });
      await user.click(
        within(inspector).getByRole("button", { name: /^Details$/ }),
      );
    }
    await user.click(screen.getByRole("button", { name: "Upgrade" }));
    const review = screen.getByRole("dialog", {
      name: `Upgrade ${plant.name} capacity?`,
    });
    const input = within(review).getByRole("slider");
    const targetSize = Number(input.getAttribute("aria-valuenow")) * 1e6;
    const quote = facilityExpansionQuote(game, plant.id, targetSize);
    if (quote.status !== "ready") throw new Error(quote.reason);
    await user.click(within(review).getByRole("button", { name: /^Pay / }));
    expect(utils.onExpand).toHaveBeenCalledWith({
      facilityId: plant.id,
      targetSize,
      quoteKey: quote.quoteKey,
    });
    expect(utils.onRetrofit).not.toHaveBeenCalled();
  },
);

it("keeps a running plant's reading and glyph while showing capacity construction in its fleet row", () => {
  const game = createGame({ scenarioId: 104, seed: 818 });
  currentTick(game)!.cash = 1e12;
  const plant = game.facilities[0];
  const quote = facilityExpansionQuote(game, plant.id, plant.peakW * 1.2);
  if (quote.status !== "ready") throw new Error(quote.reason);
  const started = cloneDeep(
    gameReducer(
      game,
      expandFacility({
        facilityId: plant.id,
        targetSize: quote.targetSize,
        quoteKey: quote.quoteKey,
      }),
    ),
  );
  // A 25-year-old oil plant delivers 209 MW of its rated 220 MW.
  started.facilities[0].currentW = 104.63e6;
  renderFacilities(started, null);
  const row = screen.getAllByRole("listitem").find((item) =>
    within(item).queryByRole("button", {
      name: /Inspect .*capacity upgrading/,
    }),
  )!;
  expect(
    within(row).getByRole("img", { name: `${plant.name} running` }),
  ).toBeInTheDocument();
  expect(row).toHaveTextContent("Upgrading 0% ·");
  expect(row).toHaveTextContent("50%");
  expect(row).not.toHaveTextContent("offline for an upgrade");
});
