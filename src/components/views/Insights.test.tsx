import * as Forecast from "../../engine/Forecast";
import { currencyForLocation } from "../../helpers/Currency";
import { formatForecastMoney } from "../../helpers/Format";
import { formatSummaryMoney } from "../../helpers/SummaryFormat";
import { configureStore, createNextState } from "@reduxjs/toolkit";
import {
  act,
  fireEvent,
  waitFor,
  isInaccessible,
  render as renderUI,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import cloneDeep from "lodash.clonedeep";
import * as Outlook from "../base/OutlookForecast";
import { currentTick } from "../../helpers/GameSelectors";
import { cashRunwayMonths } from "../../helpers/MissionStatus";
import { projectionSignature } from "../../helpers/Projection";
import * as React from "react";
import { flushSync } from "react-dom";
import { Provider } from "react-redux";
import {
  EMPTY_HISTORY,
  MINUTES_PER_MONTH,
  deriveExpandedSummary,
  getDateFromMinute,
  reduceHistories,
} from "../../helpers/DateTime";
import { CUSTOM_SCENARIO_ID, getScenario } from "../../data/Scenarios";
import { FORECASTING_HEAT_WAVE_KEY } from "../../data/OfficialScenarioRules";
import * as GameModule from "../../reducers/Game";
import gameReducer, { buildTransmissionLine } from "../../reducers/Game";
import type { Props as ChartFinancesProps } from "../base/ChartFinances";
import { cancelPolicy, schedulePolicy } from "../../reducers/GameActions";
import uiReducer, { requestEvidence } from "../../reducers/UI";
import cardReducer, { navigate } from "../../reducers/Card";
import InsightsContainer from "./InsightsContainer";
import { createGame } from "../../testing/Simulator";
import { loadSimData } from "../../testing/SimData";
import {
  cacheProjection,
  forecastViewportBounds,
  ProjectionView,
  selectProjection,
} from "../../helpers/Projection";
import * as DeferredProjection from "../base/DeferredProjection";
import {
  GameType,
  StoryActionTargetType,
  TickPresentFutureType,
} from "../../Types";
import Insights, {
  INSIGHT_PRESETS,
  INSIGHT_LAYERS,
  INSIGHT_LAYER_MANUAL,
  MAX_CUSTOM_INSIGHT_PRESETS,
  isChartLayer,
  withRequiredLayers,
} from "./Insights";
import { MANUAL_ENTRIES, MANUAL_ENTRY } from "../base/ManualEntries";
import { manualEntryByTitle } from "../base/ManualHelpPopover";
import { UpcomingStoryEventType } from "./StoryEventSelectors";

jest.mock("../base/GameCard", () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

interface ChartMockProps {
  currentMinute?: number;
  selectedFuel?: string;
  fuels?: string[];
  highlightFuel?: string;
  title?: string;
  hideTitle?: boolean;
  format?: (value: number) => number | string;
  formatAxis?: (value: number) => number | string;
  formatProjected?: (value: number) => number | string;
  id?: string;
  syncKey?: string;
  timeline?: unknown[];
  domain?: [number, number] | { x: [number, number] };
}

const domainValue = (domain?: ChartMockProps["domain"]) =>
  JSON.stringify(Array.isArray(domain) ? domain : domain?.x);

let mockSupplyDemandPaints = 0;
// Bottom to top of the supply stack, as forecastFuels orders it
let mockSupplyFuels: string[] = [];

// Restore real timers even when a test that fakes them fails partway
afterEach(() => {
  jest.useRealTimers();
  mockSupplyFuels = [];
});

it("extends the full planning horizon when a successor takes over, including restored views", () => {
  const first = createGame({ scenarioId: 117 });
  const props = {
    game: first,
    selectedFacilityId: null,
    facilityDragActive: false,
  };
  const initial = new Insights(props);
  const offset = 240 * MINUTES_PER_MONTH;
  const game = {
    ...first,
    scenarioId: 118,
    date: getDateFromMinute(offset, first.startingYear),
    campaign: { ...first.campaign!, generationIndex: 1, termStartMonth: 240 },
  };
  const next = { ...props, game };
  const successor = new Insights(next);
  expect(successor.state.viewport[1]).toBe(480 * MINUTES_PER_MONTH);
  expect(
    Insights.getDerivedStateFromProps(next, initial.state)?.viewport?.[1],
  ).toBe(480 * MINUTES_PER_MONTH);
  const restored = new Insights({
    ...next,
    savedViewport: { month: 240, viewport: [0, offset] },
  });
  expect(restored.state.viewport[1]).toBe(480 * MINUTES_PER_MONTH);
});

it("keeps first worker startup and long worker recovery out of the Insights render", () => {
  const game = createGame({ scenarioId: 103, seed: 91 });
  const props = {
    game,
    selectedFacilityId: null,
    facilityDragActive: false,
  };
  const insights = new Insights(props);
  const internals = insights as unknown as {
    props: typeof props;
    getProjection: (now: TickPresentFutureType) => unknown;
  };
  const originalWorker = global.Worker;
  const generate = jest.spyOn(Forecast, "generateForecastTimeline");
  global.Worker = jest.fn() as unknown as typeof Worker;
  try {
    expect(internals.getProjection(game.timeline[0])).toBeUndefined();
    expect(generate).not.toHaveBeenCalled();
    global.Worker = originalWorker;
    const previous = internals.getProjection(game.timeline[0]);
    global.Worker = jest.fn() as unknown as typeof Worker;
    generate.mockClear();
    internals.props = {
      ...props,
      game: { ...game, date: { ...game.date, monthsElapsed: 3 } },
    };
    expect(internals.getProjection(game.timeline[0])).toBe(previous);
    expect(generate).not.toHaveBeenCalled();
    internals.props = { ...props, game: cloneDeep(game) };
    expect(internals.getProjection(game.timeline[0])).toBeUndefined();
    expect(generate).not.toHaveBeenCalled();
  } finally {
    global.Worker = originalWorker;
    generate.mockRestore();
  }
});

it("keeps a connected live exchange's tick updates out of forecast-chart renders", () => {
  const game = createGame({ scenarioId: 112, seed: 92 });
  const props = {
    game,
    live: true,
    selectedFacilityId: null,
    facilityDragActive: false,
  };
  const insights = new Insights(props);
  const next = {
    ...game,
    date: { ...game.date, minute: game.date.minute + 15 },
    speed: "FAST" as const,
  };
  expect(
    insights.shouldComponentUpdate({ ...props, game: next }, insights.state),
  ).toBe(false);
});

it("refreshes paused projections when a customer program is scheduled, replaced, or cancelled", () => {
  const game = createGame({ scenarioId: 106, seed: 4 });
  const props = {
    game,
    selectedFacilityId: null,
    facilityDragActive: false,
  };
  jest.useFakeTimers();
  const insights = new Insights(props);
  const internals = insights as unknown as {
    props: typeof props;
    getProjection: (now: TickPresentFutureType) => {
      timeline: TickPresentFutureType[];
    };
    requestStaleProjection: () => void;
  };
  const before = internals.getProjection(game.timeline[0]);
  const change = {
    id: "efficiency" as const,
    tier: "On" as const,
    month: 1,
  };
  const project = (nextGame: GameType) => {
    const nextProps = { ...props, game: nextGame };
    expect(insights.shouldComponentUpdate(nextProps, insights.state)).toBe(
      true,
    );
    internals.props = nextProps;
    // The decision's own render keeps the last projection, and the new one lands after paint
    const stale = internals.getProjection(nextGame.timeline[0]);
    internals.requestStaleProjection();
    jest.runAllTimers();
    const fresh = internals.getProjection(nextGame.timeline[0]);
    expect(fresh).not.toBe(stale);
    return fresh;
  };
  const scheduledGame = gameReducer(game, schedulePolicy(change));
  const scheduled = project(scheduledGame);
  // Build-outs are on or off, so replacing a scheduled start means scheduling Off instead.
  const replacedGame = gameReducer(
    scheduledGame,
    schedulePolicy({ ...change, tier: "Off" }),
  );
  const replaced = project(replacedGame);
  const rescheduledGame = gameReducer(replacedGame, schedulePolicy(change));
  project(rescheduledGame);
  const cancelled = project(gameReducer(rescheduledGame, cancelPolicy(change)));
  const future = (projection: typeof before) =>
    projection.timeline.find((tick) => tick.minute >= 3 * MINUTES_PER_MONTH)!;
  expect(future(scheduled).demandW).toBeLessThan(future(before).demandW);
  expect(future(scheduled).expensesPolicy).toBeGreaterThan(0);
  expect(replaced.timeline).toEqual(before.timeline);
  expect(cancelled.timeline).toEqual(before.timeline);
  expect(
    insights.shouldComponentUpdate(
      {
        ...internals.props,
        game: {
          ...internals.props.game,
          policies: JSON.parse(JSON.stringify(internals.props.game.policies)),
        },
      },
      insights.state,
    ),
  ).toBe(false);
});

jest.mock("../base/ChartFinances", () => ({
  __esModule: true,
  default: ({
    id,
    syncKey,
    timeline,
    domain,
    title,
    hideTitle,
    format,
    formatAxis,
    formatProjected,
  }: ChartFinancesProps) => (
    <div
      role="img"
      id={id}
      data-testid={id}
      data-visible-title={hideTitle ? "" : title}
      data-history-points={
        timeline?.filter(
          (point) => (point as { projected: boolean }).projected === false,
        ).length
      }
      data-projected-points={timeline.filter((point) => point.projected).length}
      data-first-negative-projected-month={
        timeline.find((point) => point.projected && point.value < 0)?.month
      }
      data-inspected-value={format?.(123456)}
      data-projected-value={formatProjected?.(123456)}
      data-axis-value={(formatAxis || format)?.(123456)}
      data-sync-key={syncKey}
      data-points={timeline?.length}
      data-domain={domainValue(domain)}
    />
  ),
}));

jest.mock("../base/ChartForecastFuelPrices", () => ({
  __esModule: true,
  PRICED_FUELS: [],
  default: ({ syncKey, selectedFuel }: ChartMockProps) => (
    <div
      role="img"
      aria-label="Fuel price inspection"
      data-chart="fuel-prices"
      data-sync-key={syncKey}
      data-fuel={selectedFuel || "all"}
    />
  ),
}));
jest.mock("../base/ChartForecastDemandByType", () => ({
  __esModule: true,
  demandTypesBySizeAtStart: () => [
    "Residential",
    "Commercial",
    "Industrial",
    "Transportation",
    "Data Centers",
  ],
  default: ({ syncKey }: ChartMockProps) => (
    <div role="img" data-chart="demand-by-type" data-sync-key={syncKey} />
  ),
}));
jest.mock("../base/ChartForecastSupplyByFuel", () => ({
  __esModule: true,
  forecastFuels: () => mockSupplyFuels,
  default: ({ syncKey, fuels, highlightFuel }: ChartMockProps) => (
    <div
      role="img"
      aria-label="Supply by fuel inspection"
      data-chart="supply-by-fuel"
      data-sync-key={syncKey}
      data-fuels={fuels?.join(",")}
      data-highlight={highlightFuel || ""}
    />
  ),
}));
jest.mock("../base/ChartForecastSupplyDemand", () => {
  const { ChartViewportContext } = jest.requireActual(
    "../base/ChartViewportContext",
  ) as typeof import("../base/ChartViewportContext");
  return {
    __esModule: true,
    default: ({ syncKey, timeline, domain, currentMinute }: ChartMockProps) => {
      mockSupplyDemandPaints++;
      return (
        <ChartViewportContext.Consumer>
          {(value) => (
            <div
              role="img"
              data-chart="supply-demand"
              data-testid="supply-demand-chart"
              data-forecast-start={currentMinute}
              data-sync-key={syncKey}
              data-points={timeline?.length}
              data-domain={domainValue(domain)}
              data-animate={value?.animateMs ?? ""}
            />
          )}
        </ChartViewportContext.Consumer>
      );
    },
  };
});
jest.mock("../base/ChartSupplyDemandRanges", () => ({
  // Insights reads the real marker helpers to key its legend to what the chart would draw.
  ...jest.requireActual("../base/ChartSupplyDemandRanges"),
  __esModule: true,
  default: ({
    syncKey,
    ranges,
    domain,
  }: React.ComponentProps<
    typeof import("../base/ChartSupplyDemandRanges").default
  >) => {
    mockSupplyDemandPaints++;
    const { ChartAnnotationsContext } = jest.requireActual(
      "../base/ChartAnnotationsContext",
    ) as typeof import("../base/ChartAnnotationsContext");
    const { ChartViewportContext } = jest.requireActual(
      "../base/ChartViewportContext",
    ) as typeof import("../base/ChartViewportContext");
    return (
      <ChartViewportContext.Consumer>
        {(value) => (
          <div
            role="img"
            data-testid="supply-demand-chart"
            data-forecast-start={
              ranges.find((range) => range.projected)?.minute
            }
            data-sync-key={syncKey}
            data-points={ranges.length}
            data-ranges={JSON.stringify(ranges)}
            data-domain={domainValue(domain)}
            data-animate={value?.animateMs ?? ""}
          >
            <ChartAnnotationsContext.Consumer>
              {({ now }) => <span data-testid="marker-minute">{now}</span>}
            </ChartAnnotationsContext.Consumer>
          </div>
        )}
      </ChartViewportContext.Consumer>
    );
  },
}));
jest.mock("../base/ChartForecastStorage", () => ({
  __esModule: true,
  default: ({ syncKey }: ChartMockProps) => (
    <div role="img" data-chart="storage" data-sync-key={syncKey} />
  ),
}));
jest.mock("../base/ChartForecastWater", () => ({
  __esModule: true,
  default: ({ syncKey }: ChartMockProps) => (
    <div role="img" data-chart="water" data-sync-key={syncKey} />
  ),
}));
jest.mock("../base/ChartForecastWeather", () => ({
  __esModule: true,
  default: ({ syncKey, timeline }: ChartMockProps) => (
    <div
      role="img"
      data-chart="weather"
      data-sync-key={syncKey}
      data-points={timeline?.length}
      data-step={
        timeline && timeline.length > 1
          ? (timeline[1] as { minute: number }).minute -
            (timeline[0] as { minute: number }).minute
          : undefined
      }
    />
  ),
}));

jest.mock("../base/ChartForecastPowerExchange", () => ({
  __esModule: true,
  default: ({
    syncKey,
    timeline,
    domain,
    currentMinute,
  }: Omit<ChartMockProps, "timeline"> & {
    timeline?: Array<{ transmissionCapacityW?: number }>;
  }) => (
    <div
      role="img"
      aria-label="Agreements inspection"
      data-chart="power-exchange"
      data-sync-key={syncKey}
      data-points={timeline?.length}
      data-domain={domainValue(domain)}
      data-forecast-start={currentMinute}
      data-line-capacity={Math.max(
        0,
        ...(timeline || []).map((tick) => tick.transmissionCapacityW || 0),
      )}
    />
  ),
}));

const user = userEvent.setup({ delay: null });

let overviewGame: GameType;

it("reframes the same event after its selected chip leaves the viewport", () => {
  localStorage.clear();
  const ref = React.createRef<Insights>();
  const props = {
    game: createGame({ scenarioId: 101 }),
    selectedFacilityId: null,
    facilityDragActive: false,
    onEvidenceReady: jest.fn(),
    upcomingEvents: [
      {
        key: "growth",
        startsMinute: 6 * MINUTES_PER_MONTH,
        label: "July",
        title: "Load growth",
        message: "Demand grows.",
      },
    ],
  };
  const request = {
    id: 1,
    runId: 0,
    target: { card: "INSIGHTS" as const, eventKey: "growth" },
  };
  const { rerender } = render(
    <Insights {...props} ref={ref} evidenceRequest={request} />,
  );
  expect(
    screen.getByRole("button", { name: "July: Load growth" }),
  ).toHaveAttribute("aria-expanded", "true");
  rerender(<Insights {...props} ref={ref} />);
  act(() => ref.current!.setState({ viewport: [0, MINUTES_PER_MONTH] }));
  expect(
    screen.queryByRole("button", { name: "July: Load growth" }),
  ).not.toBeInTheDocument();
  const nextRequest = { ...request, id: 2 };
  rerender(<Insights {...props} ref={ref} evidenceRequest={nextRequest} />);
  const chip = screen.getByRole("button", { name: "July: Load growth" });
  expect(chip).toHaveAttribute("aria-expanded", "true");
  expect(props.onEvidenceReady).toHaveBeenLastCalledWith(nextRequest, chip);
});

it("reveals finance evidence temporarily and lets explicit selection own saved layers", async () => {
  localStorage.clear();
  const configured = ["supplyDemand"];
  localStorage.setItem("insightsLayers", JSON.stringify(configured));
  const props = {
    game: createGame({ scenarioId: 101 }),
    selectedFacilityId: null,
    facilityDragActive: false,
    onEvidenceReady: jest.fn(),
  };
  const request = { id: 1, runId: 0, target: "finances" as const };
  const { rerender } = render(
    <Insights {...props} evidenceRequest={request} />,
  );
  expect(screen.getByLabelText("Finance details evidence")).toBeInTheDocument();
  const table = within(screen.getByRole("table"));
  expect(table.getByRole("rowheader", { name: "Revenue" })).toBeVisible();
  expect(table.queryByRole("rowheader", { name: "Demand" })).toBeNull();
  expect(table.queryByRole("rowheader", { name: "Customers" })).toBeNull();
  await waitFor(() =>
    expect(props.onEvidenceReady).toHaveBeenCalledWith(
      request,
      screen.getByLabelText("Finance details evidence"),
    ),
  );
  expect(JSON.parse(localStorage.getItem("insightsLayers")!)).toEqual(
    configured,
  );
  rerender(<Insights {...props} />);
  await choosePreset("Reliability");
  expect(
    screen.queryByLabelText("Finance details evidence"),
  ).not.toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem("insightsLayers")!)).not.toContain(
    "financeDetails",
  );
  rerender(<Insights {...props} evidenceRequest={{ ...request, id: 2 }} />);
  expect(screen.getByLabelText("Finance details evidence")).toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem("insightsLayers")!)).not.toContain(
    "financeDetails",
  );
  rerender(<Insights {...props} />);
  await user.click(screen.getByRole("button", { name: /Charts/ }));
  await user.click(
    screen.getByRole("button", { name: "Keep Finance details" }),
  );
  expect(JSON.parse(localStorage.getItem("insightsLayers")!)).toContain(
    "financeDetails",
  );
});

it("delivers finance evidence on its first layout frame through intervening renders", () => {
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  const schedule = jest
    .spyOn(window, "requestAnimationFrame")
    .mockImplementation((callback) => {
      frames.set(++nextFrame, callback);
      return nextFrame;
    });
  const cancel = jest
    .spyOn(window, "cancelAnimationFrame")
    .mockImplementation((frame) => void frames.delete(frame));
  try {
    const props = {
      game: createGame({ scenarioId: 101 }),
      facilityDragActive: false,
      evidenceRequest: { id: 1, runId: 0, target: "finances" as const },
      onEvidenceReady: jest.fn(),
    };
    const { rerender } = render(
      <Insights {...props} selectedFacilityId={null} />,
    );
    const firstFrame = [...frames];
    rerender(<Insights {...props} selectedFacilityId={1} />);
    rerender(<Insights {...props} selectedFacilityId={2} />);
    act(() => {
      for (const [frame, callback] of firstFrame) {
        if (frames.delete(frame)) callback(0);
      }
    });
    expect(props.onEvidenceReady).toHaveBeenCalledTimes(1);
    expect(props.onEvidenceReady).toHaveBeenCalledWith(
      props.evidenceRequest,
      screen.getByLabelText("Finance details evidence"),
    );
  } finally {
    schedule.mockRestore();
    cancel.mockRestore();
  }
});

it("targets event evidence inside the expanded chart, then returns to the page rail", async () => {
  localStorage.clear();
  const props = {
    game: createGame({ scenarioId: 101 }),
    selectedFacilityId: null,
    facilityDragActive: false,
    onEvidenceReady: jest.fn(),
    upcomingEvents: [
      {
        key: "growth",
        startsMinute: 6 * MINUTES_PER_MONTH,
        label: "July",
        title: "Load growth",
        message: "Demand grows.",
      },
    ],
  };
  const request = {
    id: 1,
    runId: 0,
    target: { card: "INSIGHTS" as const, eventKey: "growth" },
  };
  const { rerender } = render(<Insights {...props} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Expand Supply & Demand chart" }),
  );
  rerender(<Insights {...props} evidenceRequest={request} />);
  const dialog = screen.getByRole("dialog", { name: "Supply & Demand" });
  const chip = within(dialog).getByRole("button", {
    name: "July: Load growth",
  });
  expect(chip).toHaveAttribute("aria-expanded", "true");
  expect(props.onEvidenceReady).toHaveBeenLastCalledWith(request, chip);

  fireEvent.click(
    within(dialog).getByRole("button", { name: "Close Supply & Demand chart" }),
  );
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  const nextRequest = { ...request, id: 2 };
  rerender(<Insights {...props} evidenceRequest={nextRequest} />);
  expect(props.onEvidenceReady).toHaveBeenLastCalledWith(
    nextRequest,
    screen.getByRole("button", { name: "July: Load growth" }),
  );
});

it.each(["elapsed", "outside the forecast"])(
  "opens Supply & Demand when the requested event is %s",
  async (when) => {
    localStorage.clear();
    const request = {
      id: 1,
      runId: 0,
      target: { card: "INSIGHTS" as const, eventKey: "growth" },
    };
    const onEvidenceReady = jest.fn();
    render(
      <Insights
        game={createGame({ scenarioId: 101 })}
        selectedFacilityId={null}
        facilityDragActive={false}
        evidenceRequest={request}
        onEvidenceReady={onEvidenceReady}
        upcomingEvents={
          when === "elapsed"
            ? []
            : [
                {
                  key: "growth",
                  startsMinute: 100 * 12 * MINUTES_PER_MONTH,
                  label: "In 100 years",
                  message: "Demand grows.",
                },
              ]
        }
      />,
    );
    await waitFor(() =>
      expect(onEvidenceReady).toHaveBeenCalledWith(
        request,
        screen.getByRole("region", { name: "Supply & Demand evidence" }),
      ),
    );
    expect(
      screen.queryByRole("region", { name: "Upcoming scenario events" }),
    ).not.toBeInTheDocument();
  },
);

function render(element: React.ReactElement) {
  const store = configureStore({ reducer: { ui: uiReducer } });
  return renderUI(element, {
    wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
  });
}

it("reorders configured charts while ending temporary reveal without saving it", async () => {
  localStorage.clear();
  localStorage.setItem(
    "insightsLayers",
    JSON.stringify(["supplyDemand", "cash"]),
  );
  const props = {
    game: createGame({ scenarioId: 101 }),
    selectedFacilityId: null,
    facilityDragActive: false,
    onEvidenceReady: jest.fn(),
  };
  const { rerender } = render(
    <Insights
      {...props}
      evidenceRequest={{ id: 1, runId: 0, target: "finances" }}
    />,
  );
  await user.click(screen.getByRole("button", { name: /Charts/ }));
  expect(
    screen.getByRole("button", { name: "Move Finance details up" }),
  ).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Keep Finance details" }),
  ).toBeEnabled();
  rerender(<Insights {...props} />);
  await user.click(screen.getByRole("button", { name: "Move Cash up" }));
  expect(
    screen.queryByLabelText("Finance details evidence"),
  ).not.toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem("insightsLayers")!)).toEqual([
    "cash",
    "supplyDemand",
  ]);
});
// MUI interaction tests share the coverage runner with the simulation suite in CI, where opening
// and clicking several portal-backed controls can legitimately exceed Jest's 5 second default.
jest.setTimeout(15_000);

function renderInsights(
  scenarioId = 100,
  suppliedGame?: GameType,
  upcomingEvents?: UpcomingStoryEventType[],
) {
  return render(
    <Insights
      game={
        suppliedGame ||
        (scenarioId === 100 ? overviewGame : createGame({ scenarioId }))
      }
      selectedFacilityId={null}
      facilityDragActive={false}
      upcomingEvents={upcomingEvents}
    />,
  );
}

function gameWithHistory(): GameType {
  const game = createGame({ scenarioId: 100 });
  game.date = {
    ...game.date,
    minute: 24 * MINUTES_PER_MONTH,
    monthsElapsed: 24,
    monthNumber: 1,
    year: game.startingYear + 2,
  };
  game.monthlyHistory = [
    {
      ...EMPTY_HISTORY,
      year: game.startingYear + 1,
      month: 1,
      supplyWh: 110_000,
      demandWh: 110_000,
      cash: 1_400_000,
      customers: 1_200,
      revenue: 220_000,
    },
    {
      ...EMPTY_HISTORY,
      year: game.startingYear,
      month: 2,
      supplyWh: 90_000,
      demandWh: 100_000,
      cash: 1_200_000,
      customers: 1_100,
      revenue: 200_000,
    },
    {
      ...EMPTY_HISTORY,
      year: game.startingYear,
      month: 1,
      supplyWh: 80_000,
      demandWh: 80_000,
      cash: 1_000_000,
      customers: 1_000,
      revenue: 180_000,
    },
  ];
  return game;
}

async function choosePreset(label: string) {
  await user.click(presetControl());
  await user.click(within(await screen.findByRole("listbox")).getByText(label));
}

function presetControl() {
  const preset = screen.getByLabelText("Insight preset");
  expect(preset).toHaveRole("combobox");
  expect(preset).toHaveAccessibleName("Insight preset");
  expect(isInaccessible(preset)).toBe(false);
  return preset;
}

function storeCustomPreset(name: string) {
  const layers = [...INSIGHT_PRESETS.overview.layers];
  localStorage.setItem(
    "insightsPresetLibrary",
    JSON.stringify({
      defaults: {},
      custom: [{ id: "1", name, layers }],
    }),
  );
  localStorage.setItem("insightsLayers", JSON.stringify(layers));
  localStorage.setItem("insightsActivePreset", "saved:1");
}

describe("Insights layers", () => {
  let overviewProjection: ProjectionView;
  let exchangeGame: GameType;
  let exchangeProjection: ProjectionView;
  let tutorialGame: GameType;
  let tutorialProjection: ProjectionView;
  beforeAll(() => {
    // Layer/preset controls share immutable real inputs and a real forecast. Cache
    // regression cases still create independent games with distinct history identities.
    overviewGame = createNextState(createGame({ scenarioId: 100 }), () => {});
    overviewProjection = createNextState(
      selectProjection(overviewGame, overviewGame.timeline[0]),
      () => {},
    );
  });
  // The same for a grid with an open intertie, whose forecast carries the exchange. Stored
  // Energy and Water only appear for fleets that have storage and hydro, so it claims both.
  // Its own hook, so a second twenty-year forecast has its own time allowance.
  beforeAll(() => {
    exchangeGame = createNextState(gameWithOpenIntertie(), () => {});
    loadSimData(exchangeGame.location);
    exchangeProjection = createNextState(
      {
        ...selectProjection(exchangeGame, exchangeGame.timeline[0]),
        hasStorage: true,
        hasHydro: true,
      },
      () => {},
    );
  }, 60_000);
  beforeAll(() => {
    // Mission 4 also forecasts twenty years. Prepare its real immutable inputs
    // before the preset-interaction test's deadline, just like Overview above.
    tutorialGame = createNextState(createGame({ scenarioId: 4 }), () => {});
    tutorialProjection = createNextState(
      selectProjection(tutorialGame, tutorialGame.timeline[0]),
      () => {},
    );
  });
  beforeEach(() => {
    localStorage.clear();
    // Other cases play different seeds and locations. Reusing the immutable game
    // must not inherit their mutable weather/fuel/economy projection caches.
    loadSimData(overviewGame.location);
    cacheProjection(overviewGame, overviewProjection);
  });

  it("opens the shortage month without changing the preset", async () => {
    const ready = jest.fn();
    const props = {
      game: overviewGame,
      selectedFacilityId: null,
      facilityDragActive: false,
      onEvidenceReady: ready,
    };
    const request = {
      id: 1,
      runId: 0,
      target: {
        card: "INSIGHTS" as const,
        layer: "SPARE_CAPACITY" as const,
        forecastMonth: 12,
      },
    };
    render(<Insights {...props} evidenceRequest={request} />);
    expect(
      screen.getByLabelText("Displayed date range: Jan 2021"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(ready).toHaveBeenCalledWith(
        request,
        screen.getByRole("region", { name: "Lowest reserve evidence" }),
      ),
    );
    expect(localStorage.getItem("insightsLayers")).toBeNull();
  });

  it.each([
    ["SPARE_CAPACITY", "Lowest reserve"],
    ["CASH", "Cash"],
    [undefined, "Supply & Demand"],
    ["retired-capacity", "Supply & Demand"],
    ["constructor", "Supply & Demand"],
    ["__proto__", "Supply & Demand"],
  ] as const)(
    "routes %s evidence from Overview to %s",
    async (layer, label) => {
      const request = {
        id: 1,
        runId: 0,
        // Saved targets can have older strings outside the authored union.
        target: { card: "INSIGHTS", layer } as StoryActionTargetType,
      };
      const onEvidenceReady = jest.fn();
      render(
        <Insights
          game={overviewGame}
          selectedFacilityId={null}
          facilityDragActive={false}
          evidenceRequest={request}
          onEvidenceReady={onEvidenceReady}
        />,
      );
      const track = screen.getByRole("region", { name: `${label} evidence` });
      await waitFor(() =>
        expect(onEvidenceReady).toHaveBeenCalledWith(request, track),
      );
    },
  );

  it("adds fallback evidence only when a legacy navigation target requests it", async () => {
    const layers = JSON.stringify(["cash"]);
    localStorage.setItem("insightsLayers", layers);
    const store = configureStore({
      reducer: { card: cardReducer, game: () => overviewGame, ui: uiReducer },
    });
    const target = JSON.parse(
      '{"card":"INSIGHTS","layer":"retired-capacity"}',
    ) as StoryActionTargetType;
    store.dispatch(navigate({ name: "INSIGHTS", storyTarget: target }));
    renderUI(
      <Provider store={store}>
        <InsightsContainer />
      </Provider>,
    );
    expect(
      screen.getByRole("region", { name: "Cash evidence" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Supply & Demand evidence" }),
    ).toBeNull();
    act(() => {
      store.dispatch(requestEvidence(target));
    });
    const fallback = await screen.findByRole("region", {
      name: "Supply & Demand evidence",
    });
    await waitFor(() => expect(fallback).toHaveFocus());
    expect(localStorage.getItem("insightsLayers")).toBe(layers);
  });

  it("discards retired layers from stored views and presets", async () => {
    const legacyLayers = [
      "revenue",
      "expenses",
      "solarCapacityFactor",
      "profit",
    ];
    localStorage.setItem("insightsLayers", JSON.stringify(legacyLayers));
    localStorage.setItem(
      "insightsPresetLibrary",
      JSON.stringify({
        defaults: { profitability: legacyLayers },
        custom: [{ id: "1", name: "My finances", layers: legacyLayers }],
      }),
    );
    renderInsights();
    await user.click(labelledButton(/Charts/));
    for (const name of ["Revenue", "Expenses", "Renewable output"]) {
      expect(
        screen.queryByLabelText(name, { selector: 'input[type="checkbox"]' }),
      ).toBeNull();
      expect(screen.queryByRole("heading", { name })).toBeNull();
    }
    expect(screen.getByRole("heading", { name: "Profit" })).toBeVisible();
    await choosePreset("Overview");
    await choosePreset("Profitability");
    expect(JSON.parse(localStorage.getItem("insightsLayers")!)).toEqual([
      "profit",
    ]);
    await choosePreset("Overview");
    await choosePreset("My finances");
    expect(JSON.parse(localStorage.getItem("insightsLayers")!)).toEqual([
      "profit",
    ]);
  });

  it("offers every chart an expand control with its help button right after it, and tables neither", () => {
    localStorage.setItem(
      "insightsLayers",
      JSON.stringify(INSIGHT_LAYERS.map((layer) => layer.id)),
    );
    cacheProjection(exchangeGame, exchangeProjection);
    renderInsights(100, exchangeGame);
    const tracks = screen
      .getAllByRole("region", { name: / evidence$/ })
      .map((track) => {
        const name = track
          .getAttribute("aria-label")!
          .replace(/ evidence$/, "");
        return {
          track,
          name,
          layer: INSIGHT_LAYERS.find((l) => l.label === name)!,
        };
      });
    expect(tracks).toHaveLength(INSIGHT_LAYERS.length);
    const tables = tracks.filter(({ layer }) => !isChartLayer(layer.id));
    expect(tables.map(({ name }) => name)).toEqual(["Finance details"]);
    for (const { track } of tables) {
      expect(
        within(track).queryByRole("button", { name: /^(Expand|What is) / }),
      ).toBeNull();
    }
    const charts = tracks.flatMap(({ track, name, layer }) =>
      isChartLayer(layer.id) ? [{ track, name, id: layer.id }] : [],
    );
    expect(charts).toHaveLength(INSIGHT_LAYERS.length - tables.length);
    for (const { track, name, id } of charts) {
      // Nothing interactive sits between the two, and both follow the title
      const [help, expand] = within(track).getAllByRole("button");
      expect(expand).toHaveAccessibleName(`Expand ${name} chart`);
      expect(help).toHaveAccessibleName(`What is ${INSIGHT_LAYER_MANUAL[id]}?`);
      const [title] = within(track).getAllByRole("heading", { level: 3 });
      expect(
        title.compareDocumentPosition(expand) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        help.compareDocumentPosition(expand) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it("keeps the help button beside the expand control while layers are being edited", async () => {
    localStorage.setItem("insightsLayers", JSON.stringify(["cash", "profit"]));
    renderInsights();
    await user.click(labelledButton(/Charts/));
    const track = screen.getByRole("region", { name: "Cash evidence" });
    expect(
      within(track)
        .getAllByRole("button")
        .slice(0, 5)
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual([
      "What is Cash?",
      "Expand Cash chart",
      "Move Cash up",
      "Move Cash down",
      "Remove Cash",
    ]);
  });

  it("opens the manual page chosen for the layer", async () => {
    localStorage.setItem("insightsLayers", JSON.stringify(["spareCapacity"]));
    const store = configureStore({ reducer: { ui: uiReducer } });
    renderUI(
      <Provider store={store}>
        <Insights
          game={overviewGame}
          selectedFacilityId={null}
          facilityDragActive={false}
        />
      </Provider>,
    );
    await user.click(
      screen.getByRole("button", { name: "What is Lowest reserve?" }),
    );
    expect(store.getState().ui.manualHelpEntry).toBe("Lowest reserve");
  });

  it("points every chart layer at a manual entry that exists", () => {
    const charts: string[] = [];
    const missing: string[] = [];
    for (const { id } of INSIGHT_LAYERS) {
      if (!isChartLayer(id)) continue;
      charts.push(id);
      if (!manualEntryByTitle(INSIGHT_LAYER_MANUAL[id])) missing.push(id);
    }
    expect(missing).toEqual([]);
    const sections = MANUAL_ENTRIES.find(
      (entry) => entry.title === MANUAL_ENTRY.FORECASTS,
    )!.sections!;
    expect(Object.values(INSIGHT_LAYER_MANUAL).sort()).toEqual(
      sections.map((section) => section.title).sort(),
    );
    expect(Object.keys(INSIGHT_LAYER_MANUAL).sort()).toEqual(charts.sort());
    // The finance table has no plot to explain
    expect(isChartLayer("financeDetails")).toBe(false);
  });

  it("keeps fuel selection and time zoom when expanding and closing a chart", async () => {
    localStorage.setItem(
      "insightsLayers",
      JSON.stringify(["fuelPrices", "cash"]),
    );
    renderInsights();
    const layers = localStorage.getItem("insightsLayers");
    const fuels = within(
      screen.getByRole("group", { name: "Show fuel prices" }),
    );
    fireEvent.click(fuels.getByRole("button", { name: "Coal" }));
    expect(
      screen.getByRole("img", { name: "Fuel price inspection" }),
    ).toHaveAttribute("data-fuel", "Coal");
    const expand = labelledButton("Expand Fuel Prices chart");
    act(() => expand.focus());
    fireEvent.click(expand);
    const dialog = screen.getByRole("dialog", { name: "Fuel Prices" });
    const expanded = within(dialog);
    // The title names the dialog on its own; the help button beside it doesn't join the name
    expect(labelledButton("What is Fuel Prices?", dialog)).toBeVisible();
    expect(
      within(
        expanded.getByRole("group", { name: "Show fuel prices" }),
      ).getByRole("button", { name: "Coal" }),
    ).toHaveAttribute("aria-pressed", "true");
    const chart = expanded.getByRole("img", {
      name: "Fuel price inspection",
    });
    expect(chart).toHaveAttribute("data-fuel", "Coal");
    fireEvent.click(labelledButton("Zoom in", dialog));
    const date = expanded.getByLabelText(/^Displayed date range:/).textContent;
    fireEvent.click(
      within(
        expanded.getByRole("group", { name: "Show fuel prices" }),
      ).getByRole("button", { name: "All fuels" }),
    );
    expect(chart).toHaveRole("img");
    expect(chart).toHaveAccessibleName("Fuel price inspection");
    expect(isInaccessible(chart)).toBe(false);
    expect(chart).toHaveAttribute("data-fuel", "all");
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(expand).toHaveFocus();
    expect(screen.getByLabelText(/^Displayed date range:/)).toHaveTextContent(
      date!,
    );
    expect(localStorage.getItem("insightsLayers")).toBe(layers);
    expect(screen.getByRole("button", { name: "All fuels" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("narrows supply by fuel with the same selectable key as fuel prices", () => {
    mockSupplyFuels = ["Coal", "Natural Gas", "Wind"];
    localStorage.setItem("insightsLayers", JSON.stringify(["supplyByFuel"]));
    renderInsights();
    const key = screen.getByRole("group", { name: "Show supply by fuel" });
    // Top of the stack first, as the bands read, then what they are stacked against
    expect(
      within(key)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["All fuels", "Wind", "Natural Gas", "Coal"]);
    expect(within(key).getByText("Demand")).toBeVisible();
    expect(
      within(key).queryByRole("button", { name: "Demand" }),
    ).not.toBeInTheDocument();
    const chart = () =>
      screen.getByRole("img", { name: "Supply by fuel inspection" });
    expect(chart()).toHaveAttribute("data-fuels", "Coal,Natural Gas,Wind");
    const all = within(key).getByRole("button", { name: "All fuels" });
    const gas = within(key).getByRole("button", { name: "Natural Gas" });
    expect(all).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(gas);
    expect(chart()).toHaveAttribute("data-fuels", "Natural Gas");
    expect(gas).toHaveAccessibleName("Natural Gas");
    expect(isInaccessible(gas)).toBe(false);
    expect(gas).toHaveAttribute("aria-pressed", "true");
    expect(all).toHaveAccessibleName("All fuels");
    expect(isInaccessible(all)).toBe(false);
    expect(all).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(all);
    expect(chart()).toHaveAttribute("data-fuels", "Coal,Natural Gas,Wind");
  });

  it("returns supply by fuel to every fuel once the chosen one leaves the forecast", () => {
    mockSupplyFuels = ["Coal", "Wind"];
    localStorage.setItem("insightsLayers", JSON.stringify(["supplyByFuel"]));
    const { rerender } = renderInsights();
    fireEvent.click(screen.getByRole("button", { name: "Coal" }));
    expect(
      screen.getByRole("img", { name: "Supply by fuel inspection" }),
    ).toHaveAttribute("data-fuels", "Coal");
    mockSupplyFuels = ["Wind"];
    // Selecting a facility is what makes the pane draw again
    rerender(
      <Insights
        game={overviewGame}
        selectedFacilityId={-1}
        facilityDragActive={false}
      />,
    );
    expect(
      screen.getByRole("img", { name: "Supply by fuel inspection" }),
    ).toHaveAttribute("data-fuels", "Wind");
    expect(screen.getByRole("button", { name: "All fuels" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("keeps expenses available alongside both rate graphs", async () => {
    localStorage.setItem(
      "insightsLayers",
      JSON.stringify(["financeDetails", "inflationInterest"]),
    );
    const game = overviewGame;
    renderInsights(100, game);
    const comparison = screen.getByRole("table", {
      name: "Yearly profit comparison",
    });
    expect(
      within(comparison).queryByRole("row", { name: /^Fuel/ }),
    ).not.toBeInTheDocument();
    const expenses = within(comparison).getByRole("button", {
      name: "Expenses",
    });
    await user.click(expenses);
    expect(expenses).toHaveAttribute("aria-expanded", "true");
    for (const label of [
      "Fuel",
      "Operations & maintenance",
      "Power purchases",
      "Loan interest",
      "Carbon fees",
      "Customer programs",
    ])
      expect(
        within(comparison).getByRole("rowheader", { name: label }),
      ).toBeVisible();
    expect(
      screen.getByTestId("chartInsightsInflationInterestPlotinflationRate"),
    ).toHaveAttribute("data-visible-title", "Inflation");
    expect(
      screen.getByTestId("chartInsightsInflationInterestPlotinterestRate"),
    ).toHaveAttribute("data-visible-title", "Interest rate");
  });

  it("starts new players on reliability, cash and climate impact without editing controls", async () => {
    renderInsights();

    expect(
      screen.getByRole("combobox", { name: "Insight preset" }),
    ).toHaveTextContent("Overview");
    const headings = screen.getAllByRole("heading", { level: 3 });
    const expected = [
      "Supply & Demand",
      "Lowest reserve",
      "Cash",
      "Emissions (tonnes CO₂e)",
    ];
    expect(headings).toHaveLength(expected.length);
    expected.forEach((label, index) =>
      expect(headings[index]).toHaveTextContent(label),
    );
    expect(
      screen.queryByRole("button", { name: "Remove Cash" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Chart time key")).not.toBeInTheDocument();
    await user.click(labelledButton(/Charts/));
    expect(labelledButton("Remove Cash")).toBeEnabled();
    expect(labelledButton("Move Cash up")).toBeEnabled();
    await user.click(labelledButton("Done choosing charts"));
    expect(
      screen.queryByRole("button", { name: "Remove Cash" }),
    ).not.toBeInTheDocument();
  });

  it("closes only the layer editor on Escape and returns focus to its toggle", async () => {
    renderInsights();
    const outer = jest.fn();
    document.addEventListener("keydown", outer);
    try {
      await user.click(labelledButton(/Charts/));
      const panel = screen.getByRole("region", { name: "Charts" });
      within(panel).getAllByRole("checkbox")[0].focus();
      await user.keyboard("{Escape}");
      expect(
        screen.queryByRole("region", { name: "Charts" }),
      ).not.toBeInTheDocument();
      expect(labelledButton(/Charts/)).toHaveFocus();
      // The workspace's pane-closing handler sees the Escape as already handled.
      expect(outer).toHaveBeenCalledWith(
        expect.objectContaining({ key: "Escape", defaultPrevented: true }),
      );
    } finally {
      document.removeEventListener("keydown", outer);
    }
  });

  it("sums the current year from recorded months, not the projection held across rollover", () => {
    const [staleJanuary, fresh] = tutorialProjection.financeProjected;
    // The ledger's January is the record; the rollover's retained forecast says something else.
    const closed = { ...staleJanuary, revenue: staleJanuary.revenue * 2 };
    const game = {
      ...tutorialGame,
      date: getDateFromMinute(MINUTES_PER_MONTH, tutorialGame.startingYear),
      monthlyHistory: [closed],
    };
    const yearTotal = (months: typeof game.monthlyHistory) =>
      deriveExpandedSummary(
        months.reduce((summary, month) => reduceHistories(summary, month), {
          ...EMPTY_HISTORY,
        }),
      );
    // The table's year is the recorded January plus every remaining month of it.
    const remainingYear = (projection: ProjectionView) =>
      projection.financeProjected.filter(
        (month) =>
          month.year === game.date.year &&
          month.year * 12 + month.month >=
            game.date.year * 12 + game.date.monthNumber,
      );
    let publish: (() => void) | undefined;
    const subscription = jest
      .spyOn(DeferredProjection, "subscribeProjection")
      .mockImplementation((listener) => {
        publish = listener;
        return jest.fn();
      });
    const ready = jest
      .spyOn(DeferredProjection, "projectionReady")
      .mockReturnValue(true);
    const request = jest
      .spyOn(DeferredProjection, "requestProjection")
      .mockImplementation(() => {});
    const projection = jest
      .spyOn(DeferredProjection, "readProjection")
      .mockReturnValue(tutorialProjection);
    try {
      loadSimData(tutorialGame.location);
      const view = renderInsights(4, tutorialGame);
      ready.mockReturnValue(false);
      view.rerender(
        <Insights
          game={game}
          selectedFacilityId={null}
          facilityDragActive={false}
        />,
      );
      const table = screen.getByRole("table", {
        name: "Yearly profit comparison",
      });
      expect(
        within(table).getByRole("columnheader", { name: "2018" }),
      ).toBeInTheDocument();
      expect(
        within(table).getByRole("columnheader", { name: /^2019/ }),
      ).toBeInTheDocument();
      expect(table).not.toHaveTextContent("T-1");
      const net = within(table).getByRole("row", { name: /^Net profit/ });
      const [lastYear, thisYear] = within(net).getAllByRole("cell");
      expect(lastYear).toHaveTextContent("—");
      expect(thisYear).toHaveTextContent(
        formatForecastMoney(
          yearTotal([closed, ...remainingYear(tutorialProjection)]).profit,
        ),
      );

      const currentMonth = {
        ...fresh,
        year: game.date.year,
        month: game.date.monthNumber,
      };
      const updated = {
        ...tutorialProjection,
        financeProjected: [currentMonth],
      };
      projection.mockReturnValue(updated);
      ready.mockReturnValue(true);
      act(() => publish?.());
      expect(thisYear).toHaveTextContent(
        formatForecastMoney(
          yearTotal([closed, ...remainingYear(updated)]).profit,
        ),
      );
    } finally {
      projection.mockRestore();
      ready.mockRestore();
      request.mockRestore();
      subscription.mockRestore();
    }
  });

  it("shows a spinner while the forecast loads and withholds it from a quick refresh", () => {
    const originalWorker = global.Worker;
    let publish: (() => void) | undefined;
    const subscription = jest
      .spyOn(DeferredProjection, "subscribeProjection")
      .mockImplementation((listener) => {
        publish = listener;
        return jest.fn();
      });
    const ready = jest
      .spyOn(DeferredProjection, "projectionReady")
      .mockReturnValue(true);
    const request = jest
      .spyOn(DeferredProjection, "requestProjection")
      .mockImplementation(() => {});
    const projection = jest
      .spyOn(DeferredProjection, "readProjection")
      .mockReturnValue(tutorialProjection);
    // A month ahead of the cached forecast, so the rollover keeps the old chart on screen.
    const rollover = {
      ...tutorialGame,
      date: getDateFromMinute(MINUTES_PER_MONTH, tutorialGame.startingYear),
    };
    // The pane's chart help links dispatch into the UI slice; the charts themselves are mocked.
    const store = configureStore({ reducer: { ui: uiReducer } });
    const pane = (game: GameType, facilityDragActive = false) => (
      <Provider store={store}>
        <Insights
          game={game}
          selectedFacilityId={null}
          facilityDragActive={facilityDragActive}
        />
      </Provider>
    );
    const render = jest.spyOn(Insights.prototype, "render");
    let view;
    try {
      // The spinner's reveal delay is wall-clock work; the fake clock runs it by hand.
      jest.useFakeTimers();
      loadSimData(tutorialGame.location);
      global.Worker = jest.fn() as unknown as typeof Worker;

      ready.mockReturnValue(false);
      view = renderUI(pane(tutorialGame));
      const loading = screen.getByRole("status");
      expect(loading).toHaveTextContent("Calculating forecast");
      expect(
        within(loading).getByRole("progressbar", { hidden: true }),
      ).toHaveAttribute("aria-hidden", "true");
      view.unmount();

      ready.mockReturnValue(true);
      view = renderUI(pane(tutorialGame));
      const toolbar = within(
        screen.getByRole("region", { name: "Chart time navigation" }),
      );
      const status = toolbar.getByRole("status");
      expect(status).toBeEmptyDOMElement();

      ready.mockReturnValue(false);
      view.rerender(pane(rollover));
      expect(toolbar.getByRole("status")).toBe(status);
      // A quick update never flashes the status: one millisecond short of the delay, and
      // the toolbar still shows no spinner.
      act(() => {
        jest.advanceTimersByTime(499);
      });
      expect(status).toBeEmptyDOMElement();

      // At the delay the spinner joins the date on the same row, and the row never
      // appears or disappears: the status only ever holds the spinner.
      act(() => {
        jest.advanceTimersByTime(1);
      });
      expect(status).toHaveTextContent("Updating forecast");
      expect(
        within(status).getByRole("progressbar", { hidden: true }),
      ).toHaveAttribute("aria-hidden", "true");
      expect(screen.queryByText(/Calculating forecast/)).toBeNull();

      // A long update redraws the pane once to show the spinner, not every half second.
      render.mockClear();
      // One act per delay, so a re-armed timer would be scheduled and then fire.
      for (let delay = 0; delay < 4; delay++) {
        act(() => {
          jest.advanceTimersByTime(500);
        });
      }
      expect(render).not.toHaveBeenCalled();

      ready.mockReturnValue(true);
      act(() => publish?.());
      expect(toolbar.getByRole("status")).toBe(status);
      expect(status).toBeEmptyDOMElement();

      // An update that outlasts the delay during a fleet drag waits for the drop to redraw.
      const nextMonth = {
        ...tutorialGame,
        date: getDateFromMinute(
          2 * MINUTES_PER_MONTH,
          tutorialGame.startingYear,
        ),
      };
      ready.mockReturnValue(false);
      view.rerender(pane(nextMonth));
      view.rerender(pane(nextMonth, true));
      render.mockClear();
      act(() => {
        jest.advanceTimersByTime(500);
      });
      expect(render).not.toHaveBeenCalled();
      view.rerender(pane(nextMonth));
      expect(status).toHaveTextContent("Updating forecast");
    } finally {
      if (view) view.unmount();
      render.mockRestore();
      global.Worker = originalWorker;
      projection.mockRestore();
      ready.mockRestore();
      request.mockRestore();
      subscription.mockRestore();
    }
  });

  it("checks required tutorial layers when the selected preset omits them", async () => {
    loadSimData(tutorialGame.location);
    cacheProjection(tutorialGame, tutorialProjection);
    renderInsights(4, tutorialGame);
    await user.click(labelledButton(/Charts/));

    const expectRequiredLayers = () => {
      // Scope label lookup to the editor, avoiding repeated scans of the finance table.
      const panel = screen.getByLabelText("Charts");
      expect(panel).toHaveRole("region");
      expect(isInaccessible(panel)).toBe(false);
      for (const name of ["Profit", "Finance details"]) {
        const checkbox = labelledCheckbox(name, panel);
        expect(checkbox).toBeChecked();
        expect(checkbox).toBeDisabled();
        const heading = screen.getByLabelText(name, { selector: "h3" });
        expect(heading).toHaveRole("heading");
        expect(heading).toHaveAccessibleName(name);
        expect(heading).toBeVisible();
        expect(isInaccessible(heading)).toBe(false);
      }
      const supplyDemand = labelledCheckbox("Supply & Demand", panel);
      expect(supplyDemand).toBeChecked();
      expect(supplyDemand).toBeEnabled();
      expect(labelledCheckbox("Fuel Prices", panel)).not.toBeChecked();
    };
    expectRequiredLayers();
    await choosePreset("Profitability");
    await choosePreset("Overview");
    expectRequiredLayers();
    expect(JSON.parse(localStorage.getItem("insightsLayers")!)).toEqual(
      INSIGHT_PRESETS.overview.layers,
    );
  });

  it("adds monthly lowest spare capacity to Reliability and lets players toggle the layer", async () => {
    renderInsights();
    await choosePreset("Reliability");
    const track = screen.getByRole("region", {
      name: "Lowest reserve evidence",
    });
    expect(
      within(track).getByRole("img", { name: /Monthly lowest reserve/ }),
    ).toBeInTheDocument();
    // The tooltip names each month as recorded or projected; no key repeats it
    expect(within(track).queryByText("Recorded")).not.toBeInTheDocument();
    expect(within(track).queryByText("Projected")).not.toBeInTheDocument();
    const headings = screen.getAllByRole("heading", { level: 3 });
    expect(headings[0]).toHaveTextContent("Supply & Demand");
    expect(headings[1]).toHaveTextContent("Lowest reserve");
    await user.click(labelledButton(/Charts/));
    await user.click(labelledCheckbox("Lowest reserve"));
    expect(
      screen.queryByRole("region", { name: "Lowest reserve evidence" }),
    ).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("insightsLayers")!)).not.toContain(
      "spareCapacity",
    );
  });

  // Regression test. Construction progress was part of the projection's cache key, so every
  // tick of a build re-simulated the long-range forecast from a start that had moved on by one
  // tick, and its hourly samples (wind most visibly) jittered from frame to frame
  it("keeps the long-range projection stable while a facility is under construction", () => {
    const game = createGame({
      scenarioId: 100,
      initialBuild: { name: "Wind", peakW: 100000000, financed: true },
    });
    expect(game.facilities.some((f) => f.yearsToBuildLeft > 0)).toBe(true);
    const generate = jest.spyOn(Forecast, "generateForecastTimeline");
    const props = {
      selectedFacilityId: null,
      facilityDragActive: false,
    };
    const { rerender } = render(<Insights game={game} {...props} />);
    const calls = generate.mock.calls.length;

    const nextTick = cloneDeep(game);
    // Immer preserves completed history during ordinary ticks.
    nextTick.monthlyHistory = game.monthlyHistory;
    nextTick.date = { ...nextTick.date, minute: nextTick.date.minute + 15 };
    nextTick.facilities.forEach((facility) => {
      if (facility.yearsToBuildLeft > 0) facility.yearsToBuildLeft -= 0.001;
    });
    rerender(<Insights game={nextTick} {...props} />);

    expect(generate.mock.calls.length).toBe(calls);
    generate.mockRestore();
  });

  it("shows in-range scenario events and reveals their forecast details", async () => {
    localStorage.setItem("insightsRange", "next1");
    renderInsights(100, undefined, [
      {
        key: "fee-onset",
        startsMinute: 6 * MINUTES_PER_MONTH,
        endsMinute: 7 * MINUTES_PER_MONTH,
        label: "Expected Jul 2023",
        title: "Higher carbon fee begins",
        message: "Polluting plants become more expensive to run.",
      },
      {
        key: "later-event",
        startsMinute: 180 * MINUTES_PER_MONTH,
        endsMinute: 181 * MINUTES_PER_MONTH,
        label: "Expected Jan 2035",
        title: "Outside range",
        message: "This should not be shown.",
      },
    ]);

    const region = screen.getByRole("region", {
      name: "Upcoming scenario events",
    });
    expect(region).toHaveTextContent("Jul 2023");
    expect(region).toHaveTextContent("Higher carbon fee begins");
    const event = within(region).getByRole("button", {
      name: "Expected Jul 2023: Higher carbon fee begins",
    });
    expect(event).toHaveAttribute("aria-expanded", "false");
    await user.click(event);
    expect(event).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Polluting plants become more expensive to run.",
    );
    await user.click(event);
    expect(event).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(event);
    await user.click(screen.getByRole("button", { name: "Zoom to event" }));
    expect(screen.getByTestId("supply-demand-chart")).toHaveAttribute(
      "data-domain",
      JSON.stringify([5.9 * MINUTES_PER_MONTH, 7.1 * MINUTES_PER_MONTH]),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.keyboard("{Escape}");
    expect(event).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(region).not.toHaveTextContent("Outside range");
  });

  it("names the numbered events above the full-screen chart and keeps their details inside it", async () => {
    localStorage.setItem("insightsRange", "next1");
    renderInsights(100, undefined, [
      {
        key: "fee-onset",
        startsMinute: 6 * MINUTES_PER_MONTH,
        endsMinute: 7 * MINUTES_PER_MONTH,
        label: "Expected Jul 2023",
        title: "Higher carbon fee begins",
        message: "Polluting plants become more expensive to run.",
      },
    ]);

    fireEvent.click(
      screen.getByRole("button", { name: "Expand Supply & Demand chart" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Supply & Demand" });
    const rail = within(dialog).getByRole("region", {
      name: "Upcoming scenario events",
    });
    expect(rail).toHaveTextContent("Higher carbon fee begins");
    expect(rail).toHaveTextContent("Jul 2023");
    // The rail behind the dialog is hidden, so the events are named once.
    expect(
      screen.getAllByRole("region", { name: "Upcoming scenario events" }),
    ).toHaveLength(1);

    const chip = within(rail).getByRole("button", {
      name: "Expected Jul 2023: Higher carbon fee begins",
    });
    await user.click(chip);
    expect(chip).toHaveAttribute("aria-expanded", "true");
    expect(
      within(dialog).getByRole("dialog", { name: "Higher carbon fee begins" }),
    ).toHaveTextContent("Polluting plants become more expensive to run.");

    // Escape closes the event's details first and leaves the chart open.
    await user.keyboard("{Escape}");
    expect(chip).toHaveAttribute("aria-expanded", "false");
    expect(
      within(dialog).queryByRole("dialog", {
        name: "Higher carbon fee begins",
      }),
    ).toBeNull();
    expect(
      screen.getByRole("dialog", { name: "Supply & Demand" }),
    ).toBeInTheDocument();
  });

  it("ignores the removed stored horizon and shows only events in the viewport", () => {
    localStorage.setItem("insightsRange", "all");
    renderInsights(100, gameWithHistory(), [
      {
        key: "future",
        startsMinute: 150 * MINUTES_PER_MONTH,
        endsMinute: 151 * MINUTES_PER_MONTH,
        label: "Expected Jul 2032",
        title: "Future event",
        message: "Forecast only.",
      },
    ]);

    expect(
      screen.queryByRole("region", { name: "Upcoming scenario events" }),
    ).toBeNull();
  });

  it("zooms and pans every insight chart on one shared time viewport", async () => {
    renderInsights();

    const supply = screen.getByTestId("supply-demand-chart");
    const cash = screen.getByTestId("chartInsightsCashPlot");
    const initial = JSON.parse(supply.getAttribute("data-domain") || "[]");
    expect(cash).toHaveAttribute("data-domain", JSON.stringify(initial));
    expect(labelledButton("Pan earlier")).toBeDisabled();
    expect(labelledButton("Zoom out")).toBeDisabled();

    await user.click(labelledButton("Zoom in"));
    const zoomed = JSON.parse(supply.getAttribute("data-domain") || "[]");
    expect(zoomed[1] - zoomed[0]).toBeCloseTo((initial[1] - initial[0]) / 2);
    expect(cash).toHaveAttribute("data-domain", JSON.stringify(zoomed));
    expect(
      screen.getByLabelText("Displayed date range: 2023–28"),
    ).toBeVisible();
    expect(labelledButton("Pan earlier")).toBeEnabled();
    expect(labelledButton("Pan later")).toBeEnabled();

    await user.click(labelledButton("Pan later"));
    expect(supply.getAttribute("data-domain")).not.toBe(JSON.stringify(zoomed));
    await user.click(labelledButton("Zoom out"));
    const out = JSON.parse(supply.getAttribute("data-domain") || "[]");
    // A step wider around the window's own center: one zoom-out inverts one zoom-in.
    expect(out[1] - out[0]).toBeCloseTo(initial[1] - initial[0]);
    expect(out).not.toEqual(initial);
    expect(
      screen.getByLabelText("Displayed date range: 2021–33"),
    ).toBeVisible();
    expect(labelledButton("Zoom out")).toBeEnabled();
    await user.click(labelledButton("Zoom out"));
    expect(screen.getByTestId("supply-demand-chart")).toHaveAttribute(
      "data-domain",
      JSON.stringify(forecastViewportBounds(overviewGame)),
    );
    expect(labelledButton("Zoom out")).toBeDisabled();
    await user.click(labelledButton("Fit full timeline"));
    expect(supply).toHaveAttribute("data-domain", JSON.stringify(initial));
    expect(labelledButton("Fit full timeline")).toBeDisabled();
    expect(labelledButton("Zoom out")).toBeDisabled();
  });

  it("keeps the chart time controls in the bar that stays at the top while scrolling", () => {
    renderInsights();
    const navigation = screen.getByRole("region", {
      name: "Chart time navigation",
    });
    // The sticky bar is the scroll parent of these controls.
    // eslint-disable-next-line testing-library/no-node-access
    expect(navigation.closest(".insightsViewportSticky")).not.toBeNull();
  });

  it("zooms out by the same increment as zoom in instead of fitting the scenario", async () => {
    renderInsights();
    const supply = screen.getByTestId("supply-demand-chart");
    await user.click(labelledButton("Zoom in"));
    await user.click(labelledButton("Pan later"));
    const panned = JSON.parse(supply.getAttribute("data-domain") || "[]");
    await user.click(labelledButton("Zoom out"));
    const out = JSON.parse(supply.getAttribute("data-domain") || "[]");
    // One step wider around its own center...
    expect(out[1] - out[0]).toBeCloseTo((panned[1] - panned[0]) * 2);
    // ...not a leap back to the scenario horizon, which "Fit full timeline" owns.
    expect(out).not.toEqual([
      0,
      getScenario(100)!.durationMonths * MINUTES_PER_MONTH,
    ]);
  });

  it("eases button-driven viewport moves and keeps gestures instant", async () => {
    localStorage.setItem("insightsRange", "next1");
    renderInsights(100, undefined, [
      {
        key: "fee-onset",
        startsMinute: 6 * MINUTES_PER_MONTH,
        endsMinute: 7 * MINUTES_PER_MONTH,
        label: "Expected Jul 2023",
        title: "Higher carbon fee begins",
        message: "Polluting plants become more expensive to run.",
      },
    ]);
    // The shared context tells the charts how long a move should take.
    expect(screen.getByTestId("supply-demand-chart")).toHaveAttribute(
      "data-animate",
      "",
    );

    const event = screen.getByRole("button", {
      name: "Expected Jul 2023: Higher carbon fee begins",
    });
    await user.click(event);
    await user.click(screen.getByRole("button", { name: "Zoom to event" }));
    // The window shrank below the monthly threshold, so the chart is the hourly
    // forecast plot now: re-query rather than holding the old node.
    expect(screen.getByTestId("supply-demand-chart")).toHaveAttribute(
      "data-animate",
      "500",
    );

    await user.click(labelledButton("Zoom in"));
    expect(screen.getByTestId("supply-demand-chart")).toHaveAttribute(
      "data-animate",
      "500",
    );
    await user.click(labelledButton("Fit full timeline"));
    expect(screen.getByTestId("supply-demand-chart")).toHaveAttribute(
      "data-animate",
      "500",
    );
    await user.click(labelledButton("Pan later"));
    expect(screen.getByTestId("supply-demand-chart")).toHaveAttribute(
      "data-animate",
      "300",
    );
  });

  it.each([1, 60, 240, 300, 0])(
    "fits the scenario span, capped at 20 years, for duration %s",
    async (durationMonths) => {
      const game = overviewGame;
      const months = Math.min(durationMonths || 240, 240);
      renderInsights(100, {
        ...game,
        scenarioId: CUSTOM_SCENARIO_ID,
        customScenario: {
          ...getScenario(100)!,
          id: CUSTOM_SCENARIO_ID,
          durationMonths,
        },
      });
      expect(screen.getByTestId("supply-demand-chart")).toHaveAttribute(
        "data-domain",
        JSON.stringify([0, months * MINUTES_PER_MONTH]),
      );
      expect(labelledButton("Zoom out")).toBeDisabled();
      if (months > 1) {
        await user.click(labelledButton("Zoom in"));
        await user.click(labelledButton("Fit full timeline"));
      }
      expect(screen.getByTestId("supply-demand-chart")).toHaveAttribute(
        "data-domain",
        JSON.stringify([0, months * MINUTES_PER_MONTH]),
      );
      expect(labelledButton("Fit full timeline")).toBeDisabled();
    },
  );

  it.each([144, 0])(
    "fits from scenario start after time has elapsed, for duration %s",
    async (durationMonths) => {
      renderInsights(100, {
        ...overviewGame,
        date: getDateFromMinute(
          120 * MINUTES_PER_MONTH,
          overviewGame.startingYear,
        ),
        scenarioId: CUSTOM_SCENARIO_ID,
        customScenario: {
          ...getScenario(100)!,
          id: CUSTOM_SCENARIO_ID,
          durationMonths,
        },
      });
      expect(labelledButton("Zoom out")).toBeDisabled();
      await user.click(labelledButton("Zoom in"));
      await user.click(labelledButton("Fit full timeline"));
      expect(screen.getByTestId("supply-demand-chart")).toHaveAttribute(
        "data-domain",
        JSON.stringify([
          0,
          Math.min(durationMonths || 240, 240) * MINUTES_PER_MONTH,
        ]),
      );
      expect(labelledButton("Fit full timeline")).toBeDisabled();
    },
  );

  it.each([
    [1, 118],
    [2, 119],
  ])(
    "fits the active successor term with a 20-year span for generation %s",
    async (generationIndex, scenarioId) => {
      const first = createGame({ scenarioId: 117 });
      const termStartMonth = generationIndex * 240;
      const game = {
        ...first,
        scenarioId,
        date: getDateFromMinute(
          (termStartMonth + 6) * MINUTES_PER_MONTH,
          first.startingYear,
        ),
        campaign: {
          ...first.campaign!,
          generationIndex,
          termStartMonth,
        },
      };
      cacheProjection(game, {
        ...overviewProjection,
        domain: {
          ...overviewProjection.domain,
          x: forecastViewportBounds(game),
        },
      });
      renderInsights(scenarioId, game);
      await user.click(labelledButton("Zoom in"));
      await user.click(labelledButton("Fit full timeline"));
      const domain = [
        termStartMonth * MINUTES_PER_MONTH,
        (termStartMonth + 240) * MINUTES_PER_MONTH,
      ];
      expect(screen.getByTestId("supply-demand-chart")).toHaveAttribute(
        "data-domain",
        JSON.stringify(domain),
      );
      expect(domain[1] - domain[0]).toBe(240 * MINUTES_PER_MONTH);
      expect(game.date.minute).toBeGreaterThanOrEqual(domain[0]);
      expect(game.date.minute).toBeLessThan(domain[1]);
      expect(labelledButton("Fit full timeline")).toBeDisabled();
    },
  );

  it("opens on the full scenario and keeps its endpoints as the game advances", () => {
    const game = overviewGame;
    const view = renderInsights(100, game);
    const supply = screen.getByTestId("supply-demand-chart");
    expect(supply).toHaveAttribute(
      "data-domain",
      JSON.stringify([0, getScenario(100)!.durationMonths * MINUTES_PER_MONTH]),
    );

    const nextGame = {
      ...game,
      date: {
        ...game.date,
        minute: game.date.minute + MINUTES_PER_MONTH,
        monthsElapsed: game.date.monthsElapsed + 1,
      },
    };
    view.rerender(
      <Insights
        game={nextGame}
        selectedFacilityId={null}
        facilityDragActive={false}
      />,
    );

    expect(supply).toHaveAttribute(
      "data-domain",
      JSON.stringify([0, getScenario(100)!.durationMonths * MINUTES_PER_MONTH]),
    );
  });

  it.each([
    [962e6, 1.01e12, "~1TWh unmet · ~960MW peak"],
    [9.96e6, 999e9, "~1TWh unmet · ~10MW peak"],
    [12.6e6, 126e9, "~130GWh unmet · ~13MW peak"],
  ])(
    "rounds shortfall estimates to two significant digits (%s W, %s Wh)",
    (peakW, wh, text) => {
      const shortfall = jest
        .spyOn(
          Insights.prototype as unknown as {
            rangeShortfall: () => ProjectionView["shortfall"];
          },
          "rangeShortfall",
        )
        .mockReturnValue({ peakW, wh, startYear: 2034 });
      try {
        renderInsights();
        const note = screen.getByRole("note", { name: /^Forecast shortfall/ });
        expect(note).toHaveTextContent(text);
        expect(note).toHaveAccessibleName(/of demand unmet, about .* peak$/);
      } finally {
        shortfall.mockRestore();
      }
    },
  );

  it("keeps the wider shortage warning alongside the August forecast", () => {
    const month = MINUTES_PER_MONTH;
    const forecast = [
      { minute: 6 * month, demandW: 40e6, supplyW: 30e6 },
      { minute: 7 * month, demandW: 40e6, supplyW: 45e6 },
      { minute: 8 * month, demandW: 40e6, supplyW: 45e6 },
    ].map((tick) => ({ ...overviewProjection.forecast[0], ...tick }));
    cacheProjection(overviewGame, {
      ...overviewProjection,
      forecast,
      timeline: forecast,
      supplyDemandTimeline: forecast,
    });
    render(
      <Insights
        game={overviewGame}
        selectedFacilityId={null}
        facilityDragActive={false}
        savedViewport={{ month: 0, viewport: [6 * month, 8 * month] }}
        upcomingEvents={[
          {
            key: FORECASTING_HEAT_WAVE_KEY,
            startsMinute: 7 * month,
            endsMinute: 8 * month,
            label: "Expected August",
            message: "Air conditioning will raise electricity demand.",
          },
        ]}
      />,
    );
    expect(
      screen.getByRole("note", { name: /^Forecast shortfalls/ }),
    ).toHaveTextContent("~10MW peak");
    expect(
      screen.getByRole("note", { name: "August heat wave forecast" }),
    ).toHaveTextContent("Enough supply for the heat wave");
  });

  it("keys the unmet demand legend to the shortfall markers on the plot, not the hourly total", () => {
    // The hourly forecast total for the viewport can be empty while a marker reaches into it, as
    // when the tick behind the marker lies just outside the viewport.
    const shortfall = jest
      .spyOn(
        Insights.prototype as unknown as {
          rangeShortfall: () => ProjectionView["shortfall"];
        },
        "rangeShortfall",
      )
      .mockReturnValue(undefined);
    try {
      const game = createGame({ scenarioId: 100 });
      game.facilities = [];
      renderInsights(100, game);
      expect(screen.getByText("Unmet demand")).toBeInTheDocument();
    } finally {
      shortfall.mockRestore();
    }
  });

  it("keeps all available forecast hours in months cut by the viewport", () => {
    const month = MINUTES_PER_MONTH;
    const timeline = Array.from({ length: 32 * 24 }, (_unused, hour) => ({
      ...overviewProjection.supplyDemandTimeline[0],
      minute: hour * 60,
      demandW: 100,
      // These hours lie beyond opposite edges of the displayed viewport, within its edge months.
      supplyW: hour === 24 + 1 || hour === 30 * 24 + 23 ? 50 : 100,
    }));
    cacheProjection(overviewGame, {
      ...overviewProjection,
      supplyDemandTimeline: timeline,
    });
    render(
      <Insights
        game={overviewGame}
        selectedFacilityId={null}
        facilityDragActive={false}
        savedViewport={{
          month: overviewGame.date.monthsElapsed,
          viewport: [1.25 * month, 30.25 * month],
        }}
      />,
    );
    const ranges = JSON.parse(
      screen.getByTestId("supply-demand-chart").getAttribute("data-ranges")!,
    );
    for (const minute of [month, 30 * month]) {
      expect(
        ranges.find((range: { minute: number }) => range.minute === minute),
      ).toMatchObject({ peakShortfall: 50, unmetSum: 50, demandSum: 2400 });
    }
  });

  function cacheShortfallForecast() {
    const year = 12 * MINUTES_PER_MONTH;
    const forecast = [
      // Large shortages outside the panned range must not affect its year, energy or peak.
      { minute: 0, shortageW: 20e6 },
      { minute: 5.5 * year, shortageW: 10e6 },
      { minute: 6 * year, shortageW: 0 },
      { minute: 8 * year, shortageW: 2e6 },
      { minute: 8.5 * year, shortageW: 1e6 },
      { minute: 9 * year, shortageW: 30e6 },
    ].map(({ minute, shortageW }) => ({
      ...overviewProjection.forecast[0],
      minute,
      demandW: 40e6,
      supplyW: 40e6 - shortageW,
    }));
    cacheProjection(overviewGame, {
      ...overviewProjection,
      forecast,
      timeline: forecast,
      supplyDemandTimeline: forecast,
      projectionStepMinutes: 60,
    });
    return year;
  }

  it("pans the shortfall year, energy and peak together to the first visible shortage", async () => {
    const year = cacheShortfallForecast();
    render(
      <Insights
        game={overviewGame}
        selectedFacilityId={null}
        facilityDragActive={false}
        savedViewport={{ month: 0, viewport: [5.25 * year, 8.25 * year] }}
      />,
    );
    expect(screen.getByRole("note")).toHaveTextContent(
      "Shortfalls start 2025: ~370MWh unmet · ~10MW peak",
    );

    await user.click(labelledButton("Pan later"));
    expect(screen.getByTestId("supply-demand-chart")).toHaveAttribute(
      "data-domain",
      JSON.stringify([6 * year, 9 * year]),
    );
    const note = screen.getByRole("note");
    expect(note).toHaveTextContent(
      /^Shortfalls start 2028: ~91MWh unmet · ~2MW peak$/,
    );
    expect(note).toHaveAccessibleName(
      "Forecast shortfalls start 2028: about 91MWh of demand unmet, about 2MW peak",
    );
  });

  it("includes a shortage at the left boundary and excludes one at the right boundary", () => {
    const year = cacheShortfallForecast();
    render(
      <Insights
        game={overviewGame}
        selectedFacilityId={null}
        facilityDragActive={false}
        savedViewport={{ month: 0, viewport: [8 * year, 8.5 * year] }}
      />,
    );
    expect(screen.getByRole("note")).toHaveTextContent(
      /^Shortfalls start 2028: ~61MWh unmet · ~2MW peak$/,
    );
  });

  it("reports the viewport and reopens on it after the pane remounts", async () => {
    const game = overviewGame;
    const onViewportChange = jest.fn();
    const view = render(
      <Insights
        game={game}
        selectedFacilityId={null}
        facilityDragActive={false}
        onViewportChange={onViewportChange}
      />,
    );
    await user.click(labelledButton("Zoom in"));
    const saved = onViewportChange.mock.calls.at(-1)[0];
    const zoomed = screen
      .getByTestId("supply-demand-chart")
      .getAttribute("data-domain");
    expect(JSON.stringify(saved.viewport)).toBe(zoomed);
    view.unmount();

    render(
      <Insights
        game={game}
        selectedFacilityId={null}
        facilityDragActive={false}
        savedViewport={saved}
      />,
    );
    expect(screen.getByTestId("supply-demand-chart")).toHaveAttribute(
      "data-domain",
      zoomed!,
    );
  });

  it("follows a month without another Redux save and restores that range after remounting", async () => {
    // React keeps derived state out of the update queue's base state while the component has
    // pending work, so every synchronous render until that work lands derives the month's
    // viewport again. Automatic following needs no Redux update, even with pending work.
    const game = overviewGame;
    const nextMonth = {
      ...game,
      date: {
        ...game.date,
        minute: game.date.minute + MINUTES_PER_MONTH,
        monthsElapsed: game.date.monthsElapsed + 1,
      },
    };
    const insights = React.createRef<Insights>();
    const saves: { viewport: [number, number]; month: number }[] = [];
    let setGame: (game: GameType) => void = () => undefined;
    function Host() {
      const [current, setCurrent] = React.useState(game);
      const [saved, setSaved] = React.useState<(typeof saves)[number]>();
      setGame = setCurrent;
      return (
        <Insights
          ref={insights}
          game={current}
          savedViewport={saved}
          selectedFacilityId={null}
          facilityDragActive={false}
          onViewportChange={(next) => {
            saves.push(next);
            setSaved(next);
          }}
        />
      );
    }
    const view = render(<Host />);
    // The player's edit is saved; following the month can later be derived from that saved month.
    await user.click(labelledButton("Zoom in"));
    const zoomed = saves.at(-1)!;
    saves.length = 0;

    act(() => {
      React.startTransition(() => insights.current!.forceUpdate());
      flushSync(() => setGame(nextMonth));
    });

    const advanced = zoomed.viewport.map(
      (minute) => minute + MINUTES_PER_MONTH,
    );
    expect(saves).toEqual([]);
    expect(screen.getByTestId("supply-demand-chart")).toHaveAttribute(
      "data-domain",
      JSON.stringify(advanced),
    );
    view.unmount();
    const onViewportChange = jest.fn();
    render(
      <Insights
        game={nextMonth}
        savedViewport={zoomed}
        selectedFacilityId={null}
        facilityDragActive={false}
        onViewportChange={onViewportChange}
      />,
    );
    expect(screen.getByTestId("supply-demand-chart")).toHaveAttribute(
      "data-domain",
      JSON.stringify(advanced),
    );
    await user.click(labelledButton("Zoom in"));
    const edited = onViewportChange.mock.calls.at(-1)![0];
    expect(edited.month).toBe(nextMonth.date.monthsElapsed);
    expect(screen.getByTestId("supply-demand-chart")).toHaveAttribute(
      "data-domain",
      JSON.stringify(edited.viewport),
    );
  });

  it("slides both ends of an unanchored viewport as the game advances", async () => {
    const game = overviewGame;
    const view = renderInsights(100, game);
    const supply = screen.getByTestId("supply-demand-chart");
    await user.click(labelledButton("Zoom in"));
    const before = JSON.parse(supply.getAttribute("data-domain") || "[]");

    const nextGame = {
      ...game,
      date: {
        ...game.date,
        minute: game.date.minute + MINUTES_PER_MONTH,
        monthsElapsed: game.date.monthsElapsed + 1,
      },
    };
    view.rerender(
      <Insights
        game={nextGame}
        selectedFacilityId={null}
        facilityDragActive={false}
      />,
    );
    const after = JSON.parse(supply.getAttribute("data-domain") || "[]");

    expect(after).toEqual(
      before.map((minute: number) => minute + MINUTES_PER_MONTH),
    );
  });

  it("keeps tutorial targets visible without duplicating stored layers", () => {
    expect(withRequiredLayers(["profit"], 4)).toEqual([
      "financeDetails",
      "profit",
      "cash",
    ]);
    expect(withRequiredLayers(["cash", "profit", "financeDetails"], 4)).toEqual(
      ["cash", "profit", "financeDetails"],
    );
  });

  it("plots the exchange over the forecast's own time axis, beside the current reading", () => {
    localStorage.setItem("insightsLayers", JSON.stringify(["powerExchange"]));
    cacheProjection(exchangeGame, exchangeProjection);
    renderInsights(100, exchangeGame);

    const exchange = screen.getByRole("region", {
      name: "Agreements evidence",
    });
    // The reading of what is flowing now stays, but is no longer the whole layer
    expect(within(exchange).getByText("Power flowing")).toBeVisible();
    expect(within(exchange).getByText("Available capacity")).toBeVisible();
    const chart = within(exchange).getByRole("img", {
      name: "Agreements inspection",
    });
    expect(chart).toHaveAttribute("data-sync-key", "insights");
    expect(Number(chart.getAttribute("data-points"))).toBeGreaterThan(100);
    expect(Number(chart.getAttribute("data-line-capacity"))).toBeGreaterThan(0);
    // The same viewport the other layers share, and the same marker for where the forecast starts
    const [from, to] = JSON.parse(chart.getAttribute("data-domain")!);
    expect(to).toBeGreaterThan(from);
    expect(chart).toHaveAttribute("data-forecast-start", "0");
  });

  it("expands the power exchange like any other chart, with its help button in the header", async () => {
    localStorage.setItem("insightsLayers", JSON.stringify(["powerExchange"]));
    cacheProjection(exchangeGame, exchangeProjection);
    renderInsights(100, exchangeGame);

    const expand = screen.getByRole("button", {
      name: "Expand Agreements chart",
    });
    act(() => expand.focus());
    fireEvent.click(expand);
    const dialog = screen.getByRole("dialog", { name: "Agreements" });
    expect(
      within(dialog).getByRole("img", { name: "Agreements inspection" }),
    ).toHaveAttribute("data-sync-key", "insights-expanded");
    expect(
      within(dialog).getByRole("button", {
        name: "What is Agreements in Insights?",
      }),
    ).toBeVisible();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(expand).toHaveFocus();
  });

  it("gives the customer chart two significant digits on axes and on inspection", () => {
    localStorage.setItem("insightsLayers", JSON.stringify(["customers"]));
    renderInsights();
    const chart = screen.getByTestId("chartInsightsCustomersPlot");
    expect(chart).toHaveAttribute("data-axis-value", "120k");
    expect(chart).toHaveAttribute("data-inspected-value", "120k");
  });

  it("applies presets and gives every chart the shared cursor key", async () => {
    renderInsights();
    await choosePreset("Profitability");

    expect(
      screen.getByRole("heading", { name: "Profit", level: 3 }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Fuel Prices", level: 3 }),
    ).toBeVisible();
    screen
      .getAllByRole("img")
      .forEach((chart) =>
        expect(chart).toHaveAttribute("data-sync-key", "insights"),
      );
  });

  it("persists edited layer order, saves the preset, and restores its original layers", async () => {
    let view = renderInsights();
    await user.click(labelledButton(/Charts/));
    await user.click(labelledCheckbox("Profit"));
    await user.click(labelledButton("Move Profit up"));

    const layers = [
      "supplyDemand",
      "spareCapacity",
      "cash",
      "profit",
      "emissions",
    ];
    expect(JSON.parse(localStorage.getItem("insightsLayers")!)).toEqual(layers);
    view.unmount();
    view = renderInsights();
    expect(
      screen.getByRole("heading", { name: "Profit", level: 3 }),
    ).toBeVisible();
    expect(presetControl()).toHaveTextContent("OverviewEdited");
    const headings = screen
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent);
    expect(headings.indexOf("Profit")).toBeLessThan(
      headings.indexOf("Emissions (tonnes CO₂e)"),
    );

    await user.click(labelledButton("Preset actions"));
    await user.click(screen.getByRole("menuitem", { name: "Save changes" }));

    const library = JSON.parse(
      localStorage.getItem("insightsPresetLibrary") || "{}",
    );
    expect(library.defaults.overview).toEqual(layers);
    view.unmount();

    renderInsights();
    expect(
      screen.getByRole("heading", { name: "Profit", level: 3 }),
    ).toBeVisible();
    expect(
      screen
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(headings);
    const preset = presetControl();
    expect(preset).toHaveTextContent("Overview");
    expect(preset).not.toHaveTextContent("Edited");
    await user.click(labelledButton("Preset actions"));
    await user.click(
      screen.getByRole("menuitem", { name: "Reset to default" }),
    );
    await user.click(screen.getByRole("button", { name: "Restore" }));

    expect(
      screen.queryByRole("heading", { name: "Profit", level: 3 }),
    ).toBeNull();
    const restoredLibrary = JSON.parse(
      localStorage.getItem("insightsPresetLibrary") || "{}",
    );
    expect(restoredLibrary.defaults.overview).toBeUndefined();
  });

  it("resets unsaved changes to a standard preset", async () => {
    renderInsights();
    await user.click(labelledButton(/Charts/));
    await user.click(labelledCheckbox("Profit"));
    await user.click(labelledButton("Preset actions"));
    await user.click(
      screen.getByRole("menuitem", { name: "Reset to default" }),
    );
    await user.click(screen.getByRole("button", { name: "Restore" }));
    expect(
      screen.queryByRole("heading", { name: "Profit", level: 3 }),
    ).toBeNull();
    await user.click(labelledButton("Preset actions"));
    expect(
      screen.getByRole("menuitem", { name: "Save changes" }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("only groups the preset choices when custom presets exist", async () => {
    const view = renderInsights();
    await user.click(presetControl());
    expect(screen.queryByText("Default presets")).toBeNull();
    expect(screen.queryByText("Your presets")).toBeNull();
    expect(screen.queryByRole("option", { name: "Unsaved view" })).toBeNull();
    await user.keyboard("{Escape}");
    view.unmount();

    storeCustomPreset("Peak watch");
    renderInsights();
    await user.click(presetControl());
    expect(screen.getByText("Default presets")).toBeVisible();
    expect(screen.getByText("Your presets", { exact: true })).toBeVisible();
    expect(screen.getByRole("option", { name: "Peak watch" })).toBeVisible();
    expect(screen.queryByRole("option", { name: "Unsaved view" })).toBeNull();
  });

  it("creates and updates a named preset", async () => {
    renderInsights();
    await user.click(labelledButton("Preset actions"));
    await user.click(screen.getByRole("menuitem", { name: "Save as new" }));
    await user.type(
      screen.getByRole("textbox", { name: "Preset name" }),
      "Peak watch",
    );
    await user.click(screen.getByRole("button", { name: "Save preset" }));

    const preset = presetControl();
    expect(preset).toHaveTextContent("Peak watch");

    await user.click(labelledButton(/Charts/));
    await user.click(labelledCheckbox("Profit"));
    expect(preset).toHaveTextContent("Peak watchEdited");
    await user.click(preset);
    expect(screen.getByRole("option", { name: "Peak watch" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.queryByRole("option", { name: "Unsaved view" })).toBeNull();
    await user.keyboard("{Escape}");
    await user.click(labelledButton("Preset actions"));
    await user.click(screen.getByRole("menuitem", { name: "Save changes" }));
    const library = JSON.parse(
      localStorage.getItem("insightsPresetLibrary") || "{}",
    );
    expect(library.custom[0]).toMatchObject({
      name: "Peak watch",
      layers: expect.arrayContaining(["profit"]),
    });
  });

  it("renames a saved preset across mounts and deletes it", async () => {
    storeCustomPreset("Peak watch");
    const view = renderInsights();

    await user.click(labelledButton("Preset actions"));
    await user.click(screen.getByRole("menuitem", { name: /Rename/ }));
    const name = screen.getByRole("textbox", { name: "Preset name" });
    await user.clear(name);
    await user.type(name, "Morning peak");
    await user.click(screen.getByRole("button", { name: "Rename" }));
    expect(presetControl()).toHaveTextContent("Morning peak");

    view.unmount();
    renderInsights();
    const preset = presetControl();
    expect(preset).toHaveTextContent("Morning peak");
    await user.click(labelledButton("Preset actions"));
    await user.click(screen.getByRole("menuitem", { name: /Delete custom/ }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(presetControl()).toHaveTextContent("Unsaved view");
    const library = JSON.parse(
      localStorage.getItem("insightsPresetLibrary") || "{}",
    );
    expect(library.custom).toEqual([]);
  });

  it("caps the custom preset library at ten entries", async () => {
    localStorage.setItem(
      "insightsPresetLibrary",
      JSON.stringify({
        defaults: {},
        custom: Array.from(
          { length: MAX_CUSTOM_INSIGHT_PRESETS },
          (_, index) => ({
            id: String(index + 1),
            name: `Preset ${index + 1}`,
            layers: ["supplyDemand"],
          }),
        ),
      }),
    );
    renderInsights();

    await user.click(labelledButton("Preset actions"));
    expect(
      screen.getByRole("menuitem", { name: "Save as new" }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("combines recorded monthly data with the continuous forecast", async () => {
    localStorage.setItem(
      "insightsLayers",
      JSON.stringify(["supplyDemand", "profit", "fuelPrices"]),
    );
    const game = gameWithHistory();
    renderInsights(100, game);

    await user.click(labelledButton("Zoom in"));
    await user.click(labelledButton("Fit full timeline"));

    expect(
      screen.queryByRole("region", { name: "Electricity pricing" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Supply & Demand", level: 3 }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Profit", level: 3 }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Fuel Prices", level: 3 }),
    ).toBeVisible();
    const profit = screen.getByTestId("chartInsightsProfitPlot");
    expect(profit).toHaveAttribute("data-history-points", "3");
    expect(
      Number(profit.getAttribute("data-projected-points")),
    ).toBeGreaterThan(0);
    expect(profit).toHaveAttribute(
      "data-domain",
      JSON.stringify([0, getScenario(100)!.durationMonths * MINUTES_PER_MONTH]),
    );
    expect(
      Number(
        screen.getByTestId("supply-demand-chart").getAttribute("data-points"),
      ),
    ).toBeGreaterThan(3);

    await user.click(labelledButton(/Charts/));
    expect(labelledCheckbox("Fuel Prices")).toBeEnabled();
    expect(labelledCheckbox("Profit")).toBeEnabled();
  });

  it("moves the live marker without rebuilding the forecast on an intra-month tick", () => {
    localStorage.setItem("insightsLayers", JSON.stringify(["supplyDemand"]));
    const nextMinute = overviewGame.date.minute + 15;
    const store = configureStore({
      reducer: {
        card: cardReducer,
        ui: uiReducer,
        game: (game: GameType = overviewGame, action: { type: string }) =>
          action.type === "advance"
            ? { ...game, date: { ...game.date, minute: nextMinute } }
            : game,
      },
    });
    renderUI(
      <Provider store={store}>
        <InsightsContainer />
      </Provider>,
    );
    const marker = screen.getByTestId("marker-minute");
    expect(marker).toHaveTextContent(String(overviewGame.date.minute));
    const paints = mockSupplyDemandPaints;
    act(() => {
      store.dispatch({ type: "advance" });
    });
    expect(marker).toHaveTextContent(String(nextMinute));
    expect(mockSupplyDemandPaints).toBe(paints);
  });

  it("defers chart projection updates until a facility drag ends", () => {
    const game = createGame({ scenarioId: 100 });
    const props: React.ComponentProps<typeof Insights> = {
      game,
      selectedFacilityId: null,
      facilityDragActive: false,
    };
    mockSupplyDemandPaints = 0;
    const view = render(<Insights {...props} />);
    const chartCountBeforeDrag = mockSupplyDemandPaints;
    const nextGame = {
      ...game,
      date: { ...game.date, monthsElapsed: game.date.monthsElapsed + 1 },
    };

    view.rerender(
      <Insights {...props} game={nextGame} facilityDragActive={true} />,
    );
    expect(mockSupplyDemandPaints).toBe(chartCountBeforeDrag);

    view.rerender(
      <Insights {...props} game={nextGame} facilityDragActive={false} />,
    );
    expect(mockSupplyDemandPaints).toBeGreaterThan(chartCountBeforeDrag);
  });

  it("refreshes a visible power exchange on ticks and speed changes", () => {
    localStorage.setItem("insightsLayers", JSON.stringify(["powerExchange"]));
    const game = cloneDeep(
      gameReducer(
        createGame({ scenarioId: 100, seed: 61 }),
        buildTransmissionLine({
          corridorId: "california-north",
          financed: true,
        }),
      ),
    );
    game.transmission!.lines[0].yearsToBuildLeft = 0;
    const props: React.ComponentProps<typeof Insights> = {
      game,
      selectedFacilityId: null,
      facilityDragActive: false,
    };
    const ref = React.createRef<Insights>();
    render(<Insights {...props} ref={ref} />);

    expect(
      ref.current!.shouldComponentUpdate(
        {
          ...props,
          game: {
            ...game,
            speed: game.speed === "PAUSED" ? "NORMAL" : "PAUSED",
          },
        },
        ref.current!.state,
      ),
    ).toBe(true);
    expect(
      ref.current!.shouldComponentUpdate(
        {
          ...props,
          game: {
            ...game,
            date: { ...game.date, minute: game.date.minute + 600 },
          },
        },
        ref.current!.state,
      ),
    ).toBe(true);
  });

  it("does not offer the power-exchange layer for an explicitly islanded grid", async () => {
    const game = cloneDeep(
      gameReducer(
        createGame({ scenarioId: 100, seed: 61 }),
        buildTransmissionLine({
          corridorId: "california-north",
          financed: true,
        }),
      ),
    );
    game.transmission!.lines[0].yearsToBuildLeft = 0;
    game.location = { ...game.location, id: "HNL", name: "Honolulu, HI" };

    renderInsights(100, game);
    await user.click(labelledButton(/Charts/));

    expect(screen.queryByRole("checkbox", { name: "Agreements" })).toBeNull();
    expect(
      screen.queryByRole("heading", { name: "Agreements", level: 3 }),
    ).toBeNull();
  });
});

function gameWithOpenIntertie(): GameType {
  const game = cloneDeep(
    gameReducer(
      createGame({ scenarioId: 100, seed: 61 }),
      buildTransmissionLine({
        corridorId: "california-north",
        financed: true,
      }),
    ),
  );
  game.transmission!.lines[0].yearsToBuildLeft = 0;
  return game;
}

// Label queries avoid repeatedly computing every MUI checkbox's accessible name.
// Check accessibility explicitly so a hidden labelled input still fails the contract.
function labelledCheckbox(label: string, scope?: HTMLElement): HTMLElement {
  const checkbox = (scope ? within(scope) : screen).getByLabelText(label, {
    selector: 'input[type="checkbox"]',
  });
  expect(checkbox).toHaveRole("checkbox");
  expect(checkbox).toHaveAccessibleName(label);
  expect(isInaccessible(checkbox)).toBe(false);
  return checkbox;
}

function labelledButton(
  label: string | RegExp,
  scope?: HTMLElement,
): HTMLElement {
  const button = scope
    ? within(scope).getByLabelText(label, { selector: "button" })
    : screen.getByLabelText(label, { selector: "button" });
  expect(button).toHaveRole("button");
  expect(button).toHaveAccessibleName(label);
  expect(button).toBeVisible();
  expect(isInaccessible(button)).toBe(false);
  return button;
}

it("does not relabel cached simulated samples as recorded history as time advances", () => {
  localStorage.clear();
  localStorage.setItem("insightsLayers", JSON.stringify(["supplyDemand"]));
  const game = createGame({ scenarioId: 100 });
  const props = {
    game,
    selectedFacilityId: null,
    facilityDragActive: false,
  };
  const { rerender } = render(<Insights {...props} />);
  expect(screen.getByTestId("supply-demand-chart")).toHaveAttribute(
    "data-forecast-start",
    "0",
  );
  rerender(
    <Insights
      {...props}
      game={{ ...game, date: { ...game.date, minute: 120 } }}
      selectedFacilityId={game.facilities[0].id}
    />,
  );
  expect(screen.getByTestId("supply-demand-chart")).toHaveAttribute(
    "data-forecast-start",
    "0",
  );
});

it("binds finance table and chart metadata to the game's local currency", async () => {
  localStorage.setItem(
    "insightsLayers",
    JSON.stringify(["cash", "financeDetails"]),
  );
  const base = createGame({ scenarioId: 100 });
  const game = { ...base, location: { ...base.location, country: "France" } };
  const currency = currencyForLocation(game.location, game.startingYear);
  renderInsights(100, game);
  const chart = screen.getByTestId("chartInsightsCashPlot");
  expect(chart).toHaveAttribute(
    "data-inspected-value",
    formatSummaryMoney(123456, currency),
  );
  expect(chart).toHaveAttribute(
    "data-projected-value",
    formatForecastMoney(123456, currency),
  );
  const comparison = screen.getByRole("table", {
    name: "Yearly profit comparison",
  });
  const revenue = within(comparison).getByRole("row", { name: /^Revenue/ });
  const thisYear = within(revenue).getAllByRole("cell")[1];
  expect(thisYear).toHaveTextContent("€");
  expect(thisYear).not.toHaveTextContent("$");
});

it("shows cash running out in the same month as the header after a balance change", () => {
  localStorage.setItem("insightsLayers", JSON.stringify(["cash"]));
  const game = createGame({ scenarioId: 111, seed: 7 });
  game.dollarsPerkWh = 0;
  game.rateFollowsInflation = false;
  game.timeline = GameModule.generateNewTimeline(
    game,
    5_000_000,
    game.timeline[0].customers,
  );
  const props = { game, selectedFacilityId: null, facilityDragActive: false };
  const { rerender } = render(<Insights {...props} />);
  const cash = screen.getByTestId("chartInsightsCashPlot");
  const runway = (state: GameType) =>
    cashRunwayMonths(state, undefined, "top-bar")!;
  const normal = runway(game);
  const chartMonth = (months: number) =>
    String(game.startingYear * 12 + months);
  expect(cash).toHaveAttribute(
    "data-first-negative-projected-month",
    chartMonth(normal),
  );

  const afterExpense = createNextState(game, (draft) => {
    for (const tick of draft.timeline) tick.cash -= 2_000_000;
  });
  expect(projectionSignature(afterExpense)).toBe(projectionSignature(game));
  expect(runway(afterExpense)).toBeLessThan(normal);
  rerender(<Insights {...props} game={afterExpense} />);
  expect(cash).toHaveAttribute(
    "data-first-negative-projected-month",
    chartMonth(runway(afterExpense)),
  );
  localStorage.clear();
});

it.each(["evidence", "tutorial"] as const)(
  "refreshes low-cash advice through the connected %s Finance layer",
  (route) => {
    jest.useFakeTimers();
    localStorage.clear();
    localStorage.setItem("insightsLayers", JSON.stringify(["cash"]));
    const game = createGame({
      scenarioId: route === "tutorial" ? 4 : 100,
      seed: 123,
    });
    currentTick(game)!.cash = 1000;
    const store = configureStore({
      reducer: { card: cardReducer, game: gameReducer, ui: uiReducer },
      preloadedState: { game },
    });
    store.dispatch(navigate("INSIGHTS"));
    if (route === "evidence") store.dispatch(requestEvidence("finances"));
    const closing = jest
      .spyOn(Outlook, "computeOutlook")
      .mockImplementation((_kind, state) => currentTick(state)!.cash - 500);
    const view = renderUI(
      <Provider store={store}>
        <InsightsContainer />
      </Provider>,
    );
    try {
      act(() => jest.runAllTimers());
      expect(screen.getByRole("region", { name: "Cash buffer" })).toBeVisible();
      expect(JSON.parse(localStorage.getItem("insightsLayers")!)).not.toContain(
        "financeDetails",
      );
      const before = store.getState().game;
      const timeline = before.timeline.map((tick, index) =>
        index === 0 ? { ...tick, cash: 1 } : tick,
      );
      act(() => {
        store.dispatch(GameModule.delta({ timeline }));
      });
      const after = store.getState().game;
      expect(currentTick(after)!.cash).toBe(1);
      expect(projectionSignature(after)).toBe(projectionSignature(before));
      expect(screen.queryByRole("region", { name: "Cash buffer" })).toBeNull();
      act(() => jest.runAllTimers());
      expect(closing).toHaveBeenCalledWith("financeClosingCash", after);
    } finally {
      view.unmount();
      closing.mockRestore();
      localStorage.clear();
    }
  },
);
