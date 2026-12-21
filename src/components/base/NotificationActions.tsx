import * as React from "react";
import { Button, IconButton, SnackbarContent } from "@mui/material";
import { EyeIcon } from "@phosphor-icons/react/dist/csr/Eye";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import type { SpeedType } from "../../Types";
import { useAppDispatch } from "../../Store";
import { setSpeed } from "../../reducers/Game";
import AppIcon from "./AppIcon";
import { useSwipeToDismiss } from "./SwipeDismiss";

type NotificationLink = {
  label: string;
  onClick: React.MouseEventHandler<HTMLButtonElement>;
} & Pick<
  React.AriaAttributes,
  "aria-label" | "aria-haspopup" | "aria-expanded" | "aria-controls"
>;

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
  link,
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
  link?: NotificationLink;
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
  const messageId = React.useId();
  const actionId = React.useId();
  const { label: actionLabel, ...actionProps } = link ?? {};
  const view =
    actionLabel === "Show on map" || actionLabel?.startsWith("View ");
  const accessibleName = actionProps["aria-label"] ?? actionLabel;
  const content = React.useRef<HTMLDivElement>(null);
  const swipe = useSwipeToDismiss(content, onDismiss, true);
  return (
    <SnackbarContent
      ref={content}
      className={className ? "snackbarContent " + className : "snackbarContent"}
      role={role}
      aria-label={label}
      message={
        view ? (
          <label className="notificationLink" id={messageId} htmlFor={actionId}>
            {message}
          </label>
        ) : actionLabel ? (
          <Button
            {...actionProps}
            className="notificationLink"
            aria-label={accessibleName}
            aria-describedby={messageId}
          >
            <span id={messageId}>{message}</span>
            <span className="notificationLinkLabel">{actionLabel}</span>
          </Button>
        ) : (
          message
        )
      }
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
          {view && (
            <IconButton
              {...actionProps}
              id={actionId}
              color="primary"
              aria-label={accessibleName}
              aria-describedby={messageId}
              title={accessibleName}
            >
              <AppIcon glyph={EyeIcon} fontSize="small" aria-hidden />
            </IconButton>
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
