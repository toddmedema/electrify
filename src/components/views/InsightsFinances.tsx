import * as React from "react";
import { Button } from "@mui/material";
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown";
import type {
  DerivedHistoryType,
  GameType,
  MonthlyHistoryType,
} from "../../Types";
import { currencyForLocation } from "../../helpers/Currency";
import {
  deriveExpandedSummary,
  EMPTY_HISTORY,
  reduceHistories,
} from "../../helpers/DateTime";
import { facilityLifetime } from "../../helpers/Financials";
import { currencyFormatters, formatWattHours } from "../../helpers/Format";
import AppIcon from "../base/AppIcon";
import "./InsightsFinances.scss";

const TOTALS = {
  revenue: "Revenue",
  expenses: "Expenses",
  profit: "Net profit",
} as const;

type TotalKey = keyof typeof TOTALS;

const EXPENSES = {
  expensesFuel: "Fuel",
  expensesOM: "Operations & maintenance",
  expensesImports: "Power purchases",
  expensesInterest: "Loan interest",
  expensesCarbonFee: "Carbon fees",
  expensesPolicy: "Customer programs",
} as const;

function monthKey(month: Pick<MonthlyHistoryType, "year" | "month">) {
  return month.year * 12 + month.month;
}

interface YearPeriod {
  label: string;
  year: number;
  result?: DerivedHistoryType;
  projected?: boolean;
}

interface Props {
  game: GameType;
  projected: MonthlyHistoryType[];
  selectedFacilityId: number | null;
}

export default function InsightsFinances({
  game,
  projected,
  selectedFacilityId,
}: Props) {
  const [expensesOpen, setExpensesOpen] = React.useState(false);
  const currency = currencyForLocation(game.location, game.startingYear);
  const { formatMoneyConcise, formatForecastMoney } =
    currencyFormatters(currency);

  const recorded = game.monthlyHistory;
  const currentDate = { year: game.date.year, month: game.date.monthNumber };
  const currentMonth = monthKey(currentDate);
  // During rollover, the pane can briefly keep the previous projection. Its closed month now
  // comes from the recorded ledger, even before the worker publishes a fresh forecast.
  const forecast = React.useMemo(
    () => projected.filter((month) => monthKey(month) >= currentMonth),
    [projected, currentMonth],
  );
  // Recorded months arrive newest-first; chronological order keeps the level fields honest.
  const months = React.useMemo(
    () => [
      ...[...recorded].reverse().map((date) => ({ date, projected: false })),
      ...forecast.map((date) => ({ date, projected: true })),
    ],
    [recorded, forecast],
  );
  const currentYear = currentDate.year;
  // T is the year the run is in, T-1 the one before it. Each sums its own months, so a year
  // that has not closed yet carries a forecast.
  const period = (label: string, year: number): YearPeriod => {
    const yearMonths = months.filter(({ date }) => date.year === year);
    if (yearMonths.length === 0) return { label, year };
    const total = yearMonths.reduce(
      (summary, { date }) => reduceHistories(summary, date),
      { ...EMPTY_HISTORY },
    );
    return {
      label,
      year,
      result: deriveExpandedSummary(total),
      projected: yearMonths.some(({ projected }) => projected),
    };
  };
  const periods: YearPeriod[] = [
    period("T-1", currentYear - 1),
    period("T", currentYear),
  ];
  const selected = game.facilities.find(
    (facility) => facility.id === selectedFacilityId,
  );
  const lifetime = selected && facilityLifetime(selected);

  function renderAmount(
    period: YearPeriod,
    key: TotalKey | keyof typeof EXPENSES,
  ) {
    if (!period.result) return "—";
    const value = period.result[key];
    // Earlier saves may not have costs for programs or power purchases.
    return (period.projected ? formatForecastMoney : formatMoneyConcise)(
      value ?? 0,
    );
  }

  return (
    <div className="insightsFinances">
      <table
        aria-label="Yearly profit comparison"
        className="insightsFinanceLedger"
      >
        <thead>
          <tr>
            <td />
            {periods.map(({ label, year }) => (
              <th scope="col" key={label}>
                {label}
                <span className="insightsFinancePeriod">{year}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Revenue</th>
            {periods.map((period) => (
              <td key={period.label}>{renderAmount(period, "revenue")}</td>
            ))}
          </tr>
          <tr>
            <th scope="row">
              <Button
                className="insightsFinanceExpenseToggle"
                aria-expanded={expensesOpen}
                onClick={() => setExpensesOpen(!expensesOpen)}
                endIcon={<AppIcon glyph={CaretDownIcon} fontSize="small" />}
              >
                Expenses
              </Button>
            </th>
            {periods.map((period) => (
              <td key={period.label}>{renderAmount(period, "expenses")}</td>
            ))}
          </tr>
          {expensesOpen &&
            (Object.keys(EXPENSES) as (keyof typeof EXPENSES)[]).map((key) => (
              <tr className="insightsFinanceExpense" key={key}>
                <th scope="row">{EXPENSES[key]}</th>
                {periods.map((period) => (
                  <td key={period.label}>{renderAmount(period, key)}</td>
                ))}
              </tr>
            ))}
          <tr className="insightsFinanceNet">
            <th scope="row">Net profit</th>
            {periods.map((period) => (
              <td
                key={period.label}
                className={
                  period.result && period.result.profit < 0
                    ? "insightsFinanceLoss"
                    : undefined
                }
              >
                {renderAmount(period, "profit")}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      {selected && lifetime && (
        <div className="selectedFacilitySummary">
          <strong>{selected.name}</strong> · {formatWattHours(lifetime.wh)}{" "}
          delivered · {formatMoneyConcise(lifetime.profit)} profit
        </div>
      )}
    </div>
  );
}
