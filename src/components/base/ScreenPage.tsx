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
  React.useImperativeHandle(ref, () => page.current!, []);
  React.useLayoutEffect(() => {
    if (!document.documentElement.hasAttribute("data-controller-input")) return;
    // Options and saves can arrive after the screen mounts. Leave focus alone
    // once the player has reached a control on this screen.
    if (
      page.current?.contains(document.activeElement) ||
      hasVisibleEscapeOverlay(page.current ?? undefined, true)
    )
      return;
    const control =
      primaryAction(page.current) ??
      (controllerEntry
        ? primaryAction(page.current, controllerEntry)
        : undefined);
    if (!control) return;
    control.focus({ preventScroll: true });
    revealControl(control);
  });
  return (
    <div
      {...pageProps}
      ref={page}
      className={("screenPage flexContainer " + className).trim()}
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
