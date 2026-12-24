import * as React from "react";
import { revealControl } from "./RevealControl";

// View preferences belong to this workspace, not to saves or simulation state.
// Unmounted tools release workers and decision pauses without losing their place.
export const GameToolMemoryContext = React.createContext<
  Map<string, unknown> | undefined
>(undefined);

export function useToolState<T>(
  key: string | undefined,
  initial: T | (() => T),
) {
  const memory = React.useContext(GameToolMemoryContext);
  const state = React.useState<T>(() =>
    key && memory?.has(key)
      ? (memory.get(key) as T)
      : typeof initial === "function"
        ? (initial as () => T)()
        : initial,
  );
  const [value] = state;
  React.useLayoutEffect(() => {
    if (key) memory?.set(key, value);
  }, [key, memory, value]);
  return state;
}

type SizeListener = (sliderChanged: boolean) => void;
type ExactSizes = Record<string, number>;
const noSizes: ExactSizes = {};

type GeneratorTool = "project.generators" | "generators";
export function generatorSizeKey(tool: GeneratorTool, term?: number) {
  return term === undefined ? tool : (`${tool}.term${term}` as const);
}

// The rail and Build can both be mounted. A slider change replaces technology
// shortcuts across sites, but a site maximum only affects its own quote.
export function useBuildSize(
  category: ReturnType<typeof generatorSizeKey> | "project.storage" | "storage",
  initial: number | (() => number),
  site?: string,
  clearLocalShortcut?: () => void,
) {
  const workspace = React.useContext(GameToolMemoryContext);
  const [local] = React.useState(() => new Map<string, unknown>());
  const memory = workspace ?? local;
  const key = category + ".size";
  const fallback =
    (memory.get(key) as number | undefined) ??
    (typeof initial === "function" ? initial() : initial);
  const overrides = category + ".exactSizes";
  const exactKey = site === undefined ? overrides : overrides + "." + site;
  const read = () => (memory.get(key) as number | undefined) ?? fallback;
  const readSizes = () =>
    (memory.get(exactKey) as ExactSizes | undefined) ?? noSizes;
  const subscribe = React.useCallback(
    (notify: SizeListener) => {
      const id = key + ".listeners";
      const listeners =
        (memory.get(id) as Set<SizeListener> | undefined) ??
        new Set<SizeListener>();
      memory.set(id, listeners);
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    [memory, key],
  );
  // Per-opening shortcuts live outside the remembered site sizes.
  React.useLayoutEffect(() => {
    if (!clearLocalShortcut) return;
    return subscribe((sliderChanged) => {
      if (sliderChanged) clearLocalShortcut();
    });
  }, [subscribe, clearLocalShortcut]);
  const notify = React.useCallback(
    (sliderChanged: boolean) => {
      const listeners = memory.get(key + ".listeners") as
        Set<SizeListener> | undefined;
      listeners?.forEach((listener) => listener(sliderChanged));
    },
    [memory, key],
  );
  // Remember the first committed default without treating it as slider input.
  React.useLayoutEffect(() => {
    if (!memory.has(key)) memory.set(key, fallback);
  }, [memory, key, fallback]);
  const tick = React.useSyncExternalStore(subscribe, read);
  const sizes = React.useSyncExternalStore(subscribe, readSizes);
  const change = React.useCallback(
    (next: React.SetStateAction<number>) => {
      const current = (memory.get(key) as number | undefined) ?? fallback;
      const value = typeof next === "function" ? next(current) : next;
      // Home or a wheel step at the limit still replaces an exact shortcut.
      memory.set(key, value);
      for (const name of memory.keys()) {
        if (name.startsWith(overrides)) memory.delete(name);
      }
      notify(true);
    },
    [memory, key, overrides, fallback, notify],
  );
  const changeSizes = (
    next: React.SetStateAction<ExactSizes>,
    newTick?: number,
  ) => {
    if (newTick !== undefined) memory.set(key, newTick);
    memory.set(exactKey, typeof next === "function" ? next(readSizes()) : next);
    notify(false);
  };
  return [tick, change, sizes, changeSizes] as const;
}

// About two seconds at 60fps: long enough for a sheet to lay out and a forecast to arrive.
const RESTORE_FRAMES = 120;
const CANCEL_SCROLL_RESTORE = "electrify:cancel-scroll-restoration";
const scrollIntents = ["wheel", "touchstart", CANCEL_SCROLL_RESTORE] as const;
interface RememberedPane {
  remember: () => void;
  // Still waiting to grow tall enough for its remembered position.
  restoring: () => boolean;
}
const rememberedPanes = new WeakMap<HTMLElement, RememberedPane>();

// A controller can switch tools before the browser delivers a scroll event.
export function rememberControllerScroll(element: HTMLElement) {
  const pane = rememberedPanes.get(element);
  if (!pane) return;
  cancelRememberedScrollOnPath(element);
  pane.remember();
}

/** Explicit navigation wins on every remembered scroll surface enclosing its target. */
export function cancelRememberedScrollOnPath(target: HTMLElement) {
  target.dispatchEvent(new Event(CANCEL_SCROLL_RESTORE, { bubbles: true }));
}

/**
 * Keeps an element's scroll position in the workspace memory, so a tool closed and reopened (or
 * moved between a sheet and a floating window) comes back where the player left it. A pane that
 * mounts before its sheet is laid out, or first renders a placeholder, restores once it is tall
 * enough to hold the position, unless the player starts scrolling first.
 */
export function useRememberedScroll(
  ref: React.RefObject<HTMLElement | null>,
  key: string,
) {
  const shared = React.useContext(GameToolMemoryContext);
  const local = React.useRef(new Map<string, unknown>());
  const memory = shared ?? local.current;
  const tracked = React.useRef<{ element: HTMLElement; key: string }>();
  const pending = React.useRef<number>();
  const frame = React.useRef<number>();
  const cancelRestoration = React.useCallback(() => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
    pending.current = undefined;
  }, []);
  React.useEffect(
    () => () => {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      frame.current = undefined;
    },
    [],
  );
  // Runs after every render: the scroll element can be swapped out, and content can grow.
  React.useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (tracked.current?.element !== element || tracked.current.key !== key) {
      tracked.current = { element, key };
      pending.current = (memory.get(key) as number | undefined) ?? 0;
    }
    const restore = (attempt: number) => {
      frame.current = undefined;
      const target = pending.current;
      if (target === undefined || tracked.current?.element !== element) return;
      // A browser clamps the position to what the content can hold so far; keep trying.
      element.scrollTop = target;
      if (Math.abs(element.scrollTop - target) < 1) {
        pending.current = undefined;
      } else if (attempt < RESTORE_FRAMES) {
        frame.current = requestAnimationFrame(() => restore(attempt + 1));
      }
    };
    if (frame.current === undefined) restore(0);
  });
  React.useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    // While a restore is pending, clamped positions are ours, not the player's.
    const remember = () => {
      if (pending.current === undefined) memory.set(key, element.scrollTop);
    };
    rememberedPanes.set(element, {
      remember: () => {
        cancelRestoration();
        remember();
      },
      restoring: () => pending.current !== undefined,
    });
    const intents = [...scrollIntents, "pointerdown", "keydown"] as const;
    intents.forEach((type) =>
      element.addEventListener(type, cancelRestoration, { passive: true }),
    );
    element.addEventListener("scroll", remember);
    // Scroll events are asynchronous. A tab or dock button outside the list
    // can unmount it before the latest event arrives.
    const document = element.ownerDocument;
    document.addEventListener("click", remember, true);
    return () => {
      rememberedPanes.delete(element);
      intents.forEach((type) =>
        element.removeEventListener(type, cancelRestoration),
      );
      element.removeEventListener("scroll", remember);
      document.removeEventListener("click", remember, true);
    };
  });
}

export function useToolScroll<T extends HTMLElement>(key: string) {
  const ref = React.useRef<T>(null);
  useRememberedScroll(ref, key);
  return ref;
}

/**
 * The same memory for a class component or an element that already has a ref. Render it after
 * the scroll element (not inside it), so the element's ref is attached when this restores.
 */
export function ToolScrollMemory(props: {
  scrollRef: React.RefObject<HTMLElement | null>;
  id: string;
}): null {
  useRememberedScroll(props.scrollRef, props.id);
  return null;
}

interface FocusMemory {
  element: HTMLElement;
  id: string;
  label: string | null;
  text: string;
  tag: string;
}

export function rememberedToolFocus(
  memory: Map<string, unknown>,
  tool: string,
) {
  return memory.get(`focus.${tool}`) as FocusMemory | undefined;
}

function onToolInput(keyboard: () => void, pointer: () => void) {
  document.addEventListener("keydown", keyboard, true);
  document.addEventListener("pointerdown", pointer, true);
  return () => {
    document.removeEventListener("keydown", keyboard, true);
    document.removeEventListener("pointerdown", pointer, true);
  };
}

/** Track intent for the memory owner's lifetime, including while Settings replaces the workspace. */
export function rememberToolInput(memory: () => Map<string, unknown>) {
  return onToolInput(
    () => memory().set("focus.keyboard", true),
    () => memory().set("focus.keyboard", false),
  );
}

/** Focus shares the workspace lifetime and scroll memory; no DOM nodes enter a game save. */
export function useToolFocusMemory(
  ref: React.RefObject<HTMLElement | null>,
  memory: Map<string, unknown>,
  active: string,
) {
  React.useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const remember = (event: FocusEvent) => {
      const element = event.target;
      if (
        !(element instanceof HTMLElement) ||
        element.matches("h1,h2,h3,h4,h5,h6")
      )
        return;
      const pane = element.closest<HTMLElement>(
        "[data-game-tool],.gameMapStage",
      );
      if (!pane) return;
      const key = pane.dataset.gameTool ?? "map";
      memory.set(`focus.${key}`, {
        element,
        id: element.id,
        label: element.getAttribute("aria-label"),
        text: element.textContent ?? "",
        tag: element.tagName,
      } satisfies FocusMemory);
    };
    root.addEventListener("focusin", remember);
    return () => {
      root.removeEventListener("focusin", remember);
    };
  }, [memory, ref]);
  React.useEffect(() => {
    if (
      document.documentElement.dataset.controllerInput !== "true" &&
      !memory.get("focus.keyboard")
    )
      return;
    const saved = rememberedToolFocus(memory, active);
    const selector =
      active === "map" ? ".gameMapStage" : `[data-game-tool="${active}"]`;
    if (!saved && active !== "map") return;
    let frame: number | undefined;
    let cancelled = false;
    const cancel = () => {
      cancelled = true;
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
    const restore = (attempt: number) => {
      if (cancelled) return;
      const focused = document.activeElement;
      // Closing a tool, chart shortcuts and native focus restoration choose explicit destinations.
      // Only replace an unfocused document or the workspace's initial tool heading. The map
      // stage has no tool heading of its own: a heading focused over it belongs to a window
      // that took focus on purpose, such as Build.
      if (
        focused instanceof HTMLElement &&
        focused !== document.body &&
        (active === "map" || !focused.matches("h1,h2,h3,h4,h5,h6")) &&
        !focused.closest("[hidden],[inert],[aria-hidden=true]")
      )
        return;
      const root = ref.current?.querySelector<HTMLElement>(selector);
      const target =
        root && !root.hidden
          ? !saved
            ? root.querySelector<HTMLElement>(
                "button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,a[href],[tabindex='0']",
              )
            : root.contains(saved.element)
              ? saved.element
              : Array.from(
                  root.querySelectorAll<HTMLElement>(
                    "button,input,select,textarea,summary,a[href],[tabindex]",
                  ),
                ).find((element) =>
                  saved.id
                    ? element.id === saved.id
                    : saved.label
                      ? element.getAttribute("aria-label") === saved.label
                      : element.tagName === saved.tag &&
                        element.textContent === saved.text,
                )
          : undefined;
      if (
        target &&
        !target.matches(":disabled,[aria-disabled=true]") &&
        !target.closest("[hidden],[inert],[aria-hidden=true]") &&
        getComputedStyle(target).visibility !== "hidden"
      ) {
        // A pane still short of its saved position reads as scrolled less than it will be,
        // and revealing the control now would later drag the player back up to it.
        for (let pane = target.parentElement; pane; pane = pane.parentElement) {
          if (
            attempt < RESTORE_FRAMES &&
            rememberedPanes.get(pane)?.restoring()
          ) {
            frame = requestAnimationFrame(() => restore(attempt + 1));
            return;
          }
        }
        // Scrolling independently of focus (right stick, wheel or touch) can leave
        // the last control outside the saved view. Keep focus on the heading then.
        const bounds = target.getBoundingClientRect();
        const style = getComputedStyle(target);
        const marginTop = parseFloat(style.scrollMarginTop) || 0;
        const marginBottom = parseFloat(style.scrollMarginBottom) || 0;
        for (let pane = target.parentElement; pane; pane = pane.parentElement) {
          if (!rememberedPanes.has(pane) || !pane.scrollTop) continue;
          const top = pane.getBoundingClientRect().top + pane.clientTop;
          if (
            bounds.top - marginTop < top ||
            bounds.bottom + marginBottom > top + pane.clientHeight
          )
            return;
        }
        target.focus({ preventScroll: true });
        revealControl(target);
      } else if (attempt < RESTORE_FRAMES)
        frame = requestAnimationFrame(() => restore(attempt + 1));
    };
    frame = requestAnimationFrame(() => restore(0));
    const stopInput = onToolInput(cancel, cancel);
    // Only explicit input in this tool cancels its retry. A scroll event can
    // also come from restoring the pane itself as its charts grow.
    const workspace = ref.current;
    const cancelOnScrollIntent = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(selector))
        cancel();
    };
    scrollIntents.forEach((type) =>
      workspace?.addEventListener(type, cancelOnScrollIntent, {
        capture: true,
        passive: true,
      }),
    );
    return () => {
      scrollIntents.forEach((type) =>
        workspace?.removeEventListener(type, cancelOnScrollIntent, true),
      );
      cancel();
      stopInput();
    };
  }, [active, memory, ref]);
}
