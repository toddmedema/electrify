import {
  regionalMapViews,
  regionalProjectSites,
} from "../../helpers/RegionalMap";
import {
  projectReview,
  projectSiteQuote,
  selectProject,
} from "../../helpers/ProjectBuild";
import { withResilienceOptions } from "../../helpers/Hazards";
import { currentTick } from "../../helpers/GameSelectors";
import ProjectFundingForecast from "./ProjectFundingForecast";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { GENERATORS } from "../../data/Facilities";
import { MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { createGame } from "../../testing/Simulator";
import {
  computeOutlook,
  OutlookRequest,
  OutlookReply,
} from "./OutlookForecast";
import ProjectImpact from "./ProjectImpact";

interface StubWorker {
  postMessage: jest.Mock<void, [OutlookRequest]>;
  terminate: jest.Mock;
  onmessage?: (event: { data: OutlookReply }) => void;
}
const workers: StubWorker[] = [];
const flush = () => act(() => jest.advanceTimersByTime(100));
beforeEach(() => {
  jest.useFakeTimers();
  workers.length = 0;
  jest
    .spyOn(jest.requireMock("./OutlookWorkerClient"), "createOutlookWorker")
    .mockImplementation(() => {
      const worker = { postMessage: jest.fn(), terminate: jest.fn() };
      workers.push(worker);
      return worker;
    });
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it("keeps the chart but clears stale payment figures while updating", () => {
  const game = createGame({ scenarioId: 100, seed: 12345 });
  const facility = GENERATORS(game, 50e6, [], []).find(
    (f) => f.name === "Natural Gas Peaker",
  )!;
  const view = (financed: boolean, state = game) => (
    <ProjectImpact game={state} facility={facility} financed={financed} />
  );
  const { rerender } = render(view(false));
  flush();
  const { requestId, comparison } = workers[0].postMessage.mock.calls[0][0];
  expect(comparison).toEqual({ financed: false });
  const baseline = {
    demandW: [30e6, 40e6],
    reachableSupplyW: [20e6, 30e6],
    minimumMarginW: -10e6,
    unservedWh: 1e9,
    closingCash: 3e6,
  };
  const result = {
    baseline,
    proposed: { ...baseline, closingCash: 1e6 },
    month: 1,
    commissionedMinute: MINUTES_PER_MONTH,
    financed: false,
  };
  const deliver = () =>
    act(() => workers[0].onmessage?.({ data: { requestId, result } }));
  deliver();
  const chart = screen.getByRole("img", {
    name: /Estimated supply and demand/,
  });
  expect(screen.getByText("Demand")).toBeVisible();
  const table = screen.getByRole("table", {
    name: /Feb 2020 forecast · Cash purchase/,
  });
  expect(
    within(table)
      .getAllByRole("rowheader")
      .map((row) => row.textContent),
  ).toEqual(["Lowest reserve", "Unserved energy"]);
  const gridValues = (grid: HTMLElement) =>
    within(grid)
      .getAllByRole("cell", { hidden: true })
      .map((cell) => cell.textContent);
  expect(gridValues(table)).toEqual(["-10MW", "-10MW", "1GWh", "1GWh"]);
  expect(screen.queryByText(/Estimated from|Supply includes/)).toBeNull();
  const summary = screen.getByText("Month-end cash");
  expect(screen.queryByText(/\$3M/)).not.toBeVisible();
  fireEvent.click(summary);
  expect(screen.getByText(/\$3M/)).toBeVisible();
  expect(screen.getByText(/\$1M/)).toBeVisible();
  rerender(view(true));
  expect(chart).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent(/Updating/);
  expect(screen.queryByText(/\$1M/)).toBeNull();
  expect(table).not.toBeInTheDocument();
  const pending = screen.getByRole("table", { hidden: true });
  expect(gridValues(pending)).toEqual(["—", "—", "—", "—"]);
  flush();
  deliver();
  expect(screen.queryByRole("table")).toBeNull();
  const latest = workers[1].postMessage.mock.calls[0][0];
  expect(latest.comparison).toEqual({ financed: true });
  act(() =>
    workers[1].onmessage?.({
      data: { requestId: latest.requestId, error: true },
    }),
  );
  expect(screen.getByRole("status")).toHaveTextContent(/unavailable/);
  rerender(view(true, { ...game, interestRate: game.interestRate + 0.01 }));
  expect(screen.getByRole("status")).toHaveTextContent(
    "Estimating this choice",
  );
});

it("compares the first full operating month with the chosen financing in the worker", () => {
  const game = createGame({ scenarioId: 100, seed: 12345 });
  const facility = GENERATORS(game, 50e6, [], []).find(
    (f) => f.name === "Natural Gas Peaker",
  )!;
  const compare = (financed: boolean) =>
    computeOutlook(
      "buildComparison",
      game,
      facility,
      undefined,
      undefined,
      undefined,
      { financed },
    )!;
  const cash = compare(false);
  const loan = compare(true);
  expect(loan.month).toEqual(
    Math.ceil(loan.commissionedMinute / MINUTES_PER_MONTH),
  );
  expect(loan.baseline).toEqual(cash.baseline);
  expect(loan.proposed.closingCash).not.toEqual(cash.proposed.closingCash);
});

it("refreshes live cash for a different site but skips ordinary ticks", () => {
  const game = createGame({ scenarioId: 116, seed: 188, difficulty: "Intern" });
  game.speed = "NORMAL";
  currentTick(game)!.cash = 30e6;
  const facility = GENERATORS(game, 20e6, [], []).find(
    (f) => f.name === "Wind",
  )!;
  const view = (second: boolean, cash: number) => (
    <ProjectFundingForecast
      game={{
        ...game,
        timeline: game.timeline.map((t) =>
          t.minute === game.date.minute ? { ...t, cash } : t,
        ),
      }}
      facility={facility}
      tileId={second ? "frontier:0:-2" : "frontier:2:-1"}
      cash={cash}
      cashDue={second ? 40e6 : 20e6}
      liveCash={false}
    />
  );
  const { rerender } = render(view(false, 30e6));
  flush();
  rerender(view(false, 50e6));
  flush();
  expect(workers).toHaveLength(1);
  rerender(view(true, 50e6));
  flush();
  const request = workers[1].postMessage.mock.calls[0][0];
  expect(request.tileId).toBe("frontier:0:-2");
  expect(currentTick(request.game)!.cash).toBe(50e6);
});

it("uses earned cash when adding trackers at the same site", () => {
  const game = createGame({ scenarioId: 108, seed: 188, difficulty: "Intern" });
  game.speed = "NORMAL";
  const solar = GENERATORS(game, 20e6, [], []).find((f) => f.name === "Solar")!;
  const tileId = regionalProjectSites(
    regionalMapViews(game),
    selectProject(solar),
  )[0].id;
  const quote = (solarTrackers: boolean) => {
    const selection = selectProject(
      withResilienceOptions(solar, game, { solarTrackers }),
    );
    const site = projectSiteQuote(game, selection, tileId);
    if (!site.facility) throw new Error(site.reason);
    return {
      facility: site.facility,
      cashDue: projectReview(game, site, false).required,
      loanDue: projectReview(game, site, true).required,
    };
  };
  const plain = quote(false);
  const upgraded = quote(true);
  expect(upgraded.cashDue).toBeGreaterThan(plain.cashDue);
  const view = (trackers: boolean, cash: number) => (
    <ProjectFundingForecast
      game={{
        ...game,
        timeline: game.timeline.map((t) =>
          t.minute === game.date.minute ? { ...t, cash } : t,
        ),
      }}
      {...quote(trackers)}
      tileId={tileId}
      cash={cash}
      liveCash={false}
    />
  );
  const { rerender } = render(view(false, plain.cashDue));
  flush();
  rerender(view(false, upgraded.cashDue));
  flush();
  expect(workers).toHaveLength(1);
  rerender(view(true, upgraded.cashDue));
  flush();
  const request = workers[1].postMessage.mock.calls[0][0];
  expect(currentTick(request.game)!.cash).toBe(upgraded.cashDue);
  expect(
    computeOutlook(
      "buildComparison",
      request.game,
      request.facility,
      request.territoryId,
      request.tileId,
      undefined,
      request.comparison,
    ),
  ).toBeDefined();
});
