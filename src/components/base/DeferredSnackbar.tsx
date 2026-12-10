import * as React from "react";
import { Snackbar, SnackbarProps } from "@mui/material";

/** Include nonmodal workspace dialogs, which can contain the same plant actions. */
const MODAL_SELECTOR = '.MuiDialog-root, [role="dialog"]';
const BLOCKING_DIALOG_SELECTOR = ".MuiDialog-root:not(.MuiModal-hidden)";

/** Whether a dialog is showing, tracked across dialogs owned by any component. */
function useModalOpen(selector: string): boolean {
  const [open, setOpen] = React.useState(
    () => !!document.querySelector(selector),
  );
  // Before paint, so a surface that appears over a dialog never flashes in its other position.
  React.useLayoutEffect(() => {
    const update = () => setOpen(!!document.querySelector(selector));
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [selector]);
  return open;
}

interface DisplayTime {
  remaining: () => number;
  save: (remaining: number) => void;
  expire: () => void;
}

function useDisplayTime(open: boolean, displayTime?: DisplayTime) {
  const timing = React.useRef(displayTime);
  const remaining = React.useRef<number>();
  const [hovered, setHovered] = React.useState(false);
  const [focused, setFocused] = React.useState(false);
  const [windowBlurred, setWindowBlurred] = React.useState(
    () => !document.hasFocus(),
  );
  const timed = displayTime !== undefined;

  React.useLayoutEffect(() => {
    timing.current = displayTime;
  });
  React.useLayoutEffect(() => {
    if (open) return;
    setHovered(false);
    setFocused(false);
  }, [open]);
  React.useLayoutEffect(() => {
    if (!timed) return;
    setWindowBlurred(!document.hasFocus());
    const blur = () => setWindowBlurred(true);
    const focus = () => setWindowBlurred(false);
    window.addEventListener("blur", blur);
    window.addEventListener("focus", focus);
    return () => {
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", focus);
    };
  }, [timed]);

  React.useLayoutEffect(() => {
    const budget = timing.current;
    if (
      !open ||
      !budget ||
      hovered ||
      focused ||
      windowBlurred ||
      !document.hasFocus()
    )
      return;
    const duration = remaining.current ?? budget.remaining();
    const startedAt = performance.now();
    const timer = window.setTimeout(() => timing.current?.expire(), duration);
    return () => {
      window.clearTimeout(timer);
      remaining.current = Math.max(
        0,
        duration - (performance.now() - startedAt),
      );
      budget.save(remaining.current);
    };
  }, [open, timed, hovered, focused, windowBlurred]);

  return { setHovered, setFocused };
}

/**
 * A toast waits for an open dialog to close instead of covering its actions. Hidden, it keeps
 * its message, and its timer starts only once it shows. A toast raised by the dialog itself is
 * the dialog's own feedback, so `overModal` shows it straight away, at the top of the window
 * where it clears the dialog's actions.
 */
export default function DeferredSnackbar({
  overModal,
  anchorOrigin,
  allowWorkspaceDialog,
  displayTime,
  ...props
}: SnackbarProps & {
  overModal?: boolean;
  allowWorkspaceDialog?: boolean;
  displayTime?: DisplayTime;
}): React.JSX.Element {
  const modal = useModalOpen(
    allowWorkspaceDialog ? BLOCKING_DIALOG_SELECTOR : MODAL_SELECTOR,
  );
  const open = !!props.open && (!modal || !!overModal);
  const { setHovered, setFocused } = useDisplayTime(open, displayTime);
  return (
    <Snackbar
      {...props}
      autoHideDuration={displayTime ? null : props.autoHideDuration}
      disableWindowBlurListener={
        !!displayTime || props.disableWindowBlurListener
      }
      onMouseEnter={(event) => {
        props.onMouseEnter?.(event);
        if (displayTime) setHovered(true);
      }}
      onMouseLeave={(event) => {
        props.onMouseLeave?.(event);
        if (displayTime) setHovered(false);
      }}
      onFocus={(event) => {
        props.onFocus?.(event);
        if (displayTime) setFocused(true);
      }}
      onBlur={(event) => {
        props.onBlur?.(event);
        if (displayTime && !event.currentTarget.contains(event.relatedTarget))
          setFocused(false);
      }}
      anchorOrigin={
        overModal ? { vertical: "top", horizontal: "center" } : anchorOrigin
      }
      open={open}
      // MUI stacks toasts above modals, so an open Select menu or popover (also at the modal
      // level) sat under the toast. Below that level, above the app bar, drawers and tutorial
      // HUD instead; a toast over a dialog still needs the higher layer.
      sx={
        overModal ? undefined : { zIndex: (theme) => theme.zIndex.modal - 40 }
      }
    />
  );
}
