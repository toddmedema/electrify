import { flushSync } from "react-dom";
import { digitalMapPan, isMapPanAction, panMapWithController } from "./MapPan";
import {
  inputRepeater,
  scrollControllerPane,
  sizeRepeatInterval,
  stickDirection,
} from "./InputMotion";
import { revealControl } from "../components/base/RevealControl";
import type { AppStore } from "../Store";
import type {
  DesktopBridge,
  DesktopInputAction,
  DesktopInputContext,
  DesktopInputFrame,
} from "../Desktop";
import type { MenuCue } from "../audio/MenuFeedback";
import type { CardNameType } from "../Types";
import { setSpeed } from "../reducers/Game";
import { navigate } from "../reducers/Card";
import { snackbarDismiss } from "../reducers/UI";
import { selectPresentedTutorialStep } from "../reducers/Tutorial";
import {
  adjustInputRange,
  backInput,
  confirmElement,
  confirmInput,
  inputScope,
  isVisibleInputElement,
  moveInputFocus,
  visibleControls,
  type InputDirection,
} from "./InputNavigation";
import {
  applyTextInput,
  availableTextControl,
  focusedTextControl,
  highlightedTextOption,
  textInputRequest,
} from "./InputText";

import {
  getInputPresentation,
  resetInputPresentation,
  updateInputPresentation as present,
} from "./InputPresentation";
import { cursorInput, showCursor } from "./CursorPresence";
export {
  getInputPresentation,
  subscribeInputPresentation,
} from "./InputPresentation";

const overlay = (scope: HTMLElement) =>
  scope.matches(
    '[role="dialog"],[role="menu"],[role="listbox"],.MuiModal-root,[data-manual-help],[data-scenario-choice],[data-data-center-guide]',
  );
const directions = ["up", "down", "left", "right"] as const;
const directionAction = (
  action: DesktopInputAction,
): action is InputDirection =>
  (directions as readonly string[]).includes(action);
const activeTool = (scope: HTMLElement) =>
  Array.from(
    scope.querySelectorAll<HTMLElement>(".tileWorkspaceBuilding"),
  ).find(isVisibleInputElement) ??
  Array.from(
    scope.querySelectorAll<HTMLElement>(
      '[data-map-window-front="true"]:not([data-game-tool="TILE"])',
    ),
  ).find(isVisibleInputElement);
const mapViewport = (scope: HTMLElement) =>
  scope.querySelector<HTMLElement>(".territoryMapViewport");

/** Semantic actions operate the existing controls, including their tutorial and co-op rules. */
export function startDesktopInput(
  store: Pick<AppStore, "getState" | "subscribe" | "dispatch">,
  desktop: DesktopBridge,
  feedback: (cue: MenuCue) => void = () => {},
): () => void {
  if (!desktop.setInputContext || !desktop.onInput) return () => {};
  let live = true;
  let foreground = true;
  let context: DesktopInputContext | undefined;
  let generation = 0;
  let ready = false;
  let pauseLocked = false;
  let runningSpeed = "NORMAL";
  let previousState = store.getState();
  let chartFrame: number | undefined;
  let mapFocusFrame: number | undefined;
  let editingText = false;
  let choosingTextOption: HTMLElement | null = null;
  let markedControl: HTMLElement | undefined;
  const repeatStick = inputRepeater<InputDirection>();
  const repeatSize = inputRepeater<number>(sizeRepeatInterval);
  let upgradeSizeHold:
    { direction: number; slider: HTMLInputElement | undefined } | undefined;
  const couchSeat = window.electrifyCouch?.role === "seat";
  const gameplay = () =>
    !!document.querySelector(".base_main:not([inert]) .gameWorkspace");
  const controls = () => visibleControls(inputScope());
  const speedButtons = () =>
    // A roving group exposes one tab stop; semantic speed actions address every option.
    visibleControls(inputScope(), { tabStopsOnly: false }).filter((button) =>
      button.matches(".speedToggles button"),
    );
  const releasePause = () => {
    pauseLocked = false;
    present({ pausedAfterDisconnect: false });
  };
  const pauseDisconnected = () => {
    const game = store.getState().game;
    if (!game.inGame) return;
    if (game.speed !== "PAUSED") runningSpeed = game.speed;
    pauseLocked = true;
    present({ pausedAfterDisconnect: true });
    store.dispatch(setSpeed("PAUSED"));
  };
  // A native couch view retains its active element when the other seat owns
  // keyboard focus. Chromium stops matching :focus in that view.
  const syncControllerFocus = () => {
    const active = document.activeElement;
    const target =
      live &&
      getInputPresentation().connected &&
      active instanceof HTMLElement &&
      active !== document.body
        ? active
        : undefined;
    if (target === markedControl) return;
    markedControl?.removeAttribute("data-controller-focus");
    target?.setAttribute("data-controller-focus", "");
    markedControl = target;
  };
  const updateFrame = (frame: DesktopInputFrame) => {
    const connectionChanged =
      frame.connected !== getInputPresentation().connected;
    document.documentElement.toggleAttribute(
      "data-controller-connected",
      frame.connected,
    );
    if (!frame.connected) {
      delete document.documentElement.dataset.controllerInput;
      cursorInput("disconnect");
    }
    present({
      connected: frame.connected,
      glyphs: frame.glyphs,
      active: frame.connected && getInputPresentation().active,
    });
    if (connectionChanged) syncControllerFocus();
    if (frame.disconnected) pauseDisconnected();
  };
  const sync = () => {
    if (!live) return;
    const state = store.getState();
    if (!state.game.inGame && pauseLocked) releasePause();
    // A dialog closing or a window regaining focus must not restart a disconnected run.
    if (pauseLocked && state.game.inGame && state.game.speed !== "PAUSED") {
      store.dispatch(setSpeed("PAUSED"));
      return;
    }
    const next = gameplay() && !overlay(inputScope()) ? "Gameplay" : "Menu";
    if (next === context) return;
    context = next;
    ready = false;
    present({ context: next });
    const request = ++generation;
    void desktop.setInputContext!(next)
      .then((frame) => {
        if (!live || request !== generation) return;
        updateFrame(frame);
        ready = true;
      })
      .catch(() => {
        if (!live || request !== generation) return;
        updateFrame({ connected: false, actions: [], glyphs: {} });
      });
  };
  /** Change the owning seat's requested speed, preserving its last running choice and ready-up intent.
   * Solo input activates only the speed buttons available in the current layout. */
  const speed = (action: "pause" | "speedUp" | "speedDown") => {
    const multiplayer = store.getState().game.multiplayer;
    if (couchSeat && multiplayer?.buildingStartingGrid) {
      if (action === "pause")
        controls()
          .find((button) => button.hasAttribute("data-starting-grid-ready"))
          ?.click();
      return;
    }
    const clock = multiplayer?.clock;
    if (clock) {
      const speeds = ["PAUSED", "SLOW", "NORMAL", "FAST", "ULTRA"] as const;
      const selected = clock?.selectedSpeed ?? "PAUSED";
      if (selected !== "PAUSED") runningSpeed = selected;
      const index = Math.max(0, speeds.indexOf(selected));
      const next =
        action === "pause"
          ? selected === "PAUSED" || (clock?.readyRequired && !clock.ready)
            ? (speeds.find((value) => value === runningSpeed) ?? "NORMAL")
            : "PAUSED"
          : speeds[
              Math.max(
                0,
                Math.min(
                  speeds.length - 1,
                  index + (action === "speedUp" ? 1 : -1),
                ),
              )
            ];
      releasePause();
      store.dispatch(setSpeed(next));
      return;
    }
    const buttons = speedButtons();
    if (!buttons.length) return;
    const selected = buttons.find(
      (button) => button.getAttribute("aria-pressed") === "true",
    );
    const value = selected?.getAttribute("value");
    if (value && value !== "PAUSED") runningSpeed = value;
    const index = Math.max(0, buttons.indexOf(selected!));
    const next =
      action === "pause"
        ? value === "PAUSED"
          ? (buttons.find(
              (button) => button.getAttribute("value") === runningSpeed,
            ) ?? buttons[1])
          : buttons[0]
        : buttons[
            Math.max(
              0,
              Math.min(
                buttons.length - 1,
                index + (action === "speedUp" ? 1 : -1),
              ),
            )
          ];
    releasePause();
    next?.click();
  };
  const pane = (delta: number) => {
    if (mapFocusFrame !== undefined) cancelAnimationFrame(mapFocusFrame);
    mapFocusFrame = undefined;
    const mapFocused =
      store.getState().card.name === "FACILITIES" &&
      document.activeElement?.closest(
        ".territoryMapLayerToggle, .territoryMapViewport",
      );
    const tool = mapFocused ? null : activeTool(inputScope());
    if (couchSeat && tool?.dataset.gameTool === "BUILD_GENERATORS") {
      const tabs = visibleControls(tool, { tabStopsOnly: false }).filter(
        (button) => button.matches('.constructionTabs [role="tab"]'),
      );
      const next =
        tabs[
          tabs.findIndex(
            (tab) => tab.getAttribute("aria-selected") === "true",
          ) + delta
        ];
      if (next) {
        next.click();
        next.focus({ preventScroll: true });
        return;
      }
      if (!tabs.length) return;
    }
    const available = controls();
    // The Build catalogue overlays the entire window stack. Dismiss it through
    // the dock before a pane shortcut focuses a tool underneath it.
    if (!couchSeat && document.activeElement?.closest(".tileWorkspaceBuilding"))
      available
        .find((control) =>
          control.matches('.gameDockBuild[aria-expanded="true"]'),
        )
        ?.click();
    const buttons = available.filter(
      (button) =>
        button.matches(
          ".gameActionDock button, .gameStatusTools button[data-game-destination]",
        ) &&
        button.dataset.gameDestination !== "FACILITIES" &&
        (couchSeat ||
          !button.matches(".gameDockBuild:not([data-game-destination])")),
    );
    // Keep history and goals after the dock when cycling with a controller.
    buttons.sort(
      (a, b) =>
        Number(!!a.closest(".gameStatusTools")) -
        Number(!!b.closest(".gameStatusTools")),
    );
    const card = store.getState().card.name;
    const active =
      tool?.dataset.gameTool ??
      document.activeElement?.closest<HTMLElement>("[data-game-tool]")?.dataset
        .gameTool ??
      (card.startsWith("BUILD_") ? "BUILD_GENERATORS" : card);
    const opened = buttons.findIndex(
      (button) =>
        button.getAttribute("aria-controls") === `tool-${active}` ||
        button.dataset.gameDestination === active,
    );
    const current = opened + 1;
    const next = (current + delta + buttons.length + 1) % (buttons.length + 1);
    if (next === 0) {
      store.dispatch(navigate("FACILITIES"));
      mapFocusFrame = requestAnimationFrame(() => {
        mapFocusFrame = undefined;
        if (!live || !foreground || store.getState().card.name !== "FACILITIES")
          return;
        const mapControls = controls();
        const entry =
          (couchSeat ? mapViewport(inputScope()) : null) ??
          mapControls.find((control) =>
            control.matches(".territoryMapLayerToggle"),
          );
        entry?.focus({ preventScroll: true });
      });
    } else {
      const button = buttons[next - 1];
      const panelId = button.getAttribute("aria-controls");
      if (!panelId) button.click();
      else
        store.dispatch(
          navigate(
            (button.dataset.gameDestination ??
              panelId.slice("tool-".length)) as CardNameType,
          ),
        );
    }
  };
  const chart = (delta: number) => {
    const availableControls = controls();
    const charts = availableControls.filter((element) =>
      element.matches('.accessibleChart > [role="img"][tabindex="0"]'),
    );
    if (!charts.length) {
      const fleet = availableControls.find(
        (control) => control.id === "fleetNav",
      );
      if (fleet && store.getState().card.name !== "FLEET") {
        store.dispatch(navigate("FLEET"));
        if (chartFrame !== undefined) cancelAnimationFrame(chartFrame);
        chartFrame = requestAnimationFrame(() => {
          chartFrame = undefined;
          if (
            live &&
            foreground &&
            store.getState().card.name === "FLEET" &&
            !overlay(inputScope())
          )
            chart(delta);
        });
      }
      return;
    }
    const current = charts.indexOf(document.activeElement as HTMLElement);
    const next =
      current < 0
        ? delta > 0
          ? 0
          : charts.length - 1
        : (current + delta + charts.length) % charts.length;
    charts[next].focus();
    revealControl(charts[next]);
  };
  /** Apply controller intent to real focused controls in this document's current input scope.
   * Couch menu actions cross the authenticated shell route; company tool actions remain local. */
  const act = (action: DesktopInputAction) => {
    const scope = inputScope();
    // Opening the layers panel switches View to the Menu action set.
    if (
      (action === "menuAlt" || action === "select") &&
      gameplay() &&
      overlay(scope) &&
      scope.classList.contains("mapStatusLayersPanel")
    ) {
      backInput();
      feedback("back");
      return;
    }
    if (action === "menu" || action === "menuAlt") {
      if (window.electrifyCouch?.role === "seat")
        window.electrifyCouch.post({
          kind: "global-menu",
          requestId: crypto.randomUUID(),
        });
      else if (document.querySelector("[data-couch-shell]"))
        window.dispatchEvent(new CustomEvent("electrify:couch-menu"));
      else {
        if (action === "menu" && context === "Gameplay") speed("pause");
        else act("back");
        return;
      }
      feedback("confirm");
    } else if (directionAction(action)) {
      const tool = !overlay(scope) && activeTool(scope);
      const textControl = focusedTextControl();
      // A focused window heading enters the tool body. Solo players can
      // otherwise navigate between that body and the shared tutorial HUD.
      const navigationScope =
        tool && (couchSeat || document.activeElement?.matches(".gameToolTitle"))
          ? tool
          : scope;
      moveInputFocus(action, navigationScope);
      choosingTextOption =
        (action === "up" || action === "down") &&
        textControl &&
        highlightedTextOption(textControl)
          ? textControl
          : null;
      feedback("select");
    } else if (action === "confirm") {
      const textControl = focusedTextControl();
      if (
        textControl &&
        desktop.showTextInput &&
        !(
          choosingTextOption === textControl &&
          highlightedTextOption(textControl)
        )
      ) {
        choosingTextOption = null;
        editingText = true;
        const request = textInputRequest(textControl);
        void desktop
          .showTextInput(request)
          .then((result) => {
            if (
              !live ||
              !textControl.isConnected ||
              !availableTextControl(textControl)
            )
              return;
            if (result.status === "submitted") {
              applyTextInput(textControl, result.text);
              choosingTextOption = textControl;
            }
          })
          .catch(() => {
            // Steam/Big Picture may be unavailable. Physical text entry still works.
          })
          .finally(() => {
            editingText = false;
            if (
              live &&
              textControl.isConnected &&
              availableTextControl(textControl)
            )
              textControl.focus({ preventScroll: true });
          });
        feedback("confirm");
        return;
      }
      const target = document.activeElement as HTMLElement | null;
      choosingTextOption = null;
      if (target && speedButtons().includes(target)) releasePause();
      // The tile under the controller's map hover is what the player aims at: A clicks it
      // even when DOM focus rests on another part of the workspace.
      const hoveredTile =
        gameplay() && !overlay(scope)
          ? scope.querySelector<HTMLElement>(
              "button[data-map-target][data-controller-hovered='true']",
            )
          : null;
      const aimingAtMap =
        target === document.body ||
        (target instanceof HTMLElement && !!target.closest(".territoryMap"));
      if (hoveredTile && aimingAtMap) confirmElement(hoveredTile);
      else {
        const currentTile =
          couchSeat &&
          gameplay() &&
          !overlay(scope) &&
          !activeTool(scope) &&
          (target === document.body || target === mapViewport(scope))
            ? mapViewport(scope)?.querySelector<HTMLElement>(
                'button[data-map-target][tabindex="0"]',
              )
            : null;
        if (currentTile) confirmElement(currentTile);
        else confirmInput();
      }
      feedback("confirm");
    } else if (action === "back") {
      choosingTextOption = null;
      const blocked = overlay(scope);
      const cardBefore = store.getState().card;
      if (!backInput() && !blocked && store.getState().card === cardBefore) {
        if (gameplay()) {
          // Transient toasts clear before a notice that waits for a decision, so the notice
          // is what the player acts on rather than covering news they have not seen.
          const uiState = store.getState().ui;
          const notices = [
            ...(uiState.snackbar.open ? [uiState.snackbar] : []),
            ...(uiState.snackbarQueue ?? []),
          ];
          const toast = !activeTool(scope)
            ? notices.find(
                (notice) => notice.routine && notice.id !== undefined,
              )
            : undefined;
          if (toast) {
            store.dispatch(snackbarDismiss(toast.id!));
          } else {
            const dismiss = scope.querySelector<HTMLButtonElement>(
              "[data-notification-front] [data-notification-dismiss]",
            );
            if (
              dismiss &&
              !dismiss.disabled &&
              isVisibleInputElement(dismiss) &&
              !activeTool(scope)
            )
              dismiss.click();
            else if (!couchSeat)
              document
                .querySelector<HTMLElement>(
                  ".base_main:not([inert]) .gameMenuButton",
                )
                ?.click();
          }
        } else
          controls()
            .find((button) => button.getAttribute("aria-label") === "Back")
            ?.click();
      }
      feedback("back");
    } else if (action === "select") {
      // The map layers are a map display: Select toggles them only with no nav screen
      // open. An open layers panel closes; everything else keeps Select inert.
      if (gameplay()) {
        if (
          !overlay(scope) &&
          store.getState().card.name === "FACILITIES" &&
          !activeTool(scope)
        ) {
          const trigger = Array.from(
            document.querySelectorAll<HTMLElement>(
              ".base_main:not([inert]) .territoryMapLayerToggle",
            ),
          ).find(isVisibleInputElement);
          if (trigger) {
            trigger.click();
            feedback("confirm");
          }
        }
      }
    } else if (!overlay(scope) && gameplay()) {
      const fleetLesson =
        !couchSeat &&
        (action === "speedUp" || action === "speedDown") &&
        selectPresentedTutorialStep(store.getState())?.id ===
          "electricity.openFleet";
      // The solo bumpers normally change speed. The Fleet lesson hides the clock.
      if (fleetLesson) pane(action === "speedUp" ? 1 : -1);
      else if (
        action === "pause" ||
        action === "speedUp" ||
        action === "speedDown"
      )
        speed(action);
      else if (action === "previousPane" || action === "nextPane")
        pane(action === "nextPane" ? 1 : -1);
      else if (action === "build") {
        const button = controls().find((element) => element.id === "buildNav");
        if (button?.getAttribute("aria-expanded") === "false") button.click();
      } else if (action === "previousChart" || action === "nextChart")
        chart(action === "nextChart" ? 1 : -1);
    }
  };
  const stopInput = desktop.onInput((frame) => {
    if (
      !live ||
      document.documentElement.hasAttribute("data-couch-setup-input")
    )
      return;
    updateFrame(frame);
    if (upgradeSizeHold?.direction !== frame.dpadHorizontal)
      upgradeSizeHold = undefined;
    sync();
    if (
      // A tagged native frame confirms its own action set, even before the IPC reply.
      (frame.context ? frame.context !== context : !ready) ||
      editingText ||
      !foreground ||
      (!window.electrifyCouch && document.visibilityState === "hidden") ||
      store.getState().saves.transitioning ||
      !frame.connected
    ) {
      repeatStick();
      repeatSize();
      return;
    }
    const leftStick = frame.sticks?.leftStick;
    const rightStick = frame.sticks?.rightStick;
    if (
      !frame.actions.length &&
      !leftStick &&
      !rightStick &&
      !frame.dpadHorizontal
    ) {
      repeatStick();
      repeatSize();
      return;
    }
    document.documentElement.dataset.controllerInput = "true";
    cursorInput("controller");
    // Prefer one-shot intent over a held direction repeating in the same sample.
    // One intent per sample also keeps simultaneous buttons out of a newly opened dialog.
    const actions = frame.actions.filter((action) => !isMapPanAction(action));
    const button = actions.find((action) => !directionAction(action));
    const entering = !getInputPresentation().active;
    // Confirm belongs to the control the player focused. Entering controller
    // layout can unmount it (for example, the floating left bar).
    if (entering && button === "confirm") {
      act(button);
      present({ active: true });
    } else {
      // Navigation must see the new dock and its pane order on the first press.
      if (entering) flushSync(() => present({ active: true }));
      const scope = inputScope();
      const inGame = gameplay() && !overlay(scope);
      const tool = inGame ? activeTool(scope) : null;
      const buildSlider =
        frame.navigationStickAvailable !== false &&
        tool?.dataset.gameTool === "BUILD_GENERATORS"
          ? Array.from(
              tool.querySelectorAll<HTMLInputElement>(
                '.constructionCapacitySlider input[type="range"]:not(:disabled)',
              ),
            ).find(isVisibleInputElement)
          : undefined;
      const focused = document.activeElement;
      const upgradeSlider =
        focused instanceof HTMLInputElement &&
        focused.matches('input[type="range"]:not(:disabled)') &&
        scope.matches('[role="dialog"]') &&
        scope.contains(focused) &&
        focused.closest("[data-controller-capacity-slider]")
          ? focused
          : undefined;
      // A continuous press that moved focus onto the slider starts sizing on the next press.
      if (frame.dpadHorizontal && !upgradeSizeHold)
        upgradeSizeHold = {
          direction: frame.dpadHorizontal,
          slider: upgradeSlider,
        };
      const slider = buildSlider ?? upgradeSlider;
      const digitalDirection = actions.find(directionAction);
      let sizeDirection = slider
        ? frame.dpadHorizontal || undefined
        : undefined;
      if (upgradeSlider) {
        sizeDirection =
          !upgradeSizeHold || upgradeSizeHold.slider === upgradeSlider
            ? (frame.dpadHorizontal ??
                (actions.includes("left")
                  ? -1
                  : actions.includes("right")
                    ? 1
                    : 0)) ||
              undefined
            : undefined;
      }
      const repeatCapacity = repeatSize(sizeDirection, slider);
      const viewport = inGame && !tool ? mapViewport(scope) : null;
      const aimWithDirections =
        !!viewport && (couchSeat || viewport.contains(document.activeElement));
      const focusDirection = aimWithDirections
        ? undefined
        : stickDirection(leftStick);
      const stickStep = repeatStick(focusDirection, tool ?? scope);
      const focusAction = upgradeSlider
        ? actions.find((action) => action === "up" || action === "down")
        : digitalDirection;
      const direction =
        (buildSlider ? undefined : focusAction) ??
        (stickStep ? focusDirection : undefined);
      if (button) act(button);
      else if (slider && repeatCapacity && sizeDirection)
        adjustInputRange(slider, sizeDirection);
      else if (buildSlider && digitalDirection) {
        // Native co-op's sampled horizontal hold handles its own repeat cadence.
        if (!sizeDirection)
          adjustInputRange(
            buildSlider,
            digitalDirection === "right" || digitalDirection === "up" ? 1 : -1,
          );
      } else if (direction && aimWithDirections) {
        panMapWithController(scope, {
          x: direction === "right" ? 1 : direction === "left" ? -1 : 0,
          y: direction === "down" ? 1 : direction === "up" ? -1 : 0,
        });
        feedback("select");
      } else if (direction) act(direction);

      if (!button && inGame) {
        const digitalPan = digitalMapPan(frame.actions);
        if (tool) {
          const scroller = scrollControllerPane(
            tool,
            rightStick?.y ?? digitalPan.y,
          );
          // The player scrolled away from focus. A chart resize mustn't pull
          // them back until they move focus again.
          if (scroller?.contains(document.activeElement)) {
            revealObserver?.disconnect();
            if (revealFrame !== undefined) cancelAnimationFrame(revealFrame);
            revealFrame = undefined;
          }
        } else if (viewport && !direction) {
          const leftAim = aimWithDirections ? leftStick : undefined;
          const stick =
            leftAim &&
            (!rightStick ||
              Math.hypot(leftAim.x, leftAim.y) >
                Math.hypot(rightStick.x, rightStick.y))
              ? leftAim
              : rightStick;
          panMapWithController(scope, {
            ...(stick ?? digitalPan),
            continuous: !!stick,
          });
        }
      }
    }
    sync();
    syncControllerFocus();
  });
  const stopFocus = desktop.onGameFocusChanged((focused) => {
    foreground = focused;
    repeatStick();
    repeatSize();
  });
  const stopQuit = desktop.onBeforeQuit(() => {
    foreground = false;
  });
  const stopStore = store.subscribe(() => {
    const next = store.getState();
    const changed =
      next.card !== previousState.card ||
      next.ui.dialog.open !== previousState.ui.dialog.open ||
      next.game.inGame !== previousState.game.inGame ||
      (pauseLocked && next.game.speed !== "PAUSED");
    previousState = next;
    if (changed) sync();
  });
  const surfaceSelector =
    "[role=dialog],[role=menu],[role=listbox],.MuiModal-root,.base_main,.gameWorkspace";
  // MUI can reveal an already-mounted inspector by unhiding its ancestor.
  // Sync before the next native intent, which must not become a context warm-up frame.
  const containsSurface = (node: Node) =>
    node instanceof Element &&
    (node.matches(surfaceSelector) || !!node.querySelector(surfaceSelector));
  const observer = new MutationObserver((mutations) => {
    // Deferred panels can take focus without dispatching focusin in an inactive view.
    syncControllerFocus();
    if (
      getInputPresentation().active &&
      mutations.some(
        (mutation) =>
          mutation.type === "childList" &&
          mutation.target.contains(document.activeElement),
      )
    )
      scheduleReveal();
    if (
      mutations.some((mutation) =>
        mutation.type === "attributes"
          ? containsSurface(mutation.target)
          : [
              ...Array.from(mutation.addedNodes),
              ...Array.from(mutation.removedNodes),
            ].some(containsSurface),
      )
    )
      sync();
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      "aria-hidden",
      "aria-modal",
      "hidden",
      "inert",
      "class",
      "style",
    ],
  });
  // Text, disclosure and chart layout can settle after focus moves. Keep that actual
  // control exposed as its ancestors resize, without changing focus or a remembered scroll.
  let revealFrame: number | undefined;
  function scheduleReveal() {
    if (revealFrame !== undefined) return;
    revealFrame = requestAnimationFrame(() => {
      revealFrame = undefined;
      const target = document.activeElement;
      if (
        getInputPresentation().active &&
        target instanceof HTMLElement &&
        inputScope().contains(target)
      )
        revealControl(target);
    });
  }
  const revealObserver =
    typeof ResizeObserver === "function"
      ? new ResizeObserver(scheduleReveal)
      : undefined;
  const trackFocus = () => {
    syncControllerFocus();
    revealObserver?.disconnect();
    const target = document.activeElement;
    if (!(target instanceof HTMLElement)) return;
    for (
      let element: HTMLElement | null = target;
      element;
      element = element.parentElement
    )
      revealObserver?.observe(element);
  };
  const trackBlur = () => queueMicrotask(syncControllerFocus);
  document.addEventListener("focusin", trackFocus);
  document.addEventListener("focusout", trackBlur);
  let pointerPending = false;
  let pointerHandoff: number | undefined;
  const clearPointer = () => {
    pointerPending = false;
    window.clearTimeout(pointerHandoff);
    pointerHandoff = undefined;
  };
  const handoff = () => {
    clearPointer();
    choosingTextOption = null;
    repeatStick();
    repeatSize();
    upgradeSizeHold = undefined;
    delete document.documentElement.dataset.controllerInput;
    cursorInput("restore");
    present({ active: false });
  };
  const inHints = (event: Event) =>
    event.target instanceof Element &&
    !!event.target.closest(".controllerHints");
  const pointer = (event: Event) => {
    if (!event.isTrusted) return;
    cursorInput("restore");
    // The hints own an explicit help action. Keep its trigger mounted through activation.
    clearPointer();
    if (inHints(event)) return;
    choosingTextOption = null;
    delete document.documentElement.dataset.controllerInput;
    // The footer participates in layout. Removing it on pointer-down moves the
    // pressed control before pointer-up, so preserve it until the click is dispatched.
    pointerPending = true;
  };
  const pointerUp = (event: Event) => {
    if (!event.isTrusted || !pointerPending) return;
    // A drag or release outside the control may not produce a click. Its fallback
    // runs after the browser's click synthesis, never between pointer-up and click.
    pointerHandoff = window.setTimeout(handoff, 0);
  };
  const pointerCancel = (event: Event) => {
    if (event.isTrusted && pointerPending) handoff();
  };
  const keyboard = (event: KeyboardEvent) => {
    if (!event.isTrusted) return;
    cursorInput("restore");
    if (!inHints(event)) handoff();
    if (
      !overlay(inputScope()) &&
      gameplay() &&
      !(event.target as HTMLElement)?.matches(
        "input:not([type=range]),textarea,select,[contenteditable=true]",
      ) &&
      ["`", " ", "0", "1", "2", "3", "4"].includes(event.key)
    )
      releasePause();
  };
  const click = (event: MouseEvent) => {
    if (event.isTrusted && pointerPending) handoff();
    if (
      event.isTrusted &&
      (event.target as HTMLElement)?.closest(".speedToggles button")
    )
      releasePause();
  };
  // Moving or scrolling restores the pointer without changing controller focus.
  const pointerActivity = (event: Event) => {
    if (event.isTrusted) cursorInput("restore");
  };
  document.addEventListener("pointerdown", pointer, true);
  document.addEventListener("pointerup", pointerUp, true);
  document.addEventListener("pointercancel", pointerCancel, true);
  document.addEventListener("pointermove", pointerActivity, true);
  document.addEventListener("wheel", pointerActivity, true);
  document.addEventListener("keydown", keyboard, true);
  document.addEventListener("click", click, true);
  sync();
  return () => {
    live = false;
    clearPointer();
    if (chartFrame !== undefined) cancelAnimationFrame(chartFrame);
    if (mapFocusFrame !== undefined) cancelAnimationFrame(mapFocusFrame);
    observer.disconnect();
    revealObserver?.disconnect();
    if (revealFrame !== undefined) cancelAnimationFrame(revealFrame);
    document.removeEventListener("focusin", trackFocus);
    document.removeEventListener("focusout", trackBlur);
    stopInput();
    stopFocus();
    stopQuit();
    stopStore();
    document.removeEventListener("pointerdown", pointer, true);
    document.removeEventListener("pointerup", pointerUp, true);
    document.removeEventListener("pointercancel", pointerCancel, true);
    document.removeEventListener("pointermove", pointerActivity, true);
    document.removeEventListener("wheel", pointerActivity, true);
    document.removeEventListener("keydown", keyboard, true);
    document.removeEventListener("click", click, true);
    delete document.documentElement.dataset.controllerInput;
    delete document.documentElement.dataset.controllerConnected;
    showCursor();
    syncControllerFocus();
    resetInputPresentation();
  };
}
