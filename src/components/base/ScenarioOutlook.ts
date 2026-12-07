import { currencyForLocation } from "../../helpers/Currency";
import { formatMoneyConcise } from "../../helpers/Format";
import { MONTHS } from "../../Constants";
import { GameType, ScenarioType } from "../../Types";
import { MissionProjection } from "../../helpers/MissionProjection";
import { gameObjectiveResults } from "../../helpers/ObjectiveRules";
import { allowedBlackouts } from "../../helpers/ObjectiveGoalCopy";
import { objectiveValueText } from "../../helpers/ObjectivePresentation";
import { ProjectionView } from "../../helpers/Projection";
import {
  projectScore,
  ScoreProjectionType,
} from "../../helpers/ScoreProjection";

/** Before the first close, score the shared forecast rather than hiding the chart. */
export function scenarioScoreProjection(
  game: Pick<GameType, "monthlyHistory" | "startingYear" | "seed">,
  scenario: ScenarioType,
  forecast?: ProjectionView,
): ScoreProjectionType | null {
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
  return {
    actual: [0],
    projected: [...estimated.actual, ...estimated.projected],
    final: estimated.final,
  };
}

/** One dated failure list; the goal table continues to report recorded evidence. */
export function scenarioLossSummary(
  game: GameType,
  outlook: MissionProjection | undefined,
): {
  text: string;
  failures: { id: string; text: string }[];
  firstMonth?: number;
} {
  if (!outlook) return { text: "Updating forecast…", failures: [] };
  const currency = currencyForLocation(game.location, game.startingYear);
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
  if (!risks.length)
    return {
      text:
        outlook.status === "win" ? "Projected win." : "Forecast incomplete.",
      failures: [],
    };
  const objectives = new Map(
    gameObjectiveResults(game).map((row) => [row.id, row]),
  );
  const descriptions = risks.map((risk) => {
    let phrase: string;
    const result = objectives.get(risk.id);
    if (risk.id === "cash")
      phrase = `Cash below ${formatMoneyConcise(0, currency)}`;
    else if (risk.id === "survival")
      phrase = `More than ${allowedBlackouts(
        game.difficulty,
      )} of monthly demand left unserved 3 months in a row`;
    else if (result) {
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
    } else phrase = risk.label;
    const month = risk.failureMonth;
    const text =
      month === undefined
        ? `${phrase}.`
        : `${phrase} by ${MONTHS[month % 12]} ${game.startingYear + Math.floor(month / 12)}.`;
    return { id: risk.id, text };
  });
  const months = risks.flatMap((risk) =>
    risk.failureMonth === undefined ? [] : [risk.failureMonth],
  );
  return {
    text: descriptions.map((description) => description.text).join(" "),
    failures: descriptions,
    firstMonth: months.length ? Math.min(...months) : game.date.monthsElapsed,
  };
}
