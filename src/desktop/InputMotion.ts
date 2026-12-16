import { rememberControllerScroll } from "../components/base/GameToolMemory";
import type { DesktopStickPosition } from "../Desktop";
import type { InputDirection } from "./InputNavigation";

const FIRST_REPEAT_MS = 500;
const FOCUS_REPEAT_MS = 120;

export function stickDirection(
  stick?: DesktopStickPosition,
): InputDirection | undefined {
  if (!stick || Math.max(Math.abs(stick.x), Math.abs(stick.y)) < 0.45)
    return undefined;
  if (Math.abs(stick.x) >= Math.abs(stick.y))
    return stick.x < 0 ? "left" : "right";
  return stick.y < 0 ? "up" : "down";
}

/** One immediate step, then at most one repeat per sample. A changed target starts a new hold. */
export function inputRepeater<T>(
  interval: (heldMs: number) => number = () => FOCUS_REPEAT_MS,
) {
  let value: T | undefined;
  let target: HTMLElement | undefined;
  let started = 0;
  let due = 0;
  return (next?: T, nextTarget?: HTMLElement): boolean => {
    const changed = value !== next || target !== nextTarget;
    value = next;
    target = nextTarget;
    if (next === undefined) return false;
    const now = performance.now();
    if (changed) {
      started = now;
      due = now + FIRST_REPEAT_MS;
    } else {
      if (now < due) return false;
      const every = interval(now - started);
      // Keep the average cadence at 30 Hz without catching up after a dropped sample.
      due = Math.max(now, due + every);
    }
    return true;
  };
}

/** Ramp from 10 to 20 ticks per second during the second after the initial delay. */
export const sizeRepeatInterval = (heldMs: number) =>
  100 - Math.min(1, Math.max(0, (heldMs - FIRST_REPEAT_MS) / 1000)) * 50;

function canScroll(element: HTMLElement) {
  return (
    element.scrollHeight > element.clientHeight &&
    /^(auto|scroll)$/.test(getComputedStyle(element).overflowY)
  );
}

export function scrollControllerPane(pane: HTMLElement, y: number) {
  if (!y) return;
  const body = pane.querySelector<HTMLElement>(".gameToolBody") ?? pane;
  const scrollables = [body, ...body.querySelectorAll<HTMLElement>("*")].filter(
    canScroll,
  );
  const scroller =
    scrollables.findLast((element) =>
      element.contains(document.activeElement),
    ) ??
    scrollables[0] ??
    // Short Build layouts scroll the panel instead of its body or catalogue.
    (body !== pane && canScroll(pane) ? pane : undefined);
  if (!scroller) return;
  scroller.scrollTop += y * 24;
  rememberControllerScroll(scroller);
  return scroller;
}
