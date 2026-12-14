import { FocusEvent, KeyboardEvent, useLayoutEffect, useRef } from "react";
import { CARD_TRANSITION_ANIMATION_MS } from "../../Constants";
import { isControllerKey } from "../../desktop/InputNavigation";
import { controllerReplacesPointer } from "../../desktop/InputPresentation";
import { revealControl } from "./RevealControl";
import {
  focusInitialMenuControl,
  isInitialMenuFocus,
} from "../../InitialMenuFocus";

const selector = "button,a[href],input,select,textarea,[role=button]";
const popup = "[role=dialog],[role=menu],[role=listbox]";
const unavailable = "[hidden],[inert],[aria-hidden=true]";
function controls(
  root: Element,
  includeSelectedToggles = false,
): HTMLElement[] {
  return [
    root as HTMLElement,
    ...Array.from(root.querySelectorAll<HTMLElement>(selector)),
  ].filter(
    (element) =>
      element.matches(selector) &&
      // A toggle group can give its tab stop to a different option than the saved choice.
      (element.tabIndex >= 0 ||
        (includeSelectedToggles &&
          element.matches('button[aria-pressed="true"]') &&
          element.closest('[role="group"]'))) &&
      !element.matches(":disabled,[aria-disabled=true]") &&
      !element.closest(unavailable) &&
      !!element.getClientRects().length &&
      getComputedStyle(element).visibility !== "hidden",
  );
}
const preferred = (items: HTMLElement[]) =>
  items.find((item) => item.matches("[aria-pressed=true]")) || items[0];
const homeAction = (items: HTMLElement[]) =>
  items.find((item) => item.hasAttribute("data-main-action")) || items[0];
function focus(element?: HTMLElement, initial = false) {
  if (!element) return;
  if (initial) focusInitialMenuControl(element);
  else element.focus({ preventScroll: true });
  revealControl(element);
}

/** Returning to a menu must not undo navigation begun during the card transition. */
export function restoreMenuFocus(returnSelector: string): void {
  const cancelOnInput = (event: Event) => {
    const control =
      event.target instanceof Element ? event.target.closest(selector) : null;
    if (
      control &&
      !control.closest(unavailable) &&
      !control.matches(":disabled,[aria-disabled=true]")
    )
      cancel();
  };
  const cancel = () => {
    window.clearTimeout(timer);
    document.removeEventListener("keydown", cancelOnInput, true);
    document.removeEventListener("pointerdown", cancelOnInput, true);
  };
  const timer = window.setTimeout(() => {
    cancel();
    const trigger = document.querySelector<HTMLElement>(returnSelector);
    const home = trigger?.closest("#menuCard");
    // Home always starts at the top. Its own menu hook may already have focused that
    // action (or the player may have moved on), so never overwrite focus within it.
    if (home?.contains(document.activeElement)) return;
    // The workspace restores the control and scroll position inside its previous tool.
    if (document.activeElement?.closest("[data-game-tool],.gameMapStage"))
      return;
    const target = home
      ? home.querySelector<HTMLElement>("[data-main-action]")
      : trigger;
    if (
      target &&
      !target.closest(unavailable) &&
      !Array.from(document.querySelectorAll(popup)).some(
        (surface) => !surface.closest(unavailable),
      )
    )
      focus(target);
  }, CARD_TRANSITION_ANIMATION_MS + 50);
  // Early keys can land on the body while the menu is still entering.
  // Controller navigation emits the same keyboard events as physical keys.
  document.addEventListener("keydown", cancelOnInput, true);
  document.addEventListener("pointerdown", cancelOnInput, true);
}

/** Real focus is the selection, shared with pointer and native Tab navigation. */
export function useMenuKeys(settings = false, onBack?: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  // 0: entering, 1: initial focus, 2: the player has moved focus.
  const interaction = useRef(0);
  const rows = () =>
    !ref.current
      ? []
      : settings
        ? Array.from(
            ref.current.querySelectorAll(
              ".settingsRow,.settingsKeyboardRow,.MuiAccordionSummary-root",
            ),
          )
            .map((row) => controls(row, true))
            .filter((items) => items.length)
        : [controls(ref.current)];
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (
      !document.querySelector(popup) &&
      (active === document.body ||
        !interaction.current ||
        (interaction.current === 1 && ref.current?.contains(active)))
    ) {
      const items = rows()[0] || [];
      const primary =
        document.documentElement.dataset.controllerInput === "true"
          ? items.find((item) => item.hasAttribute("data-dialog-primary"))
          : undefined;
      focus(
        ref.current?.id === "menuCard"
          ? homeAction(items)
          : (primary ?? preferred(items)),
        true,
      );
    }
    if (!interaction.current) interaction.current = 1;
  });

  useLayoutEffect(() => {
    const root = ref.current;
    if (root?.id !== "menuCard") return;
    let frame = 0;
    const recover = () => {
      const active = document.activeElement;
      if (
        document.visibilityState !== "hidden" &&
        !root.closest(unavailable) &&
        !document.querySelector(popup) &&
        (active === document.body || active === document.documentElement)
      )
        focus(homeAction(controls(root)));
    };
    // Let a click finish transferring focus before deciding that selection was lost.
    const scheduleRecovery = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(recover);
    };
    root.addEventListener("focusout", scheduleRecovery);
    window.addEventListener("focus", recover);
    document.addEventListener("visibilitychange", recover);
    // A child can remove its selected action without rerendering the home menu
    // (for example, Install app disappearing after installation).
    const observer = new MutationObserver(scheduleRecovery);
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      root.removeEventListener("focusout", scheduleRecovery);
      window.removeEventListener("focus", recover);
      document.removeEventListener("visibilitychange", recover);
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !ref.current?.contains(target) ||
      document.querySelector(popup)
    )
      return;
    if (event.repeat && (event.key === "Enter" || event.key === "Escape")) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    interaction.current = 2;
    const native = target.matches(
      "select,textarea,[contenteditable=true],[role=combobox],input:not([type=checkbox])",
    );
    if (event.key === "Escape" && onBack) {
      event.stopPropagation();
      event.preventDefault();
      onBack();
    } else if (
      event.key === "Enter" &&
      target.matches("input[type=checkbox]")
    ) {
      event.preventDefault();
      target.click();
    } else if (!native && event.key.startsWith("Arrow")) {
      if (
        ref.current.id !== "menuCard" &&
        (isControllerKey(event.nativeEvent) ||
          (controllerReplacesPointer() &&
            document.documentElement.dataset.controllerInput === "true"))
      )
        return;

      const groups = rows();
      const row = groups.findIndex((items) => items.includes(target));
      if (row < 0) return;
      const step = /Up|Left/.test(event.key) ? -1 : 1;
      const vertical = /Up|Down/.test(event.key);
      const items = groups[row];
      const index = items.indexOf(target) + step;
      const next =
        settings && vertical
          ? preferred(
              groups[Math.max(0, Math.min(groups.length - 1, row + step))],
            )
          : items[
              settings
                ? Math.max(0, Math.min(items.length - 1, index))
                : (index + items.length) % items.length
            ];
      event.preventDefault();
      event.stopPropagation();
      focus(next);
    }
  };
  return {
    ref,
    onKeyDown,
    onFocusCapture: (event: FocusEvent) => {
      if (interaction.current && !isInitialMenuFocus(event.target))
        interaction.current = 2;
    },
  };
}
