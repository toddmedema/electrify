import * as React from "react";
import ScreenHeader from "./ScreenHeader";
import { revealControl } from "./RevealControl";
import { hasVisibleEscapeOverlay } from "./VisibleEscapeOverlay";
import { isAvailableControl, primaryAction } from "./dialogFocus";

type Props = React.ComponentProps<typeof ScreenHeader> &
  Omit<React.HTMLAttributes<HTMLDivElement>, "title"> & {
    /** Initial control for a player arriving with a controller. */
    controllerEntry?: string;
  };

function hasFocusChoice(page: HTMLElement) {
  const active = document.activeElement;
  if (
    !(active instanceof HTMLElement) ||
    active === document.body ||
    active === document.documentElement ||
    !isAvailableControl(active)
  )
    return false;

  // TransitionGroup can mount the next card before Compositor makes the old
  // one inert. Only a sibling in this transition is an outgoing card.
  const card = page.closest(".cardTransitions > .base_main");
  const focusedCard = active.closest(".cardTransitions > .base_main");
  return (
    !card ||
    !focusedCard ||
    card === focusedCard ||
    card.parentElement !== focusedCard.parentElement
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
  const [, retryEntry] = React.useReducer((attempt: number) => attempt + 1, 0);
  const entryPending = React.useRef(true);
  React.useImperativeHandle(ref, () => page.current!, []);
  React.useLayoutEffect(() => {
    const root = page.current;
    if (
      !entryPending.current ||
      !root ||
      !document.documentElement.hasAttribute("data-controller-input")
    )
      return;
    if (hasVisibleEscapeOverlay(root, true)) {
      const observer = new MutationObserver(() => {
        if (hasVisibleEscapeOverlay(root, true)) return;
        observer.disconnect();
        retryEntry();
      });
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributeFilter: ["aria-hidden", "hidden", "style", "class", "inert"],
      });
      return () => observer.disconnect();
    }
    if (root.contains(document.activeElement) || hasFocusChoice(root)) {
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
      if (hasFocusChoice(root) && !hasVisibleEscapeOverlay(root, true)) {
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
