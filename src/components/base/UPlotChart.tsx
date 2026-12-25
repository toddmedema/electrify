import * as React from "react";
import { withoutNegativeZero } from "../../helpers/Format";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import {
  CHART_FONT_FAMILY,
  chartScale,
  eventMarkersPlugin,
  expandedChartOptions,
  hoverPoints,
  nowLinePlugin,
  showChartHover,
} from "./UPlotHelpers";
import {
  getInterfaceScale,
  subscribeInterfaceScale,
} from "../../InterfaceScale";
import { useControllerInput } from "../../desktop/InputPresentation";
import { useCurrency } from "./CurrencyContext";
import { ChartPresentationContext } from "./ChartPresentationContext";
import { ChartAnnotationsContext } from "./ChartAnnotationsContext";
import { ChartAxisAlignmentContext } from "./ChartAxisAlignment";
import {
  ChartViewportContext,
  ChartViewportRange,
  clampChartViewport,
  mixChartViewport,
  panChartViewport,
  rangesEqual,
  zoomChartViewport,
} from "./ChartViewportContext";

/** The operating system's reduce-motion setting, kept live as eased moves switch to jumps. */
function useReducedMotion(): boolean {
  const [reduced, setReduced] = React.useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  React.useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reduced;
}

/**
 * The React shell every chart in the game sits in.
 *
 * A uPlot instance is built once and then fed with `setData`, which is the whole reason for the
 * move off Victory: redrawing a canvas costs about a fortieth of what re-reconciling an SVG
 * element per point, per series and per decoration did on every tick.
 *
 * Options are built once too, so anything inside them that needs to see fresh props reads them
 * through the `getState` accessor rather than closing over a stale render.
 */

export interface BuildContext<S> {
  /** The newest render's values, whenever an option callback or plugin asks */
  getState: () => S;
  /**
   * Pane width over the 350-wide space the charts are described in. Victory scaled its whole
   * viewBox by this, so lengths and font sizes are multiplied by it to match.
   */
  scale: number;
  /** Canvas caption scale in an expanded inspection view. */
  fontScale?: number;
  /**
   * Optional chart-specific updater: refresh changed pixels and keep visible cursor hooks
   * current when retaining data. Other charts use the normal setData path.
   */
  registerDataUpdate?: (
    update: (plot: uPlot, data: uPlot.AlignedData) => void,
  ) => void;
}

export interface UPlotChartProps<S> {
  /** What the chart shows, read by screen readers instead of the pixels */
  ariaLabel: string;
  id?: string;
  /** Height in design units; see DESIGN_WIDTH */
  height?: number;
  /** Use `height` as measured pixels rather than a design height scaled with the width. */
  exactHeight?: boolean;
  /** Everything the option callbacks and plugins need, recomputed every render */
  state: S;
  data: uPlot.AlignedData;
  /** Optional unstacked values for the accessible label when the canvas needs cumulative data. */
  summaryData?: uPlot.AlignedData;
  /** Called once per plot. Width and height are filled in by this component. */
  buildOptions: (ctx: BuildContext<S>) => uPlot.Options;
  /** Change to force a rebuild, eg when the number of series changes */
  structureKey?: string | number;
  /** One tooltip covering every series at the hovered x */
  tooltip?: (idx: number, state: S, minute?: number) => string;
  /** Emphasize a final shortage row in blackout red. */
  highlightLastLine?: (idx: number, state: S) => boolean;
  /** Format a two-column breakdown, also available through the keyboard. */
  interactiveTooltip?: boolean;
  /**
   * Show the full hover breakdown below the plot. Keyboard selection uses scrollable details.
   */
  tooltipBelow?: boolean;
  /** Keep longer hover text clear of short plots and scroll pane clipping. */
  tooltipOutside?: boolean;
  /**
   * Charts sharing this key share a cursor: hovering one puts a crosshair at the same x on all
   * of them. Only for charts drawn against the same x scale, one above another. Numbers stay
   * with the pointer -- five tooltips at once would cover the data they are about.
   */
  syncKey?: string;
  /** Human names for each y-series, used by the screen-reader label. */
  seriesLabels?: readonly string[];
  /** Formats label values with the same compact units the visible chart uses. */
  formatSummaryValue?: (
    value: number,
    seriesIndex: number,
    pointIndex: number,
  ) => string;
  /** Keep ranges with different recorded/forecast precision separate. Match the value formatter. */
  summaryRangeGroup?: (
    seriesIndex: number,
    pointIndex: number,
  ) => "recorded" | "forecast";
}

const TOOLTIP_OFFSET = 8;
// During a live pane or window resize, changing this state rebuilds the complete plot so axes,
// fonts and decorations can be rescaled. Do that once after the gesture instead of once per
// pointer move; uPlot can resize its existing canvas cheaply in the meantime.
const RESIZE_SETTLE_MS = 120;

function keyboardTooltipTarget(
  target: EventTarget | null,
  keyboardSelected: boolean,
): boolean {
  // Keyboard details use the whole chart when its data surface is shallow. Keep
  // their scroll surface stable until pointer input returns to the plot itself.
  return (
    keyboardSelected &&
    target instanceof Element &&
    !!target.closest(".chartTooltip[data-keyboard-details]")
  );
}

function tooltipPlugin<S>(
  getState: () => S,
  getLabel: () =>
    ((idx: number, state: S, minute?: number) => string) | undefined,
  hoverOnly: boolean,
  interactiveTooltip: boolean,
  keyboardSelected: () => boolean,
  dismissDetails: () => void,
  tooltipBelow: boolean,
  outside: boolean,
  highlightLastLine?: (idx: number, state: S) => boolean,
): uPlot.Plugin {
  let el: HTMLDivElement | null = null;
  let renderedText: string | undefined;
  let header: HTMLDivElement;
  let context: HTMLDivElement;
  let columns: Array<{ total: HTMLElement; rows: HTMLDivElement }>;
  let dismiss: (event: KeyboardEvent) => void;
  let touchStart: (event: TouchEvent) => void;
  let touchMove: (event: TouchEvent) => void;
  let touchEnd: (event: TouchEvent) => void;
  let cancelTouch: (event: Event) => void;
  let outsidePointer: (event: PointerEvent) => void;
  let restoreMouseHover: () => void;
  let touchId: number | undefined;
  let touchingPlot = false;
  // A synced chart moves its cursor when a neighbour is hovered, which is the point -- but it
  // should not also open a tooltip over data the pointer isn't anywhere near
  let hovering = !hoverOnly;
  // A top-layer tooltip can cross scroll panes and expanded chart boundaries.
  const hide = () => {
    if (!el) return;
    el.removeAttribute("popover");
    el.style.display = "none";
  };
  const hideOutsideHover = () => {
    if (el?.hasAttribute("popover")) hide();
  };
  const plugin = {
    hooks: {
      init: (u: uPlot) => {
        el = document.createElement("div");
        el.className = "chartTooltip";
        u.over.appendChild(el);
        if (outside)
          document.addEventListener("scroll", hideOutsideHover, true);
        if (interactiveTooltip) {
          el.classList.add("chartTooltip-breakdown");
          header = document.createElement("div");
          const values = document.createElement("div");
          values.className = "chartTooltipValues";
          columns = [0, 1].map(() => {
            const column = document.createElement("div");
            const total = document.createElement("strong");
            const rows = document.createElement("div");
            column.append(total, rows);
            values.appendChild(column);
            return { total, rows };
          });
          context = document.createElement("div");
          context.className = "chartTooltipContext";
          el.append(header, values, context);
          // uPlot ignores moves whose target isn't the plot itself. This breakdown takes pointer
          // events so it can scroll, so a fast pointer landing on it would otherwise strand the
          // cursor and leave the tooltip behind; hand those moves back to the plot instead.
          el.addEventListener("mousemove", (event) => {
            if (keyboardTooltipTarget(event.target, keyboardSelected())) return;
            const bounds = u.over.getBoundingClientRect();
            u.setCursor({
              left: event.clientX - bounds.left,
              top: event.clientY - bounds.top,
            });
          });
          dismiss = (event) => {
            if (event.key === "Escape") dismissDetails();
          };
          document.addEventListener("keydown", dismiss);
        }
        const inspectTouch = (touch: Touch) => {
          hovering = true;
          const bounds = u.over.getBoundingClientRect();
          u.setCursor({
            left: Math.max(
              0,
              Math.min(bounds.width - 1, touch.clientX - bounds.left),
            ),
            top: Math.max(
              0,
              Math.min(bounds.height - 1, touch.clientY - bounds.top),
            ),
          });
        };
        touchStart = (event) => {
          if (event.touches.length !== 1) {
            touchId = undefined;
            hovering = false;
            hide();
            return;
          }
          // A new gesture inside the breakdown scrolls its contents instead of moving it.
          touchingPlot = !el?.contains(event.target as Node);
          if (!touchingPlot) return;
          touchId = event.touches[0].identifier;
          inspectTouch(event.touches[0]);
        };
        touchMove = (event) => {
          if (!touchingPlot) return;
          // One finger keeps native vertical scrolling; two fingers own chart zoom.
          if (event.touches.length > 1) {
            event.preventDefault();
            return;
          }
          if (touchId === undefined) return;
          const touch = Array.from(event.touches).find(
            (touch) => touch.identifier === touchId,
          );
          if (touch) inspectTouch(touch);
        };
        touchEnd = (event) => {
          if (!event.touches.length) touchingPlot = false;
          touchId = undefined;
        };
        cancelTouch = (event) => {
          // Scrolling the breakdown cancels its own pointer, not chart inspection.
          if (el?.contains(event.target as Node)) return;
          // Native scrolling cancels pointer events while touch events may keep arriving.
          touchingPlot = false;
          touchId = undefined;
          hovering = false;
          dismissDetails();
        };
        outsidePointer = (event) => {
          if (
            el?.style.display === "block" &&
            !u.over.contains(event.target as Node) &&
            !el.contains(event.target as Node)
          ) {
            dismissDetails();
          }
        };
        document.addEventListener("pointerdown", outsidePointer, true);
        u.over.addEventListener("touchstart", touchStart, { passive: true });
        u.over.addEventListener("touchmove", touchMove, { passive: false });
        u.over.addEventListener("touchend", touchEnd);
        u.over.addEventListener("touchcancel", cancelTouch);
        u.over.addEventListener("pointercancel", cancelTouch);
        restoreMouseHover = () => {
          hovering = true;
        };
        // uPlot updates its cursor during mousemove. Restore ordinary mouse inspection
        // first, even when the mouse was already over this plot before a touch gesture.
        u.over.addEventListener("mousemove", restoreMouseHover, true);
        if (hoverOnly) {
          u.over.addEventListener("mouseenter", () => {
            hovering = true;
          });
          u.over.addEventListener("mouseleave", () => {
            hovering = false;
            if (el && !keyboardSelected()) {
              hide();
            }
          });
        }
      },
      setCursor: (u: uPlot) => {
        const label = getLabel();
        const idx = u.cursor.idx;
        if (
          !el ||
          !label ||
          idx == null ||
          (!hovering && !keyboardSelected())
        ) {
          hide();
          return;
        }
        const keyboard = keyboardSelected();
        const text = label(
          idx,
          getState(),
          keyboard ? u.data[0][idx] : u.posToVal(u.cursor.left!, "x"),
        );
        if (text !== renderedText) {
          renderedText = text;
          if (interactiveTooltip) {
            const groups = text.split("\n\n");
            const [time, ...supply] = groups[0].split("\n");
            header.textContent = time;
            [supply, (groups[1] || "").split("\n")].forEach((rows, i) => {
              columns[i].total.textContent = rows[0];
              columns[i].rows.textContent = rows.slice(1).join("\n");
            });
            const notes = groups.slice(2).join("\n\n");
            context.textContent = notes;
            context.hidden = !notes;
          } else {
            el.textContent = text;
            if (highlightLastLine?.(idx, getState())) {
              const start = text.lastIndexOf("\n") + 1;
              const row = document.createElement("span");
              row.style.color = "var(--blackout-red)";
              row.textContent = text.slice(start);
              el.replaceChildren(text.slice(0, start), row);
            }
          }
        }
        el.style.display = "block";
        if (outside && !keyboard) {
          if (el.parentElement !== u.over) u.over.appendChild(el);
          el.removeAttribute("data-keyboard-details");
          showChartHover(
            el,
            u.root.getBoundingClientRect(),
            u.over.getBoundingClientRect().left + (u.cursor.left ?? 0),
            TOOLTIP_OFFSET,
          );
          return;
        }
        el.removeAttribute("popover");
        const hoverBelow = tooltipBelow && !keyboard;
        el.toggleAttribute("data-hover-below", hoverBelow);
        el.style.pointerEvents = hoverBelow ? "none" : "";
        if (hoverBelow) {
          // Pinned below the plot so the breakdown never covers the data it describes. It
          // keeps its full content height instead of scrolling, and needs no pointer events
          // to do so.
          if (el.parentElement !== u.over) u.over.appendChild(el);
          el.removeAttribute("data-keyboard-details");
          // Below the plot the breakdown can use the axis gutter, reducing wrapping on phones.
          const chartWidth = Math.max(1, u.root.clientWidth);
          const plotLeft = u.over.offsetLeft;
          el.style.maxWidth = `${chartWidth}px`;
          el.style.maxHeight = "";
          el.style.overflowY = "";
          const width = el.offsetWidth;
          const cursorLeft = u.cursor.left ?? 0;
          const centered = Math.max(
            -plotLeft,
            Math.min(chartWidth - plotLeft - width, cursorLeft - width / 2),
          );
          el.style.left = `${centered}px`;
          el.style.top = `${u.over.clientHeight + TOOLTIP_OFFSET}px`;
          return;
        }
        // Axis and event rows can leave a shallow data plot at any interface scale.
        // Use the full chart only when the keyboard details need that extra room.
        const expanded =
          keyboard &&
          (el.scrollHeight > u.over.clientHeight ||
            el.scrollWidth > u.over.clientWidth);
        const host = expanded ? u.root : u.over;
        el.toggleAttribute("data-keyboard-details", expanded);
        if (el.parentElement !== host) host.appendChild(el);
        // Expanded keyboard details must leave a plot edge exposed for pointer takeover.
        const inset = expanded ? TOOLTIP_OFFSET : 0;
        el.style.maxWidth = `${Math.max(1, u.over.clientWidth - inset * 2)}px`;
        el.style.maxHeight = `${host.clientHeight}px`;
        el.style.overflowY = "auto";
        // Kept inside the plot, the way Victory's constrainToVisibleArea tooltip was
        let hostOffsetX = 0;
        let hostOffsetY = 0;
        if (expanded) {
          const plotBounds = u.over.getBoundingClientRect();
          const hostBounds = host.getBoundingClientRect();
          hostOffsetX = plotBounds.left - hostBounds.left;
          hostOffsetY = plotBounds.top - hostBounds.top;
        }
        const width = el.offsetWidth;
        const height = el.offsetHeight;
        const hostWidth = host.clientWidth;
        const hostHeight = host.clientHeight;
        const left = u.cursor.left! + hostOffsetX;
        const top = u.cursor.top! + hostOffsetY;
        const flipX = left + TOOLTIP_OFFSET + width > hostWidth;
        const flipY = top + TOOLTIP_OFFSET + height > hostHeight;
        const minLeft = expanded ? hostOffsetX + inset : 0;
        const maxLeft = expanded
          ? minLeft + u.over.clientWidth - inset * 2 - width
          : hostWidth - width;
        el.style.left = `${Math.max(minLeft, Math.min(maxLeft, flipX ? left - TOOLTIP_OFFSET - width : left + TOOLTIP_OFFSET))}px`;
        el.style.top = `${Math.max(0, Math.min(hostHeight - height, flipY ? top - TOOLTIP_OFFSET - height : top + TOOLTIP_OFFSET))}px`;
      },
      setSize: (u: uPlot) => {
        hideOutsideHover();
        // A resized plot can keep its keyboard cursor without firing a cursor hook.
        // Refresh the visible details after uPlot commits the new bounds.
        if (keyboardSelected() && el?.style.display === "block")
          plugin.hooks.setCursor(u);
      },
      destroy: (u: uPlot) => {
        document.removeEventListener("scroll", hideOutsideHover, true);
        document.removeEventListener("pointerdown", outsidePointer, true);
        u.over.removeEventListener("touchstart", touchStart);
        u.over.removeEventListener("touchmove", touchMove);
        u.over.removeEventListener("touchend", touchEnd);
        u.over.removeEventListener("touchcancel", cancelTouch);
        u.over.removeEventListener("pointercancel", cancelTouch);
        u.over.removeEventListener("mousemove", restoreMouseHover, true);
        if (dismiss) document.removeEventListener("keydown", dismiss);
      },
    },
  };
  return plugin;
}

function containerChartHeight(
  root: HTMLElement | null,
  requested: number,
): number {
  // Only an allocated viewport may constrain the plot. An auto-height disclosure
  // can be sized by the plot itself; observing and subtracting from that height
  // would make each ResizeObserver notification shrink it again.
  const viewport = root?.closest<HTMLElement>("[data-chart-viewport]");
  const block = root?.closest<HTMLElement>(
    ".insightsTrack, .facilitySupplyChart, .buildImpact",
  );
  const charts = block?.querySelectorAll<HTMLElement>(".accessibleChart");
  const plotHeight = charts
    ? Array.from(charts).reduce((total, chart) => total + chart.clientHeight, 0)
    : 0;
  // Keep the chart's title, legend and local controls in the same allocation.
  // Removing the canvases' own heights makes this reserve stable across resizes.
  const chrome = block ? Math.max(0, block.clientHeight - plotHeight) : 0;
  if (!viewport || viewport.clientHeight <= 0) return requested;
  const scale = getInterfaceScale();
  const available = Math.max(1, viewport.clientHeight - 16 * scale);
  // Supporting controls and legends can scroll out of view. Never spend their
  // height by reducing the chart to an unreadable strip: reserve eight lines of
  // scaled type, capped by the viewport so focusing the chart can reveal it all.
  const readableHeight = Math.min(available, 128 * scale);
  return Math.min(
    requested,
    Math.max(
      readableHeight,
      (available - chrome) / Math.max(1, charts?.length ?? 1),
    ),
  );
}

export default function UPlotChart<S>(
  props: UPlotChartProps<S>,
): React.JSX.Element {
  const { ariaLabel, id, height, state, data, structureKey, syncKey } = props;
  const controllerInput = useControllerInput();
  const interactiveTooltip =
    props.interactiveTooltip || (controllerInput && !!props.tooltip);
  const presentation = React.useContext(ChartPresentationContext);
  const presentationRef = React.useRef(presentation);
  presentationRef.current = presentation;
  const annotations = React.useContext(ChartAnnotationsContext);
  const axisAlignment = React.useContext(ChartAxisAlignmentContext);
  const viewport = React.useContext(ChartViewportContext);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const plotRef = React.useRef<uPlot | null>(null);
  const gestureScrollRef = React.useRef<{
    element: HTMLElement;
    top: number;
    overflowAnchor: string;
    observer: MutationObserver;
  }>();
  const anchorGestureScroll = React.useCallback(() => {
    const scroll = gestureScrollRef.current;
    const plot = plotRef.current;
    if (scroll && plot) {
      scroll.element.scrollTop +=
        plot.over.getBoundingClientRect().top - scroll.top;
    }
  }, []);
  const drawnRef = React.useRef<uPlot.AlignedData | null>(null);
  const dataUpdateRef = React.useRef<
    ((plot: uPlot, data: uPlot.AlignedData) => void) | undefined
  >();
  const [width, setWidth] = React.useState(0);
  const [selectedPoint, setSelectedPoint] = React.useState<number | null>(null);
  // The cursor consults this synchronously, including compatibility mouse events delivered
  // between keydown and React's next render. React state also supplies the live description.
  const selectedPointRef = React.useRef<number | null>(null);
  const pointerPositionRef = React.useRef<{ x: number; y: number } | null>(
    null,
  );
  const instructionsId = React.useId();
  const measuredWidthRef = React.useRef(0);
  const heightRef = React.useRef(height);
  heightRef.current = height;
  const exactHeightRef = React.useRef(props.exactHeight);
  exactHeightRef.current = props.exactHeight;
  const plotSize = React.useCallback((width: number) => {
    const root = rootRef.current!;
    const requested =
      (heightRef.current || 300) *
      (exactHeightRef.current ? 1 : chartScale(width));
    const height = Math.max(
      1,
      Math.round(
        presentationRef.current?.height ??
          containerChartHeight(root, requested),
      ),
    );
    // uPlot appends an unsized wrapper before initializing its canvas. Keep the
    // host's allocated height even while replacing or resizing that wrapper.
    if (exactHeightRef.current)
      root.style.setProperty("--measured-plot-height", `${height}px`);
    return { width, height };
  }, []);
  const number = React.useMemo(
    () =>
      new Intl.NumberFormat(undefined, {
        maximumSignificantDigits: 3,
        notation: "compact",
      }),
    [],
  );
  // Live annotations move every tick. The accessible data only changes with the series.
  const {
    summaryData = data,
    seriesLabels,
    formatSummaryValue: formatter,
    summaryRangeGroup,
  } = props;
  const accessibleLabel = React.useMemo(() => {
    const summaryFormatter =
      formatter || ((value: number) => number.format(value));
    const formatSummaryValue = (value: number, index: number, point: number) =>
      withoutNegativeZero(
        summaryFormatter(value === 0 ? 0 : value, index, point),
      );
    const seriesSummary = summaryData.slice(1).map((series, index) => {
      // Charts can carry thousands of points and desktop renders several together. Derive the
      // accessible summary in one pass instead of allocating a filtered copy and spreading it
      // into Math.min/Math.max for every series.
      let first = 0;
      let latest = 0;
      let found = false;
      let latestIndex = 0;
      const ranges = new Map<
        string,
        {
          minimum: number;
          maximum: number;
          minimumIndex: number;
          maximumIndex: number;
        }
      >();
      for (let i = 0; i < series.length; i++) {
        const value = series[i];
        if (typeof value !== "number" || !isFinite(value)) {
          continue;
        }
        if (!found) {
          first = value;
          found = true;
        }
        latest = value;
        latestIndex = i;
        const group = summaryRangeGroup?.(index, i) || "";
        const range = ranges.get(group);
        if (!range) {
          ranges.set(group, {
            minimum: value,
            maximum: value,
            minimumIndex: i,
            maximumIndex: i,
          });
        } else {
          if (value < range.minimum) {
            range.minimum = value;
            range.minimumIndex = i;
          }
          if (value > range.maximum) {
            range.maximum = value;
            range.maximumIndex = i;
          }
        }
      }
      if (!found) {
        ranges.set("", {
          minimum: 0,
          maximum: 0,
          minimumIndex: 0,
          maximumIndex: 0,
        });
      }
      return {
        label: seriesLabels?.[index] || `Series ${index + 1}`,
        latest: formatSummaryValue(latest, index, latestIndex),
        range: Array.from(ranges, ([group, range]) => {
          const minimum = formatSummaryValue(
            range.minimum,
            index,
            range.minimumIndex,
          );
          const maximum = formatSummaryValue(
            range.maximum,
            index,
            range.maximumIndex,
          );
          return `${ranges.size > 1 ? `${group} ` : ""}range ${minimum} to ${maximum}`;
        }).join(", "),
        trend: latest > first ? "up" : latest < first ? "down" : "flat",
      };
    });
    return `${ariaLabel}. ${seriesSummary
      .map(
        (series) =>
          `${series.label}: latest ${series.latest}, ${series.range}, trend ${series.trend}`,
      )
      .join(". ")}`;
  }, [
    ariaLabel,
    summaryData,
    seriesLabels,
    formatter,
    summaryRangeGroup,
    number,
  ]);

  // Refs rather than deps: the plot is built once, and everything it calls back into wants the
  // newest render's values, not the ones that happened to be current when it was built.
  const stateRef = React.useRef(state);
  stateRef.current = state;
  const dataRef = React.useRef(data);
  dataRef.current = data;
  const buildRef = React.useRef(props.buildOptions);
  buildRef.current = props.buildOptions;
  const tooltipRef = React.useRef(props.tooltip);
  tooltipRef.current = props.tooltip;
  const annotationsRef = React.useRef(annotations);
  annotationsRef.current = annotations;
  const viewportRef = React.useRef(viewport);
  viewportRef.current = viewport;
  const viewportEnabled = !!viewport;
  const tooltipOutside = viewportEnabled || !!props.tooltipOutside;
  // An easing viewport move would keep swinging on a reduced-motion screen, so it jumps.
  const reducedMotion = useReducedMotion();
  // The range the canvas last painted, and any in-flight move toward a newer one. The
  // player's next move starts from whatever is on screen, so an interrupted move hands
  // off smoothly instead of snapping back to where the first move began.
  const viewportDrawRef = React.useRef<{
    plot: uPlot | null;
    range: ChartViewportRange;
    frame: number | undefined;
    target: ChartViewportRange | undefined;
  }>({ plot: null, range: [0, 0], frame: undefined, target: undefined });
  // The page is told once per viewport move: when it starts animating (or jumping) one and
  // when the move resolves. Insights widens its charts' data window for exactly that span.
  const easeNotifiedRef = React.useRef(false);
  const easeChangeRef = React.useRef(viewport?.onEaseChange);
  easeChangeRef.current = viewport?.onEaseChange;
  const setEaseNotified = (active: boolean) => {
    if (easeNotifiedRef.current === active) return;
    easeNotifiedRef.current = active;
    easeChangeRef.current?.(active ? 1 : -1);
  };
  // A button-driven move that has not yet settled is in flight from the moment it is
  // requested, before its first easing frame; a data update landing in that gap must not
  // re-range the scale ahead of the easing.
  const viewportInFlight =
    !!viewport &&
    (viewport.animateMs ?? 0) > 0 &&
    !rangesEqual(viewportDrawRef.current.range, viewport.range);

  // A plot's options are built once and then only fed data, so the colours in them are the
  // ones that were in force when it was built. Switching palette therefore has to rebuild --
  // which is what this version does, by changing below alongside width and structure
  const textScale = React.useSyncExternalStore(
    subscribeInterfaceScale,
    getInterfaceScale,
    getInterfaceScale,
  );
  const { symbol } = useCurrency();
  const [fontVersion, remeasure] = React.useReducer(
    (value: number) => value + 1,
    0,
  );
  React.useLayoutEffect(() => {
    // Digits and the currency symbol (e.g. ₹) can come from different font subsets.
    const sample = `0${symbol}`;
    const font = `14px ${CHART_FONT_FAMILY}`;
    if (!document.fonts || document.fonts.check(font, sample)) return;
    let active = true;
    // Re-measure canvas labels if the local font arrives after the first plot.
    document.fonts
      .load(font, sample)
      .then(() => {
        if (active) remeasure();
      })
      .catch(() => {
        // A missing font keeps the readable system fallback and its measured plot.
      });
    return () => {
      active = false;
    };
  }, [symbol]);

  React.useLayoutEffect(() => {
    const root = rootRef.current!;
    let resizeFrame: number | undefined;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    let nextWidth = 0;
    let measuredHeight = 0;

    const resizeExistingPlot = () => {
      resizeFrame = undefined;
      const plot = plotRef.current;
      if (!plot || nextWidth <= 0) {
        return;
      }
      plot.setSize(plotSize(nextWidth));
    };

    const measure = () => {
      // Floor fractional flex widths so uPlot's explicit canvas width can never
      // round a pixel wider than the pane that owns it.
      nextWidth = Math.floor(root.getBoundingClientRect().width);
      const nextHeight = plotSize(nextWidth).height;
      if (
        nextWidth <= 0 ||
        (nextWidth === measuredWidthRef.current &&
          nextHeight === measuredHeight)
      )
        return;
      measuredWidthRef.current = nextWidth;
      measuredHeight = nextHeight;

      // There is no canvas to resize on first layout, so build it immediately. Once it exists,
      // coalesce ResizeObserver bursts into one cheap setSize per animation frame and reserve
      // the full options rebuild for the end of the resize gesture.
      if (!plotRef.current) {
        setWidth(nextWidth);
        return;
      }
      if (resizeFrame === undefined) {
        resizeFrame = requestAnimationFrame(resizeExistingPlot);
      }
      if (settleTimer) {
        clearTimeout(settleTimer);
      }
      settleTimer = setTimeout(
        () => setWidth(measuredWidthRef.current),
        RESIZE_SETTLE_MS,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    // Disclosures and tool chrome can change available height without changing plot width.
    for (let parent = root.parentElement; parent; parent = parent.parentElement)
      observer.observe(parent);
    return () => {
      observer.disconnect();
      if (resizeFrame !== undefined) {
        cancelAnimationFrame(resizeFrame);
      }
      if (settleTimer) {
        clearTimeout(settleTimer);
      }
    };
  }, [plotSize]);

  const plotLayout = React.useMemo(
    () => ({
      width,
      height,
      structureKey,
      textScale,
      fontVersion,
      axisAlignment,
      presentation,
    }),
    [
      width,
      height,
      structureKey,
      textScale,
      fontVersion,
      axisAlignment,
      presentation,
    ],
  );
  React.useLayoutEffect(() => {
    // A width of zero means the pane has not been laid out yet (and, incidentally, that we are
    // in jsdom); the ResizeObserver above builds the plot as soon as there is somewhere to put
    // it. Every length in the options is derived from the width, so a resize rebuilds rather
    // than stretching -- which is what the SVG viewBox used to do for free.
    if (width <= 0) {
      return;
    }
    const getState = () => stateRef.current;
    const scale = chartScale(width);
    dataUpdateRef.current = undefined;
    const options = buildRef.current({
      getState,
      scale,
      fontScale: presentation?.fontScale,
      registerDataUpdate: (update) => {
        dataUpdateRef.current = update;
      },
    });
    // Fit measured axis labels to the actual plot width at every scale.
    const built = expandedChartOptions(
      options,
      presentation?.fontScale ?? 1,
      !!presentation,
    );
    // A viewport chart derives its x scale from chart state, and uPlot re-ranges from that
    // function on every commit. State already holds the destination while a button-driven
    // move is still easing, so the range the canvas is actually drawing wins over it until
    // the move settles; at rest the state's domain regains control unchanged.
    const xScale = built.scales?.x;
    if (typeof xScale?.range === "function") {
      const restingXRange = xScale.range;
      built.scales = {
        ...built.scales,
        x: {
          ...xScale,
          range: (plot, min, max, key) =>
            viewportDrawRef.current.target !== undefined
              ? viewportDrawRef.current.range
              : restingXRange(plot, min, max, key),
        },
      };
    }
    const alignedAxis = axisAlignment?.register(() =>
      plotRef.current?.redraw(true, true),
    );
    if (alignedAxis) {
      built.axes = built.axes?.map((axis) => {
        if (axis.side !== 3) return axis;
        const naturalSize = axis.size;
        const labelSize = axis.label ? (axis.labelSize ?? 30) : 0;
        return {
          ...axis,
          size: (plot, values, axisIndex, cycleNum) => {
            const size =
              typeof naturalSize === "function"
                ? naturalSize(plot, values, axisIndex, cycleNum)
                : (naturalSize ?? 50);
            return alignedAxis.measure(size + labelSize) - labelSize;
          },
        };
      });
    }
    const plot = new uPlot(
      {
        ...built,
        ...plotSize(width),
        // Only x is synced: these charts plot watts against watt-hours against dollars, so
        // matching their y scales would line up numbers that have nothing to do with each other
        cursor: {
          ...built.cursor,
          // Every chart marks where the hover line crosses each of its lines.
          points: hoverPoints(),
          // Keyboard selection owns the cursor until dismissal or new pointer input. In
          // particular, a delayed touch compatibility mouseleave cannot clear half the state.
          move: (plot, left, top) => {
            const point = selectedPointRef.current;
            const times = dataRef.current[0];
            if (point !== null && times.length) {
              return [
                plot.valToPos(times[Math.min(point, times.length - 1)], "x"),
                0,
              ];
            }
            return built.cursor?.move?.(plot, left, top) || [left, top];
          },
          ...(syncKey
            ? { sync: { key: syncKey, setSeries: false, scales: ["x", null] } }
            : {}),
        },
        plugins: [
          ...(built.plugins || []),
          nowLinePlugin(() => annotationsRef.current.now),
          eventMarkersPlugin(
            () => annotationsRef.current.events,
            () => annotationsRef.current.activeEventKey,
            presentation?.fontScale,
          ),
          tooltipPlugin(
            getState,
            () => tooltipRef.current,
            !!syncKey,
            !!props.interactiveTooltip,
            () => selectedPointRef.current !== null,
            closeDetails,
            !!props.tooltipBelow,
            tooltipOutside,
            props.highlightLastLine,
          ),
        ],
      },
      dataRef.current,
      rootRef.current!,
    );
    plotRef.current = plot;
    drawnRef.current = dataRef.current;
    return () => {
      alignedAxis?.destroy();
      plot.destroy();
      plotRef.current = null;
      drawnRef.current = null;
      dataUpdateRef.current = undefined;
    };
    // Data updates stay in place; every plot replacement shares this lifecycle with viewport/gestures.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plotLayout]);

  React.useLayoutEffect(() => {
    const plot = plotRef.current;
    if (plot && drawnRef.current !== data) {
      if (dataUpdateRef.current) dataUpdateRef.current(plot, data);
      else if (viewportInFlight)
        // uPlot's reset re-ranges the x scale from the chart's state, which already
        // holds the move's destination; while the move is still easing, keep the
        // range on screen.
        plot.setData(data, false);
      else plot.setData(data);
      drawnRef.current = data;
    }
  });

  React.useLayoutEffect(() => {
    const plot = plotRef.current;
    const draw = viewportDrawRef.current;
    if (!plot || !viewport) {
      if (draw.frame !== undefined) {
        cancelAnimationFrame(draw.frame);
        draw.frame = undefined;
        draw.target = undefined;
      }
      setEaseNotified(false);
      return;
    }
    const target = viewport.range;
    if (
      draw.plot === plot &&
      draw.target !== undefined &&
      rangesEqual(draw.target, target)
    ) {
      // A re-render of the move already easing into this range: keep it running.
    } else {
      if (draw.frame !== undefined) {
        cancelAnimationFrame(draw.frame);
        draw.frame = undefined;
      }
      draw.target = undefined;
      if (draw.plot !== plot) {
        // A freshly built or rebuilt plot already resolved its options to this range, so
        // show it at once; animating would move charts the player never asked to move.
        setEaseNotified(false);
        draw.plot = plot;
        draw.range = target;
        plot.setScale("x", { min: target[0], max: target[1] });
      } else if (
        !reducedMotion &&
        !!viewport.animateMs &&
        viewport.animateMs > 0 &&
        !rangesEqual(draw.range, target)
      ) {
        // Buttons and deep links ask for a visible move; ease it out so the range arrives
        // where the player aimed instead of drifting past and back.
        setEaseNotified(true);
        const from = draw.range;
        const duration = viewport.animateMs;
        const started = performance.now();
        draw.target = target;
        const step = () => {
          draw.frame = undefined;
          if (draw.plot !== plot || draw.target !== target) return;
          const fraction = (performance.now() - started) / duration;
          const eased = fraction >= 1 ? 1 : 1 - Math.pow(1 - fraction, 3);
          const range = mixChartViewport(from, target, eased);
          plot.setScale("x", { min: range[0], max: range[1] });
          draw.range = range;
          if (fraction < 1) {
            draw.frame = requestAnimationFrame(step);
          } else {
            draw.target = undefined;
            setEaseNotified(false);
          }
        };
        draw.frame = requestAnimationFrame(step);
      } else {
        // A move that will not ease -- reduced motion, or a gesture interrupting one --
        // ends any in-flight report so the page can close the data window the previous
        // move opened. Only the end is reported: re-announcing a move that opens nothing
        // would re-render the page with no change and replay this branch forever.
        setEaseNotified(false);
        plot.setScale("x", { min: target[0], max: target[1] });
        draw.range = target;
      }
    }
    anchorGestureScroll();
    return () => {
      // The plot's own effect destroys its instance first, so an animation left on a plot
      // that is going away stops here; one on the live plot re-arms with each viewport.
      if (draw.frame !== undefined && draw.plot !== plotRef.current) {
        cancelAnimationFrame(draw.frame);
        draw.frame = undefined;
        draw.target = undefined;
      }
    };
  }, [viewport, plotLayout, anchorGestureScroll, reducedMotion]);

  // Re-arming the viewport on each render must not flap the page's data window, so the
  // in-flight report is torn down only when the chart itself goes away.
  React.useEffect(
    () => () => {
      setEaseNotified(false);
    },
    [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
  );

  React.useLayoutEffect(() => {
    const plot = plotRef.current;
    const currentViewport = viewportRef.current;
    if (!plot || !currentViewport) {
      return;
    }
    const over = plot.over;
    let liveRange = currentViewport.range;
    let frame: number | undefined;
    let pending: ChartViewportRange | undefined;
    let wheelTimer: ReturnType<typeof setTimeout> | undefined;
    let scrollReleaseFrame: number | undefined;
    let drag: { id: number; x: number } | undefined;
    const ownedTouchIds = new Set<number>();
    let pinch:
      | {
          ids: [number, number];
          distance: number;
          anchor: number;
          range: ChartViewportRange;
        }
      | undefined;

    const releaseScroll = () => {
      if (scrollReleaseFrame !== undefined)
        cancelAnimationFrame(scrollReleaseFrame);
      scrollReleaseFrame = undefined;
      const scroll = gestureScrollRef.current;
      if (scroll) {
        scroll.observer.disconnect();
        scroll.element.style.overflowAnchor = scroll.overflowAnchor;
      }
      gestureScrollRef.current = undefined;
    };
    const holdScroll = () => {
      if (scrollReleaseFrame !== undefined)
        cancelAnimationFrame(scrollReleaseFrame);
      scrollReleaseFrame = undefined;
      if (gestureScrollRef.current) return;
      for (
        let parent = over.parentElement;
        parent;
        parent = parent.parentElement
      ) {
        if (/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) {
          const observer = new MutationObserver(anchorGestureScroll);
          gestureScrollRef.current = {
            element: parent,
            top: over.getBoundingClientRect().top,
            overflowAnchor: parent.style.overflowAnchor,
            observer,
          };
          parent.style.overflowAnchor = "none";
          // A neighboring chart can fill its height after React's initial range layout.
          // Follow those node and size updates only while the player holds this plot.
          observer.observe(parent, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["style"],
          });
          break;
        }
      }
    };

    const schedule = (range: ChartViewportRange) => {
      liveRange = range;
      pending = range;
      if (frame === undefined) {
        frame = requestAnimationFrame(() => {
          frame = undefined;
          if (pending) {
            viewportRef.current?.onRangeChange(pending);
            pending = undefined;
          }
        });
      }
    };
    const commit = () => {
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
        frame = undefined;
      }
      if (pending) {
        liveRange = pending;
        pending = undefined;
      }
      viewportRef.current?.onRangeChange(liveRange, true);
    };
    const point = (clientX: number) => {
      const rect = over.getBoundingClientRect();
      return Math.min(
        1,
        Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)),
      );
    };
    const onWheel = (event: WheelEvent) => {
      const value = viewportRef.current;
      if (!value) return;
      if (!wheelTimer) liveRange = value.range;
      const horizontal =
        Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.shiftKey;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const factor = Math.exp(Math.max(-1, Math.min(1, event.deltaY / 240)));
        schedule(
          zoomChartViewport(
            value.bounds,
            liveRange,
            value.minSpan,
            factor,
            point(event.clientX),
          ),
        );
      } else if (horizontal && !rangesEqual(value.bounds, liveRange)) {
        event.preventDefault();
        const delta = event.shiftKey ? event.deltaY : event.deltaX;
        schedule(
          panChartViewport(
            value.bounds,
            liveRange,
            value.minSpan,
            (delta / Math.max(1, over.clientWidth)) *
              (liveRange[1] - liveRange[0]),
          ),
        );
      } else {
        return;
      }
      if (wheelTimer) clearTimeout(wheelTimer);
      wheelTimer = setTimeout(() => {
        wheelTimer = undefined;
        commit();
      }, 160);
    };
    const plotTouches = (event: TouchEvent) =>
      Array.from(event.touches).filter((touch) =>
        ownedTouchIds.has(touch.identifier),
      );
    const startPinch = (touches: Touch[]) => {
      const [a, b] = touches;
      if (!a || !b) return;
      holdScroll();
      pinch = {
        ids: [a.identifier, b.identifier],
        distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        anchor: point((a.clientX + b.clientX) / 2),
        range: liveRange,
      };
    };
    const onTouchStart = (event: TouchEvent) => {
      for (const touch of Array.from(event.changedTouches)) {
        if (touch.target instanceof Node && over.contains(touch.target))
          ownedTouchIds.add(touch.identifier);
      }
      const touches = plotTouches(event);
      if (touches.length < 2) return;
      // Cancel native scrolling/zoom before it can take over this gesture. Touch events
      // supply both positions together; individual pointer moves would invent a pinch
      // between the two halves of an otherwise parallel two-finger swipe.
      event.preventDefault();
      if (!pinch) {
        liveRange = viewportRef.current?.range ?? liveRange;
        startPinch(touches);
      }
    };
    const onTouchMove = (event: TouchEvent) => {
      const touches = plotTouches(event);
      if (touches.length < 2) return;
      event.preventDefault();
      const value = viewportRef.current;
      if (!value) return;
      if (!pinch) {
        startPinch(touches);
        return;
      }
      const gesture = pinch;
      const a = touches.find((touch) => touch.identifier === gesture.ids[0]);
      const b = touches.find((touch) => touch.identifier === gesture.ids[1]);
      if (!a || !b) return;
      const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (!distance || !gesture.distance) return;
      const zoomed = zoomChartViewport(
        value.bounds,
        gesture.range,
        value.minSpan,
        gesture.distance / distance,
        gesture.anchor,
      );
      const span = zoomed[1] - zoomed[0];
      const anchorValue =
        gesture.range[0] +
        (gesture.range[1] - gesture.range[0]) * gesture.anchor;
      const min = anchorValue - span * point((a.clientX + b.clientX) / 2);
      schedule(
        clampChartViewport(value.bounds, [min, min + span], value.minSpan),
      );
    };
    const onTouchEnd = (event: TouchEvent) => {
      const remaining = plotTouches(event);
      for (const id of ownedTouchIds) {
        if (!remaining.some((touch) => touch.identifier === id))
          ownedTouchIds.delete(id);
      }
      if (!pinch) return;
      if (
        pinch.ids.every((id) =>
          remaining.some((touch) => touch.identifier === id),
        )
      )
        return;
      commit();
      pinch = undefined;
      if (event.type !== "touchcancel") startPinch(remaining);
      // Keep the anchor through the final React layout, including an unpainted pending range.
      if (!pinch) scrollReleaseFrame = requestAnimationFrame(releaseScroll);
    };
    const onPointerDown = (event: PointerEvent) => {
      // Touch navigation belongs to the paired touch stream above. In particular,
      // pointercancel from browser gesture arbitration must not finish a touch pinch.
      if (event.pointerType === "touch" || event.button !== 0) return;
      if (viewportRef.current) liveRange = viewportRef.current.range;

      drag = {
        id: event.pointerId,
        x: event.clientX,
      };
      over.setPointerCapture?.(event.pointerId);
    };
    const onPointerMove = (event: PointerEvent) => {
      const value = viewportRef.current;
      if (!value) return;
      if (!drag || drag.id !== event.pointerId) return;
      const deltaX = event.clientX - drag.x;
      if (rangesEqual(value.bounds, liveRange)) return;
      event.preventDefault();
      drag.x = event.clientX;
      schedule(
        panChartViewport(
          value.bounds,
          liveRange,
          value.minSpan,
          (-deltaX / Math.max(1, over.clientWidth)) *
            (liveRange[1] - liveRange[0]),
        ),
      );
    };
    const onPointerEnd = (event: PointerEvent) => {
      if (!drag || drag.id !== event.pointerId) return;
      drag = undefined;
      if (over.hasPointerCapture?.(event.pointerId)) {
        over.releasePointerCapture(event.pointerId);
      }
      commit();
    };
    const onDoubleClick = (event: MouseEvent) => {
      event.preventDefault();
      viewportRef.current?.onReset(true);
    };

    over.addEventListener("wheel", onWheel, { passive: false });
    over.addEventListener("touchstart", onTouchStart, { passive: false });
    over.addEventListener("touchmove", onTouchMove, { passive: false });
    over.addEventListener("touchend", onTouchEnd);
    over.addEventListener("touchcancel", onTouchEnd);
    over.addEventListener("pointerdown", onPointerDown);
    over.addEventListener("pointermove", onPointerMove);
    over.addEventListener("pointerup", onPointerEnd);
    over.addEventListener("pointercancel", onPointerEnd);
    over.addEventListener("dblclick", onDoubleClick);
    return () => {
      ownedTouchIds.clear();
      over.removeEventListener("wheel", onWheel);
      over.removeEventListener("touchstart", onTouchStart);
      over.removeEventListener("touchmove", onTouchMove);
      over.removeEventListener("touchend", onTouchEnd);
      over.removeEventListener("touchcancel", onTouchEnd);
      over.removeEventListener("pointerdown", onPointerDown);
      over.removeEventListener("pointermove", onPointerMove);
      over.removeEventListener("pointerup", onPointerEnd);
      over.removeEventListener("pointercancel", onPointerEnd);
      over.removeEventListener("dblclick", onDoubleClick);
      if (frame !== undefined) cancelAnimationFrame(frame);
      if (wheelTimer) clearTimeout(wheelTimer);
      releaseScroll();
    };
  }, [viewportEnabled, tooltipOutside, plotLayout, anchorGestureScroll]);

  const lastAnnotationDraw = React.useRef({
    data,
    hasEvents: annotations.events.length > 0,
  });
  React.useLayoutEffect(() => {
    const plot = plotRef.current;
    if (!plot) return;
    // The live marker is a draw hook. Reuse series paths unless the data
    // or the row of event badges (which changes axis padding) has changed.
    const previous = lastAnnotationDraw.current;
    const hasEvents = annotations.events.length > 0;
    const rebuild =
      previous.data !== dataRef.current || previous.hasEvents !== hasEvents;
    plot.redraw(rebuild, rebuild);
    lastAnnotationDraw.current = { data: dataRef.current, hasEvents };
  }, [annotations]);

  const selectPoint = (index: number) => {
    const plot = plotRef.current;
    if (!plot || !data[0].length) return;
    const point = Math.max(0, Math.min(data[0].length - 1, index));
    selectedPointRef.current = point;
    setSelectedPoint(point);
    plot.setCursor({ left: plot.valToPos(data[0][point], "x"), top: 0 });
  };
  function releaseKeyboardSelection() {
    selectedPointRef.current = null;
    setSelectedPoint(null);
  }
  function closeDetails() {
    releaseKeyboardSelection();
    plotRef.current?.setCursor({ left: -10, top: -10 });
  }
  const detail =
    selectedPoint === null
      ? undefined
      : props.tooltip?.(Math.min(selectedPoint, data[0].length - 1), state);

  return (
    <div className="accessibleChart">
      {interactiveTooltip && (
        <span id={instructionsId} className="srOnly">
          {controllerInput
            ? "Select to inspect a time. Use Left and Right to read points. Back closes the tooltip."
            : "Hover or press Enter to inspect a time. Use Left and Right arrows, Home and End to read points. Escape closes the tooltip."}
        </span>
      )}
      <div
        id={id}
        ref={rootRef}
        role="img"
        aria-label={accessibleLabel}
        tabIndex={interactiveTooltip ? 0 : undefined}
        aria-describedby={interactiveTooltip ? instructionsId : undefined}
        onBlur={props.tooltip ? closeDetails : undefined}
        onPointerDownCapture={
          props.tooltip
            ? (event) => {
                if (
                  keyboardTooltipTarget(
                    event.target,
                    selectedPointRef.current !== null,
                  )
                )
                  return;
                pointerPositionRef.current = {
                  x: event.clientX,
                  y: event.clientY,
                };
                releaseKeyboardSelection();
              }
            : undefined
        }
        onPointerMoveCapture={
          props.tooltip
            ? (event) => {
                if (
                  keyboardTooltipTarget(
                    event.target,
                    selectedPointRef.current !== null,
                  )
                )
                  return;
                const previous = pointerPositionRef.current;
                pointerPositionRef.current = {
                  x: event.clientX,
                  y: event.clientY,
                };
                // movementX/Y may stay zero under mobile emulation. Compare actual coordinates,
                // while ignoring a compatibility move at the touch's existing position.
                if (
                  selectedPointRef.current !== null &&
                  event.pointerType === "mouse" &&
                  (!previous ||
                    previous.x !== event.clientX ||
                    previous.y !== event.clientY)
                ) {
                  releaseKeyboardSelection();
                }
              }
            : undefined
        }
        onKeyDown={
          interactiveTooltip
            ? (event) => {
                const current =
                  selectedPoint ?? plotRef.current?.cursor.idx ?? 0;
                const points: Record<string, number> = {
                  ArrowLeft: current - 1,
                  ArrowRight: current + 1,
                  Home: 0,
                  End: data[0].length - 1,
                  Enter: current,
                };
                if (
                  event.key === "Escape" &&
                  (selectedPoint !== null ||
                    (plotRef.current?.cursor.left ?? -1) >= 0)
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                  closeDetails();
                } else if (event.key in points) {
                  event.preventDefault();
                  selectPoint(points[event.key]);
                  // Match pointer activation for the tutorial and other control owners. The
                  // root click does not reach uPlot's inner pointer surface or move the cursor.
                  if (
                    event.key === "Enter" &&
                    plotRef.current &&
                    data[0].length
                  )
                    event.currentTarget.click();
                }
              }
            : undefined
        }
        data-viewport-min={viewport?.range[0]}
        data-viewport-max={viewport?.range[1]}
        style={{
          width: "100%",
          height: props.exactHeight
            ? `var(--measured-plot-height, ${height || 300}px)`
            : undefined,
          minWidth: 0,
          maxWidth: "100%",
          // Expanded keyboard details live outside uPlot's positioned plot surface.
          position: "relative",
          // Fleet's hover details extend below the chart while staying within its width.
          overflow: props.tooltipBelow ? "clip visible" : "hidden",
        }}
      />
      {interactiveTooltip && (
        <span
          className="srOnly"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {detail}
        </span>
      )}
    </div>
  );
}
