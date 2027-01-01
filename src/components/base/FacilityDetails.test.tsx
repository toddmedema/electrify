import { currencyForLocation } from "../../helpers/Currency";
import * as React from "react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import cloneDeep from "lodash.clonedeep";
import { createGame } from "../../testing/Simulator";
import { SCENARIOS } from "../../data/Scenarios";
import { STANDARD_GAS_DESIGN_MIN_TEMP_C } from "../../data/Hazards";
import { formatMoneyConcise, formatPercent } from "../../helpers/Format";
import {
  formatSummaryRate,
  formatSummaryMoney,
} from "../../helpers/SummaryFormat";
import { getSolarOutputFactor } from "../../helpers/Energy";
import { getTerrainWindOutputFactor } from "../../helpers/TerrainModifiers";
import {
  COLD_DEFINITION_ID,
  HAIL_DEFINITION_ID,
  retrofitCost,
} from "../../helpers/Hazards";
import { MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { FacilityOperatingType, GameType } from "../../Types";
import userEvent from "@testing-library/user-event";
import FacilityDetails from "./FacilityDetails";
import ExpandedFacilityDetails from "./ExpandedFacilityDetails";
import { UnitsContext } from "./UnitsContext";
import { MANUAL_ENTRY } from "./ManualEntries";
import { store, useAppDispatch, useAppSelector } from "../../Store";
import gameReducer from "../../reducers/Game";
import cardReducer from "../../reducers/Card";
import uiReducer from "../../reducers/UI";
import userReducer from "../../reducers/User";
import settingsReducer from "../../reducers/Settings";
import savesReducer from "../../SaveLibrary";
import { expandFacility } from "../../reducers/GameActions";
import { facilityExpansionQuote } from "../../helpers/FacilityExpansion";
import { currentTick } from "../../helpers/GameSelectors";
import { requestCancelFacilityExpansion } from "../../helpers/RequestFacilityExpansion";

// A dam's water section links to the manual, which reads the store; these tests have none.
// The mock keeps the real link's accessible name and adds the entry as an attribute, so a
// test can check where a label's help points.
jest.mock(
  "./ManualLink",
  () =>
    (props: {
      entry: string;
      label?: string;
      text?: string;
      children?: React.ReactNode;
    }) => (
      <button
        type="button"
        data-manual-entry={props.entry}
        aria-label={props.text || `What is ${props.label || props.entry}?`}
      >
        {props.children}
      </button>
    ),
);

// Carbon Fee: a non-tutorial game in San Francisco, starting with a gas plant
function carbonFee(): GameType {
  return createGame({ scenarioId: 100 });
}

// Carbon Fee moved to Pittsburgh, where winters can get cold enough to offer the gas package.
// The starting plant comes packaged there, so it is reset to a standard plant to retrofit.
function coldGame(): GameType {
  const scenario = SCENARIOS.find((candidate) => candidate.id === 100)!;
  const game = createGame({
    scenario: { ...scenario, locationId: "PIT" },
    scenarioId: 100,
  });
  game.facilities[0].resilience = {
    coldWeatherPackage: false,
    designMinTempC: STANDARD_GAS_DESIGN_MIN_TEMP_C,
  };
  return game;
}

function withSolar(game: GameType) {
  const solar = {
    ...cloneDeep(game.facilities[0]),
    id: 3,
    name: "Solar",
    fuel: "Sun",
    resilience: { solarTrackers: false },
  } as FacilityOperatingType;
  game.facilities.push(solar);
  return solar;
}

function details(
  game: GameType,
  facility: FacilityOperatingType,
  onRetrofit: jest.Mock,
  props: Partial<React.ComponentProps<typeof FacilityDetails>> = {},
) {
  return (
    <FacilityDetails
      facility={facility}
      date={game.date}
      seed={game.seed}
      location={game.location}
      game={game}
      onRetrofit={onRetrofit}
      {...props}
    />
  );
}

function showDetails(
  game: GameType,
  facility: FacilityOperatingType,
  props: Partial<React.ComponentProps<typeof FacilityDetails>> = {},
) {
  const onRetrofit = jest.fn();
  const { rerender } = render(details(game, facility, onRetrofit, props));
  return {
    onRetrofit,
    rerender: (next: GameType) =>
      rerender(details(next, facility, onRetrofit, props)),
  };
}

it("shows the delivered biomass price separately from its base price history", () => {
  const game = createGame({ scenarioId: 116, seed: 818 });
  const plant = game.facilities.find((f) => f.fuel === "Biomass")!;
  const delivered = currentTick(game)!.Biomass;
  if (delivered === undefined) throw new Error("Missing biomass price");
  const view = showDetails(game, plant);
  const economics = screen.getByRole("region", { name: "Economics" });
  expect(economics).toHaveTextContent(
    `Delivered biomass price${formatSummaryRate(delivered)}/MMBtu`,
  );
  view.rerender({ ...game, date: { ...game.date, monthsElapsed: 1 } });
  expect(economics).toHaveTextContent("Biomass base price, 2mo");
  expect(
    within(economics).getByLabelText(
      /Biomass base price over the last 2 months/,
    ),
  ).toBeInTheDocument();
});

function outage(
  game: GameType,
  facility: FacilityOperatingType,
  hail: boolean,
  availableFraction: number,
  endsMinute = game.date.minute + MINUTES_PER_MONTH,
) {
  game.worldEvents.active.push({
    key: `${hail ? "hail" : "cold"}:SF:0:f${facility.id}`,
    definitionId: hail ? HAIL_DEFINITION_ID : COLD_DEFINITION_ID,
    startsMinute: game.date.minute,
    endsMinute,
    attributes: {},
    effects: {
      facilityOutputMultipliersById: {
        [String(facility.id)]: availableFraction,
      },
    },
  });
}

function section() {
  return screen.getByRole("region", { name: "Upgrades" });
}

it.each([false, true])(
  "restores focus after the confirmed cancellation removes the expansion (shut down=%s)",
  async (shutdown) => {
    let game = createGame({ scenarioId: 104, seed: 818 });
    const facilityId = game.facilities[0].id;
    currentTick(game)!.cash = 1e12;
    const quote = facilityExpansionQuote(
      game,
      facilityId,
      game.facilities[0].peakW * 1.2,
    );
    if (quote.status !== "ready") throw new Error(quote.reason);
    game = cloneDeep(
      gameReducer(
        game,
        expandFacility({
          facilityId,
          targetSize: quote.targetSize,
          quoteKey: quote.quoteKey,
        }),
      ),
    );
    if (shutdown) game.facilities[0].permanentShutdownMonth = 1;
    const store = configureStore({
      reducer: {
        game: gameReducer,
        card: cardReducer,
        ui: uiReducer,
        user: userReducer,
        settings: settingsReducer,
        saves: savesReducer,
      },
      preloadedState: { game },
      middleware: (defaults) =>
        defaults({ serializableCheck: false, immutableCheck: false }),
    });
    function ConnectedDetails() {
      const current = useAppSelector((state) => state.game);
      const dispatch = useAppDispatch();
      return (
        <ExpandedFacilityDetails
          game={current}
          facility={current.facilities[0]}
          onSell={jest.fn()}
          onTogglePause={jest.fn()}
          onExpand={jest.fn()}
          onCancelExpansion={(id, key) =>
            dispatch(requestCancelFacilityExpansion(id, key))
          }
        />
      );
    }
    render(
      <Provider store={store}>
        <ConnectedDetails />
      </Provider>,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Cancel capacity upgrade" }),
    );
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Cancel upgrade",
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(
      store.getState().game.facilities[0].expansionInProgress,
    ).toBeUndefined();
    expect(currentTick(store.getState().game)!.cash).toBe(1e12);
    expect(
      shutdown
        ? screen.getByRole("region", { name: "Operation" })
        : screen.getByRole("button", { name: "Upgrade" }),
    ).toHaveFocus();
    expect(
      screen.queryAllByRole("region", { name: "Capacity upgrade" }),
    ).toHaveLength(0);
    expect(screen.queryAllByRole("button", { name: "Upgrade" })).toHaveLength(
      shutdown ? 0 : 1,
    );
    expect(
      screen.queryByRole("heading", { name: "Capacity upgrade" }),
    ).not.toBeInTheDocument();
  },
);

describe("weather resilience details", () => {
  it("rates standard gas and offers the cold-weather package", () => {
    const game = coldGame();
    const gas = game.facilities[0];
    showDetails(game, gas);
    expect(section()).not.toHaveTextContent("Standard winterization");
    expect(section()).not.toHaveTextContent("Rated to −8°C");
    expect(
      within(section()).getByRole("button", {
        name: "Add cold-weather package",
      }),
    ).toBeEnabled();
  });

  it("hides unaffordable winterization", () => {
    const game = coldGame();
    const gas = game.facilities[0];
    const cost = retrofitCost(gas, game, "coldWeatherPackage")!;
    game.timeline[0].cash = cost - 1000000;
    showDetails(game, gas);
    expect(
      screen.queryByRole("button", { name: /^Add cold-weather package/ }),
    ).toBeNull();
    expect(screen.getByText("This plant can't be winterized.")).toBeVisible();
    expect(screen.queryByText(/more cash needed/)).toBeNull();
  });

  it("disables Pay when cash falls short while the dialog is open", () => {
    const game = coldGame();
    const gas = game.facilities[0];
    const cost = retrofitCost(gas, game, "coldWeatherPackage")!;
    const { onRetrofit, rerender } = showDetails(game, gas);
    fireEvent.click(
      within(section()).getByRole("button", {
        name: /^Add cold-weather package/,
      }),
    );
    const poorer = cloneDeep(game);
    poorer.timeline[0].cash = cost - 2000000;
    rerender(poorer);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(
      `${formatMoneyConcise(2000000)} more cash needed.`,
    );
    const pay = within(dialog).getByRole("button", { name: /^Pay / });
    expect(pay).toBeDisabled();
    fireEvent.click(pay);
    expect(onRetrofit).not.toHaveBeenCalled();
  });

  it("confirms a winterization retrofit and moves focus after paying", () => {
    const game = coldGame();
    const gas = game.facilities[0];
    const cost = retrofitCost(gas, game, "coldWeatherPackage")!;
    const { onRetrofit } = showDetails(game, gas);
    fireEvent.click(
      within(section()).getByRole("button", {
        name: "Add cold-weather package",
      }),
    );
    const dialog = screen.getByRole("dialog", {
      name: `Add cold-weather package to ${gas.name}?`,
    });
    // Staged work, the premium over building it in and the way out
    expect(dialog).toHaveTextContent(
      "Staged installation keeps 90% of capacity available for a month. Adding it now costs 50% more than building it in. Cancel before it's done for a full refund.",
    );
    expect(dialog).not.toHaveTextContent("cash now");
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: `Pay (${formatMoneyConcise(cost)})`,
      }),
    );
    expect(onRetrofit).toHaveBeenCalledWith({
      facilityId: gas.id,
      upgrade: "coldWeatherPackage",
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("heading", { name: "Upgrades" })).toHaveFocus();
  });

  it("closes on Cancel without buying anything", () => {
    const game = coldGame();
    const { onRetrofit } = showDetails(game, game.facilities[0]);
    fireEvent.click(
      within(section()).getByRole("button", {
        name: /^Add cold-weather package/,
      }),
    );
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Cancel",
      }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onRetrofit).not.toHaveBeenCalled();
  });

  it("says a current outage continues after a retrofit", async () => {
    const game = coldGame();
    const gas = game.facilities[0];
    outage(game, gas, false, 0.55);
    showDetails(game, gas);
    await userEvent.click(
      within(section()).getByRole("button", {
        name: /^Add cold-weather package/,
      }),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Doesn't end this month's cold outage.",
    );
  });

  it("reports a retrofit being installed and offers no second one", () => {
    const game = coldGame();
    const gas = game.facilities[0];
    (gas as { upgradeInProgress?: object }).upgradeInProgress = {
      upgrade: "coldWeatherPackage",
      cost: 1e6,
      startsMinute: game.date.minute - MINUTES_PER_MONTH / 4,
      completesMinute: game.date.minute + (MINUTES_PER_MONTH * 3) / 4,
    };
    showDetails(game, gas);
    expect(section()).toHaveTextContent(
      "Installing cold-weather package90% capacity available · 25% installed",
    );
    expect(
      screen.queryByRole("button", { name: /^Add cold-weather package/ }),
    ).toBeNull();
  });

  it("describes tracker gain as annual energy on a tracked solar farm", () => {
    const game = carbonFee();
    const solar = withSolar(game);
    solar.resilience = {
      solarTrackers: true,
      trackerHailDamageFactor: 0.5,
    };
    showDetails(game, solar);
    expect(section()).toHaveTextContent(
      "Solar trackersAbout 20% more energy a year, mostly in the morning and evening.",
    );
    expect(section()).toHaveTextContent(
      "About 20% more energy a year, mostly in the morning and evening.",
    );
  });

  it("offers no retrofit while a plant is under construction", () => {
    const game = carbonFee();
    const solar = withSolar(game);
    solar.yearsToBuildLeft = 1;
    const view = render(details(game, solar, jest.fn()));
    expect(screen.queryByRole("region", { name: "Operation" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Economics" })).toBeNull();
    view.rerender(details(game, { ...solar, yearsToBuildLeft: 0 }, jest.fn()));
    expect(
      screen.getByRole("region", { name: "Operation" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Economics" }),
    ).toBeInTheDocument();
    view.rerender(details(game, solar, jest.fn()));
    expect(screen.queryByRole("region", { name: "Upgrades" })).toBeNull();
  });

  it("gives design temperatures in the player's units with a true minus", async () => {
    const game = coldGame();
    const gas = game.facilities[0];
    render(
      <UnitsContext.Provider value="imperial">
        {details(game, gas, jest.fn())}
      </UnitsContext.Provider>,
    );
    // -8°C is 17.6°F, rounded to 18°F; Pittsburgh's package rating of -30°C is -22°F
    expect(section()).not.toHaveTextContent("Rated to 18°F");
    await userEvent.click(
      within(section()).getByRole("button", {
        name: /^Add cold-weather package/,
      }),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Rated to \u221222°F instead of 18°F; halves losses from cold and freezes.",
    );
  });

  it("reports an active hail outage and when repairs finish", () => {
    const game = carbonFee();
    const solar = withSolar(game);
    solar.annualOutputDegradation = 0;
    outage(
      game,
      solar,
      true,
      0.6,
      game.date.minute + Math.floor((4 * MINUTES_PER_MONTH) / (365 / 12)),
    );
    showDetails(game, solar);
    const operation = screen.getByRole("region", { name: "Operation" });
    expect(operation).toHaveTextContent("Hail damage");
    expect(operation).toHaveTextContent("60% available");
    expect(operation).toHaveTextContent("4 days to repair");
    expect(operation).toHaveTextContent("Current max output");
    expect(operation).toHaveTextContent("(60%)");
    expect(
      within(operation).getByRole("button", {
        name: "What is current max output?",
      }),
    ).toHaveAttribute("data-manual-entry", MANUAL_ENTRY.WEATHER_DAMAGE);
  });

  it("includes an active event in the maximum output shown for an aging plant", () => {
    const game = carbonFee();
    const solar = withSolar(game);
    solar.peakW = 300e6;
    solar.annualOutputDegradation = 0.005;
    solar.minuteOperational = game.date.minute - 0.7 * 12 * MINUTES_PER_MONTH;
    game.worldEvents.active.push({
      key: "wildfire:active",
      definitionId: "wildfire-incident",
      startsMinute: game.date.minute,
      endsMinute: game.date.minute + MINUTES_PER_MONTH,
      attributes: {},
      effects: { facilityOutputMultipliersByFuel: { Sun: 0.54 } },
    });

    showDetails(game, solar);

    const operation = screen.getByRole("region", { name: "Operation" });
    const stats = within(operation).getAllByRole("term");
    expect(stats[0]).toHaveTextContent("Capacity");
    expect(stats[1]).toHaveTextContent("Current max output");
    expect(within(operation).getAllByRole("definition")[1]).toHaveTextContent(
      "160MW (54%)",
    );
    // Non-hazard events use the help that covers both aging and event limits.
    expect(
      within(stats[1]).getByRole("button", {
        name: "What is current max output?",
      }),
    ).toHaveAttribute("data-manual-entry", MANUAL_ENTRY.OUTPUT_DEGRADATION);
  });

  it("reports an extreme-cold outage until month end", () => {
    const game = carbonFee();
    const gas = game.facilities[0];
    gas.annualOutputDegradation = 0;
    outage(game, gas, false, 0.55);
    showDetails(game, gas);
    const operation = screen.getByRole("region", { name: "Operation" });
    expect(operation).toHaveTextContent("Extreme cold");
    expect(operation).toHaveTextContent("55% available");
    expect(operation).toHaveTextContent("Until month end");
    expect(operation).toHaveTextContent("(55%)");
  });

  it("combines age wear with hail damage in the maximum output", () => {
    const game = carbonFee();
    const solar = withSolar(game);
    // Two per cent a year for about ten years leaves about 82%; 60% of that is about 49%
    solar.peakW = 100e6;
    solar.annualOutputDegradation = 0.02;
    solar.minuteOperational = game.date.minute - 10 * 12 * MINUTES_PER_MONTH;
    outage(game, solar, true, 0.6);
    showDetails(game, solar);
    const operation = screen.getByRole("region", { name: "Operation" });
    expect(operation).toHaveTextContent("49MW");
    expect(operation).toHaveTextContent("(49%)");
  });

  it("combines event limits by fuel and facility, including a complete outage", () => {
    const game = carbonFee();
    const solar = withSolar(game);
    solar.peakW = 300e6;
    solar.annualOutputDegradation = 0;
    const event = {
      key: "wildfire:active",
      definitionId: "wildfire-incident",
      startsMinute: game.date.minute,
      endsMinute: game.date.minute + MINUTES_PER_MONTH,
      attributes: {},
      effects: {
        facilityOutputMultipliersByFuel: { Sun: 0.5 },
        facilityOutputMultipliersById: { [String(solar.id)]: 0.6 },
      },
    };
    game.worldEvents.active.push(event);
    const { rerender } = showDetails(game, solar);
    const operation = () => screen.getByRole("region", { name: "Operation" });
    expect(operation()).toHaveTextContent("90MW");
    expect(operation()).toHaveTextContent("(30%)");

    const outageGame = cloneDeep(game);
    outageGame.worldEvents.active.find(
      (active) => active.key === event.key,
    )!.effects.facilityOutputMultipliersById = {
      [String(solar.id)]: 0,
    };
    rerender(outageGame);
    expect(operation()).toHaveTextContent("0W");
    expect(operation()).toHaveTextContent("(0%)");
  });

  it("leaves future and expired event limits out of the maximum output", () => {
    const game = carbonFee();
    const solar = withSolar(game);
    solar.annualOutputDegradation = 0;
    game.worldEvents.active.push(
      ...[-1, 1].map((offset) => ({
        key: `wildfire:${offset}`,
        definitionId: "wildfire-incident",
        startsMinute: game.date.minute + offset * MINUTES_PER_MONTH,
        endsMinute: game.date.minute + (offset + 1) * MINUTES_PER_MONTH,
        attributes: {},
        effects: { facilityOutputMultipliersByFuel: { Sun: 0.54 } },
      })),
    );
    showDetails(game, solar);
    expect(screen.queryByText("Current max output")).toBeNull();
  });

  it("does not round small age wear up to an unrestricted 100%", () => {
    const game = carbonFee();
    const solar = withSolar(game);
    solar.peakW = 300e6;
    solar.annualOutputDegradation = 0.005;
    solar.minuteOperational = game.date.minute - 0.7 * 12 * MINUTES_PER_MONTH;
    showDetails(game, solar);
    const operation = screen.getByRole("region", { name: "Operation" });
    expect(operation).toHaveTextContent("Current max output300MW (<100%)");
    expect(operation).toHaveTextContent("(<100%)");
  });
});

describe("current sun and wind", () => {
  it("shows irradiance after average output for a solar plant", () => {
    const game = carbonFee();
    const solar = withSolar(game);
    const now = currentTick(game)!;
    now.solarIrradianceWM2 = 640;
    now.temperatureC = 18;
    showDetails(game, solar);
    const operation = screen.getByRole("region", { name: "Operation" });
    const terms = within(operation)
      .getAllByRole("term")
      .map((term) => term.textContent);
    const average = terms.findIndex((term) => term?.includes("Avg output"));
    expect(terms[average + 1]).toContain("Current (irradiance)");
    expect(
      within(operation).getAllByRole("definition")[average + 1],
    ).toHaveTextContent(formatPercent(getSolarOutputFactor(640, 18)));
    expect(operation).not.toHaveTextContent("Current (wind speed)");
  });

  it("shows wind speed after average output for a wind plant", () => {
    const game = carbonFee();
    const wind = withSolar(game);
    wind.fuel = "Wind";
    wind.name = "Wind";
    const now = currentTick(game)!;
    now.windKph = 22;
    showDetails(game, wind);
    const operation = screen.getByRole("region", { name: "Operation" });
    const terms = within(operation)
      .getAllByRole("term")
      .map((term) => term.textContent);
    const average = terms.findIndex((term) => term?.includes("Avg output"));
    expect(terms[average + 1]).toContain("Current (wind speed)");
    expect(
      within(operation).getAllByRole("definition")[average + 1],
    ).toHaveTextContent(
      formatPercent(
        getTerrainWindOutputFactor(
          game,
          wind,
          now.windKph,
          now.windOffshoreKph,
        ),
      ),
    );
  });

  it("leaves the resource percent off plants that are not solar or wind", () => {
    const game = carbonFee();
    showDetails(game, game.facilities[0]);
    const operation = screen.getByRole("region", { name: "Operation" });
    expect(operation).toHaveTextContent("Avg output");
    expect(operation).not.toHaveTextContent("Current (irradiance)");
    expect(operation).not.toHaveTextContent("Current (wind speed)");
  });
});

describe("fixed upkeep", () => {
  // Heatwave + Drought starts with a dam, a solar farm, a wind farm and a battery: none of them
  // pays per MWh, so their annual cost is the only upkeep and was missing from the details
  it.each([
    ["Hydro", (f: FacilityOperatingType) => f.fuel === "Hydro"],
    ["Solar", (f: FacilityOperatingType) => f.fuel === "Sun"],
    ["Wind", (f: FacilityOperatingType) => f.fuel === "Wind"],
    ["Battery", (f: FacilityOperatingType) => f.name === "Battery"],
  ])("lists a %s facility's annual upkeep", (_name, matches) => {
    const game = createGame({ scenarioId: 108 });
    const facility = game.facilities.find(matches)!;
    expect(facility.variableOperatingCostPerMWh).toBeUndefined();
    expect(facility.annualOperatingCost).toBeGreaterThan(0);
    showDetails(game, facility);
    const economics = screen.getByRole("region", { name: "Economics" });
    expect(economics).toHaveTextContent(
      `Fixed${formatSummaryMoney(facility.annualOperatingCost, currencyForLocation(game.location, game.startingYear))}/yr`,
    );
    expect(economics).not.toHaveTextContent("Variable");
    expect(economics).not.toHaveTextContent("while paused");
  });

  // The tick charges a paused facility half its fixed cost (FacilityLifetime.test.tsx pins that),
  // so the row must not present the full annual figure as what a paused plant is paying
  it("shows half the fixed upkeep, and says why, while a facility is paused", () => {
    const game = createGame({ scenarioId: 108 });
    const solar = game.facilities.find((f) => f.fuel === "Sun")!;
    solar.paused = true;
    showDetails(game, solar);
    const economics = screen.getByRole("region", { name: "Economics" });
    expect(economics).toHaveTextContent(
      `Fixed${formatSummaryMoney(solar.annualOperatingCost / 2, currencyForLocation(game.location, game.startingYear))}/yr · half rate while paused`,
    );
    expect(economics).not.toHaveTextContent(
      `${formatSummaryMoney(solar.annualOperatingCost, currencyForLocation(game.location, game.startingYear))}/yr`,
    );
  });

  it("still lists the variable part beside it for a fuel plant", () => {
    const game = createGame({ scenarioId: 108 });
    const gas = game.facilities.find(
      (facility) => facility.fuel === "Natural Gas",
    )!;
    expect(gas.variableOperatingCostPerMWh).toBeDefined();
    showDetails(game, gas);
    const economics = screen.getByRole("region", { name: "Economics" });
    expect(economics).toHaveTextContent(
      `Fixed${formatSummaryMoney(gas.annualOperatingCost, currencyForLocation(game.location, game.startingYear))}/yr`,
    );
    expect(economics).toHaveTextContent("Variable€");
    expect(economics).not.toHaveTextContent("$");
  });
});

it("shows the monthly cleanup charge without ordinary upkeep", () => {
  const game = carbonFee();
  const facility = game.facilities[0];
  facility.paused = true;
  facility.maintenanceObligation = {
    startsMonth: 1,
    monthlyCost: 2e6,
    reason: "Cleanup and recovery",
  };
  render(
    <FacilityDetails
      facility={facility}
      date={game.date}
      seed={game.seed}
      location={game.location}
      game={game}
    />,
  );
  expect(screen.getByText("Cleanup and recovery")).toBeInTheDocument();
  expect(screen.getByText("$2M/mo", { exact: false })).toBeInTheDocument();
  expect(screen.queryByText("Fixed")).not.toBeInTheDocument();
});

it("dates a cleanup charge before it begins", () => {
  const game = createGame({ scenarioId: 126 });
  const unit = game.facilities.find(
    (facility) => facility.startingAssetId === "chernobyl-unit-4",
  )!;
  showDetails(game, unit);
  expect(
    screen.getByText("SUR 250M/mo · SUR 3B/yr from Apr 1986", { exact: false }),
  ).toBeInTheDocument();
});

it("hides retrofit actions after permanent shutdown", () => {
  const game = coldGame();
  const facility = game.facilities[0];
  facility.permanentShutdownMonth = 1;
  facility.paused = true;
  showDetails(game, facility);
  expect(
    screen.queryByRole("region", { name: "Upgrades" }),
  ).not.toBeInTheDocument();
});

it("shows fractional plant age in operation and retrofit decisions", async () => {
  const game = createGame({ scenarioId: 104, seed: 4242 });
  const oil = game.facilities.find((f) => f.fuel === "Oil")!;
  oil.minuteOperational = game.date.minute - 182 * MINUTES_PER_MONTH;
  render(details(game, oil, jest.fn(), { onRenew: jest.fn() }));
  expect(screen.getByText(`15.2 / ${oil.lifespanYears} yr`)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Retrofit" }));
  expect(screen.getByRole("dialog")).toHaveAccessibleDescription(
    /age resets from 15\.2 years to zero/,
  );
});

it("requires a new review if the retrofit price changes while the dialog is open", () => {
  const game = createGame({ scenarioId: 104, seed: 4242 });
  const oil = game.facilities.find((f) => f.fuel === "Oil")!;
  const onRenew = jest.fn();
  const view = render(details(game, oil, jest.fn(), { onRenew }));
  fireEvent.click(screen.getByRole("button", { name: "Retrofit" }));
  expect(screen.getByRole("dialog")).toHaveAccessibleDescription(
    /Runs at 50% of normal capacity.*one month.*age resets from/,
  );
  const later = {
    ...oil,
    minuteOperational: oil.minuteOperational! - MINUTES_PER_MONTH,
  };
  view.rerender(details(game, later, jest.fn(), { onRenew }));
  expect(screen.getByRole("button", { name: /^Pay / })).toBeDisabled();
});

it("combines restrictions and restores affordable Retrofit in the action bar", () => {
  const game = createGame({ scenarioId: 104, seed: 4242 });
  const oil = game.facilities.find((f) => f.fuel === "Oil")!;
  oil.saleRestricted = true;
  oil.peakW = 6e9;
  const props = {
    facility: oil,
    onRenew: jest.fn(),
    onExpand: jest.fn(),
    onSell: jest.fn(),
    onTogglePause: jest.fn(),
  };
  const poor = cloneDeep(game);
  currentTick(poor)!.cash = 0;
  const view = render(
    <Provider store={store}>
      <ExpandedFacilityDetails {...props} game={poor} />
    </Provider>,
  );
  const bar = within(screen.getByRole("group", { name: "Facility actions" }));
  expect(
    bar.getByText("This plant can't be sold, expanded, or retrofitted."),
  ).toBeVisible();
  expect(
    bar.getAllByRole("button").map((button) => button.textContent),
  ).toEqual(["Pause"]);
  expect(screen.queryByText(/more cash needed/)).toBeNull();
  currentTick(game)!.cash = 1e12;
  view.rerender(
    <Provider store={store}>
      <ExpandedFacilityDetails {...props} game={game} />
    </Provider>,
  );
  expect(bar.getByText("This plant can't be sold or expanded.")).toBeVisible();
  expect(bar.getByRole("button", { name: "Retrofit" })).toBeEnabled();
});

it("summarizes both unaffordable coal conversions once", () => {
  const game = createGame({ scenarioId: 100, seed: 4242 });
  const coal = game.facilities.find((f) => f.fuel === "Coal")!;
  currentTick(game)!.cash = 0;
  const view = showDetails(game, coal);
  expect(screen.getByText("This plant can't be converted.")).toBeVisible();
  expect(screen.queryByRole("button", { name: /^Convert to/ })).toBeNull();
  const funded = cloneDeep(game);
  currentTick(funded)!.cash = 1e12;
  view.rerender(funded);
  expect(screen.getAllByRole("button", { name: /^Convert to/ })).toHaveLength(
    2,
  );
});
