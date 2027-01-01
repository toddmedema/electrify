import { currencyForLocation } from "../../helpers/Currency";
import { useMoney } from "./CurrencyContext";
import * as React from "react";
import { Typography } from "@mui/material";
import AppIcon from "./AppIcon";
import { ArrowLeftIcon } from "@phosphor-icons/react/dist/csr/ArrowLeft";
import { ArrowRightIcon } from "@phosphor-icons/react/dist/csr/ArrowRight";
import { MinusIcon } from "@phosphor-icons/react/dist/csr/Minus";
import { GameType, TickPresentFutureType } from "../../Types";
import { formatExchangePower } from "../../helpers/SummaryFormat";
import { useAppSelector } from "../../Store";
import { currentTick } from "../../helpers/GameSelectors";

/** Only this small live readout subscribes to ticks; the forecast workbench stays month-keyed. */
export function LivePowerExchangeSummary() {
  const game = useAppSelector((state) => state.game);
  const now = currentTick(game);
  return now ? <PowerExchangeSummary game={game} now={now} /> : null;
}

export default function PowerExchangeSummary({
  game,
  now,
}: {
  game: GameType;
  now: TickPresentFutureType;
}) {
  const flow = (now.importedW || 0) - (now.exportedW || 0);
  const { formatSummaryRate } = useMoney(
    currencyForLocation(game.location, game.startingYear),
  );
  const direction =
    flow > 0 ? "Importing" : flow < 0 ? "Exporting" : "Standing by";
  const previousDirection = React.useRef(direction);
  const lastMotion = React.useRef(-Infinity);
  const [moving, setMoving] = React.useState<string | null>(null);
  const motionEnabled = game.speed === "SLOW" || game.speed === "NORMAL";
  React.useEffect(() => {
    const changed = previousDirection.current !== direction;
    previousDirection.current = direction;
    setMoving(null);
    // Initial display and resume are snapshots, not new trades. FAST can reverse many
    // times a second; don't queue effects or let an old arrow outlive its direction.
    if (!changed || !motionEnabled || direction === "Standing by") return;
    let finish: number | undefined;
    const timer = window.setTimeout(() => {
      if (performance.now() - lastMotion.current < 2500) return;
      lastMotion.current = performance.now();
      setMoving(direction);
      // Reduced motion suppresses animationend, but must still consume this cue.
      finish = window.setTimeout(() => setMoving(null), 500);
    }, 350);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(finish);
    };
  }, [direction, motionEnabled]);
  const available = now.transmissionCapacityW || 0;
  const operatingLines = (game.transmission?.lines || []).filter(
    ({ yearsToBuildLeft }) => yearsToBuildLeft <= 0,
  );
  const nameplate = operatingLines.reduce(
    (sum, line) => sum + line.capacityW,
    0,
  );
  const readings = formatExchangePower(flow, available, nameplate);
  const weatherLimited = available + 1 < nameplate;

  return (
    <div className="powerExchangeSummary">
      <div className="powerExchangeHero">
        <img src="/images/transmission.svg" alt="" />
        <div>
          <Typography variant="h6" className="powerExchangeDirection">
            {direction}
            <span
              aria-hidden="true"
              className="powerExchangeArrow"
              data-direction={direction}
              data-moving={(motionEnabled && moving === direction) || undefined}
              onAnimationEnd={() => setMoving(null)}
            >
              {direction === "Importing" ? (
                <AppIcon glyph={ArrowLeftIcon} weight="bold" />
              ) : direction === "Exporting" ? (
                <AppIcon glyph={ArrowRightIcon} weight="bold" />
              ) : (
                <AppIcon glyph={MinusIcon} weight="bold" />
              )}
            </span>
          </Typography>
        </div>
      </div>
      <dl className="powerExchangeMetrics">
        <div>
          <dt>Power flowing</dt>
          <dd>{readings.output}</dd>
        </div>
        <div>
          <dt>Available capacity</dt>
          <dd>{readings.available}</dd>
        </div>
        <div>
          {/* With several lines this is what trade actually cost, weighted by each line's flow */}
          <dt>
            {operatingLines.length > 1
              ? "Average neighbor price"
              : "Neighbor price"}
          </dt>
          <dd>{formatSummaryRate(now.marketPricePerMWh || 0)}/MWh</dd>
        </div>
      </dl>
      {weatherLimited && (
        <Typography
          className="transmissionWeatherWarning"
          variant="body2"
          color="warning.main"
        >
          Hot, sunny weather has reduced the lines from {readings.nameplate}{" "}
          nameplate capacity.
        </Typography>
      )}
    </div>
  );
}
