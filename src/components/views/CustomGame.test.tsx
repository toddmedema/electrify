import * as React from "react";
import {
  act,
  fireEvent,
  isInaccessible,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { DEFAULT_CUSTOM_SCENARIO, SCENARIOS } from "../../data/Scenarios";
import { initCities } from "../../data/Cities";
import { getFuelEscalation } from "../../data/FuelPrices";
import { inEraRate } from "../../data/RetailRates";
import { COOP_CUSTOM_FACILITY_LIMIT, LOCATIONS } from "../../Constants";
import { prefetchLocationWeather } from "../../OfflineWeatherData";
import { createCustomGameForecastWorker } from "../../helpers/CustomGameForecastClient";
import { createCustomGameFleetWorker } from "../../helpers/CustomGameFleetClient";
import type { ScenarioFacilityType, ScenarioType } from "../../Types";
import { createGame } from "../../testing/Simulator";
import type { CoopSelectionType } from "../../Types";
import ScreenPage from "../base/ScreenPage";
import { SetupHeaderActions } from "../base/CoopBrowseBar";
import {
  rememberSetup,
  readSetupPreferences,
} from "../../multiplayer/SetupPreferences";
import CustomGameLoader, { CustomGameForm, Props } from "./CustomGame";
import * as utilityData from "../../data/DataCenterCustomers";
import { loadDataCenterCustomerSources } from "../../testing/SimData";

function CustomGame(props: Props) {
  return (
    <CustomGameForm {...props} sources={loadDataCenterCustomerSources()} />
  );
}

jest.mock("../../data/Cities", () => {
  const cities = () =>
    (
      require("../../testing/SimData") as typeof import("../../testing/SimData")
    ).simCities();
  return { getCities: cities, initCities: () => Promise.resolve(cities()) };
});
jest.mock("../../OfflineWeatherData", () => ({
  prefetchLocationWeather: jest.fn(() => Promise.resolve()),
}));
jest.mock("../../helpers/CustomGameForecastClient", () => ({
  createCustomGameForecastWorker: jest.fn(),
}));
jest.mock("../../helpers/CustomGameFleetClient", () => ({
  createCustomGameFleetWorker: jest.fn(),
}));

const mockCreateForecastWorker =
  createCustomGameForecastWorker as jest.MockedFunction<
    typeof createCustomGameForecastWorker
  >;

const mockCreateFleetWorker =
  createCustomGameFleetWorker as jest.MockedFunction<
    typeof createCustomGameFleetWorker
  >;

function forecastWorkerStub(): Worker {
  return {
    onmessage: null,
    onerror: null,
    postMessage: jest.fn(),
    terminate: jest.fn(),
  } as unknown as Worker;
}

let fleetWorker: Worker;
beforeEach(() => {
  mockCreateForecastWorker.mockReturnValue(forecastWorkerStub());
  fleetWorker = forecastWorkerStub();
  mockCreateFleetWorker.mockReturnValue(fleetWorker);
});

afterEach(() => {
  localStorage.clear();
  jest.useRealTimers();
  mockCreateForecastWorker.mockReset();
  mockCreateFleetWorker.mockReset();
});

// The shipped default opens with one peaker, which the screen replaces with a sized local blend.
// Most tests start from a fleet the player already has, so nothing is waiting to be sized.
const SIZED: ScenarioType = {
  ...DEFAULT_CUSTOM_SCENARIO,
  coopSetupMode: "custom",
  facilities: [
    ...DEFAULT_CUSTOM_SCENARIO.facilities,
    { name: "Natural Gas CC", peakW: 100_000_000, initialAgeYears: 5 },
  ],
};

/** Answers the pending fleet-sizing request, as the worker would. */
function answerFleet(
  facilities: ScenarioFacilityType[] = SIZED.facilities,
  worker: Worker = fleetWorker,
) {
  act(() => jest.advanceTimersByTime(250));
  const request = (worker.postMessage as jest.Mock).mock.calls.at(-1)[0];
  act(() => {
    worker.onmessage?.({
      data: { requestId: request.requestId, facilities },
    } as MessageEvent);
  });
  return request;
}

// Check one control instead of recomputing names for every select and facility row.
function setupControl(
  control: HTMLElement,
  role: "button" | "combobox",
  name: string,
) {
  expect(control).toHaveRole(role);
  expect(control).toHaveAccessibleName(name);
  expect(isInaccessible(control)).toBe(false);
  return control;
}

function toggleCustomFacilities() {
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Custom starting facilities" }),
  );
}

function setupCombobox(name: string) {
  return setupControl(screen.getByLabelText(name), "combobox", name);
}

it("opens after economic data is loaded and names every setup control", () => {
  // createGame loads the economy, matching the path that used to make this screen crash after
  // quitting an active game.
  const game = createGame({ scenarioId: 100 });
  render(
    <CustomGame
      game={game}
      scenario={{ ...SIZED }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={jest.fn()}
    />,
  );
  toggleCustomFacilities();

  expect(
    screen.getByRole("heading", { name: "Custom setup" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("region", { name: "Game setup" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("region", { name: "Facilities" }),
  ).toBeInTheDocument();
  [
    "Search playable cities",
    "Starting year",
    "Duration",
    "Ownership",
    "Starting cash",
    "Carbon fee",
    "Difficulty",
    "Facility type",
    "Facility size",
  ].forEach((name) => {
    expect(setupCombobox(name)).toBeInTheDocument();
  });
  expect(screen.getByRole("textbox", { name: "Seed" })).toBeInTheDocument();
  expect(
    screen.queryByText("Same seed, same weather and fuel prices."),
  ).not.toBeInTheDocument();
});

it("compares customer choice and scoring in ownership help", () => {
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={SIZED}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={jest.fn()}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Compare ownership types" }),
  );
  const dialog = screen.getByRole("dialog", { name: "Ownership" });
  expect(dialog).toHaveTextContent(/net worth/);
  expect(dialog).toHaveTextContent(/can’t switch/);
  expect(dialog).toHaveTextContent(/average rate/);
  expect(within(dialog).queryByRole("table")).toBeNull();
});

it("hides the fiddly numbers (seed, customers, cash) for co-op, keeping the core choices", () => {
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{ ...SIZED }}
      coop={{
        role: "host",
        hostName: "Ada",
        players: [],
        ready: false,
        starting: false,
      }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={jest.fn()}
      onScenarioChange={jest.fn()}
    />,
  );
  [
    "Starting year",
    "Duration",
    "Ownership",
    "Carbon fee",
    "Difficulty",
  ].forEach((name) => {
    expect(setupCombobox(name)).toBeInTheDocument();
  });
  expect(
    screen.queryByRole("combobox", { name: "Starting cash" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("textbox", { name: "Seed" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("slider", { name: "Starting customers" }),
  ).not.toBeInTheDocument();
});

it.each([false, true])(
  "reopens the host's last edited setup without launching a match (local: %s)",
  (local) => {
    jest.useFakeTimers();
    const props = {
      game: createGame({ scenarioId: 100 }),
      scenario: SIZED,
      coop: { ...readyCoopHost, local: local ? (true as const) : undefined },
      onBack: jest.fn(),
      onDelta: jest.fn(),
      onStart: jest.fn(),
    };
    const choices = [
      ["Starting year", "2030"],
      ["Duration", "20 years"],
      ["Ownership", "Publicly owned utility"],
    ];
    const { unmount: closeFirstSetup } = render(<CustomGame {...props} />);
    if (local) answerFleet();
    for (const [control, option] of choices) {
      fireEvent.mouseDown(setupCombobox(control));
      fireEvent.click(screen.getByRole("option", { name: option }));
    }
    // The starting grid is a button pair, not a select: pick the blend directly.
    fireEvent.click(screen.getByRole("button", { name: "Regional blend" }));
    closeFirstSetup();

    const { unmount: closeOtherSetup } = render(
      <CustomGame
        {...props}
        coop={{ ...props.coop, local: local ? undefined : true }}
      />,
    );
    if (!local) answerFleet();
    expect(
      screen.getByRole("button", { name: "Build your own" }),
    ).toHaveAttribute("aria-pressed", "true");
    closeOtherSetup();

    render(<CustomGame {...props} />);
    if (local) answerFleet();
    for (const [control, option] of choices)
      expect(setupCombobox(control)).toHaveTextContent(option);
    expect(
      screen.getByRole("button", { name: "Regional blend" }),
    ).toHaveAttribute("aria-pressed", "true");
  },
);

it("opens the default setup when the remembered fleet contains an invalid facility", () => {
  localStorage.setItem(
    "onlineGameSetup",
    JSON.stringify({
      scenario: { ...SIZED, startingYear: 2040, facilities: [null] },
      difficulty: "Employee",
      buildStartingGrid: false,
    }),
  );
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={SIZED}
      coop={readyCoopHost}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={jest.fn()}
    />,
  );
  expect(setupCombobox("Starting year")).toHaveTextContent(
    String(SIZED.startingYear),
  );
  expect(
    screen.getByRole("button", { name: "Build your own" }),
  ).toHaveAttribute("aria-pressed", "true");
});

it("shows an accessible Year 1 outlook and starts with its preview seed", () => {
  jest.useFakeTimers();
  const onStart = jest.fn();
  const worker = forecastWorkerStub();
  mockCreateForecastWorker.mockReturnValue(worker);

  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{ ...SIZED, seed: undefined }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={onStart}
    />,
  );
  toggleCustomFacilities();

  expect(
    screen.getByRole("region", { name: "Year 1 outlook" }),
  ).toHaveAttribute("aria-busy", "true");
  act(() => jest.advanceTimersByTime(250));
  const request = (worker.postMessage as jest.Mock).mock.calls[0][0];
  act(() => {
    worker.onmessage?.({
      data: {
        requestId: request.requestId,
        outlook: { demandServed: 0.974, worstShortfallW: 180_000_000 },
      },
    } as MessageEvent);
  });

  expect(screen.getByText("Deficit forecast")).toBeInTheDocument();
  expect(screen.getByText("97%")).toBeInTheDocument();
  expect(screen.getByText("Up to 180MW short")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /^Start$/ }));
  expect(onStart).toHaveBeenCalledWith(
    expect.objectContaining({ seed: request.seed }),
  );
});

it("keeps Play available when the optional outlook fails", () => {
  jest.useFakeTimers();
  const worker = forecastWorkerStub();
  mockCreateForecastWorker.mockReturnValue(worker);
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{ ...SIZED }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={jest.fn()}
    />,
  );
  toggleCustomFacilities();

  act(() => jest.advanceTimersByTime(250));
  act(() =>
    worker.onerror?.({ preventDefault: jest.fn() } as unknown as ErrorEvent),
  );

  expect(screen.getByText("Year 1 outlook unavailable.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /^Start$/ })).toBeEnabled();
});

it("starts a managed fleet with biomass below the manual picker minimum", () => {
  jest.useFakeTimers();
  const onStart = jest.fn();
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{ ...DEFAULT_CUSTOM_SCENARIO, startingFleetSource: "regional" }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={onStart}
    />,
  );
  toggleCustomFacilities();

  answerFleet([{ name: "Biomass", fuel: "Biomass", peakW: 1_000_000 }]);
  expect(screen.getByRole("button", { name: "Remove Biomass" })).toBeVisible();
  fireEvent.mouseDown(setupCombobox("Facility type"));
  expect(
    screen.queryByRole("option", { name: "Biomass" }),
  ).not.toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });

  const start = screen.getByRole("button", { name: /^Start$/ });
  expect(start).toBeEnabled();
  fireEvent.click(start);
  expect(onStart).toHaveBeenCalledWith(
    expect.objectContaining({
      facilities: expect.arrayContaining([
        expect.objectContaining({ name: "Biomass" }),
      ]),
    }),
  );
});

it.each(["startup", "postMessage"])(
  "recovers from a synchronous forecast %s failure without blocking Play",
  (failure) => {
    jest.useFakeTimers();
    const failedWorker = forecastWorkerStub();
    const recoveredWorker = forecastWorkerStub();
    const onStart = jest.fn();
    if (failure === "startup") {
      mockCreateForecastWorker.mockImplementationOnce(() => {
        throw new Error("Worker blocked");
      });
    } else {
      (failedWorker.postMessage as jest.Mock).mockImplementation(() => {
        throw new DOMException("Cannot clone request", "DataCloneError");
      });
      mockCreateForecastWorker.mockReturnValueOnce(failedWorker);
    }
    mockCreateForecastWorker.mockReturnValue(recoveredWorker);
    render(
      <CustomGame
        game={createGame({ scenarioId: 100 })}
        scenario={{ ...SIZED }}
        onBack={jest.fn()}
        onDelta={jest.fn()}
        onStart={onStart}
      />,
    );
    toggleCustomFacilities();

    act(() => jest.advanceTimersByTime(250));
    expect(screen.getByText("Year 1 outlook unavailable.")).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Year 1 outlook" }),
    ).toHaveAttribute("aria-busy", "false");
    fireEvent.click(screen.getByRole("button", { name: /^Start$/ }));
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(failedWorker.terminate).toHaveBeenCalledTimes(
      failure === "postMessage" ? 1 : 0,
    );

    fireEvent.change(screen.getByRole("textbox", { name: "Seed" }), {
      target: { value: "77" },
    });
    act(() => jest.advanceTimersByTime(250));
    const request = (recoveredWorker.postMessage as jest.Mock).mock.calls[0][0];
    act(() => {
      recoveredWorker.onmessage?.({
        data: {
          requestId: request.requestId,
          outlook: { demandServed: 1, worstShortfallW: 0 },
        },
      } as MessageEvent);
    });
    expect(screen.getByText("Demand covered")).toBeInTheDocument();
    expect(
      screen.queryByText("Year 1 outlook unavailable."),
    ).not.toBeInTheDocument();
  },
);

it.each<[number, string]>([
  [3, "300%"],
  [1.294, "130%"],
  [1.045, "100%"],
  [0.9991, "<100%"],
])(
  "ignores an older forecast result and caps the current coverage %s",
  (demandServed, label) => {
    jest.useFakeTimers();
    const worker = forecastWorkerStub();
    mockCreateForecastWorker.mockReturnValue(worker);
    render(
      <CustomGame
        game={createGame({ scenarioId: 100 })}
        scenario={{ ...SIZED }}
        onBack={jest.fn()}
        onDelta={jest.fn()}
        onStart={jest.fn()}
      />,
    );
    toggleCustomFacilities();

    act(() => jest.advanceTimersByTime(250));
    const firstRequest = (worker.postMessage as jest.Mock).mock.calls[0][0];
    fireEvent.change(screen.getByRole("textbox", { name: "Seed" }), {
      target: { value: "77" },
    });
    act(() => jest.advanceTimersByTime(250));
    const secondRequest = (worker.postMessage as jest.Mock).mock.calls[1][0];
    act(() => {
      worker.onmessage?.({
        data: {
          requestId: secondRequest.requestId,
          outlook: { demandServed, worstShortfallW: 0 },
        },
      } as MessageEvent);
      worker.onmessage?.({
        data: {
          requestId: firstRequest.requestId,
          outlook: { demandServed: 0.5, worstShortfallW: 50_000_000 },
        },
      } as MessageEvent);
    });

    expect(screen.getByText("Demand covered")).toBeInTheDocument();
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.queryByText("Deficit forecast")).not.toBeInTheDocument();
  },
);

it("does not forecast a facility that is unavailable in the selected year", () => {
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{
        ...DEFAULT_CUSTOM_SCENARIO,
        startingYear: 1980,
        // An era-scaled rate, so the rate select has a matching option
        dollarsPerkWh: inEraRate(DEFAULT_CUSTOM_SCENARIO.dollarsPerkWh, 1980),
        facilities: [{ name: "Solar", peakW: 500_000_000 }],
      }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={jest.fn()}
    />,
  );
  toggleCustomFacilities();

  expect(
    screen.getByText("Fix the facility issue to calculate an outlook."),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /^Start$/ })).toBeDisabled();
  expect(mockCreateForecastWorker).not.toHaveBeenCalled();
});

it("blocks a retained facility when its capacity exceeds the selected year's limit", () => {
  const onStart = jest.fn();
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{
        ...DEFAULT_CUSTOM_SCENARIO,
        coopSetupMode: "custom",
        facilities: [{ name: "Battery", peakWh: 100_000_000 }],
      }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={onStart}
    />,
  );
  toggleCustomFacilities();

  const start = screen.getByRole("button", { name: /^Start$/ });
  expect(start).toBeEnabled();
  fireEvent.mouseDown(setupCombobox("Starting year"));
  fireEvent.click(screen.getByRole("option", { name: "2010" }));
  expect(start).toBeDisabled();
  expect(screen.getByRole("button", { name: "Remove Battery" })).toBeVisible();
  fireEvent.click(start);
  expect(onStart).not.toHaveBeenCalled();

  fireEvent.mouseDown(setupCombobox("Starting year"));
  fireEvent.click(screen.getByRole("option", { name: "2020" }));
  expect(start).toBeEnabled();
});

const readyCoopHost: CoopSelectionType = {
  role: "host",
  hostName: "Alice",
  players: [
    { id: "a", name: "Alice", host: true, connected: true, ready: false },
    { id: "b", name: "Bob", host: false, connected: true, ready: true },
  ],
  ready: false,
  starting: false,
};

it("allows a co-op host to reach the facility limit and prevents another addition", async () => {
  const onScenarioChange = jest.fn();
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{
        ...DEFAULT_CUSTOM_SCENARIO,
        coopSetupMode: "custom",
        facilities: Array.from(
          { length: COOP_CUSTOM_FACILITY_LIMIT - 1 },
          () => ({ name: "Coal", peakW: 100_000_000 }),
        ),
      }}
      coop={readyCoopHost}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={jest.fn()}
      onScenarioChange={onScenarioChange}
    />,
  );

  const start = () =>
    setupControl(
      screen.getByText("Start", { selector: "button" }),
      "button",
      "Start",
    );
  expect(start()).toBeDisabled();
  expect(onScenarioChange.mock.calls).toEqual([[undefined, true]]);
  // Settle the same city catalogue the host is waiting for before editing the fleet.
  await act(async () => {
    await initCities();
  });
  expect(onScenarioChange.mock.lastCall?.[0]?.facilities).toHaveLength(
    COOP_CUSTOM_FACILITY_LIMIT - 1,
  );

  fireEvent.click(
    setupControl(
      screen.getByText("Regional blend", { selector: "button" }),
      "button",
      "Regional blend",
    ),
  );
  fireEvent.mouseDown(setupCombobox("Facility type"));
  fireEvent.click(screen.getByRole("option", { name: "Coal" }));
  const add = setupControl(
    screen.getByLabelText("Add facility"),
    "button",
    "Add facility",
  );
  expect(add).toBeEnabled();
  fireEvent.click(add);
  await waitFor(() =>
    expect(onScenarioChange.mock.lastCall?.[0]?.facilities).toHaveLength(
      COOP_CUSTOM_FACILITY_LIMIT,
    ),
  );
  expect(add).toBeDisabled();
  await waitFor(() => expect(start()).toBeEnabled());
  expect(screen.getByText(/co-op games support up to/i)).toBeVisible();
});

it("lets a host repair an oversized recalled fleet before sharing or starting it", async () => {
  const onStart = jest.fn();
  const onScenarioChange = jest.fn();
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{
        ...DEFAULT_CUSTOM_SCENARIO,
        coopSetupMode: "custom",
        facilities: Array.from(
          { length: COOP_CUSTOM_FACILITY_LIMIT + 1 },
          () => ({ name: "Coal", peakW: 100_000_000 }),
        ),
      }}
      coop={readyCoopHost}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={onStart}
      onScenarioChange={onScenarioChange}
    />,
  );

  const start = screen.getByRole("button", { name: "Start" });
  expect(start).toBeDisabled();
  expect(onScenarioChange.mock.calls).toEqual([[undefined, true]]);
  await act(async () => {
    await initCities();
  });
  fireEvent.click(
    screen.getAllByLabelText("Remove Coal", { selector: "button" })[0],
  );
  await waitFor(() =>
    expect(onScenarioChange.mock.lastCall?.[0]?.facilities).toHaveLength(
      COOP_CUSTOM_FACILITY_LIMIT,
    ),
  );
  await waitFor(() => expect(start).toBeEnabled());
  fireEvent.click(start);
  expect(onStart.mock.lastCall?.[0].facilities).toHaveLength(
    COOP_CUSTOM_FACILITY_LIMIT,
  );
});

it("shows no pending outlook for a starting grid that needs facilities removed", () => {
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{
        ...DEFAULT_CUSTOM_SCENARIO,
        coopSetupMode: "custom",
        facilities: Array.from(
          { length: COOP_CUSTOM_FACILITY_LIMIT + 1 },
          () => ({ name: "Coal", peakW: 100_000_000 }),
        ),
      }}
      coop={readyCoopHost}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={jest.fn()}
      onScenarioChange={jest.fn()}
    />,
  );
  const startingGrid = screen.getByRole("button", { name: "Build your own" });
  expect(startingGrid).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Remove facilities to start.",
  );
  expect(
    screen.queryByRole("region", { name: "Year 1 outlook" }),
  ).not.toBeInTheDocument();

  const remove = screen.getAllByRole("button", { name: "Remove Coal" })[0];
  act(() => remove.focus());
  fireEvent.click(remove);

  expect(
    screen.queryByRole("region", { name: "Facilities" }),
  ).not.toBeInTheDocument();
  expect(startingGrid).toHaveFocus();
});

it("re-quotes starting cash when the starting year changes", () => {
  jest.useFakeTimers();
  const onStart = jest.fn();
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{ ...SIZED, startingFleetSource: "regional", cash: 500000000 }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={onStart}
    />,
  );

  fireEvent.mouseDown(screen.getByRole("combobox", { name: "Starting year" }));
  fireEvent.click(screen.getByRole("option", { name: "2080" }));
  answerFleet();
  fireEvent.click(screen.getByRole("button", { name: /^Start$/ }));

  const inflation = getFuelEscalation(2080) / getFuelEscalation(2020);
  const expectedCash = Number((384_194 * 500 * inflation).toPrecision(2));
  expect(onStart).toHaveBeenCalledWith(
    expect.objectContaining({ startingYear: 2080, cash: expectedCash }),
  );
});

it("quotes electricity rates at the prices of a historical starting year", () => {
  jest.useFakeTimers();
  const onStart = jest.fn();
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{
        ...SIZED,
        startingFleetSource: "regional",
        dollarsPerkWh: 0.05,
      }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={onStart}
    />,
  );

  fireEvent.mouseDown(screen.getByRole("combobox", { name: "Starting year" }));
  fireEvent.click(screen.getByRole("option", { name: "1980" }));
  expect(
    screen.queryByRole("combobox", { name: "Electricity rate" }),
  ).not.toBeInTheDocument();
  // Era-appropriate plants: nothing built after 1980
  answerFleet([{ name: "Coal", fuel: "Coal", peakW: 400_000_000 }]);
  fireEvent.click(screen.getByRole("button", { name: /^Start$/ }));

  expect(onStart).toHaveBeenCalledWith(
    expect.objectContaining({
      startingYear: 1980,
      dollarsPerkWh: inEraRate(
        SCENARIOS.find(
          (s) =>
            s.locationId === DEFAULT_CUSTOM_SCENARIO.locationId &&
            !s.tutorialSteps,
        )!.dollarsPerkWh,
        1980,
        SCENARIOS.find(
          (s) =>
            s.locationId === DEFAULT_CUSTOM_SCENARIO.locationId &&
            !s.tutorialSteps,
        )!.startingYear,
      ),
    }),
  );
});

it.each(["solo", "local", "online", "legacy local", "legacy online"])(
  "sizes a new %s grid with local customers despite an old setup count",
  (mode) => {
    jest.useFakeTimers();
    const local = mode.endsWith("local");
    const legacy = mode.startsWith("legacy");
    const scenario: ScenarioType = {
      ...SIZED,
      coopSetupMode: legacy ? undefined : "custom",
      startingFleetSource: "regional",
      startingCustomers: 123456,
      seed: 4242,
    };
    if (mode !== "solo")
      rememberSetup(local, {
        scenario,
        difficulty: "Employee",
        buildStartingGrid: false,
      });
    render(
      <CustomGame
        game={createGame({ scenarioId: 100 })}
        scenario={scenario}
        coop={
          mode === "solo"
            ? undefined
            : { ...readyCoopHost, local: local ? true : undefined }
        }
        onBack={jest.fn()}
        onDelta={jest.fn()}
        onStart={jest.fn()}
      />,
    );
    // Older remembered games open in Standard and keep their settings as a Custom draft.
    const openings = [answerFleet().scenario];
    if (legacy) {
      fireEvent.click(screen.getByRole("button", { name: "Custom" }));
      openings.push(answerFleet().scenario);
    }
    const standard = { startingCustomers: 1_000_000, cash: 200_000_000 };
    const custom = { startingCustomers: 384_194, cash: 76_838_800 };
    expect(openings).toMatchObject(legacy ? [standard, custom] : [custom]);
    expect(
      screen.queryByLabelText("Starting customers"),
    ).not.toBeInTheDocument();
  },
);

it.each(["solo", "online host"])(
  "keeps Back available to a %s while customer data is pending",
  (mode) => {
    const load = jest
      .spyOn(utilityData, "initDataCenterCustomers")
      .mockReturnValueOnce(new Promise(() => {}));
    const onBack = jest.fn();
    const share = jest.fn();
    try {
      render(
        <CustomGameLoader
          game={createGame({ scenarioId: 100 })}
          scenario={SIZED}
          coop={mode === "solo" ? undefined : readyCoopHost}
          onBack={onBack}
          onScenarioChange={share}
          onDelta={jest.fn()}
          onStart={jest.fn()}
        />,
      );
      expect(share).not.toHaveBeenCalled();
      expect(mockCreateFleetWorker).not.toHaveBeenCalled();
      const back = screen.getByRole("button", { name: "Back" });
      expect(back).toBeVisible();
      fireEvent.click(back);
      expect(onBack).toHaveBeenCalledTimes(1);
    } finally {
      load.mockRestore();
    }
  },
);

it.each([1_000_000, 384_194])(
  "rescales recalled manual generation once from %i customers and preserves storage",
  async (startingCustomers) => {
    const battery = { name: "Battery", peakWh: 100_000_000 };
    const generator = {
      name: "Natural Gas CC",
      peakW: startingCustomers * 1000,
      initialAgeYears: 5,
    };
    rememberSetup(false, {
      scenario: {
        ...SIZED,
        startingFleetSource: "manual",
        startingCustomers,
        facilities: [generator, battery],
      },
      difficulty: "Employee",
      buildStartingGrid: false,
      customSetup: true,
    });
    const share = jest.fn();
    render(
      <CustomGame
        game={createGame({ scenarioId: 100 })}
        scenario={SIZED}
        coop={readyCoopHost}
        onBack={jest.fn()}
        onScenarioChange={share}
        onDelta={jest.fn()}
        onStart={jest.fn()}
      />,
    );
    await waitFor(() =>
      expect(share.mock.calls.at(-1)?.[0]).toMatchObject({
        startingCustomers: 384_194,
      }),
    );
    expect(share.mock.calls.at(-1)[0].facilities).toEqual([
      { ...generator, peakW: 384_194_000 },
      battery,
    ]);
  },
);

it("waits for customer data and sizes only once if the download fails", async () => {
  jest.useFakeTimers();
  const load = jest
    .spyOn(utilityData, "initDataCenterCustomers")
    .mockRejectedValueOnce(new Error("offline"));
  try {
    render(
      <CustomGameLoader
        game={createGame({ scenarioId: 100 })}
        scenario={{
          ...SIZED,
          startingFleetSource: "regional",
          startingCustomers: 123456,
        }}
        onBack={jest.fn()}
        onDelta={jest.fn()}
        onStart={jest.fn()}
      />,
    );
    expect(fleetWorker.postMessage).not.toHaveBeenCalled();
    await screen.findByRole("combobox", { name: "Starting cash" });
    expect(answerFleet().scenario).toMatchObject({
      startingCustomers: 1_000_000,
      cash: 200_000_000,
    });
    expect(fleetWorker.postMessage).toHaveBeenCalledTimes(1);
  } finally {
    load.mockRestore();
  }
});

it("sizes a starting grid for the setup it opens with", () => {
  jest.useFakeTimers();
  const forecast = forecastWorkerStub();
  mockCreateForecastWorker.mockReturnValue(forecast);
  const onStart = jest.fn();
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{
        ...DEFAULT_CUSTOM_SCENARIO,
        startingFleetSource: "regional",
        coopSetupMode: "custom",
        seed: 4242,
      }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={onStart}
    />,
  );

  const customize = screen.getByRole("checkbox", {
    name: "Custom starting facilities",
  });
  expect(customize).not.toBeChecked();
  expect(screen.queryByRole("region", { name: "Year 1 outlook" })).toBeNull();
  expect(screen.queryByRole("combobox", { name: "Facility type" })).toBeNull();
  fireEvent.click(customize);
  // Nothing is forecast or started until the grid it would forecast has been sized.
  expect(
    screen.getByText("Sizing the starting grid to local demand…"),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /^Start$/ })).toBeDisabled();
  expect(
    screen.queryByRole("button", { name: "Remove Natural Gas Peaker" }),
  ).not.toBeInTheDocument();
  const request = answerFleet([
    { name: "Coal", fuel: "Coal", peakW: 140_000_000, initialAgeYears: 32 },
    { name: "Wind", fuel: "Wind", peakW: 220_000_000, initialAgeYears: 7 },
  ]);
  expect(request).toMatchObject({
    seed: 4242,
    scenario: expect.objectContaining({
      locationId: DEFAULT_CUSTOM_SCENARIO.locationId,
      startingYear: 2020,
      startingCustomers: 384_194,
    }),
  });

  expect(
    screen.getByRole("button", { name: "Remove Coal" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Remove Wind" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Remove Natural Gas Peaker" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /^Start$/ })).toBeEnabled();
  // The year 1 outlook is then worked out for the fleet that will be played.
  act(() => jest.advanceTimersByTime(250));
  expect(forecast.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      scenario: expect.objectContaining({
        facilities: [
          expect.objectContaining({ name: "Coal" }),
          expect.objectContaining({ name: "Wind" }),
        ],
      }),
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: /^Start$/ }));
  expect(onStart).toHaveBeenCalledWith(
    expect.objectContaining({
      facilities: [
        expect.objectContaining({ name: "Coal" }),
        expect.objectContaining({ name: "Wind" }),
      ],
    }),
  );
});

it("only shares a custom setup once the starting grid has settled", async () => {
  jest.useFakeTimers();
  const onScenarioChange = jest.fn();
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{
        ...DEFAULT_CUSTOM_SCENARIO,
        startingFleetSource: "regional",
        coopSetupMode: "custom",
        seed: 4242,
      }}
      coop={{
        role: "host",
        hostName: "Ada",
        players: [],
        ready: false,
        starting: false,
      }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={jest.fn()}
      onScenarioChange={onScenarioChange}
    />,
  );

  expect(onScenarioChange.mock.calls).toEqual([[undefined, true]]);
  expect(screen.getByText("Loading")).toHaveRole("status");
  expect(screen.queryByRole("button", { name: "Build your own" })).toBeNull();
  answerFleet();
  await waitFor(() =>
    expect(onScenarioChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ facilities: SIZED.facilities, seed: 4242 }),
      true,
    ),
  );

  // Changing the era triggers a new fleet request.
  fireEvent.mouseDown(screen.getByRole("combobox", { name: "Starting year" }));
  fireEvent.click(screen.getByRole("option", { name: "2030" }));
  expect(onScenarioChange).toHaveBeenLastCalledWith(undefined, true);
  expect(setupCombobox("Starting year")).toHaveTextContent("2030");
  expect(screen.queryByText(/Calculating the starting budget/)).toBeNull();
  const facilities = [
    { name: "Coal", fuel: "Coal", peakW: 900_000_000 },
  ] satisfies ScenarioFacilityType[];
  answerFleet(facilities);
  expect(onScenarioChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      facilities,
      startingYear: 2030,
      coopSetupMode: "custom",
      seed: 4242,
    }),
    true,
  );
});

it("sizes the grid again when its era or place changes", () => {
  jest.useFakeTimers();
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{ ...SIZED, startingFleetSource: "regional" }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={jest.fn()}
    />,
  );
  toggleCustomFacilities();
  expect(fleetWorker.postMessage).not.toHaveBeenCalled();
  answerFleet();

  fireEvent.mouseDown(screen.getByRole("combobox", { name: "Starting year" }));
  fireEvent.click(screen.getByRole("option", { name: "2050" }));
  expect(screen.getByRole("button", { name: /^Start$/ })).toBeDisabled();
  expect(
    answerFleet([{ name: "Solar", fuel: "Sun", peakW: 1_000_000_000 }]),
  ).toMatchObject({
    scenario: expect.objectContaining({ startingYear: 2050 }),
  });

  fireEvent.click(screen.getByRole("button", { name: /Select Honolulu, HI/ }));
  expect(
    answerFleet([{ name: "Oil", fuel: "Oil", peakW: 300_000_000 }]),
  ).toMatchObject({
    scenario: expect.objectContaining({ locationId: LOCATIONS.HNL.id }),
  });
  expect(
    screen.getByRole("button", { name: "Remove Oil" }),
  ).toBeInTheDocument();
});

it.each([
  { peakW: 25_000_000, valid: true },
  { peakW: 10_000_000_000_000, valid: false },
])(
  "recalls a manual single peaker with its saved $peakW W capacity",
  ({ peakW, valid }) => {
    jest.useFakeTimers();
    const onStart = jest.fn();
    const facility = { name: "Natural Gas Peaker", peakW, initialAgeYears: 7 };
    render(
      <CustomGame
        game={createGame({ scenarioId: 100 })}
        scenario={{ ...DEFAULT_CUSTOM_SCENARIO, facilities: [facility] }}
        onBack={jest.fn()}
        onDelta={jest.fn()}
        onStart={onStart}
      />,
    );
    toggleCustomFacilities();
    act(() => jest.advanceTimersByTime(300));
    expect(mockCreateFleetWorker).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Remove Natural Gas Peaker" }),
    ).toBeVisible();
    const play = screen.getByRole("button", { name: /^Start$/ });
    expect(play).toHaveProperty("disabled", !valid);
    fireEvent.click(play);
    expect(onStart.mock.calls.map(([scenario]) => scenario.facilities)).toEqual(
      valid ? [[facility]] : [],
    );
  },
);

it("preserves a manually edited fleet until the player requests the regional blend", () => {
  jest.useFakeTimers();
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{ ...SIZED }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={jest.fn()}
    />,
  );
  toggleCustomFacilities();
  act(() => jest.advanceTimersByTime(1000));
  expect(fleetWorker.postMessage).not.toHaveBeenCalled();

  fireEvent.click(
    screen.getByRole("button", { name: "Remove Natural Gas Peaker" }),
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Seed" }), {
    target: { value: "77" },
  });
  act(() => jest.advanceTimersByTime(1000));
  expect(fleetWorker.postMessage).not.toHaveBeenCalled();
  expect(
    screen.getByRole("button", { name: "Remove Natural Gas CC" }),
  ).toBeInTheDocument();

  // A manual fleet remains editable after changing location.
  fireEvent.click(screen.getByRole("button", { name: /Select Honolulu, HI/ }));
  act(() => jest.advanceTimersByTime(1000));
  expect(fleetWorker.postMessage).not.toHaveBeenCalled();
  expect(
    screen.getByRole("button", { name: "Remove Natural Gas CC" }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Use regional fleet" }));
  expect(
    screen.getByRole("combobox", { name: "Facility type" }),
  ).toHaveAttribute("aria-disabled", "true");
  expect(screen.getByRole("button", { name: "Add facility" })).toBeDisabled();
  answerFleet([{ name: "Coal", fuel: "Coal", peakW: 600_000_000 }]);
  expect(
    screen.queryByRole("button", { name: "Remove Natural Gas CC" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Remove Coal" }),
  ).toBeInTheDocument();
});

it("restores the regional blend before starting when customization is turned off", () => {
  jest.useFakeTimers();
  const onStart = jest.fn();
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{ ...SIZED, startingFleetSource: "regional" }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={onStart}
    />,
  );
  answerFleet();
  expect(mockCreateForecastWorker).not.toHaveBeenCalled();
  toggleCustomFacilities();
  fireEvent.click(
    screen.getByRole("button", { name: "Remove Natural Gas CC" }),
  );
  // A different seed requires fresh sizing instead of the cached regional result.
  fireEvent.change(screen.getByRole("textbox", { name: "Seed" }), {
    target: { value: "721" },
  });
  toggleCustomFacilities();
  expect(screen.queryByRole("region", { name: "Facilities" })).toBeNull();
  const start = screen.getByRole("button", { name: "Start" });
  expect(start).toBeDisabled();
  answerFleet();
  fireEvent.click(start);
  expect(onStart).toHaveBeenCalledWith(
    expect.objectContaining({
      startingFleetSource: "regional",
      facilities: SIZED.facilities,
    }),
  );
});

it("keeps the fleet and Play available when sizing fails", () => {
  jest.useFakeTimers();
  const onStart = jest.fn();
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{ ...DEFAULT_CUSTOM_SCENARIO, startingFleetSource: "regional" }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={onStart}
    />,
  );
  toggleCustomFacilities();
  act(() => jest.advanceTimersByTime(250));
  const request = (fleetWorker.postMessage as jest.Mock).mock.calls[0][0];
  act(() => {
    fleetWorker.onmessage?.({
      data: { requestId: request.requestId, error: "No reliable grid" },
    } as MessageEvent);
  });
  expect(
    screen.getByRole("button", { name: "Remove Natural Gas Peaker" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /^Start$/ })).toBeEnabled();
});

it("shows a guest the host's grid without sizing one", () => {
  jest.useFakeTimers();
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{ ...DEFAULT_CUSTOM_SCENARIO }}
      coop={{ role: "guest", hostName: "Ada", players: [] } as never}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={jest.fn()}
    />,
  );
  act(() => jest.advanceTimersByTime(1000));
  expect(mockCreateFleetWorker).not.toHaveBeenCalled();
});

it("commits the complete location object when a map marker is selected", () => {
  jest.useFakeTimers();
  const onStart = jest.fn();
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{ ...SIZED, startingFleetSource: "regional" }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={onStart}
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: /Select Honolulu, HI/ }));
  expect(
    screen.getByRole("combobox", { name: "Search playable cities" }),
  ).toHaveValue(LOCATIONS.HNL.name);
  answerFleet();
  fireEvent.click(screen.getByRole("button", { name: /^Start$/ }));

  expect(onStart).toHaveBeenCalledWith(
    expect.objectContaining({
      locationId: LOCATIONS.HNL.id,
      location: expect.objectContaining(LOCATIONS.HNL),
    }),
  );
  expect(prefetchLocationWeather).toHaveBeenCalledWith(
    expect.objectContaining({ id: LOCATIONS.HNL.id }),
  );
});

it("preserves and exposes a playable custom location that is absent from the catalogue", () => {
  const onStart = jest.fn();
  const customLocation = {
    id: "unlisted-grid",
    name: "Unlisted Grid",
    lat: 12.5,
    long: 35.5,
    timeZone: "Etc/UTC",
  };
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{
        ...SIZED,
        locationId: customLocation.id,
        location: customLocation,
      }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={onStart}
    />,
  );

  expect(
    screen.getByRole("combobox", { name: "Search playable cities" }),
  ).toHaveValue("Unlisted Grid");
  expect(screen.queryByLabelText("Selected location")).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Select Unlisted Grid" }),
  ).toHaveAttribute("aria-pressed", "true");

  fireEvent.click(screen.getByRole("button", { name: /^Start$/ }));
  expect(onStart).toHaveBeenCalledWith(
    expect.objectContaining({
      locationId: customLocation.id,
      location: customLocation,
    }),
  );
});

it("offers researched Hydro maxima below 100MW and rejects oversized starting fleets", () => {
  const onStart = jest.fn();
  const { rerender } = render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{
        ...DEFAULT_CUSTOM_SCENARIO,
        locationId: "PIT",
        location: LOCATIONS.PIT,
        facilities: [],
      }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={onStart}
    />,
  );
  toggleCustomFacilities();
  fireEvent.mouseDown(setupCombobox("Facility type"));
  fireEvent.click(screen.getByRole("option", { name: "Hydro" }));
  fireEvent.mouseDown(setupCombobox("Facility size"));
  const options = screen.getAllByRole("option");
  expect(
    options.some((option) =>
      /^(\d{1,2}(\.\d+)?)MW$/.test(option.textContent || ""),
    ),
  ).toBe(true);
  fireEvent.click(options[0]);
  fireEvent.click(screen.getByRole("button", { name: "Add facility" }));
  fireEvent.click(screen.getByRole("button", { name: /^Start$/ }));
  expect(onStart).toHaveBeenCalledWith(
    expect.objectContaining({
      facilities: [
        expect.objectContaining({ name: "Hydro", peakW: expect.any(Number) }),
      ],
    }),
  );
  expect(onStart.mock.calls[0][0].facilities[0].peakW).toBeLessThan(100000000);
  rerender(
    <CustomGame
      key="invalid"
      game={createGame({ scenarioId: 100 })}
      scenario={{
        ...DEFAULT_CUSTOM_SCENARIO,
        locationId: "PIT",
        location: LOCATIONS.PIT,
        facilities: [{ name: "Hydro", peakW: 10000000000 }],
      }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={onStart}
    />,
  );
  toggleCustomFacilities();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Choose a smaller plant or another location",
  );
  expect(screen.getByRole("button", { name: /^Start$/ })).toBeDisabled();
});

it("updates currency, customers and cash when switching cities", () => {
  const onStart = jest.fn();
  const location = {
    ...LOCATIONS.SF,
    id: "currency-paris",
    name: "Paris",
    country: "France",
    region: "Europe",
  };
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{
        ...SIZED,
        locationId: location.id,
        location,
      }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={onStart}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /^Start$/ }));
  expect(onStart).toHaveBeenLastCalledWith(
    expect.objectContaining({
      startingCustomers: 2_400_000,
      cash: 480_000_000,
    }),
  );
  expect(setupCombobox("Starting cash")).toHaveTextContent(/^€/);
  fireEvent.mouseDown(setupCombobox("Carbon fee"));
  expect(
    screen
      .getAllByRole("option")
      .some((option) => option.textContent?.startsWith("€")),
  ).toBe(true);
  fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
  fireEvent.click(screen.getByRole("button", { name: /Select Honolulu, HI/ }));
  expect(setupCombobox("Starting cash")).toHaveTextContent(/^\$/);
  fireEvent.click(screen.getByRole("button", { name: /^Start$/ }));
  expect(onStart).toHaveBeenLastCalledWith(
    expect.objectContaining({ startingCustomers: 309_839, cash: 61_967_800 }),
  );
});

it("pins solo Start in the header and centers co-op Start under the options", () => {
  const props = {
    game: createGame({ scenarioId: 100 }),
    scenario: SIZED,
    onBack: jest.fn(),
    onDelta: jest.fn(),
    onStart: jest.fn(),
  };
  const inHeader = (name: string) => {
    const button = screen.getByRole("button", {
      name: name === "Start" ? /^Start$/ : name,
    });
    expect(button.matches("#topbar button")).toBe(true);
    expect(button.matches(".scrollable button")).toBe(false);
  };
  const { unmount } = render(<CustomGame {...props} />);
  inHeader("Start");
  unmount();

  const { unmount: unmountOnline } = render(
    <CustomGame {...props} coop={readyCoopHost} />,
  );
  const onlineStart = screen.getByRole("button", {
    name: "Start",
  });
  expect(onlineStart.matches("#topbar button")).toBe(false);
  expect(onlineStart.matches(".coopSetupStart button")).toBe(true);
  const body = screen.getByText(() => true, { selector: ".scrollable" });
  expect(body).toContainElement(
    screen.getByRole("heading", { name: "Location" }),
  );
  expect(
    screen.queryByRole("region", { name: "Co-op high scores" }),
  ).not.toBeInTheDocument();
  expect(body).not.toContainElement(onlineStart);
  unmountOnline();

  jest.useFakeTimers();
  const local = { ...readyCoopHost, local: true as const };
  render(
    <ScreenPage
      title="Co-op game"
      onBack={jest.fn()}
      trailing={<SetupHeaderActions coop={local} />}
    >
      <div className="scrollable">
        <CustomGame {...props} coop={local} />
      </div>
    </ScreenPage>,
  );
  answerFleet();
  const localStart = screen.getByRole("button", { name: "Start" });
  expect(localStart.matches("#topbar button")).toBe(false);
  expect(localStart.matches(".coopSetupStart button")).toBe(true);
  expect(localStart.matches(".scrollable button")).toBe(true);
});

function manualDamStart(count: number) {
  render(
    <CustomGame
      game={createGame({ scenarioId: 100 })}
      scenario={{
        ...DEFAULT_CUSTOM_SCENARIO,
        locationId: "CAMountains",
        location: LOCATIONS.CAMountains,
        startingYear: 2020,
        startingFleetSource: "manual",
        facilities: Array.from({ length: count }, () => ({
          name: "Hydro",
          peakW: 1e6,
        })),
      }}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={jest.fn()}
    />,
  );
  return screen.getByRole("button", { name: /^Start$/ });
}

it("reserves Loon Lake before starting 49 anonymous manual dams", () => {
  expect(manualDamStart(49)).toBeEnabled();
});

it("reserves Loon Lake before starting 50 anonymous manual dams", () => {
  expect(manualDamStart(50)).toBeDisabled();
});

it("opens co-op in Standard and keeps Custom rules out of the preset", async () => {
  await initCities();
  jest.useFakeTimers();
  render(
    <CustomGame
      coop={readyCoopHost}
      game={createGame({ scenarioId: 100 })}
      scenario={DEFAULT_CUSTOM_SCENARIO}
      onBack={jest.fn()}
      onDelta={jest.fn()}
      onStart={jest.fn()}
    />,
  );
  answerFleet();
  const standard = screen.getByRole("button", { name: "Standard" });
  const custom = screen.getByRole("button", { name: "Custom" });
  expect(standard).toHaveAttribute("aria-pressed", "true");
  expect(standard).toHaveAccessibleDescription("Set a high score together");
  expect(custom).toHaveAccessibleDescription("Play by your own rules");
  expect(screen.getByText(/20 years starting in 2020/)).toBeVisible();
  expect(
    screen.queryByText(
      "Custom games don’t count toward high scores or achievements.",
    ),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("combobox", { name: "Starting year" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("group", { name: "Starting grid" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Select Honolulu, HI/ }));
  expect(answerFleet().scenario).toMatchObject({
    startingCustomers: 1_000_000,
    cash: 200_000_000,
  });
  fireEvent.click(custom);
  expect(
    screen.getByText(
      "Custom games don’t count toward high scores or achievements.",
    ),
  ).toBeVisible();
  expect(answerFleet().scenario).toMatchObject({
    startingCustomers: 309_839,
    cash: 61_967_800,
  });
  fireEvent.mouseDown(setupCombobox("Starting year"));
  fireEvent.click(screen.getByRole("option", { name: "2040" }));
  fireEvent.click(screen.getByRole("button", { name: "Regional blend" }));
  answerFleet();
  fireEvent.click(standard);
  answerFleet();
  expect(
    screen.queryByRole("combobox", { name: "Starting year" }),
  ).not.toBeInTheDocument();
  expect(readSetupPreferences(false)).toMatchObject({
    customSetup: false,
    buildStartingGrid: true,
    scenario: {
      startingYear: DEFAULT_CUSTOM_SCENARIO.startingYear,
      ownership: DEFAULT_CUSTOM_SCENARIO.ownership,
      durationMonths: DEFAULT_CUSTOM_SCENARIO.durationMonths,
    },
  });

  fireEvent.click(custom);
  answerFleet();
  expect(setupCombobox("Starting year")).toHaveTextContent("2040");
  expect(
    screen.getByRole("button", { name: "Regional blend" }),
  ).toHaveAttribute("aria-pressed", "true");
});
