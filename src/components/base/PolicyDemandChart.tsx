import * as React from "react";
import { Box } from "@mui/material";
import UPlotChart from "./UPlotChart";
import ChartLegend from "./ChartLegend";
import { chartPalette } from "../../Theme";
import { formatSummaryWatts } from "../../helpers/SummaryFormat";
import { subscribeInterfaceScale } from "../../InterfaceScale";
import { chartScale } from "./UPlotHelpers";

const CHART_HEIGHT = 140;
interface ComparisonOptions {
  labels?: [string, string];
  /** When comparing supply, show the demand each plan must meet. */
  demand?: [number[], number[]];
}

function demandCurves(demand: ComparisonOptions["demand"]) {
  if (!demand) return [];
  const [current, changed] = demand;
  return current.every((value, i) => value === changed[i]) ? [current] : demand;
}

function comparisonLines({
  labels = ["Current plan", "With this change"],
  demand,
}: ComparisonOptions) {
  const palette = chartPalette();
  const lines = [
    {
      label: labels[0],
      stroke: palette.demand,
      style: "solid",
      dash: [],
    },
    { label: labels[1], stroke: palette.supply, style: "dashed", dash: [6, 4] },
  ];
  if (!demand) return lines;
  const shared = demandCurves(demand).length === 1;
  lines.push({
    label: shared ? "Demand" : "Current demand",
    stroke: palette.variable,
    style: "dotted",
    dash: [2, 3],
  });
  if (!shared)
    lines.push({
      label: "Demand with project",
      stroke: palette.variable,
      style: "dash-dot",
      dash: [8, 3, 2, 3],
    });
  return lines;
}

export function PolicyDemandLegend(options: ComparisonOptions) {
  return (
    <ChartLegend
      items={comparisonLines(options).map(({ label, stroke, dash }) => ({
        name: label,
        color: stroke,
        dash: dash.join(" ") || "none",
      }))}
    />
  );
}

/** Match uPlot's integer width and rounded, scaled plot height before data arrives. */
export function PolicyDemandChartPlaceholder() {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const host = ref.current!;
    const resize = () => {
      const width = Math.floor(host.getBoundingClientRect().width);
      host.style.height = Math.round(CHART_HEIGHT * chartScale(width)) + "px";
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    const unsubscribe = subscribeInterfaceScale(resize);
    return () => {
      observer.disconnect();
      unsubscribe();
    };
  }, []);
  return (
    <Box
      ref={ref}
      role="status"
      sx={{
        width: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: "text.secondary",
      }}
    >
      Estimating this choice…
    </Box>
  );
}

/** The y range for the plotted curves: their own min and max, with a little headroom. */
export function demandRange(min: number, max: number): [number, number] {
  const span = max - min;
  // A flat day (or no data) has no span to pad by, so pad by its size instead
  const pad = span > 0 ? span * 0.1 : Math.abs(max) * 0.1 || 1;
  return [Math.max(0, min - pad), max + pad];
}

export default function PolicyDemandChart({
  current,
  changed,
  labels,
  demand,
  ariaLabel = "Estimated demand: current plan and with this change, over a representative day",
}: ComparisonOptions & {
  current: number[];
  changed: number[];
  ariaLabel?: string;
}) {
  const lines = comparisonLines({ labels, demand });
  return (
    <UPlotChart
      key={lines.length}
      ariaLabel={ariaLabel}
      height={CHART_HEIGHT}
      state={{}}
      data={[
        current.map((_, i) => (i * 24) / current.length),
        current,
        changed,
        ...demandCurves(demand),
      ]}
      seriesLabels={lines.map(({ label, style }) => `${label} (${style})`)}
      formatSummaryValue={formatSummaryWatts}
      buildOptions={() => ({
        width: 0,
        height: 0,
        legend: { show: false },
        scales: {
          x: { time: false, range: [0, 24] },
          // Fitted to the data rather than anchored at zero: a program moves the day's demand
          // by a few percent, which a zero-based axis flattens into two overlapping lines
          y: { range: (_u, min, max) => demandRange(min, max) },
        },
        axes: [
          {
            stroke: chartPalette().tickLabel,
            grid: { stroke: chartPalette().grid },
            ticks: { stroke: chartPalette().tick },
            incrs: [6, 12, 24],
            values: (_u, ticks) => ticks.map((t) => `${t}:00`),
          },
          {
            stroke: chartPalette().tickLabel,
            grid: { stroke: chartPalette().grid },
            ticks: { stroke: chartPalette().tick },
            size: 60,
            values: (_u, ticks) => ticks.map((t) => formatSummaryWatts(t)),
          },
        ],
        series: [
          {},
          ...comparisonLines({ labels, demand }).map(
            ({ label, stroke, dash }) => ({
              label,
              stroke,
              width: 2,
              ...(dash.length ? { dash } : {}),
            }),
          ),
        ],
      })}
    />
  );
}
