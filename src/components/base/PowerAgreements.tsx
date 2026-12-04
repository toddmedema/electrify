import { currencyForLocation } from "../../helpers/Currency";
import { useMoney } from "./CurrencyContext";
import * as React from "react";
import { Avatar, Box, Button, Slider, Typography } from "@mui/material";
import type {
  GameType,
  PowerAgreementAccount,
  TransmissionLineOperatingType,
  UtilityId,
} from "../../Types";
import {
  AGREEMENT_UTILITIES,
  agreementCorridorId,
  agreementDate,
  agreementYearMinute,
  connectionAgreements,
  inheritedUtilityForCorridor,
  POWER_AGREEMENT_BLOCKS,
  powerAgreementQuote,
  utilityOwnedAt,
} from "../../helpers/PowerAgreements";
import { formatNumber, formatPercent, formatWatts } from "../../helpers/Format";
import { currentTick } from "../../helpers/GameSelectors";
import {
  adjacentMarketPricePerMWh,
  intertieContextForGame,
} from "../../helpers/Transmission";
import { useAppDispatch } from "../../Store";
import {
  acceptPowerAgreement,
  closePolicyDecision,
  openPolicyDecision,
  snackbarOpen,
} from "../../reducers/GameActions";
import AgreementForecastDetails, {
  RecordedAgreementHistory,
} from "./AgreementForecastDetails";
import { useAgreementForecast } from "./useAgreementForecast";
import DecisionDialog from "./DecisionDialog";
import UtilityLogoIcon from "./UtilityLogoIcon";
import { gameUtilityBranding } from "../../helpers/UtilityBranding";
import { getTerritoryDefinition } from "../../data/Territories";
import BuildDetails, { BuildDetailRow } from "./BuildDetails";
import BuildMetric from "./BuildMetric";
import BuildOptionCard from "./BuildOptionCard";
import { multiplayerRuntime } from "../../multiplayer/Registry";

export function agreementSummary(game: GameType, corridorId: string) {
  const utility = inheritedUtilityForCorridor(corridorId);
  if (!utility) return undefined;
  const coverage = connectionAgreements(game, utility).reduce(
    (sum, source) =>
      sum +
      (source.active && source.direction === "buy"
        ? source.nominalW * source.deliverability
        : 0),
    0,
  );
  const replacement = POWER_AGREEMENT_BLOCKS.some(
    (block) =>
      block.utilityId === utility &&
      powerAgreementQuote(game, block.id)?.direction === "buy",
  );
  return `${formatWatts(coverage)} committed${replacement ? " · Replacement available" : ""}`;
}
const monthlyEnergy = (value: number) =>
  `${formatNumber(value, { maximumFractionDigits: 0 })} MWh/month`;
type AgreementSource = ReturnType<typeof connectionAgreements>[number];
type AgreementQuote = NonNullable<ReturnType<typeof powerAgreementQuote>>;
const years = (value: number) => {
  const amount = formatNumber(value, {
    maximumFractionDigits: value < 0.01 ? 5 : value < 0.1 ? 3 : 1,
  });
  return `${amount} ${Number(amount) === 1 ? "year" : "years"}`;
};
function discountRate(price: number, marketPrice?: number) {
  if (
    !(price > 0) ||
    !Number.isFinite(price) ||
    marketPrice === undefined ||
    !(marketPrice > 0) ||
    !Number.isFinite(marketPrice)
  )
    return "Unavailable";
  return `${formatNumber((1 - price / marketPrice) * 100, { maximumFractionDigits: 1 })}%`;
}
function marketComparison(price: number, marketPrice?: number) {
  if (
    !(price > 0) ||
    marketPrice === undefined ||
    !Number.isFinite(marketPrice)
  )
    return "Comparison unavailable";
  const difference = (marketPrice / price - 1) * 100;
  return Math.abs(difference) < 0.05
    ? "About the same"
    : `${formatNumber(Math.abs(difference), { maximumFractionDigits: 1 })}% ${difference > 0 ? "higher" : "lower"}`;
}
function AgreementMetrics({
  capacityW,
  price,
  startMinute,
  endMinute,
  termsVersion,
  minimumMWh,
  selling,
  showMinimumNote = false,
}: {
  capacityW: number;
  price: string;
  startMinute?: number;
  endMinute: number;
  termsVersion: number;
  minimumMWh: number;
  selling: boolean;
  showMinimumNote?: boolean;
}) {
  return (
    <>
      <BuildMetric
        label={selling ? "Sell up to" : "Buy up to"}
        value={formatWatts(capacityW)}
      />
      <BuildMetric label="Price" value={price} />
      <BuildMetric
        label={startMinute === undefined ? "Final month" : "Delivery months"}
        value={
          startMinute === undefined
            ? finalMonth(endMinute)
            : `${firstMonth(startMinute)} – ${finalMonth(endMinute)}`
        }
      />
      {selling ? (
        <BuildMetric label="Delivery" value="Surplus only" />
      ) : (
        <BuildMetric
          label="Min payment"
          value={minimumPurchase(termsVersion, minimumMWh, capacityW)}
          note={
            showMinimumNote && termsVersion !== 1
              ? "Paid even if unused"
              : undefined
          }
        />
      )}
    </>
  );
}

function firstMonth(startMinute: number) {
  return agreementDate(startMinute).replace(/^\d+ /, "");
}

function finalMonth(endMinute: number) {
  return agreementDate(endMinute, true).replace(/^\d+ /, "");
}

function minimumPurchase(
  version: number,
  minimumMWh: number,
  deliverableW: number,
) {
  if (version === 1) return "No minimum purchase";
  return version === 2
    ? `${formatWatts(deliverableW)} when available`
    : monthlyEnergy(minimumMWh);
}

function DetailValue({
  value,
  caption,
}: {
  value: React.ReactNode;
  caption?: React.ReactNode;
}) {
  return (
    <>
      <span>{value}</span>
      {caption && (
        <Typography component="div" variant="caption" color="textSecondary">
          {caption}
        </Typography>
      )}
    </>
  );
}

function ActiveTradeDetails({
  source,
  marketPrice,
  rate,
  money,
  account,
}: {
  source: AgreementSource;
  marketPrice?: number;
  rate: (value: number) => string;
  money: (value: number) => string;
  account?: PowerAgreementAccount;
}) {
  const selling = source.direction === "sell";
  const totals = account?.months.reduce(
    (sum, row) => ({
      available: sum.available + row.availableMWh,
      useful: sum.useful + row.usefulMWh,
      payment: sum.payment + row.payment,
    }),
    { available: 0, useful: 0, payment: 0 },
  );
  return (
    <BuildDetails label="Trade details">
      {!source.inherited && (
        <BuildDetailRow
          label="First month"
          value={firstMonth(source.startMinute)}
        />
      )}
      <BuildDetailRow
        label={selling ? "Max monthly delivery" : "Max monthly supply"}
        value={monthlyEnergy(source.maximumMWhPerMonth)}
      />
      {!selling && source.termsVersion !== 1 && (
        <BuildDetailRow label="Minimum" value="Paid even if unused" />
      )}
      {marketPrice !== undefined && marketPrice > 0 && (
        <BuildDetailRow
          label="Market now"
          value={
            <DetailValue
              value={rate(marketPrice)}
              caption={marketComparison(source.priceToday, marketPrice)}
            />
          }
        />
      )}
      {account && totals && (
        <BuildDetailRow
          label={selling ? "Energy sold" : "Energy used"}
          value={
            <div className="powerAgreementUsage">
              <DetailValue
                value={
                  selling
                    ? `${formatNumber(totals.useful, { maximumFractionDigits: 0 })} MWh sold · ${money(totals.payment)} earned`
                    : totals.available > 0
                      ? `${formatPercent(totals.useful / totals.available, 1)} used`
                      : "No available minimum"
                }
                caption={`Recorded since ${agreementDate(account.accountingStartMinute)}`}
              />
              {!selling && totals.available > 0 && (
                <meter
                  aria-label="Share of available energy used"
                  value={totals.useful}
                  max={totals.available}
                />
              )}
            </div>
          }
        />
      )}
    </BuildDetails>
  );
}

export default function PowerAgreements({
  game,
  line,
}: {
  game: GameType;
  line?: TransmissionLineOperatingType;
}) {
  const { currency, formatMoneyFull } = useMoney(
    currencyForLocation(game.location, game.startingYear),
  );
  const rate = (value: number) =>
    Number.isFinite(value) ? `${formatMoneyFull(value)}/MWh` : "Unavailable";
  const dispatch = useAppDispatch();
  const [review, setReview] = React.useState<AgreementQuote>();
  const [historyId, setHistoryId] = React.useState<string>();
  const [forecastCommitted, setForecastCommitted] = React.useState(true);
  const [accepting, setAccepting] = React.useState(false);
  const [acceptanceError, setAcceptanceError] = React.useState<string>();
  const corridorUtility = line && inheritedUtilityForCorridor(line.corridorId);
  const utilities = line
    ? corridorUtility
      ? [corridorUtility]
      : []
    : AGREEMENT_UTILITIES.filter((id) =>
        utilityOwnedAt(game, id, game.date.minute),
      );
  const sources = utilities.flatMap((utility) =>
    connectionAgreements(game, utility).map((source) => ({ source, utility })),
  );
  const active = sources.filter(
    ({ source }) => game.date.minute < source.endMinute,
  );
  const expired = sources.filter(
    ({ source }) => game.date.minute >= source.endMinute,
  );
  const offers = POWER_AGREEMENT_BLOCKS.flatMap((block) => {
    if (!utilities.includes(block.utilityId)) return [];
    const quote = powerAgreementQuote(game, block.id);
    return quote ? [quote] : [];
  });
  const branding = gameUtilityBranding(game);
  const selling = review?.direction === "sell";
  const offerUnavailable =
    !!review && !offers.some(({ id }) => id === review.id);
  const acceptanceMessage = offerUnavailable
    ? "This offer is no longer available."
    : acceptanceError;
  const replacement = review && !selling && isReplacement(review);
  const territoryContext = (utility: UtilityId) =>
    utilities.length > 1 ? getTerritoryDefinition(utility)?.name : undefined;
  const reviewTitle = (quote: AgreementQuote) => {
    const territory = territoryContext(quote.utilityId);
    const action =
      quote.direction === "sell"
        ? "sale"
        : isReplacement(quote)
          ? "replacement"
          : "trade";
    return `Review ${quote.name} ${action}${territory ? ` for ${territory}` : ""}`;
  };
  function isReplacement(quote: AgreementQuote) {
    return sources.some(
      ({ source }) =>
        source.id === quote.id || source.id.startsWith(`${quote.id}:`),
    );
  }
  const history = expired.find(({ source }) => source.id === historyId);
  const historyTitle = (source: AgreementSource, utility: UtilityId) => {
    const territory = territoryContext(utility);
    const repeated = expired.some(
      (entry) =>
        entry.utility === utility &&
        entry.source.id !== source.id &&
        entry.source.name === source.name,
    );
    return `${source.name} recorded history${territory ? ` for ${territory}` : ""}${repeated ? `, expired ${agreementDate(source.endMinute)}` : ""}`;
  };
  const forecast = useAgreementForecast(
    game,
    review?.receipt,
    forecastCommitted,
  );
  const restore = React.useRef<HTMLElement | null>(null);
  const portfolio = React.useRef<HTMLElement | null>(null);
  const sectionId = React.useId();
  const token = `power-agreement:${line?.id ?? "portfolio"}`;
  const reviewing = !!review;
  React.useEffect(() => {
    if (!reviewing && !historyId) return;
    dispatch(openPolicyDecision(token));
    return () => {
      dispatch(closePolicyDecision(token));
    };
  }, [dispatch, token, reviewing, historyId]);
  if (utilities.length === 0) return null;
  const now = currentTick(game);
  const marketContext = intertieContextForGame(game);
  const marketPriceFor = (sourceId: string, utility: UtilityId) =>
    now
      ? adjacentMarketPricePerMWh(
          agreementCorridorId(sourceId, utility),
          marketContext,
          now.minute,
          now,
        )
      : undefined;
  const referencePrice =
    review &&
    (review.receipt.signingMarketPricePerMWh ??
      marketPriceFor(review.id, review.utilityId));
  const changeDuration = (value: number | number[]) => {
    if (!review) return;
    const quote = powerAgreementQuote(
      game,
      review.id,
      3,
      Array.isArray(value) ? value[0] : value,
    );
    if (quote) {
      setReview(quote);
      setForecastCommitted(false);
    }
  };
  const close = () => {
    setReview(undefined);
    setHistoryId(undefined);
    setAcceptanceError(undefined);
  };
  const avatarFor = (id: string) => (
    <Avatar className="powerAgreementAvatar">
      <UtilityLogoIcon logo={branding.forTrade(id)} />
    </Avatar>
  );
  const accountFor = (id: string) =>
    game.transmission?.agreementAccounts?.find(
      (entry) => entry.agreementId === id,
    );
  return (
    <Box
      component="section"
      ref={portfolio}
      tabIndex={-1}
      aria-label="Power trades"
      className="powerAgreements"
    >
      <section
        className="powerAgreementSection"
        aria-labelledby={`${sectionId}-active`}
      >
        <Typography
          component="h3"
          variant="subtitle2"
          id={`${sectionId}-active`}
        >
          Active
        </Typography>
        <div className="powerAgreementCards">
          {active.map(({ source, utility }) => {
            const capacityW = source.nominalW * source.deliverability;
            const marketPrice = marketPriceFor(source.id, utility);
            const account = accountFor(source.id);
            const startsLater = source.startMinute > game.date.minute;
            const reduction =
              source.reductionYear !== undefined &&
              game.date.minute < agreementYearMinute(source.reductionYear) &&
              (source.reducedNominalW ?? 0) > 0
                ? {
                    year: source.reductionYear,
                    capacityW: source.reducedNominalW! * source.deliverability,
                  }
                : undefined;
            return (
              <BuildOptionCard
                key={source.id}
                name={source.name}
                component="article"
                titleComponent="h4"
                className="powerAgreement"
                avatar={avatarFor(source.id)}
                detailsInHeader
                context={[
                  territoryContext(utility),
                  startsLater && `Starts ${agreementDate(source.startMinute)}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                summary={
                  reduction && (
                    <Typography
                      className="powerAgreementReduction"
                      variant="body2"
                      color="warning.main"
                    >
                      {formatWatts(capacityW)} →{" "}
                      {formatWatts(reduction.capacityW)} on 1 Jan{" "}
                      {reduction.year}
                    </Typography>
                  )
                }
                metrics={
                  <AgreementMetrics
                    capacityW={capacityW}
                    price={rate(source.priceToday)}
                    endMinute={source.endMinute}
                    termsVersion={source.termsVersion}
                    minimumMWh={source.minimumMWhPerMonth}
                    selling={source.direction === "sell"}
                  />
                }
                details={
                  <ActiveTradeDetails
                    source={source}
                    marketPrice={marketPrice}
                    rate={rate}
                    money={formatMoneyFull}
                    account={account}
                  />
                }
              />
            );
          })}
          {!active.length && (
            <Typography color="textSecondary" variant="body2">
              No active trades.
            </Typography>
          )}
        </div>
      </section>
      <section
        className="powerAgreementSection"
        aria-labelledby={`${sectionId}-offers`}
      >
        <Typography
          component="h3"
          variant="subtitle2"
          id={`${sectionId}-offers`}
        >
          Offers
        </Typography>
        <div className="powerAgreementCards">
          {offers.map((quote) => (
            <BuildOptionCard
              key={quote.id}
              name={quote.name}
              component="article"
              titleComponent="h4"
              className="powerAgreement"
              avatar={avatarFor(quote.id)}
              context={territoryContext(quote.utilityId)}
              metrics={
                <AgreementMetrics
                  capacityW={quote.deliverableW}
                  showMinimumNote
                  price={rate(quote.priceToday)}
                  startMinute={quote.receipt.startMinute}
                  endMinute={quote.receipt.endMinute}
                  termsVersion={quote.receipt.termsVersion}
                  minimumMWh={quote.minimumMWhPerMonth}
                  selling={quote.direction === "sell"}
                />
              }
              review={{
                ariaLabel: reviewTitle(quote),
                disabled: false,
                hideBuyIcon: quote.direction === "sell",
                onClick: (event) => {
                  restore.current = event.currentTarget;
                  setForecastCommitted(true);
                  setAcceptanceError(undefined);
                  setReview(quote);
                },
              }}
            />
          ))}
          {!offers.length && (
            <Typography color="textSecondary" variant="body2">
              No offers right now.
            </Typography>
          )}
        </div>
      </section>
      {expired.length > 0 && (
        <details className="powerAgreementHistory">
          <summary>History</summary>
          <div className="powerAgreementCards">
            {expired.map(({ source, utility }) => (
              <BuildOptionCard
                key={source.id}
                name={source.name}
                component="article"
                titleComponent="h4"
                className="powerAgreement"
                avatar={avatarFor(source.id)}
                context={[
                  territoryContext(utility),
                  `Expired ${agreementDate(source.endMinute)}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                headerActions={
                  accountFor(source.id) && (
                    <Button
                      size="small"
                      onClick={(event) => {
                        restore.current = event.currentTarget;
                        setHistoryId(source.id);
                      }}
                      aria-label={historyTitle(source, utility)}
                    >
                      View history
                    </Button>
                  )
                }
              />
            ))}
          </div>
        </details>
      )}
      <DecisionDialog
        open={!!review || !!history}
        fullWidth
        maxWidth="sm"
        closable
        closeDisabled={accepting}
        title={
          review
            ? reviewTitle(review)
            : history
              ? historyTitle(history.source, history.utility)
              : "Trade recorded history"
        }
        onClose={close}
        disableRestoreFocus
        onExited={() => {
          const target = restore.current?.isConnected
            ? restore.current
            : portfolio.current;
          target?.focus();
        }}
        actions={
          <>
            <Button onClick={close} disabled={accepting}>
              Back
            </Button>
            {review && (
              <Button
                variant="contained"
                disabled={accepting || offerUnavailable}
                onClick={async () => {
                  if (!review || accepting) return;
                  const fresh = powerAgreementQuote(
                    game,
                    review.id,
                    3,
                    review.durationYears,
                  );
                  if (fresh?.quoteKey !== review.quoteKey) {
                    if (fresh) setReview(fresh);
                    setAcceptanceError(
                      fresh
                        ? "Trade terms changed. Review the updated offer."
                        : "This offer is no longer available.",
                    );
                    return;
                  }
                  setAccepting(true);
                  setAcceptanceError(undefined);
                  const payload = {
                    blockId: review.id,
                    quoteKey: review.quoteKey,
                    durationYears: review.durationYears,
                  };
                  try {
                    if (game.multiplayer) {
                      const multiplayer = multiplayerRuntime();
                      if (!multiplayer)
                        throw new Error(
                          "The shared game is unavailable. Try again.",
                        );
                      await multiplayer.submit({
                        kind: "action",
                        name: "acceptPowerAgreement",
                        payload,
                      });
                    } else dispatch(acceptPowerAgreement(payload));
                    const receipt = dispatch((_dispatch, getState) =>
                      getState().game.transmission?.acceptedAgreements?.find(
                        (entry) =>
                          entry.blockId === review.id &&
                          entry.cycle === review.receipt.cycle,
                      ),
                    );
                    if (!receipt)
                      throw new Error(
                        "Trade terms changed. Review the updated offer.",
                      );
                    restore.current =
                      (line &&
                        document.getElementById(
                          `intertie-disclosure-${line.id}`,
                        )) ||
                      portfolio.current;
                    close();
                    dispatch(
                      snackbarOpen(
                        `Trade accepted. Delivery starts ${agreementDate(receipt.startMinute)}`,
                      ),
                    );
                  } catch (error) {
                    const updated = dispatch((_dispatch, getState) =>
                      powerAgreementQuote(
                        getState().game,
                        review.id,
                        3,
                        review.durationYears,
                      ),
                    );
                    if (updated) setReview(updated);
                    setAcceptanceError(
                      error instanceof Error
                        ? error.message
                        : "Could not accept the trade. Try again.",
                    );
                  } finally {
                    setAccepting(false);
                  }
                }}
              >
                {selling ? "Accept sale" : "Accept trade"}
              </Button>
            )}
          </>
        }
      >
        {acceptanceMessage && (
          <Typography role="alert" color="error">
            {acceptanceMessage}
          </Typography>
        )}
        {history ? (
          <RecordedAgreementHistory
            currency={currency}
            startMinute={history.source.startMinute}
            account={accountFor(history.source.id)}
            selling={history.source.direction === "sell"}
          />
        ) : (
          review && (
            <>
              <Box className="powerAgreementDuration">
                <Typography variant="body2">
                  <strong>{years(review.durationYears)}</strong>
                </Typography>
                <Slider
                  disabled={accepting || offerUnavailable}
                  className="constructionCapacitySlider"
                  aria-label="Duration"
                  value={review.durationYears}
                  min={1}
                  max={10}
                  step={1}
                  valueLabelDisplay="off"
                  getAriaValueText={years}
                  onChange={(_event, value) => changeDuration(value)}
                  onChangeCommitted={() => setForecastCommitted(true)}
                />
              </Box>
              <Box className="powerAgreementTerms">
                <BuildDetails
                  label={
                    replacement ? "Replacement trade terms" : "Trade terms"
                  }
                >
                  <BuildDetailRow
                    label={selling ? "Sale price" : "Trade price"}
                    value={
                      <DetailValue
                        value={rate(review.priceToday)}
                        caption={
                          selling
                            ? "Set at the market price when you sign. Adjusts for inflation."
                            : "Follows inflation"
                        }
                      />
                    }
                  />
                  {!selling && (
                    <>
                      <BuildDetailRow
                        label="Reference price"
                        value={
                          referencePrice === undefined
                            ? "Unavailable"
                            : rate(referencePrice)
                        }
                      />
                      <BuildDetailRow
                        label="Discount"
                        value={discountRate(review.priceToday, referencePrice)}
                      />
                    </>
                  )}
                  {selling ? (
                    <BuildDetailRow
                      label="What you sell"
                      value={
                        <DetailValue
                          value="Surplus power"
                          caption="You earn only for power delivered after serving customers and charging storage."
                        />
                      }
                    />
                  ) : (
                    <BuildDetailRow
                      label="Min payment"
                      value={
                        <DetailValue
                          value={minimumPurchase(
                            review.receipt.termsVersion,
                            review.minimumMWhPerMonth,
                            review.deliverableW,
                          )}
                          caption={
                            review.receipt.termsVersion === 1
                              ? undefined
                              : "Paid even if unused"
                          }
                        />
                      }
                    />
                  )}
                  <BuildDetailRow
                    label={selling ? "Maximum delivery" : "Maximum supply"}
                    value={
                      <DetailValue
                        value={`${formatNumber(review.deliverableW / 1e6, { maximumFractionDigits: 1 })} MW`}
                        caption={monthlyEnergy(review.maximumMWhPerMonth)}
                      />
                    }
                  />
                  <BuildDetailRow
                    label="Duration"
                    value={years(review.durationYears)}
                  />
                  <BuildDetailRow
                    label="First month"
                    value={firstMonth(review.receipt.startMinute)}
                  />
                  <BuildDetailRow
                    label="Final month"
                    value={finalMonth(review.receipt.endMinute)}
                  />
                  <AgreementForecastDetails
                    currency={currency}
                    forecast={forecast}
                    horizon={`over ${years(review.durationYears)}`}
                  />
                </BuildDetails>
              </Box>
            </>
          )
        )}
      </DecisionDialog>
    </Box>
  );
}
