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
  agreementCorridorId,
  agreementDate,
  agreementUtilities,
  agreementYearMinute,
  connectionAgreements,
  inheritedUtilityForCorridor,
  powerAgreementQuote,
  utilityOwnedAt,
} from "../../helpers/PowerAgreements";
import {
  formatNumber,
  formatWatts,
  formatDecimalNumber,
} from "../../helpers/Format";
import {
  formatSummaryPercent,
  formatSummaryNumber,
  formatSummaryWatts,
} from "../../helpers/SummaryFormat";
import { MINUTES_PER_MONTH } from "../../helpers/DateTime";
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
import { marketUtility } from "../../helpers/UtilityMarket";
import {
  agreementMarketFor,
  regionalContractEndMinute,
  regionalContractLine,
  REGIONAL_CONTRACT_PRODUCTS,
  type RegionalContractProduct,
} from "../../helpers/RegionalPowerContracts";
import { adjacentMarketForCorridor } from "../../data/AdjacentMarkets";
import { INTERTIE_ARCHETYPES } from "../../data/IntertieArchetypes";
import BuildDetails, { BuildDetailRow } from "./BuildDetails";
import BuildMetric from "./BuildMetric";
import BuildOptionCard from "./BuildOptionCard";

export function agreementSummary(game: GameType, corridorId: string) {
  const utility = inheritedUtilityForCorridor(game, corridorId);
  if (!utility) return undefined;
  const coverage = connectionAgreements(game, utility).reduce(
    (sum, source) =>
      sum +
      (source.active && source.direction === "buy"
        ? source.nominalW * source.deliverability
        : 0),
    0,
  );
  const replacement = agreementMarketFor(game)?.agreementBlocks.some(
    (block) =>
      !block.product &&
      block.utilityId === utility &&
      powerAgreementQuote(game, block.id)?.direction === "buy",
  );
  return `${formatSummaryWatts(coverage)} committed${replacement ? " · Replacement available" : ""}`;
}
const contractQuantity = (value: number) =>
  formatDecimalNumber(value, { digits: 6, trim: true });
const monthlyEnergy = (value: number) => `${contractQuantity(value)} MWh/month`;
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
  return `${formatSummaryNumber((1 - price / marketPrice) * 100)}%`;
}
function productMarketComparison(price: number, marketPrice?: number) {
  if (
    !(price > 0) ||
    !Number.isFinite(price) ||
    marketPrice === undefined ||
    !(marketPrice > 0) ||
    !Number.isFinite(marketPrice)
  )
    return "Unavailable";
  const difference = (price / marketPrice - 1) * 100;
  return Math.abs(difference) < 0.05
    ? "Same as spot"
    : `Agreement is ${formatSummaryNumber(Math.abs(difference))}% ${difference > 0 ? "higher" : "lower"}`;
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
    : `${formatSummaryNumber(Math.abs(difference))}% ${difference > 0 ? "higher" : "lower"}`;
}
function AgreementMetrics({
  capacityW,
  termYears,
  price,
  startMinute,
  endMinute,
  minimumMWh,
  selling,
  startingYear,
  product,
}: {
  capacityW: number;
  termYears?: number;
  price: string;
  startMinute?: number;
  endMinute: number;
  minimumMWh: number;
  selling: boolean;
  startingYear?: number;
  product?: RegionalContractProduct;
}) {
  return (
    <>
      <BuildMetric
        label={selling ? "Sell up to" : "Buy up to"}
        value={formatWatts(capacityW)}
      />
      <BuildMetric label="Price" value={price} />
      {termYears !== undefined ? (
        <BuildMetric label="Term" value={years(termYears)} />
      ) : (
        <BuildMetric
          label={startMinute === undefined ? "Final month" : "Delivery months"}
          value={
            startMinute === undefined
              ? finalMonth(endMinute, startingYear)
              : `${firstMonth(startMinute, startingYear)} – ${finalMonth(endMinute, startingYear)}`
          }
        />
      )}
      {selling ? (
        <BuildMetric label="Delivery" value="Surplus only" />
      ) : product ? (
        <BuildMetric
          label="Monthly minimum"
          value={
            product === "seasonal"
              ? "None"
              : `${REGIONAL_CONTRACT_PRODUCTS[product].minimumFraction * 100}% of supply`
          }
        />
      ) : (
        <BuildMetric label="Min purchase" value={monthlyEnergy(minimumMWh)} />
      )}
    </>
  );
}

function firstMonth(startMinute: number, startingYear = 2005) {
  return agreementDate(startMinute, false, startingYear).replace(/^\d+ /, "");
}

function finalMonth(endMinute: number, startingYear = 2005) {
  return agreementDate(endMinute, true, startingYear).replace(/^\d+ /, "");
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

function ActiveAgreementDetails({
  source,
  marketPrice,
  rate,
  money,
  account,
  startingYear,
}: {
  source: AgreementSource;
  marketPrice?: number;
  rate: (value: number) => string;
  money: (value: number) => string;
  account?: PowerAgreementAccount;
  startingYear: number;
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
    <BuildDetails label="Agreement details">
      {!source.inherited && (
        <BuildDetailRow
          label="First month"
          value={firstMonth(source.startMinute, startingYear)}
        />
      )}
      <BuildDetailRow
        label={selling ? "Max monthly delivery" : "Max monthly supply"}
        value={monthlyEnergy(source.maximumMWhPerMonth)}
      />
      {source.product && (
        <BuildDetailRow
          label="Availability"
          value={
            source.product === "seasonal"
              ? "Interruptible · no reserve credit"
              : "Firm"
          }
        />
      )}
      {source.product && source.minimumMWhPerMonth > 0 && (
        <BuildDetailRow
          label="Minimum purchase"
          value={`Pay for at least ${REGIONAL_CONTRACT_PRODUCTS[source.product].minimumFraction * 100}% of available energy, even if unused.`}
        />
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
                    ? `${formatSummaryNumber(totals.useful)} MWh sold · ${money(totals.payment)} earned`
                    : totals.available > 0
                      ? `${formatSummaryPercent(totals.useful / totals.available)} used`
                      : "No available minimum"
                }
                caption={`Recorded since ${agreementDate(account.accountingStartMinute, false, startingYear)}`}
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

function noOffersMessage(game: GameType, line?: TransmissionLineOperatingType) {
  if (!game.regionalContracts) return "Check back later for new offers.";
  // With no quote available now, a new offer starts next month at the earliest.
  if (
    regionalContractEndMinute(game) - game.date.minute <=
    12 * MINUTES_PER_MONTH
  )
    return "New agreements need at least a year from their start date.";
  if (line?.paused) return "Resume this intertie to check for offers.";
  return "Check back later for new offers.";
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
  const [comparing, setComparing] = React.useState(false);
  const [review, setReview] = React.useState<AgreementQuote>();
  const [historyId, setHistoryId] = React.useState<string>();
  const [forecastCommitted, setForecastCommitted] = React.useState(true);
  const [accepting, setAccepting] = React.useState(false);
  const [acceptanceError, setAcceptanceError] = React.useState<string>();
  const market = agreementMarketFor(game);
  const corridorUtility =
    line && inheritedUtilityForCorridor(game, line.corridorId);
  const regionalLine = game.regionalContracts ? line : undefined;
  // Acquired utilities can carry supply contracts without a physical intertie.
  // Completed regional rows own their records and offers. The portfolio only
  // fills the gaps, including expired terms from those suppliers.
  const recordsOnly = !!game.regionalContracts && !line;
  const supplier =
    regionalLine && adjacentMarketForCorridor(regionalLine.corridorId)?.name;
  const utilities =
    line && !regionalLine
      ? corridorUtility
        ? [corridorUtility]
        : []
      : (market ? agreementUtilities(market) : []).filter((id) =>
          utilityOwnedAt(game, id, game.date.minute),
        );
  const sources = utilities.flatMap((utility) =>
    connectionAgreements(game, utility)
      .filter((source) => {
        if (!game.regionalContracts || !market) return true;
        const corridor = agreementCorridorId(market, source.id, utility);
        return regionalLine
          ? corridor === regionalLine.corridorId
          : !regionalContractLine(game, corridor);
      })
      .map((source) => ({ source, utility })),
  );
  const active = sources.filter(
    ({ source }) => game.date.minute < source.endMinute,
  );
  const expired = sources.filter(
    ({ source }) => game.date.minute >= source.endMinute,
  );
  const offers = (recordsOnly ? [] : (market?.agreementBlocks ?? [])).flatMap(
    (block) => {
      if (regionalLine && block.corridorId !== regionalLine.corridorId)
        return [];
      if (!utilities.includes(block.utilityId)) return [];
      const quote = powerAgreementQuote(game, block.id);
      return quote ? [quote] : [];
    },
  );
  const renewal =
    regionalLine &&
    offers.length === 1 &&
    active.some(({ source }) => source.id.startsWith(`${offers[0].id}:`));
  const branding = gameUtilityBranding(game);
  const selling = review?.direction === "sell";
  const offerUnavailable =
    !!review && !offers.some(({ id }) => id === review.id);
  const acceptanceMessage = offerUnavailable
    ? "This offer is no longer available."
    : acceptanceError;
  const replacement = review && !selling && isReplacement(review);
  const territoryContext = (utility: UtilityId) =>
    market && utilities.length > 1
      ? marketUtility(market, utility)?.name
      : undefined;
  const reviewTitle = (quote: AgreementQuote) => {
    const territory = territoryContext(quote.utilityId);
    const action =
      quote.direction === "sell"
        ? "sale"
        : renewal
          ? "renewal"
          : isReplacement(quote)
            ? "replacement"
            : "agreement";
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
    return `${source.name} recorded history${territory ? ` for ${territory}` : ""}${repeated ? `, expired ${agreementDate(source.endMinute, false, game.startingYear)}` : ""}`;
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
  const reviewing = comparing || !!review;
  React.useEffect(() => {
    if (!reviewing && !historyId) return;
    dispatch(openPolicyDecision(token));
    return () => {
      dispatch(closePolicyDecision(token));
    };
  }, [dispatch, token, reviewing, historyId]);
  if (!market || utilities.length === 0 || (recordsOnly && !sources.length))
    return null;
  const now = currentTick(game);
  const marketContext = intertieContextForGame(game);
  const marketPriceFor = (sourceId: string, utility: UtilityId) =>
    now
      ? adjacentMarketPricePerMWh(
          agreementCorridorId(market, sourceId, utility),
          marketContext,
          now.minute,
          now,
        )
      : undefined;
  const minimumDurationYears = review?.product
    ? REGIONAL_CONTRACT_PRODUCTS[review.product].minimumYears
    : 1;
  const referencePrice =
    review &&
    (review.receipt.signingMarketPricePerMWh ??
      marketPriceFor(review.id, review.utilityId));
  const changeDuration = (value: number | number[]) => {
    if (!review) return;
    const quote = powerAgreementQuote(
      game,
      review.id,
      Array.isArray(value) ? value[0] : value,
    );
    if (quote) {
      setReview(quote);
      setForecastCommitted(false);
    }
  };
  const close = () => {
    setComparing(false);
    setReview(undefined);
    setHistoryId(undefined);
    setAcceptanceError(undefined);
  };
  const startReview = (quote: AgreementQuote) => {
    setForecastCommitted(true);
    setAcceptanceError(undefined);
    setReview(quote);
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
      aria-label="Power agreements"
      className="powerAgreements"
    >
      {(!game.regionalContracts || active.length > 0) && (
        <section
          className="powerAgreementSection"
          aria-label={regionalLine ? "Signed agreements" : undefined}
          aria-labelledby={regionalLine ? undefined : `${sectionId}-active`}
        >
          {!regionalLine && (
            <Typography
              component="h3"
              variant="subtitle2"
              id={`${sectionId}-active`}
            >
              Active
            </Typography>
          )}
          <div className="powerAgreementCards">
            {active.map(({ source, utility }) => {
              const capacityW = source.nominalW * source.deliverability;
              const marketPrice = marketPriceFor(source.id, utility);
              const account = accountFor(source.id);
              const startsLater = source.startMinute > game.date.minute;
              const reduction =
                source.reductionYear !== undefined &&
                game.date.minute <
                  agreementYearMinute(market, source.reductionYear) &&
                (source.reducedNominalW ?? 0) > 0
                  ? {
                      year: source.reductionYear,
                      capacityW:
                        source.reducedNominalW! * source.deliverability,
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
                    source.product &&
                      game.transmission?.lines.find(
                        (line) =>
                          line.corridorId ===
                          agreementCorridorId(market, source.id, utility),
                      )?.paused &&
                      "Intertie paused",
                    startsLater &&
                      `Starts ${agreementDate(source.startMinute, false, game.startingYear)}`,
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
                      startingYear={game.startingYear}
                      product={source.product}
                      price={rate(source.priceToday)}
                      endMinute={source.endMinute}
                      minimumMWh={source.minimumMWhPerMonth}
                      selling={source.direction === "sell"}
                    />
                  }
                  details={
                    <ActiveAgreementDetails
                      source={source}
                      marketPrice={marketPrice}
                      rate={rate}
                      money={formatMoneyFull}
                      account={account}
                      startingYear={game.startingYear}
                    />
                  }
                />
              );
            })}
            {!active.length && (
              <Typography color="textSecondary" variant="body2">
                {offers.length
                  ? "Review an offer below to start an agreement."
                  : "No active agreements."}
              </Typography>
            )}
          </div>
        </section>
      )}
      {regionalLine ? (
        offers.length > 0 ? (
          <div className="intertieOffer">
            <div>
              <Typography
                variant="body2"
                sx={{ fontWeight: "var(--font-weight-emphasis)" }}
              >
                {supplier}
              </Typography>
              <Typography variant="body2" color="textSecondary">
                {renewal
                  ? "Renewal available"
                  : offers.length === 1
                    ? "1 offer"
                    : `${offers.length} offers`}
              </Typography>
            </div>
            <Button
              variant="outlined"
              className="compareIntertieOffers"
              onClick={(event) => {
                restore.current = event.currentTarget;
                if (renewal) startReview(offers[0]);
                else setComparing(true);
              }}
            >
              {renewal ? "Review renewal" : "Compare offers"}
            </Button>
          </div>
        ) : (
          !active.length && (
            <Typography variant="body2" color="textSecondary">
              {noOffersMessage(game, regionalLine)}
            </Typography>
          )
        )
      ) : recordsOnly ? null : (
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
                context={[
                  territoryContext(quote.utilityId),
                  quote.product &&
                    (quote.product === "seasonal"
                      ? "Interruptible backup"
                      : quote.product === "firm"
                        ? "Backup for shortages"
                        : "Used before dispatchable plants"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                metrics={
                  <AgreementMetrics
                    capacityW={quote.deliverableW}
                    termYears={quote.product ? quote.durationYears : undefined}
                    startingYear={game.startingYear}
                    product={quote.product}
                    price={rate(quote.priceToday)}
                    startMinute={quote.receipt.startMinute}
                    endMinute={quote.receipt.endMinute}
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
                    startReview(quote);
                  },
                }}
              />
            ))}
            {!offers.length && (
              <Typography color="textSecondary" variant="body2">
                {noOffersMessage(game)}
              </Typography>
            )}
          </div>
        </section>
      )}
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
                  `Expired ${agreementDate(source.endMinute, false, game.startingYear)}`,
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
      {regionalLine && comparing && !review && (
        <DecisionDialog
          open
          fullWidth
          maxWidth="md"
          closable
          title={
            <>
              Compare offers
              <Typography
                component="span"
                sx={{ display: "block" }}
                variant="body2"
                color="textSecondary"
              >
                {[supplier, regionalLine.name].filter(Boolean).join(" · ")}
              </Typography>
            </>
          }
          onClose={close}
          actions={<Button onClick={close}>Back</Button>}
        >
          {offers.length ? (
            <div className="intertieComparison">
              {offers.map((quote) => {
                const product = REGIONAL_CONTRACT_PRODUCTS[quote.product!];
                return (
                  <article key={quote.id} aria-label={quote.name}>
                    <header>
                      {avatarFor(quote.id)}
                      <h3>{product.name}</h3>
                    </header>
                    <p>
                      {quote.product === "seasonal"
                        ? "Interruptible backup"
                        : quote.product === "firm"
                          ? "Firm backup for shortages"
                          : "Firm supply before dispatchable plants"}
                    </p>
                    <dl>
                      <div>
                        <dt>Price</dt>
                        <dd>{rate(quote.priceToday)}</dd>
                      </div>
                      <div>
                        <dt>Buy up to</dt>
                        <dd>{formatWatts(quote.deliverableW)}</dd>
                      </div>
                      <div>
                        <dt>Monthly minimum</dt>
                        <dd>
                          {product.minimumFraction
                            ? `${product.minimumFraction * 100}% of supply`
                            : "None"}
                        </dd>
                      </div>
                      <div>
                        <dt>Term</dt>
                        <dd>{years(quote.durationYears)}</dd>
                      </div>
                    </dl>
                    <Button
                      variant="outlined"
                      aria-label={reviewTitle(quote)}
                      onClick={() => startReview(quote)}
                    >
                      Review
                    </Button>
                  </article>
                );
              })}
            </div>
          ) : (
            <Typography>{noOffersMessage(game, regionalLine)}</Typography>
          )}
        </DecisionDialog>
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
              : "Agreement recorded history"
        }
        onClose={close}
        disableRestoreFocus
        onExited={() => {
          if (comparing) return;
          const target = restore.current?.isConnected
            ? restore.current
            : portfolio.current;
          target?.focus();
        }}
        actions={
          <>
            <Button
              onClick={comparing ? () => setReview(undefined) : close}
              disabled={accepting}
            >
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
                    review.durationYears,
                  );
                  if (fresh?.quoteKey !== review.quoteKey) {
                    if (fresh) setReview(fresh);
                    setAcceptanceError(
                      fresh
                        ? "Agreement terms changed. Review the updated offer."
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
                    dispatch(acceptPowerAgreement(payload));
                    const receipt = dispatch((_dispatch, getState) =>
                      getState().game.transmission?.acceptedAgreements?.find(
                        (entry) =>
                          entry.blockId === review.id &&
                          entry.cycle === review.receipt.cycle,
                      ),
                    );
                    if (!receipt)
                      throw new Error(
                        "Agreement terms changed. Review the updated offer.",
                      );
                    restore.current =
                      (line &&
                        portfolio.current
                          ?.closest(".transmissionLine")
                          ?.querySelector<HTMLButtonElement>(
                            ".facilityDisclosure",
                          )) ||
                      portfolio.current;
                    close();
                    dispatch(
                      snackbarOpen(
                        `Agreement accepted. Delivery starts ${agreementDate(receipt.startMinute, false, game.startingYear)}`,
                      ),
                    );
                  } catch (error) {
                    const updated = dispatch((_dispatch, getState) =>
                      powerAgreementQuote(
                        getState().game,
                        review.id,
                        review.durationYears,
                      ),
                    );
                    if (updated) setReview(updated);
                    setAcceptanceError(
                      error instanceof Error
                        ? error.message
                        : "Could not accept the agreement. Try again.",
                    );
                  } finally {
                    setAccepting(false);
                  }
                }}
              >
                {selling ? "Accept sale" : "Accept agreement"}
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
            startingYear={game.startingYear}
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
                {/* Near the end of a run a regional agreement can have only one length. */}
                {review.maximumDurationYears > minimumDurationYears && (
                  <Slider
                    disabled={accepting || offerUnavailable}
                    className="constructionCapacitySlider"
                    aria-label="Duration"
                    value={review.durationYears}
                    min={minimumDurationYears}
                    max={review.maximumDurationYears}
                    step={1}
                    valueLabelDisplay="off"
                    getAriaValueText={years}
                    onChange={(_event, value) => changeDuration(value)}
                    onChangeCommitted={() => setForecastCommitted(true)}
                  />
                )}
              </Box>
              <Box className="powerAgreementTerms">
                {review.product && (
                  <Typography variant="body2" sx={{ mb: 1 }}>
                    {review.minimumMWhPerMonth > 0 &&
                      `Pay for at least ${REGIONAL_CONTRACT_PRODUCTS[review.product].minimumFraction * 100}% of available energy, even if unused. `}
                    One agreement at a time per intertie.
                    {review.minimumMWhPerMonth > 0 &&
                      " You can't pause this intertie until the agreement ends."}
                  </Typography>
                )}
                <BuildDetails
                  label={
                    replacement
                      ? "Replacement agreement terms"
                      : "Agreement terms"
                  }
                >
                  <BuildDetailRow
                    label={selling ? "Sale price" : "Agreement price"}
                    value={
                      <DetailValue
                        value={rate(review.priceToday)}
                        caption={
                          selling
                            ? "Set at the market price when you sign. Adjusts for inflation."
                            : review.product
                              ? "Adjusts for inflation."
                              : "Follows inflation"
                        }
                      />
                    }
                  />
                  {!selling &&
                    (review.product ? (
                      <BuildDetailRow
                        label="Spot price"
                        value={
                          referencePrice === undefined ? (
                            "Unavailable"
                          ) : (
                            <DetailValue
                              value={rate(referencePrice)}
                              caption={productMarketComparison(
                                review.priceToday,
                                referencePrice,
                              )}
                            />
                          )
                        }
                      />
                    ) : (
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
                          value={discountRate(
                            review.priceToday,
                            referencePrice,
                          )}
                        />
                      </>
                    ))}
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
                      label={
                        review.product && review.minimumMWhPerMonth > 0
                          ? "Minimum at full supply"
                          : "Minimum purchase"
                      }
                      value={
                        review.minimumMWhPerMonth > 0 ? (
                          <DetailValue
                            value={
                              review.product
                                ? `${formatMoneyFull(review.minimumMWhPerMonth * review.priceToday)}/mo`
                                : monthlyEnergy(review.minimumMWhPerMonth)
                            }
                            caption={
                              review.product
                                ? monthlyEnergy(review.minimumMWhPerMonth)
                                : undefined
                            }
                          />
                        ) : (
                          "None"
                        )
                      }
                    />
                  )}
                  {review.product && (
                    <BuildDetailRow
                      label="Availability"
                      value={
                        <DetailValue
                          value={
                            review.product === "seasonal"
                              ? "Interruptible · no reserve credit"
                              : "Firm"
                          }
                          caption={
                            review.product === "seasonal"
                              ? INTERTIE_ARCHETYPES[
                                  adjacentMarketForCorridor(review.corridorId!)!
                                    .archetype
                                ].summary
                              : "Outages or shortages can cut supply."
                          }
                        />
                      }
                    />
                  )}
                  {review.product && (
                    <BuildDetailRow
                      label="When used"
                      value={
                        review.product === "takeOrPay"
                          ? "Used before dispatchable plants."
                          : "Covers shortages before spot power."
                      }
                    />
                  )}
                  <BuildDetailRow
                    label={selling ? "Maximum delivery" : "Maximum supply"}
                    value={
                      <DetailValue
                        value={`${contractQuantity(review.deliverableW / 1e6)} MW`}
                        caption={monthlyEnergy(review.maximumMWhPerMonth)}
                      />
                    }
                  />
                  {review.product ? (
                    <BuildDetailRow
                      label="Delivery"
                      value={`${firstMonth(review.receipt.startMinute, game.startingYear)} – ${finalMonth(review.receipt.endMinute, game.startingYear)}`}
                    />
                  ) : (
                    <>
                      <BuildDetailRow
                        label="First month"
                        value={firstMonth(
                          review.receipt.startMinute,
                          game.startingYear,
                        )}
                      />
                      <BuildDetailRow
                        label="Final month"
                        value={finalMonth(
                          review.receipt.endMinute,
                          game.startingYear,
                        )}
                      />
                    </>
                  )}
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
