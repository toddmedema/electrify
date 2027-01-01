import { currencyForLocation } from "../../helpers/Currency";
import { useMoney } from "./CurrencyContext";
import * as React from "react";
import { Button, Typography } from "@mui/material";
import DecisionDialog from "./DecisionDialog";
import { AcquireUtilityAction, GameType } from "../../Types";
import { useAppDispatch } from "../../Store";
import {
  openPolicyDecision,
  closePolicyDecision,
} from "../../reducers/GameActions";
import { previewUtilityAcquisition } from "../../engine/Previews";
import {
  acquisitionQuote,
  utilityOffer,
  includesWaterLink,
} from "../../helpers/Expansion";
import {
  formatCount,
  formatNumber,
  formatWatts,
  formatForecastWatts,
} from "../../helpers/Format";
import {
  formatSummaryNumber,
  formatSummaryPercent,
} from "../../helpers/SummaryFormat";
import { currentTick } from "../../helpers/GameSelectors";
import {
  acquisitionMarketFor,
  marketCompetitor,
  utilityMarketFor,
} from "../../helpers/UtilityMarket";
import PurchaseReviewDialog from "./PurchaseReviewDialog";
import DecisionImpactPreview from "./DecisionImpactPreview";
import { useBuildCash } from "./useBuildCash";
import { LOAN_MONTHS } from "../../Constants";
import UtilityContractSchedule from "./UtilityContractSchedule";

interface Props {
  game: GameType;
  targetId: string;
  onClose: () => void;
  onAcquire?: (payload: AcquireUtilityAction) => boolean | Promise<boolean>;
}

const megawatts = (watts: number) =>
  formatNumber(watts / 1e6, { maximumFractionDigits: watts < 10e6 ? 1 : 0 });

/** The first inherited agreements to step down, so the buyer sees them without opening the schedule. */
function firstReductions(
  game: GameType,
  offer: NonNullable<ReturnType<typeof utilityOffer>>,
): { id: string; text: string }[] {
  const entitlements =
    marketCompetitor(utilityMarketFor(game), offer.targetId)?.entitlements ??
    [];
  const year = Math.min(
    ...entitlements.flatMap((source) => source.reductionYear ?? []),
  );
  return entitlements
    .filter((source) => source.reductionYear === year)
    .map((source) => {
      // Mid-sentence, so "Regional nuclear" reads as "regional nuclear".
      const purchase = `${source.name
        .replace(/^Regional /, "regional ")
        .replace(/ purchase$/, "")} purchase`;
      const current = offer.contracts.find(({ id }) => id === source.id);
      const before = source.nominalW * source.deliverability;
      const after =
        (source.reducedNominalW ?? source.nominalW) * source.deliverability;
      return {
        id: source.id,
        text: !current?.deliverableW
          ? `${offer.name}’s inherited ${purchase} has expired.`
          : game.date.year >= year
            ? `${offer.name}’s ${purchase} is now ${formatWatts(current.deliverableW)}, reduced in January ${year}.`
            : `${offer.name}’s ${purchase} falls from ${megawatts(before)} to ${megawatts(after)} MW in January ${year}.`,
      };
    });
}

function marginText(marginW: number): string {
  return marginW < 0
    ? `${formatForecastWatts(-marginW)} shortfall`
    : `${formatForecastWatts(marginW)} spare`;
}

/** Reviews the same dated seller snapshot that the owning purchase API validates. */
export default function AcquisitionReviewDialog({
  game: liveGame,
  targetId,
  onClose,
  onAcquire,
}: Props): React.JSX.Element | null {
  const dispatch = useAppDispatch();
  // A successful update can remove the quote before the request resolves.
  // Keep the same modal and focus trap mounted until the purchase closes it.
  const [submission, setSubmission] = React.useState<{
    game: GameType;
    cash: number;
  }>();
  const game = submission?.game ?? liveGame;
  const { formatMoneyConcise, formatPurchasePrice } = useMoney(
    currencyForLocation(game.location, game.startingYear),
  );
  const [error, setError] = React.useState<string>();
  React.useEffect(() => {
    const token = `acquisition:${targetId}`;
    dispatch(openPolicyDecision(token));
    return () => {
      dispatch(closePolicyDecision(token));
    };
  }, [dispatch, targetId]);
  const { quote, offer } = React.useMemo(() => {
    const quote = acquisitionQuote(game, targetId);
    return { quote, offer: quote ?? utilityOffer(game, targetId) };
  }, [game, targetId]);
  const now = currentTick(game);
  const cash = useBuildCash(submission?.cash ?? now?.cash ?? 0, !submission);
  const preview = React.useMemo(
    () => quote && previewUtilityAcquisition(game, targetId, true),
    [game, targetId, quote],
  );
  if (!offer)
    return (
      <DecisionDialog
        open
        title="Acquisition unavailable"
        onClose={onClose}
        actions={<Button onClick={onClose}>Cancel</Button>}
      >
        <Typography role="alert">
          This utility is no longer available to acquire. Check the map for its
          current owner.
        </Typography>
      </DecisionDialog>
    );
  const customersBefore = now?.customers ?? 0;
  const customersAfter = customersBefore + offer.customers;
  const customerGrowth =
    customersBefore > 0 && offer.customers > 0
      ? ` (+${formatSummaryPercent(offer.customers / customersBefore)})`
      : "";
  const unavailable = !quote || !onAcquire;
  const cashMonthly = offer.cashMonthlyDebtService + offer.networkOMPerMonth;
  // A town utility with no agreements or network of its own has nothing to say about either.
  const seller = marketCompetitor(acquisitionMarketFor(game), offer.targetId);
  const sellsTrades = !!seller?.entitlements.length;
  const sellsNetwork = (seller?.annualNetworkOM ?? 0) > 0;

  return (
    <PurchaseReviewDialog
      open
      cancelLabel="Cancel"
      title={`Acquire ${offer.name}?`}
      titleId="utility-acquisition-title"
      cash={cash}
      buildCost={offer.equityPrice}
      cashOnlyFee={offer.fee}
      interestRate={game.interestRate}
      upkeepPerMonth={offer.networkOMPerMonth}
      cashLabel="Cash option"
      cashDisabled={unavailable}
      loanDisabled={unavailable}
      paymentSummary={{
        cash: {
          value:
            cashMonthly > 0
              ? `${formatPurchasePrice(offer.cashDue)} now + ${formatMoneyConcise(cashMonthly)}/mo`
              : `${formatPurchasePrice(offer.cashDue)} now`,
        },
        loan: {
          value: `${formatPurchasePrice(offer.financedCashDue)} now + ${formatMoneyConcise(offer.monthlyDebtService + offer.networkOMPerMonth)}/mo`,
        },
      }}
      extraFacts={[
        {
          concept: "customers",
          label: "Customers",
          value: `${formatCount(customersBefore, 2)} → ${formatCount(customersAfter, 2)}${customerGrowth}`,
        },
        {
          concept: "supply",
          label: "Supply margin",
          value: preview
            ? `${formatForecastWatts(preview.beforeMarginW)} → ${marginText(preview.afterMarginW)}`
            : "Forecast unavailable",
        },
      ]}
      preface={
        error || !quote || cash < offer.financedCashDue ? (
          <div className="acquisitionReviewIntro">
            {error && (
              <Typography role="alert" color="error">
                {error}
              </Typography>
            )}
            {!quote ? (
              <Typography variant="body2">
                Connect land along this utility’s border to acquire it.
              </Typography>
            ) : cash < offer.financedCashDue ? (
              <Typography variant="body2" color="warning.main">
                Need {formatPurchasePrice(offer.financedCashDue)} cash for the
                down payment{offer.fee > 0 ? " and fee" : ""}. You have{" "}
                {formatMoneyConcise(cash)}.
              </Typography>
            ) : null}
          </div>
        ) : undefined
      }
      afterFacts={
        <div className="acquisitionReviewDetails">
          <details className="acquisitionDisclosure" open>
            <summary>Plants &amp; agreements</summary>
            <div>
              {!offer.facilities.length && !sellsTrades && (
                <Typography variant="body2">
                  You’ll supply these customers from your grid. No plants or
                  supply agreements transfer.
                </Typography>
              )}
              {includesWaterLink(game, targetId) && (
                <Typography variant="body2">
                  Cable across the water included.
                </Typography>
              )}
              {!!offer.facilities.length && (
                <>
                  <Typography component="h3" variant="subtitle2">
                    Operating plants
                  </Typography>
                  <DecisionImpactPreview
                    label="Operating plants"
                    facts={[...offer.facilities]
                      .sort((a, b) => b.peakW - a.peakW)
                      .map((facility) => ({
                        concept: "supply",
                        label: facility.name,
                        value: formatForecastWatts(facility.peakW),
                        detail: `${formatSummaryNumber(facility.ageYears)} years old`,
                      }))}
                  />
                </>
              )}
              {sellsTrades && (
                <>
                  <Typography component="h3" variant="subtitle2">
                    Supply agreements
                  </Typography>
                  {!!offer.contracts.length ? (
                    <DecisionImpactPreview
                      label="Supply agreements"
                      facts={offer.contracts.map((contract) => ({
                        concept: "supply",
                        label: contract.name,
                        value: `${contract.balancing ? "Up to " : ""}${formatWatts(contract.deliverableW)} delivered`,
                        detail: `${formatMoneyConcise(contract.pricePerMWh)}/MWh${contract.balancing ? " reference · variable price and availability, not firm reserve" : ""}`,
                      }))}
                    />
                  ) : (
                    <Typography variant="body2">
                      No supply agreements transfer.
                    </Typography>
                  )}
                  {firstReductions(game, offer).map(({ id, text }) => (
                    <Typography key={id} variant="body2" color="textSecondary">
                      {text}
                    </Typography>
                  ))}
                </>
              )}
            </div>
          </details>
          <details className="acquisitionDisclosure">
            <summary>Financing breakdown</summary>
            <div>
              <DecisionImpactPreview
                label="Financing breakdown"
                facts={[
                  {
                    concept: "money",
                    label: "Purchase price",
                    value: formatPurchasePrice(offer.equityPrice),
                  },
                  ...(offer.fee > 0
                    ? [
                        {
                          concept: "money" as const,
                          label: "Transaction fee",
                          value: formatPurchasePrice(offer.fee),
                        },
                      ]
                    : []),
                  ...(offer.assumedDebt > 0
                    ? [
                        {
                          concept: "finances" as const,
                          label: "Inherited debt",
                          value: formatMoneyConcise(offer.assumedDebt),
                          detail: `5% over 20 years · ${formatMoneyConcise(offer.cashMonthlyDebtService)}/mo`,
                        },
                      ]
                    : []),
                  {
                    concept: "finances",
                    label: "New loan",
                    value: formatMoneyConcise(offer.newLoan),
                    detail: `${formatNumber(game.interestRate * 100)}% over ${LOAN_MONTHS / 12} years · ${formatMoneyConcise(offer.monthlyDebtService - offer.cashMonthlyDebtService)}/mo`,
                  },
                  ...(offer.networkOMPerMonth > 0
                    ? [
                        {
                          concept: "money" as const,
                          label: "Added utility operations",
                          value: `${formatMoneyConcise(offer.networkOMPerMonth)}/mo`,
                        },
                      ]
                    : []),
                ]}
              />
            </div>
          </details>
          {(sellsTrades || sellsNetwork) && utilityMarketFor(game) && (
            <details className="acquisitionDisclosure">
              <summary>Supply &amp; operating changes</summary>
              <div>
                <UtilityContractSchedule
                  game={game}
                  targetId={offer.targetId}
                />
              </div>
            </details>
          )}
        </div>
      }
      onClose={onClose}
      onPurchase={async (financed) => {
        if (!quote || !onAcquire) return false;
        setError(undefined);
        setSubmission({ game, cash });
        try {
          const accepted = await onAcquire({
            targetId: quote.targetId,
            financed,
            quoteKey: quote.quoteKey,
          });
          if (accepted) {
            onClose();
            return true;
          }
          setError(
            "The deal changed or cash is insufficient. Review the current terms and try again.",
          );
        } catch (reason) {
          setError(
            reason instanceof Error
              ? reason.message
              : "The purchase could not be completed. Please try again.",
          );
        }
        setSubmission(undefined);
        return false;
      }}
    />
  );
}
