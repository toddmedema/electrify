import * as React from "react";
import { Button, Select, ToggleButton, ToggleButtonGroup } from "@mui/material";
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown";
import { MONTHS } from "../../Constants";
import type {
  DerivedHistoryType,
  GameType,
  MonthlyHistoryType,
} from "../../Types";
import { chartPalette, withAlpha } from "../../Theme";
import { currencyForLocation } from "../../helpers/Currency";
import {
  deriveExpandedSummary,
  EMPTY_HISTORY,
  reduceHistories,
} from "../../helpers/DateTime";
import { facilityLifetime } from "../../helpers/Financials";
import { currencyFormatters, formatWattHours } from "../../helpers/Format";
import { currentTick } from "../../helpers/GameSelectors";
import {
  HISTORY_METRIC_KEYS,
  historyMetrics,
} from "../../helpers/HistoryMetrics";
import AppIcon from "../base/AppIcon";
import ChartFinances from "../base/ChartFinances";
import ChartLegend from "../base/ChartLegend";
import { ChartViewportContext } from "../base/ChartViewportContext";
import { UnitsContext } from "../base/UnitsContext";
import "./InsightsFinances.scss";

const TOTALS = {
  revenue: "Revenue",
  expenses: "Expenses",
  profit: "Net profit",
} as const;

type TotalKey = keyof typeof TOTALS;
type FinanceMode = "ledger" | "trend";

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

function monthLabel(month: Pick<MonthlyHistoryType, "year" | "month">) {
  return `${MONTHS[month.month - 1]} ${month.year}`;
}

interface LedgerPeriod {
  label: string;
  date?: Pick<MonthlyHistoryType, "year" | "month">;
  result?: DerivedHistoryType;
  projected?: boolean;
}

interface Props {
  game: GameType;
  projected: MonthlyHistoryType[];
  selectedFacilityId: number | null;
  reviewOpeningMonth?: boolean;
}

export default function InsightsFinances({
  game,
  projected,
  selectedFacilityId,
  reviewOpeningMonth,
}: Props) {
  const [mode, setMode] = React.useState<FinanceMode>("ledger");
  const [expensesOpen, setExpensesOpen] = React.useState(false);
  const [metric, setMetric] = React.useState<TotalKey>("profit");
  const [inspectedMonth, setInspectedMonth] = React.useState<number>();
  const [runTotalsOpen, setRunTotalsOpen] = React.useState(false);
  const units = React.useContext(UnitsContext);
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
  const current = projected[0];
  const currentForecast =
    current && monthKey(current) === currentMonth ? current : undefined;
  const closed = reviewOpeningMonth
    ? recorded.find(
        ({ month, year }) => month === 1 && year === game.startingYear,
      )
    : recorded[0];
  const months = React.useMemo(
    () => [
      ...[...recorded].reverse().map((date) => ({ date, projected: false })),
      ...forecast.map((date) => ({ date, projected: true })),
    ],
    [recorded, forecast],
  );

  const selected = game.facilities.find(
    (facility) => facility.id === selectedFacilityId,
  );
  const lifetime = selected && facilityLifetime(selected);
  const runTotals = React.useMemo(
    () =>
      runTotalsOpen
        ? deriveExpandedSummary(
            months.reduce(
              (summary, { date }) => reduceHistories(summary, date),
              { ...EMPTY_HISTORY },
            ),
          )
        : undefined,
    [months, runTotalsOpen],
  );
  const metrics = historyMetrics(units, currency);
  const lastMonth = months.findIndex(({ date }) => date === closed);
  const currentIndex = months.findIndex(({ date }) => date === currentForecast);
  const selectedIndex = months.findIndex(
    ({ date }) => monthKey(date) === inspectedMonth,
  );
  const index =
    selectedIndex >= 0 ? selectedIndex : Math.max(0, currentIndex, lastMonth);
  const inspected = months[index];
  const firstTrendMonth = Math.max(0, Math.min(index - 6, months.length - 12));
  const trend =
    mode === "trend" && inspected
      ? months
          .slice(firstTrendMonth, firstTrendMonth + 12)
          .map(({ date, projected }) => ({
            month: monthKey(date),
            year: date.year,
            value: deriveExpandedSummary(date)[metric],
            projected,
          }))
      : [];
  const periods: LedgerPeriod[] =
    mode === "trend" && inspected
      ? [
          {
            label: inspected.projected ? "Forecast" : "Closed month",
            date: inspected.date,
            result: deriveExpandedSummary(inspected.date),
            projected: inspected.projected,
          },
        ]
      : [
          {
            label: reviewOpeningMonth ? "Closed month" : "Last closed",
            date: closed,
            result: closed && deriveExpandedSummary(closed),
          },
          {
            label: "Current forecast",
            date: currentDate,
            result: currentForecast && deriveExpandedSummary(currentForecast),
            projected: true,
          },
        ];

  function renderAmount(
    period: LedgerPeriod,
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
      <ToggleButtonGroup
        aria-label="Finance view"
        className="insightsFinanceViews"
        value={mode}
        exclusive
        onChange={(_, value: FinanceMode | null) => {
          if (value) setMode(value);
        }}
      >
        <ToggleButton value="ledger">Ledger</ToggleButton>
        <ToggleButton value="trend">Trend</ToggleButton>
      </ToggleButtonGroup>
      {mode === "trend" && inspected && (
        <div className="insightsFinanceTrend">
          <div className="insightsFinanceTrendControls">
            <Select
              size="small"
              native
              inputProps={{ "aria-label": "Trend metric" }}
              value={metric}
              onChange={(event) => setMetric(event.target.value as TotalKey)}
            >
              {(Object.keys(TOTALS) as TotalKey[]).map((key) => (
                <option key={key} value={key}>
                  {TOTALS[key]}
                </option>
              ))}
            </Select>
            <Select
              size="small"
              native
              value={monthKey(inspected.date)}
              inputProps={{ "aria-label": "Inspect month" }}
              onChange={(event) =>
                setInspectedMonth(Number(event.target.value))
              }
            >
              {recorded.length > 0 && (
                <optgroup label="Closed months">
                  {recorded.map((date) => (
                    <option key={monthKey(date)} value={monthKey(date)}>
                      {monthLabel(date)}
                    </option>
                  ))}
                </optgroup>
              )}
              {forecast.length > 0 && (
                <optgroup label="Forecast months">
                  {forecast.map((date) => (
                    <option key={monthKey(date)} value={monthKey(date)}>
                      {monthLabel(date)} forecast
                    </option>
                  ))}
                </optgroup>
              )}
            </Select>
          </div>
          <ChartLegend
            items={[
              ...(trend.some((point) => !point.projected)
                ? [
                    {
                      name: "Closed",
                      color: chartPalette().demand,
                      dash: "none",
                    },
                  ]
                : []),
              ...(trend.some((point) => point.projected)
                ? [
                    {
                      name: "Forecast",
                      color: withAlpha(chartPalette().demand, 0.6),
                      dash: "6 4",
                    },
                  ]
                : []),
            ]}
          />
          <ChartViewportContext.Provider value={null}>
            <ChartFinances
              id="chartMonthlyFinanceTrend"
              title={TOTALS[metric]}
              hideTitle
              height={160}
              timeline={trend}
              selectedMonth={monthKey(inspected.date)}
              startingYear={game.startingYear}
              format={formatMoneyConcise}
              formatProjected={formatForecastMoney}
              projectedNote="Forecast"
              negativeNote={metric === "profit" ? "Loss" : undefined}
              interactiveTooltip
            />
          </ChartViewportContext.Provider>
        </div>
      )}
      {mode === "trend" && !inspected && (
        <p className="insightsFinanceEmpty">
          Monthly figures will appear here.
        </p>
      )}
      {(mode === "ledger" || inspected) && (
        <table
          aria-label={
            mode === "ledger"
              ? "Monthly profit comparison"
              : "Monthly finance details"
          }
          className="insightsFinanceLedger"
        >
          <thead>
            <tr>
              <td />
              {periods.map(({ label, date }) => (
                <th scope="col" key={label}>
                  {label}
                  <span className="insightsFinancePeriod">
                    {date ? monthLabel(date) : "—"}
                  </span>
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
              (Object.keys(EXPENSES) as (keyof typeof EXPENSES)[]).map(
                (key) => (
                  <tr className="insightsFinanceExpense" key={key}>
                    <th scope="row">{EXPENSES[key]}</th>
                    {periods.map((period) => (
                      <td key={period.label}>{renderAmount(period, key)}</td>
                    ))}
                  </tr>
                ),
              )}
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
      )}
      {selected && lifetime && (
        <div className="selectedFacilitySummary">
          <strong>{selected.name}</strong> · {formatWattHours(lifetime.wh)}{" "}
          delivered · {formatMoneyConcise(lifetime.profit)} profit
        </div>
      )}
      <Button
        className="insightsFinanceRunTotals"
        aria-expanded={runTotalsOpen}
        endIcon={<AppIcon glyph={CaretDownIcon} fontSize="small" />}
        onClick={() => setRunTotalsOpen(!runTotalsOpen)}
      >
        Run totals
      </Button>
      {runTotals && (
        <table
          aria-label="Recorded and forecast run totals"
          className="insightsFinanceLedger"
        >
          <tbody>
            {HISTORY_METRIC_KEYS.filter(
              (key) => key !== "demandWh" && key !== "customers",
            ).map((key) => {
              const metadata = metrics[key];
              const value =
                key === "interestRate"
                  ? (currentTick(game)?.interestRate ?? game.interestRate)
                  : runTotals[key];
              return (
                <tr key={key}>
                  <th scope="row">
                    {key === "interestRate"
                      ? "Current interest rate"
                      : metadata.label}
                  </th>
                  <td>
                    {(metadata.formatTable || metadata.format)(value)}
                    {metadata.suffix ? " " + metadata.suffix : ""}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
