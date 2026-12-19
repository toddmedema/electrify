import * as React from "react";
import uPlot from "uplot";
import UPlotChart, { BuildContext } from "./UPlotChart";
import {
  anchoredForecastPaths,
  bandsPlugin,
  FORECAST_RIGHT_PAD,
  padRange,
  spansBelow,
  splitPastProjected,
  stepTicks,
  verticalLinePlugin,
  xAxis,
  yAxis,
} from "./UPlotHelpers";
import {
  axisTicksAreYearly,
  formatMinuteAsMonthAxis,
  formatMonthChartAxis,
  MINUTES_PER_MONTH,
} from "../../helpers/DateTime";
import { MONTHS } from "../../Constants";
import { chartPalette, withAlpha } from "../../Theme";

interface ChartData {
  month: number; // unique across years
  year: number;
  value: number;
  projected: boolean;
  details?: () => string;
}

export interface Props {
  height?: number;
  id?: string;
  title: string;
  hideTitle?: boolean;
  interactiveTooltip?: boolean;
  selectedMonth?: number;
  timeline: ChartData[];
  format: (n: number) => number | string;
  formatProjected: (n: number) => number | string;
  /** Axis labels can use less precision than inspected values. */
  formatAxis?: (n: number) => number | string;
  /**
   * Floors the y axis at this value. Lower points still sit in the data, so the line clips at
   * the axis and the tooltip and the bands below carry the negative part of the story.
   */
  domainMin?: number;
  /**
   * Shades the stretches the series spends below zero, and adds this note to a banded month's
   * tooltip. Cash reads "Cash negative"; profit reads "Loss".
   */
  negativeNote?: string;
  /**
   * Insights draws finance beside operational forecasts. Supplying these puts the financial
   * series on the same minute scale so uPlot can synchronize their cursors honestly.
   */
  startingYear?: number;
  domain?: [number, number];
  syncKey?: string;
  /**
   * Names the projected months in the tooltip, and sets the projection back from the record:
   * fainter, with longer dashes, so the two read apart even where a long projection's short
   * dashes would blur into a dotted line. For a chart whose projection is the point of it.
   */
  projectedNote?: string;
  pointTooltip?: {
    /** Keep placement stable while asynchronous chart values arrive. */
    outside?: boolean;
    formatValue?: (formatted: number | string) => string;
    /** Keep forecast styling, shading and chart labels without repeating the status on hover. */
    hideForecastNotes?: boolean;
  };
  /** Warning periods on this chart's x scale, independent of the score/value's sign. */
  warningSpans?: Array<[number, number]>;
  warningNote?: string;
}

interface State {
  timeline: ChartData[];
  format: Props["format"];
  formatProjected: Props["format"];
  formatAxis: Props["format"];
  range: [number, number];
  domain: [number, number];
  multiyear: boolean;
  startingYear?: number;
  months: number[];
  selectedX: number | null;
  past: Array<number | null>;
  projected: Array<number | null>;
  /** Stretches a red band spends below zero, split by what drew it */
  pastSpans: Array<[number, number]>;
  projectedSpans: Array<[number, number]>;
  negativeNote?: string;
  projectedNote?: string;
  pointTooltip?: Props["pointTooltip"];
  warningSpans: Array<[number, number]>;
  warningNote?: string;
}

/**
 * Finance series plot one x unit per month. Insights converts those points to game minutes
 * so its cursor can line up with the forecast charts, and must convert the tick unit with them.
 */
export function financeXTicks(
  range: [number, number],
  minuteScale: boolean,
): number[] {
  return stepTicks(range[0], range[1], minuteScale ? MINUTES_PER_MONTH : 1);
}

/** Convert the finance series' absolute month index to the minute scale used by Insights. */
export function financeXValue(
  point: Pick<ChartData, "month">,
  startingYear?: number,
): number {
  return startingYear === undefined
    ? point.month
    : (point.month - startingYear * 12 - 1) * MINUTES_PER_MONTH;
}

function buildOptions({ getState, scale }: BuildContext<State>): uPlot.Options {
  return {
    width: 0, // set by UPlotChart
    height: 0,
    // Month labels are centred on their ticks. The final tick sits on the plot edge,
    // so reserve half a label beyond it rather than clipping its trailing characters.
    padding: [10 * scale, FORECAST_RIGHT_PAD, 0, 0],
    cursor: {
      x: true,
      y: false,
      drag: { x: false, y: false, setScale: false },
    },
    legend: { show: false },
    scales: {
      x: { time: false, range: () => getState().range },
      y: { range: () => getState().domain },
    },
    axes: [
      xAxis(scale, {
        splits: () => {
          const state = getState();
          return financeXTicks(state.range, state.startingYear !== undefined);
        },
        values: (_u, splits) => {
          const s = getState();
          const minuteScale = s.startingYear !== undefined;
          const yearOnly = axisTicksAreYearly(
            splits,
            minuteScale ? MINUTES_PER_MONTH : 1,
          );
          return splits.map((t) =>
            !minuteScale
              ? formatMonthChartAxis(t, s.multiyear, yearOnly)
              : formatMinuteAsMonthAxis(
                  t,
                  s.startingYear!,
                  s.multiyear,
                  yearOnly,
                ),
          );
        },
      }),
      yAxis(scale, {
        grid: true,
        values: (_u, splits) =>
          splits.map((t) => String(getState().formatAxis(t))),
      }),
    ],
    series: [
      {},
      {
        stroke: chartPalette().demand,
        width: getState().projectedNote ? 2.5 : 2,
        points: { show: getState().selectedX !== null, size: 6 },
        spanGaps: false,
      },
      {
        stroke: getState().projectedNote
          ? withAlpha(chartPalette().demand, 0.6)
          : chartPalette().demand,
        width: 2,
        dash: getState().projectedNote ? [6, 4] : [4, 4],
        paths: anchoredForecastPaths(1),
        points: { show: getState().selectedX !== null, size: 4 },
        spanGaps: false,
      },
    ],
    plugins: [
      // The band plugin bails on an empty list, so charts without a note push nothing
      bandsPlugin(() => getState().pastSpans, chartPalette().blackout),
      bandsPlugin(() => getState().projectedSpans, chartPalette().blackout),
      bandsPlugin(() => getState().warningSpans, chartPalette().blackout),
      verticalLinePlugin(
        () => getState().selectedX,
        chartPalette().demand,
        0.65,
      ),
    ],
  };
}

function tooltip(idx: number, state: State): string {
  const d = state.timeline[idx];
  const monthName = MONTHS[(d.month - 1) % 12];
  // A banded month says so, since the line itself is clipped at the axis
  const note =
    state.negativeNote && d.value < 0 ? `\n${state.negativeNote}` : "";
  const projected =
    !state.pointTooltip?.hideForecastNotes && state.projectedNote && d.projected
      ? `\n${state.projectedNote}`
      : "";
  const warning =
    !state.pointTooltip?.hideForecastNotes &&
    state.warningNote &&
    state.warningSpans.some(
      ([from, to]) => state.months[idx] >= from && state.months[idx] <= to,
    )
      ? `\n${state.warningNote}`
      : "";
  const formatted = (d.projected ? state.formatProjected : state.format)(
    d.value,
  );
  const value = state.pointTooltip?.formatValue?.(formatted) ?? formatted;
  return `${monthName} ${d.year}\n${value}${note}${projected}${d.details ? `\n${d.details()}` : ""}${warning}`;
}

const ChartFinances = (props: Props): React.JSX.Element => {
  // Figure out the boundaries of the chart data
  let domainMin = 0;
  let domainMax = 0;
  const minuteScale = props.startingYear !== undefined;
  const xValue = (d: ChartData) => financeXValue(d, props.startingYear);
  const firstX = xValue(props.timeline[0]);
  const lastX = xValue(props.timeline[props.timeline.length - 1]);
  const defaultSpan = minuteScale ? 11 * MINUTES_PER_MONTH : 11;
  const rangeMin = props.domain?.[0] ?? firstX;
  const rangeMax = props.domain?.[1] ?? Math.max(rangeMin + defaultSpan, lastX);
  const months = new Array<number>(props.timeline.length);
  props.timeline.forEach((d: ChartData, i: number) => {
    domainMin = Math.min(domainMin, d.value);
    domainMax = Math.max(domainMax, d.value);
    months[i] = xValue(d);
  });
  // One aligned x per month, with each half of the series blanked out where the other one runs,
  // so that recorded months draw solid and projected ones dashed; the dashed half starts at the
  // last recorded point, so the halves meet
  const split = splitPastProjected(
    props.timeline.map((d) => d.value),
    props.timeline.map((d) => d.projected),
  );
  // The floor holds only when the data would sink below it; the headroom then pads the visible
  // span, and the part below the floor carries as a band and a tooltip note instead
  let domain = padRange(
    props.domainMin != null ? Math.max(domainMin, props.domainMin) : domainMin,
    domainMax,
  );
  if (props.domainMin != null && domain[0] < props.domainMin) {
    domain = [props.domainMin, domain[1]];
  }
  const multiyear =
    rangeMax - rangeMin > (minuteScale ? 12 * MINUTES_PER_MONTH : 12);

  const state: State = {
    timeline: props.timeline,
    format: props.format,
    formatProjected: props.formatProjected,
    formatAxis:
      props.formatAxis ||
      (props.timeline.some((point) => point.projected)
        ? props.formatProjected
        : props.format),
    range: [rangeMin, rangeMax],
    domain,
    multiyear,
    startingYear: props.startingYear,
    months,
    selectedX:
      props.selectedMonth === undefined
        ? null
        : financeXValue({ month: props.selectedMonth }, props.startingYear),
    past: split.past,
    projected: split.projected,
    pastSpans: props.negativeNote ? spansBelow(months, split.past) : [],
    projectedSpans: props.negativeNote
      ? spansBelow(months, split.projected)
      : [],
    negativeNote: props.negativeNote,
    projectedNote: props.projectedNote,
    pointTooltip: props.pointTooltip,
    warningSpans: props.warningSpans ?? [],
    warningNote: props.warningNote,
  };

  return (
    <>
      {!props.hideTitle && <div className="chartCaption">{props.title}</div>}
      <UPlotChart<State>
        ariaLabel={`Chart of ${props.title} over time${props.warningSpans?.length ? `. ${props.warningNote ?? "Warning"} periods shaded` : ""}`}
        formatSummaryValue={(value, seriesIndex) =>
          String(
            (seriesIndex === 1 ? state.formatProjected : state.format)(value),
          )
        }
        id={props.id || "chartFinances"}
        height={props.height}
        state={state}
        data={[months, split.past, split.projected]}
        seriesLabels={[`Past ${props.title}`, `Forecast ${props.title}`]}
        buildOptions={buildOptions}
        syncKey={props.syncKey}
        tooltip={tooltip}
        tooltipOutside={props.pointTooltip?.outside}
        interactiveTooltip={props.interactiveTooltip}
      />
    </>
  );
};
/**
 * The series only changes when a month rolls over or the player changes something, so memoising
 * lets the whole chart -- data prep, aligned arrays and the canvas redraw -- be skipped on the
 * frames in between. Callers should hand over a referentially stable series for exactly this.
 */
export default React.memo(ChartFinances);
