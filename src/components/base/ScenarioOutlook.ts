import type { ObjectiveResult } from "../../data/ScenarioObjectives";
import { currencyForLocation, type CurrencyType } from "../../helpers/Currency";
import { formatMoneyConcise } from "../../helpers/Format";
import { MONTHS } from "../../Constants";
import { GameType, MonthlyHistoryType, ScenarioType } from "../../Types";
import { MissionProjection } from "../../helpers/MissionProjection";
import { gameObjectiveResults } from "../../helpers/ObjectiveRules";
import { allowedBlackouts } from "../../helpers/ObjectiveGoalCopy";
import { objectiveValueText } from "../../helpers/ObjectivePresentation";
import { ProjectionView } from "../../helpers/Projection";
import {
  MINUTES_PER_MONTH,
  reduceHistories,
  summarizeTimeline,
} from "../../helpers/DateTime";
import {
  projectScore,
  ScoreProjectionType,
} from "../../helpers/ScoreProjection";

const monthKey = (row: MonthlyHistoryType) => row.year * 12 + row.month;

const datedMonth = (row: MonthlyHistoryType) =>
  row.year > 0 && row.month >= 1 && row.month <= 12;

/**
 * Completed months, then the open month and the months the forecast still has in front of it.
 *
 * The open month is the hours already played plus the forecast of the hours still to come, so a
 * rate set this month is in the outlook before the month closes. Later months come from the same
 * forecast. Past the forecast horizon, `projectScore` carries that pace to the end of the term.
 */
function scorePath(
  history: MonthlyHistoryType[],
  forecast: ProjectionView,
  startingYear: number,
  room: number,
): MonthlyHistoryType[] {
  const completed = [...history].reverse();
  const closed = new Set(completed.map(monthKey));
  if (room <= 0) return completed;
  const open = scenarioOpenMonth(forecast, startingYear);
  const openKey = open && datedMonth(open) ? monthKey(open) : undefined;
  const upcoming = [
    ...(open && openKey !== undefined && !closed.has(openKey) ? [open] : []),
    ...forecast.financeProjected.filter(
      (row) =>
        datedMonth(row) &&
        !closed.has(monthKey(row)) &&
        (openKey === undefined || monthKey(row) > openKey),
    ),
  ];
  return [...completed, ...upcoming.slice(0, room)];
}

export function scenarioOpenMonth(
  forecast: ProjectionView,
  startingYear: number,
  objectiveMeters = false,
): MonthlyHistoryType | undefined {
  const now = forecast.forecast[0]?.minute;
  if (now === undefined) return undefined;

  const openStart = Math.floor(now / MINUTES_PER_MONTH) * MINUTES_PER_MONTH;
  const openEnd = openStart + MINUTES_PER_MONTH;
  const played = forecast.cashBaseline.filter(
    (tick) => tick.minute >= openStart && tick.minute < now,
  );
  const ahead = forecast.forecast.filter(
    (tick) => tick.minute >= now && tick.minute < openEnd,
  );
  if (played.length && ahead.length) {
    // Played and projected ticks can have different durations. Summarize each
    // cadence separately and keep a missing legacy observation missing.
    const past = summarizeTimeline(
      played,
      startingYear,
      undefined,
      objectiveMeters,
    );
    const future = summarizeTimeline(
      ahead,
      startingYear,
      undefined,
      objectiveMeters,
    );
    if (objectiveMeters) {
      for (const meter of [
        "efficiencySavedWh",
        "efficiencyEligibleWh",
        "eveningDemandWh",
        "eveningUnservedWh",
      ] as const) {
        if (past[meter] === undefined || future[meter] === undefined)
          delete past[meter];
        else past[meter] += future[meter];
      }
    }
    return reduceHistories(past, future);
  }
  if (ahead.length)
    return summarizeTimeline(ahead, startingYear, undefined, objectiveMeters);
  if (played.length)
    return summarizeTimeline(played, startingYear, undefined, objectiveMeters);
  return undefined;
}

// Before the first close the chart starts at zero, ahead of the forecast.
function initialScore(estimated: ScoreProjectionType): ScoreProjectionType {
  return {
    actual: [0],
    projected: [...estimated.actual, ...estimated.projected],
    breakdowns: [
      { service: 0, financial: 0, environmental: 0 },
      ...estimated.breakdowns,
    ],
    final: estimated.final,
  };
}

/**
 * The score through the end of the term if the forecast holds, including the rate in force now.
 *
 * A public utility's score moves with its lifetime average rate, so raising the rate can lower
 * the score even while cash rises. Completed months stay on the record. Before the first close,
 * and whenever the forecast has not arrived, the chart still has a line: the forecast alone, or
 * the recent pace when that is all there is.
 */
export function scenarioScoreProjection(
  game: Pick<GameType, "monthlyHistory" | "startingYear" | "seed">,
  scenario: ScenarioType,
  forecast?: ProjectionView,
): ScoreProjectionType | null {
  const room = Math.max(
    0,
    scenario.durationMonths - game.monthlyHistory.length,
  );
  if (
    forecast?.forecast.length &&
    forecast.financeProjected.length &&
    room > 0
  ) {
    const path = scorePath(
      game.monthlyHistory,
      forecast,
      game.startingYear,
      room,
    );
    const estimated = projectScore(
      scenario,
      [...path].reverse(),
      game.startingYear,
      game.seed,
    );
    if (estimated) {
      const recorded = game.monthlyHistory.length;
      if (recorded === 0) return initialScore(estimated);
      return {
        breakdowns: estimated.breakdowns,
        actual: estimated.actual.slice(0, recorded),
        projected: [
          ...estimated.actual.slice(recorded),
          ...estimated.projected,
        ],
        final: estimated.final,
      };
    }
  }

  const recorded = projectScore(
    scenario,
    game.monthlyHistory,
    game.startingYear,
    game.seed,
  );
  if (recorded) return recorded;
  if (!forecast?.financeProjected.length) return null;
  const estimated = projectScore(
    scenario,
    forecast.financeProjected.slice(0, scenario.durationMonths).reverse(),
    game.startingYear,
    game.seed,
  )!;
  return initialScore(estimated);
}

/** Keep raw objective targets across the worker boundary so each viewer can format them. */
export type ScenarioLossReason = { id: string; by?: string } & (
  | { kind: "cash" }
  | ({ kind: "objective" } & Pick<ObjectiveResult, "objective" | "target">)
  | { kind: "other"; phrase: string }
);

export function scenarioLossReasons(
  game: GameType,
  outlook: MissionProjection,
) {
  const risks = outlook.requirements
    .filter(
      (row) =>
        row.required && (row.status === "at-risk" || row.status === "failed"),
    )
    .sort(
      (a, b) =>
        Number(b.status === "failed") - Number(a.status === "failed") ||
        (a.failureMonth ?? Infinity) - (b.failureMonth ?? Infinity),
    );
  if (!risks.length) return { reasons: [] };
  const objectives = new Map(
    gameObjectiveResults(game).map((row) => [row.id, row]),
  );
  const reasons = risks.map((risk): ScenarioLossReason => {
    const month = risk.failureMonth;
    const base = {
      id: risk.id,
      by:
        month === undefined
          ? undefined
          : `${MONTHS[month % 12]} ${game.startingYear + Math.floor(month / 12)}`,
    };
    if (risk.id === "cash") return { ...base, kind: "cash" };
    if (risk.id === "survival")
      return {
        ...base,
        kind: "other",
        phrase: `More than ${allowedBlackouts(game.difficulty)} of monthly demand left unserved 3 months in a row`,
      };
    const result = objectives.get(risk.id);
    return result
      ? {
          ...base,
          kind: "objective",
          objective: result.objective,
          target: result.target,
        }
      : { ...base, kind: "other", phrase: risk.label };
  });
  const months = risks.flatMap((risk) =>
    risk.failureMonth === undefined ? [] : [risk.failureMonth],
  );
  return {
    reasons,
    firstMonth: months.length ? Math.min(...months) : game.date.monthsElapsed,
  };
}

export function scenarioLossText(
  result: ScenarioLossReason,
  currency: CurrencyType,
): string {
  let phrase: string;
  if (result.kind === "cash")
    phrase = `Cash below ${formatMoneyConcise(0, currency)}`;
  else if (result.kind === "other") phrase = result.phrase;
  else {
    const objective = result.objective;
    const target = objectiveValueText(
      objective,
      result.target,
      undefined,
      3,
      currency,
    );
    switch (objective.metric) {
      case "customerRetention":
        phrase = `Under ${target} of customers kept`;
        break;
      case "emissionsBudget":
        phrase = `Emissions >${target}`;
        break;
      case "emissionsPerDeliveredMWh":
        phrase = `Emissions intensity >${target}`;
        break;
      case "localFuelShare":
        phrase = `${objective.fuels.join("/")} share <${target}`;
        break;
      case "fuelRetirement":
        phrase = `${objective.fuel}${objective.commissionedBeforeYear === undefined ? "" : ` commissioned before ${objective.commissionedBeforeYear}`} still owned`;
        break;
      case "monthlyBilledRate":
        phrase = `Billed rate >${target}`;
        break;
      case "utilityOwnership":
        phrase = "Too few utilities acquired by the deadline";
        break;
      case "assetRetirement":
        phrase = "A named asset is still owned";
        break;
      case "monthEndDebt":
        phrase = `Debt >${target}`;
        break;
      case "financialCoverage":
        phrase = `${objective.basis === "cash" ? "Cash" : "Revenue"} <${target}`;
        break;
      case "customerCount":
        phrase = `Fewer than ${target}`;
        break;
      case "reserveMargin":
        phrase = `Reserve <${target}`;
        break;
      case "efficiencySavings":
        phrase = `Efficiency savings <${target}`;
        break;
      case "demandServedShare":
        phrase = `${objective.hours ? "Evening demand" : "Demand"} served <${target}`;
        break;
    }
  }
  return result.by ? `${phrase} by ${result.by}.` : `${phrase}.`;
}

/** One dated failure list; the goal table continues to report recorded evidence. */
export function scenarioLossSummary(
  game: GameType,
  outlook: MissionProjection | undefined,
  currency = currencyForLocation(game.location, game.startingYear),
): {
  text: string;
  failures: { id: string; text: string }[];
  firstMonth?: number;
} {
  if (!outlook) return { text: "Updating forecast…", failures: [] };

  const { reasons, firstMonth } = scenarioLossReasons(game, outlook);
  if (!reasons.length)
    return {
      text:
        outlook.status === "win" ? "Projected win." : "Forecast incomplete.",
      failures: [],
    };
  const failures = reasons.map((reason) => ({
    id: reason.id,
    text: scenarioLossText(reason, currency),
  }));
  return {
    text: failures.map(({ text }) => text).join(" "),
    failures,
    firstMonth,
  };
}
