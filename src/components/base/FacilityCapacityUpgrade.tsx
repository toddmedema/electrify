import { MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { usableStorageWh } from "../../helpers/Financials";
import * as React from "react";
import {
  Button,
  DialogContentText,
  LinearProgress,
  Slider,
  Typography,
} from "@mui/material";
import { Tooltip } from "./ThemedTooltip";
import type {
  ExpandFacilityAction,
  FacilityExpansionInProgressType,
  FacilityOperatingType,
  GameType,
} from "../../Types";
import { isStorage } from "../../Types";
import {
  generatorMaxPeakW,
  storageMaxPeakWh,
} from "../../data/FacilityCapacity";
import { getHydroSite } from "../../data/HydroSites";
import { tileSupportsFacilityTechnology } from "../../helpers/TerritoryTiles";
import {
  facilityExpansionQuote,
  facilityExpansionRefund,
  facilityExpansionSite,
  financeFacilityExpansionQuote,
} from "../../helpers/FacilityExpansion";
import {
  facilityLoanMonths,
  facilityPermanentlyShutdown,
} from "../../helpers/Financials";
import { getInflationIndex } from "../../data/Economy";
import { currentCash } from "../../helpers/GameSelectors";
import { expansionSizeOptions } from "../../helpers/BuildSizing";
import { reachedCapacityReason } from "../../helpers/SiteLimitCopy";
import {
  formatBuildMonths,
  formatWatts,
  formatWattHours,
} from "../../helpers/Format";
import { currencyForLocation } from "../../helpers/Currency";
import type {
  FacilityExpansionRequestResult,
  FacilityExpansionCancellationResult,
} from "../../helpers/RequestFacilityExpansion";
import { CurrencyContext, useMoney } from "./CurrencyContext";
import ConceptIcon from "./ConceptIcon";
import ConfirmDialog from "./ConfirmDialog";
import PurchaseReviewDialog from "./PurchaseReviewDialog";
import { signature } from "./DeferredProjection";
import "./FacilityCapacityUpgrade.scss";

export interface FacilityCapacityUpgradeActions {
  onExpand?: (
    payload: ExpandFacilityAction,
  ) => Promise<FacilityExpansionRequestResult>;
  onCancelExpansion?: (
    facilityId: number,
    quoteKey: string,
  ) => Promise<FacilityExpansionCancellationResult>;
}

const upgradeCapacityNumber = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 3,
});

/** The quote and host acceptance belong to the domain; this component only reviews their terms. */
export default function FacilityCapacityUpgrade({
  facility,
  game,
  onExpand,
  onCancelExpansion,
  openOnMount = false,
  fallbackFocusRef,
  children,
}: {
  facility: FacilityOperatingType;
  game: GameType;
  openOnMount?: boolean;
  fallbackFocusRef?: React.RefObject<HTMLElement>;
  children?: React.ReactNode;
} & FacilityCapacityUpgradeActions) {
  const money = useMoney(currencyForLocation(game.location, game.startingYear));
  const { currency } = money;
  const storage = isStorage(facility);
  const size = facility.peakWh ?? facility.peakW;
  const usableAtCompletion = (target: number, years: number) =>
    storage && facility.annualEnergyDegradation
      ? formatWattHours(
          usableStorageWh(
            { ...facility, peakWh: target },
            game.date.minute + years * 12 * MINUTES_PER_MONTH,
          ),
        )
      : undefined;
  const capacity = storage ? formatWattHours : formatWatts;
  const upgradeCapacity = (value: number) =>
    upgradeCapacityNumber.format(value / 1e6) + (storage ? " MWh" : " MW");
  // Closed inspectors need physical eligibility, not three complete economic catalogues per tick.
  const site = facilityExpansionSite(game, facility);
  const tile = site?.tile;
  const technologyMaximum = storage
    ? storageMaxPeakWh(facility.name, game.date.year)
    : generatorMaxPeakW(
        game,
        facility.name,
        getHydroSite(facility.hydroSiteId ?? "")?.maxPeakW,
      );
  const physicalMaximum = Math.min(
    technologyMaximum,
    site?.maxSize ?? Infinity,
  );
  // An inherited landmark plant keeps its own name, which is no catalog technology.
  const capacityReason =
    technologyMaximum <= 0
      ? `${facility.name} can't be expanded.`
      : physicalMaximum <= size
        ? reachedCapacityReason({
            name: facility.name,
            technologyLimit: technologyMaximum,
            siteLimit: site?.maxSize,
            terrain: tile?.terrain,
            format: capacity,
          })
        : undefined;
  const capacityReasonId = React.useId();
  const physicalUnavailable = facility.upgradeInProgress
    ? "Finish the existing retrofit first."
    : game.multiplayer?.territorial &&
        (!tile || !tileSupportsFacilityTechnology(tile, facility))
      ? "This plant has no expandable building tile."
      : capacityReason;
  const expandOnMount =
    openOnMount &&
    !!onExpand &&
    !physicalUnavailable &&
    !facility.expansionInProgress;
  // Open at the step nearest a quarter more capacity.
  const initialTarget = expansionSizeOptions(size, physicalMaximum).reduce(
    (best, option) =>
      Math.abs(option - size * 1.25) < Math.abs(best - size * 1.25)
        ? option
        : best,
    Infinity,
  );
  const [open, setOpen] = React.useState(expandOnMount);
  const [targetSize, setTargetSize] = React.useState(initialTarget);
  const [reviewedKey, setReviewedKey] = React.useState(() => {
    if (!expandOnMount) return undefined;
    const initialQuote = facilityExpansionQuote(
      game,
      facility.id,
      initialTarget,
      true,
    );
    return initialQuote.status === "ready" ? initialQuote.quoteKey : undefined;
  });
  const [cancelReview, setCancelReview] = React.useState<
    FacilityExpansionInProgressType | undefined
  >(
    openOnMount && onCancelExpansion ? facility.expansionInProgress : undefined,
  );
  const [pending, setPending] = React.useState(false);
  const [message, setMessage] = React.useState<string>();
  const submitting = React.useRef(false);
  const upgradeSection = React.useRef<HTMLElement>(null);
  const upgradeButton = React.useRef<HTMLButtonElement>(null);
  const focusUpgradeSection = React.useRef(false);
  React.useEffect(() => {
    if (!open && !cancelReview && focusUpgradeSection.current) {
      const target =
        upgradeSection.current ??
        upgradeButton.current ??
        fallbackFocusRef?.current;
      if (target) {
        focusUpgradeSection.current = false;
        target.focus();
      }
    }
  }, [open, cancelReview, fallbackFocusRef]);
  const pricingKey = open
    ? JSON.stringify([
        signature(game),
        game.date.month,
        game.date.monthNumber,
        game.commissionedHydroSiteIds,
        facility.name,
        facility.tileId,
        facility.territoryId,
        facility.hydroSiteId,
        facility.resilience,
        facility.costIndexAtBuild,
        facility.expansionSequence,
        facilityPermanentlyShutdown(facility, game.date.minute),
      ])
    : undefined;
  const { id: facilityId } = facility;
  const availability = React.useMemo(
    () =>
      pricingKey === undefined
        ? undefined
        : facilityExpansionQuote(game, facilityId, size + 1),
    // Pricing changes with the planning inputs, while cash is checked live below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pricingKey, facilityId, size],
  );
  const maximum = availability?.maxSize ?? physicalMaximum;
  const sizes = expansionSizeOptions(size, maximum);
  // A limit can move while the review is open, so keep the step at or below the last choice.
  const selectedStep = Math.max(
    0,
    sizes.filter((option) => option <= targetSize).length - 1,
  );
  const selectedSize = sizes[selectedStep] ?? size;
  // A site with room for only one size shows a full, locked track.
  const fixedSize = sizes.length < 2;
  const capacityAtStep = (step: number) =>
    sizes[Math.min(step, sizes.length - 1)] ?? size;
  const quote = React.useMemo(
    () =>
      pricingKey === undefined
        ? undefined
        : facilityExpansionQuote(game, facilityId, selectedSize),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pricingKey, facilityId, size, selectedSize],
  );
  const ready = quote?.status === "ready" ? quote : undefined;
  const cash = currentCash(game);
  const months = facilityLoanMonths(facility.lifespanYears);
  const loanQuote =
    ready && financeFacilityExpansionQuote(ready, game.interestRate, months);
  const changed = !!loanQuote && loanQuote.quoteKey !== reviewedKey;
  const expansion = facility.expansionInProgress;
  const cancelTerms =
    expansion?.quoteKey === cancelReview?.quoteKey ? expansion : cancelReview;
  const progress = expansion
    ? Math.max(
        0,
        Math.min(
          100,
          100 * (1 - expansion.yearsToBuildLeft / expansion.yearsToBuild),
        ),
      )
    : 0;
  const unavailable =
    availability?.status === "unavailable"
      ? availability.reason
      : physicalUnavailable;
  const showCapacityReason = !!capacityReason && unavailable === capacityReason;
  const offer = !!onExpand && !unavailable;
  const changeTarget = (value: number) => {
    setTargetSize(value);
    setMessage(undefined);
    const next = facilityExpansionQuote(game, facility.id, value, true);
    setReviewedKey(next.status === "ready" ? next.quoteKey : undefined);
  };
  const close = () => {
    if (submitting.current) return;
    setOpen(false);
    setCancelReview(undefined);
    setMessage(undefined);
  };
  const start = async (financed: boolean) => {
    const purchase = financed ? loanQuote : ready;
    if (
      submitting.current ||
      !purchase ||
      changed ||
      cash < purchase.amountDue ||
      !onExpand
    )
      return false;
    submitting.current = true;
    setPending(true);
    setMessage(undefined);
    try {
      const result = await onExpand({
        facilityId: facility.id,
        targetSize: purchase.targetSize,
        quoteKey: purchase.quoteKey,
        ...(financed && { financed }),
      });
      if (result.status === "accepted") {
        focusUpgradeSection.current = true;
        setOpen(false);
        return true;
      }
      setReviewedKey(undefined);
      return result.message;
    } catch (cause) {
      setReviewedKey(undefined);
      return cause instanceof Error
        ? cause.message
        : "The upgrade was not confirmed. Try again.";
    } finally {
      submitting.current = false;
      setPending(false);
    }
  };
  const cancel = async () => {
    if (submitting.current || !cancelReview || !onCancelExpansion) return;
    submitting.current = true;
    setPending(true);
    setMessage(undefined);
    try {
      const result = await onCancelExpansion(
        facility.id,
        cancelReview.quoteKey,
      );
      if (result.status === "rejected") setMessage(result.message);
      else {
        focusUpgradeSection.current = true;
        setCancelReview(undefined);
        setMessage(
          result.status === "completed"
            ? result.message
            : result.refund === undefined
              ? "Capacity upgrade canceled and its loan settled."
              : `Capacity upgrade canceled. ${money.formatPurchasePrice(result.refund)} refunded.`,
        );
      }
    } catch (cause) {
      setMessage(
        cause instanceof Error
          ? cause.message
          : "Cancellation was not confirmed. Try again.",
      );
    } finally {
      submitting.current = false;
      setPending(false);
    }
  };
  const showOffer =
    !!onExpand &&
    !expansion &&
    facility.yearsToBuildLeft <= 0 &&
    !facilityPermanentlyShutdown(facility, game.date.minute);
  return (
    <>
      {expansion && facility.yearsToBuildLeft <= 0 && (
        <section
          className="facilityDetailSection facilityCapacityUpgrade"
          aria-label="Capacity upgrade"
          ref={upgradeSection}
          tabIndex={-1}
        >
          <Typography component="h3" className="facilityDetailHeading">
            Capacity upgrade
          </Typography>
          <Typography variant="body2">
            {capacity(size)} → {capacity(expansion.targetSize)}
            {facility.annualEnergyDegradation &&
              ` rated · ${usableAtCompletion(expansion.targetSize, expansion.yearsToBuildLeft)} usable at completion`}
          </Typography>
          <Typography variant="body2" color="textSecondary">
            {formatBuildMonths(expansion.yearsToBuildLeft, "long")} left ·{" "}
            {Math.round(progress)}% built
          </Typography>
          <LinearProgress
            variant="determinate"
            value={progress}
            aria-label="Capacity upgrade construction"
          />
          <Typography variant="body2" color="textSecondary">
            Only the added capacity is under construction.
          </Typography>
          {onCancelExpansion && (
            <Button
              variant="outlined"
              disabled={pending}
              onClick={() => {
                setMessage(undefined);
                setCancelReview(expansion);
              }}
            >
              Cancel capacity upgrade
            </Button>
          )}
        </section>
      )}
      {message && !open && !cancelReview && (
        <Typography
          role="status"
          variant="body2"
          className="facilityCapacityMessage"
        >
          {message}
        </Typography>
      )}
      {(showOffer || children) && (
        <div
          className="facilityActions"
          role="group"
          aria-label="Facility actions"
        >
          {showOffer && (
            <Tooltip
              describeChild
              title={
                showCapacityReason
                  ? null
                  : (unavailable ??
                    "Add capacity while the existing facility keeps operating.")
              }
              placement="top"
              arrow
            >
              <Button
                ref={upgradeButton}
                variant="outlined"
                startIcon={<ConceptIcon concept="build" decorative />}
                aria-disabled={!offer || pending || undefined}
                aria-describedby={
                  showCapacityReason ? capacityReasonId : undefined
                }
                onClick={() => {
                  if (!offer || pending) return;
                  changeTarget(initialTarget);
                  setOpen(true);
                }}
              >
                Upgrade capacity
              </Button>
            </Tooltip>
          )}
          {children}
          {showOffer && showCapacityReason && (
            <Typography
              id={capacityReasonId}
              variant="body2"
              color="textSecondary"
              className="facilityCapacityLimit"
            >
              {capacityReason}
            </Typography>
          )}
        </div>
      )}
      {open && (
        <CurrencyContext.Provider value={currency}>
          <PurchaseReviewDialog
            open
            isolateClicks
            title={`Upgrade ${facility.name} capacity?`}
            cash={cash}
            buildCost={ready?.cost ?? 0}
            interestRate={game.interestRate}
            loanMonths={months}
            cashDisabled={!ready || changed}
            loanDisabled={!ready || changed}
            hideFacts={!ready}
            comparePayments
            leadingFacts={[
              {
                concept: "build",
                label: facility.annualEnergyDegradation
                  ? "Rated capacity"
                  : "Capacity",
                detail:
                  ready && facility.annualEnergyDegradation
                    ? `${usableAtCompletion(selectedSize, ready.yearsToBuild)} usable at completion`
                    : undefined,
                value: `${upgradeCapacity(size)} → ${upgradeCapacity(selectedSize)}`,
              },
            ]}
            upkeepLabel="Added maintenance"
            upkeepPerMonth={
              ((ready?.annualOperatingCostDelta ?? 0) *
                getInflationIndex(game.date, game.startingYear, game.seed)) /
              ((facility.costIndexAtBuild ?? 1) * 12)
            }
            extraFacts={
              ready && [
                {
                  concept: "time",
                  label: "Added capacity online in",
                  value: `${Math.round(ready.yearsToBuild * 12)} months`,
                  detail:
                    "Current capacity keeps operating during construction.",
                },
              ]
            }
            cancelLabel="Cancel"
            onClose={close}
            onPurchase={start}
            preface={
              <div
                className="facilityCapacityControls constructionControls"
                data-controller-capacity-slider
              >
                <Typography className="constructionCapacity" variant="body2">
                  <Typography component="strong">
                    {upgradeCapacity(selectedSize)}
                  </Typography>
                </Typography>
                <Slider
                  aria-label="New capacity"
                  className="constructionCapacitySlider"
                  disabled={pending || fixedSize}
                  scale={(step) => capacityAtStep(step) / 1e6}
                  getAriaValueText={(value) => upgradeCapacity(value * 1e6)}
                  min={0}
                  max={Math.max(1, sizes.length - 1)}
                  step={1}
                  value={fixedSize ? 1 : selectedStep}
                  onChange={(_event, value) => {
                    if (typeof value === "number")
                      changeTarget(capacityAtStep(value));
                  }}
                />
              </div>
            }
            afterFacts={
              (!ready || changed) && (
                <div className="facilityCapacityNotes">
                  {!ready && (
                    <DialogContentText>
                      {unavailable ??
                        (quote?.status === "unavailable" ? quote.reason : null)}
                    </DialogContentText>
                  )}
                  {changed && (
                    <div className="facilityCapacityReview">
                      <DialogContentText>
                        The quote changed. Review the updated terms before
                        paying.
                      </DialogContentText>
                      <Button
                        disabled={pending}
                        onClick={() => {
                          setReviewedKey(loanQuote?.quoteKey);
                        }}
                      >
                        Review updated quote
                      </Button>
                    </div>
                  )}
                </div>
              )
            }
          />
        </CurrencyContext.Provider>
      )}
      {cancelReview && cancelTerms && (
        <ConfirmDialog
          open
          isolateClicks
          destructive
          title="Cancel capacity upgrade?"
          pending={pending}
          confirmLabel={
            pending ? "Waiting for confirmation…" : "Cancel upgrade"
          }
          cancelLabel="Keep building"
          onCancel={close}
          onConfirm={() => {
            void cancel();
          }}
        >
          <DialogContentText>
            Cancel the added capacity at {facility.name}.{" "}
            {cancelTerms.loan
              ? `The loan will be settled and ${money.formatPurchasePrice(facilityExpansionRefund(cancelTerms))} refunded.`
              : `You will receive a full refund of ${money.formatPurchasePrice(cancelTerms.cost)}.`}{" "}
            The existing {capacity(size)} plant keeps operating.
          </DialogContentText>
          {message && (
            <DialogContentText role="alert">{message}</DialogContentText>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}
