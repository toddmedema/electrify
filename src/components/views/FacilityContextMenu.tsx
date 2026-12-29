import { FacilityActionNote } from "../base/FacilityUpgradeAction";
import { useMoney } from "../base/CurrencyContext";
import * as React from "react";
import {
  DialogContentText,
  Divider,
  ListItemIcon,
  ListItemText,
  ListSubheader,
  Menu,
  MenuItem,
} from "@mui/material";
import AppIcon from "../base/AppIcon";
import { XCircleIcon } from "@phosphor-icons/react/dist/csr/XCircle";
import ConceptIcon from "../base/ConceptIcon";
import {
  FacilityOperatingType,
  isCoalRepower,
  GameType,
  RetrofitFacilityAction,
} from "../../Types";
import {
  facilityResilienceSummary,
  isUpgradingAt,
} from "../../helpers/Hazards";
import { gasConversionQuote } from "../../helpers/GasConversion";
import { coalRepowerInProgress } from "../../helpers/CoalRepower";
import {
  CoalRepowerReview,
  coalRepowerActionLabel,
  coalConversionOptions,
  blockedCoalConversions,
} from "../base/CoalRepower";
import { currentCash } from "../../helpers/GameSelectors";
import {
  facilityCashBack,
  getTotalDebt,
  facilityPermanentlyShutdown,
} from "../../helpers/Financials";
import { formatFacilitySize } from "../../helpers/Format";
import ConfirmDialog from "../base/ConfirmDialog";
import type { DispatchProps } from "./Facilities";

export interface FacilityMenuTarget {
  ids: number[];
  top: number;
  left: number;
}

export interface ContextMenuAction {
  label: string;
  detail?: string;
  icon: React.ReactNode;
  disabled?: boolean;
  onSelect: () => void;
}

type ActionKey =
  | "pause"
  | "resume"
  | "cancelUpgrade"
  | "cancelConstruction"
  | "sell"
  | RetrofitFacilityAction["upgrade"];
/**
 * One glyph per facility action, shared by the row buttons and this menu so a player who has
 * used one recognizes the other. Upgrades are building work, so they take the build glyph.
 */
export function facilityActionIcon(
  key: ActionKey,
  fontSize: "small" | "medium" = "medium",
): React.ReactElement {
  switch (key) {
    case "pause":
      return <ConceptIcon concept="pause" fontSize={fontSize} decorative />;
    case "resume":
      return <ConceptIcon concept="play" fontSize={fontSize} decorative />;
    case "cancelUpgrade":
    case "cancelConstruction":
      return <AppIcon glyph={XCircleIcon} weight="fill" fontSize={fontSize} />;
    // Selling returns cash, as the event log's sale rows already show; it isn't a delete
    case "sell":
      return <ConceptIcon concept="money" fontSize={fontSize} decorative />;
    default:
      return <ConceptIcon concept="build" fontSize={fontSize} decorative />;
  }
}

interface FleetAction {
  key: ActionKey;
  label: string;
  facilities: FacilityOperatingType[];
  cost?: number;
  requiredCash?: number;
  confirm?: boolean;
}

function actionsFor(
  game: GameType,
  facilities: FacilityOperatingType[],
): FleetAction[] {
  const operating = facilities.filter(
    (f) =>
      f.yearsToBuildLeft <= 0 &&
      (!isUpgradingAt(f, game.date.minute) ||
        coalRepowerInProgress(f) ||
        f.upgradeInProgress?.upgrade === "renewal") &&
      !facilityPermanentlyShutdown(f, game.date.minute),
  );
  const upgrades: FleetAction[] = [
    {
      key: "coldWeatherPackage",
      label: "Add cold-weather package",
      facilities: [],
      cost: 0,
      confirm: true,
    },
    {
      key: "combinedCycle",
      label: "Convert to combined cycle",
      facilities: [],
      cost: 0,
      confirm: true,
    },
  ];
  for (const facility of facilities) {
    if (facilityPermanentlyShutdown(facility, game.date.minute)) continue;
    const resilience = facilityResilienceSummary(game, facility);
    const conversion = gasConversionQuote(facility, game);
    for (const action of upgrades) {
      const cost =
        action.key === "combinedCycle"
          ? conversion?.cost
          : resilience?.upgrade === action.key
            ? resilience.retrofitCost
            : undefined;
      if (cost !== undefined) {
        action.facilities.push(facility);
        action.cost! += cost;
      }
    }
  }
  const repowers =
    facilities.length === 1
      ? coalConversionOptions(facilities[0], game).map(
          ({ kind, cost, amountDue }) => ({
            key: kind,
            label: coalRepowerActionLabel(kind),
            facilities,
            cost,
            requiredCash: amountDue,
            confirm: true,
          }),
        )
      : [];
  return [
    ...upgrades,
    ...repowers,
    {
      key: "pause",
      label: "Pause",
      facilities: operating.filter((f) => !f.paused),
    },
    {
      key: "resume",
      label: "Resume",
      facilities: operating.filter((f) => f.paused),
    },
    {
      key: "cancelUpgrade",
      label:
        facilities.length === 1 && coalRepowerInProgress(facilities[0])
          ? "Cancel conversion"
          : facilities.length === 1 &&
              facilities[0].upgradeInProgress?.upgrade === "renewal"
            ? "Cancel retrofit"
            : "Cancel upgrade",
      facilities: facilities.filter(
        (f) =>
          !!f.upgradeInProgress &&
          !facilityPermanentlyShutdown(f, game.date.minute),
      ),
    },
    {
      key: "cancelConstruction",
      label: "Cancel construction",
      facilities: facilities.filter(
        (f) => f.yearsToBuildLeft > 0 && !f.saleRestricted,
      ),
      confirm: true,
    },
    {
      key: "sell",
      label: "Sell",
      facilities: facilities.filter(
        (f) =>
          f.yearsToBuildLeft <= 0 &&
          !f.saleRestricted &&
          !coalRepowerInProgress(f) &&
          f.upgradeInProgress?.upgrade !== "renewal",
      ),
      confirm: true,
    },
  ];
}

export default function FacilityContextMenu(props: {
  game: GameType;
  target: FacilityMenuTarget | null;
  onClose: () => void;
  onMenuExited?: () => void;
  tileActions?: ContextMenuAction[];
  tileCaption?: string;
  onSell: DispatchProps["onSell"];
  onTogglePause: DispatchProps["onTogglePause"];
  onRetrofit?: DispatchProps["onRetrofit"];
  onCancelRetrofit?: DispatchProps["onCancelRetrofit"];
}) {
  const { formatMoneyConcise, formatPurchasePrice } = useMoney();
  const [pending, setPending] = React.useState<{
    key: ActionKey;
    ids: number[];
  } | null>(null);
  const afterTileMenu = React.useRef<() => void>();
  const { game, target } = props;
  const selected = game.facilities.filter((f) => target?.ids.includes(f.id));
  const offered = actionsFor(game, selected).filter(
    (action) =>
      action.facilities.length &&
      (action.cost === undefined || props.onRetrofit) &&
      (action.key !== "cancelUpgrade" || props.onCancelRetrofit),
  );
  // Requote only the original targets on every render: the clock may complete work, retire a
  // plant, or change cash while a confirmation is open. Never substitute another facility.
  const confirmation = pending
    ? actionsFor(
        game,
        game.facilities.filter((f) => pending.ids.includes(f.id)),
      ).find((action) => action.key === pending.key)
    : undefined;
  React.useEffect(() => {
    if (pending && isCoalRepower(pending.key) && !confirmation)
      setPending(null);
  }, [pending, confirmation]);
  const affected = confirmation?.facilities ?? [];
  const cash = currentCash(game);
  const cost = confirmation?.cost;
  const shortfall = cost === undefined ? 0 : Math.max(0, cost - cash);
  const unaffordable = (action: FleetAction) => {
    const requiredCash = action.requiredCash ?? action.cost;
    return requiredCash !== undefined && requiredCash > cash;
  };
  const available = offered.filter((action) => !unaffordable(action));
  const blocked = offered.filter(unaffordable).map((action) => action.key);
  const restricted = blockedCoalConversions(blocked.filter(isCoalRepower));
  if (blocked.includes("combinedCycle")) restricted.push("converted");
  if (blocked.includes("coldWeatherPackage")) restricted.push("winterized");
  const cashBack = affected.reduce(
    (sum, facility) => sum + facilityCashBack(facility, game.date.minute),
    0,
  );
  const loans = getTotalDebt(affected);
  const execute = (action: FleetAction) => {
    for (const facility of action.facilities) {
      switch (action.key) {
        case "pause":
        case "resume":
          props.onTogglePause(facility.id);
          break;
        case "cancelUpgrade":
          props.onCancelRetrofit?.(facility.id);
          break;
        case "cancelConstruction":
        case "sell":
          props.onSell(facility.id);
          break;
        default:
          props.onRetrofit?.({ facilityId: facility.id, upgrade: action.key });
      }
    }
  };
  const actionLabel = (action: FleetAction, bulk: boolean) =>
    `${action.label}${bulk ? ` (${action.facilities.length})` : ""}${action.cost !== undefined ? ` (${formatPurchasePrice(action.cost)})` : ""}`;
  const title =
    props.tileCaption ??
    (selected.length === 1
      ? `${formatFacilitySize(selected[0])} ${selected[0].name}`
      : null);
  return (
    <>
      <Menu
        open={!!target && (offered.length > 0 || !!props.tileActions?.length)}
        onClose={props.onClose}
        anchorReference="anchorPosition"
        anchorPosition={
          target ? { top: target.top, left: target.left } : undefined
        }
        slotProps={{
          list: {
            disabledItemsFocusable: true,
            "aria-label": props.tileActions
              ? "Tile actions"
              : "Facility actions",
          },
          paper: {
            className: props.tileActions
              ? "facilityContextMenu territoryTileMenu"
              : "facilityContextMenu",
          },
          transition: {
            onExited: () => {
              props.onMenuExited?.();
              const select = afterTileMenu.current;
              afterTileMenu.current = undefined;
              select?.();
            },
          },
        }}
      >
        {title && <ListSubheader disableSticky>{title}</ListSubheader>}
        {props.tileActions?.map(
          ({ label, detail, icon, disabled, onSelect }) => (
            <MenuItem
              key={label}
              disabled={disabled}
              onClick={() => {
                // Let the menu restore focus before the new inspector or dialog opens.
                afterTileMenu.current = onSelect;
                props.onClose();
              }}
            >
              <ListItemIcon>{icon}</ListItemIcon>
              <ListItemText primary={label} secondary={detail} />
            </MenuItem>
          ),
        )}
        {!!props.tileActions?.length && !!available.length && <Divider />}
        {available.flatMap((action, index) => [
          ...(action.key === "sell" && index > 0
            ? [<Divider key="sale-divider" />]
            : []),
          <MenuItem
            key={action.key}
            onClick={() => {
              props.onClose();
              if (action.confirm)
                setPending({
                  key: action.key,
                  ids: action.facilities.map((f) => f.id),
                });
              else execute(action);
            }}
          >
            <ListItemIcon>
              {facilityActionIcon(action.key, "small")}
            </ListItemIcon>
            <ListItemText>
              {actionLabel(action, selected.length > 1)}
            </ListItemText>
          </MenuItem>,
        ])}
        {restricted.length > 0 && (
          <ListSubheader disableSticky className="facilityMenuHint">
            <FacilityActionNote
              actions={restricted}
              bulk={selected.length > 1}
            />
          </ListSubheader>
        )}
      </Menu>
      {pending &&
        confirmation &&
        isCoalRepower(confirmation.key) &&
        props.onRetrofit && (
          <CoalRepowerReview
            facility={affected[0]}
            game={game}
            kind={confirmation.key}
            onRetrofit={props.onRetrofit}
            onClose={() => setPending(null)}
          />
        )}
      {pending && confirmation && !isCoalRepower(confirmation.key) && (
        <ConfirmDialog
          open
          title={`${confirmation.label}${affected.length === 1 ? `: ${formatFacilitySize(affected[0])} ${affected[0].name}` : `: ${affected.length} facilities`}?`}
          confirmLabel={
            cost !== undefined
              ? `Pay (${formatPurchasePrice(cost)})`
              : confirmation.label
          }
          cancelLabel="Never mind"
          confirmDisabled={!affected.length || shortfall > 0}
          destructive={cost === undefined}
          onCancel={() => setPending(null)}
          onConfirm={() => {
            if (affected.length && shortfall <= 0) execute(confirmation);
            setPending(null);
          }}
        >
          {affected.length !== 1 && (
            <DialogContentText>
              {affected
                .map((f) => `${formatFacilitySize(f)} ${f.name}`)
                .join(", ") ||
                "These facilities are no longer available for this action."}
            </DialogContentText>
          )}
          {cost !== undefined ? (
            <>
              <DialogContentText>
                {confirmation.key === "combinedCycle"
                  ? "Use less gas for the same power. Six months offline; slower starts and 45% minimum output afterward."
                  : "Staged installation keeps 90% of capacity available for a month. Improves protection against extreme cold."}{" "}
                Cancel before completion for a full refund.
              </DialogContentText>
              {shortfall > 0 && (
                <DialogContentText>
                  {formatMoneyConcise(shortfall)} more cash needed.
                </DialogContentText>
              )}
            </>
          ) : (
            <>
              <DialogContentText>
                You will receive {formatMoneyConcise(cashBack)}.
                {loans > 0
                  ? ` The rest goes toward remaining loans of ${formatMoneyConcise(loans)}.`
                  : ""}
              </DialogContentText>
              {affected.some((f) => f.hydroSiteId) && (
                <DialogContentText>
                  {confirmation.key === "cancelConstruction"
                    ? "Canceling frees the hydro sites."
                    : game.multiplayer?.buildingStartingGrid
                      ? "Selling frees the hydro sites."
                      : "Selling won't free the hydro sites."}
                </DialogContentText>
              )}
            </>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}
