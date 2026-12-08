import "./EventCard.scss";
import * as React from "react";
import { Typography } from "@mui/material";
import { Tooltip } from "./ThemedTooltip";

interface Props extends Omit<
  React.HTMLAttributes<HTMLElement>,
  "title" | "onClick"
> {
  /** `li` inside an event list; `div` where the card stands alone. */
  component?: "li" | "div";
  /** Sits in its own gutter, so wrapped text never runs under it. */
  icon: React.ReactNode;
  heading?: React.ReactNode;
  /** The secondary line under the body: when it happened, or the goal's state. */
  meta?: React.ReactNode;
  /** Makes the whole card one button. */
  onActivate?: () => void;
  /** Extra context kept separate from the visible heading. */
  tooltip?: string;
  children?: React.ReactNode;
}

/**
 * The card every event-style row shares: the Events history, ongoing and upcoming events, and the
 * Operations pane's pinned goals and next event. Styles live under `.eventLogItem` in EventCard.scss.
 */
export default function EventCard({
  component: Component = "li",
  icon,
  heading,
  meta,
  onActivate,
  tooltip,
  className,
  children,
  ...rest
}: Props): React.JSX.Element {
  const itemClassName = `eventLogItem${onActivate ? " actionable" : ""}${className ? ` ${className}` : ""}`;
  const content = (
    <>
      <span className="eventLogIcon">{icon}</span>
      <span>
        {heading && <strong>{heading}</strong>}
        <span className="eventLogCopy">
          <Typography
            variant="body2"
            component="span"
            sx={{ display: "block" }}
          >
            {children}
          </Typography>
        </span>
      </span>
      {meta && (
        <Typography
          className="eventLogWhen"
          variant="body2"
          color="textSecondary"
          component="span"
        >
          {meta}
        </Typography>
      )}
    </>
  );
  if (!onActivate) {
    const item = (
      <Component {...rest} className={itemClassName}>
        {content}
      </Component>
    );
    return tooltip ? (
      <Tooltip title={tooltip} describeChild>
        {item}
      </Tooltip>
    ) : (
      item
    );
  }
  // A list item keeps its list semantics and holds a real button, rather than becoming a button
  // itself; the button carries the card's styles.
  const button = (
    <button type="button" className={itemClassName} onClick={onActivate}>
      {content}
    </button>
  );
  return (
    <Component {...rest} className="eventLogEntry">
      {tooltip ? (
        <Tooltip title={tooltip} describeChild>
          {button}
        </Tooltip>
      ) : (
        button
      )}
    </Component>
  );
}
