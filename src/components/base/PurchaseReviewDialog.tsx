import { CurrencyType, USD_CURRENCY } from "../../helpers/Currency";
import { useCurrency, useMoney } from "./CurrencyContext";
import * as React from "react";
import { Button, Typography } from "@mui/material";
import DecisionDialog from "./DecisionDialog";
import BuildPaymentComparison from "./BuildPaymentComparison";
import ConceptIcon from "./ConceptIcon";
import { MANUAL_ENTRY } from "./ManualEntries";
import DecisionImpactPreview, {
  DecisionImpactFactType,
} from "./DecisionImpactPreview";
import { purchaseTerms } from "../../helpers/Financials";
import {
  formatMoneyConcise,
  formatMoneyFull,
  formatNumber,
  formatPurchasePrice,
} from "../../helpers/Format";
import { LOAN_MONTHS } from "../../Constants";
import { useBuildCash } from "./useBuildCash";

function cashWarning(
  cash: number,
  due: number,
  currency: CurrencyType,
  purpose: string,
) {
  const price = formatPurchasePrice(due, currency);
  const balance = formatMoneyConcise(cash, currency);
  return price === balance
    ? `Need ${formatMoneyFull(due, currency)} ${purpose} · you have ${formatMoneyFull(cash, currency)}`
    : `Need ${price} ${purpose} · you have ${balance}`;
}

/**
 * The one warning a purchase card shows when the loan's down payment is out of reach, or
 * undefined when it is affordable.
 */
export function financingShortfallText(
  cash: number,
  downpayment: number,
  currency: CurrencyType = USD_CURRENCY,
): string | undefined {
  return cash >= downpayment
    ? undefined
    : cashWarning(cash, downpayment, currency, "down payment");
}

/** Keep balance changes local to this text instead of redrawing the quote's metrics and chart. */
export function BuildCashWarning({
  cash,
  downpayment,
  cashOnly = false,
}: {
  cash: number;
  downpayment: number;
  cashOnly?: boolean;
}): React.JSX.Element {
  const currency = useCurrency();
  const available = useBuildCash(cash);
  return (
    <>
      {cashOnly
        ? available < downpayment &&
          cashWarning(available, downpayment, currency, "cash")
        : financingShortfallText(available, downpayment, currency)}
    </>
  );
}

export interface PurchaseReviewDialogProps {
  open: boolean;
  /** "Build 500MW Coal?" */
  title: React.ReactNode;
  cash: number;
  buildCost: number;
  /** Transaction fees are paid in cash with either payment choice. */
  cashOnlyFee?: number;
  interestRate: number;
  /** The loan's term; facilities pass facilityLoanMonths, interties keep the standard term */
  loanMonths?: number;
  /** Gating beyond affordability (such as an invalid quote); affordability is checked here */
  cashDisabled?: boolean;
  loanDisabled?: boolean;
  cashOnly?: boolean;
  cashButtonLabel?: string;
  /** Facility builds compare both quotes in aligned columns. */
  comparePayments?: boolean;
  /** Shown above the facts: a site note, build options, a mission deadline */
  preface?: React.ReactNode;
  /** Facts that lead the list, before the money */
  leadingFacts?: DecisionImpactFactType[];
  /** Facts appended after the money, upkeep and timing facts */
  extraFacts?: DecisionImpactFactType[];
  /** Dated planning context after the payment and portfolio facts. */
  afterFacts?: React.ReactNode;
  /** Complete payment summaries when a purchase also assumes debts or running costs. */
  paymentSummary?: {
    cash: Pick<DecisionImpactFactType, "value" | "detail">;
    loan?: Pick<DecisionImpactFactType, "value" | "detail">;
  };
  upkeepPerMonth: number;
  /** When set, upkeep reads as a change from this monthly figure */
  upkeepBeforePerMonth?: number;
  upkeepLabel?: string;
  upkeepDetail?: string;
  /** Names the pay-in-full fact; defaults to "Cash purchase" */
  cashLabel?: string;
  /** Omitted when the preface already says when it opens */
  onlineInMonths?: number;
  onlineInLabel?: string;
  titleId?: string;
  loanButtonId?: string;
  /** Controls inside a map/fleet inspector must not activate its parent. */
  isolateClicks?: boolean;
  /** Keep the payment preview hidden when there is no valid quote yet. */
  hideFacts?: boolean;
  /** A visible cancel action in addition to the dialog close control. */
  cancelLabel?: string;
  onClose: () => void;
  /** A rejected purchase may return a message to display before retry. */
  onPurchase: (
    financed: boolean,
  ) => void | boolean | string | Promise<void | boolean | string>;
}

/** Catalog quotes stay stable while this review reads the balance directly from the game. */
export function LivePurchaseReviewDialog(
  props: PurchaseReviewDialogProps,
): React.JSX.Element {
  const cash = useBuildCash(props.cash, props.open);
  return <PurchaseReviewDialog {...props} cash={cash} />;
}

/**
 * The shared cash-or-loan review for every purchase: generators, storage, interties and intertie
 * upgrades. The terms come from the same helper the reducer books them with.
 */
export default function PurchaseReviewDialog(
  props: PurchaseReviewDialogProps,
): React.JSX.Element {
  const { formatMoneyConcise, formatPurchasePrice, formatSummaryMoney } =
    useMoney();
  const {
    open,
    cash,
    buildCost,
    cashOnlyFee = 0,
    interestRate,
    loanMonths = LOAN_MONTHS,
    onClose,
    onPurchase,
  } = props;
  // A double-click dispatches two click events before the closing dialog has necessarily
  // unmounted. The ref closes that window synchronously, and reopening rearms it.
  const purchaseSubmitted = React.useRef(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [purchaseError, setPurchaseError] = React.useState<string>();
  React.useEffect(() => {
    if (open) {
      purchaseSubmitted.current = false;
      setSubmitting(false);
      setPurchaseError(undefined);
    }
  }, [open]);
  const loan = purchaseTerms(buildCost, true, interestRate, loanMonths);
  const cashDue = buildCost + cashOnlyFee;
  const financedCashDue = loan.downpayment + cashOnlyFee;
  const cashShort = !props.cashDisabled && cash < cashDue;
  const cashDisabled = submitting || !!props.cashDisabled || cash < cashDue;
  const cashDetailId = React.useId();
  const loanTermsId = React.useId();
  const loanDisabled =
    submitting || !!props.loanDisabled || cash < financedCashDue;
  // The loan takes the emphasis only when it is the one way forward; ignoring `submitting`
  // keeps the buttons from swapping weight mid-submit.
  const loanLeads =
    !props.cashOnly &&
    cashShort &&
    !props.loanDisabled &&
    cash >= financedCashDue;

  const submit = async (financed: boolean, event: React.MouseEvent) => {
    event.stopPropagation();
    if (purchaseSubmitted.current) {
      return;
    }
    purchaseSubmitted.current = true;
    setSubmitting(true);
    setPurchaseError(undefined);
    const result = await onPurchase(financed);
    if (result === false || typeof result === "string") {
      if (typeof result === "string") setPurchaseError(result);
      purchaseSubmitted.current = false;
      setSubmitting(false);
    }
  };

  const comparePayments = props.comparePayments && !props.cashOnly;
  const paymentFacts: DecisionImpactFactType[] = [
    {
      concept: "money",
      label: props.cashLabel ?? "Cash purchase",
      value:
        props.paymentSummary?.cash.value ??
        `${formatPurchasePrice(cashDue)} now`,
      // A disabled Pay cash says why: the shortfall, beside the price it falls short of.
      detail:
        [
          props.paymentSummary?.cash.detail,
          cashShort
            ? `${formatMoneyConcise(cashDue - cash)} more cash needed.`
            : undefined,
        ]
          .filter(Boolean)
          .join(" ") || undefined,
      detailId: cashDetailId,
    },
    ...(!props.cashOnly
      ? [
          {
            concept: "finances" as const,
            label: "Loan option",
            entry: MANUAL_ENTRY.INTEREST_RATES,
            helpLabel: "interest rate",
            value:
              props.paymentSummary?.loan?.value ??
              `${formatPurchasePrice(financedCashDue)} now + ${formatMoneyConcise(loan.monthlyPayment)}/mo`,
            detail: [
              `New loan: ${formatNumber(interestRate * 100)}% for ${loanMonths / 12} years.`,
              props.paymentSummary?.loan?.detail,
            ]
              .filter(Boolean)
              .join(" "),
          },
        ]
      : []),
  ];
  const upkeep = () => {
    const { upkeepBeforePerMonth: before, upkeepPerMonth: after } = props;
    const next = formatSummaryMoney(after);
    if (before === undefined) return `${next}/mo`;
    const previous = formatSummaryMoney(before);
    if (before === after || previous !== next)
      return `${previous}/mo → ${next}/mo`;
    // Both formatters convert to the active currency before rounding.
    const from = formatMoneyConcise(before);
    const to = formatMoneyConcise(after);
    return from === to
      ? `${after > before ? "Rises" : "Falls"} to ${to}/mo`
      : `${from}/mo → ${to}/mo`;
  };
  const facts: DecisionImpactFactType[] = [
    ...(props.leadingFacts ?? []),
    ...(!comparePayments ? paymentFacts : []),
    ...(props.paymentSummary !== undefined
      ? []
      : [
          {
            concept: "money" as const,
            label: props.upkeepLabel ?? "Estimated upkeep",
            value: upkeep(),
            detail: props.upkeepDetail,
          },
        ]),
    ...(props.onlineInMonths === undefined
      ? []
      : [
          {
            concept: "time" as const,
            label: props.onlineInLabel ?? "Online in",
            value: `${props.onlineInMonths} months`,
          },
        ]),
    ...(props.extraFacts ?? []),
  ];

  return (
    <DecisionDialog
      open={open}
      onClose={() => {
        if (!purchaseSubmitted.current) onClose();
      }}
      closeDisabled={submitting}
      fullWidth
      maxWidth="sm"
      titleId={props.titleId}
      title={props.title}
      closable
      isolateClicks={props.isolateClicks}
      actionsClassName={`purchaseReviewControls${props.cancelLabel ? " purchaseReviewActions" : ""}${props.cashOnly ? " purchaseReviewCashOnly" : ""}`}
      contentClassName="noPadding purchaseReviewContent"
      actions={
        <>
          {submitting && (
            <Typography role="status" variant="body2">
              Submitting…
            </Typography>
          )}
          {props.cancelLabel && (
            <Button
              className="purchaseReviewCancel"
              disabled={submitting}
              onClick={() => {
                if (!purchaseSubmitted.current) onClose();
              }}
            >
              {props.cancelLabel}
            </Button>
          )}
          <Button
            color="primary"
            variant={loanLeads ? "outlined" : "contained"}
            data-dialog-primary
            disabled={cashDisabled}
            aria-describedby={cashShort ? cashDetailId : undefined}
            onClick={(event) => submit(false, event)}
            startIcon={<ConceptIcon concept="money" fontSize="small" />}
          >
            {props.cashButtonLabel ?? "Pay cash"}
          </Button>
          {/* When cash can't cover it, the loan is the one way forward and takes the emphasis. */}
          {!props.cashOnly && (
            <Button
              id={props.loanButtonId}
              color="primary"
              variant={loanLeads ? "contained" : "outlined"}
              data-dialog-primary
              disabled={loanDisabled}
              aria-describedby={
                comparePayments && !props.hideFacts ? loanTermsId : undefined
              }
              onClick={(event) => submit(true, event)}
              startIcon={<ConceptIcon concept="finances" fontSize="small" />}
            >
              Take loan
            </Button>
          )}
        </>
      }
    >
      {purchaseError && (
        <Typography role="alert" color="error" sx={{ mx: 2, mb: 2 }}>
          {purchaseError}
        </Typography>
      )}
      {props.preface}
      {comparePayments && !props.hideFacts && (
        <BuildPaymentComparison
          availableCash={cash}
          cashDue={cashDue}
          loanDue={financedCashDue}
          monthlyPayment={loan.monthlyPayment}
          interestRate={interestRate}
          loanMonths={loanMonths}
          cashLeftId={cashDetailId}
          loanTermsId={loanTermsId}
        />
      )}
      {!props.hideFacts && <DecisionImpactPreview facts={facts} />}
      {props.afterFacts}
    </DecisionDialog>
  );
}
