import * as React from "react";
import {
  Dialog,
  DialogActions,
  DialogContent,
  DialogProps,
  DialogTitle,
} from "@mui/material";
import ClosableDialogTitle from "./ClosableDialogTitle";
import { focusInitialDialogAction } from "./dialogFocus";

interface DecisionDialogProps extends Pick<
  DialogProps,
  | "open"
  | "className"
  | "sx"
  | "aria-describedby"
  | "fullWidth"
  | "maxWidth"
  | "disableRestoreFocus"
> {
  title: React.ReactNode;
  titleId?: string;
  /** The same dismissal as Cancel. Omit for a required choice. */
  onClose?: () => void;
  children?: React.ReactNode;
  actions: React.ReactNode;
  actionsClassName?: string;
  disableActionSpacing?: boolean;
  closable?: boolean;
  /** Temporarily locks dismissal while an action finishes. */
  closeDisabled?: boolean;
  isolateClicks?: boolean;
  contentClassName?: string;
  onEntered?: (node: HTMLElement) => void;
  onExited?: () => void;
}

/** Shared accessible frame for a short explanation or decision. */
export default function DecisionDialog({
  title,
  titleId,
  onClose,
  children,
  actions,
  actionsClassName,
  disableActionSpacing,
  closable,
  closeDisabled,
  isolateClicks,
  contentClassName,
  onEntered = focusInitialDialogAction,
  onExited,
  ...props
}: DecisionDialogProps): React.JSX.Element {
  const generatedTitleId = React.useId();
  const headingId = titleId ?? generatedTitleId;
  const dismiss = closeDisabled ? undefined : onClose;
  return (
    <Dialog
      {...props}
      slotProps={{ transition: { onEntered, onExited } }}
      onClose={(event, reason) => {
        // MUI routes Escape only to the top modal. Controller Back sends the
        // same key and checks whether the active surface consumed it.
        if (reason === "escapeKeyDown")
          (event as React.KeyboardEvent).preventDefault();
        dismiss?.();
      }}
      aria-labelledby={headingId}
      onClick={isolateClicks ? (event) => event.stopPropagation() : undefined}
    >
      {closable && onClose ? (
        <ClosableDialogTitle
          id={headingId}
          onClose={dismiss}
          closeDisabled={closeDisabled}
        >
          {title}
        </ClosableDialogTitle>
      ) : (
        <DialogTitle id={headingId}>{title}</DialogTitle>
      )}
      {children && (
        <DialogContent className={contentClassName}>{children}</DialogContent>
      )}
      <DialogActions
        className={["decisionDialogActions", actionsClassName]
          .filter(Boolean)
          .join(" ")}
        disableSpacing={disableActionSpacing}
      >
        {actions}
      </DialogActions>
    </Dialog>
  );
}
