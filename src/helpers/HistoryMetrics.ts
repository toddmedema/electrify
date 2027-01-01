import { CurrencyType, USD_CURRENCY } from "./Currency";
import { DerivedHistoryType, UnitSystemType } from "../Types";
import {
  formatCount,
  formatForecastPercent,
  withoutNegativeZero,
} from "./Format";
import {
  formatSummaryRate,
  formatSummaryNumber,
  formatSummaryMoney,
  formatSummaryPercent,
  formatSummaryWattHours,
} from "./SummaryFormat";
import {
  formatLargeMassValue,
  formatLargeMassValue as formatLargeMassValueConcise,
  largeMassUnit,
  massUnit,
  toDisplayMass,
} from "./Units";

/**
 * The monthly history metrics a player can read back, in the order the summary table lists
 * them. Breakdowns follow the total they break down, which `nesting` indents.
 */
export const HISTORY_METRIC_KEYS = [
  "profit",
  "profitPerkWh",
  "revenue",
  "revenuePerkWh",
  "supplyWh",
  "demandWh",
  "customers",
  "expenses",
  "expensesFuel",
  "expensesOM",
  "expensesPolicy",
  "expensesInterest",
  "interestRate",
  "expensesCarbonFee",
  "kgco2e",
  "kgco2ePerMWh",
  "netWorth",
  "cash",
  "inflationRate",
] as const satisfies readonly (keyof DerivedHistoryType)[];

export type HistoryMetricKeyType = (typeof HISTORY_METRIC_KEYS)[number];

export interface HistoryMetricType {
  label: string;
  format: (n: number) => string;
  formatTable?: (n: number) => string; // if different than chart formatting
  suffix?: string;
  nesting?: number; // default 0 / unnested
  /**
   * Which direction of a change is good news. Left unset for metrics such as inflation that are
   * neither good nor bad.
   */
  higherIsBetter?: boolean;
}

// Only the two emissions rows care which unit system they are read in
export function historyMetrics(
  units: UnitSystemType,
  currency: CurrencyType = USD_CURRENCY,
): Record<HistoryMetricKeyType, HistoryMetricType> {
  const money = {
    format: (value: number) => formatSummaryMoney(value, currency),
    formatTable: (value: number) => formatSummaryMoney(value, currency),
  };
  return {
    profit: { label: "Profit", higherIsBetter: true, ...money },
    profitPerkWh: {
      label: "Profit per kWh",
      higherIsBetter: true,
      format: (value) => formatSummaryRate(value, currency),
      suffix: "/kWh",
      nesting: 1,
    },
    revenue: { label: "Revenue", higherIsBetter: true, ...money },
    revenuePerkWh: {
      label: "Revenue per kWh",
      higherIsBetter: true,
      format: (value) => formatSummaryRate(value, currency),
      suffix: "/kWh",
      nesting: 1,
    },
    supplyWh: {
      label: "Electricity sold",
      higherIsBetter: true,
      format: (n: number) => formatSummaryWattHours(n),
      nesting: 1,
    },
    demandWh: {
      label: "Demand",
      higherIsBetter: true,
      format: (n: number) => formatSummaryWattHours(n),
    },
    customers: {
      label: "Customers",
      higherIsBetter: true,
      format: formatSummaryNumber,
      nesting: 1,
    },
    expenses: { label: "Expenses", higherIsBetter: false, ...money },
    expensesFuel: {
      label: "Fuel",
      higherIsBetter: false,
      ...money,
      nesting: 1,
    },
    expensesOM: {
      label: "Operations & maintenance",
      higherIsBetter: false,
      ...money,
      nesting: 1,
    },
    expensesPolicy: {
      label: "Customer programs",
      higherIsBetter: false,
      ...money,
      nesting: 1,
    },
    expensesInterest: {
      label: "Loan interest",
      higherIsBetter: false,
      ...money,
      nesting: 1,
    },
    interestRate: {
      label: "Interest rate",
      higherIsBetter: false,
      format: (n: number) => formatSummaryPercent(n),
      nesting: 2,
    },
    expensesCarbonFee: {
      label: "Carbon fees",
      higherIsBetter: false,
      ...money,
      nesting: 1,
    },
    kgco2e: {
      label: "CO2e emitted",
      higherIsBetter: false,
      format: (n: number) => formatLargeMassValueConcise(n, units),
      formatTable: (n: number) => formatLargeMassValue(n, units),
      suffix: largeMassUnit(units),
      nesting: 2,
    },
    kgco2ePerMWh: {
      label: "Emissions per MWh",
      higherIsBetter: false,
      format: (n: number) => formatSummaryNumber(toDisplayMass(n, units)),
      suffix: `${massUnit(units)}/MWh`,
      nesting: 2,
    },
    netWorth: { label: "Net worth", higherIsBetter: true, ...money },
    cash: {
      label: "Cash",
      higherIsBetter: true,
      ...money,
      nesting: 1,
    },
    inflationRate: {
      label: "Inflation",
      format: formatForecastPercent,
    },
  };
}

/**
 * The useful part of the customer forecast is its change, not its resulting total. At large
 * customer counts, formatting both totals compactly can turn `1m -> 1m` and hide the effect.
 */
export function formatCustomerChange(
  change: number,
  customers: number,
): string {
  const formattedChange = formatCount(Math.abs(change), 2);
  const sign = change >= 0 ? "+" : "-";
  const percent =
    customers > 0
      ? ` (${withoutNegativeZero(`${sign}${formatForecastPercent(Math.abs(change) / customers)}`)})`
      : "";
  return `${withoutNegativeZero(`${sign}${formattedChange}`)}${percent}`;
}
