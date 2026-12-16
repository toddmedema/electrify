import * as React from "react";
import { Button, Typography } from "@mui/material";
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown";
import type {
  DerivedHistoryType,
  GameType,
  MonthlyHistoryType,
} from "../../Types";
import DecisionImpactPreview from "../base/DecisionImpactPreview";
import { MONTHS } from "../../Constants";
import { currencyForLocation } from "../../helpers/Currency";
import {
  deriveExpandedSummary,
  EMPTY_HISTORY,
  reduceHistories,
} from "../../helpers/DateTime";
import { facilityLifetime } from "../../helpers/Financials";
import { currencyFormatters, formatWattHours } from "../../helpers/Format";
import { currentTick } from "../../helpers/GameSelectors";
import { LOW_CASH_THRESHOLD } from "../../helpers/LowCashRate";
import { signature } from "../base/DeferredProjection";
import { useOutlookWorker } from "../base/useOutlookWorker";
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
  // Set when the column is not January–December, so a mid-year start is not
  // compared with a full year as if the scales matched.
  span?: string;
}

function yearSpan(months: number[]): string | undefined {
  const present = [...new Set(months)].sort((a, b) => a - b);
  if (present.length === 0 || present.length === 12) return undefined;
  const contiguous = present.every(
    (month, index) => index === 0 || month === present[index - 1] + 1,
  );
  if (
    !contiguous ||
    present.some((month) => month < 1 || month > MONTHS.length)
  )
    return `${present.length} months`;
  const first = MONTHS[present[0] - 1];
  const last = MONTHS[present[present.length - 1] - 1];
  return first === last ? first : `${first}–${last}`;
}

/** A peer settlement can change spendable cash without changing the month's ending frame. */
export function financeCashSnapshot(game: GameType): string | undefined {
  const cash = currentTick(game)?.cash;
  return !game.campaign && cash !== undefined && cash < LOW_CASH_THRESHOLD
    ? `${game.date.minute}:${cash}`
    : undefined;
}

interface Props {
  game: GameType;
  projected: MonthlyHistoryType[];
  planningMonth?: number;
  projectionCurrent?: boolean;
  selectedFacilityId: number | null;
}

export default function InsightsFinances({
  game,
  projected,
  planningMonth,
  projectionCurrent = true,
  selectedFacilityId,
}: Props) {
  const [expensesOpen, setExpensesOpen] = React.useState(false);
  const cashBufferTitle = React.useId();
  const currency = currencyForLocation(game.location, game.startingYear);
  const { formatMoneyConcise, formatForecastMoney } =
    currencyFormatters(currency);

  const recorded = game.monthlyHistory;
  const currentDate = { year: game.date.year, month: game.date.monthNumber };
  const currentMonth = monthKey(currentDate);
  const recordedMonths = React.useMemo(
    () => new Set(recorded.map(monthKey)),
    [recorded],
  );
  // During rollover, the pane can briefly keep the previous projection. Its closed month now
  // comes from the recorded ledger, even before the worker publishes a fresh forecast. A forecast
  // row for a month already in the ledger must not be added again.
  const forecast = React.useMemo(
    () =>
      projected.filter(
        (month) =>
          monthKey(month) >= currentMonth &&
          !recordedMonths.has(monthKey(month)),
      ),
    [projected, currentMonth, recordedMonths],
  );
  const snapshot = financeCashSnapshot(game);
  const advisoryKey =
    snapshot !== undefined &&
    projectionCurrent &&
    forecast.some((month) => monthKey(month) === currentMonth)
      ? `${signature(game)}|${snapshot}`
      : undefined;
  const closingCash = useOutlookWorker(
    "financeClosingCash",
    advisoryKey,
    game,
    "current",
  );
  const showCashBuffer = closingCash !== undefined && closingCash >= 0;
  // Recorded months arrive newest-first; chronological order keeps the level fields honest.
  const months = React.useMemo(
    () => [
      ...[...recorded].reverse().map((date) => ({ date, projected: false })),
      ...forecast.map((date) => ({ date, projected: true })),
    ],
    [recorded, forecast],
  );
  const currentYear = currentDate.year;
  // Last year and this year. Each sums its own months, so a year that has not closed yet
  // carries a forecast.
  const period = (year: number): YearPeriod => {
    const yearMonths = months.filter(({ date }) => date.year === year);
    if (yearMonths.length === 0) return { label: String(year), year };
    const total = yearMonths.reduce(
      (summary, { date }) => reduceHistories(summary, date),
      { ...EMPTY_HISTORY },
    );
    return {
      label: String(year),
      year,
      result: deriveExpandedSummary(total),
      projected: yearMonths.some(({ projected }) => projected),
      span: yearSpan(yearMonths.map(({ date }) => date.month)),
    };
  };
  const pinned =
    planningMonth === undefined
      ? undefined
      : months.find(
          ({ date }) =>
            monthKey(date) === game.startingYear * 12 + planningMonth + 1,
        );
  const pinnedFigures =
    pinned && (!pinned.projected || projectionCurrent)
      ? deriveExpandedSummary(pinned.date)
      : undefined;
  const periods: YearPeriod[] = [period(currentYear - 1), period(currentYear)];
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
      {planningMonth !== undefined && !pinnedFigures && (
        <section aria-label="Pinned month finances">
          <Typography component="h3" variant="subtitle2">
            {MONTHS[planningMonth % 12]}{" "}
            {game.startingYear + Math.floor(planningMonth / 12)}
          </Typography>
          <span role="status">
            {projectionCurrent
              ? "Figures unavailable for this month."
              : "Updating forecast…"}
          </span>
        </section>
      )}
      {pinned && pinnedFigures && (
        <section aria-label="Pinned month finances">
          <Typography component="h3" variant="subtitle2">
            {MONTHS[pinned.date.month - 1]} {pinned.date.year} ·{" "}
            {pinned.projected ? "Forecast" : "Recorded"}
          </Typography>
          <DecisionImpactPreview
            facts={[
              {
                concept: "money",
                label: "Net profit",
                value: (pinned.projected
                  ? formatForecastMoney
                  : formatMoneyConcise)(pinnedFigures.profit),
              },
              {
                concept: "money",
                label: "Loan interest",
                value: (pinned.projected
                  ? formatForecastMoney
                  : formatMoneyConcise)(pinnedFigures.expensesInterest),
              },
              {
                concept: "money",
                label: "Customer programs",
                value: (pinned.projected
                  ? formatForecastMoney
                  : formatMoneyConcise)(pinnedFigures.expensesPolicy ?? 0),
              },
            ]}
            label="Monthly figures"
          />
        </section>
      )}
      {showCashBuffer && (
        <section
          className="insightsCashBuffer"
          aria-labelledby={cashBufferTitle}
        >
          <Typography component="h3" variant="subtitle2" id={cashBufferTitle}>
            Cash buffer
          </Typography>
          <Typography variant="body2" color="text.secondary">
            This month's forecast covers costs. Consider raising rates or
            delaying new spending to build up cash for later.
          </Typography>
        </section>
      )}
      <table
        aria-label="Yearly profit comparison"
        className="insightsFinanceLedger"
      >
        <thead>
          <tr>
            <td />
            {periods.map(({ label, year, span, projected }) => (
              <th scope="col" key={year}>
                {label}
                {span && <span className="insightsFinancePeriod">{span}</span>}
                {projected && <span className="srOnly">Forecast</span>}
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
