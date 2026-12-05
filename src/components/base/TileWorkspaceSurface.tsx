import * as React from "react";
import { createPortal } from "react-dom";
import { IconButton, Typography } from "@mui/material";
import AppIcon from "./AppIcon";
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
  title: string;
  titleIconSrc?: string;
  /** Inline glyph (for example a MUI icon) shown before the title instead of `titleIconSrc`. */
  titleIcon?: React.ReactNode;
  /** Changes only for explicit activation or a new kind of tile content. */
  focusKey: React.Key;
  subtitle?: React.ReactNode;
  wide?: boolean;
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

/** A nonmodal surface for tile information and the map's build and project decisions. */
export default function TileWorkspaceSurface({
  id,
  closeLabel = "Close tile",
  showClose = false,
  hidden,
  title,
  titleIconSrc,
  titleIcon,
  focusKey,
  subtitle,
  wide,
  initialFocusSelector,
  returnFocusSelector = ".territoryMapBuyToggle",
  onClose,
  children,
  inspector,
}: SurfaceProps & {
  inspector?: { map: React.RefObject<HTMLElement>; window?: MapTileWindow };
}) {
  const titleId = React.useId();
  const surface = React.useRef<HTMLElement>(null);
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
    if (
      stacked &&
      lastFocus.current?.key === focusKey &&
      lastFocus.current.selector === initialFocusSelector
    )
      return;
    lastFocus.current = { key: focusKey, selector: initialFocusSelector };
    if (front === false) return;
    const map =
      mapRef?.current ?? surface.current?.closest(".territoryNetwork");
    const target = initialFocusSelector
      ? map?.querySelector<HTMLElement>(initialFocusSelector)
      : undefined;
    if (target) target.focus({ preventScroll: true });
    else if (!focusInitialDialogAction(surface.current, { force: true }))
      surface.current?.focus({ preventScroll: true });
  }, [focusKey, front, hidden, initialFocusSelector, mapRef, stacked]);
  return (
    <section
      ref={surface}
      role="dialog"
      tabIndex={-1}
      hidden={hidden}
      aria-labelledby={titleId}
      id={stacked ? "tool-TILE" : id}
      className={`tileWorkspaceSurface${inspector ? " tileWorkspaceInspector" : ""}${wide ? " tileWorkspaceWide" : ""}`}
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
      <header className="tileWorkspaceHeading">
        <div>
          <Typography id={titleId} component="h3" variant="h6">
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
            <Typography variant="body2" color="textSecondary">
              {subtitle}
            </Typography>
          )}
        </div>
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
