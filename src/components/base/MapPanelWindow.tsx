import * as React from "react";
import { IconButton } from "@mui/material";
import { Tooltip } from "./ThemedTooltip";
import AppIcon from "./AppIcon";
import { PushPinIcon } from "@phosphor-icons/react/dist/csr/PushPin";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import { ChevronLeftGlyph } from "./Glyphs";
import { getStorageJson, setStorageKeyValue } from "../../LocalStorage";
import { isControllerKey } from "../../desktop/InputNavigation";
import {
  cancelRememberedScrollOnPath,
  useRememberedScroll,
  useToolState,
} from "./GameToolMemory";
import {
  useGameWorkspaceLayout,
  MapWindowFrontContext,
  MapWorkspacePanelContext,
} from "./GameWorkspaceContext";
import ConceptIcon from "./ConceptIcon";
import { hasVisibleEscapeOverlay } from "./VisibleEscapeOverlay";
import { revealControl } from "./RevealControl";
import { primaryAction } from "./dialogFocus";

type Size = { width: number; height: number };
type WindowPin = { pinned: boolean; onTogglePin: () => void };
export const ProjectPinContext = React.createContext<WindowPin | undefined>(
  undefined,
);
// Coordinates stay relative to the tray even when a rail covers its left edge.
type WindowArea = Size & { left?: number };
const availableWidth = (area: WindowArea) =>
  Math.max(0, area.width - (area.left ?? 0));
type MapWindowLayout = WindowPin & {
  area: WindowArea;
  defaultWidth: number;
  scale: number;
  /** Zero is the active work area. Pinned tools fill columns to its left. */
  slot: number;
};
type Rect = Size & { x: number; y: number };
const RESIZE_EDGES = ["n", "ne", "e", "se", "s", "sw", "w", "nw"] as const;
type Operation = "move" | (typeof RESIZE_EDGES)[number];
type Gesture = {
  operation: Operation;
  pointerId: number;
  x: number;
  y: number;
  start: Rect;
  latest?: Rect;
};

export function useMapWindowArea(ref: React.RefObject<HTMLElement>) {
  const [size, setSize] = React.useState<Size>({ width: 0, height: 0 });
  React.useLayoutEffect(() => {
    const area = ref.current;
    if (!area) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = area;
      setSize((previous) =>
        previous.width === width && previous.height === height
          ? previous
          : { width, height },
      );
    };
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(measure);
    observer?.observe(area);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [ref]);
  return size;
}

function readRect(key: string): Rect | undefined {
  const value = getStorageJson<Rect>(key, { x: 0, y: 0, width: 0, height: 0 });
  if (
    [value.x, value.y, value.width, value.height].every(Number.isFinite) &&
    value.width > 0 &&
    value.height > 0
  )
    return value;
}

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(value, max));

function fit(rect: Rect, area: WindowArea, minimum: Size): Rect {
  const width = clamp(rect.width, minimum.width, availableWidth(area));
  const height = clamp(rect.height, minimum.height, area.height);
  return {
    width,
    height,
    x: clamp(rect.x, area.left ?? 0, area.width - width),
    y: clamp(rect.y, 0, area.height - height),
  };
}

function adjust(
  start: Rect,
  dx: number,
  dy: number,
  operation: Operation,
  area: WindowArea,
  minimum: Size,
): Rect {
  if (operation === "move")
    return fit({ ...start, x: start.x + dx, y: start.y + dy }, area, minimum);

  const right = start.x + start.width;
  const bottom = start.y + start.height;
  const x = operation.includes("w")
    ? clamp(start.x + dx, area.left ?? 0, right - minimum.width)
    : start.x;
  const y = operation.includes("n")
    ? clamp(start.y + dy, 0, bottom - minimum.height)
    : start.y;
  const endX = operation.includes("e")
    ? clamp(right + dx, start.x + minimum.width, area.width)
    : right;
  const endY = operation.includes("s")
    ? clamp(bottom + dy, start.y + minimum.height, area.height)
    : bottom;

  return { x, y, width: endX - x, height: endY - y };
}

/** Shared by a loading panel and the panel that replaces it, set once focus has been taken.
 * To the player the two are one opening, so the replacement must not take focus again. */
export const ProjectFocusHandoff = React.createContext<
  React.MutableRefObject<boolean> | undefined
>(undefined);

const ARROW_KEYS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
const WINDOW_SHORTCUTS = [
  ...ARROW_KEYS,
  ...ARROW_KEYS.map((key) => `Shift+${key}`),
].join(" ");

export function focusMapPanelEntry(
  heading: HTMLElement | null | undefined,
  body?: HTMLElement | null,
  catalogue?: boolean,
) {
  const action =
    document.documentElement.dataset.controllerInput === "true"
      ? primaryAction(
          body,
          catalogue ? ".buildFacilities .cardList .buy-button" : undefined,
        )
      : undefined;
  (action ?? heading)?.focus({ preventScroll: true });
  if (action) {
    cancelRememberedScrollOnPath(action);
    revealControl(action);
  }
}

export default function MapPanelWindow({
  tool,
  label,
  icon,
  stackingIndex = 0,
  front = true,
  floating,
  onRaise,
  onClose,
  onBack,
  project,
  children,
}: {
  tool: string;
  label: string;
  icon: React.ReactNode;
  stackingIndex?: number;
  front?: boolean;
  floating?: MapWindowLayout;
  onRaise?: (toClose: boolean) => void;
  onClose: (dismissedBy?: KeyboardEvent) => void;
  onBack?: () => void;
  project?: {
    catalogue: boolean;
    focusKey: React.Key;
    selectingSite?: boolean;
    headerRef?: React.Ref<HTMLElement>;
    pin?: WindowPin;
    siteLabel?: string;
  };
  children: React.ReactNode;
}) {
  const storageKey = `electrify.mapWindow.${tool}`;
  const [preferred, setPreferred] = useToolState(storageKey, () =>
    readRect(storageKey),
  );
  const [draft, setDraft] = React.useState<Rect>();
  const gesture = React.useRef<Gesture>();
  const title = React.useRef<HTMLHeadingElement>(null);
  const closeButton = React.useRef<HTMLButtonElement>(null);
  const body = React.useRef<HTMLDivElement>(null);
  useRememberedScroll(body, `workspace.${tool}.scroll`);
  const titleId = React.useId();
  const projectFocus = project?.focusKey;
  const catalogue = project?.catalogue;
  const handoff = React.useContext(ProjectFocusHandoff);
  // The key this panel opened with, until the first time it changes.
  const openingFocus = React.useRef(projectFocus);
  React.useLayoutEffect(() => {
    if (openingFocus.current !== projectFocus) openingFocus.current = undefined;
    // Removing the loading panel drops focus to the body. Focus anywhere else was
    // moved there by the player while the planner loaded, so leave it with them.
    if (
      openingFocus.current !== undefined &&
      handoff?.current &&
      document.activeElement !== document.body
    )
      return;
    // The panel can remount or change project while the player has a menu or dialog open
    // above it. Taking focus then strands the player outside that overlay, which restores
    // it to its own container instead of the control they chose. Only a modal surface
    // outside the panel counts: the size popover and technology preview never take over focus.
    if (
      projectFocus !== undefined &&
      !hasVisibleEscapeOverlay(title.current?.closest(".gameToolPanel"), true)
    ) {
      focusMapPanelEntry(title.current, body.current, catalogue);
      if (handoff) handoff.current = true;
    }
  }, [projectFocus, catalogue, handoff]);
  const area = floating?.area;
  const scale = floating?.scale ?? 1;
  const minimum = {
    width: area ? Math.min(320 * scale, availableWidth(area)) : 0,
    height: Math.min((project ? 320 : 240) * scale, area?.height ?? 0),
  };
  // Cascade additional comparisons when the map has no room for another column.
  const columnStep = floating ? floating.defaultWidth + 12 * scale : 0;
  const cascade =
    floating &&
    area &&
    floating.slot * columnStep + floating.defaultWidth > availableWidth(area);
  const rect =
    floating && area && area.width > 0 && area.height > 0
      ? fit(
          draft ??
            preferred ?? {
              x:
                area.width -
                floating.defaultWidth -
                floating.slot * (cascade ? 20 * scale : columnStep),
              y: cascade ? floating.slot * 24 * scale : 0,
              width: floating.defaultWidth,
              // Reserve enough space to drag and grow a window.
              height:
                tool === "INSIGHTS" && scale > 1
                  ? area.height
                  : Math.round(area.height * 0.78),
            },
          area,
          minimum,
        )
      : undefined;

  // A restored window can be anywhere in the tray. Only slide it from a touching edge.
  const entryEdge =
    !preferred ||
    !floating ||
    (rect && area && rect.x + rect.width >= area.width)
      ? "right"
      : rect && rect.x === (area?.left ?? 0)
        ? "left"
        : undefined;

  const remember = (next: Rect, start: Rect) => {
    if (
      !area ||
      (next.x === start.x &&
        next.y === start.y &&
        next.width === start.width &&
        next.height === start.height)
    )
      return;
    // A smaller viewport can temporarily clamp the saved rectangle. Keep any
    // fields the player did not adjust so the larger layout can restore them.
    const previous = preferred ?? start;
    const saved = {
      x: next.x === start.x ? previous.x : next.x,
      y: next.y === start.y ? previous.y : next.y,
      width: next.width === start.width ? previous.width : next.width,
      height: next.height === start.height ? previous.height : next.height,
    };
    const fitted = fit(saved, area, minimum);
    // Resizing can create space for a previously clamped position. Keep the
    // visible corner anchored if that saved position would make the window jump.
    if (fitted.x !== next.x) saved.x = next.x;
    if (fitted.y !== next.y) saved.y = next.y;
    setPreferred(saved);
    setStorageKeyValue(storageKey, saved);
  };
  const begin = (
    event: React.PointerEvent<HTMLElement>,
    operation: Operation,
  ) => {
    if (!rect || !event.isPrimary || event.button !== 0 || gesture.current)
      return;
    if (operation === "move" && (event.target as Element).closest("button"))
      return;
    event.preventDefault();
    title.current?.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = {
      operation,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      start: rect,
    };
  };
  const update = (event: React.PointerEvent<HTMLElement>) => {
    const active = gesture.current;
    if (!area || active?.pointerId !== event.pointerId) return;
    const dx = event.clientX - active.x;
    const dy = event.clientY - active.y;
    if (!active.latest && !dx && !dy) return;
    active.latest = adjust(
      fit(active.start, area, minimum),
      dx,
      dy,
      active.operation,
      area,
      minimum,
    );
    return active.latest;
  };
  const end = (event: React.PointerEvent<HTMLElement>) => {
    const active = gesture.current;
    if (active?.pointerId !== event.pointerId) return;
    const final = event.type === "pointerup" ? update(event) : active.latest;
    gesture.current = undefined;
    if (final && area && event.type !== "pointercancel")
      remember(fit(final, area, minimum), fit(active.start, area, minimum));
    setDraft(undefined);
  };
  const pin = floating ?? project?.pin;
  const pinLabel = project ? "Build" : label;
  const movable = !!floating;
  React.useLayoutEffect(() => {
    if (movable) return;
    gesture.current = undefined;
    setDraft(undefined);
  }, [movable]);
  const keyAdjust = (event: React.KeyboardEvent<HTMLElement>) => {
    if (
      !rect ||
      !area ||
      // Controller arrows traverse the panel. Physical arrows move or resize it.
      isControllerKey(event.nativeEvent) ||
      gesture.current ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      !ARROW_KEYS.includes(event.key)
    )
      return;
    event.preventDefault();
    const step = 16 * scale;
    const dx =
      event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
    const dy =
      event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
    remember(
      adjust(rect, dx, dy, event.shiftKey ? "se" : "move", area, minimum),
      rect,
    );
  };

  const raiseFrom = (event: React.SyntheticEvent<HTMLElement>) => {
    const target = event.target;
    if (target instanceof Node && event.currentTarget.contains(target))
      onRaise?.(closeButton.current?.contains(target) ?? false);
  };

  return (
    <section
      id={`tool-${tool}`}
      className={
        project
          ? `gameToolPanel tileWorkspaceSurface ${project.catalogue ? "tileWorkspaceBuilding" : "tileWorkspaceProject"}`
          : "gameToolPanel"
      }
      role={project && !project.catalogue ? "dialog" : undefined}
      aria-modal={project?.selectingSite ? false : undefined}
      data-resizable={floating ? "true" : undefined}
      aria-label={project ? undefined : label}
      aria-labelledby={project ? titleId : undefined}
      data-game-tool={tool}
      data-entry-edge={entryEdge}
      data-map-window-front={project && !floating ? undefined : front}
      style={
        rect && {
          left: rect.x,
          top: rect.y,
          width: rect.width,
          height: rect.height,
          zIndex: project ? undefined : stackingIndex,
        }
      }
      onPointerDownCapture={(event) => {
        if (event.button === 0) raiseFrom(event);
      }}
      onFocusCapture={raiseFrom}
      onPointerMove={(event) => {
        const next = update(event);
        if (next) setDraft(next);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onKeyDown={
        project &&
        ((event) => {
          if (
            event.key !== "Escape" ||
            event.defaultPrevented ||
            hasVisibleEscapeOverlay()
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          onClose(event.nativeEvent);
        })
      }
    >
      <header
        className="gameToolHeader"
        ref={project?.headerRef}
        onPointerDown={(event) => begin(event, "move")}
      >
        {onBack && (
          <IconButton
            color="primary"
            aria-label="Back to programs"
            onClick={onBack}
          >
            <ChevronLeftGlyph />
          </IconButton>
        )}
        <Tooltip
          title={
            floating
              ? "Move with the arrow keys. Resize with Shift and the arrow keys."
              : undefined
          }
          describeChild
        >
          <h2
            id={titleId}
            className="gameToolTitle"
            tabIndex={floating ? 0 : -1}
            aria-keyshortcuts={floating ? WINDOW_SHORTCUTS : undefined}
            onKeyDown={keyAdjust}
            ref={title}
          >
            {icon && <span className="gameToolTitleIcon">{icon}</span>}
            {label}
          </h2>
        </Tooltip>
        {pin && (
          <Tooltip
            title={
              pin.pinned
                ? "Unpin " + pinLabel
                : floating
                  ? "Keep " + pinLabel + " open when switching tools"
                  : "Keep the Build rail open"
            }
            describeChild
          >
            <IconButton
              color="primary"
              aria-label={`Pin ${pinLabel}`}
              aria-pressed={pin.pinned}
              onClick={pin.onTogglePin}
            >
              <AppIcon
                glyph={PushPinIcon}
                weight={pin.pinned ? "fill" : "regular"}
              />
            </IconButton>
          </Tooltip>
        )}
        {project?.siteLabel && (
          <span className="gameToolSite">{project.siteLabel}</span>
        )}
        <IconButton
          aria-label={
            project && !project.catalogue ? "Close project" : `Close ${label}`
          }
          onClick={() => onClose()}
          ref={closeButton}
        >
          <AppIcon glyph={XIcon} weight="bold" />
        </IconButton>
      </header>
      <div
        className={project ? "gameToolBody tileWorkspaceBody" : "gameToolBody"}
        data-chart-viewport
        ref={body}
      >
        <MapWindowFrontContext.Provider value={front}>
          {children}
        </MapWindowFrontContext.Provider>
      </div>
      {floating &&
        RESIZE_EDGES.map((edge) => (
          <div
            key={edge}
            className="mapWindowResizeEdge"
            data-edge={edge}
            aria-hidden="true"
            onPointerDown={(event) => begin(event, edge)}
          />
        ))}
    </section>
  );
}

export function MapProjectPanel({
  title,
  siteLabel,
  catalogue,
  focusKey,
  selectingSite,
  onClose,
  children,
}: {
  title: string;
  siteLabel?: string;
  catalogue: boolean;
  focusKey: React.Key;
  selectingSite?: boolean;
  onClose: (dismissedBy?: KeyboardEvent) => void;
  children: React.ReactNode;
}) {
  const panel = React.useContext(MapWorkspacePanelContext);
  const headerRef = panel?.setProjectHeader;
  const pin = React.useContext(ProjectPinContext);
  const projectWindow = panel?.projectWindow;
  const scale = useGameWorkspaceLayout()?.scale ?? 1;
  return (
    <MapPanelWindow
      tool="BUILD_GENERATORS"
      front={projectWindow?.front}
      onRaise={projectWindow?.raise}
      floating={
        projectWindow &&
        pin && {
          ...pin,
          area: projectWindow.area,
          scale,
          slot: 0,
          defaultWidth: catalogue
            ? Math.min(680 * scale, projectWindow.area.width * 0.66)
            : 440 * scale,
        }
      }
      label={title}
      icon={catalogue && <ConceptIcon concept="build" decorative />}
      project={{
        catalogue,
        focusKey,
        selectingSite,
        headerRef,
        siteLabel,
        pin,
      }}
      onClose={onClose}
    >
      {children}
    </MapPanelWindow>
  );
}
