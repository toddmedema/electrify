import {
  currencyByCode,
  currencyForLocation,
  USD_CURRENCY,
} from "../../helpers/Currency";
import { getScenarioLocation } from "../../helpers/Locations";
import { useMoney } from "./CurrencyContext";
import { getScenario } from "../../data/Scenarios";
import { Box, Typography } from "@mui/material";
import { VictoryDebriefType, VictoryType } from "../../Types";
import ScoreIcon from "./ScoreIcon";
import ConceptIcon from "./ConceptIcon";
import {
  formatCustomerCount,
  formatScore,
  formatRankedScore,
  formatSummaryPercent,
} from "../../helpers/SummaryFormat";
import { scoreLabel } from "../../helpers/Scoring";
import { formatLargeMassSignificant } from "../../helpers/Units";
import { useUnits } from "./UnitsContext";
import FinishedObjective from "./FinishedObjective";

export function resultTitle(
  result: Pick<VictoryType, "outcome" | "endTitle">,
): string {
  if (result.outcome === "bankrupt" || result.outcome === "fired") {
    return (
      result.endTitle ||
      (result.outcome === "bankrupt" ? "Bankrupt!" : "Fired!")
    );
  }
  return !result.endTitle ||
    /^mission complete!?$/i.test(result.endTitle.trim())
    ? "Mission complete"
    : result.endTitle;
}

export function ResultScore({
  result,
}: {
  result: Pick<VictoryType, "score" | "breakdown"> &
    Partial<Pick<VictoryType, "ranked" | "challenge">>;
}): React.JSX.Element {
  const total =
    result.ranked || result.challenge
      ? formatRankedScore(result.score)
      : formatScore(result.score);
  return (
    <>
      <Typography
        className="victoryScore"
        variant="h4"
        component="p"
        aria-label={`Final score ${total} points`}
      >
        {total} points
      </Typography>
      <dl className="victoryScoreBreakdown">
        {Object.entries(result.breakdown).map(([category, points = 0]) => (
          <div key={category}>
            <dt>
              <ScoreIcon category={category} />
              {scoreLabel(category)}
            </dt>
            <dd data-sign={Math.sign(points)}>
              {points > 0 ? "+" : ""}
              {formatScore(points)}
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}

export function RunDebrief({
  debrief,
  scenarioId,
  outcome,
  leadMessage,
  compact = false,
}: {
  debrief: VictoryDebriefType;
  scenarioId?: number;
  outcome: VictoryType["outcome"];
  /** The ending already stated above the debrief, so a lone objective doesn't repeat it */
  leadMessage?: string;
  /** The live end-game modal omits repeated headline metrics. */
  compact?: boolean;
}): React.JSX.Element {
  const units = useUnits();
  const objectiveResults =
    outcome === "bankrupt" || outcome === "fired"
      ? debrief.objectiveResults
      : undefined;
  // Dates rather than month indexes wherever the scenario's calendar is known; a custom game's
  // scenario isn't recorded with the result, so it keeps the month count.
  const scenario =
    scenarioId === undefined ? undefined : getScenario(scenarioId);
  const scenarioCurrency = debrief.currencyCode
    ? currencyByCode(debrief.currencyCode)
    : scenario
      ? currencyForLocation(
          getScenarioLocation(scenario),
          scenario.startingYear,
        )
      : USD_CURRENCY;
  const { currency, formatSummaryMoney, formatSummaryRetailRate } =
    useMoney(scenarioCurrency);
  const reliability = formatSummaryPercent(debrief.reliability);
  const metrics = [
    ...(compact
      ? []
      : [
          { concept: "supply" as const, label: "served", value: reliability },
          {
            concept: "money" as const,
            label: "cash",
            value: formatSummaryMoney(debrief.finalCash),
          },
        ]),
    {
      concept: "customers" as const,
      label: "customers",
      value: formatCustomerCount(debrief.finalCustomers),
    },
    {
      concept: "danger" as const,
      label: "emissions",
      value: formatLargeMassSignificant(debrief.kgco2e, units),
    },
    ...(debrief.scenarioMetrics || [])
      .map((metric) => {
        if (metric.dollars === undefined) return metric;
        return metric.rateYear === undefined
          ? { ...metric, value: formatSummaryMoney(metric.dollars) }
          : {
              ...metric,
              label: `lifetime rate · ${metric.rateYear} ${currency.code === "USD" ? "dollars" : currency.code}`,
              value: `${formatSummaryRetailRate(metric.dollars)}/kWh`,
            };
      })
      .filter(
        (metric) =>
          !compact ||
          !["net income", "demand served"].includes(metric.label.toLowerCase()),
      ),
  ];
  return (
    <section className="victoryDebrief" aria-label="Mission results">
      <div className="victoryMetrics">
        {metrics.map((metric) => (
          <div key={metric.label} className="victoryMetric">
            <ConceptIcon concept={metric.concept} fontSize="small" />
            <strong>{metric.value}</strong>
            <span>{metric.label}</span>
          </div>
        ))}
      </div>
      {!!objectiveResults?.length && (
        <Box
          component="section"
          aria-label="Objective results"
          sx={{ mt: 1, minWidth: 0 }}
        >
          <Typography
            component="h3"
            variant="subtitle1"
            sx={{ fontWeight: 600 }}
          >
            Objectives
          </Typography>
          {objectiveResults.map((result) => (
            <FinishedObjective
              key={result.id}
              result={result}
              calendar={scenario}
              currency={currency}
              leadMessage={
                objectiveResults.length === 1 ? leadMessage : undefined
              }
            />
          ))}
        </Box>
      )}
    </section>
  );
}
