import * as React from "react";
import type {
  EvidenceTargetType,
  TutorialActionType,
  GameType,
  TickPresentFutureType,
} from "../../Types";
import { getGridHealth } from "../../helpers/GridStatus";
import { formatWatts } from "../../helpers/Format";
import { formatClockTime, getDateFromMinute } from "../../helpers/DateTime";
import { projectedShortfall } from "../../helpers/MissionStatus";
import { hasUtilityMarket } from "../../helpers/UtilityMarket";
import { utilityServiceGap } from "../../helpers/UtilityPlanning";
import { topBarForecastEndMinute } from "../../helpers/Projection";
import { getScenario } from "../../data/Scenarios";
import { MONTHS } from "../../Constants";
import {
  projectionReady,
  readProjection,
  requestProjection,
  subscribeProjection,
} from "./DeferredProjection";

/** Subscribe to the existing deferred owner; a stale forecast is never read synchronously. */
function useSupplyRisk(
  game: GameType,
  now: TickPresentFutureType,
  enabled: boolean,
) {
  const [, landed] = React.useReducer((count: number) => count + 1, 0);
  React.useEffect(
    () => (enabled ? subscribeProjection(landed, "top-bar") : undefined),
    [enabled],
  );
  const ready = enabled && projectionReady(game, "top-bar");
  React.useEffect(() => {
    if (enabled && !ready) requestProjection(game, now, "top-bar");
  }, [enabled, ready, game, now]);
  const projection = ready ? readProjection(game, now, "top-bar") : undefined;
  return projection ? utilityServiceGap(game, projection) : undefined;
}

function Power({ watts }: { watts: number }) {
  const text = watts === 0 ? "0MW" : formatWatts(watts);
  const split = text.match(/^(.*?)([kMGT]?W)$/);
  return (
    <span className="gridStatusPower">
      {split?.[1] ?? text}
      <span className="gridStatusUnit">{split?.[2]}</span>
    </span>
  );
}

export default function GridStatus({
  game,
  now,
  tutorialActions,
  onEvidence,
}: {
  game: GameType;
  now: TickPresentFutureType;
  tutorialActions?: TutorialActionType[];
  onEvidence?: (target: EvidenceTargetType) => void;
}) {
  const health = getGridHealth(game, now);
  const forecastEnd = topBarForecastEndMinute(game);
  const gap = useSupplyRisk(
    game,
    now,
    hasUtilityMarket(game) && game.date.minute < forecastEnd,
  );
  const shortfall = projectedShortfall(game.timeline, game.date.minute);
  const ahead =
    shortfall && shortfall.minute < forecastEnd ? shortfall : undefined;
  const when = ahead
    ? getDateFromMinute(ahead.minute, game.startingYear)
    : undefined;
  const sameDay =
    ahead &&
    Math.floor(ahead.minute / 1440) === Math.floor(game.date.minute / 1440);
  const shortfallTime = when
    ? `${sameDay ? "" : `${when.month} ${when.year}, `}${formatClockTime(when)}`
    : undefined;
  const planningMonth =
    when?.monthsElapsed ??
    (gap ? (gap.year - game.startingYear) * 12 + gap.month - 1 : undefined);
  const riskMonth = gap ? `${MONTHS[gap.month - 1]} ${gap.year}` : undefined;
  const future = shortfallTime
    ? `Short at ${shortfallTime}`
    : riskMonth
      ? `Shortage: ${riskMonth}`
      : undefined;
  const tutorial = !!getScenario(game.scenarioId, game.customScenario)
    ?.tutorialSteps;
  const openForecast =
    (!tutorial || !!tutorialActions?.includes("INSIGHTS")) && onEvidence
      ? onEvidence
      : undefined;
  const warning =
    health.state === "low-reserve" || health.state === "at-limit" || !!future;
  const summary = `Current grid status: NOW ${health.metric}${health.state === "low-reserve" ? ", Low" : ""}${future ? `. FUTURE ${future}` : ""}`;
  return (
    <div
      className={`gridHealth gridHealth-${health.state}${warning && health.state !== "blackout" ? " statusWarning" : ""}`}
    >
      <button
        type="button"
        className="gridHealthSummary gridStatusButton"
        aria-label={
          openForecast
            ? `${summary}. Open Lowest reserve${planningMonth !== undefined && !tutorial ? " and track this month" : ""}`
            : summary
        }
        aria-disabled={openForecast ? undefined : true}
        onClick={() =>
          openForecast?.({
            card: "INSIGHTS",
            layer: "SPARE_CAPACITY",
            planningMonth,
          })
        }
      >
        <span className="gridStatusNow">
          <span className="gridStatusQualifier">NOW</span>{" "}
          <Power watts={health.watts} />{" "}
          {health.state === "blackout" ? "short" : "reserve"}
          {health.state === "low-reserve" && " · Low"}
        </span>
        {future && (
          <span className="gridStatusFuture">
            <span className="gridStatusQualifier">FUTURE</span> {future}
          </span>
        )}
      </button>
      <span className="srOnly" aria-live="polite">
        {future ? `Future supply warning. ${future}.` : ""}
      </span>
    </div>
  );
}
