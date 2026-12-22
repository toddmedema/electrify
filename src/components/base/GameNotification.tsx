import * as React from "react";
import { useMoney } from "./CurrencyContext";
import { Button } from "@mui/material";
import type { PresentedSnackbar } from "../../Types";
import { NotificationCard } from "./NotificationActions";
import { BANKRUPTCY_NOTICE_GROUP } from "../../reducers/UI";
import DeferredSnackbar from "./DeferredSnackbar";
import FacilityCompletionNotice, {
  constructionYieldsToSnackbar,
} from "./FacilityCompletionNotice";

interface Props {
  game: boolean;
  snackbar: PresentedSnackbar;
  pending?: PresentedSnackbar[];
  construction?: boolean;
  speedDisabled: boolean;
  closeSnackbar: (id?: number, event?: React.MouseEvent<HTMLElement>) => void;
  dismissSnackbar: (id?: number, onRetained?: () => void) => void;
}

function SnackbarCard({
  snackbar,
  closeSnackbar,
  dismissSnackbar,
  waitingLabel,
  speedDisabled,
}: Pick<
  Props,
  "snackbar" | "closeSnackbar" | "dismissSnackbar" | "speedDisabled"
> & {
  waitingLabel?: string;
}) {
  const { formatPurchasePrice } = useMoney();
  const detailId = React.useId();
  const secondary = snackbar.actionPlacement === "secondary";
  const activate = (event: React.MouseEvent<HTMLElement>) =>
    closeSnackbar(snackbar.id, event);
  return (
    <NotificationCard
      role={snackbar.routine ? "status" : "alert"}
      staysPaused={snackbar.keepsSlot}
      resumeSpeed={snackbar.resumeSpeed}
      speedDisabled={speedDisabled}
      waitingLabel={waitingLabel}
      onDismiss={(...args) => dismissSnackbar(snackbar.id, ...args)}
      className={secondary ? "notificationDecision" : undefined}
      link={
        snackbar.actionLabel && !secondary
          ? { label: snackbar.actionLabel, onClick: activate }
          : undefined
      }
      message={
        snackbar.actionLabel && !secondary ? (
          <>
            {snackbar.message}
            {snackbar.paid && (
              <span className="srOnly">
                {" "}
                Paid {formatPurchasePrice(snackbar.paid)}.
              </span>
            )}
          </>
        ) : (
          <>
            {snackbar.detail ? (
              <strong>{snackbar.message}</strong>
            ) : (
              <span>{snackbar.message}</span>
            )}
            {snackbar.detail && (
              <span className="notificationDetail" id={detailId}>
                {snackbar.detail}
              </span>
            )}
          </>
        )
      }
      controls={
        secondary && snackbar.actionLabel ? (
          <Button
            variant="outlined"
            onClick={activate}
            aria-describedby={snackbar.detail ? detailId : undefined}
          >
            {snackbar.actionLabel}
          </Button>
        ) : undefined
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
  // The keyed snackbar can unmount and restore an interrupted construction notice.
  private celebrated = new WeakSet<object>();
  private remainingTime = new Map<number, number>();

  getSnapshotBeforeUpdate(previous: Props) {
    return (
      frontKey(previous) !== frontKey(this.props) &&
      !!this.front.current?.contains(document.activeElement)
    );
  }

  componentDidUpdate(_previousProps: Props, _state: unknown, focused: boolean) {
    const { snackbar, pending } = this.props;
    for (const id of this.remainingTime.keys()) {
      if (id !== snackbar.id && !pending?.some((notice) => notice.id === id))
        this.remainingTime.delete(id);
    }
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
      dismissSnackbar,
      pending,
      construction,
      speedDisabled,
    } = this.props;
    const key = frontKey(this.props);
    const showConstruction = key === "construction";
    const pinned =
      showConstruction || !!snackbar.resumeSpeed || snackbar.timeout === null;
    const { id, timeout } = snackbar;
    const pauseWaiting = game && construction && !showConstruction;
    const waiting =
      (pending?.length ?? 0) +
      Number(showConstruction ? snackbar.open : !!pauseWaiting);
    const inWorkspace = game && !snackbar.overModal;
    const waitingLabel =
      !snackbar.overModal && waiting > 0
        ? `${waiting} more notification${waiting === 1 ? "" : "s"}`
        : undefined;
    return (
      <DeferredSnackbar
        key={key ?? "closed"}
        allowWorkspaceDialog={
          showConstruction || snackbar.group === BANKRUPTCY_NOTICE_GROUP
        }
        overModal={snackbar.overModal}
        className={
          inWorkspace
            ? `snackbar gameNotification${snackbar.paid && !showConstruction ? " buildConfirmation" : ""}`
            : "snackbar"
        }
        anchorOrigin={{ vertical: "top", horizontal: "center" }}
        open={key !== undefined}
        displayTime={
          pinned || !snackbar.open
            ? undefined
            : {
                remaining: () =>
                  (id === undefined ? undefined : this.remainingTime.get(id)) ??
                  timeout ??
                  0,
                save: (remaining) => {
                  if (id !== undefined) this.remainingTime.set(id, remaining);
                },
                expire: () => closeSnackbar(id),
              }
        }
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
                celebrated={this.celebrated}
                speedDisabled={speedDisabled}
                waitingLabel={waitingLabel}
              />
            ) : (
              <SnackbarCard
                snackbar={snackbar}
                closeSnackbar={closeSnackbar}
                dismissSnackbar={dismissSnackbar}
                speedDisabled={speedDisabled}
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
