import { act, render, screen, within } from "@testing-library/react";
import cloneDeep from "lodash.clonedeep";
import {
  lowCashRateQuote,
  LOW_CASH_THRESHOLD,
} from "../../helpers/LowCashRate";
import { selectProjection } from "../../helpers/Projection";
import gameReducer, {
  delta,
  forecastMonthClosingCashAtCustomerRate,
  tickState,
  tickStatePhases,
} from "../../reducers/Game";
import * as Outlook from "../base/OutlookForecast";
import { MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { packProjection, projectionDecoder } from "../base/ProjectionTransport";
import { LOCATIONS, TICK_MINUTES } from "../../Constants";
import { EMPTY_HISTORY } from "../../helpers/DateTime";
import { formatForecastMoney } from "../../helpers/Format";
import { currentTick } from "../../helpers/GameSelectors";
import { createGame } from "../../testing/Simulator";
import type { GameType, MonthlyHistoryType } from "../../Types";
import InsightsFinances from "./InsightsFinances";

function row(year: number, month: number, revenue: number): MonthlyHistoryType {
  return { ...EMPTY_HISTORY, year, month, revenue, deliveredWhByFuel: {} };
}

function game(
  year: number,
  monthNumber: number,
  history: MonthlyHistoryType[],
): GameType {
  const base = createGame({ scenarioId: 111 });
  return {
    ...base,
    location: LOCATIONS.SF,
    startingYear: year,
    date: { ...base.date, year, monthNumber },
    monthlyHistory: history,
    facilities: [],
  };
}

function column(name: RegExp) {
  return within(
    screen.getByRole("table", { name: "Yearly profit comparison" }),
  ).getByRole("columnheader", { name });
}

describe("InsightsFinances", () => {
  it("only shows a current forecast for the pinned month", () => {
    const pane = (projectionCurrent: boolean) => (
      <InsightsFinances
        game={game(2019, 6, [row(2019, 6, 1000000)])}
        selectedFacilityId={null}
        planningMonth={6}
        projected={[row(2019, 7, 2e6)]}
        projectionCurrent={projectionCurrent}
      />
    );
    const view = render(pane(true));
    expect(
      screen.getByRole("region", { name: "Pinned month finances" }),
    ).toHaveTextContent(/Jul.*2019.*Forecast/);
    view.rerender(pane(false));
    expect(
      screen.getByRole("region", { name: "Pinned month finances" }),
    ).toHaveTextContent(/Jul.*2019.*Updating/);
    view.rerender(pane(true));
    expect(
      screen.getByRole("region", { name: "Pinned month finances" }),
    ).toHaveTextContent(/Jul.*2019.*Forecast/);
  });
  it("names a partial year and does not add a recorded month twice", () => {
    render(
      <InsightsFinances
        game={game(2019, 6, [row(2019, 6, 1_000_000)])}
        projected={[row(2019, 6, 9_000_000), row(2019, 7, 1_000_000)]}
        selectedFacilityId={null}
      />,
    );

    const lastYear = column(/2018/);
    const thisYear = column(/2019/);
    expect(lastYear).toHaveTextContent("2018");
    expect(lastYear).not.toHaveTextContent("Jan");
    expect(thisYear).toHaveTextContent("2019");
    expect(thisYear).toHaveTextContent("Jun–Jul");
    expect(thisYear).not.toHaveTextContent("T");
    expect(thisYear).toHaveTextContent("Forecast");
    expect(lastYear).not.toHaveTextContent("Forecast");

    const revenue = screen.getByRole("row", { name: /^Revenue/ });
    const [, total] = within(revenue).getAllByRole("cell");
    // June is already in the ledger. The forecast's copy of June must not be added.
    expect(total).toHaveTextContent(formatForecastMoney(2_000_000));
    expect(total).not.toHaveTextContent(formatForecastMoney(11_000_000));
  });

  it("leaves a full calendar year unlabeled", () => {
    render(
      <InsightsFinances
        game={game(
          2020,
          1,
          Array.from({ length: 12 }, (_, index) => row(2019, index + 1, 1)),
        )}
        projected={Array.from({ length: 12 }, (_, index) =>
          row(2020, index + 1, 1),
        )}
        selectedFacilityId={null}
      />,
    );

    const lastYear = column(/2019/);
    const thisYear = column(/^2020/);
    expect(lastYear).toHaveTextContent("2019");
    expect(lastYear).not.toHaveTextContent("·");
    expect(thisYear).toHaveTextContent("2020");
    expect(thisYear).not.toHaveTextContent("·");
    expect(thisYear).toHaveTextContent("Forecast");
  });
});

const flushForecast = () => act(() => jest.runAllTimers());
beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it("shows a cash buffer at zero only with an eligible, current Finance row", () => {
  const candidate = game(2020, 1, []);
  currentTick(candidate)!.cash = 90_000;
  const month = row(2020, 1, 1_000_000);
  const compute = jest.spyOn(Outlook, "computeOutlook").mockReturnValue(0);
  const finances = (
    projectionCurrent: boolean,
    projected: MonthlyHistoryType[],
  ) => (
    <InsightsFinances
      game={candidate}
      projected={projected}
      projectionCurrent={projectionCurrent}
      selectedFacilityId={null}
    />
  );
  const view = render(finances(false, [month]));
  flushForecast();
  expect(compute).not.toHaveBeenCalled();
  view.rerender(finances(true, []));
  flushForecast();
  expect(compute).not.toHaveBeenCalled();
  view.rerender(finances(true, [month]));
  expect(compute).not.toHaveBeenCalled();
  flushForecast();
  expect(compute).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("region", { name: "Cash buffer" })).toBeVisible();
  view.rerender(finances(false, [month]));
  expect(screen.queryByRole("region", { name: "Cash buffer" })).toBeNull();
});

it("uses settled month-end cash for guidance while preserving the Finance ledger", () => {
  const candidate = createGame({ scenarioId: 100, seed: 123 });
  candidate.dollarsPerkWh = 0.001;
  candidate.rateFollowsInflation = false;
  while (candidate.date.minute < MINUTES_PER_MONTH - TICK_MINUTES)
    tickState(candidate);
  const now = currentTick(candidate)!;
  now.cash = 1;
  const closed = cloneDeep(candidate);
  tickState(closed);
  const actual = closed.monthlyHistory[0].cash;
  expect(actual).toBeLessThan(0);
  expect(
    forecastMonthClosingCashAtCustomerRate(candidate, candidate.dollarsPerkWh),
  ).toBe(actual);
  const planning = selectProjection(candidate, now);
  const { transport } = packProjection(planning);
  const forecast = projectionDecoder(transport, candidate, now)(Infinity)!;
  expect(forecast.financeProjected[0].cash).toBe(now.cash);
  const finances = (current: typeof forecast) => (
    <InsightsFinances
      {...current}
      game={candidate}
      projected={current.financeProjected}
      selectedFacilityId={null}
    />
  );
  const view = render(finances(forecast));
  flushForecast();
  expect(screen.queryByRole("region", { name: "Cash buffer" })).toBeNull();
  const quote = lowCashRateQuote(candidate);
  expect(quote.projectedCash).toBe(actual);
  expect(quote.dollarsPerkWh).not.toBeNull();
  const solvent = gameReducer(
    candidate,
    delta({ dollarsPerkWh: quote.dollarsPerkWh! }),
  );
  expect(currentTick(solvent)!.cash).toBeLessThan(LOW_CASH_THRESHOLD);
  const control = selectProjection(solvent, currentTick(solvent)!);
  const final = cloneDeep(solvent);
  tickState(final);
  expect(final.monthlyHistory[0].cash).toBeGreaterThanOrEqual(0);
  view.rerender(
    <InsightsFinances
      {...control}
      game={solvent}
      projected={control.financeProjected}
      selectedFacilityId={null}
    />,
  );
  flushForecast();
  expect(screen.getByRole("region", { name: "Cash buffer" })).toBeVisible();
});

it("withdraws solvent guidance after a live peer import leaves the ending frame unchanged", () => {
  const source = createGame({ scenarioId: 100, seed: 123 });
  source.dollarsPerkWh = 0.0511;
  source.rateFollowsInflation = false;
  source.multiplayer = { seat: "buyer", pricePerMWh: 500 };
  while (source.date.minute < MINUTES_PER_MONTH - 3 * TICK_MINUTES)
    tickState(source);
  for (const facility of source.facilities) facility.paused = true;
  currentTick(source)!.cash = 20_000;
  const settled = (importedW: number) => {
    const game = cloneDeep(source);
    const step = tickStatePhases(game);
    const plan = step.next();
    if (plan.done) throw Error("Expected a peer dispatch plan");
    expect(plan.value.shortageW).toBeGreaterThanOrEqual(importedW);
    expect(
      step.next({ importedW, exportedW: 0, importEmissionsKgPerMWh: 0 }).done,
    ).toBe(true);
    game.monthlyHistory = source.monthlyHistory;
    game.location = source.location;
    return game;
  };
  const noTrade = settled(0);
  const purchase = settled(10e6);
  expect(noTrade.timeline.at(-1)!.cash).toBe(purchase.timeline.at(-1)!.cash);
  expect(currentTick(purchase)!.cash).toBeLessThan(currentTick(noTrade)!.cash);
  expect(
    forecastMonthClosingCashAtCustomerRate(noTrade, noTrade.dollarsPerkWh),
  ).toBeGreaterThanOrEqual(0);
  expect(
    forecastMonthClosingCashAtCustomerRate(purchase, purchase.dollarsPerkWh),
  ).toBeLessThan(0);
  const finances = (game: GameType) => {
    const planning = selectProjection(game, currentTick(game)!);
    return (
      <InsightsFinances
        {...planning}
        game={game}
        projected={planning.financeProjected}
        selectedFacilityId={null}
      />
    );
  };
  const view = render(finances(noTrade));
  flushForecast();
  expect(screen.getByRole("region", { name: "Cash buffer" })).toBeVisible();
  view.rerender(finances(purchase));
  expect(screen.queryByRole("region", { name: "Cash buffer" })).toBeNull();
  flushForecast();
  expect(screen.queryByRole("region", { name: "Cash buffer" })).toBeNull();
});
