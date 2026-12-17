import * as React from "react";
import { Typography } from "@mui/material";
import PolicyDemandChart, {
  PolicyDemandLegend,
  PolicyDemandChartPlaceholder,
} from "./PolicyDemandChart";
import { TICK_MINUTES } from "../../Constants";
import type {
  FacilityShoppingType,
  GameType,
  TerritoryId,
  TerritoryTileId,
} from "../../Types";
import {
  formatClockTime,
  getDateFromMinute,
  MINUTES_PER_MONTH,
} from "../../helpers/DateTime";
import {
  formatForecastWatts,
  formatForecastWattHours,
} from "../../helpers/Format";
import { currentTick } from "../../helpers/GameSelectors";
import { useMoney } from "./CurrencyContext";
import { signature } from "./DeferredProjection";
import { forecastWorkerSnapshot } from "./ForecastWorkerSnapshot";
import type {
  OutlookReply,
  OutlookRequest,
  OutlookResults,
} from "./OutlookForecast";
import { createOutlookWorker } from "./OutlookWorkerClient";
import { useWorkerRequest } from "./useWorkerRequest";
import "./ProjectImpact.scss";

type Comparison = NonNullable<OutlookResults["buildComparison"]>;

function when(game: GameType, minute: number) {
  const date = getDateFromMinute(minute, game.startingYear);
  return `${date.month} ${date.year}`;
}

export default function ProjectImpact({
  game,
  facility,
  financed,
  planningMonth,
  territoryId,
  tileId,
  onReadyChange,
  children,
}: {
  game: GameType;
  facility: FacilityShoppingType;
  financed: boolean;
  planningMonth?: number;
  territoryId?: TerritoryId;
  tileId?: TerritoryTileId;
  children?: React.ReactNode;
  onReadyChange?: (ready: boolean) => void;
}) {
  const { formatMoneyConcise: money } = useMoney();
  // Reuse the planning projection's revision across ordinary live ticks.
  // Pausing takes a new snapshot at the exact purchase time and balance.
  const revision = JSON.stringify([
    signature(game),
    territoryId,
    tileId,
    game.interestRate,
    game.multiplayer?.tileOwners,
    game.multiplayer?.territorial?.claims.length,
  ]);
  const run = game.runIdentity ?? game.location ?? game.monthlyHistory;
  const tick = game.speed === "PAUSED" ? currentTick(game) : undefined;
  const snapshot = React.useMemo(
    () => forecastWorkerSnapshot(game),
    [revision, run, tick?.minute, tick?.cash, tick?.customers], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const expired =
    planningMonth !== undefined && planningMonth < game.date.monthsElapsed;
  const state = useWorkerRequest<OutlookRequest, OutlookReply, Comparison>(
    expired
      ? undefined
      : {
          key: JSON.stringify([
            facility,
            territoryId,
            tileId,
            financed,
            planningMonth,
          ]),
          scope: snapshot,
          message: (requestId) => ({
            requestId,
            kind: "buildComparison",
            game: snapshot,
            facility,
            territoryId,
            tileId,
            comparison: { financed, planningMonth },
          }),
        },
    {
      createWorker: createOutlookWorker,
      debounceMs: 100,
      // Two long-horizon projections must never run synchronously on the player thread.
      read: ({ result, error }) =>
        !error &&
        typeof result === "object" &&
        "baseline" in result &&
        "commissionedMinute" in result &&
        result.financed === financed
          ? { result }
          : undefined,
    },
  );
  const ready = state.status === "ready";
  React.useLayoutEffect(() => onReadyChange?.(ready), [ready, onReadyChange]);

  if (expired)
    return (
      <p role="status" className="projectImpact">
        {when(game, planningMonth * MINUTES_PER_MONTH)} has ended. Track a
        future month or unpin to compare the first full month of operation.
      </p>
    );
  const result = state.status === "ready" ? state.result : undefined;
  return (
    <section className="projectImpact" aria-label="Project forecast">
      {result ? (
        <GridForecast game={game} result={result} />
      ) : state.status === "error" ? (
        <p role="status">The project forecast is unavailable.</p>
      ) : (
        <PolicyDemandChartPlaceholder />
      )}
      <details>
        <summary>Month-end cash</summary>
        {children}
        {result && (
          <dl aria-live="polite">
            <dt>Current plan</dt>
            <dd>{money(result.baseline.closingCash)}</dd>
            <dt>With project ({financed ? "loan" : "cash"})</dt>
            <dd>{money(result.proposed.closingCash)}</dd>
          </dl>
        )}
      </details>
    </section>
  );
}

function GridForecast({
  game,
  result,
}: {
  game: GameType;
  result: Comparison;
}) {
  const { baseline, proposed, month, commissionedMinute, financed } = result;
  const date = when(game, month * MINUTES_PER_MONTH);
  const labels: [string, string] = ["Current plan", "With project"];
  const demand: [number[], number[]] = [baseline.demandW, proposed.demandW];
  const late = commissionedMinute >= (month + 1) * MINUTES_PER_MONTH;
  const partial = !late && commissionedMinute > month * MINUTES_PER_MONTH;
  return (
    <>
      <Typography component="h3" variant="subtitle1">
        Estimated supply & demand · {date}
      </Typography>
      {(late || partial) && (
        <p className="projectImpactWarning">
          Online {when(game, commissionedMinute)}
          {partial
            ? " at " +
              formatClockTime(
                getDateFromMinute(commissionedMinute, game.startingYear),
              )
            : ""}
          .
          {late
            ? " Too late to supply power in the forecast month."
            : " Available for only part of the forecast month."}
        </p>
      )}
      <PolicyDemandLegend labels={labels} demand={demand} />
      <PolicyDemandChart
        current={baseline.reachableSupplyW}
        changed={proposed.reachableSupplyW}
        labels={labels}
        demand={demand}
        ariaLabel={`Estimated supply and demand · ${date}. Supply includes ${TICK_MINUTES}-minute reserves.`}
      />
      <table
        aria-live="polite"
        aria-label={`${date} forecast · ${financed ? "Financed" : "Cash purchase"}`}
      >
        <thead>
          <tr>
            <th scope="col">Grid</th>
            <th scope="col">Current plan</th>
            <th scope="col">With project</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Lowest reserve</th>
            <td>{formatForecastWatts(baseline.minimumMarginW)}</td>
            <td>{formatForecastWatts(proposed.minimumMarginW)}</td>
          </tr>
          <tr>
            <th scope="row">Unserved energy</th>
            <td>{formatForecastWattHours(baseline.unservedWh)}</td>
            <td>{formatForecastWattHours(proposed.unservedWh)}</td>
          </tr>
        </tbody>
      </table>
    </>
  );
}
