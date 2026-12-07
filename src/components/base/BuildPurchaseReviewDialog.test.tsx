import { act, render, screen } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import type uPlot from "uplot";
import { GENERATORS } from "../../data/Facilities";
import { MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { createGame } from "../../testing/Simulator";
import type { GameType, TerritoryId, TerritoryTileId } from "../../Types";
import { availableTerritoryTiles } from "../../helpers/TerritoryTiles";
import BuildPurchaseReviewDialog from "./BuildPurchaseReviewDialog";
import { signature } from "./DeferredProjection";
import {
  computeOutlook,
  BuildImpactForecast,
  OutlookReply,
  OutlookRequest,
} from "./OutlookForecast";
import UPlotChart, { UPlotChartProps } from "./UPlotChart";

jest.mock("./UPlotChart", () => jest.fn(() => null));

const originalWorker = global.Worker;
let factory: jest.SpyInstance;
interface StubWorker {
  postMessage: jest.Mock<void, [OutlookRequest]>;
  terminate: jest.Mock;
  onmessage?: (event: { data: OutlookReply }) => void;
}
let workers: StubWorker[];

function fixture(territoryNetwork = false) {
  const game = createGame({
    scenarioId: territoryNetwork ? 116 : 100,
    seed: 12345,
  });
  if (territoryNetwork) {
    game.territoryNetwork = {
      version: 3,
      tilePurchases: Array.from({ length: 7 }, (_, i) => ({
        tileId: `green-uplands:site-${i}` as const,
        minute: 0,
        price: 3e6,
      })),
    };
  }
  const facility = GENERATORS(game, 50e6, [], []).find(
    (quote) =>
      quote.name === (territoryNetwork ? "Wind" : "Natural Gas Peaker"),
  )!;
  const store = configureStore({ reducer: { game: () => game } });
  const review = (
    state: GameType,
    territoryId?: TerritoryId,
    tileId?: TerritoryTileId,
  ) => (
    <Provider store={store}>
      <BuildPurchaseReviewDialog
        open
        title="Build peaker?"
        game={state}
        facility={facility}
        territoryId={territoryId}
        tileId={tileId}
        cash={1e12}
        buildCost={facility.buildCost}
        interestRate={0.05}
        upkeepPerMonth={facility.annualOperatingCost / 12}
        onClose={jest.fn()}
        onPurchase={jest.fn()}
      />
    </Provider>
  );
  return { game, facility, review };
}

const flush = () => act(() => jest.advanceTimersByTime(100));
const monthlyChart = () =>
  jest
    .mocked(UPlotChart)
    .mock.calls.findLast(([props]) =>
      props.ariaLabel?.startsWith("Estimated monthly"),
    )![0];
const chartState = () => monthlyChart().state;
function reply(index: number) {
  const worker = workers[index];
  const { requestId, game, facility, territoryId, tileId } =
    worker.postMessage.mock.calls[0][0];
  const result = computeOutlook(
    "buildImpact",
    game,
    facility,
    territoryId,
    tileId,
  )!;
  act(() => worker.onmessage?.({ data: { requestId, result } }));
  return result;
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.mocked(UPlotChart).mockClear();
  global.Worker = jest.fn() as unknown as typeof Worker;
  workers = [];
  factory = jest
    .spyOn(jest.requireMock("./OutlookWorkerClient"), "createOutlookWorker")
    .mockImplementation(() => {
      const worker = { postMessage: jest.fn(), terminate: jest.fn() };
      workers.push(worker);
      return worker;
    });
});

afterEach(() => {
  factory.mockRestore();
  global.Worker = originalWorker;
  jest.useRealTimers();
});

it.each([0, 0.5])(
  "ends the chart at its last monthly value when opening %s months into August",
  (offset) => {
    const { game, review } = fixture();
    render(review(game));
    flush();
    const months =
      offset === 0
        ? Array.from({ length: 12 }, (_, index) => index)
        : [0, ...Array.from({ length: 12 }, (_, index) => index + 0.5)];
    const forecast: BuildImpactForecast = {
      months,
      estimatedHistory: false,
      before: {
        startMinute: (7 + offset - 12) * MINUTES_PER_MONTH,
        monthlyMarginW: months.map(() => 10e6),
        unservedWh: 0,
        averageDayW: [],
        averageDayByMonthW: [],
      },
      after: {
        startMinute: (7 + offset) * MINUTES_PER_MONTH,
        monthlyMarginW: months.map(() => 20e6),
        unservedWh: 0,
        averageDayW: [],
        averageDayByMonthW: [],
      },
    };
    const { requestId } = workers[0].postMessage.mock.calls[0][0];
    act(() =>
      workers[0].onmessage?.({ data: { requestId, result: forecast } }),
    );
    const chart = monthlyChart() as UPlotChartProps<BuildImpactForecast>;
    const options = chart.buildOptions({ getState: () => forecast, scale: 1 });
    const plot = {} as uPlot;
    const range = options.scales!.x!.range;
    expect(
      typeof range === "function"
        ? range(plot, months[0], months.at(-1)!, "x")
        : range,
    ).toEqual([months[0], months.at(-1)]);
    const axis = options.axes![0];
    const splits = axis.splits;
    const ticks =
      typeof splits === "function" ? splits(plot, 0, 0, 12, 1, 50) : splits!;
    expect(ticks[0]).toBe(months[0]);
    expect(ticks.at(-1)).toBe(months.at(-1));
    expect(ticks.every((tick) => months.includes(tick))).toBe(true);
    const values = axis.values as uPlot.Axis.DynamicValues;
    const labels = values(plot, ticks, 0, 50, 1);
    expect(labels[0]).toBe("Aug");
    expect(labels.at(-1)).toBe(offset === 0 ? "Jul" : "Aug");
    const tooltip = chart.tooltip!(months.length - 1, forecast);
    expect(tooltip).toContain(`${labels.at(-1)} ${game.startingYear}`);
  },
);

it("replaces an imported run's estimate even when its projection signature matches", () => {
  const { game, review } = fixture();
  const view = render(review(game));
  flush();
  const initial = reply(0);
  expect(chartState()).toEqual(initial);

  const ticking = {
    ...game,
    date: { ...game.date, minute: game.date.minute + 15 },
  };
  expect(signature(ticking)).toBe(signature(game));
  view.rerender(review(ticking));
  flush();
  expect(factory).toHaveBeenCalledTimes(1);
  expect(chartState()).toEqual(initial);

  const imported = createGame({ scenarioId: 100, seed: 12345 });
  imported.timeline.forEach((tick) => {
    tick.customers *= 3;
    tick.cash += 1e9;
  });
  expect(signature(imported)).toBe(signature(game));
  expect(imported.runIdentity).not.toBe(game.runIdentity);
  view.rerender(review(imported));
  expect(screen.getByRole("status")).toHaveTextContent(
    "Estimating grid impact",
  );
  expect(
    screen.getByRole("region", { name: "Expected impact" }),
  ).toHaveTextContent("Estimating…");
  flush();
  expect(factory).toHaveBeenCalledTimes(2);
  expect(workers[0].terminate).toHaveBeenCalledTimes(1);
  expect(workers[1].postMessage.mock.calls[0][0].game.timeline).toBe(
    imported.timeline,
  );
  reply(0);
  expect(screen.getByRole("status")).toHaveTextContent(
    "Estimating grid impact",
  );
  const refreshed = reply(1);
  expect(refreshed).not.toEqual(initial);
  expect(chartState()).toEqual(refreshed);
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

it.each(["unavailable", "blocked"])(
  "shows the synchronous forecast when worker startup is %s",
  (failure) => {
    const { game, facility, review } = fixture(true);
    const tile = availableTerritoryTiles(game, facility, "green-uplands")[1];
    const expected = computeOutlook(
      "buildImpact",
      game,
      facility,
      "green-uplands",
      tile.id,
    )!;
    if (failure === "unavailable") {
      global.Worker = undefined as unknown as typeof Worker;
      factory.mockImplementation(() => new Worker(""));
    } else {
      factory.mockImplementation(() => {
        throw new Error("worker blocked");
      });
    }
    render(review(game, "green-uplands", tile.id));
    expect(screen.getByRole("status")).toHaveTextContent(
      "Estimating grid impact",
    );
    flush();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(chartState()).toEqual(expected);
    const facts = screen.getByRole("region", { name: "Expected impact" });
    expect(facts).toHaveTextContent("Lowest supply margin");
    expect(facts).not.toHaveTextContent("Estimating…");
  },
);

it("refreshes the same quote when its build destination changes and ignores the previous reply", () => {
  const { game, facility, review } = fixture(true);
  const view = render(review(game, "champlain"));
  flush();
  const initial = reply(0);
  expect(chartState()).toEqual(initial);
  expect(workers[0].postMessage.mock.calls[0][0].territoryId).toBe("champlain");

  view.rerender(review(game, "green-uplands"));
  expect(screen.getByRole("status")).toHaveTextContent(
    "Estimating grid impact",
  );
  flush();
  expect(factory).toHaveBeenCalledTimes(2);
  expect(workers[0].terminate).toHaveBeenCalledTimes(1);
  expect(workers[1].postMessage.mock.calls[0][0].territoryId).toBe(
    "green-uplands",
  );
  reply(0);
  expect(screen.getByRole("status")).toBeInTheDocument();
  const refreshed = reply(1);
  expect(refreshed).toEqual(
    computeOutlook("buildImpact", game, facility, "green-uplands"),
  );
  expect(chartState()).toEqual(refreshed);
});

it("refreshes a forecast when only the selected physical tile changes", () => {
  const { game, facility, review } = fixture(true);
  const [first, second] = availableTerritoryTiles(game, facility, "champlain");
  expect(first).toBeDefined();
  expect(second).toBeDefined();
  const view = render(review(game, "champlain", first.id));
  flush();
  reply(0);
  expect(workers[0].postMessage.mock.calls[0][0].tileId).toBe(first.id);

  view.rerender(review(game, "champlain", second.id));
  expect(screen.getByRole("status")).toHaveTextContent(
    "Estimating grid impact",
  );
  flush();
  expect(factory).toHaveBeenCalledTimes(2);
  expect(workers[0].terminate).toHaveBeenCalledTimes(1);
  expect(workers[1].postMessage.mock.calls[0][0].tileId).toBe(second.id);
  reply(0);
  expect(screen.getByRole("status")).toBeInTheDocument();
  const refreshed = reply(1);
  expect(refreshed).toEqual(
    computeOutlook("buildImpact", game, facility, "champlain", second.id),
  );
  expect(chartState()).toEqual(refreshed);
});
