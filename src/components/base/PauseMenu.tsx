import type { KeyboardEvent, MouseEvent, PointerEvent, ReactNode } from "react";

/** Move focus between the menu's real buttons. Unmodified arrows only, so Enter stays with
 * the button and Escape can close the dialog. */
function movePauseMenuFocus(event: KeyboardEvent<HTMLElement>) {
  if (
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)
  )
    return;
  const buttons = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>("button"),
  );
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const step = /Up|Left/.test(event.key) ? -1 : 1;
  event.preventDefault();
  event.stopPropagation();
  buttons[(index + step + buttons.length) % buttons.length]?.focus();
}

/** The shared center pause menu: a vertical list as wide as its widest action and only as
 * tall as the actions this mode offers. */
export function PauseMenuList({
  children,
  onActivate,
}: {
  children: ReactNode;
  /** Close after an action. The button's own click runs first. */
  onActivate?: () => void;
}) {
  const activate = (event: MouseEvent<HTMLElement>) => {
    if (!onActivate) return;
    const button = (event.target as HTMLElement).closest("button");
    if (button && event.currentTarget.contains(button)) onActivate();
  };
  const followPointer = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType === "mouse")
      (event.target as HTMLElement).closest("button")?.focus();
  };
  return (
    <div
      className="pauseMenu keyboardMenu"
      onKeyDown={movePauseMenuFocus}
      onClick={activate}
      onPointerMove={followPointer}
    >
      {children}
    </div>
  );
}
