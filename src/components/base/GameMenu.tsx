import { useId, useState } from "react";
import { createPortal } from "react-dom";
import type { KeyboardEvent, MouseEventHandler, ReactNode } from "react";
import { Button, Dialog, IconButton } from "@mui/material";
import { OverflowMenuGlyph } from "./Glyphs";
import { PauseMenuList } from "./PauseMenu";
import "./PauseMenu.scss";

/** The in-game pause menu: one trigger, and a centered list of this mode's actions. */
export default function GameMenu({
  open = false,
  online,
  onOpen,
  onClose,
  children,
  footer,
}: {
  open?: boolean;
  online: boolean;
  onOpen: MouseEventHandler<HTMLElement>;
  onClose: () => void;
  children: ReactNode;
  /** Non-menu content belongs inside the active modal so MUI keeps it visible to AT. */
  footer?: ReactNode;
}) {
  const descriptionId = useId();
  const [overlayRoot, setOverlayRoot] = useState<HTMLElement | null>(null);
  const paper = overlayRoot?.querySelector<HTMLElement>('[role="dialog"]');
  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    onClose();
  };
  return (
    <>
      <IconButton
        data-settings-trigger
        data-saves-trigger
        data-achievements-trigger
        data-manual-trigger
        className="gameMenuButton"
        onClick={onOpen}
        aria-label="menu"
        aria-describedby={online ? undefined : descriptionId}
        aria-haspopup="dialog"
        aria-controls={open ? "gameCardMenu" : undefined}
        aria-expanded={open || undefined}
        edge="start"
        color="primary"
        size="large"
      >
        <OverflowMenuGlyph />
        {!online && (
          <span id={descriptionId} className="srOnly">
            Offline: saving to this device only
          </span>
        )}
      </IconButton>
      <Dialog
        id="gameCardMenu"
        ref={footer ? setOverlayRoot : undefined}
        open={open}
        onClose={onClose}
        maxWidth={false}
        slotProps={{
          paper: {
            "aria-label": "Game menu",
            className: "pauseMenuPaper",
            onKeyDown: closeOnEscape,
          },
        }}
      >
        <PauseMenuList onActivate={onClose}>
          {!online && (
            <p className="pauseMenuOffline">
              <span className="offlineDot" aria-hidden="true" />
              Offline: saving to this device only
            </p>
          )}
          <div className="pauseMenuActions">
            <Button autoFocus size="large" onClick={onClose}>
              Return to game
            </Button>
            {children}
          </div>
        </PauseMenuList>
      </Dialog>
      {open && footer && paper ? createPortal(footer, paper) : null}
    </>
  );
}
