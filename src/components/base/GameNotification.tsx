import * as React from "react";
import { Button, IconButton, SnackbarContent } from "@mui/material";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import type { PresentedSnackbar } from "../../Types";
import AppIcon from "./AppIcon";
import DeferredSnackbar from "./DeferredSnackbar";
import FacilityCompletionNotice, {
  constructionYieldsToSnackbar,
} from "./FacilityCompletionNotice";
import { useSwipeToDismiss } from "./SwipeDismiss";

interface Props {
  game: boolean;
  snackbar: PresentedSnackbar;
  pendingCount: number;
  construction?: boolean;
  speedDisabled: boolean;
  closeSnackbar: (id?: number, event?: React.MouseEvent<HTMLElement>) => void;
}

function SnackbarCard({
  snackbar,
  closeSnackbar,
  waitingLabel,
}: Pick<Props, "snackbar" | "closeSnackbar"> & { waitingLabel?: string }) {
  const content = React.useRef<HTMLDivElement>(null);
  const dismiss = () => closeSnackbar(snackbar.id);
  const swipe = useSwipeToDismiss(content, dismiss);
  return (
    <SnackbarContent
      ref={content}
      className="snackbarContent"
      message={<span>{snackbar.message}</span>}
      {...swipe.handlers}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        dismiss();
      }}
      action={
        <>
          {snackbar.actionLabel && (
            <Button onClick={(event) => closeSnackbar(snackbar.id, event)}>
              {snackbar.actionLabel}
            </Button>
          )}
          <IconButton
            className="snackbarClose"
            aria-label="Dismiss notification"
            aria-description={waitingLabel}
            data-notification-dismiss
            size="small"
            onClick={dismiss}
          >
            <AppIcon glyph={XIcon} weight="bold" fontSize="small" />
          </IconButton>
        </>
      }
    />
  );
}

function frontKey({ game, construction, snackbar }: Props) {
  if (game && construction && !constructionYieldsToSnackbar(snackbar))
    return "construction";
  if (snackbar.open) return snackbar.id ?? snackbar.message;
}

/** One fixed host. The edges expose the queue at a glance without making controls behind
 * the front card focusable or having screen readers announce them early. */
export default class GameNotification extends React.Component<Props> {
  private front = React.createRef<HTMLDivElement>();
  private previousFocus: HTMLElement | null = null;

  getSnapshotBeforeUpdate(previous: Props) {
    return (
      frontKey(previous) !== frontKey(this.props) &&
      !!this.front.current?.contains(document.activeElement)
    );
  }

  componentDidUpdate(_previous: Props, _state: unknown, focused: boolean) {
    if (!focused || document.activeElement !== document.body) return;
    const next = this.front.current?.querySelector<HTMLElement>(
      "[data-notification-dismiss]",
    );
    next?.focus({ preventScroll: true });
    const previous = this.previousFocus;
    if (
      document.activeElement === document.body &&
      previous?.isConnected &&
      !previous.closest("[inert]")
    )
      previous.focus({ preventScroll: true });
  }

  render() {
    const {
      snackbar,
      closeSnackbar,
      game,
      pendingCount,
      construction,
      speedDisabled,
    } = this.props;
    const key = frontKey(this.props);
    const showConstruction = key === "construction";
    const pauseWaiting = game && construction && !showConstruction;
    const waiting =
      pendingCount + Number(showConstruction ? snackbar.open : !!pauseWaiting);
    const inWorkspace = game && !snackbar.overModal;
    const waitingLabel =
      !snackbar.overModal && waiting > 0
        ? `${waiting} more notification${waiting === 1 ? "" : "s"}`
        : undefined;
    return (
      <DeferredSnackbar
        key={key ?? "closed"}
        allowWorkspaceDialog={showConstruction}
        overModal={snackbar.overModal}
        className={inWorkspace ? "snackbar gameNotification" : "snackbar"}
        anchorOrigin={{ vertical: "top", horizontal: "center" }}
        open={key !== undefined}
        autoHideDuration={showConstruction ? null : snackbar.timeout}
        onClose={(_event, reason) => {
          // Page actions and local Escape owners keep their input.
          if (!showConstruction && reason === "timeout")
            closeSnackbar(snackbar.id);
        }}
      >
        <div
          className="notificationStack"
          onFocusCapture={(event) => {
            const previous = event.relatedTarget;
            if (
              previous instanceof HTMLElement &&
              previous !== document.body &&
              !event.currentTarget.contains(previous)
            )
              this.previousFocus = previous;
          }}
        >
          <div
            ref={this.front}
            className="notificationStackFront"
            data-notification-front
          >
            {showConstruction ? (
              <FacilityCompletionNotice
                speedDisabled={speedDisabled}
                waitingLabel={waitingLabel}
              />
            ) : (
              <SnackbarCard
                snackbar={snackbar}
                closeSnackbar={closeSnackbar}
                waitingLabel={waitingLabel}
              />
            )}
          </div>
          {!snackbar.overModal && waiting > 0 && (
            <span aria-hidden="true" data-notification-edge="1" />
          )}
          {!snackbar.overModal && waiting > 1 && (
            <span aria-hidden="true" data-notification-edge="2" />
          )}
        </div>
      </DeferredSnackbar>
    );
  }
}
