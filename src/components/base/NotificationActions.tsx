import * as React from "react";
import { Button, IconButton, SnackbarContent } from "@mui/material";
import { EyeIcon } from "@phosphor-icons/react/dist/csr/Eye";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import type { SpeedType } from "../../Types";
import { useAppDispatch } from "../../Store";
import { setSpeed } from "../../reducers/Game";
import AppIcon from "./AppIcon";
import { useSwipeToDismiss } from "./SwipeDismiss";

export function NotificationLink({
  label,
  children,
  ...button
}: React.ComponentProps<typeof Button> & { label: string }) {
  const messageId = React.useId();
  // The map action shows an unfilled eye instead of repeating the link text. The
  // label stays the accessible name, so the link is still announced verbatim.
  const mapAction = label === "Show on map";
  return (
    <Button
      {...button}
      className={
        mapAction ? "notificationLink notificationMapLink" : "notificationLink"
      }
      aria-label={button["aria-label"] ?? label}
      aria-describedby={messageId}
    >
      <span id={messageId}>{children}</span>
      <span className="notificationLinkLabel">
        {mapAction ? (
          <AppIcon glyph={EyeIcon} fontSize="small" aria-hidden />
        ) : (
          label
        )}
      </span>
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

/** The same layout and dismissal controls for every card in the stack. */
export function NotificationCard({
  message,
  controls,
  onDismiss,
  waitingLabel,
  staysPaused,
  resumeSpeed,
  speedDisabled,
  role = "alert",
  label,
  escapeOwned,
  className,
}: {
  message: React.ReactNode;
  controls?: React.ReactNode;
  onDismiss: (onRetained?: () => void) => void;
  waitingLabel?: string;
  staysPaused?: boolean;
  resumeSpeed?: Exclude<SpeedType, "PAUSED">;
  speedDisabled?: boolean;
  role?: "alert" | "status" | "region";
  label?: string;
  escapeOwned?: boolean;
  className?: string;
}) {
  const content = React.useRef<HTMLDivElement>(null);
  const swipe = useSwipeToDismiss(content, onDismiss, true);
  return (
    <SnackbarContent
      ref={content}
      className={className ? "snackbarContent " + className : "snackbarContent"}
      role={role}
      aria-label={label}
      message={message}
      {...swipe.handlers}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || escapeOwned)
          return;
        event.preventDefault();
        onDismiss();
      }}
      action={
        <>
          {controls}
          {resumeSpeed && (
            <NotificationResume speed={resumeSpeed} disabled={speedDisabled} />
          )}
          <NotificationDismiss
            onDismiss={() => onDismiss()}
            waitingLabel={waitingLabel}
            staysPaused={staysPaused || !!resumeSpeed}
          />
        </>
      }
    />
  );
}
