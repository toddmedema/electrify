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
import { Tooltip } from "./ThemedTooltip";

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

function Power({ text }: { text: string }) {
  const split = text.match(/^(.*?)([kMGT]?W)$/);
  return (
    <span className="gridStatusPower">
      {split?.[1] ?? text}
      <span className="gridStatusUnit">{split?.[2]}</span>
    </span>
  );
}

type GaugeScale = {
  seed: GameType["seed"];
  scenarioId: number;
  seat?: string;
  year: number;
  minute: number;
  watts: number;
};

/** Keep the scale above GridStatus so toolbar reflow cannot restart it. */
export function useGridGaugeCeiling(
  game: GameType,
  now: TickPresentFutureType | null,
): number {
  const [scale, setScale] = React.useState<GaugeScale>();
  if (!game.inGame || !now) {
    if (scale) setScale(undefined);
    return 0;
  }
  const { seed, scenarioId, date } = game;
  const seat = game.multiplayer?.seat;
  const year = Math.floor(date.monthsElapsed / 12);
  const samePeriod =
    scale &&
    scale.seed === seed &&
    scale.scenarioId === scenarioId &&
    scale.seat === seat &&
    scale.year === year &&
    scale.minute <= date.minute;
  const livePeakW = Math.max(now.supplyW, now.demandW);
  if (samePeriod && livePeakW <= scale.watts) return scale.watts;
  // Rebase about once a game year against the most recent settled year. Never
  // run a forecast or walk the fleet during a live tick.
  let observedPeakW = livePeakW;
  if (!samePeriod) {
    for (
      let index = 0;
      index < Math.min(12, game.monthlyHistory.length);
      index++
    ) {
      observedPeakW = Math.max(
        observedPeakW,
        game.monthlyHistory[index].peakDemandW,
      );
    }
  }
  // Round the new high-water mark with 20% headroom. This path only runs
  // when the ceiling needs to change, not for ordinary live updates.
  let stepW = 1;
  while (observedPeakW >= stepW * 100) stepW *= 10;
  const watts = Math.ceil((observedPeakW * 1.2) / stepW) * stepW;
  setScale({ seed, scenarioId, seat, year, minute: date.minute, watts });
  return watts;
}

function GridGaugeReading({
  kind,
  label,
  text,
  ratio,
}: {
  kind: "supply" | "demand";
  label: string;
  text: string;
  ratio: number;
}) {
  return (
    <>
      <span>{label}</span>
      <span className="gridStatusGaugeTrack" aria-hidden="true">
        <span
          className={`gridStatusGaugeFill gridStatusGaugeFill-${kind}`}
          style={{ transform: `scaleX(${ratio})` }}
        />
      </span>
      <Power text={text} />
    </>
  );
}

export default function GridStatus({
  game,
  now,
  liveTick = now,
  gaugeCeilingW = 0,
  tutorialActions,
  onEvidence,
}: {
  game: GameType;
  now: TickPresentFutureType;
  liveTick?: TickPresentFutureType;
  gaugeCeilingW?: number;
  tutorialActions?: TutorialActionType[];
  onEvidence?: (target: EvidenceTargetType) => void;
}) {
  const health = getGridHealth(game, now);
  const forecastEnd = topBarForecastEndMinute(game);
  const gap = useSupplyRisk(
    game,
    liveTick,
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
  const forecastMonth =
    when?.monthsElapsed ??
    (gap ? (gap.year - game.startingYear) * 12 + gap.month - 1 : undefined);
  const riskMonth = gap ? `${MONTHS[gap.month - 1]} ${gap.year}` : undefined;
  const future = shortfallTime
    ? `Short at ${shortfallTime}`
    : riskMonth
      ? `Short in ${riskMonth}`
      : undefined;
  const tutorial = !!getScenario(game.scenarioId, game.customScenario)
    ?.tutorialSteps;
  const openForecast =
    (!tutorial || !!tutorialActions?.includes("INSIGHTS")) && onEvidence
      ? onEvidence
      : undefined;
  const warning =
    health.state === "low-reserve" || health.state === "at-limit" || !!future;
  const ceilingW = Math.max(gaugeCeilingW, now.supplyW, now.demandW);
  const supply = formatWatts(now.supplyW);
  const demand = formatWatts(now.demandW);
  const paused =
    (game.multiplayer?.clock?.activeSpeed ?? game.speed) === "PAUSED";
  const summary = `Current grid status: NOW ${health.metric}${health.state === "low-reserve" ? ", Low" : ""}${future ? `. FUTURE ${future}` : ""}. Supply ${supply}. Demand ${demand}`;
  return (
    <div
      className={`gridHealth gridHealth-${health.state}${warning && health.state !== "blackout" ? " statusWarning" : ""}`}
    >
      <Tooltip
        describeChild
        title={
          health.state === "blackout"
            ? undefined
            : "Reserve is how much extra demand you can meet in 15 minutes."
        }
      >
        <button
          type="button"
          className="gridHealthSummary gridStatusButton"
          aria-label={
            openForecast ? `${summary}. Open Lowest reserve` : summary
          }
          aria-disabled={openForecast ? undefined : true}
          onClick={() =>
            openForecast?.({
              card: "INSIGHTS",
              layer: "SPARE_CAPACITY",
              forecastMonth,
            })
          }
        >
          <span
            className="gridStatusGauge"
            data-moving={paused ? undefined : true}
          >
            <GridGaugeReading
              kind="supply"
              label="Supply"
              text={supply}
              ratio={ceilingW > 0 ? Math.max(0, now.supplyW / ceilingW) : 0}
            />
            <GridGaugeReading
              kind="demand"
              label="Demand"
              text={demand}
              ratio={ceilingW > 0 ? Math.max(0, now.demandW / ceilingW) : 0}
            />
          </span>
          <span className="gridStatusSummary">
            <span className="gridStatusNow">
              <Power
                text={health.watts === 0 ? "0MW" : formatWatts(health.watts)}
              />{" "}
              {health.state === "blackout" ? "short" : "reserve"}
              {health.state === "low-reserve" && " · Low"}
            </span>
            {future && <span className="gridStatusFuture">{future}</span>}
          </span>
        </button>
      </Tooltip>
      <span className="srOnly" aria-live="polite">
        {future ? `Future supply warning. ${future}.` : ""}
      </span>
    </div>
  );
}
