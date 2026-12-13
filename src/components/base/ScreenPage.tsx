import * as React from "react";
import ScreenHeader from "./ScreenHeader";
import { revealControl } from "./RevealControl";
import { hasVisibleEscapeOverlay } from "./VisibleEscapeOverlay";
import { primaryAction } from "./dialogFocus";

type Props = React.ComponentProps<typeof ScreenHeader> &
  Omit<React.HTMLAttributes<HTMLDivElement>, "title"> & {
    /** Initial control for a player arriving with a controller. */
    controllerEntry?: string;
  };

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
  // Set once focus has been on this screen. A later render must not pull the player
  // back from a notice or other control outside it.
  const reached = React.useRef(false);
  React.useImperativeHandle(ref, () => page.current!, []);
  React.useLayoutEffect(() => {
    // Options and saves can arrive after the screen mounts, so this looks again on
    // each render until focus gets here.
    if (
      reached.current ||
      !document.documentElement.hasAttribute("data-controller-input") ||
      hasVisibleEscapeOverlay(page.current ?? undefined, true)
    )
      return;
    if (!page.current?.contains(document.activeElement)) {
      const control =
        primaryAction(page.current) ??
        (controllerEntry
          ? primaryAction(page.current, controllerEntry)
          : undefined);
      if (!control) return;
      control.focus({ preventScroll: true });
      revealControl(control);
    }
    reached.current = true;
  });
  return (
    <div
      {...pageProps}
      ref={page}
      className={("screenPage flexContainer " + className).trim()}
      onFocus={(event) => {
        reached.current = true;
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
