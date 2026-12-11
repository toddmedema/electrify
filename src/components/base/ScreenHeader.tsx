import * as React from "react";
import { createPortal } from "react-dom";
import { IconButton, Toolbar, Typography } from "@mui/material";
import { ChevronLeftGlyph } from "./Glyphs";

const HEADER_START_ID = "screen-header-start";

/**
 * Renders into the setup header's start slot once that header is on the page.
 * Without a header, the control stays where this component is rendered.
 */
export function ScreenHeaderStart({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element | null {
  const slot = React.useRef<HTMLElement | null>(null);
  const [place, setPlace] = React.useState<"pending" | "header" | "inline">(
    "pending",
  );
  React.useLayoutEffect(() => {
    slot.current = document.getElementById(HEADER_START_ID);
    setPlace(slot.current ? "header" : "inline");
  }, []);
  if (place === "pending") return null;
  if (place === "header" && slot.current)
    return createPortal(children, slot.current);
  return <>{children}</>;
}

interface Props {
  title: React.ReactNode;
  /** Shows the one back glyph the app uses when set. */
  onBack?: () => void;
  /**
   * The title's element. A screen that already has its own h1 in the body (game details)
   * passes "div" so the page keeps a single top-level heading.
   */
  titleComponent?: "h1" | "div";
  /** Controls after the title: a search field, a help button. */
  trailing?: React.ReactNode;
}

/**
 * The header every standalone screen (Settings, Manual, Choose a game, Game details, Custom setup)
 * shares: one chevron, one left-aligned h6 title, a subtle divider and the same centered
 * reading column as the body. The id keeps the safe-area and inset rules on #topbar.
 */
export default function ScreenHeader({
  title,
  onBack,
  titleComponent = "h1",
  trailing,
}: Props): React.JSX.Element {
  return (
    <div id="topbar" className="screenHeader">
      <Toolbar className="screenHeaderBar">
        {onBack && (
          <IconButton
            onClick={onBack}
            aria-label="Back"
            data-card-back
            edge="start"
            color="primary"
            size="large"
          >
            <ChevronLeftGlyph />
          </IconButton>
        )}
        <Typography
          component={titleComponent}
          variant="h6"
          className="screenHeaderTitle"
        >
          {title}
        </Typography>
        {trailing}
      </Toolbar>
    </div>
  );
}
