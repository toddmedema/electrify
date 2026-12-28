import { THERMAL_WEAR } from "../data/FacilityAging";
import {
  DAYS_PER_YEAR,
  DOWNPAYMENT_PERCENT,
  feeableKgCO2ePerBtu,
  HOURS_PER_YEAR_REAL,
  LOAN_MONTHS,
  TICKS_PER_MONTH,
} from "../Constants";
import {
  DateType,
  FacilityOperatingType,
  FuelPricesType,
  GeneratorShoppingType,
  StorageOperatingType,
  LocationType,
  MonthlyHistoryType,
  TransmissionLineOperatingType,
  isStorage,
} from "../Types";
import { getFuelPricesPerMBTU } from "../data/FuelPrices";
import {
  MINUTES_PER_MONTH,
  deriveExpandedSummary,
  EMPTY_HISTORY,
  reduceHistories,
} from "./DateTime";
import { pow } from "./Pow";
import { exp, log, log1p } from "./Libm";

// One supply area per company grid. A quote assumes all pending plants open.
// Uniform feedstock per acre makes haul distance grow with the square root
// of capacity. The 20% haul share is a game assumption, not a measured tariff.
export function fleetFuelPrices(
  date: DateType,
  seed: number,
  location: LocationType | undefined,
  facilities: readonly FacilityOperatingType[] = [],
  proposal?: GeneratorShoppingType,
): FuelPricesType {
  const prices = getFuelPricesPerMBTU(date, seed, location);
  if (proposal && proposal.fuel !== "Biomass") return prices;
  let watts = proposal?.peakW ?? 0;
  for (const plant of facilities) {
    if (
      plant.fuel === "Biomass" &&
      !facilityPermanentlyShutdown(plant, date.minute) &&
      (proposal || plant.yearsToBuildLeft === 0)
    ) {
      watts += proposal
        ? (plant.expansionInProgress?.targetPeakW ?? plant.peakW)
        : plant.peakW;
    }
  }
  if (watts <= 50e6) return prices;
  const premium = 0.2 * (Math.sqrt(watts / 50e6) - 1);
  return { ...prices, Biomass: prices.Biomass * (1 + premium) };
}

/** The asset remains owned, but its scheduled permanent disconnection cannot be resumed. */
export function facilityPermanentlyShutdown(
  facility: Pick<FacilityOperatingType, "permanentShutdownMonth">,
  minute: number,
): boolean {
  return (
    facility.permanentShutdownMonth !== undefined &&
    minute >= (facility.permanentShutdownMonth - 1) * MINUTES_PER_MONTH
  );
}

/** Trusted inherited liabilities replace ordinary upkeep once their calendar month begins. */
export function facilityMaintenanceCost(
  facility: Pick<FacilityOperatingType, "maintenanceObligation">,
  minute: number,
): number | undefined {
  const obligation = facility.maintenanceObligation;
  return obligation &&
    minute >= (obligation.startsMonth - 1) * MINUTES_PER_MONTH
    ? obligation.monthlyCost
    : undefined;
}

export function validFacilityMaintenanceObligation(value: unknown): boolean {
  if (value === undefined) return true;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    Object.keys(record).every((key) =>
      ["startsMonth", "monthlyCost", "reason"].includes(key),
    ) &&
    typeof record.startsMonth === "number" &&
    Number.isInteger(record.startsMonth) &&
    record.startsMonth >= 1 &&
    record.startsMonth <= 1211 &&
    typeof record.monthlyCost === "number" &&
    Number.isFinite(record.monthlyCost) &&
    record.monthlyCost >= 0 &&
    record.monthlyCost <= 1e12 &&
    typeof record.reason === "string" &&
    !!record.reason.trim() &&
    record.reason.length <= 160
  );
}

// Project finance tenors run shorter than the asset: about 15-20 years for renewables and storage.
const LOAN_TENOR_SHARE_OF_LIFE = 0.8;

/**
 * A facility build loan's term: the standard LOAN_MONTHS, but never beyond 80% of the asset's
 * life, so a 20-year battery or 25-year wind farm is not still amortizing debt after its resale
 * value has reached zero.
 */
export function facilityLoanMonths(lifespanYears: number): number {
  if (!(lifespanYears > 0)) return LOAN_MONTHS;
  return Math.min(
    LOAN_MONTHS,
    Math.round(lifespanYears * 12 * LOAN_TENOR_SHARE_OF_LIFE),
  );
}

// Get the monthly payment amount for a new loan
// https://codepen.io/joeymack47/pen/fHwvd?editors=1010
export function getMonthlyPayment(
  principal: number,
  interestRate: number,
  months: number,
): number {
  const monthlyRate = interestRate / 12;
  // The amortisation formula is 0/0 at a rate of zero, and a NaN payment spreads to the balance,
  // the cash and the net worth without ever announcing itself. Prime has a floor of 3.25% and
  // the credit premium only multiplies it, so nothing in the game reaches this today -- but this
  // is exported, and an interest free loan is a plain division rather than an undefined one
  if (monthlyRate === 0) {
    return months > 0 ? principal / months : principal;
  }
  return principal * (monthlyRate / (1 - pow(1 + monthlyRate, -months)));
}

export interface PurchaseTermsType {
  /** Cash leaving the company now: the down payment when financed, else the whole price */
  amountDue: number;
  /** The share paid up front on a loan (the whole price for cash) */
  downpayment: number;
  /** New borrowing, 0 for cash */
  loanAmount: number;
  /** Monthly payment on the new borrowing, 0 for cash */
  monthlyPayment: number;
}

/**
 * The one place the cash-or-loan arithmetic lives, shared by the reducer (which books it) and the
 * purchase dialogs (which quote it). Facilities pass facilityLoanMonths to tie the debt term
 * to the life of the asset.
 */
export function purchaseTerms(
  buildCost: number,
  financed: boolean,
  interestRate: number,
  loanMonths = LOAN_MONTHS,
): PurchaseTermsType {
  if (!financed) {
    return {
      amountDue: buildCost,
      downpayment: buildCost,
      loanAmount: 0,
      monthlyPayment: 0,
    };
  }
  const downpayment = buildCost * DOWNPAYMENT_PERCENT;
  const loanAmount = buildCost - downpayment;
  return {
    amountDue: downpayment,
    downpayment,
    loanAmount,
    monthlyPayment: getMonthlyPayment(loanAmount, interestRate, loanMonths),
  };
}

/** The most that a purchase at this price can have borrowed against it. */
export function maxLoanAmount(buildCost: number): number {
  return buildCost * (1 - DOWNPAYMENT_PERCENT);
}

// Of a month's payment on an amortizing loan, how many $'s go towards interest
// (the rest goes towards principal). Depends only on what is still owed, so the payment
// amount itself is not a parameter -- it used to be one, and was never read.
export function getPaymentInterest(
  balance: number,
  interestRate: number,
): number {
  const monthlyRate = interestRate / 12;
  return balance * monthlyRate;
}

/** Reachable balance of the live tick-amortized loan owner; there is no corporate prepayment action. */
export function loanBalanceAfterTicks(
  principal: number,
  monthlyPayment: number,
  interestRate: number,
  ticks: number,
): number {
  if (!(ticks > 0)) return principal;
  const rate = interestRate / (12 * TICKS_PER_MONTH);
  const payment = monthlyPayment / TICKS_PER_MONTH;
  if (rate === 0) return Math.max(0, principal - payment * ticks);
  const factor = pow(1 + rate, ticks);
  return Math.max(0, principal * factor - (payment * (factor - 1)) / rate);
}

// What a lender looks at, and roughly what it is looking for. A company clearing all four pays
// the prime rate; every point short of them costs 5% of prime on top.
const CLEAN_MARGIN_PERCENT = 10; // Profit as a share of revenue
const CLEAN_CASH_PERCENT = 10; // Cash as a share of net worth
const CLEAN_DEBT_TO_CAPITAL_PERCENT = 40; // Debt as a share of everything financing the fleet
const CLEAN_DEBT_TO_REVENUE = 2; // Debt as a multiple of a year's revenue
const PREMIUM_PER_POINT = 0.05;
// A negative margin keeps accruing points without a floor, and a company being quoted more than
// three times prime is not being priced any more, it is being refused. Capped so that the bad
// end of the scale stays a number rather than running away.
export const MAX_CREDIT_POINTS = 40;

type AssetDebt = Pick<
  FacilityOperatingType,
  "loanAmountLeft" | "repowerLoan" | "expansionInProgress" | "expansionLoans"
>;

export function facilityLoanBalance(asset: AssetDebt): number {
  let debt = asset.loanAmountLeft + (asset.repowerLoan?.loanAmountLeft ?? 0);
  if (asset.expansionInProgress?.loan)
    debt += asset.expansionInProgress.loan.loanAmountLeft;
  for (const loan of asset.expansionLoans ?? []) debt += loan.loanAmountLeft;
  return debt;
}

export function getTotalDebt(assets: readonly AssetDebt[]): number {
  return assets.reduce((debt, asset) => debt + facilityLoanBalance(asset), 0);
}

export interface CreditInputsType {
  profitMargin: number; // Trailing 12 month profit / revenue. Can be negative
  cashRatio: number; // Cash / net worth
  debtToCapital: number; // Debt / (debt + net worth)
  debtToRevenue: number; // Debt / trailing 12 month revenue
}

/**
 * How much more than prime a company pays, as a multiplier. Profitability and cash are what the
 * lender asks about first; the two debt terms are why borrowing to build gets steadily more
 * expensive rather than costing the same every time. Each is measured in the same currency -
 * points, worth 5% of prime apiece - so they simply add up.
 */
export function getCreditPremium(c: CreditInputsType): number {
  const points =
    Math.max(0, CLEAN_MARGIN_PERCENT - c.profitMargin * 100) +
    Math.max(0, CLEAN_CASH_PERCENT - c.cashRatio * 100) +
    // Half a point per point of leverage above the line, so that crossing it is a warning rather
    // than a cliff -- a fleet financed at 80% is 20 points, not 40
    Math.max(0, (c.debtToCapital * 100 - CLEAN_DEBT_TO_CAPITAL_PERCENT) / 2) +
    Math.max(0, (c.debtToRevenue - CLEAN_DEBT_TO_REVENUE) * 5);
  return 1 + PREMIUM_PER_POINT * Math.min(points, MAX_CREDIT_POINTS);
}

// A lender looks at a year, not a month. One bad month of weather is not a credit event, and
// pricing off it would have the rate flapping around every rollover.
const TRAILING_MONTHS = 12;

/**
 * Reads the four things a lender cares about off the company's own books. Cash and net worth are
 * passed in rather than read from the history because the caller has the current tick and the
 * history only goes up to the end of last month.
 */
export function getCreditInputs(
  monthlyHistory: MonthlyHistoryType[],
  cash: number,
  netWorth: number,
  facilities: FacilityOperatingType[],
  transmissionLines: readonly Pick<
    TransmissionLineOperatingType,
    "loanAmountLeft"
  >[] = [],
): CreditInputsType {
  const trailing = deriveExpandedSummary(
    monthlyHistory
      .slice(0, TRAILING_MONTHS)
      // Newest first, and reduceHistories keeps the last value it sees for point-in-time fields
      .reverse()
      .reduce(reduceHistories, { ...EMPTY_HISTORY }),
  );
  const debt = getTotalDebt([...facilities, ...transmissionLines]);
  // Annualised, so that a company three months into its first year is judged on the rate it is
  // earning rather than on a quarter of a year's revenue
  const months = Math.min(TRAILING_MONTHS, monthlyHistory.length);
  const annualRevenue = months > 0 ? (trailing.revenue / months) * 12 : 0;
  const capital = debt + Math.max(0, netWorth);
  return {
    // No revenue means no track record to price - a company on its first day, or one that has
    // stopped selling entirely. Treat the former as unremarkable rather than dividing by zero;
    // the cash and debt terms still carry the assessment.
    profitMargin:
      trailing.revenue > 0
        ? trailing.profit / trailing.revenue
        : CLEAN_MARGIN_PERCENT / 100,
    cashRatio: netWorth > 0 ? cash / netWorth : 0,
    debtToCapital: capital > 0 ? debt / capital : 0,
    debtToRevenue: annualRevenue > 0 ? debt / annualRevenue : 0,
  };
}

/** Annual payment per dollar of capital that repays it over `years` at `rate`. */
export function capitalRecoveryFactor(rate: number, years: number): number {
  if (!(years > 0)) return 1;
  // exp/log1p rather than a power: V8 evaluates those with its own fdlibm port, so the result is
  // the same on every platform (see helpers/Pow on the coordinator branch)
  return rate > 0 ? rate / (1 - exp(-years * log1p(rate))) : 1 / years;
}

export function generatorFuelCostPerMWh(
  generator: Pick<GeneratorShoppingType, "fuel" | "btuPerWh">,
  prices: FuelPricesType,
): number {
  // The million Btu and million Wh conversion factors cancel.
  return (prices[generator.fuel] || 0) * generator.btuPerWh;
}

// Each year's fuel use scales with both available MW and Btu/Wh.
function fuelRetention(g: GeneratorShoppingType) {
  return (
    Math.max(0, 1 - (g.annualOutputDegradation ?? 0)) *
    (1 + heatRateGrowth(g.fuel))
  );
}

export function lifetimeHeatRate(g: GeneratorShoppingType) {
  if (!heatRateGrowth(g.fuel)) return g.btuPerWh;
  return (
    (g.btuPerWh *
      degradedLifetimeYears(g.lifespanYears, 1 - fuelRetention(g))) /
    degradedLifetimeYears(g.lifespanYears, g.annualOutputDegradation ?? 0)
  );
}

/**
 * Levelized cost per Wh. Capital is annualized with a capital recovery factor at
 * `discountRate` (the company's borrowing rate in play), as NREL ATB, Lazard and EIA levelize:
 * an undiscounted average made capital-heavy, long-lived plants look 2-3x cheaper than any
 * published LCOE. Fuel prices stay at the current forecast value across the quoted lifetime.
 */
export function LCWH(
  g: GeneratorShoppingType,
  date: DateType,
  feePerKgCO2e: number,
  seed: number,
  location?: LocationType,
  feePerKgCO2eAtYear?: (yearsFromQuote: number) => number,
  discountRate = 0,
  facilities?: readonly FacilityOperatingType[],
) {
  const kgCO2ePerBtu = feeableKgCO2ePerBtu(g.fuel);
  const btuPerWh = lifetimeHeatRate(g);
  const fuelCostPerWh =
    generatorFuelCostPerMWh(
      { fuel: g.fuel, btuPerWh },
      fleetFuelPrices(date, seed, location, facilities, g),
    ) / 1000000;
  let lifetimeFee = feePerKgCO2e;
  if (feePerKgCO2eAtYear) {
    let weightedFee = 0;
    let weight = 0;
    const retention = fuelRetention(g);
    for (let year = 0; year < Math.ceil(g.lifespanYears); year++) {
      const fraction = Math.min(1, g.lifespanYears - year);
      const yearWeight = pow(retention, year) * fraction;
      weightedFee +=
        feePerKgCO2eAtYear(g.yearsToBuild + year + fraction / 2) * yearWeight;
      weight += yearWeight;
    }
    lifetimeFee = weight > 0 ? weightedFee / weight : feePerKgCO2e;
  }
  const carbonCostPerWh = (lifetimeFee * kgCO2ePerBtu || 0) * btuPerWh;
  // Zero when the capacity factor estimate is zero -- an intermittent generator sampled across
  // a window with no sun or no wind in it. The cost per Wh of a plant expected to produce nothing
  // is genuinely unbounded, so this returns Infinity rather than inventing a number; the money
  // formatters render that as a dash.
  const productiveYears = degradedLifetimeYears(
    g.lifespanYears,
    g.annualOutputDegradation || 0,
  );
  const totalWh =
    g.peakW * productiveYears * HOURS_PER_YEAR_REAL * g.capacityFactor;
  // Averaged over the design life; with no discounting this is exactly
  // (build + O&M x life + fuel and carbon x lifetime Wh) / lifetime Wh
  const annualWh = totalWh / g.lifespanYears;
  return (
    (g.buildCost * capitalRecoveryFactor(discountRate, g.lifespanYears) +
      g.annualOperatingCost +
      estimatedAnnualStartCost(g)) /
      annualWh +
    (g.variableOperatingCostPerMWh || 0) / 1e6 +
    fuelCostPerWh +
    carbonCostPerWh
  );
}

// The build quote needs one legible operating pattern. A daily start matches a peaking turbine
// that shuts down overnight, and turns EIA's per-start maintenance value into an annual estimate;
// live play still charges only when the facility actually crosses from off to generating.
// Technologies with a different typical duty set assumedStartsPerYear instead.
export const ASSUMED_STARTS_PER_YEAR = 365;

export function estimatedAnnualStartCost(
  generator: Pick<
    GeneratorShoppingType,
    "costPerStart" | "assumedStartsPerYear"
  >,
): number {
  return (
    (generator.costPerStart || 0) *
    (generator.assumedStartsPerYear ?? ASSUMED_STARTS_PER_YEAR)
  );
}

export function estimatedAnnualVariableOperatingCost(
  generator: Pick<
    GeneratorShoppingType,
    "capacityFactor" | "peakW" | "variableOperatingCostPerMWh"
  >,
): number {
  return (
    (generator.variableOperatingCostPerMWh || 0) *
    (generator.peakW / 1000000) *
    HOURS_PER_YEAR_REAL *
    generator.capacityFactor
  );
}

export function estimatedAnnualOperatingCost(
  generator: Pick<
    GeneratorShoppingType,
    | "annualOperatingCost"
    | "assumedStartsPerYear"
    | "capacityFactor"
    | "costPerStart"
    | "peakW"
    | "variableOperatingCostPerMWh"
  >,
): number {
  return (
    generator.annualOperatingCost +
    estimatedAnnualVariableOperatingCost(generator) +
    estimatedAnnualStartCost(generator)
  );
}

/**
 * Nameplate-equivalent years delivered across a design life with compounding annual decline.
 * Runtime degradation is continuous in operating age, so the lifetime quote integrates the same
 * curve instead of approximating it with beginning- or end-of-year steps.
 */
export function degradedLifetimeYears(
  lifespanYears: number,
  annualOutputDegradation: number,
): number {
  if (annualOutputDegradation === 0) {
    return lifespanYears;
  }
  if (annualOutputDegradation >= 1) {
    return 0;
  }
  const retention = 1 - annualOutputDegradation;
  return (pow(retention, lifespanYears) - 1) / log(retention);
}

/**
 * What a facility has actually done for the company, read off the totals the simulation keeps on
 * it. Every field is derived here rather than stored, so the only thing a save has to carry is
 * the four running sums.
 *
 * capacityFactor is undefined until the plant has been online long enough to have one, and
 * costPerMWh until it has delivered something -- a plant that has produced nothing has a cost per
 * MWh of infinity, which is a true statement that no row should try to render.
 */
export interface FacilityLifetimeType {
  wh: number;
  revenue: number;
  expenses: number;
  profit: number;
  capacityFactor?: number; // 0 - 1
  costPerMWh?: number;
}

export function facilityLifetime(
  f: FacilityOperatingType,
): FacilityLifetimeType {
  const wh = f.lifetimeWh;
  const revenue = f.lifetimeRevenue;
  const expenses = f.lifetimeExpenses;
  const potentialWh = f.lifetimePotentialWh;
  const mwh = wh / 1000000;
  return {
    wh,
    revenue,
    expenses,
    profit: revenue - expenses,
    capacityFactor: potentialWh > 0 ? wh / potentialWh : undefined,
    costPerMWh: mwh > 0 ? expenses / mwh : undefined,
  };
}

const MINUTES_PER_GAME_YEAR = DAYS_PER_YEAR * 24 * 60;

/** Equipment age since the latest retrofit or original opening. */
export function facilityAgeYears(
  g: FacilityOperatingType,
  currentMinute: number,
): number {
  return g.minuteOperational === undefined
    ? 0
    : Math.max(
        0,
        (currentMinute - (g.renewal?.minute ?? g.minuteOperational)) /
          MINUTES_PER_GAME_YEAR,
      );
}

function ageFactor(g: FacilityOperatingType, minute: number, annualChange = 0) {
  return annualChange === 0
    ? 1
    : pow(Math.max(0, 1 + annualChange), facilityAgeYears(g, minute));
}

export function facilityOutputFactor(g: FacilityOperatingType, minute: number) {
  return ageFactor(g, minute, -(g.annualOutputDegradation ?? 0));
}

export function usableStorageWh(g: StorageOperatingType, minute: number) {
  return g.peakWh * ageFactor(g, minute, -(g.annualEnergyDegradation ?? 0));
}

function heatRateGrowth(fuel: GeneratorShoppingType["fuel"] | undefined) {
  return fuel === "Coal" ||
    fuel === "Natural Gas" ||
    fuel === "Biomass" ||
    fuel === "Oil"
    ? THERMAL_WEAR
    : 0;
}

export function effectiveHeatRate(
  g: FacilityOperatingType,
  minute: number,
  base = g.btuPerWh ?? 0,
) {
  return base * ageFactor(g, minute, heatRateGrowth(g.fuel));
}

/** Output readings rate a facility at what its worn equipment can still deliver. */
export function facilityRatedW(
  g: FacilityOperatingType,
  currentMinute: number,
): number {
  return g.peakW * facilityOutputFactor(g, currentMinute);
}

/**
 * Storage lifetimeWh already counts discharge only, which is the industry convention for an
 * equivalent full cycle. Deriving the counter avoids a second running total that could drift out
 * of sync.
 */
export function facilityEquivalentCycles(
  g: FacilityOperatingType,
): number | undefined {
  return isStorage(g) ? g.lifetimeWh / g.peakWh : undefined;
}

/** Book value before any transfer restrictions, loan payoff or project refund. */
export function facilityBookValue(
  g: FacilityOperatingType,
  currentMinute: number,
) {
  const remainingLife = Math.max(
    0,
    1 - facilityAgeYears(g, currentMinute) / g.lifespanYears,
  );
  return (g.buildCost - (g.renewal?.retainedDepreciation ?? 0)) * remainingLife;
}

// Returns how much cash the user receives if they sell / cancel the facility. Construction
// refunds committed equity; an operating asset depreciates linearly to zero over the
// technology-specific life in Facilities.tsx. Any outstanding loan is settled on sale.
export function facilityCashBack(
  g: FacilityOperatingType,
  currentMinute = g.minuteOperational ?? g.minuteCreated,
): number {
  if (g.yearsToBuildLeft === 0) {
    return (
      facilityBookValue(g, currentMinute) * (g.cashBackMultiplier ?? 1) -
      facilityLoanBalance(g) +
      (g.expansionInProgress?.cost ?? 0)
    );
  }
  // Cancellation unwinds the committed purchase. For a financed build this returns only the
  // down payment/equity because the outstanding loan is settled at the same time.
  return g.buildCost - facilityLoanBalance(g);
}
