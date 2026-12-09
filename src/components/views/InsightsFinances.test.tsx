import { render, screen, within } from "@testing-library/react";
import { LOCATIONS } from "../../Constants";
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

it("keeps cash-buffer guidance in Finance details while the low balance can cover costs", () => {
  const candidate = game(2020, 1, []);
  currentTick(candidate)!.cash = 90_000;
  const currentMonth = row(2020, 1, 1_000_000);
  const finances = (cash: number, projectionCurrent = true) => (
    <InsightsFinances
      game={candidate}
      projected={[{ ...currentMonth, cash }]}
      projectionCurrent={projectionCurrent}
      selectedFacilityId={null}
    />
  );
  const { rerender } = render(finances(10_000));
  expect(screen.getByRole("region", { name: "Cash buffer" })).toBeVisible();

  rerender(finances(10_000, false));
  expect(screen.queryByRole("region", { name: "Cash buffer" })).toBeNull();

  rerender(finances(-1));
  expect(screen.queryByRole("region", { name: "Cash buffer" })).toBeNull();
});
