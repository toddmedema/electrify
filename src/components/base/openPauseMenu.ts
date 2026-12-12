import { hasVisibleEscapeOverlay } from "./VisibleEscapeOverlay";

const TYPING =
  'input:not([type="button"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="submit"]):not([type="reset"]):not([type="file"]):not([type="color"]):not([type="image"]), textarea, select, [contenteditable="true"], [role="combobox"]';

/** Open the in-game pause menu from Escape when no selection, field, or overlay already owns it.
 * A visible menu trigger is the signal that this screen has one; tutorials hide that trigger. */
export function openPauseMenuFromEscape(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.repeat) return false;
  const target = event.target;
  if (target instanceof Element && target.closest(TYPING)) return false;
  if (hasVisibleEscapeOverlay()) return false;
  const button = document.querySelector<HTMLButtonElement>(
    ".base_main:not([inert]) .gameMenuButton",
  );
  if (
    !button ||
    button.disabled ||
    button.closest('[hidden], [inert], [aria-hidden="true"]') ||
    !button.getClientRects().length ||
    getComputedStyle(button).visibility === "hidden" ||
    getComputedStyle(button).display === "none"
  )
    return false;
  event.preventDefault();
  button.click();
  return true;
}
