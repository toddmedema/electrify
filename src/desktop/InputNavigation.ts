import { focusInitialDialogAction } from "../components/base/dialogFocus";
import { revealControl } from "../components/base/RevealControl";

export type InputDirection = "up" | "down" | "left" | "right";

const controlSelector =
  "button,a[href],input,select,textarea,summary,[role=button],[tabindex]";
const popupSelector = "[role=dialog],[role=menu],[role=listbox]";
const secondaryControl = "[data-controller-secondary]";
const buildRowSelector =
  ".constructionTabs,.constructionControls,.buildOptionHeaderActions,.buildOptionMetrics,.buildOptionFooter";
const buildRowEntry =
  ".constructionSortButton,.constructionSortSelect [role=combobox],.buy-button,.buildOptionOutput,[data-build-compare]";
const keyCodes: Record<string, number> = {
  Enter: 13,
  Escape: 27,
  " ": 32,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
};

export function isVisibleInputElement(element: HTMLElement): boolean {
  // Native closed disclosures retain geometry for content-visibility layout, but cannot take focus.
  for (
    let details = element.closest("details:not([open])");
    details;
    details = details.parentElement?.closest("details:not([open])") ?? null
  ) {
    if (!details.querySelector(":scope > summary")?.contains(element))
      return false;
  }
  return (
    !element.closest("[hidden],[inert],[aria-hidden=true]") &&
    !!element.getClientRects().length &&
    getComputedStyle(element).visibility !== "hidden"
  );
}

function activePopup(popup: HTMLElement): boolean {
  if (!isVisibleInputElement(popup)) return false;
  // Scenario choices and project site selection share input with the workspace.
  if (popup.getAttribute("aria-modal") === "false") return false;
  if (!popup.matches('[role="listbox"].MuiMenu-list')) return true;
  // MUI Select restores focus and removes aria-controls when closing, while its listbox
  // can remain visible during the exit transition.
  return Array.from(
    document.querySelectorAll(
      '[role="combobox"][aria-expanded="true"][aria-controls]',
    ),
  ).some((owner) => owner.getAttribute("aria-controls") === popup.id);
}

/** The top popup owns input even when it has no available actions. */
export function inputScope(): HTMLElement {
  const popups = Array.from(
    document.querySelectorAll<HTMLElement>(popupSelector),
  ).filter(activePopup);
  if (popups.length) return popups[popups.length - 1];
  const screens = Array.from(
    document.querySelectorAll<HTMLElement>(".base_main:not([inert])"),
  ).filter(isVisibleInputElement);
  const screen = screens[screens.length - 1];
  const container = screen?.closest<HTMLElement>(".app_container");
  const tutorial = container?.querySelector<HTMLElement>(".tutorialHud");
  // Shared controller help and tutorial actions are siblings of the current screen.
  // Popups above still own input, and inert outgoing screens stay unavailable.
  const frame = screen?.closest<HTMLElement>(".appFrame");
  if (frame) return frame;
  return tutorial && isVisibleInputElement(tutorial)
    ? container!
    : (screen ?? document.body);
}

export function visibleControls(
  root: HTMLElement,
  { tabStopsOnly = true } = {},
): HTMLElement[] {
  return [
    root,
    ...Array.from(root.querySelectorAll<HTMLElement>(controlSelector)),
  ].filter(
    (element) =>
      element.matches(controlSelector) &&
      (!tabStopsOnly || element.tabIndex >= 0) &&
      !element.matches(":disabled,[aria-disabled=true]") &&
      isVisibleInputElement(element),
  );
}

function actionTarget(scope: HTMLElement): HTMLElement {
  const active = document.activeElement;
  if (active instanceof HTMLElement && isVisibleInputElement(active)) {
    if (scope.contains(active)) return active;
    // Autocomplete keeps real focus in its input while its listbox is portaled.
    const owned = `${active.getAttribute("aria-controls") ?? ""} ${active.getAttribute("aria-owns") ?? ""}`;
    if (scope.id && owned.split(/\s+/).includes(scope.id)) return active;
  }
  return scope;
}

// Hints describe the last device, not the origin of an individual key.
const controllerKeys = new WeakSet<KeyboardEvent>();
export function isControllerKey(event: KeyboardEvent): boolean {
  return controllerKeys.has(event);
}

function key(
  target: HTMLElement,
  value: string,
  defaultAction?: () => void,
): KeyboardEvent {
  // The reorder library uses the legacy numeric key fields, as real keyboard events do.
  const keyCode = keyCodes[value] ?? 0;
  const options = {
    key: value,
    code: value === " " ? "Space" : value,
    keyCode,
    which: keyCode,
    bubbles: true,
    cancelable: true,
  };
  const event = new KeyboardEvent("keydown", options);
  const release = new KeyboardEvent("keyup", options);
  controllerKeys.add(event);
  controllerKeys.add(release);
  target.dispatchEvent(event);
  // Sliders commit their current value on keyup, after the browser default.
  if (!event.defaultPrevented) defaultAction?.();
  target.dispatchEvent(release);
  return event;
}

function focus(element: HTMLElement) {
  element.focus({ preventScroll: true });
  revealControl(element);
}

function changeValue(
  element: HTMLInputElement | HTMLSelectElement,
  value: string,
) {
  if (element.value === value) return;
  // Bypass React's value tracker so its normal onChange receives the native update.
  const prototype =
    element instanceof HTMLInputElement
      ? HTMLInputElement.prototype
      : HTMLSelectElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(
    element,
    value,
  );
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

export function adjustInputRange(element: HTMLInputElement, step: number) {
  key(element, step > 0 ? "ArrowRight" : "ArrowLeft", () => {
    const min = Number(element.min || 0);
    const max = Number(element.max || 100);
    const increment = element.step === "any" ? 1 : Number(element.step || 1);
    changeValue(
      element,
      String(
        Math.max(min, Math.min(max, Number(element.value) + step * increment)),
      ),
    );
  });
}

/** Follow rendered rows, keeping a scrolling list together before leaving for fixed chrome. */
function spatialDestination(
  target: HTMLElement,
  controls: HTMLElement[],
  direction: InputDirection,
): HTMLElement | undefined {
  const from = target.getBoundingClientRect();
  if (!from.width || !from.height) return undefined;
  const vertical = direction === "up" || direction === "down";
  const forward = direction === "down" || direction === "right" ? 1 : -1;
  const scrollParent = (element: HTMLElement): HTMLElement | undefined => {
    for (
      let parent = element.parentElement;
      parent;
      parent = parent.parentElement
    ) {
      if (
        /(auto|scroll)/.test(getComputedStyle(parent).overflowY) &&
        parent.scrollHeight > parent.clientHeight
      )
        return parent;
    }
    return undefined;
  };
  const scrolling = vertical ? scrollParent(target) : undefined;
  const pane = target.closest("[data-game-tool],.gameMapStage");
  const locationMap =
    direction === "up"
      ? target.closest(".worldMapControls")?.closest(".worldMap")
      : null;
  const cx = (from.left + from.right) / 2;
  const cy = (from.top + from.bottom) / 2;
  const leavingLayerLesson =
    direction === "up" &&
    target.matches(".territoryMapLayerToggle") &&
    controls.some((control) => control.closest(".tutorialHud"));
  const candidates = controls.flatMap((element) => {
    if (element === target) return [];
    // Back exits a location marker to the zoom controls. Up must let the
    // player continue to the setup fields above the map.
    if (locationMap?.contains(element) && element.matches(".worldMapMarker"))
      return [];
    // Back from aiming lands on Map layers. During its lesson, let Up reach
    // the tutorial card above the map instead of immediately re-entering aim.
    if (leavingLayerLesson && element.matches(".territoryTileTarget"))
      return [];
    // Up/Down follows this pane to its boundary; Left/Right crosses columns.
    const otherPane = element.closest("[data-game-tool],.gameMapStage");
    if (vertical && pane && otherPane && pane !== otherPane) return [];
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) return [];
    const ex = (rect.left + rect.right) / 2;
    const ey = (rect.top + rect.bottom) / 2;
    // A map tile under the tutorial card, a toolbar or the viewport edge can't be seen,
    // so a direction must not move into it from outside.
    if (element.matches("[data-map-target]") && document.elementFromPoint) {
      const top = document.elementFromPoint(ex, ey);
      if (!top || !element.contains(top)) return [];
    }
    const dx = ex - cx;
    const dy = ey - cy;
    const advance = (vertical ? dy : dx) * forward;
    if (advance <= 2) return [];
    const overlap = vertical
      ? Math.min(from.right, rect.right) - Math.max(from.left, rect.left)
      : Math.min(from.bottom, rect.bottom) - Math.max(from.top, rect.top);
    // Horizontal navigation follows the current row; Down/Up leaves that row.
    if (!vertical && overlap <= 0) return [];
    // Overlapping rows are aligned even when one spans the entire settings pane.
    // Its distant center must not make a wide disclosure lose to a later narrow control.
    const cross = Math.max(0, -overlap);
    return [
      {
        element,
        advance,
        rowGap: vertical
          ? Math.max(
              0,
              forward > 0 ? rect.top - from.bottom : from.top - rect.bottom,
            )
          : 0,
        cross,
        aligned: overlap > 0,
        // A tutorial prompt beside a tool can sit between two rows in its
        // scroll area. Keep those actions in the route through the tool.
        sameScroll:
          !!scrolling &&
          (scrollParent(element) === scrolling ||
            (!!pane && !!element.closest(".tutorialHud"))),
      },
    ];
  });
  candidates.sort(
    (a, b) =>
      Number(b.sameScroll) - Number(a.sameScroll) ||
      // Follow intervening rows before aligning columns. Otherwise a right-hand
      // clock row can be skipped forever between two left-hand global controls.
      a.rowGap - b.rowGap ||
      Number(b.aligned) - Number(a.aligned) ||
      a.advance + a.cross * 0.25 - (b.advance + b.cross * 0.25),
  );
  return candidates[0]?.element;
}

function moveBuildFocus(
  target: HTMLElement,
  controls: HTMLElement[],
  direction: InputDirection,
): boolean {
  const catalog = target.closest(".buildFacilities");
  if (!catalog) return false;
  const rowOf = (control: HTMLElement) =>
    control.closest<HTMLElement>(buildRowSelector) ?? control;
  const row = rowOf(target);
  if (direction === "left" || direction === "right") {
    if (row === target) return false;
    const next = spatialDestination(
      target,
      controls.filter((control) => rowOf(control) === row),
      direction,
    );
    if (next) focus(next);
    return true;
  }
  // Follow rendered rows, entering each on its main control. The output chart
  // uses Left/Right to inspect months, so its metric help also needs vertical stops.
  const rows = new Map<HTMLElement, HTMLElement[]>();
  for (const control of controls) {
    if (!catalog.contains(control)) continue;
    const controlRow = rowOf(control);
    const stops = rows.get(controlRow) ?? [];
    if (control.matches(buildRowEntry)) stops.unshift(control);
    else stops.push(control);
    rows.set(controlRow, stops);
  }
  const order = [...rows].flatMap(([element, stops]) =>
    element.matches(".buildOptionMetrics") ? stops : stops[0],
  );
  const current = row.matches(".buildOptionMetrics")
    ? target
    : rows.get(row)?.[0];
  if (!current) return false;
  const index = order.indexOf(current);
  const next = order[index + (direction === "down" ? 1 : -1)];
  if (index < 0 || !next) return false;
  focus(next);
  return true;
}

/** Widget handlers get the first opportunity; native browser defaults need an explicit update. */
export function moveInputFocus(
  direction: InputDirection,
  scope = inputScope(),
): void {
  const target = actionTarget(scope);
  const vertical = direction === "up" || direction === "down";
  const step = direction === "up" || direction === "left" ? -1 : 1;
  const range = target instanceof HTMLInputElement && target.type === "range";
  const select = target instanceof HTMLSelectElement;
  const row = target.closest<HTMLTableRowElement>("#gameSetupTable tr");
  const secondary = target.matches(secondaryControl);
  // The tool heading's arrow keys move floating windows for keyboard users.
  // Controller directions enter the panel body from its heading or the dock.
  if (
    scope.matches("[data-game-tool]") &&
    (target === scope || target.matches(".gameToolTitle"))
  ) {
    const body = scope.querySelector<HTMLElement>(".gameToolBody");
    const controls = visibleControls(body ?? scope);
    const next = step > 0 ? controls[0] : controls.at(-1);
    if (next) focus(next);
    return;
  }
  if (!vertical && row) {
    const controls = visibleControls(row);
    const paired = secondary
      ? controls.filter((control) => !control.matches(secondaryControl))
      : controls.filter((control) => control.matches(secondaryControl));
    const next = spatialDestination(target, paired, direction);
    if (next) focus(next);
    if (next || secondary) return;
  }
  if (scope.matches('[role="dialog"]') && focusInitialDialogAction(scope))
    return;
  // After backing out of aim during Pan or Zoom, return to the tutorial
  // before Map layers can consume ArrowUp to enter the map again.
  if (direction === "up" && target.matches(".territoryMapLayerToggle")) {
    const objective = scope.querySelector<HTMLElement>(
      ".tutorialHud [data-tutorial-controller-objective]",
    );
    if (
      objective &&
      !objective.matches(secondaryControl) &&
      visibleControls(objective).includes(objective)
    ) {
      focus(objective);
      return;
    }
  }
  const closedCombo =
    target.matches('[role="combobox"]') &&
    target.getAttribute("aria-expanded") !== "true";
  // Keep a way out of value controls: horizontal adjusts, vertical changes focus.
  if (!(vertical && (range || select || closedCombo))) {
    if (range) {
      adjustInputRange(target, step);
      return;
    }
    const arrow = `Arrow${direction[0].toUpperCase()}${direction.slice(1)}`;
    if (key(target, arrow).defaultPrevented) return;
    if (select) {
      const options = Array.from(target.options).filter(
        (option) =>
          !option.disabled &&
          !option.hidden &&
          !option.closest("optgroup[disabled]"),
      );
      const index = options.findIndex((option) => option.selected);
      const next =
        options[Math.max(0, Math.min(options.length - 1, index + step))];
      if (next) changeValue(target, next.value);
      return;
    }
  }
  const controls = visibleControls(scope).filter(
    (control) => !control.matches(secondaryControl),
  );
  if (!controls.length) return;
  // Continue the pane order across the map, where Up enters tile navigation.
  const dock = target.closest(".gameActionDock");
  if (direction === "right" && dock) {
    const workspace = target.closest(".gameWorkspace");
    const actions = controls.filter((control) => dock.contains(control));
    if (workspace && actions.at(-1) === target) {
      const status = controls.find(
        (control) =>
          workspace.contains(control) &&
          control.matches(".gameStatusTools button"),
      );
      if (status) {
        focus(status);
        return;
      }
    }
  }
  // The dock is the bottom row of the workspace. Offset map controls and
  // scrolling Build options can extend below its center, trapping Down.
  if (direction === "down" && dock) {
    const help = controls.find((control) =>
      control.matches(".controllerHelpButton"),
    );
    if (help) {
      focus(help);
      return;
    }
  }
  if (moveBuildFocus(target, controls, direction)) return;
  const origin =
    (vertical && row && secondary
      ? controls.find((control) => row.contains(control))
      : undefined) ?? target;
  if (controls.includes(origin)) {
    const next = spatialDestination(origin, controls, direction);
    if (next) focus(next);
    return;
  }
  // A tool heading receives initial focus; continue immediately after that heading.
  const candidates = controls.filter(
    (element) =>
      target.compareDocumentPosition(element) &
      (step > 0
        ? Node.DOCUMENT_POSITION_FOLLOWING
        : Node.DOCUMENT_POSITION_PRECEDING),
  );
  focus(
    (step > 0 ? candidates[0] : candidates[candidates.length - 1]) ??
      controls[step > 0 ? 0 : controls.length - 1],
  );
}

export function confirmInput(): void {
  const scope = inputScope();
  const target = actionTarget(scope);
  if (scope.matches('[role="dialog"]') && focusInitialDialogAction(scope))
    return;
  if (target === scope || target.matches("h1,h2,h3,h4,h5,h6")) {
    moveInputFocus("down");
    // Focus a newly entered surface without choosing its first action immediately.
    return;
  }
  if (
    !isVisibleInputElement(target) ||
    target.matches(":disabled,[aria-disabled=true]")
  )
    return;
  // Confirm lifts/drops a reorder; arrows move it and Back cancels through its own sensor.
  if (target.matches("[data-rfd-drag-handle-draggable-id]")) {
    key(target, " ");
    return;
  }
  confirmElement(target);
}

/** Run a control's own Enter handling, then activate it when the widget did not. */
export function confirmElement(element: HTMLElement): void {
  let clicked = false;
  const markClick = () => {
    clicked = true;
  };
  element.addEventListener("click", markClick, true);
  const event = key(element, "Enter");
  element.removeEventListener("click", markClick, true);
  if (
    !event.defaultPrevented &&
    !clicked &&
    element.isConnected &&
    element.matches(
      "button,a[href],summary,[role=button],input[type=checkbox],input[type=radio],input[type=button],input[type=submit],input[type=reset]",
    )
  )
    element.click();
  requestAnimationFrame(() => {
    if (document.activeElement === element && isVisibleInputElement(element))
      revealControl(element);
  });
}

/** Dispatch only to the current surface; its owner decides whether Back may dismiss it. */
export function backInput(): boolean {
  const scope = inputScope();
  const target = actionTarget(scope);
  const handled = key(target, "Escape").defaultPrevented;
  // Leaving the guided chart should put Confirm back on Next.
  if (
    handled &&
    target === document.activeElement &&
    target.matches('.tutorialTarget .accessibleChart > [role="img"]')
  ) {
    const next = scope.querySelector<HTMLElement>(
      ".tutorialHud [data-tutorial-controller-objective]",
    );
    if (next && visibleControls(next).includes(next)) focus(next);
  }
  return handled;
}
