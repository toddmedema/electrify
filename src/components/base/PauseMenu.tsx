import type { KeyboardEvent, MouseEvent, PointerEvent, ReactNode } from "react";
import { useTheme } from "@mui/material/styles";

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

/** The small animated wordmark above every mode's actions. An <img> can't read the page's
 * custom properties, so dark mode swaps in the logo's dark twin. The trace reuses the
 * home screen's energy pulse, and prefers-reduced-motion already stills it there. */
function PauseMenuLogo() {
  const dark = useTheme().palette.mode === "dark";
  return (
    <div className="pauseMenuLogo" aria-hidden="true">
      <img
        className="pauseMenuWordmark"
        src={dark ? "images/logo-dark.svg" : "images/logo.svg"}
        alt=""
        width="120"
        height="28"
      />
      <svg
        className="homeEnergyTrace"
        viewBox="0 0 300 70"
        aria-hidden="true"
        focusable="false"
      >
        <path
          className="homeEnergyPulse"
          d="M57.7873 5.39465C57.7873 5.39465 85.2179 11.978 107.162 11.978C129.107 11.978 150.32 8.22915 150.32 8.22915"
          pathLength="100"
        />
      </svg>
    </div>
  );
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
      <PauseMenuLogo />
      {children}
    </div>
  );
}
