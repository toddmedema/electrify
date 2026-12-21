import { Tooltip } from "../base/ThemedTooltip";
import { useBreakevenRate } from "../base/useBreakevenRate";
import { currencyForLocation } from "../../helpers/Currency";
import { useMoney } from "../base/CurrencyContext";
import * as React from "react";
import {
  FormControlLabel,
  Slider,
  SliderProps,
  Switch,
  Typography,
} from "@mui/material";
import { GameType } from "../../Types";
import { TICK_MINUTES } from "../../Constants";
import {
  activeScenarioOrDefault,
  currentTick,
} from "../../helpers/GameSelectors";
import { getRateInflationIndex } from "../../data/Economy";
import { legacyMarketReferenceRate } from "../../helpers/LegacyCampaign";
import { getDateFromMinute, summarizeHistory } from "../../helpers/DateTime";
import {
  customerMarketSizeAt,
  getMarketRate,
  projectCustomerChange,
  publicRateCap,
  publicTargetRate,
} from "../../helpers/Customers";
import { formatForecastNumber } from "../../helpers/Format";
import { formatCustomerChange } from "../../helpers/HistoryMetrics";
import {
  PUBLIC_RATE_POINTS_PER_CENT,
  publicRateYearContribution,
  scoredPublicRateTarget,
} from "../../helpers/Scoring";
import {
  projectionReady,
  readProjection,
  requestProjection,
  subscribeProjection,
} from "../base/DeferredProjection";
import "./Programs.scss";

function rateMarkLabel(desktopLabel: string, mobileLabel = "") {
  return (
    <>
      <span className="insightsRateMarkDesktop">{desktopLabel}</span>
      <span className="insightsRateMarkMobile">{mobileLabel}</span>
    </>
  );
}

function formatRateScore(points: number): string {
  return `${points > 0 ? "+" : points < 0 ? "−" : "±"}${formatForecastNumber(Math.abs(points))} pts`;
}

/**
 * Keeps the thumb local while it is moving. Dispatching every pointer step makes the entire
 * workbench reconcile and regenerate its long-range projection before the browser can paint
 * the next thumb position, so only the released value is committed. The slider stays mounted
 * across commits, which keeps keyboard focus on the thumb between arrow-key steps, and adopts
 * a committed rate that changes from elsewhere.
 */
function CommittedSlider({
  committed,
  onCommit,
  ...props
}: Omit<SliderProps, "value" | "defaultValue" | "onChange"> & {
  committed: number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = React.useState(committed);
  const [synced, setSynced] = React.useState(committed);
  if (synced !== committed) {
    setSynced(committed);
    setDraft(committed);
  }
  return (
    <Slider
      {...props}
      value={draft}
      onChange={(_event, value) =>
        setDraft(Array.isArray(value) ? value[0] : value)
      }
      onChangeCommitted={(_event, value) =>
        onCommit(Array.isArray(value) ? value[0] : value)
      }
    />
  );
}

export interface RateControlsProps {
  game: GameType;
  onDelta: (change: Partial<GameType>) => void;
}

/** Pricing reads the same deferred forecast as Insights and the global status bar. */
export default function RateControls({ game, onDelta }: RateControlsProps) {
  const { currency, formatMoneyConcise, formatRateCompact, formatMoneyFull } =
    useMoney(currencyForLocation(game.location, game.startingYear));
  const formatRateAxis = (rate: number): string =>
    rate < 1 ? formatRateCompact(rate) : formatMoneyConcise(rate);
  const formatRateSpoken = (rate: number): string =>
    currency.code === "USD"
      ? formatMoneyConcise(rate)
      : formatRateCompact(rate);
  const scoringIncrement =
    currency.code === "USD" ? "cent" : `${formatMoneyFull(0.01, 6)} per kWh`;
  const now = currentTick(game);
  // Announce when the player switches inflation tracking off.
  const followSetting = !!game.rateFollowsInflation;
  const wasFollowing = React.useRef(followSetting);
  const [announcedStop, setAnnouncedStop] = React.useState(false);
  React.useEffect(() => {
    setAnnouncedStop(wasFollowing.current && !followSetting);
    wasFollowing.current = followSetting;
  }, [followSetting]);
  const investorOwned = activeScenarioOrDefault(game).ownership === "Investor";
  const [, refresh] = React.useReducer((value: number) => value + 1, 0);
  React.useEffect(() => subscribeProjection(refresh), []);
  // Keep the last supply estimate during background refreshes. Reprice it with the current
  // rate below, so a monthly rollover never blanks the score or delays slider feedback.
  const estimate = React.useRef<{ game: GameType; supplyWh: number }>();
  const previous = estimate.current?.game;
  if (
    previous &&
    (investorOwned ||
      !now ||
      previous.scenarioId !== game.scenarioId ||
      previous.seed !== game.seed ||
      previous.startingYear !== game.startingYear ||
      (previous.runIdentity ?? previous.location ?? previous.monthlyHistory) !==
        (game.runIdentity ?? game.location ?? game.monthlyHistory) ||
      game.date.minute < previous.date.minute ||
      game.date.monthsElapsed < previous.date.monthsElapsed)
  ) {
    estimate.current = undefined;
  }
  if (
    !investorOwned &&
    now &&
    (projectionReady(game) || typeof Worker === "undefined")
  ) {
    estimate.current = {
      game,
      supplyWh: readProjection(game, now)
        .financeProjected.slice(0, 12)
        .reduce((sum, month) => sum + month.supplyWh, 0),
    };
  } else if (estimate.current) {
    estimate.current.game = game;
  }
  React.useEffect(() => {
    if (!investorOwned && now && !projectionReady(game))
      requestProjection(game, now);
  }, [game, now, investorOwned]);
  const pastTotals = React.useMemo(
    () => summarizeHistory(game.monthlyHistory),
    [game.monthlyHistory],
  );
  const scenario = activeScenarioOrDefault(game);
  const referenceRate = legacyMarketReferenceRate(game, scenario);
  const marketRate = getMarketRate(
    referenceRate,
    game.date,
    game.startingYear,
    game.seed,
  );
  const max = publicRateCap(
    referenceRate,
    game.date,
    game.startingYear,
    game.seed,
  );
  const [announcement, setAnnouncement] = React.useState("");
  // Tutorials and multiplayer matches set their own rates.
  const canFollow = !scenario.tutorialSteps && !game.multiplayer;
  const canQuote = !!now && canFollow;
  const quote = useBreakevenRate(game, canQuote ? max : undefined);
  if (!now) return null;
  const customerChange = projectCustomerChange({
    customers: now.customers,
    customerRate: now.customerRate || game.customerRate || game.dollarsPerkWh,
    currentRate: game.dollarsPerkWh,
    marketRateAt: (tick) =>
      getMarketRate(
        referenceRate,
        getDateFromMinute(
          game.date.minute + tick * TICK_MINUTES,
          game.startingYear,
        ),
        game.startingYear,
        game.seed,
      ),
    marketSizeAt: (tick) =>
      customerMarketSizeAt(
        game.customerMarketSize || now.customers * 2,
        game.date.minute + tick * TICK_MINUTES,
      ),
    ownership: scenario.ownership,
  });
  const investor = scenario.ownership === "Investor";
  // A public utility's customers never switch and its growth is fixed, so the market rate
  // changes nothing it can act on. What the rate does move is the score, against the
  // scenario's own target. That target is authored in starting-year dollars and scored against
  // deflated revenue, so the slider shows it in today's dollars, beside the rate being set.
  const inflationIndex = getRateInflationIndex(
    game.date,
    game.startingYear,
    game.seed,
  );
  const scoringRate = scoredPublicRateTarget(scenario);
  const targetRate = publicTargetRate(
    scoringRate,
    game.date,
    game.startingYear,
    game.seed,
  );
  const following = canFollow && !!game.rateFollowsInflation;
  // The final score decomposes exactly into a supply-weighted sum over the years played, so
  // what a rate is worth is the coming year's own term of that sum: the distance from the
  // target, times how much of the lifetime energy the coming year makes up. Always a full
  // year, even near the end of a run, so the figure means the same thing every time. The
  // sign is the sign of target minus rate: a rate above target reads as a loss every year it
  // is in force, no matter what the lifetime average did last period.
  const nextSupplyWh = estimate.current?.supplyWh;
  const hasEstimate = nextSupplyWh !== undefined;
  const rateScore = (rate: number) =>
    publicRateYearContribution(
      scoringRate,
      pastTotals,
      { supplyWh: nextSupplyWh ?? 0 },
      rate,
      inflationIndex,
    );
  const formattedRateScore = hasEstimate
    ? formatRateScore(rateScore(game.dollarsPerkWh))
    : "Calculating…";
  const benchmark = investor ? marketRate : targetRate;
  const benchmarkName = investor ? "market" : "target";
  const marks = [
    {
      value: 0,
      label: rateMarkLabel(formatRateCompact(0), formatRateCompact(0)),
    },
    { value: benchmark },
    {
      value: max,
      label: investor
        ? rateMarkLabel(formatRateAxis(max), formatRateCompact(max))
        : rateMarkLabel(
            `${formatRateAxis(max)} cap`,
            `cap ${formatRateCompact(max)}`,
          ),
    },
  ];
  const canSetTarget = !investor && canQuote && targetRate <= max;
  const atTarget = game.dollarsPerkWh === targetRate;
  const setRate = (dollarsPerkWh: number) => {
    if (dollarsPerkWh === game.dollarsPerkWh) return;
    onDelta({ dollarsPerkWh });
    setAnnouncement(
      `Rate set to ${formatRateCompact(dollarsPerkWh)} per kilowatt-hour.`,
    );
  };
  const marker = (rate: number) => (
    <span
      className="programsRateTick"
      style={{ left: `${max ? (100 * rate) / max : 0}%` }}
    />
  );
  const benchmarkLabel = (
    <>
      {benchmark <= max && marker(benchmark)}
      {rateMarkLabel(
        `${formatRateAxis(benchmark)} ${benchmarkName}`,
        `${formatRateCompact(benchmark)} ${benchmarkName}`,
      )}
    </>
  );
  const quoted = typeof quote === "number";
  const atBreakeven = quoted && quote === game.dollarsPerkWh;
  const quoteLabel = quoted ? formatRateCompact(quote) : undefined;
  const quoteText = quoted
    ? atBreakeven
      ? "At breakeven"
      : `Breakeven ${quoteLabel}`
    : quote === "above-range"
      ? investor
        ? "Breakeven above range"
        : "Breakeven above cap"
      : quote === "unavailable"
        ? "Breakeven unavailable"
        : "Estimating breakeven…";

  const formattedCustomerChange = formatCustomerChange(
    customerChange,
    now.customers,
  );
  const rateSummary = investor
    ? `Rate ${formatRateSpoken(game.dollarsPerkWh)} per kilowatt-hour; market rate ${formatRateSpoken(marketRate)}; projected customers ${formattedCustomerChange} next month.`
    : `Rate ${formatRateSpoken(game.dollarsPerkWh)} per kilowatt-hour; target ${formatRateSpoken(targetRate)}; ${following ? "adjusting with inflation each January; " : ""}${hasEstimate ? `estimated rate score ${formattedRateScore} over the next year at this rate` : "calculating the rate score"}. You earn ${PUBLIC_RATE_POINTS_PER_CENT} points for each ${scoringIncrement} below the target and lose ${PUBLIC_RATE_POINTS_PER_CENT} for each ${scoringIncrement} above it, weighted by the coming year's share of lifetime sales.`;
  const rateScoreClass = `insightsRateScore ${
    rateScore(game.dollarsPerkWh) > 0
      ? "good"
      : rateScore(game.dollarsPerkWh) < 0
        ? "bad"
        : ""
  }`;
  const rateMetrics = (
    <>
      <span className="insightsRateMetric">
        <span className="insightsRateMetricLabel">Your rate</span>
        <strong className="insightsRateMetricValue">
          {formatRateCompact(game.dollarsPerkWh)}/kWh
        </strong>
      </span>
      {investor && (
        <span className="insightsRateMetric">
          <span className="insightsRateMetricLabel">Market</span>
          <span className="insightsRateMetricValue">
            {formatRateCompact(marketRate)}
          </span>
        </span>
      )}
      {investor ? (
        <span className="insightsRateMetric insightsRateMetricCustomers">
          <span className="insightsRateMetricLabel">Customers/mo</span>
          <strong className="insightsRateMetricValue">
            {formattedCustomerChange}
          </strong>
        </span>
      ) : (
        <span className="insightsRateMetric">
          <span className="insightsRateMetricLabel">Points / yr</span>
          <strong className={`insightsRateMetricValue ${rateScoreClass}`}>
            {formattedRateScore}
          </strong>
        </span>
      )}
    </>
  );

  return (
    <section
      className="programsPricing customerProgramSection"
      aria-label="Electricity pricing"
      aria-describedby="programsRateSummary"
    >
      <div className="programsPricingHeader">
        <Typography component="h3" variant="subtitle2">
          Electricity pricing
        </Typography>
        {canFollow && (
          <FormControlLabel
            className="programsRateFollow"
            labelPlacement="start"
            label="Follow inflation"
            control={
              <Switch
                color="primary"
                checked={following}
                slotProps={{ input: { "aria-label": "Follow inflation" } }}
                onChange={(event) =>
                  onDelta({ rateFollowsInflation: event.target.checked })
                }
              />
            }
          />
        )}
      </div>
      <div className="programsRateSurface" aria-hidden="true">
        <div className="insightsRateMetrics">{rateMetrics}</div>
      </div>
      {canFollow && (
        <span className="srOnly" role="status" aria-live="polite">
          {!following && announcedStop
            ? "Rate no longer follows inflation."
            : ""}
        </span>
      )}
      <span id="programsRateSummary" className="srOnly">
        {rateSummary}
      </span>
      {(game.policies?.programs.timeOfUse?.tier !== "Off" ||
        game.policies?.programs.curtailment?.tier !== "Off") &&
        game.policies && (
          <Typography variant="caption">
            Active programs adjust this rate.
          </Typography>
        )}
      <div
        className="budgetSlider"
        id="rateSliderControl"
        data-testid="rate-slider-control"
      >
        <div className="programsRateTrack">
          {canQuote && (
            <div className="programsRateChoice programsBreakeven">
              <Tooltip
                describeChild
                title={
                  quoted
                    ? `${atBreakeven ? "This rate" : "Set the lowest rate that"} covers projected costs over the next 12 months. ${investor ? "Market" : "Target"} ${formatRateCompact(investor ? marketRate : targetRate)}/kWh.`
                    : `${quoteText} · ${investor ? "Market" : "Target"} ${formatRateCompact(investor ? marketRate : targetRate)}/kWh`
                }
              >
                <button
                  type="button"
                  tabIndex={quoted ? 0 : -1}
                  aria-label={
                    quoted && !atBreakeven
                      ? `${quoteText} per kilowatt-hour. Set to breakeven`
                      : quoteText
                  }
                  aria-disabled={!quoted || atBreakeven}
                  onClick={() => {
                    if (quoted) setRate(quote);
                  }}
                >
                  {quoted && marker(quote)}
                  {quoteText}
                </button>
              </Tooltip>
            </div>
          )}
          <CommittedSlider
            id="rateSlider"
            committed={game.dollarsPerkWh}
            aria-label="The rate you charge for electricity generation"
            valueLabelDisplay="auto"
            valueLabelFormat={(rate) =>
              investor || !hasEstimate
                ? `${formatRateAxis(rate)}/kWh`
                : `${formatRateAxis(rate)}/kWh · ${formatRateScore(rateScore(rate))}/yr`
            }
            getAriaValueText={(rate) =>
              investor || !hasEstimate
                ? `${formatRateSpoken(rate)} per kilowatt-hour`
                : `${formatRateSpoken(rate)} per kilowatt-hour${following && rate === targetRate ? ", matches target" : ""}, rate score ${formatRateScore(rateScore(rate))} over the next year`
            }
            marks={marks}
            min={0}
            step={investor ? 0.001 : 0.01}
            max={max}
            onCommit={(dollarsPerkWh) => {
              setAnnouncement("");
              onDelta({ dollarsPerkWh });
            }}
          />
          <div className="programsRateChoice programsBenchmark">
            {canSetTarget ? (
              <button
                type="button"
                aria-label={`${formatRateCompact(targetRate)} target. ${atTarget ? "Current rate" : "Set to target"}`}
                aria-disabled={atTarget}
                onClick={() => setRate(targetRate)}
              >
                {benchmarkLabel}
              </button>
            ) : (
              <span>{benchmarkLabel}</span>
            )}
          </div>
          <span className="srOnly" aria-live="polite">
            {announcement}
          </span>
        </div>
      </div>
    </section>
  );
}
