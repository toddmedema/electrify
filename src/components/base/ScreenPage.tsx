import * as React from "react";
import ScreenHeader from "./ScreenHeader";
import { revealControl } from "./RevealControl";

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
    if (
      !controllerEntry ||
      !document.documentElement.hasAttribute("data-controller-input")
    )
      return;
    if (page.current?.contains(document.activeElement)) return;
    const control = page.current?.querySelector<HTMLElement>(controllerEntry);
    if (!control) return;
    control.focus({ preventScroll: true });
    revealControl(control);
  }, [controllerEntry]);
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
