import {
  AWAITING_TILE_CONNECTION,
  facilityBuildConnectionMinute,
} from "../../helpers/TerritoryConnections";
import * as React from "react";
import {
  Button,
  DialogContentText,
  LinearProgress,
  Typography,
} from "@mui/material";
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown";
import {
  FacilityOperatingType,
  GameType,
  RetrofitFacilityAction,
  isStorage,
} from "../../Types";
import {
  facilityCashBack,
  facilityLoanBalance,
  facilityPermanentlyShutdown,
} from "../../helpers/Financials";
import { coalRepowerInProgress } from "../../helpers/CoalRepower";
import { isUpgradingAt, upgradeInProgress } from "../../helpers/Hazards";
import {
  formatFacilitySize,
  formatPercent,
  formatWattsOfPeak,
  formatWattHoursOfPeak,
} from "../../helpers/Format";
import { estimatedFacilityOnlineDate } from "../../helpers/FacilityConstructionReview";
import { facilityActionIcon } from "../views/FacilityContextMenu";
import { facilityOperatingStatus } from "./FacilityMapStatus";
import { useMoney } from "./CurrencyContext";
import AppIcon from "./AppIcon";
import { constructionFraction } from "./ConstructionProgress";
import ConfirmDialog from "./ConfirmDialog";
import FacilityDetails from "./FacilityDetails";
import GasConversion from "./GasConversion";
import FacilityCapacityUpgrade, {
  type FacilityCapacityUpgradeActions,
} from "./FacilityCapacityUpgrade";

export interface FacilityDetailActions extends FacilityCapacityUpgradeActions {
  onSell: (id: number) => void;
  onTogglePause: (id: number) => void;
  onPause: (id: number, name: string) => void;
  onRetrofit?: (payload: RetrofitFacilityAction) => void;
  onCancelRetrofit?: (id: number) => void;
}

function FacilityActions(props: {
  facility: FacilityOperatingType;
  upgrading: boolean;
  permanentlyShutdown: boolean;
  onPause: FacilityDetailActions["onPause"];
  onTogglePause: FacilityDetailActions["onTogglePause"];
  onCancelRetrofit?: FacilityDetailActions["onCancelRetrofit"];
  onOpenSell: () => void;
  layer?: "summary" | "details";
}) {
  const {
    facility,
    onOpenSell,
    onPause,
    onTogglePause,
    upgrading,
    permanentlyShutdown,
    onCancelRetrofit,
    layer,
  } = props;
  const underConstruction = facility.yearsToBuildLeft > 0;
  const repowering = !!coalRepowerInProgress(facility);
  const showOperation = layer !== "details";
  const showSale = !layer || (layer === "summary") === underConstruction;
  return (
    <>
      {showOperation &&
        upgrading &&
        !permanentlyShutdown &&
        onCancelRetrofit && (
          // Cancellation returns the paid project equity.
          <Button
            className="facilityCancelConstruction"
            variant="outlined"
            startIcon={facilityActionIcon("cancelUpgrade")}
            aria-label={`Cancel ${repowering ? "conversion" : "upgrade"} of ${facility.name}`}
            onClick={() => onCancelRetrofit(facility.id)}
          >
            <span className="facilityActionLabel">
              {repowering ? "Cancel conversion" : "Cancel upgrade"}
            </span>
          </Button>
        )}
      {showOperation &&
        !underConstruction &&
        (!upgrading || repowering) &&
        !permanentlyShutdown && (
          <Button
            variant={layer === "summary" ? "contained" : "outlined"}
            startIcon={facilityActionIcon(facility.paused ? "resume" : "pause")}
            aria-label={
              facility.paused
                ? "Resume " + facility.name
                : "Pause " + facility.name
            }
            onClick={() =>
              facility.paused
                ? onTogglePause(facility.id)
                : onPause(facility.id, facility.name)
            }
          >
            <span className="facilityActionLabel">
              {facility.paused ? "Resume" : "Pause"}
            </span>
          </Button>
        )}
      {showSale &&
        (facility.saleRestricted ? (
          <Typography
            variant="caption"
            color="textSecondary"
            className="facilityActionNote"
          >
            This plant can't be sold.
          </Typography>
        ) : (
          !repowering && (
            <Button
              className={
                underConstruction ? "facilityCancelConstruction" : undefined
              }
              variant="outlined"
              startIcon={facilityActionIcon(
                underConstruction ? "cancelConstruction" : "sell",
              )}
              aria-label={
                (underConstruction ? "Cancel construction of " : "Sell ") +
                facility.name
              }
              onClick={onOpenSell}
            >
              <span className="facilityActionLabel">
                {underConstruction ? "Cancel construction" : "Sell"}
              </span>
            </Button>
          )
        ))}
    </>
  );
}

const MemoizedFacilityActions = React.memo(
  FacilityActions,
  (previous, next) => {
    const previousUnderConstruction = previous.facility.yearsToBuildLeft > 0;
    const nextUnderConstruction = next.facility.yearsToBuildLeft > 0;
    return (
      previous.facility.id === next.facility.id &&
      previous.facility.name === next.facility.name &&
      previous.facility.paused === next.facility.paused &&
      previous.facility.saleRestricted === next.facility.saleRestricted &&
      previousUnderConstruction === nextUnderConstruction &&
      previous.upgrading === next.upgrading &&
      previous.layer === next.layer &&
      !!coalRepowerInProgress(previous.facility) ===
        !!coalRepowerInProgress(next.facility) &&
      previous.permanentlyShutdown === next.permanentlyShutdown &&
      previous.onCancelRetrofit === next.onCancelRetrofit &&
      previous.onPause === next.onPause &&
      previous.onTogglePause === next.onTogglePause &&
      previous.onOpenSell === next.onOpenSell
    );
  },
);

function FacilityInspectorSummary({
  facility,
  game,
  connectionMinute,
}: {
  facility: FacilityOperatingType;
  game: GameType;
  connectionMinute?: number;
}) {
  const status = facilityOperatingStatus(facility, game.date.minute);
  const underConstruction = facility.yearsToBuildLeft > 0;
  const awaitingConnection =
    facility.yearsToBuildLeft === AWAITING_TILE_CONNECTION;
  const connects =
    connectionMinute ?? facilityBuildConnectionMinute(game, facility);
  const online =
    underConstruction && (!awaitingConnection || connects !== undefined)
      ? estimatedFacilityOnlineDate(game, facility.yearsToBuildLeft, connects)
      : undefined;
  const progress = underConstruction
    ? constructionFraction(facility)
    : undefined;

  return (
    <div className="tileFacilitySummary">
      <Typography variant="body2" className="tileFacilityStatus">
        {status.label}
      </Typography>
      {underConstruction ? (
        <>
          {online && (
            <div className="tileFacilityReading">
              <span>Expected online</span>
              <strong>
                {online.month} {online.year}
              </strong>
            </div>
          )}
          {progress !== undefined && !awaitingConnection && (
            <div className="tileFacilityProgress">
              <LinearProgress
                variant="determinate"
                value={progress * 100}
                aria-label="Facility construction"
              />
              <span>{formatPercent(progress)} built</span>
            </div>
          )}
        </>
      ) : isStorage(facility) ? (
        <>
          <div className="tileFacilityReading">
            <span>Stored energy</span>
            <strong>
              {formatWattHoursOfPeak(facility.currentWh, facility.peakWh)}
            </strong>
          </div>
          <div className="tileFacilityReading">
            <span>
              {facility.currentW < 0 ? "Charging power" : "Discharge power"}
            </span>
            <strong>
              {formatWattsOfPeak(facility.currentW, facility.peakW)}
            </strong>
          </div>
        </>
      ) : (
        <div className="tileFacilityReading tileFacilityOutput">
          {"Current output: "}
          <strong>
            {formatWattsOfPeak(facility.currentW, facility.peakW)}
          </strong>
        </div>
      )}
    </div>
  );
}

/** The fleet row and tile inspector share the same controls, financial detail and sale review. */
export default function ExpandedFacilityDetails({
  facility,
  game,
  mapInspector,
  connectionMinute,
  expandRequest,
  ...actions
}: {
  facility: FacilityOperatingType;
  game: GameType;
  mapInspector?: boolean;
  connectionMinute?: number;
  expandRequest?: number;
} & FacilityDetailActions) {
  const { formatMoneyConcise } = useMoney();
  const [saleReview, setSaleReview] = React.useState<
    "cancelConstruction" | "sell"
  >();
  const [detailState, setDetailState] = React.useState<
    "unopened" | "open" | "closed"
  >(expandRequest === undefined ? "unopened" : "open");
  const [lastExpandRequest, setLastExpandRequest] =
    React.useState(expandRequest);
  if (lastExpandRequest !== expandRequest) {
    setLastExpandRequest(expandRequest);
    if (expandRequest !== undefined) setDetailState("open");
  }
  const showDetails = detailState === "open";
  const detailId = React.useId();
  const operationSection = React.useRef<HTMLElement>(null);
  const detailToggle = React.useRef<HTMLButtonElement>(null);
  const underConstruction = facility.yearsToBuildLeft > 0;
  const saleIntent = underConstruction ? "cancelConstruction" : "sell";
  const openSale = React.useCallback(
    () => setSaleReview(saleIntent),
    [saleIntent],
  );
  React.useEffect(() => {
    if (saleReview && saleReview !== saleIntent) {
      setSaleReview(undefined);
      (detailToggle.current ?? operationSection.current)?.focus({
        preventScroll: true,
      });
    }
  }, [saleIntent, saleReview]);
  const installing = upgradeInProgress(facility);
  const repowering = !!coalRepowerInProgress(facility);
  const loanBalance = facilityLoanBalance(facility);
  const permanentlyShutdown = facilityPermanentlyShutdown(
    facility,
    game.date.minute,
  );
  const actionProps = {
    facility,
    upgrading: !!installing && isUpgradingAt(facility, game.date.minute),
    permanentlyShutdown,
    onPause: actions.onPause,
    onTogglePause: actions.onTogglePause,
    onCancelRetrofit: actions.onCancelRetrofit,
    onOpenSell: openSale,
  };
  const details = (
    <>
      <FacilityDetails
        facility={facility}
        date={game.date}
        seed={game.seed}
        location={game.location}
        game={game}
        onRetrofit={actions.onRetrofit}
        operationSectionRef={operationSection}
      />
      <FacilityCapacityUpgrade
        key={expandRequest}
        openOnMount={expandRequest !== undefined}
        facility={facility}
        game={game}
        onExpand={actions.onExpand}
        onCancelExpansion={actions.onCancelExpansion}
        fallbackFocusRef={operationSection}
      >
        {!permanentlyShutdown && (
          <GasConversion
            facility={facility}
            game={game}
            onRetrofit={actions.onRetrofit}
          />
        )}
        <MemoizedFacilityActions
          {...actionProps}
          layer={mapInspector ? "details" : undefined}
        />
      </FacilityCapacityUpgrade>
    </>
  );
  return (
    <>
      {mapInspector && (
        <>
          <FacilityInspectorSummary
            facility={facility}
            game={game}
            connectionMinute={connectionMinute}
          />
          <div className="tileFacilityTools">
            <div className="facilityActions tileFacilityActions">
              <MemoizedFacilityActions {...actionProps} layer="summary" />
            </div>
            <Button
              ref={detailToggle}
              className="tileFacilityDetailToggle"
              aria-expanded={showDetails}
              aria-controls={detailId}
              endIcon={<AppIcon glyph={CaretDownIcon} />}
              onClick={() => setDetailState(showDetails ? "closed" : "open")}
            >
              Details
            </Button>
          </div>
        </>
      )}
      {saleReview === saleIntent && (
        <ConfirmDialog
          open
          destructive
          isolateClicks
          title={
            <>
              {underConstruction ? "Cancel construction of" : "Sell"}{" "}
              {formatFacilitySize(facility)} {facility.name.toLowerCase()}{" "}
              facility?
            </>
          }
          cancelLabel="Never mind"
          confirmLabel={underConstruction ? "Cancel construction" : "Sell"}
          confirmDisabled={repowering}
          onCancel={() => setSaleReview(undefined)}
          onConfirm={() => {
            actions.onSell(facility.id);
            setSaleReview(undefined);
          }}
        >
          {facility.hydroSiteId && (
            <DialogContentText>
              {underConstruction
                ? "Canceling frees this site."
                : "Selling won't free this site."}
            </DialogContentText>
          )}
          {repowering ? (
            <DialogContentText>
              Cancel the conversion before selling this plant.
            </DialogContentText>
          ) : (
            <DialogContentText>
              You will receive{" "}
              {formatMoneyConcise(facilityCashBack(facility, game.date.minute))}
              {loanBalance > 0
                ? ` and the rest will go towards paying off the remaining loan balance of ${formatMoneyConcise(loanBalance)}`
                : ""}
              .
            </DialogContentText>
          )}
        </ConfirmDialog>
      )}
      {mapInspector ? (
        <div id={detailId} hidden={!showDetails}>
          {detailState !== "unopened" && details}
        </div>
      ) : (
        details
      )}
    </>
  );
}
