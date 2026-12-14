import { Button } from "@mui/material";
import type { ReactNode } from "react";
import { PauseMenuList } from "../components/base/PauseMenu";
import "../components/base/PauseMenu.scss";
import CouchDialog from "./Dialog";

/** A controller can pause from any company without exposing another navigation bar. */
export default function CouchMenu({
  open,
  controls,
  onClose,
  onManual,
  onSettings,
  onQuit,
}: {
  open: boolean;
  controls?: ReactNode;
  onClose: () => void;
  onManual: () => void;
  onSettings: () => void;
  onQuit: () => void;
}) {
  return (
    <CouchDialog
      open={open}
      controls={controls}
      onClose={onClose}
      maxWidth={false}
      slotProps={{
        paper: { "aria-label": "Game menu", className: "pauseMenuPaper" },
      }}
      className="couchPauseDialog"
    >
      <PauseMenuList>
        <div className="pauseMenuActions">
          <Button autoFocus size="large" onClick={onClose}>
            Return to game
          </Button>
          <Button size="large" onClick={onManual}>
            Manual
          </Button>
          <Button size="large" onClick={onSettings}>
            Settings
          </Button>
          <Button size="large" onClick={onQuit}>
            Main menu
          </Button>
        </div>
      </PauseMenuList>
    </CouchDialog>
  );
}
