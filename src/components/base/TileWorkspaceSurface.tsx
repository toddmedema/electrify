import { usableStorageWh } from "../../helpers/Financials";
import * as React from "react";
import { createPortal } from "react-dom";
import { IconButton, Typography } from "@mui/material";
import AppIcon from "./AppIcon";
import { FacilityOperatingType, isStorage } from "../../Types";
import {
  facilityPermanentlyShutdown,
  facilityRatedW,
} from "../../helpers/Financials";
import {
  formatSummaryPercent,
  formatPeakReading,
  formatWattHoursOfPeak,
} from "../../helpers/SummaryFormat";
import {
  facilityOperatingStatus,
  type FacilityMapStatusKind,
} from "./FacilityMapStatus";
import FacilityRowIcon, { type FacilityActivityType } from "./FacilityRowIcon";
import FlowBar from "./FlowBar";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import {
  MapWorkspacePanelContext,
  type MapTileWindow,
} from "./GameWorkspaceContext";
import { hasVisibleEscapeOverlay } from "./VisibleEscapeOverlay";
import { focusInitialDialogAction } from "./dialogFocus";
import "./TileWorkspaceSurface.scss";

export function findTileControl(map: HTMLElement | null, tile: string) {
  return map?.querySelector<HTMLButtonElement>(
    `[data-map-target="${CSS.escape(tile)}"]`,
  );
}

type SurfaceProps = {
  id?: string;
  closeLabel?: string;
  showClose?: boolean;
  hidden?: boolean;
  shareInput?: boolean;
  title: string;
  titleIconSrc?: string;
  /** Inline glyph (for example a MUI icon) shown before the title instead of `titleIconSrc`. */
  titleIcon?: React.ReactNode;
  /** Changes only for explicit activation or a new kind of tile content. */
  focusKey: React.Key;
  subtitle?: React.ReactNode;
  operatingFacility?: { facility: FacilityOperatingType; minute: number };
  wide?: boolean;
  fitContent?: boolean;
  initialFocusSelector?: string;
  returnFocusSelector?: string;
  onClose: () => void;
  children: React.ReactNode;
};

export function TileInspectionSurface({
  map,
  ...props
}: SurfaceProps & { map: React.RefObject<HTMLElement> }) {
  const tileWindow = React.useContext(MapWorkspacePanelContext)?.tileWindow;
  const tray = tileWindow?.tray.current;
  if (tileWindow && (!tray || tileWindow.stackingIndex < 0)) return null;

  const surface = (
    <TileWorkspaceSurface {...props} inspector={{ map, window: tileWindow }} />
  );
  return tray ? createPortal(surface, tray) : surface;
}

const facilityActivity: Record<
  Exclude<FacilityMapStatusKind, "unknown">,
  FacilityActivityType
> = {
  construction: "UPGRADING",
  paused: "PAUSED",
  producing: "RUNNING",
  discharging: "DISCHARGING",
  idle: "IDLE",
  charging: "CHARGING",
};

/** A nonmodal surface for tile information and the map's build and project decisions. */
export default function TileWorkspaceSurface({
  id,
  closeLabel = "Close tile",
  showClose = false,
  hidden,
  shareInput,
  title,
  titleIconSrc,
  titleIcon,
  focusKey,
  subtitle,
  operatingFacility,
  wide,
  fitContent,
  initialFocusSelector,
  returnFocusSelector = ".territoryMapLayerToggle",
  onClose,
  children,
  inspector,
}: SurfaceProps & {
  inspector?: { map: React.RefObject<HTMLElement>; window?: MapTileWindow };
}) {
  const facility = operatingFacility?.facility;
  const storage = facility && isStorage(facility) ? facility : undefined;
  const status =
    operatingFacility &&
    facilityOperatingStatus(
      operatingFacility.facility,
      operatingFacility.minute,
    );
  const outputW =
    operatingFacility &&
    !facilityPermanentlyShutdown(
      operatingFacility.facility,
      operatingFacility.minute,
    )
      ? operatingFacility.facility.currentW
      : 0;
  const ratedW = operatingFacility
    ? facilityRatedW(operatingFacility.facility, operatingFacility.minute)
    : 0;
  const power = formatPeakReading(outputW, ratedW);
  const outputFraction = ratedW > 0 ? outputW / ratedW : 0;
  const titleId = React.useId();
  const surface = React.useRef<HTMLElement>(null);
  const heading = React.useRef<HTMLHeadingElement>(null);
  const window = inspector?.window;
  const stacked = !!window;
  const mapOwnsReturnFocus = !!inspector;
  React.useLayoutEffect(() => {
    if (mapOwnsReturnFocus) return;
    const origin = document.activeElement;
    const map = surface.current?.closest(".territoryNetwork");
    return () => {
      const returnControl =
        map?.querySelector<HTMLElement>(returnFocusSelector) ??
        map
          ?.closest(".gameWorkspace")
          ?.querySelector<HTMLElement>(returnFocusSelector);
      if (returnControl) returnControl.focus({ preventScroll: true });
      else if (origin instanceof HTMLElement && origin.isConnected)
        origin.focus({ preventScroll: true });
    };
  }, [returnFocusSelector, mapOwnsReturnFocus]);
  const lastFocus = React.useRef<{ key: React.Key; selector?: string }>();
  const mapRef = inspector?.map;
  const front = window?.front;
  React.useLayoutEffect(() => {
    if (hidden) return;
    const previousFocus = lastFocus.current;
    lastFocus.current = { key: focusKey, selector: initialFocusSelector };
    // Opening Build can clear the rail target while the inspector stays open.
    // That change leaves focus with the newly opened panel.
    if (
      stacked &&
      previousFocus?.key === focusKey &&
      (!initialFocusSelector || previousFocus.selector === initialFocusSelector)
    )
      return;
    if (front === false) return;
    const map =
      mapRef?.current ?? surface.current?.closest(".territoryNetwork");
    const target = initialFocusSelector
      ? map?.querySelector<HTMLElement>(initialFocusSelector)
      : undefined;
    if (target) {
      target.focus({ preventScroll: true });
      return;
    }
    // Controller users can immediately confirm the primary action; pointer,
    // touch and keyboard users first land on the selected tile's context.
    if (
      document.documentElement.hasAttribute("data-controller-input") &&
      focusInitialDialogAction(surface.current, { force: true })
    )
      return;
    heading.current?.focus({ preventScroll: true });
  }, [focusKey, front, hidden, initialFocusSelector, mapRef, stacked]);
  return (
    <section
      ref={surface}
      role="dialog"
      aria-modal={shareInput ? false : undefined}
      tabIndex={-1}
      hidden={hidden}
      aria-labelledby={titleId}
      id={stacked ? "tool-TILE" : id}
      className={`tileWorkspaceSurface${inspector ? " tileWorkspaceInspector" : ""}${wide ? " tileWorkspaceWide" : ""}${fitContent ? " tileWorkspaceFitContent" : ""}`}
      data-game-tool={stacked ? "TILE" : undefined}
      data-map-window-front={front}
      style={window && { zIndex: window.stackingIndex }}
      onPointerDownCapture={(event) => {
        if (
          event.button === 0 &&
          event.currentTarget.contains(event.target as Node)
        )
          window?.raise();
      }}
      onFocusCapture={(event) => {
        if (event.currentTarget.contains(event.target)) window?.raise();
      }}
      onKeyDown={(event) => {
        if (
          !stacked &&
          event.key === "Escape" &&
          !event.defaultPrevented &&
          !hasVisibleEscapeOverlay()
        ) {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <header
        className={`tileWorkspaceHeading${facility ? " tileWorkspaceFacilityHeading" : ""}`}
      >
        {facility && status && status.kind !== "unknown" && (
          <>
            {status.kind !== "construction" && (
              <FlowBar fraction={outputFraction} />
            )}
            <FacilityRowIcon
              minute={operatingFacility.minute}
              facility={facility}
              activity={facilityActivity[status.kind]}
              dimmed={status.kind === "construction"}
            />
          </>
        )}
        <div className="tileWorkspaceHeadingText">
          <Typography
            id={titleId}
            component="h3"
            variant="h6"
            tabIndex={-1}
            ref={heading}
          >
            {titleIconSrc ? (
              <img
                className="tileWorkspaceTitleIcon"
                src={titleIconSrc}
                alt=""
              />
            ) : titleIcon ? (
              <span className="tileWorkspaceTitleIcon" aria-hidden="true">
                {titleIcon}
              </span>
            ) : null}
            {title}
          </Typography>
          {subtitle && (
            <Typography
              variant="body2"
              color="textSecondary"
              className="tileWorkspaceSubtitle"
            >
              {subtitle}
            </Typography>
          )}
        </div>
        {facility && status && (
          <div className="tileWorkspaceFacilityReadout">
            <span className="tileFacilityOutput">
              {power.reading}
              {!storage &&
                !power.qualified &&
                Math.abs(outputW) <= ratedW &&
                ` · ${formatSummaryPercent(Math.abs(outputFraction))}`}
            </span>
            {" · "}
            <span className="tileFacilityStatus">{status.label}</span>
            {storage && (
              <>
                {" · "}
                <span>
                  {formatWattHoursOfPeak(
                    storage.currentWh,
                    usableStorageWh(storage, operatingFacility.minute),
                  )}{" "}
                  stored
                </span>
              </>
            )}
          </div>
        )}
        {(!inspector || showClose) && (
          <IconButton aria-label={closeLabel} onClick={onClose}>
            <AppIcon glyph={XIcon} weight="bold" />
          </IconButton>
        )}
      </header>
      <div className="tileWorkspaceBody">{children}</div>
    </section>
  );
}
