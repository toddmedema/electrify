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

export default function ProjectImpact({
  game,
  facility,
  financed,
  planningMonth,
  territoryId,
  tileId,
  onReadyChange,
}: {
  game: GameType;
  facility: FacilityShoppingType;
  financed: boolean;
  planningMonth?: number;
  territoryId?: TerritoryId;
  tileId?: TerritoryTileId;
  onReadyChange?: (ready: boolean) => void;
}) {
  const { formatMoneyConcise: money } = useMoney();
  // Reuse the planning projection's revision across ordinary live ticks.
  // Pausing takes a new snapshot at the exact purchase time and balance.
  const revision = JSON.stringify([
    signature(game),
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
  const when = (minute: number) => {
    const date = getDateFromMinute(minute, game.startingYear);
    return `${date.month} ${date.year}`;
  };
  if (expired)
    return (
      <p role="status" className="projectImpact">
        {when(planningMonth * MINUTES_PER_MONTH)} has ended. Track a future
        month or unpin to compare the first full month of operation.
      </p>
    );
  if (state.status === "error")
    return (
      <p role="status" className="projectImpact">
        The project forecast is unavailable.
      </p>
    );
  if (state.status !== "ready") return <PolicyDemandChartPlaceholder />;
  const { baseline, proposed, month, commissionedMinute } = state.result;
  const date = when(month * MINUTES_PER_MONTH);
  const labels: [string, string] = ["Current plan", "With project"];
  const demand: [number[], number[]] = [baseline.demandW, proposed.demandW];
  const late = commissionedMinute >= (month + 1) * MINUTES_PER_MONTH;
  const partial = !late && commissionedMinute > month * MINUTES_PER_MONTH;
  return (
    <section className="projectImpact" aria-label="Project forecast">
      <Typography component="h3" variant="subtitle1">
        Estimated supply & demand · {date}
      </Typography>
      {(late || partial) && (
        <p className="projectImpactWarning">
          Online {when(commissionedMinute)}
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
        ariaLabel={`Estimated supply and demand · ${date}`}
      />
      <p>Supply includes {TICK_MINUTES}-minute reserves.</p>
      <table aria-live="polite">
        <caption>
          {date} forecast · {financed ? "Financed" : "Cash purchase"}
        </caption>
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
          <tr>
            <th scope="row">Closing cash</th>
            <td>{money(baseline.closingCash)}</td>
            <td>{money(proposed.closingCash)}</td>
          </tr>
        </tbody>
      </table>
      <p>
        {!late && !partial && `Online ${when(commissionedMinute)}. `}
        Estimated from {when(snapshot.date.minute)} at{" "}
        {formatClockTime(snapshot.date)}.
      </p>
    </section>
  );
}
