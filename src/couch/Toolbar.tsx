import { Toolbar, Typography } from "@mui/material";
import { type CSSProperties, type ReactNode } from "react";
import { GameDate, YearProgressBar } from "../components/base/GameCalendar";
import CouchMenu from "./Menu";
import MissionSummary from "../components/base/MissionSummary";
import type {
  ActiveEventGroupType,
  UpcomingStoryEventType,
} from "../components/views/StoryEventSelectors";
import type { ClockType, EvidenceTargetType, GameType } from "../Types";
import "./Toolbar.scss";

export interface CouchToolbarProps {
  game: GameType;
  clockType?: ClockType;
  /** Native seat zoom; shell and seats already share the explicit interface scale. */
  statusScale?: number;
  menuOpen: boolean;
  menuFooter?: ReactNode;
  upcoming?: UpcomingStoryEventType[];
  activeEvents?: ActiveEventGroupType[];
  onMenuClose: () => void;
  onManual: () => void;
  onSettings: () => void;
  onSaveQuit: () => void;
  onEvidence?: (target: EvidenceTargetType) => void;
}

/** One calendar/menu serves the match; company controls live in each player's pane. */
export default function CouchToolbar({
  game,
  clockType,
  statusScale = 1,
  menuOpen,
  menuFooter,
  upcoming,
  activeEvents,
  onMenuClose,
  onManual,
  onSettings,
  onSaveQuit,
  onEvidence,
}: CouchToolbarProps) {
  const statusStyle = { "--couch-status-scale": statusScale } as CSSProperties;
  return (
    <>
      <div id="appbar" className="couchSharedToolbar" style={statusStyle}>
        <div id="topbar">
          <Toolbar>
            <Typography variant="h6" className="gameStatus couchCalendar">
              <GameDate
                date={game.date}
                location={game.location}
                clockType={clockType}
              />
            </Typography>
            <div className="gameStatusBar couchSharedMission">
              <MissionSummary
                game={game}
                upcoming={upcoming}
                activeEvents={activeEvents}
                onActiveEvents={() => onEvidence?.({ card: "EVENTS" })}
                onEvidence={onEvidence}
                eventsOnly
              />
            </div>
          </Toolbar>
        </div>
        <YearProgressBar date={game.date} />
      </div>
      <CouchMenu
        open={menuOpen}
        controls={menuFooter}
        onClose={onMenuClose}
        onManual={onManual}
        onSettings={onSettings}
        onQuit={onSaveQuit}
      />
    </>
  );
}
