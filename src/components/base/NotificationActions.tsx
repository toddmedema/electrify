import * as React from "react";
import { Button, IconButton } from "@mui/material";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import type { SpeedType } from "../../Types";
import { useAppDispatch } from "../../Store";
import { setSpeed } from "../../reducers/Game";
import AppIcon from "./AppIcon";

export function NotificationLink({
  label,
  children,
  ...button
}: React.ComponentProps<typeof Button> & { label: string }) {
  const messageId = React.useId();
  return (
    <Button
      {...button}
      className="notificationLink"
      aria-label={button["aria-label"] ?? label}
      aria-describedby={messageId}
    >
      <span id={messageId}>{children}</span>
      <span className="notificationLinkLabel">{label}</span>
    </Button>
  );
}

function clockButton(speed: SpeedType) {
  return document.querySelector<HTMLButtonElement>(
    'main:not([inert]) #appbar #speedChangeButtons button[value="' +
      speed +
      '"]',
  );
}

export function NotificationResume({
  speed,
  disabled,
}: {
  speed: Exclude<SpeedType, "PAUSED">;
  disabled?: boolean;
}) {
  const dispatch = useAppDispatch();
  return (
    <Button
      variant="outlined"
      disabled={disabled}
      onClick={() => {
        const button = clockButton(speed);
        const resumed = !button && speed === "ULTRA" ? "FAST" : speed;
        (button ?? clockButton(resumed))?.focus({ preventScroll: true });
        dispatch(setSpeed(resumed));
      }}
    >
      Resume
    </Button>
  );
}

export function NotificationDismiss({
  onDismiss,
  waitingLabel,
  staysPaused,
}: {
  onDismiss: () => void;
  waitingLabel?: string;
  staysPaused?: boolean;
}) {
  const description = [
    staysPaused ? "Play stays paused." : undefined,
    waitingLabel,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <IconButton
      className="snackbarClose"
      aria-label="Dismiss notification"
      aria-description={description || undefined}
      data-notification-dismiss
      size="small"
      onClick={onDismiss}
    >
      <AppIcon glyph={XIcon} weight="bold" fontSize="small" />
    </IconButton>
  );
}
