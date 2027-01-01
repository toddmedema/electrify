import { getScenarioLocation } from "../helpers/Locations";
import type { TeamScoreStatus } from "./useTeamScore";
import { Button, Box, DialogTitle, Typography } from "@mui/material";
import type { ReactNode } from "react";
import ConceptIcon from "../components/base/ConceptIcon";
import { formatSummaryPercent, formatScore } from "../helpers/Format";
import { formatLargeMassSignificant } from "../helpers/Units";
import { currencyForLocation } from "../helpers/Currency";
import { useMoney } from "../components/base/CurrencyContext";
import { useUnits } from "../components/base/UnitsContext";
import FinishedObjective from "../components/base/FinishedObjective";
import type {
  CompanyOutcomeType,
  CompanyResultType,
  ScenarioType,
} from "../Types";
import { combinedScore } from "./Scoring";

export function companyLossReason(ending: CompanyOutcomeType) {
  if (ending.outcome === "bankrupt") return "The company ran out of money.";
  return (
    ending.reason
      ?.replace(
        /^You served less than (.+), so the utility board ended your term\.$/,
        "The company served less than $1, so its utility board ended its term.",
      )
      .replace(
        /^Customer attrition left you with /,
        "Customer attrition left the company with ",
      )
      .replace(
        "of the customers you started with;",
        "of its starting customers;",
      ) ?? "The utility board ended the company’s term."
  );
}

export function MatchResultTitle({
  results,
}: {
  results: CompanyResultType[];
}) {
  const won = results.filter(
    (company) => company.outcome === "completed",
  ).length;
  return (
    <DialogTitle
      id="coop-result-title"
      className="coopMatchHero"
      data-outcome={won === results.length ? "won" : won ? "mixed" : "lost"}
      aria-label="Match complete"
    >
      <ConceptIcon concept={won ? "goal" : "danger"} decorative />
      <Typography component="span" variant="h5" className="coopMatchTitle">
        Match complete
      </Typography>
      <Typography component="span" variant="body2">
        {won === results.length && results.length > 0
          ? "Every company won!"
          : won === 0
            ? "Every company lost"
            : `${won} of ${results.length} companies won`}
      </Typography>
    </DialogTitle>
  );
}

export function MatchResult({
  results,
  scenario,
  selfId,
  companyName,
  scoreStatus,
  onRetryScore,
}: {
  results: CompanyResultType[];
  scenario?: ScenarioType;
  selfId?: string;
  scoreStatus?: TeamScoreStatus;
  onRetryScore?: () => void;
  companyName?: (company: CompanyResultType) => ReactNode;
}) {
  const city = getScenarioLocation(scenario)?.name;
  const rank = typeof scoreStatus === "object" ? scoreStatus.rank : null;
  const score = formatScore(combinedScore(results));
  return (
    <>
      <div
        className="coopMatchScore"
        role="group"
        aria-label={`Combined score ${score} points`}
      >
        <Typography component="p" variant="body2">
          Combined score
        </Typography>
        <Typography component="p" variant="h4">
          <strong>{score}</strong> points
        </Typography>
        {scoreStatus && (
          <Typography role="status" variant="subtitle1">
            {scoreStatus === "saving"
              ? "Checking the leaderboard…"
              : scoreStatus === "failed"
                ? "Couldn’t submit the team score."
                : rank
                  ? `Your team placed #${rank}${city ? " in " + city : ""}!`
                  : "Your score didn’t change the top 10."}
          </Typography>
        )}
        {scoreStatus === "failed" && (
          <Button onClick={onRetryScore}>Retry score submission</Button>
        )}
      </div>
      <ul className="coopMatchCompanies" aria-label="Company results">
        {results.map((company) => (
          <CompanyCard key={company.id} company={company} scenario={scenario}>
            {companyName?.(company) ?? company.name}
            {company.id === selfId && " (you)"}
          </CompanyCard>
        ))}
      </ul>
    </>
  );
}

function CompanyCard({
  company,
  scenario,
  children,
}: {
  company: CompanyResultType;
  scenario?: ScenarioType;
  children: ReactNode;
}) {
  const units = useUnits();
  const { currency, formatSummaryMoney } = useMoney(
    company.location && scenario
      ? currencyForLocation(company.location, scenario.startingYear)
      : undefined,
  );
  const won = company.outcome === "completed";
  return (
    <Box
      component="li"
      className="coopMatchCompany"
      aria-label={company.name}
      sx={{ borderColor: "divider", bgcolor: "background.default" }}
    >
      <div className="coopMatchCompanyHeading">
        <Typography component="h3" variant="subtitle1">
          {children}
        </Typography>
        <Typography
          variant="body2"
          sx={{
            color: won ? "var(--delta-good)" : "var(--delta-bad)",
            fontWeight: 700,
          }}
        >
          {won ? "Won" : "Lost"}
        </Typography>
      </div>
      {!won && (
        <Typography component="div" variant="body2" sx={{ mt: 0.5 }}>
          <strong>
            {company.title} · Month {company.month}
          </strong>
          <div>{companyLossReason(company)}</div>
        </Typography>
      )}
      <dl className="coopMatchMetrics">
        <div>
          <dt>Score</dt>
          <dd>{formatScore(company.score)}</dd>
        </div>
        <div>
          <dt>Served</dt>
          <dd>{formatSummaryPercent(company.reliability)}</dd>
        </div>
        <div>
          <dt>Emissions</dt>
          <dd>{formatLargeMassSignificant(company.kgco2e, units)}</dd>
        </div>
        <div>
          <dt>Cash</dt>
          <dd>{formatSummaryMoney(company.cash)}</dd>
        </div>
      </dl>
      {!!company.objectiveResults?.length && (
        <Box
          component="section"
          aria-label={`${company.name} objective results`}
        >
          {company.objectiveResults.map((result) => (
            <FinishedObjective
              key={result.id}
              result={result}
              calendar={scenario}
              currency={currency}
            />
          ))}
        </Box>
      )}
    </Box>
  );
}
