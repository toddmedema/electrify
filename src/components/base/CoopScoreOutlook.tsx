import { useContext, useEffect } from "react";
import { Box, Typography } from "@mui/material";
import type { GameType } from "../../Types";
import { currencyByCode } from "../../helpers/Currency";
import { SystemCurrencyContext } from "./CurrencyContext";
import { scenarioLossText } from "./ScenarioOutlook";
import { formatForecastNumber } from "../../helpers/Format";
import { formatScore } from "../../helpers/SummaryFormat";
import { combinedScore } from "../../multiplayer/Scoring";
import { companyLossReason } from "../../multiplayer/MatchResult";
import { multiplayerRuntime } from "../../multiplayer/Registry";

export default function CoopScoreOutlook({
  multiplayer,
}: {
  multiplayer: NonNullable<GameType["multiplayer"]>;
}) {
  const systemCurrency = useContext(SystemCurrencyContext);
  const { outlook, seat } = multiplayer;
  useEffect(() => {
    const request = multiplayerRuntime()?.scenarioOutlook;
    request?.(true);
    return () => request?.(false);
  }, [seat]);
  const companies = outlook?.companies ?? [];
  const allFinished =
    companies.length > 0 && companies.every(({ ending }) => ending);
  const projectedScore =
    companies.length > 0 &&
    !allFinished &&
    companies.every(
      ({ ending, forecast }) =>
        ending || forecast?.projectedScore !== undefined,
    )
      ? companies.reduce(
          (total, { ending, score, forecast }) =>
            total + (ending ? score : forecast!.projectedScore!),
          0,
        )
      : undefined;
  const hasProjectedLoss = companies.some(
    ({ forecast }) => forecast?.status === "loss",
  );
  return (
    <section className="scenarioOutlook" aria-labelledby="coop-outlook-heading">
      <Typography
        id="coop-outlook-heading"
        component="h3"
        variant="subtitle1"
        sx={{ fontWeight: 700 }}
      >
        Team score outlook
      </Typography>
      <dl className="scenarioOutlookFigures">
        <div>
          <dt>{allFinished ? "Final combined score" : "Combined score now"}</dt>
          <dd>
            {companies.length ? formatScore(combinedScore(companies)) : "—"}
          </dd>
        </div>
        {projectedScore !== undefined && (
          <div>
            <dt>
              {hasProjectedLoss
                ? "If all active companies continued"
                : "Estimated final score"}
            </dt>
            <dd>{formatForecastNumber(projectedScore)}</dd>
          </div>
        )}
      </dl>
      {(!outlook || outlook.updating) && (
        <Typography role="status" variant="body2" color="text.secondary">
          Updating company forecasts…
        </Typography>
      )}
      {outlook?.canTrade && (
        <Typography variant="body2" color="text.secondary" sx={{ my: 1 }}>
          Forecasts assume no future power trades between companies.
        </Typography>
      )}
      {!!companies.length && (
        <Box
          component="ul"
          aria-label="Company outlooks"
          sx={{ m: 0, p: 0, listStyle: "none" }}
        >
          {companies.map((company) => {
            const { ending, forecast } = company;
            const status = ending
              ? ending.outcome === "completed"
                ? "Won"
                : "Lost"
              : forecast?.status === "win"
                ? "Projected win"
                : forecast?.status === "loss"
                  ? "Projected loss"
                  : outlook?.updating
                    ? "Forecast pending"
                    : forecast?.partialThrough
                      ? `No loss projected through ${forecast.partialThrough}`
                      : "Forecast incomplete";
            const reasons = ending
              ? ending.outcome === "completed"
                ? []
                : [companyLossReason(ending)]
              : (forecast?.reasons.map((reason) =>
                  scenarioLossText(
                    reason,
                    systemCurrency ?? currencyByCode(forecast.currencyCode),
                  ),
                ) ?? []);
            return (
              <Box
                component="li"
                key={company.id}
                sx={{
                  py: 1,
                  borderTop: 1,
                  borderColor: "divider",
                  overflowWrap: "anywhere",
                }}
              >
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  {company.name}
                  {company.id === seat ? " (you)" : ""} · {status}
                </Typography>
                {!!reasons.length && (
                  <Box
                    component="ul"
                    sx={{ typography: "body2", m: 0, mt: 0.5, pl: 2.5 }}
                  >
                    {reasons.map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </Box>
                )}
              </Box>
            );
          })}
        </Box>
      )}
    </section>
  );
}
