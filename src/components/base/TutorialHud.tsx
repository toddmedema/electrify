import "./TutorialHud.scss";
import AppIcon from "./AppIcon";
import { ArrowLeftIcon } from "@phosphor-icons/react/dist/csr/ArrowLeft";
import { ArrowRightIcon } from "@phosphor-icons/react/dist/csr/ArrowRight";
import { EyeIcon } from "@phosphor-icons/react/dist/csr/Eye";
import { HandTapIcon } from "@phosphor-icons/react/dist/csr/HandTap";
import { Button, Typography } from "@mui/material";
import * as React from "react";
import {
  TutorialStepPresentation,
  TutorialStepRules,
  isGatedStep,
} from "../../Types";
import { useControllerInput } from "../../desktop/InputPresentation";
import {
  inputScope,
  isVisibleInputElement,
  visibleControls,
} from "../../desktop/InputNavigation";
import TutorialPrediction from "../tutorials/TutorialPrediction";
import type { TutorialStepId } from "../../Types";
import { tutorialInputText } from "../tutorials/TutorialPrompt";

export type PresentedTutorialStep = TutorialStepRules &
  TutorialStepPresentation & { id?: TutorialStepId };

export interface TutorialHudProps {
  desktop: boolean;
  onBack: () => void;
  onExitTour?: () => void;
  onNext: () => void;
  nextDisabled?: boolean;
  onPractice?: () => void;
  onInspectResult?: () => void;
  // A clicked control performs its own navigation; Next may need to open that destination.
  onAutoAdvance?: () => void;
  step: PresentedTutorialStep;
  stepIndex: number;
  chapter?: string;
  totalSteps: number;
  canGoBack: boolean;
  reviewNextLabel?: string;
}

/** The viewport-specific content and target, without turning presentation into game state. */
function resolveStep(step: TutorialStepPresentation, desktop: boolean) {
  const override = desktop ? step.desktop : undefined;
  return {
    action: override?.action || step.action,
    content: override?.content || step.content,
    target: override?.target ?? step.target,
  };
}

type Bounds = { left: number; top: number; right: number; bottom: number };

/** The floating dock covers only the columns it crosses, and never its own tutorial target. */
function overlappingDock(element: Element): DOMRect | undefined {
  // Dialogs and popovers are portaled above the dock, so only stage content needs clearance.
  if (!element.closest(".gameStage")) return;
  const dock = document.querySelector("#navfooter.gameActionDock");
  if (!dock || dock.contains(element)) return;
  const bar = dock.getBoundingClientRect();
  const target = element.getBoundingClientRect();
  if (
    bar.width > 0 &&
    bar.height > 0 &&
    target.left < bar.right &&
    target.right > bar.left
  ) {
    return bar;
  }
}

/** Sticky children can share a scroller through a wrapper with no layout box. */
function* stickyChildren(
  container: Element,
  target: Element,
): Generator<{ element: Element; style: CSSStyleDeclaration }> {
  for (const child of container.children) {
    const style = window.getComputedStyle(child);
    if (style.display === "contents") {
      yield* stickyChildren(child, target);
    } else if (style.position === "sticky" && !child.contains(target)) {
      yield { element: child, style };
    }
  }
}

/**
 * Two rectangles around the control. `visible` is the viewport narrowed by every ancestor whose
 * overflow clips and by any sticky bar lying across the control: whatever the control has
 * outside it is out of sight. `room` is how far a ring may reach past the control before it
 * lands on something it would misrepresent: off the screen, across a sticky bar, or sideways
 * out of a pane into the one beside it. Above and below a pane sits the game's own chrome, so a
 * clipping ancestor narrows `room` only at its sides -- a control flush with the top of its pane,
 * like the Build button filling the pane header, still gets its gap there.
 */
function targetBounds(element: Element): { visible: Bounds; room: Bounds } {
  const viewport = {
    left: 0,
    top: 0,
    right: window.innerWidth,
    bottom: window.innerHeight,
  };
  const visible = { ...viewport };
  const room = { ...viewport };
  const target = element.getBoundingClientRect();
  const dock = overlappingDock(element);
  if (dock && dock.bottom > target.top) {
    visible.bottom = Math.min(visible.bottom, dock.top);
    room.bottom = Math.min(room.bottom, dock.top);
  }
  for (
    let ancestor = element.parentElement;
    ancestor && visible.left < visible.right && visible.top < visible.bottom;
    ancestor = ancestor.parentElement
  ) {
    const style = window.getComputedStyle(ancestor);
    // Browsers always resolve these; an empty value (jsdom) means "no clipping".
    const overflows = [style.overflowX, style.overflowY];
    if (overflows.every((overflow) => !overflow || overflow === "visible")) {
      continue;
    }
    const box = ancestor.getBoundingClientRect();
    visible.left = Math.max(visible.left, box.left);
    visible.top = Math.max(visible.top, box.top);
    visible.right = Math.min(visible.right, box.right);
    visible.bottom = Math.min(visible.bottom, box.bottom);
    room.left = Math.max(room.left, box.left);
    room.right = Math.min(room.right, box.right);
    // A bar stuck to the edge of this scroller (the nav footer in short phone windows) covers
    // the content scrolling beneath it, so the ring must not draw across it either. Only a bar
    // lying across the control counts, so one resting elsewhere in the flow does not clip.
    for (const { element: child, style: childStyle } of stickyChildren(
      ancestor,
      element,
    )) {
      const bar = child.getBoundingClientRect();
      if (bar.bottom <= target.top || bar.top >= target.bottom) {
        continue;
      }
      if (childStyle.bottom !== "auto" && childStyle.bottom !== "") {
        visible.bottom = Math.max(
          visible.top,
          Math.min(visible.bottom, bar.top),
        );
        room.bottom = Math.min(room.bottom, bar.top);
      } else if (childStyle.top !== "auto" && childStyle.top !== "") {
        visible.top = Math.min(
          visible.bottom,
          Math.max(visible.top, bar.bottom),
        );
        room.top = Math.max(room.top, bar.bottom);
      }
    }
  }
  return { visible, room };
}

type RingBox = {
  left: number;
  top: number;
  width: number;
  height: number;
  borderRadius: string;
};

// Sub-pixel slack for comparing edges that layout rounds differently.
const EDGE_EPSILON = 0.5;

/**
 * Measures where the ring around a group of controls goes, or null when nothing of them is
 * visible. The ring keeps one gap on every side -- as wide as the tightest side allows -- so it
 * never sits outside the control on some sides and on top of it on others. A control flush
 * with the screen or its scroller has no room outside, so its ring frames it from just inside
 * its edge instead. Where the control runs out of sight (scrolled under a pane's edge), that
 * side of the ring follows the visible edge. Only reads layout, so every ring can be measured
 * before any is moved.
 */
type RingStroke = { line: number; gap: number };

function measureTargetRing(
  elements: Element[],
  { line, gap }: RingStroke,
): RingBox | null {
  const rect = elements
    .map((element): Bounds => element.getBoundingClientRect())
    .reduce((union, next) => ({
      left: Math.min(union.left, next.left),
      top: Math.min(union.top, next.top),
      right: Math.max(union.right, next.right),
      bottom: Math.max(union.bottom, next.bottom),
    }));
  if (rect.right - rect.left <= 0 || rect.bottom - rect.top <= 0) {
    return null;
  }
  const { visible, room } = targetBounds(elements[0]);
  const edges = {
    left: Math.max(rect.left, visible.left),
    top: Math.max(rect.top, visible.top),
    right: Math.min(rect.right, visible.right),
    bottom: Math.min(rect.bottom, visible.bottom),
  };
  if (edges.right - edges.left < line || edges.bottom - edges.top < line) {
    return null;
  }
  const cut = {
    left: edges.left > rect.left + EDGE_EPSILON,
    top: edges.top > rect.top + EDGE_EPSILON,
    right: edges.right < rect.right - EDGE_EPSILON,
    bottom: edges.bottom < rect.bottom - EDGE_EPSILON,
  };
  const space = [
    !cut.left && rect.left - room.left,
    !cut.top && rect.top - room.top,
    !cut.right && room.right - rect.right,
    !cut.bottom && room.bottom - rect.bottom,
  ].filter((value): value is number => value !== false);
  // Less room than the line plus a sliver of gap would put the line across the control's edge,
  // which reads as a mistake; frame it from inside instead.
  const available = Math.min(gap + line, ...space);
  const outset = available >= line + 1 ? available : 0;
  const left = cut.left ? edges.left : rect.left - outset;
  const top = cut.top ? edges.top : rect.top - outset;
  const right = cut.right ? edges.right : rect.right + outset;
  const bottom = cut.bottom ? edges.bottom : rect.bottom + outset;
  // Follow the control's own corners so a rounded button does not get a square frame. A ring
  // outside the control needs the gap added to its radius to stay concentric.
  const radius = window.getComputedStyle(elements[0]).borderTopLeftRadius;
  const radiusPx = parseFloat(radius);
  return {
    left,
    top,
    width: right - left,
    height: bottom - top,
    borderRadius:
      radius.endsWith("px") && radiusPx > 0 ? `${radiusPx + outset}px` : radius,
  };
}

/**
 * Groups targets whose boxes touch edge to edge, like consecutive facility rows, so they share
 * one ring. Separate rings would stack two lines, and their gaps, across the seam between them.
 */
function groupTouchingTargets(elements: Element[]): Element[][] {
  const groups: { elements: Element[]; box: Bounds }[] = [];
  elements.forEach((element) => {
    const rect = element.getBoundingClientRect();
    const touching = groups.find(
      ({ box }) =>
        (Math.abs(box.left - rect.left) <= EDGE_EPSILON &&
          Math.abs(box.right - rect.right) <= EDGE_EPSILON &&
          rect.top <= box.bottom + EDGE_EPSILON &&
          rect.bottom >= box.top - EDGE_EPSILON) ||
        (Math.abs(box.top - rect.top) <= EDGE_EPSILON &&
          Math.abs(box.bottom - rect.bottom) <= EDGE_EPSILON &&
          rect.left <= box.right + EDGE_EPSILON &&
          rect.right >= box.left - EDGE_EPSILON),
    );
    if (touching && rect.width > 0 && rect.height > 0) {
      touching.elements.push(element);
      touching.box = {
        left: Math.min(touching.box.left, rect.left),
        top: Math.min(touching.box.top, rect.top),
        right: Math.max(touching.box.right, rect.right),
        bottom: Math.max(touching.box.bottom, rect.bottom),
      };
    } else {
      groups.push({
        elements: [element],
        box: {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
        },
      });
    }
  });
  return groups.map((group) => group.elements);
}

function applyTargetRing(ring: HTMLElement, box: RingBox | null) {
  if (!box) {
    ring.style.display = "none";
    return;
  }
  ring.style.display = "";
  ring.style.left = `${box.left}px`;
  ring.style.top = `${box.top}px`;
  ring.style.width = `${box.width}px`;
  ring.style.height = `${box.height}px`;
  ring.style.borderRadius = box.borderRadius;
}

type PromptPlacement = {
  side: "top" | "bottom" | "left" | "right";
  left: number;
  top: number;
  arrow: number;
};

const PROMPT_GAP = 12;
const PROMPT_EDGE = 12;
// A step's target can mount with the card it lives on. Hold the prompt until it appears so
// the card is not shown in one place and then jumped to another.
const TARGET_APPEAR_WAIT_MS = 1000;
const TOOL_WINDOW = ".gameToolPanel, .tileWorkspaceInspector";

function isActiveTarget(element: Element) {
  return (
    !element.closest('[inert], [aria-hidden="true"]') &&
    !/^(hidden|collapse)$/.test(window.getComputedStyle(element).visibility)
  );
}

function toolWindowBounds(
  workspace: Element | null | undefined,
  target?: Element,
) {
  return Array.from(workspace?.querySelectorAll(TOOL_WINDOW) ?? [])
    .filter(
      (panel) => (!target || !panel.contains(target)) && isActiveTarget(panel),
    )
    .map((panel) => panel.getBoundingClientRect())
    .filter((rect) => rect.width > 0 && rect.height > 0);
}

function isCoveredByToolWindow(element: Element, ring: RingBox) {
  const hit = document
    .elementsFromPoint?.(ring.left + ring.width / 2, ring.top + ring.height / 2)
    .find((candidate) => !candidate.closest(".tutorialHud"));
  const panel = hit?.closest(TOOL_WINDOW);
  return !!panel && !panel.contains(element);
}

function singlePromptAnchor(
  groups: {
    elements: Element[];
    box: RingBox | null;
    visibleBox: RingBox | null;
  }[],
  stroke: RingStroke,
) {
  let anchor: { element: Element; ring: RingBox } | undefined;
  for (const { elements, box, visibleBox } of groups) {
    if (!box) continue;
    for (const element of elements) {
      // Modal steps keep their target ring in the dialog and their prompt in the header.
      if (element.closest('[aria-modal="true"]')) continue;
      const ring =
        elements.length === 1
          ? visibleBox
          : measureTargetRing([element], stroke);
      if (
        !ring ||
        (elements.length > 1 && isCoveredByToolWindow(element, ring))
      )
        continue;
      if (anchor) return undefined;
      anchor = { element, ring };
    }
  }
  return anchor;
}

type PromptBox = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

/** Fit the card against one box, keeping the game bar, dock and other tools clear. */
function fitPrompt(
  box: PromptBox,
  width: number,
  height: number,
  bounds: Bounds,
  coveredWindows: DOMRect[],
  preferSide: boolean,
): PromptPlacement | undefined {
  const centerX = box.left + box.width / 2;
  const centerY = box.top + box.height / 2;
  const clamp = (value: number, min: number, max: number) =>
    Math.max(min, Math.min(value, max));
  const alignedLeft = clamp(
    centerX - width / 2,
    bounds.left,
    bounds.right - width,
  );
  const alignedTop = clamp(
    centerY - height / 2,
    bounds.top,
    bounds.bottom - height,
  );
  const horizontalArrow = clamp(centerX - alignedLeft, 16, width - 16);
  const verticalArrow = clamp(centerY - alignedTop, 16, height - 16);
  const above = {
    side: "top",
    left: alignedLeft,
    top: box.top - PROMPT_GAP - height,
    arrow: horizontalArrow,
  } as const;
  const below = {
    side: "bottom",
    left: alignedLeft,
    top: box.bottom + PROMPT_GAP,
    arrow: horizontalArrow,
  } as const;
  const left = {
    side: "left",
    left: box.left - PROMPT_GAP - width,
    top: alignedTop,
    arrow: verticalArrow,
  } as const;
  const right = {
    side: "right",
    left: Math.max(box.right + PROMPT_GAP, bounds.left),
    top: alignedTop,
    arrow: verticalArrow,
  } as const;
  // Charts and wide panels read better alongside their explanation. Small controls use
  // the space above (the dock) or below (the app bar) first.
  const candidates = preferSide
    ? [left, right, above, below]
    : [above, below, left, right];
  return candidates.find(
    (candidate) =>
      candidate.left >= bounds.left &&
      candidate.left + width <= bounds.right &&
      candidate.top >= bounds.top &&
      candidate.top + height <= bounds.bottom &&
      coveredWindows.every(
        (panel) =>
          candidate.left + width <= panel.left ||
          candidate.left >= panel.right ||
          candidate.top + height <= panel.top ||
          candidate.top >= panel.bottom,
      ),
  );
}

/** Fit the box beside the ring, keeping the game bar and action dock clear. */
function placePrompt(
  prompt: HTMLElement,
  target: RingBox,
  element: Element,
): PromptPlacement | undefined {
  const { width, height } = prompt.getBoundingClientRect();
  const container = prompt.closest(".app_container");
  const frame = container?.getBoundingClientRect();
  const workspace = container?.querySelector(".base_main:not([inert])");
  const appBar = workspace?.querySelector("#appbar");
  const dock = workspace?.querySelector("#navfooter.gameActionDock");
  const rail = workspace?.querySelector(".desktopBuildRail");
  const dockRect = dock?.getBoundingClientRect();
  const railRect = rail?.getBoundingClientRect();
  const bounds = {
    left:
      Math.max(0, frame?.left ?? 0, railRect?.width ? railRect.right : 0) +
      PROMPT_EDGE,
    right:
      Math.min(window.innerWidth, frame?.right ?? window.innerWidth) -
      PROMPT_EDGE,
    top:
      Math.max(
        0,
        frame?.top ?? 0,
        appBar?.getBoundingClientRect().bottom ?? 0,
      ) + PROMPT_EDGE,
    bottom:
      Math.min(
        window.innerHeight,
        frame?.bottom ?? window.innerHeight,
        dockRect?.height ? dockRect.top : window.innerHeight,
      ) - PROMPT_EDGE,
  };
  if (
    !width ||
    !height ||
    width > bounds.right - bounds.left ||
    height > bounds.bottom - bounds.top
  )
    return;

  // Leave the tool’s neighboring controls reachable when the target is a readout or chart.
  // If the whole window has no room, sit next to the highlighted control itself.
  const coveredWindows = toolWindowBounds(workspace, element);
  const ringBox: PromptBox = {
    left: target.left,
    top: target.top,
    right: target.left + target.width,
    bottom: target.top + target.height,
    width: target.width,
    height: target.height,
  };
  const windowRect = element.closest(TOOL_WINDOW)?.getBoundingClientRect();
  const windowBox =
    windowRect && windowRect.width > 0 && windowRect.height > 0
      ? {
          left: windowRect.left,
          top: windowRect.top,
          right: windowRect.right,
          bottom: windowRect.bottom,
          width: windowRect.width,
          height: windowRect.height,
        }
      : undefined;
  if (windowBox) {
    return (
      fitPrompt(windowBox, width, height, bounds, coveredWindows, true) ??
      fitPrompt(ringBox, width, height, bounds, coveredWindows, false)
    );
  }
  const preferSide =
    ringBox.left + ringBox.width / 2 < bounds.left ||
    (ringBox.width >= width * 0.8 && ringBox.height >= 80);
  return fitPrompt(ringBox, width, height, bounds, coveredWindows, preferSide);
}

function applyPromptPlacement(
  prompt: HTMLElement,
  placement?: PromptPlacement,
) {
  if (!placement) {
    delete prompt.dataset.placement;
    prompt.style.removeProperty("--tutorial-left");
    prompt.style.removeProperty("--tutorial-top");
    prompt.style.removeProperty("--tutorial-arrow");
    return;
  }
  prompt.dataset.placement = placement.side;
  prompt.style.setProperty("--tutorial-left", `${placement.left}px`);
  prompt.style.setProperty("--tutorial-top", `${placement.top}px`);
  prompt.style.setProperty("--tutorial-arrow", `${placement.arrow}px`);
}

function isAnchorable(element: HTMLElement | null): element is HTMLElement {
  return (
    !!element &&
    isActiveTarget(element) &&
    element.getBoundingClientRect().width > 0 &&
    element.getBoundingClientRect().height > 0
  );
}

/**
 * Dock under the speed controls. A clear spot beside an open tool is preferred, but the card
 * still takes this fixed corner when every clear spot is gone — it must not push the game down.
 */
function anchorCardPlacement(prompt: HTMLElement): PromptPlacement | undefined {
  const container = prompt.closest(".app_container");
  const workspace = container?.querySelector(".base_main:not([inert])");
  if (!workspace || !container) return;
  const speed = workspace.querySelector<HTMLElement>("#speedChangeButtons");
  const anchor = isAnchorable(speed)
    ? speed
    : workspace.querySelector<HTMLElement>("#appbar");
  if (!isAnchorable(anchor)) return;
  const bar = anchor.getBoundingClientRect();
  const card = prompt.getBoundingClientRect();
  if (!card.width || !card.height) return;
  const frame = container.getBoundingClientRect();
  const minLeft = Math.max(0, frame.left) + PROMPT_EDGE;
  const maxLeft = Math.max(
    minLeft,
    Math.min(window.innerWidth, frame.right) - PROMPT_EDGE - card.width,
  );
  const top = bar.bottom + PROMPT_GAP;
  const preferred = Math.max(
    minLeft,
    Math.min(bar.right - card.width, maxLeft),
  );

  const panels = toolWindowBounds(workspace).filter(
    (panel) => panel.top < top + card.height && panel.bottom > top,
  );
  const candidates = [
    preferred,
    ...panels.flatMap((panel) => [
      panel.left - card.width - PROMPT_GAP,
      panel.right + PROMPT_GAP,
    ]),
  ];
  candidates.sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred));
  const clear = candidates.find(
    (x) =>
      x >= minLeft &&
      x <= maxLeft &&
      panels.every((panel) => x + card.width <= panel.left || x >= panel.right),
  );
  const left = clear ?? preferred;
  return {
    side: "bottom",
    left,
    top,
    arrow: Math.max(
      16,
      Math.min(bar.left + bar.width / 2 - left, card.width - 16),
    ),
  };
}

/** Reveal a newly mounted objective once, without taking scrolling away from the player. */
function revealTarget(element: Element) {
  const buildOption = element.closest("[data-build-option]");
  for (
    let parent = element.parentElement;
    parent;
    parent = parent.parentElement
  ) {
    const style = window.getComputedStyle(parent);
    if (
      !/(auto|scroll)/.test(style.overflowY) ||
      parent.scrollHeight <= parent.clientHeight
    ) {
      continue;
    }
    const box = parent.getBoundingClientRect();
    let top = Math.max(0, box.top);
    let bottom = Math.min(window.innerHeight, box.bottom);
    // Stay between the scroller's pinned controls.
    for (const { element: child, style: childStyle } of stickyChildren(
      parent,
      element,
    )) {
      const bar = child.getBoundingClientRect();
      if (childStyle.bottom !== "auto" && childStyle.bottom !== "")
        bottom = Math.min(bottom, bar.top);
      if (childStyle.top !== "auto" && childStyle.top !== "")
        top = Math.max(top, bar.bottom);
    }
    const target = element.getBoundingClientRect();
    const dock = overlappingDock(element);
    if (dock && dock.top > top) bottom = Math.min(bottom, dock.top);
    const optionBounds = parent.contains(buildOption)
      ? buildOption?.getBoundingClientRect()
      : undefined;
    // Show the relevant technology before its site button, even when the whole card cannot fit.
    if (
      optionBounds &&
      (optionBounds.top < top || optionBounds.bottom > bottom)
    ) {
      parent.scrollTop += optionBounds.top - top;
    } else if (target.top < top || target.height > bottom - top) {
      parent.scrollTop += target.top - top;
    } else if (target.bottom > bottom) {
      parent.scrollTop += target.bottom - bottom;
    }
  }
}

/**
 * A non-modal tutorial objective that leaves the game visible and interactive.
 *
 * Target treatment is presentation-only and cleaned up whenever the step changes.
 */
export default function TutorialHud({
  desktop,
  onBack,
  onExitTour,
  onNext,
  nextDisabled = false,
  onPractice,
  onInspectResult,
  onAutoAdvance,
  step,
  stepIndex,
  chapter,
  totalSteps,
  canGoBack,
  reviewNextLabel,
}: TutorialHudProps): React.JSX.Element {
  const controllerInput = useControllerInput();
  const {
    action: resolvedAction,
    content,
    target,
  } = resolveStep(step, desktop);
  const action = tutorialInputText(resolvedAction, controllerInput);
  const reviewing = reviewNextLabel !== undefined;
  const gated = isGatedStep(step);
  // Next is the step's main button only when it's the only way forward. A step that also
  // advances on an in-game deed keeps it as a quiet fallback, so the ringed control is the one
  // thing on screen asking to be tapped
  const requiresNext =
    reviewing || (!gated && !step.continueOn && !step.continueOnClick);
  const inspectFirst = Boolean(onInspectResult);
  const emphasizeNext = requiresNext && !inspectFirst;
  const cue = requiresNext
    ? EyeIcon
    : controllerInput
      ? undefined
      : HandTapIcon;
  // Clear before paint, including when Back returns to a previously highlighted step.
  const [attentionReady, setAttentionReady] = React.useState(false);
  React.useLayoutEffect(() => {
    setAttentionReady(false);
    if (!emphasizeNext || reviewing || nextDisabled) return;
    const timer = window.setTimeout(() => setAttentionReady(true), 6000);
    return () => window.clearTimeout(timer);
  }, [step, stepIndex, emphasizeNext, reviewing, nextDisabled]);
  const showBarSweep = emphasizeNext && desktop && attentionReady;
  const nextLabel =
    reviewNextLabel ?? (onPractice ? "Continue" : (step.nextLabel ?? "Next"));
  const showActionIcons = desktop || !onPractice;
  const progressText = `${stepIndex + 1} of ${totalSteps}`;
  const advanceOnClick = onAutoAdvance ?? onNext;
  const nextControl = React.useRef<HTMLButtonElement>(null);
  const inspectControl = React.useRef<HTMLButtonElement>(null);
  const prompt = React.useRef<HTMLElement>(null);
  // Hidden until a targeted desktop card can be placed, so it never flashes in the header.
  const [awaitingTarget, setAwaitingTarget] = React.useState(
    () => desktop && Boolean(target),
  );
  const awaitingTargetRef = React.useRef(awaitingTarget);
  const setAwaiting = React.useCallback((next: boolean) => {
    if (awaitingTargetRef.current === next) return;
    awaitingTargetRef.current = next;
    setAwaitingTarget(next);
  }, []);

  React.useEffect(() => {
    if (!controllerInput || awaitingTarget) return;
    const preferTarget =
      !requiresNext && !!step.continueOnClick && !inspectFirst;
    const button = inspectControl.current ?? nextControl.current;
    const selector =
      step.controllerFocusTarget ?? step.continueOnClick ?? target;
    if (button?.disabled || (!button && !selector)) return;
    const objectiveControls = (scope: HTMLElement) => {
      if (!selector) return [];
      try {
        const elements = scope.matches(selector)
          ? [scope]
          : scope.querySelectorAll<HTMLElement>(selector);
        return Array.from(elements).flatMap((element) =>
          visibleControls(element, { tabStopsOnly: false }),
        );
      } catch {
        return [];
      }
    };
    let previous: HTMLElement | undefined;
    const focusObjective = () => {
      const scope = inputScope();
      if (
        previous &&
        scope.contains(previous) &&
        isVisibleInputElement(previous) &&
        !previous.matches(":disabled,[aria-disabled=true]") &&
        (button || (selector && previous.closest(selector)))
      )
        return;
      const objective =
        !button || preferTarget ? objectiveControls(scope)[0] : undefined;
      const control =
        objective ??
        (button &&
          scope.contains(button) &&
          isVisibleInputElement(button) &&
          button);
      if (!control) return;
      control.focus({ preventScroll: true });
      if (document.activeElement === control) {
        if (previous) delete previous.dataset.tutorialControllerObjective;
        control.dataset.tutorialControllerObjective = "";
        previous = control;
        if (button) observer.disconnect();
      }
    };
    // A card transition, popup, or multi-action objective can replace the available control.
    // Recheck after the commit without taking focus back while its original control still works.
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        focusObjective();
      });
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributeFilter: [
        "aria-disabled",
        "aria-expanded",
        "aria-hidden",
        "aria-selected",
        "disabled",
        "hidden",
        "inert",
        "data-project-site",
      ],
    });
    schedule();
    return () => {
      if (previous) delete previous.dataset.tutorialControllerObjective;
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [
    controllerInput,
    requiresNext,
    step.controllerFocusTarget,
    step.continueOnClick,
    stepIndex,
    target,
    inspectFirst,
    nextDisabled,
    awaitingTarget,
  ]);

  React.useEffect(() => {
    if (!step.continueOnClick || gated || reviewing) {
      return;
    }
    let active = true;
    const onClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      const control = target.closest(step.continueOnClick!);
      if (!control || control.matches(":disabled, [aria-disabled='true']")) {
        return;
      }
      // Capture the current step before React handles the control. Cancel if its normal
      // action already advanced the tutorial or unmounted this objective.
      queueMicrotask(() => {
        if (active && !event.defaultPrevented) {
          active = false;
          advanceOnClick();
        }
      });
    };
    document.addEventListener("click", onClick, true);
    return () => {
      active = false;
      document.removeEventListener("click", onClick, true);
    };
  }, [step.continueOnClick, gated, reviewing, advanceOnClick]);

  React.useLayoutEffect(() => {
    const promptElement = desktop ? prompt.current : null;
    if (!desktop) setAwaiting(false);
    let placement: PromptPlacement | undefined;
    const applyIfChanged = (next: PromptPlacement | undefined) => {
      if (
        !promptElement ||
        (next?.side === placement?.side &&
          next?.left === placement?.left &&
          next?.top === placement?.top &&
          next?.arrow === placement?.arrow)
      )
        return;
      applyPromptPlacement(promptElement, next);
      placement = next;
    };
    if (!target) {
      // A step with no target takes no row of its own on desktop: the card docks under
      // the speed controls instead of pushing the game down.
      setAwaiting(false);
      if (!promptElement) return;
      let frame = 0;
      const sync = () => applyIfChanged(anchorCardPlacement(promptElement));
      sync();
      if (typeof window.requestAnimationFrame === "function") {
        const tick = () => {
          sync();
          frame = window.requestAnimationFrame(tick);
        };
        frame = window.requestAnimationFrame(tick);
      }
      return () => {
        if (frame) window.cancelAnimationFrame(frame);
        applyPromptPlacement(promptElement);
      };
    }
    try {
      document.querySelector(target);
    } catch {
      // An invalid selector must not take down the game or objective HUD.
      setAwaiting(false);
      return;
    }

    // The visible cue is a ring overlay, one per target. It lives on <body> rather than
    // outlining the control itself: an outline draws outside the element's box, so any
    // clipping ancestor -- a pane, a card, the viewport -- cut its sides wherever a control
    // ran edge to edge. The ring hugs the control instead, so every side stays visible.
    const rings = new Map<Element, HTMLElement>();
    let revealElement: Element | undefined;
    let revealAt: number | undefined;
    let reminding = false;
    const targetWaitUntil = performance.now() + TARGET_APPEAR_WAIT_MS;
    let hasShownPrompt = false;
    const release = (element: Element, ring: HTMLElement) => {
      element.classList.remove("tutorialTarget", "tutorialTargetReminder");
      ring.remove();
      rings.delete(element);
    };

    // Targets are looked up again on every pass, not just when the step starts: a control can
    // mount after the step begins (a list that is still loading) or be replaced by a new node
    // (the layout switching between phone and panes), and the cue must follow it there.
    const sync = () => {
      const current = new Set(
        Array.from(document.querySelectorAll(target)).filter(isActiveTarget),
      );
      rings.forEach((ring, element) => {
        if (!current.has(element)) {
          release(element, ring);
        }
      });
      current.forEach((element) => {
        // React may replace className on an existing target (for example when a
        // facility's arrival animation ends). Keep its hooks alongside the live ring.
        element.classList.add("tutorialTarget");
        if (reminding) {
          element.classList.add("tutorialTargetReminder");
        }
        if (rings.has(element)) {
          return;
        }
        const ring = document.createElement("div");
        ring.className = "tutorialTargetRing";
        ring.setAttribute("aria-hidden", "true");
        ring.setAttribute("data-testid", "tutorial-target-ring");
        if (requiresNext) {
          ring.classList.add("tutorialTargetRing-static");
        } else if (reminding) {
          ring.classList.add("tutorialTargetRingPulse");
        } else {
          // One pulse the moment the step starts draws the eye to where the action is
          ring.classList.add("tutorialTargetRingIntro");
        }
        document.body.appendChild(ring);
        rings.set(element, ring);
      });
      // A shop may highlight every purchase button. Reveal its first choice rather than
      // scrolling through all choices and leaving the player at the bottom of the shop.
      const firstTarget = Array.from(current).find((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });
      if (firstTarget !== revealElement) {
        revealElement = firstTarget;
        // Card transitions temporarily keep both trees mounted. Let their layout settle.
        revealAt = performance.now() + 450;
      }
      if (
        revealElement &&
        revealAt !== undefined &&
        performance.now() >= revealAt
      ) {
        revealAt = undefined;
        revealTarget(revealElement);
      }
      // Measure every ring before moving any, so one ring's write does not force a fresh
      // layout for the next one's read. Touching targets share the first one's ring.
      const first = rings.values().next();
      const style = first.done
        ? undefined
        : window.getComputedStyle(first.value);
      const stroke = {
        line: parseFloat(style?.borderTopWidth ?? "") || 3,
        gap:
          parseFloat(style?.getPropertyValue("--tutorial-ring-gap") ?? "") || 0,
      };
      const groups = groupTouchingTargets(Array.from(rings.keys())).map(
        (elements) => {
          const box = measureTargetRing(elements, stroke);
          const visibleBox =
            box && !isCoveredByToolWindow(elements[0], box) ? box : null;
          return { elements, box, visibleBox };
        },
      );
      if (promptElement) {
        // Wait only for the initial target. Closing an inspector after the card is
        // visible should dock it immediately and keep its focused controls available.
        const waiting =
          !hasShownPrompt &&
          current.size === 0 &&
          performance.now() < targetWaitUntil;
        setAwaiting(waiting);
        if (waiting) {
          applyIfChanged(undefined);
        } else {
          hasShownPrompt = true;
          const anchor = singlePromptAnchor(groups, stroke);
          const beside = anchor
            ? placePrompt(promptElement, anchor.ring, anchor.element)
            : undefined;
          // Beside the highlight when it fits. Otherwise a fixed corner under speed,
          // never a row above the game.
          applyIfChanged(beside ?? anchorCardPlacement(promptElement));
        }
      }
      groups.forEach(({ elements, visibleBox }) =>
        elements.forEach((element, index) =>
          applyTargetRing(rings.get(element)!, index === 0 ? visibleBox : null),
        ),
      );
    };

    // Follow scrolling, pane drags and animated layout on every paint. Throttling these
    // fixed overlays makes them trail the controls they frame, particularly while scrolling.
    // Keep the measurements outside React and batch reads before writes above.
    let frame = 0;
    sync();
    // Some responsive changes reuse the same target node. Re-reveal once after the
    // resize settles, just as for a replacement node, without reacting to user scroll.
    const onResize = () => {
      revealAt = performance.now() + 450;
    };
    window.addEventListener("resize", onResize);
    if (typeof window.requestAnimationFrame === "function") {
      const tick = () => {
        sync();
        frame = window.requestAnimationFrame(tick);
      };
      frame = window.requestAnimationFrame(tick);
    }

    // A manual step's ring identifies what to read; only Next asks for action.
    const reminder = requiresNext
      ? undefined
      : window.setTimeout(() => {
          reminding = true;
          rings.forEach((ring, element) => {
            element.classList.add("tutorialTargetReminder");
            ring.classList.remove("tutorialTargetRingIntro");
            ring.classList.add("tutorialTargetRingPulse");
          });
        }, 10_000);

    return () => {
      window.clearTimeout(reminder);
      window.removeEventListener("resize", onResize);
      if (frame) {
        window.cancelAnimationFrame(frame);
      }
      rings.forEach((ring, element) => release(element, ring));
      if (promptElement) applyPromptPlacement(promptElement);
    };
  }, [step, target, requiresNext, desktop, setAwaiting]);

  return (
    <section
      ref={prompt}
      className={`tutorialHud${desktop ? " tutorialHud-desktop" : ""}${step.capstone && !reviewing ? " tutorialHud-capstone" : ""}${step.nextLabel && !reviewing ? " tutorialHud-namedAction" : ""}`}
      aria-labelledby="tutorial-step-title"
      data-tutorial-pending={awaitingTarget ? "" : undefined}
    >
      {showBarSweep && (
        <span
          key={stepIndex}
          className="tutorialHudSweep"
          data-testid="tutorial-hud-sweep"
          aria-hidden
        />
      )}
      <div className="tutorialHudHeader">
        <Typography id="tutorial-step-title" component="h2" variant="subtitle2">
          {chapter ||
            (reviewing
              ? "Reviewing"
              : step.capstone
                ? "Your turn"
                : "Step")}{" "}
          {/* aria-label is ignored on a plain span, so the spoken form is real hidden text */}
          <span className="tutorialHudStepCount">
            <span aria-hidden="true">
              {stepIndex + 1}/{totalSteps}
            </span>
            <span className="tutorialHudVisuallyHidden">{progressText}</span>
          </span>
        </Typography>
      </div>

      <div className="tutorialHudBody">
        <div className="tutorialHudContent" aria-live="polite">
          {/* Keyed inside the live region so the region itself persists and keeps announcing */}
          <div key={stepIndex} className="tutorialHudStep">
            {content}
            <p className="tutorialHudAction">
              {cue && <AppIcon glyph={cue} fontSize="small" aria-hidden />}
              <span>{action}</span>
            </p>
            {onInspectResult && (
              <Button
                ref={inspectControl}
                size="small"
                variant="contained"
                sx={{
                  minHeight: 40,
                  "@media (pointer: coarse)": { minHeight: 44 },
                }}
                onClick={onInspectResult}
              >
                Show results
              </Button>
            )}
          </div>
          <TutorialPrediction step={step.id} reviewing={reviewing} />
        </div>
      </div>

      <div className="tutorialHudFooter">
        {(onPractice || onExitTour) && (
          <Button
            className="tutorialHudDismiss"
            color="primary"
            size="small"
            onClick={onPractice ?? onExitTour}
          >
            {onPractice ? "Practice" : "Exit tour"}
          </Button>
        )}
        <span className="tutorialHudFooterSpacer" />
        {canGoBack && (
          <Button
            className="tutorialHudNav"
            color="primary"
            size="small"
            variant="outlined"
            startIcon={
              showActionIcons ? <AppIcon glyph={ArrowLeftIcon} /> : undefined
            }
            onClick={onBack}
          >
            Back
          </Button>
        )}
        {(reviewing || !gated) && (
          <Button
            ref={nextControl}
            className="tutorialHudNav"
            color="primary"
            size="small"
            variant={emphasizeNext ? "contained" : "text"}
            endIcon={
              requiresNext && showActionIcons ? (
                <AppIcon glyph={ArrowRightIcon} weight="bold" />
              ) : undefined
            }
            disabled={nextDisabled}
            onClick={onNext}
          >
            {/* Restart the cue each step while the button keeps keyboard focus. */}
            {emphasizeNext && !desktop && attentionReady && (
              <span
                key={stepIndex}
                className="tutorialHudNextPulse"
                data-testid="tutorial-next-pulse"
                aria-hidden
              />
            )}
            {nextLabel}
          </Button>
        )}
      </div>
    </section>
  );
}
