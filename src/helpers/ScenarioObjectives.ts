import type { CompiledRuleObjective } from "../data/ScenarioRules";
import type {
  ObjectiveContext,
  ObjectiveMonthFacts,
  ObjectiveObservation,
  ObjectiveProgress,
  ObjectiveResult,
} from "../data/ScenarioObjectives";
import { getInflationIndex, getRateInflationIndex } from "../data/Economy";
import { bestReachableCustomers } from "./Customers";
import { customerSalesRevenue } from "./Scoring";
import { deriveExpandedSummary } from "./DateTime";
import { ruleDigest } from "./RuleIdentity";
import {
  isRuleJson,
  OBJECTIVE_METRICS,
  ruleDiagnostics,
  UNSAFE_MARKUP,
  UNSAFE_TEXT,
} from "./ScenarioRulesSchema";

import { OBJECTIVE_DEFINITIONS } from "./ScenarioObjectiveDefinitions";

export const objectiveDefinition = (
  metric: CompiledRuleObjective["metric"],
  objective?: CompiledRuleObjective,
): string =>
  metric === "utilityOwnership" &&
  objective?.metric === "utilityOwnership" &&
  objective.minUtilities !== undefined
    ? `Acquire at least ${objective.minUtilities} of the named utilities by the deadline.`
    : metric === "fuelRetirement" &&
        objective?.metric === "fuelRetirement" &&
        objective.commissionedBeforeYear !== undefined
      ? `Own no ${objective.fuel} equipment commissioned before ${objective.commissionedBeforeYear} at the deadline${objective.checkpoint ? "" : " or any later month close"}. Paused equipment counts; newer and unfinished equipment is excluded.`
      : OBJECTIVE_DEFINITIONS[metric];

const byId = (a: { id: string }, b: { id: string }) =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const nonnegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= min &&
  value <= max;
const text = (value: unknown, max: number): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= max &&
  !UNSAFE_MARKUP.test(value) &&
  !UNSAFE_TEXT.test(value);
const keysAre = (value: object, keys: readonly string[]) =>
  Object.keys(value).every((key) => keys.includes(key));

/** Retention records the preceding customer observations too, solely for reachability. */
function observationWindow(
  objective: CompiledRuleObjective,
  term: number,
  retentionAtDeadlineOnly = false,
): [number, number] {
  if (
    objective.metric === "customerRetention" ||
    objective.metric === "customerCount"
  )
    return [
      objective.metric === "customerRetention" && retentionAtDeadlineOnly
        ? objective.deadlineMonth
        : 0,
      objective.deadlineMonth,
    ];
  if (objective.metric === "fuelRetirement")
    return [
      objective.deadlineMonth,
      objective.checkpoint ? objective.deadlineMonth : term - 1,
    ];
  if ("deadlineMonth" in objective)
    return [objective.deadlineMonth, objective.deadlineMonth];
  return [objective.fromMonth, objective.throughMonth];
}

function requiredWindow(
  objective: CompiledRuleObjective,
  term: number,
): [number, number] {
  return objective.metric === "customerRetention" ||
    objective.metric === "customerCount"
    ? [objective.deadlineMonth, objective.deadlineMonth]
    : observationWindow(objective, term);
}

export function objectiveTarget(objective: CompiledRuleObjective): number {
  switch (objective.metric) {
    case "customerRetention":
      return objective.minRetainedShare;
    case "utilityOwnership":
      return objective.minUtilities ?? 1;
    case "emissionsBudget":
      return objective.budgetKgCO2e;
    case "emissionsPerDeliveredMWh":
      return objective.maxKgCO2ePerMWh;
    case "localFuelShare":
      return objective.minShare;
    case "fuelRetirement":
    case "assetRetirement":
      return 0;
    case "monthlyBilledRate":
      return objective.maxDollarsPerKWh;
    case "monthEndDebt":
      return objective.maxDebt;
    case "financialCoverage":
      return objective.minCoverage;
    case "customerCount":
      return objective.minCustomers;
    case "reserveMargin":
      return objective.minReserveW;
    case "efficiencySavings":
    case "demandServedShare":
      return objective.minShare;
  }
}

/** The single threshold comparison also validates claimed completion in saved debrief results. */
export function objectiveTargetMet(
  objective: CompiledRuleObjective,
  observed: number,
): boolean {
  if (!nonnegative(observed)) return false;
  const target = objectiveTarget(objective);
  return [
    "customerRetention",
    "localFuelShare",
    "utilityOwnership",
    "financialCoverage",
    "customerCount",
    "reserveMargin",
    "efficiencySavings",
    "demandServedShare",
  ].includes(objective.metric)
    ? observed >= target
    : observed <= target;
}

function initialEvidenceDigest(
  objective: CompiledRuleObjective,
  context: ObjectiveContext,
  baseline: number,
): string {
  return ruleDigest({
    objective,
    rulesDigest: context.rulesDigest,
    startingYear: context.startingYear,
    ...(context.moneyBasis ? { moneyBasis: context.moneyBasis } : {}),
    ...(context.monthOffset !== undefined
      ? { monthOffset: context.monthOffset }
      : {}),
    seed: context.seed,
    durationMonths: context.durationMonths,
    ownership: context.ownership,
    retentionBaseline: baseline,
    ...(context.retentionAtDeadlineOnly
      ? { retentionAtDeadlineOnly: true }
      : {}),
  });
}

const nextEvidenceDigest = (
  previous: string,
  observation: ObjectiveObservation,
) => ruleDigest({ previous, observation });

function progressChecksum(
  progress: Omit<ObjectiveProgress, "checksum">,
): string {
  return ruleDigest({
    version: progress.version,
    rulesDigest: progress.rulesDigest,
    retentionBaseline: progress.retentionBaseline,
    completedMonths: progress.completedMonths,
    entries: progress.entries.map(({ id, digest, duplicateMonths }) => ({
      id,
      digest,
      duplicateMonths,
    })),
  });
}

/** Hashes only new compact facts at month close; validation recomputes their complete chains. */
export function createObjectiveProgress(
  objectives: readonly CompiledRuleObjective[],
  context: ObjectiveContext,
  retentionBaseline: number,
): ObjectiveProgress {
  const plain: Omit<ObjectiveProgress, "checksum"> = {
    version: 1,
    rulesDigest: context.rulesDigest,
    retentionBaseline,
    completedMonths: 0,
    entries: [...objectives].sort(byId).map((objective) => ({
      id: objective.id,
      observations: [],
      duplicateMonths: [],
      digest: initialEvidenceDigest(objective, context, retentionBaseline),
    })),
  };
  return { ...plain, checksum: progressChecksum(plain) };
}

/** Rebind verified observations for a surviving objective to its revised scenario rules. */
export function keepObjectiveEvidence(
  progress: ObjectiveProgress,
  objective: CompiledRuleObjective,
  context: ObjectiveContext,
): ObjectiveProgress | null {
  const entry = progress.entries.find(({ id }) => id === objective.id);
  if (!entry) return null;
  const digest = entry.observations.reduce(
    nextEvidenceDigest,
    initialEvidenceDigest(objective, context, progress.retentionBaseline),
  );
  const plain = {
    ...progress,
    rulesDigest: context.rulesDigest,
    entries: [{ ...entry, digest }],
  };
  return { ...plain, checksum: progressChecksum(plain) };
}

/** A finished deadline keeps the customers admitted before that deadline, even after a merger. */
function retentionBaselineFor(
  objective: CompiledRuleObjective & { metric: "customerRetention" },
  context: ObjectiveContext,
  fallback: number,
): number {
  return context.retentionBaselines?.[objective.deadlineMonth] ?? fallback;
}

/** A transfer changes the aggregate baseline without rewriting completed monthly facts. */
export function rebaseObjectiveRetention(
  progress: ObjectiveProgress,
  objectives: readonly CompiledRuleObjective[],
  context: ObjectiveContext,
  retentionBaseline: number,
): ObjectiveProgress {
  if (progress.retentionBaseline === retentionBaseline) return progress;
  return withRetentionBaseline(
    progress,
    objectives,
    context,
    retentionBaseline,
  );
}

/**
 * A trusted save migration that rewrote the objective definitions rebinds the recorded monthly
 * facts to them. Returns null when an entry has no surviving definition.
 */
export function reissueObjectiveProgress(
  progress: ObjectiveProgress,
  objectives: readonly CompiledRuleObjective[],
  context: ObjectiveContext,
  retentionBaseline: number,
): ObjectiveProgress | null {
  const ids = new Set(objectives.map(({ id }) => id));
  if (!progress.entries.every(({ id }) => ids.has(id))) return null;
  return withRetentionBaseline(
    { ...progress, rulesDigest: context.rulesDigest },
    objectives,
    context,
    retentionBaseline,
  );
}

function withRetentionBaseline(
  progress: ObjectiveProgress,
  objectives: readonly CompiledRuleObjective[],
  context: ObjectiveContext,
  retentionBaseline: number,
): ObjectiveProgress {
  const definitions = new Map(
    objectives.map((objective) => [objective.id, objective]),
  );
  const entries = progress.entries.map((entry) => {
    const objective = definitions.get(entry.id)!;
    const observations: ObjectiveObservation[] = entry.observations.map(
      ([month, numerator, denominator]) => [
        month,
        numerator,
        objective.metric === "customerRetention" &&
        denominator !== null &&
        !(
          context.retentionAtDeadlineOnly &&
          context.completedMonths > objective.deadlineMonth
        )
          ? retentionBaselineFor(objective, context, retentionBaseline)
          : denominator,
      ],
    );
    const digest = observations.reduce(
      nextEvidenceDigest,
      initialEvidenceDigest(objective, context, retentionBaseline),
    );
    return { ...entry, observations, digest };
  });
  const plain = { ...progress, retentionBaseline, entries };
  return { ...plain, checksum: progressChecksum(plain) };
}

export function acquiredUtilityCount(
  objective: Extract<CompiledRuleObjective, { metric: "utilityOwnership" }>,
  ownedUtilities: readonly string[],
): number {
  return Math.min(
    objectiveTarget(objective),
    objective.targets.filter((target) => ownedUtilities.includes(target))
      .length,
  );
}

export function objectiveMonthObservation(
  objective: CompiledRuleObjective,
  facts: ObjectiveMonthFacts,
  context: ObjectiveContext,
  baseline: number,
): ObjectiveObservation {
  const row = facts.history;
  if (
    row.year * 12 + row.month - 1 !==
    context.startingYear * 12 + (context.monthOffset ?? 0) + facts.month
  )
    return [facts.month, null, null];
  let numerator: number | undefined;
  let denominator: number | undefined = 1;
  switch (objective.metric) {
    case "customerRetention":
      numerator = row.customers;
      denominator = retentionBaselineFor(objective, context, baseline);
      break;
    case "emissionsBudget":
      numerator = row.kgco2e;
      break;
    case "emissionsPerDeliveredMWh":
      numerator = row.kgco2e;
      denominator = row.supplyWh / 1e6;
      break;
    case "localFuelShare": {
      const delivered = row.deliveredWhByFuel;
      numerator =
        delivered &&
        objective.fuels.reduce((sum, fuel) => sum + (delivered[fuel] ?? 0), 0);
      denominator =
        delivered &&
        Object.values(delivered).reduce(
          (sum, amount) => sum + (amount ?? 0),
          0,
        );
      if (
        delivered &&
        Object.values(delivered).some((amount) => !nonnegative(amount))
      )
        numerator = undefined;
      break;
    }
    case "utilityOwnership":
      numerator =
        facts.ownedUtilities === undefined
          ? undefined
          : acquiredUtilityCount(objective, facts.ownedUtilities);
      break;
    case "assetRetirement":
      numerator =
        facts.ownedAssetIds === undefined
          ? undefined
          : objective.assetIds.filter((asset) =>
              facts.ownedAssetIds!.includes(asset),
            ).length;
      break;
    case "fuelRetirement": {
      const cohorts = facts.ownedVintageFuels?.filter(
        (cohort) =>
          cohort.fuel === objective.fuel &&
          cohort.commissionedBeforeYear === objective.commissionedBeforeYear,
      );
      numerator =
        objective.commissionedBeforeYear === undefined
          ? facts.ownedFuels === undefined
            ? undefined
            : (facts.ownedFuels[objective.fuel] ?? 0)
          : cohorts?.length === 1
            ? cohorts[0].count
            : undefined;
      break;
    }
    case "financialCoverage":
      numerator =
        objective.basis === "cash"
          ? Math.max(0, row.cash)
          : customerSalesRevenue(row) + (row.revenueExports ?? 0);
      denominator = deriveExpandedSummary(row).expenses;
      break;
    case "customerCount":
      numerator = row.customers;
      break;
    case "reserveMargin":
      numerator =
        row.minimumSupplyMarginW === undefined
          ? undefined
          : Math.max(0, row.minimumSupplyMarginW);
      break;
    case "efficiencySavings":
      numerator = row.efficiencySavedWh;
      denominator = row.efficiencyEligibleWh;
      break;
    case "demandServedShare":
      denominator = objective.hours ? row.eveningDemandWh : row.demandWh;
      numerator = objective.hours
        ? denominator === undefined || row.eveningUnservedWh === undefined
          ? undefined
          : denominator - row.eveningUnservedWh
        : Math.min(row.supplyWh, row.demandWh);
      break;
    case "monthlyBilledRate":
      numerator =
        customerSalesRevenue(row) /
        (context.moneyBasis === "nominal"
          ? 1
          : getRateInflationIndex(
              { year: row.year, monthNumber: row.month },
              context.startingYear,
              context.seed,
            ));
      denominator = row.supplyWh / 1000;
      break;
    case "monthEndDebt":
      numerator =
        facts.debtPrincipal === undefined
          ? undefined
          : facts.debtPrincipal /
            (context.moneyBasis === "nominal"
              ? 1
              : getInflationIndex(
                  { year: row.year, monthNumber: row.month },
                  context.startingYear,
                  context.seed,
                ));
      break;
  }
  return [
    facts.month,
    nonnegative(numerator) ? numerator : null,
    nonnegative(denominator) ? denominator : null,
  ];
}

export function recordObjectiveMonth(
  progress: ObjectiveProgress,
  objectives: readonly CompiledRuleObjective[],
  facts: ObjectiveMonthFacts,
  context: ObjectiveContext,
): ObjectiveProgress {
  if (!integer(facts.month, 0, context.durationMonths - 1)) return progress;
  const definitions = new Map(
    objectives.map((objective) => [objective.id, objective]),
  );
  const entries = progress.entries.map((entry) => {
    const objective = definitions.get(entry.id);
    if (!objective) return entry;
    const [first, last] = observationWindow(
      objective,
      context.durationMonths,
      context.retentionAtDeadlineOnly,
    );
    if (facts.month < first || facts.month > last) return entry;
    if (
      entry.observations.some((observation) => observation[0] === facts.month)
    ) {
      return {
        ...entry,
        duplicateMonths: [
          ...new Set([...entry.duplicateMonths, facts.month]),
        ].sort((a, b) => a - b),
      };
    }
    const observation = objectiveMonthObservation(
      objective,
      facts,
      context,
      progress.retentionBaseline,
    );
    const observations = [...entry.observations, observation].sort(
      (a, b) => a[0] - b[0],
    );
    let digest = entry.digest;
    if (observations[observations.length - 1] === observation)
      digest = nextEvidenceDigest(digest, observation);
    else {
      digest = initialEvidenceDigest(
        objective,
        context,
        progress.retentionBaseline,
      );
      observations.forEach((value) => {
        digest = nextEvidenceDigest(digest, value);
      });
    }
    return { ...entry, observations, digest };
  });
  const plain: Omit<ObjectiveProgress, "checksum"> = {
    ...progress,
    entries,
    completedMonths: Math.max(progress.completedMonths, facts.month + 1),
  };
  return { ...plain, checksum: progressChecksum(plain) };
}

export function evaluateScenarioObjectives(
  objectives: readonly CompiledRuleObjective[],
  progress: ObjectiveProgress,
  context: ObjectiveContext,
): ObjectiveResult[] {
  return [...objectives].sort(byId).map((objective) => {
    const [first, last] = requiredWindow(objective, context.durationMonths);
    const entry = progress.entries.find((value) => value.id === objective.id);
    const observed =
      entry?.observations.filter(
        ([month]) =>
          month >= first && month <= last && month < context.completedMonths,
      ) ?? [];
    const elapsed = Math.max(
      0,
      Math.min(last + 1, context.completedMonths) - first,
    );
    const requiredMonths = last - first + 1;
    const result: ObjectiveResult = {
      objective,
      id: objective.id,
      metric: objective.metric,
      label: objective.label,
      required: objective.required,
      definition: objectiveDefinition(objective.metric, objective),
      target: objectiveTarget(objective),
      observedMonths: observed.length,
      requiredMonths,
      status:
        context.completedMonths <=
        ((objective.metric === "customerRetention" &&
          !context.retentionAtDeadlineOnly) ||
        objective.metric === "customerCount"
          ? 0
          : first)
          ? "pending"
          : "inProgress",
    };
    const windowRatio =
      objective.metric === "emissionsPerDeliveredMWh" ||
      objective.metric === "localFuelShare" ||
      objective.metric === "efficiencySavings" ||
      (objective.metric === "financialCoverage" &&
        objective.basis === "revenue");
    const permitsZeroDenominator =
      objective.metric === "financialCoverage" ||
      objective.metric === "demandServedShare";
    let invalid = observed.some(
      ([, numerator, denominator]) =>
        numerator === null ||
        denominator === null ||
        (!windowRatio && !permitsZeroDenominator && denominator === 0),
    );
    const duplicate = entry?.duplicateMonths.some(
      (month) =>
        month >= first && month <= last && month < context.completedMonths,
    );
    const incomplete = observed.length !== elapsed || duplicate;
    const ended = context.completedMonths > last;
    const observedRatios = observed
      .filter(
        (value): value is [number, number, number] =>
          value[1] !== null && value[2] !== null && value[2] > 0,
      )
      .map(([, numerator, denominator]) => numerator / denominator);
    if (observedRatios.some((value) => !Number.isFinite(value))) invalid = true;
    const ratios = observedRatios.filter(Number.isFinite);
    const numeratorTotal = observed.reduce(
      (total, row) => total + (row[1] ?? 0),
      0,
    );
    const denominatorTotal = observed.reduce(
      (total, row) => total + (row[2] ?? 0),
      0,
    );
    if (!Number.isFinite(numeratorTotal) || !Number.isFinite(denominatorTotal))
      invalid = true;
    if (
      windowRatio &&
      !permitsZeroDenominator &&
      observed.length &&
      denominatorTotal === 0
    )
      invalid = true;
    if (objective.metric === "demandServedShare")
      for (const [, numerator, denominator] of observed)
        if (numerator === 0 && denominator === 0) ratios.push(1);
    let failed = false;
    switch (objective.metric) {
      case "customerRetention": {
        const latest = entry?.observations
          .filter(([month]) => month < context.completedMonths)
          .slice(-1)[0];
        if (
          latest?.[1] !== null &&
          latest?.[1] !== undefined &&
          latest[2] !== null &&
          latest[2] > 0
        ) {
          result.observed = latest[1] / latest[2];
          const remaining = Math.max(0, objective.deadlineMonth - latest[0]);
          failed =
            latest[0] === objective.deadlineMonth
              ? !objectiveTargetMet(objective, result.observed)
              : !objective.checkpoint &&
                !context.retentionAtDeadlineOnly &&
                bestReachableCustomers(
                  latest[1],
                  remaining,
                  context.ownership,
                  context.marketSize,
                ) <
                  latest[2] * result.target;
        }
        break;
      }
      case "emissionsBudget":
        if (observed.length && Number.isFinite(numeratorTotal))
          result.observed = numeratorTotal;
        failed =
          (!objective.checkpoint || ended) &&
          result.observed !== undefined &&
          !objectiveTargetMet(objective, result.observed);
        break;
      case "emissionsPerDeliveredMWh":
      case "localFuelShare":
      case "efficiencySavings":
        if (
          observed.length &&
          denominatorTotal > 0 &&
          Number.isFinite(numeratorTotal / denominatorTotal)
        )
          result.observed = numeratorTotal / denominatorTotal;
        failed =
          ended &&
          !invalid &&
          !incomplete &&
          result.observed !== undefined &&
          !objectiveTargetMet(objective, result.observed);
        break;
      case "financialCoverage": {
        if (observed.length) {
          const coverage =
            objective.basis === "revenue"
              ? denominatorTotal > 0
                ? numeratorTotal / denominatorTotal
                : result.target
              : ratios.length
                ? Math.min(...ratios)
                : result.target;
          if (Number.isFinite(coverage)) result.observed = coverage;
          else invalid = true;
        }
        failed =
          objective.basis === "revenue"
            ? ended &&
              !invalid &&
              !incomplete &&
              result.observed !== undefined &&
              !objectiveTargetMet(objective, result.observed)
            : ratios.some((value) => !objectiveTargetMet(objective, value));
        break;
      }
      case "reserveMargin":
      case "demandServedShare":
        if (ratios.length) result.observed = Math.min(...ratios);
        failed = ratios.some((value) => !objectiveTargetMet(objective, value));
        break;
      case "customerCount": {
        const latest = entry?.observations
          .filter(([month]) => month < context.completedMonths)
          .slice(-1)[0];
        if (
          latest?.[1] !== null &&
          latest?.[1] !== undefined &&
          latest[2] === 1
        ) {
          result.observed = latest[1];
          failed =
            latest[0] === objective.deadlineMonth &&
            !objectiveTargetMet(objective, result.observed);
        }
        break;
      }
      case "utilityOwnership":
        if (ratios.length) result.observed = Math.min(...ratios);
        failed =
          ended &&
          ratios.some((value) => !objectiveTargetMet(objective, value));
        break;
      case "assetRetirement":
      case "fuelRetirement":
      case "monthlyBilledRate":
      case "monthEndDebt":
        if (ratios.length) result.observed = Math.max(...ratios);
        failed = ratios.some((value) => !objectiveTargetMet(objective, value));
        break;
    }
    if (objective.checkpoint && !ended) failed = false;
    if (failed) {
      result.status = "failed";
      result.reason =
        objective.metric === "customerRetention" && !ended
          ? "The required customer count cannot be reached by the deadline, even with the fastest possible growth."
          : {
              customerRetention:
                "Customers at the deadline were below the required share of starting customers.",
              emissionsBudget:
                "Recorded emissions already exceed the total window budget.",
              emissionsPerDeliveredMWh:
                "Window emissions per delivered customer MWh exceed the required ceiling.",
              localFuelShare:
                "The selected local fuels delivered less than the required share of local electricity.",
              fuelRetirement:
                "An asset of this fuel remained owned at a required month close.",
              monthlyBilledRate:
                "At least one completed month billed more than the starting-year rate ceiling.",
              monthEndDebt:
                "Loan principal at a completed month close exceeded the starting-year ceiling.",
              utilityOwnership:
                "Fewer than the required number of utilities were acquired by the deadline.",
              assetRetirement:
                "A named asset remained owned at the retirement deadline.",
              financialCoverage:
                objective.metric === "financialCoverage" &&
                objective.basis === "cash"
                  ? "Closing cash covered less than the required operating expenses in a completed month."
                  : "Revenue over the window did not cover the required operating expenses.",
              customerCount:
                "Customers at the deadline were below the published growth target.",
              reserveMargin:
                "Reachable supply headroom fell below the required amount in a completed month.",
              efficiencySavings:
                "Measured efficiency savings were below the required share of eligible consumption.",
              demandServedShare:
                "A completed month's demand served was below the required share in the specified hours.",
            }[objective.metric];
    } else if (
      invalid ||
      incomplete ||
      (ended && observed.length !== requiredMonths)
    ) {
      result.status = "unverifiable";
      result.reason = duplicate
        ? "More than one completed record exists for a required month."
        : invalid
          ? "A required observation is unavailable or has a zero denominator."
          : "Exactly one completed record is required for every elapsed month in the objective window.";
    } else if (ended) result.status = "completed";
    return result;
  });
}

function validCompiledObjective(
  value: unknown,
): value is CompiledRuleObjective {
  if (!value || typeof value !== "object" || !isRuleJson(value)) return false;
  const objective = value as CompiledRuleObjective;
  if (
    !OBJECTIVE_METRICS.includes(objective.metric) ||
    typeof objective.required !== "boolean" ||
    (objective.inherited !== undefined &&
      typeof objective.inherited !== "boolean")
  )
    return false;
  const { inherited: _inherited, ...authored } = objective;
  const normalized: Record<string, unknown> = { ...authored };
  if ("deadlineMonth" in objective)
    normalized.deadlineMonth = objective.deadlineMonth + 1;
  else {
    normalized.fromMonth = objective.fromMonth + 1;
    normalized.throughMonth = objective.throughMonth + 1;
  }
  if (objective.metric === "emissionsBudget") {
    normalized.budgetTonnesCO2e = objective.budgetKgCO2e / 1000;
    delete normalized.budgetKgCO2e;
  }
  if (objective.metric === "monthEndDebt") {
    normalized.maxDebtDollars = objective.maxDebt;
    delete normalized.maxDebt;
  }
  return ruleDiagnostics({ objectives: [normalized] }).length === 0;
}

/** Structural validation for persisted debriefs, whose source monthly facts may no longer exist. */
export function validObjectiveResult(value: unknown): value is ObjectiveResult {
  if (
    !value ||
    typeof value !== "object" ||
    !isRuleJson(value) ||
    !keysAre(value, [
      "objective",
      "id",
      "metric",
      "label",
      "required",
      "definition",
      "status",
      "observed",
      "target",
      "observedMonths",
      "requiredMonths",
      "reason",
    ])
  )
    return false;
  const result = value as ObjectiveResult;
  return (
    validCompiledObjective(result.objective) &&
    result.id === result.objective.id &&
    result.metric === result.objective.metric &&
    result.label === result.objective.label &&
    result.required === result.objective.required &&
    result.definition ===
      objectiveDefinition(result.metric, result.objective) &&
    ["pending", "inProgress", "completed", "failed", "unverifiable"].includes(
      result.status,
    ) &&
    result.target === objectiveTarget(result.objective) &&
    (result.observed === undefined || nonnegative(result.observed)) &&
    integer(result.requiredMonths, 1, 1200) &&
    (result.objective.metric === "fuelRetirement" &&
    !result.objective.checkpoint
      ? result.requiredMonths <= 1200 - result.objective.deadlineMonth
      : result.requiredMonths ===
        ("deadlineMonth" in result.objective
          ? 1
          : result.objective.throughMonth - result.objective.fromMonth + 1)) &&
    integer(result.observedMonths, 0, result.requiredMonths) &&
    (result.status !== "completed" ||
      (result.observedMonths === result.requiredMonths &&
        result.observed !== undefined &&
        objectiveTargetMet(result.objective, result.observed))) &&
    (result.reason === undefined || text(result.reason, 1000))
  );
}

export function validObjectiveProgress(
  value: unknown,
  objectives: readonly CompiledRuleObjective[],
  context: ObjectiveContext,
): value is ObjectiveProgress {
  if (
    !value ||
    typeof value !== "object" ||
    !isRuleJson(value) ||
    !keysAre(value, [
      "version",
      "rulesDigest",
      "retentionBaseline",
      "completedMonths",
      "entries",
      "checksum",
    ])
  )
    return false;
  const progress = value as ObjectiveProgress;
  if (
    progress.version !== 1 ||
    progress.rulesDigest !== context.rulesDigest ||
    !nonnegative(progress.retentionBaseline) ||
    !integer(progress.completedMonths, 0, context.durationMonths) ||
    progress.completedMonths !== context.completedMonths ||
    !Array.isArray(progress.entries) ||
    progress.entries.length !== objectives.length ||
    objectives.length > 16 ||
    !/^sha256-[a-f0-9]{64}$/.test(progress.checksum)
  )
    return false;
  const sorted = [...objectives].sort(byId);
  for (let index = 0; index < sorted.length; index++) {
    const objective = sorted[index],
      entry = progress.entries[index];
    if (
      !validCompiledObjective(objective) ||
      !entry ||
      typeof entry !== "object" ||
      !keysAre(entry, ["id", "observations", "digest", "duplicateMonths"]) ||
      entry.id !== objective.id ||
      !Array.isArray(entry.observations) ||
      entry.observations.length > 1200 ||
      !Array.isArray(entry.duplicateMonths) ||
      entry.duplicateMonths.length > 1200 ||
      !/^sha256-[a-f0-9]{64}$/.test(entry.digest)
    )
      return false;
    const [first, last] = observationWindow(
      objective,
      context.durationMonths,
      context.retentionAtDeadlineOnly,
    );
    let previous = -1,
      digest = initialEvidenceDigest(
        objective,
        context,
        progress.retentionBaseline,
      );
    let numeratorTotal = 0,
      denominatorTotal = 0;
    for (const observation of entry.observations) {
      if (
        !Array.isArray(observation) ||
        observation.length !== 3 ||
        !integer(
          observation[0],
          first,
          Math.min(last, context.completedMonths - 1),
        ) ||
        observation[0] <= previous ||
        observation
          .slice(1)
          .some((number) => number !== null && !nonnegative(number))
      )
        return false;
      previous = observation[0];
      const [, numerator, denominator] = observation;
      if (numerator !== null && denominator !== null) {
        numeratorTotal += numerator;
        denominatorTotal += denominator;
        if (
          !Number.isFinite(numeratorTotal) ||
          !Number.isFinite(denominatorTotal) ||
          (denominator > 0 && !Number.isFinite(numerator / denominator)) ||
          ([
            "emissionsBudget",
            "fuelRetirement",
            "monthEndDebt",
            "utilityOwnership",
            "assetRetirement",
            "customerCount",
            "reserveMargin",
          ].includes(objective.metric) &&
            denominator !== 1) ||
          (objective.metric === "customerRetention" &&
            denominator !==
              retentionBaselineFor(
                objective,
                context,
                progress.retentionBaseline,
              )) ||
          (objective.metric === "fuelRetirement" &&
            !Number.isSafeInteger(numerator)) ||
          (objective.metric === "utilityOwnership" &&
            !integer(numerator, 0, objectiveTarget(objective))) ||
          ([
            "localFuelShare",
            "efficiencySavings",
            "demandServedShare",
          ].includes(objective.metric) &&
            numerator > denominator * (1 + 1e-12))
        )
          return false;
      }
      digest = nextEvidenceDigest(digest, observation);
    }
    if (
      digest !== entry.digest ||
      entry.duplicateMonths.some(
        (month, i) =>
          !integer(month, first, Math.min(last, context.completedMonths - 1)) ||
          (i > 0 && month <= entry.duplicateMonths[i - 1]) ||
          !entry.observations.some((row) => row[0] === month),
      )
    )
      return false;
  }
  return progressChecksum(progress) === progress.checksum;
}
