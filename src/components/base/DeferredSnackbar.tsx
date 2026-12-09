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
  remainingTimeout,
  ...props
}: SnackbarProps & {
  overModal?: boolean;
  allowWorkspaceDialog?: boolean;
  remainingTimeout?: () => number;
}): React.JSX.Element {
  const modal = useModalOpen(
    allowWorkspaceDialog ? BLOCKING_DIALOG_SELECTOR : MODAL_SELECTOR,
  );
  return (
    <Snackbar
      {...props}
      autoHideDuration={
        remainingTimeout ? remainingTimeout() : props.autoHideDuration
      }
      anchorOrigin={
        overModal ? { vertical: "top", horizontal: "center" } : anchorOrigin
      }
      open={!!props.open && (!modal || !!overModal)}
      // MUI stacks toasts above modals, so an open Select menu or popover (also at the modal
      // level) sat under the toast. Below that level, above the app bar, drawers and tutorial
      // HUD instead; a toast over a dialog still needs the higher layer.
      sx={
        overModal ? undefined : { zIndex: (theme) => theme.zIndex.modal - 40 }
      }
    />
  );
}
