import {
  isLegacyCampaignScenario,
  LEGACY_CAMPAIGN_ID,
  LEGACY_GENERATION_MONTHS,
  LEGACY_SCENARIOS,
} from "../data/LegacyCampaign";
import { summarizeHistory } from "./DateTime";
import { scoreVersionForScenario } from "./ScoreVersion";
import { CurrencyType, USD_CURRENCY } from "./Currency";
import {
  formatMoneyConcise,
  formatMoneyFull,
  formatRateCompact,
} from "./Format";
import { getRateInflationIndex } from "../data/Economy";
import {
  MonthlyHistoryType,
  BestScoreType,
  LegacyScoreCategoryType,
  ScenarioType,
  ScoreBreakdownType,
  ScoreCategoryType,
} from "../Types";

export function competitiveBestKey(scenarioId: number): string {
  return `v${scoreVersionForScenario(scenarioId)}:${scenarioId}`;
}
export function competitiveBest(
  bests: Record<string, BestScoreType> | undefined,
  scenarioId: number,
): BestScoreType | undefined {
  const best = bests?.[competitiveBestKey(scenarioId)];
  return best?.scoreVersion === scoreVersionForScenario(scenarioId) &&
    Number.isFinite(best.score)
    ? best
    : undefined;
}

// Current category headings and original labels for recorded historical results.
export const SCORE_LABELS: Record<
  ScoreCategoryType | LegacyScoreCategoryType,
  string
> = {
  service: "Service",
  financial: "Financial performance",
  environmental: "Environmental impact",
  supply: "electricity supplied",
  netWorth: "final net worth",
  customers: "final customers",
  rate: "electric rates",
  emissions: "emissions",
  blackouts: "blackouts",
};

/**
 * The label for a breakdown key. Breakdowns can arrive from saves and the leaderboard,
 * so an unrecognised key falls back to itself instead of rendering blank.
 */
export function scoreLabel(category: string): string {
  return (SCORE_LABELS as Record<string, string>)[category] || category;
}

/** A deliberately underfunded opening can have a higher long-run rate benchmark. */
export function scoredPublicRateTarget(
  scenario: Pick<ScenarioType, "dollarsPerkWh" | "publicRateTarget">,
): number {
  return scenario.publicRateTarget ?? scenario.dollarsPerkWh;
}

interface ScoreInputsType {
  summary: MonthlyHistoryType;
  blackoutsTWh: number;
  targetRate: number;
  effectiveRate: number;
}

interface ScoreTextContextType {
  currency: CurrencyType;
  dollarsPerkWh: number;
  // The emissions unit the player reads in, such as "1 megatonne"
  perEmissions: string;
}

interface ScoreRuleType {
  category: ScoreCategoryType;
  // Points per `per` units of `measure`; negative for a penalty
  points: number;
  per: number;
  measure: (inputs: ScoreInputsType) => number;
  // A category whose points aren't a straight `points * measure / per`
  score?: (inputs: ScoreInputsType) => number;
  text: (context: ScoreTextContextType, rule: ScoreRuleType) => string;
}

function pointsText(points: number): string {
  const magnitude = Math.abs(points);
  return `${magnitude} point${magnitude === 1 ? "" : "s"}`;
}

function earnOrLose(rule: ScoreRuleType): string {
  return `${rule.points < 0 ? "Lose" : "Earn"} ${pointsText(rule.points)}`;
}

const TWH = 1e12;
const BILLION = 1e9;

function supplyRule(points: number): ScoreRuleType {
  return {
    category: "service",
    points,
    per: TWH,
    measure: ({ summary }) => summary.supplyWh,
    text: (_context, rule) => `${earnOrLose(rule)} per TWh supplied.`,
  };
}

function emissionsRule(points: number): ScoreRuleType {
  return {
    category: "environmental",
    points,
    per: BILLION,
    measure: ({ summary }) => summary.kgco2e,
    text: ({ perEmissions }, rule) =>
      `${earnOrLose(rule)} per ${perEmissions} of greenhouse gas emissions.`,
  };
}

function blackoutsRule(points: number): ScoreRuleType {
  return {
    category: "service",
    points,
    per: 1,
    measure: ({ blackoutsTWh }) => blackoutsTWh,
    text: (_context, rule) => `${earnOrLose(rule)} per TWh of unmet demand.`,
  };
}

// A public utility earns this many points for each cent per kWh its lifetime average rate sits
// below the scenario's target, in starting-year dollars, and loses the same above it.
export const PUBLIC_RATE_POINTS_PER_CENT = 80;

/**
 * Every scored category for each ownership model, in the order the score screen lists them. The
 * formula in `computeScoreBreakdown` and the rule text players read are both generated from this
 * table, so the two can't drift apart.
 */
export const SCORE_RULES: Record<ScenarioType["ownership"], ScoreRuleType[]> = {
  Investor: [
    supplyRule(1),
    blackoutsRule(-8),
    {
      category: "financial",
      points: 40,
      per: BILLION,
      measure: ({ summary }) => summary.netWorth,
      text: ({ currency }, rule) =>
        `${earnOrLose(rule)} per ${currency.code === "USD" ? "$1 billion" : formatMoneyConcise(BILLION, currency)} of net worth at the end.`,
    },
    emissionsRule(-2),
  ],
  Public: [
    supplyRule(10),
    blackoutsRule(-10),
    {
      category: "financial",
      points: PUBLIC_RATE_POINTS_PER_CENT,
      per: 0.01,
      measure: ({ targetRate, effectiveRate }) => targetRate - effectiveRate,
      score: ({ targetRate, effectiveRate }) =>
        publicRateScore(targetRate, effectiveRate),
      text: ({ dollarsPerkWh, currency }, rule) =>
        `Earn ${pointsText(rule.points)} for each ${currency.code === "USD" ? formatMoneyConcise(0.01, currency) : formatMoneyFull(0.01, currency, 6)}/kWh your lifetime average rate is below the ${currency.code === "USD" ? `$${dollarsPerkWh}` : formatRateCompact(dollarsPerkWh, currency)}/kWh target; lose the same above it. Rates are measured in starting-year ${currency.code === "USD" ? "dollars" : currency.code}.`,
    },
    emissionsRule(-5),
  ],
};

// One point per listed GWh, dollars of closing net worth or tonnes emitted.
// Calibrated against the nine successive terms of the same company, including
// the unusually high heat rate of the first steam engines.
const termScales = [
  [0.4, 150000, 10000],
  [1, 500000, 5000],
  [1.5, 750000, 5000],
  [3, 1000000, 10000],
  [5, 1500000, 10000],
  [10, 3000000, 10000],
  [20, 5000000, 10000],
  [60, 20000000, 20000],
  [150, 100000000, 50000],
] as const;

function scoringRules(
  ownership: ScenarioType["ownership"],
  id?: number,
): ScoreRuleType[] {
  if (!isLegacyCampaignScenario(id)) return SCORE_RULES[ownership];
  const [gwh, dollars, tonnes] = termScales[id - LEGACY_CAMPAIGN_ID];
  const energy = gwh < 1 ? `${gwh * 1000} MWh` : `${gwh} GWh`;
  return [
    {
      ...supplyRule(1),
      per: gwh * 1e9,
      text: () => `Earn 1 point per ${energy} supplied.`,
    },
    {
      ...blackoutsRule(-8),
      per: gwh / 1000,
      text: () => `Lose 8 points per ${energy} of unmet demand.`,
    },
    {
      category: "financial",
      points: 1,
      per: dollars,
      measure: ({ summary }) => summary.netWorth,
      text: ({ currency }) =>
        `Earn 1 point per ${formatMoneyConcise(dollars, currency)} of net worth at the end of this term.`,
    },
    {
      ...emissionsRule(-1),
      per: tonnes * 1000,
    },
  ];
}

// The rules read as a list lead with what the player is chasing, which isn't the scoring order
const RULE_TEXT_ORDER: ScoreCategoryType[] = [
  "service",
  "financial",
  "environmental",
];

/** The point rule behind each score category, in the player's terms. */
export function scoreRuleText(
  ownership: ScenarioType["ownership"],
  dollarsPerkWh: number,
  perEmissions: string | ((kg: number) => string),
  currency: CurrencyType = USD_CURRENCY,
  scenarioId?: number,
): ScoreBreakdownText {
  const text: ScoreBreakdownText = {};
  const rules = scoringRules(ownership, scenarioId);
  for (const category of RULE_TEXT_ORDER) {
    text[category] = rules
      .filter((rule) => rule.category === category)
      .map((rule) =>
        rule.text(
          {
            dollarsPerkWh,
            perEmissions:
              typeof perEmissions === "string"
                ? perEmissions
                : perEmissions(rule.per),
            currency,
          },
          rule,
        ),
      )
      .join(" ");
  }
  return text;
}

export type ScoreBreakdownText = Partial<Record<ScoreCategoryType, string>>;

/**
 * The end-of-run scoring formula, factored out so the reducer and any UI that wants to show a
 * score (final or in-progress) call the same code. The rules come from `SCORE_RULES`, which also
 * writes the in-game description; the manual describes them separately and needs updating by hand.
 *
 * `revenueInStartingDollars` is the run's customer revenue in its starting year's dollars, from
 * `startingDollarRevenue` below. A public utility's target rate is authored in those dollars, and
 * judging nominal revenue against it would charge the player for inflation their costs already
 * pass through: over twenty years of 2.5% inflation, a rate that merely holds its real value ends
 * about 60% above the target.
 */
export function computeScoreBreakdown(
  scenario: ScenarioType,
  summary: MonthlyHistoryType,
  revenueInStartingDollars: number,
): ScoreBreakdownType {
  const blackoutsTWh =
    Math.max(0, summary.demandWh - summary.supplyWh) / 1000000000000;
  const targetRate = scoredPublicRateTarget(scenario);
  // A public utility that fails before supplying any electricity still needs a valid final score.
  // Its effective rate is unknowable, so leave that category neutral instead of dividing 0 / 0
  // and sending NaN to the score screen and Firestore.
  const effectiveRate = lifetimeRate(
    { revenue: revenueInStartingDollars, supplyWh: summary.supplyWh },
    targetRate,
  );
  const inputs: ScoreInputsType = {
    summary,
    blackoutsTWh,
    targetRate,
    effectiveRate,
  };
  const breakdown: ScoreBreakdownType = {};
  for (const rule of scoringRules(scenario.ownership, scenario.id)) {
    // Round each original contribution before grouping it: grouping must not change totals.
    const points = rule.score
      ? rule.score(inputs)
      : Math.round((rule.points * rule.measure(inputs)) / rule.per);
    breakdown[rule.category] = (breakdown[rule.category] ?? 0) + points;
  }
  return breakdown;
}

/** Campaign history is newest first. Score even a partial final term by its
 * calendar dates so a missing month never moves another CEO's results. */
export function legacyTermScore(index: number, history: MonthlyHistoryType[]) {
  const scenario = LEGACY_SCENARIOS[index];
  const summary = summarizeHistory(
    history,
    (row) =>
      row.year >= scenario.startingYear &&
      row.year < scenario.startingYear + LEGACY_GENERATION_MONTHS / 12,
  );
  return computeScoreBreakdown(scenario, summary, 0);
}

export function legacyCampaignScore(history: MonthlyHistoryType[]) {
  const total: ScoreBreakdownType = {};
  LEGACY_SCENARIOS.forEach((_, i) => {
    const term = legacyTermScore(i, history);
    for (const category of RULE_TEXT_ORDER)
      total[category] = (total[category] ?? 0) + (term[category] ?? 0);
  });
  return total;
}

/**
 * Customer revenue across completed months, each deflated to the run's starting-year dollars by the
 * inflation index in force that month. Every kWh then counts equally toward the lifetime average
 * rate, whichever year it was sold in.
 */
export function startingDollarRevenue(
  history: Pick<
    MonthlyHistoryType,
    "revenue" | "revenueExports" | "revenueGrants" | "year" | "month"
  >[],
  startingYear: number,
  seed: number,
): number {
  return history.reduce(
    (sum, entry) =>
      sum +
      customerSalesRevenue(entry) /
        getRateInflationIndex(
          { year: entry.year, monthNumber: entry.month },
          startingYear,
          seed,
        ),
    0,
  );
}

/** Income from customer bills alone; wholesale sales and grants do not raise their rate. */
export function customerSalesRevenue(
  history: Pick<
    MonthlyHistoryType,
    "revenue" | "revenueExports" | "revenueGrants"
  >,
): number {
  return (
    history.revenue -
    (history.revenueExports ?? 0) -
    (history.revenueGrants ?? 0)
  );
}

/** The rate category of a public utility's score, for a lifetime average `rate` in $/kWh. */
export function publicRateScore(targetRate: number, rate: number): number {
  return Math.round(PUBLIC_RATE_POINTS_PER_CENT * 100 * (targetRate - rate));
}

// Revenue per kWh supplied, or the target when nothing has been supplied yet, which leaves the
// rate category neutral instead of dividing 0 / 0
function lifetimeRate(
  totals: Pick<MonthlyHistoryType, "revenue" | "supplyWh">,
  targetRate: number,
): number {
  return totals.supplyWh > 0
    ? totals.revenue / (totals.supplyWh / 1000)
    : targetRate;
}

/**
 * The points a year of sales at `rate` contributes to a public utility's lifetime rate score.
 *
 * The final score decomposes exactly as a supply-weighted sum over the years played, and this is
 * one term of that sum: `PUBLIC_RATE_POINTS_PER_CENT * 100 * (target - rate) * share`, where
 * `share` is how much of the lifetime energy the coming year makes up. Two properties follow:
 *
 * - The sign is always the sign of `target - rate`. A rate above target reads as a loss every
 *   year it is in force, no matter what the lifetime average did last period, which is what the
 *   former change-based estimate got wrong.
 * - The magnitude shrinks as the record lengthens: a year of sales still matters, but less, the
 *   more has already been sold.
 *
 * The end-of-run score itself is judged on the lifetime average and is untouched by this; this
 * is the display's term for the year the player is choosing a rate for. `rate` is in today's
 * dollars and `inflationIndex` is today's index, which deflates it to the starting-year dollars
 * the target is authored in.
 */
export function publicRateYearContribution(
  targetRate: number,
  past: Pick<MonthlyHistoryType, "supplyWh">,
  next: Pick<MonthlyHistoryType, "supplyWh">,
  rate: number,
  inflationIndex = 1,
): number {
  const lifetimeWh = past.supplyWh + next.supplyWh;
  if (lifetimeWh <= 0) {
    // Nothing sold means no rate to judge, so the category stays neutral
    return 0;
  }
  const share = next.supplyWh / lifetimeWh;
  return Math.round(
    PUBLIC_RATE_POINTS_PER_CENT *
      100 *
      (targetRate - rate / inflationIndex) *
      share,
  );
}

export function totalScore(breakdown: ScoreBreakdownType): number {
  return Object.values(breakdown).reduce((a, b) => a + (b ?? 0), 0);
}
