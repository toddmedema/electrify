import * as React from "react";
import ScreenHeader from "./ScreenHeader";
import { revealControl } from "./RevealControl";
import { hasVisibleEscapeOverlay } from "./VisibleEscapeOverlay";
import { isUnfocusable, primaryAction } from "./dialogFocus";

type Props = React.ComponentProps<typeof ScreenHeader> &
  Omit<React.HTMLAttributes<HTMLDivElement>, "title"> & {
    /** Initial control for a player arriving with a controller. */
    controllerEntry?: string;
  };

// An outgoing card can still hold focus as it becomes inert. Only an available
// control counts as a choice, including one outside a replaced loading shell.
function hasFocusChoice() {
  const active = document.activeElement;
  return (
    active instanceof HTMLElement &&
    active !== document.body &&
    active !== document.documentElement &&
    !isUnfocusable(active)
  );
}

/** Shared reading column inside a full-width header and scrollable body. */
export default React.forwardRef<HTMLDivElement, Props>(function ScreenPage(
  {
    title,
    onBack,
    titleComponent,
    trailing,
    className = "",
    controllerEntry,
    children,
    ...pageProps
  }: Props,
  ref,
): React.JSX.Element {
  const page = React.useRef<HTMLDivElement>(null);
  const entryPending = React.useRef(true);
  React.useImperativeHandle(ref, () => page.current!, []);
  React.useLayoutEffect(() => {
    const root = page.current;
    if (
      !entryPending.current ||
      !root ||
      !document.documentElement.hasAttribute("data-controller-input") ||
      hasVisibleEscapeOverlay(root, true)
    )
      return;
    if (root.contains(document.activeElement) || hasFocusChoice()) {
      entryPending.current = false;
      return;
    }
    const control =
      primaryAction(root) ??
      (controllerEntry ? primaryAction(root, controllerEntry) : undefined);
    if (control) {
      entryPending.current = false;
      control.focus({ preventScroll: true });
      revealControl(control);
      return;
    }
    // Options and saves can arrive later. A notice chosen while waiting may
    // already have gone away by the next render.
    const onFocus = () => {
      if (hasFocusChoice() && !hasVisibleEscapeOverlay(root, true)) {
        entryPending.current = false;
        document.removeEventListener("focusin", onFocus);
      }
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  });
  return (
    <div
      {...pageProps}
      ref={page}
      className={("screenPage flexContainer " + className).trim()}
      onFocus={(event) => {
        entryPending.current = false;
        pageProps.onFocus?.(event);
      }}
    >
      <ScreenHeader
        title={title}
        onBack={onBack}
        titleComponent={titleComponent}
        trailing={trailing}
      />
      {children}
    </div>
  );
});
