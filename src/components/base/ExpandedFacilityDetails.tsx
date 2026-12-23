import { getDateFromMinute } from "../../helpers/DateTime";
import {
  AWAITING_TILE_CONNECTION,
  tileConnectionProgress,
  type TileConnection,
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
  RenewFacilityAction,
  RetrofitFacilityAction,
} from "../../Types";
import {
  facilityCashBack,
  facilityLoanBalance,
  facilityPermanentlyShutdown,
} from "../../helpers/Financials";
import { coalRepowerInProgress } from "../../helpers/CoalRepower";
import { isUpgradingAt, upgradeInProgress } from "../../helpers/Hazards";
import { formatFacilitySize, formatPercent } from "../../helpers/Format";
import { estimatedFacilityOnlineDate } from "../../helpers/FacilityConstructionReview";
import { facilityActionIcon } from "../views/FacilityContextMenu";
import { facilityOperatingStatus } from "./FacilityMapStatus";
import { useMoney } from "./CurrencyContext";
import AppIcon from "./AppIcon";
import {
  constructionFraction,
  facilityUpgradeWork,
} from "./ConstructionProgress";
import ConfirmDialog from "./ConfirmDialog";
import FacilityDetails from "./FacilityDetails";
import GasConversion from "./GasConversion";
import FacilityCapacityUpgrade, {
  type FacilityCapacityUpgradeActions,
} from "./FacilityCapacityUpgrade";

export interface FacilityDetailActions extends FacilityCapacityUpgradeActions {
  onSell: (id: number) => void;
  onTogglePause: (id: number) => void;
  onRenew?: (payload: RenewFacilityAction) => void;
  onRetrofit?: (payload: RetrofitFacilityAction) => void;
  onCancelRetrofit?: (id: number) => void;
}

function FacilityActions(props: {
  facility: FacilityOperatingType;
  upgrading: boolean;
  permanentlyShutdown: boolean;
  onTogglePause: FacilityDetailActions["onTogglePause"];
  onCancelRetrofit?: FacilityDetailActions["onCancelRetrofit"];
  onOpenSell: () => void;
  layer?: "summary" | "details";
}) {
  const {
    facility,
    onOpenSell,
    onTogglePause,
    upgrading,
    permanentlyShutdown,
    onCancelRetrofit,
    layer,
  } = props;
  const underConstruction = facility.yearsToBuildLeft > 0;
  const repowering = !!coalRepowerInProgress(facility);
  const renewing = facility.upgradeInProgress?.upgrade === "renewal";
  const cancelLabel = repowering
    ? "Cancel conversion"
    : renewing
      ? "Cancel retrofit"
      : "Cancel upgrade";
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
            aria-label={`${cancelLabel} of ${facility.name}`}
            onClick={() => onCancelRetrofit(facility.id)}
          >
            <span className="facilityActionLabel">{cancelLabel}</span>
          </Button>
        )}
      {showOperation &&
        !underConstruction &&
        (!upgrading || repowering || renewing) &&
        !permanentlyShutdown && (
          <Button
            variant={layer === "summary" ? "contained" : "outlined"}
            startIcon={facilityActionIcon(facility.paused ? "resume" : "pause")}
            aria-label={
              facility.paused
                ? "Resume " + facility.name
                : "Pause " + facility.name
            }
            onClick={() => onTogglePause(facility.id)}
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
          !repowering &&
          !renewing && (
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
      previous.facility.upgradeInProgress?.upgrade ===
        next.facility.upgradeInProgress?.upgrade &&
      previous.layer === next.layer &&
      !!coalRepowerInProgress(previous.facility) ===
        !!coalRepowerInProgress(next.facility) &&
      previous.permanentlyShutdown === next.permanentlyShutdown &&
      previous.onCancelRetrofit === next.onCancelRetrofit &&
      previous.onTogglePause === next.onTogglePause &&
      previous.onOpenSell === next.onOpenSell
    );
  },
);

function ConstructionReading({
  label,
  online,
  progress,
  project,
}: {
  label: string;
  online: ReturnType<typeof getDateFromMinute>;
  progress?: number;
  project: "Facility" | "Transmission";
}) {
  return (
    <>
      <div className="tileFacilityReading">
        <span>{label}</span>
        <strong>
          {online.month} {online.year}
        </strong>
      </div>
      {progress !== undefined && (
        <div className="tileFacilityProgress">
          <LinearProgress
            variant="determinate"
            value={progress * 100}
            aria-label={project + " construction"}
          />
          <span>{formatPercent(progress)} built</span>
        </div>
      )}
    </>
  );
}

function FacilityConstructionSummary({
  facility,
  game,
  connection,
}: {
  facility: FacilityOperatingType;
  game: GameType;
  connection?: TileConnection;
}) {
  const status = facilityOperatingStatus(facility, game.date.minute);
  const awaitingConnection =
    facility.yearsToBuildLeft === AWAITING_TILE_CONNECTION;
  const connects = connection?.connectionMinute;
  const online =
    !awaitingConnection || connects !== undefined
      ? estimatedFacilityOnlineDate(game, facility.yearsToBuildLeft, connects)
      : undefined;
  return (
    <div className="tileFacilitySummary" role="group" aria-label={status.label}>
      <Typography variant="body2" className="tileFacilityStatus">
        {status.label}
      </Typography>
      {online && (
        <ConstructionReading
          project="Facility"
          label={connection ? "Facility online" : "Expected online"}
          online={online}
          progress={
            awaitingConnection ? undefined : constructionFraction(facility)
          }
        />
      )}
      {connection && (
        <>
          <ConstructionReading
            project="Transmission"
            label="Transmission online"
            online={getDateFromMinute(
              connection.connectionMinute,
              game.startingYear,
            )}
            progress={tileConnectionProgress(connection, game.date.minute)}
          />
          {game.date.minute >= connection.towerMinute && (
            <Typography variant="body2" role="status">
              Waiting for upstream connection
            </Typography>
          )}
        </>
      )}
    </div>
  );
}

/** The fleet row and tile inspector share the same controls, financial detail and sale review. */
export default function ExpandedFacilityDetails({
  facility,
  game,
  mapInspector,
  connection,
  expandRequest,
  detailsOpen,
  onDetailsToggle,
  ...actions
}: {
  facility: FacilityOperatingType;
  game: GameType;
  mapInspector?: boolean;
  connection?: TileConnection;
  expandRequest?: number;
  /** The details layer the player last left open, so the next facility opens the same way */
  detailsOpen?: boolean;
  onDetailsToggle?: (open: boolean) => void;
} & FacilityDetailActions) {
  const { formatMoneyConcise } = useMoney();
  const [saleReview, setSaleReview] = React.useState<
    "cancelConstruction" | "sell"
  >();
  const [detailState, setDetailState] = React.useState<
    "unopened" | "open" | "closed"
  >(expandRequest === undefined && !detailsOpen ? "unopened" : "open");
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
  const { onCancelRetrofit } = actions;
  // The cancel button leaves with its project; the map inspector's Details stays.
  const cancelRetrofit = React.useMemo(
    () =>
      onCancelRetrofit &&
      ((id: number) => {
        onCancelRetrofit(id);
        detailToggle.current?.focus({ preventScroll: true });
      }),
    [onCancelRetrofit],
  );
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
  const upgradeWork = mapInspector
    ? facilityUpgradeWork(facility, game.date.minute)
    : undefined;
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
    onTogglePause: actions.onTogglePause,
    onCancelRetrofit: cancelRetrofit,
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
        onRenew={actions.onRenew}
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
          {underConstruction && (
            <FacilityConstructionSummary
              facility={facility}
              game={game}
              connection={connection}
            />
          )}
          {upgradeWork && (
            <div className="tileFacilityProgress">
              <LinearProgress
                variant="determinate"
                value={upgradeWork.progress * 100}
                aria-label={upgradeWork.label}
              />
              <span>{formatPercent(upgradeWork.progress)} complete</span>
            </div>
          )}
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
              onClick={() => {
                const next = showDetails ? "closed" : "open";
                setDetailState(next);
                onDetailsToggle?.(next === "open");
              }}
            >
              Details
            </Button>
          </div>
        </>
      )}
      {saleReview === saleIntent &&
        facility.upgradeInProgress?.upgrade !== "renewal" && (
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
                  : game.multiplayer?.buildingStartingGrid
                    ? "Selling frees this site."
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
                {formatMoneyConcise(
                  facilityCashBack(facility, game.date.minute),
                )}
                {loanBalance > 0
                  ? ` and the rest will go towards paying off the remaining loan balance of ${formatMoneyConcise(loanBalance)}`
                  : ""}
                .
              </DialogContentText>
            )}
          </ConfirmDialog>
        )}
      {mapInspector ? (
        <div
          className="tileFacilityDetails"
          id={detailId}
          hidden={!showDetails}
        >
          {detailState !== "unopened" && details}
        </div>
      ) : (
        details
      )}
    </>
  );
}
