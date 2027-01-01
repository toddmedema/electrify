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
import { getDateFromMinute, MINUTES_PER_MONTH } from "../../helpers/DateTime";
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
  territoryId,
  tileId,
  onReadyChange,
  children,
}: {
  game: GameType;
  facility: FacilityShoppingType;
  financed: boolean;
  territoryId?: TerritoryId;
  tileId?: TerritoryTileId;
  children?: React.ReactNode;
  onReadyChange?: (ready: boolean) => void;
}) {
  const { formatSummaryMoney: money } = useMoney();
  // Reuse the planning projection's revision across ordinary live ticks.
  // Pausing takes a new snapshot at the exact purchase time and balance.
  const key = JSON.stringify([facility, territoryId, tileId, financed]);
  const revision = JSON.stringify([
    signature(game),
    key,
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
  const state = useWorkerRequest<OutlookRequest, OutlookReply, Comparison>(
    {
      key,
      scope: snapshot,
      message: (requestId) => ({
        requestId,
        kind: "buildComparison",
        game: snapshot,
        facility,
        territoryId,
        tileId,
        comparison: { financed },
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

  const result = state.status === "ready" ? state.result : undefined;
  const previous = React.useRef<{ run: typeof run; result: Comparison }>();
  React.useLayoutEffect(() => {
    if (result) previous.current = { run, result };
    else if (state.status === "error" || previous.current?.run !== run)
      previous.current = undefined;
  }, [run, result, state.status]);
  const chart =
    result ??
    (previous.current?.run === run ? previous.current?.result : undefined);
  return (
    <section className="projectImpact" aria-label="Project forecast">
      {state.status === "error" ? (
        <p role="status">The project forecast is unavailable.</p>
      ) : (
        <GridForecast game={game} result={chart} updating={!ready} />
      )}
      <details>
        <summary>Month-end cash</summary>
        {children}
        {state.status !== "error" && (
          <dl aria-live="polite">
            <dt>Current plan</dt>
            <dd>{result ? money(result.baseline.closingCash) : "—"}</dd>
            <dt>With project ({financed ? "loan" : "cash"})</dt>
            <dd>{result ? money(result.proposed.closingCash) : "—"}</dd>
          </dl>
        )}
      </details>
    </section>
  );
}

function GridForecast({
  game,
  result,
  updating,
}: {
  game: GameType;
  result?: Comparison;
  updating: boolean;
}) {
  const { baseline, proposed, financed } = result ?? {};
  const date = result
    ? when(game, result.month * MINUTES_PER_MONTH)
    : undefined;
  const figures = updating ? undefined : result;
  const labels: [string, string] = ["Current plan", "With project"];
  const demand: [number[], number[]] = [
    baseline?.demandW ?? [],
    proposed?.demandW ?? [],
  ];
  return (
    <>
      <Typography component="h3" variant="subtitle1">
        Estimated supply & demand{" "}
        <span className="forecastDate">
          ·{" "}
          {updating && result ? (
            <span role="status">Updating…</span>
          ) : (
            (date ?? "—")
          )}
        </span>
      </Typography>
      <PolicyDemandLegend labels={labels} demand={demand} />
      {baseline && proposed ? (
        <PolicyDemandChart
          current={baseline.reachableSupplyW}
          changed={proposed.reachableSupplyW}
          labels={labels}
          demand={demand}
          ariaLabel={`Estimated supply and demand · ${date}. Supply includes ${TICK_MINUTES}-minute reserves.`}
        />
      ) : (
        <PolicyDemandChartPlaceholder />
      )}
      <table
        key={updating ? "pending" : "ready"}
        aria-hidden={updating}
        aria-live="polite"
        aria-label={
          updating
            ? undefined
            : `${date} forecast · ${financed ? "Financed" : "Cash purchase"}`
        }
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
            <td>
              {figures
                ? formatForecastWatts(figures.baseline.minimumMarginW)
                : "—"}
            </td>
            <td>
              {figures
                ? formatForecastWatts(figures.proposed.minimumMarginW)
                : "—"}
            </td>
          </tr>
          <tr>
            <th scope="row">Unserved energy</th>
            <td>
              {figures
                ? formatForecastWattHours(figures.baseline.unservedWh)
                : "—"}
            </td>
            <td>
              {figures
                ? formatForecastWattHours(figures.proposed.unservedWh)
                : "—"}
            </td>
          </tr>
        </tbody>
      </table>
    </>
  );
}
