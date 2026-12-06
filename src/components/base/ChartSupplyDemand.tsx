import {
  shortfallIntervals,
  shortfallHoverPlugin,
  shortfallTooltip,
  ShortfallInterval,
} from "./ShortfallHover";
import * as React from "react";
import uPlot from "uplot";
import UPlotChart, { BuildContext } from "./UPlotChart";
import { productionChartMotion } from "./ProductionChartMotion";
import { productionChartSurplus } from "./ProductionChartSurplus";
import {
  productionChartStrokes,
  ProductionStroke,
} from "./ProductionChartStrokes";
import {
  dayNightSegments,
  describeDayNight,
  DayNightSegment,
  dayNightRibbonPlugin,
  formatClockTime,
} from "./DayNightRibbon";
import { getInterfaceScale } from "../../InterfaceScale";
import ChartLegend, { LegendItemType } from "./ChartLegend";
import {
  anchoredForecastPaths,
  bandsPlugin,
  chartFont,
  padRange,
  patternFill,
  spansFromEdges,
  splitPastProjected,
  tickLabelFill,
  verticalLinePlugin,
  xAxis,
  baselinePlugin,
  yAxis,
} from "./UPlotHelpers";
import {
  formatMinuteOfDayChartAxis,
  getDateFromMinute,
  getHourTicks,
} from "../../helpers/DateTime";
import {
  formatForecastWatts,
  formatWatts,
  formatNumber,
  formatForecastNumber,
  formatForecastWattsAxis as formatWattsAxis,
} from "../../helpers/Format";
import { getIntersectionX } from "../../helpers/Math";
import { WEATHER_DEPENDENT_FUELS } from "../../Constants";
import { chartPalette, getThemeVersion, subscribeThemeMode } from "../../Theme";
import {
  FuelNameType,
  LocationType,
  SpeedType,
  TickPresentFutureType,
  UnitSystemType,
} from "../../Types";

import {
  formatForecastTemperature,
  formatTemperature,
} from "../../helpers/Units";
import { useUnits } from "./UnitsContext";

type ChartData = Pick<
  TickPresentFutureType,
  | "minute"
  | "supplyW"
  | "demandW"
  | "supplyByFuel"
  | "storageChargeW"
  | "customerBatteryGridChargeW"
  | "storageDischargeW"
  | "importedW"
  | "exportedW"
> &
  Partial<Pick<TickPresentFutureType, "temperatureC" | "windKph">>;

interface BlackoutEdges {
  minute: number;
  value: number;
}

export interface Props {
  currentMinute: number;
  location: LocationType;
  height?: number;
  legend?: boolean;
  highlightSurplus?: boolean;
  /** Treat `height` as measured pixels. */
  exactHeight?: boolean;
  timeline: ChartData[];
  startingYear: number;
  /** Individual fuel details follow the dispatch order in the facility list. */
  fuelOrder?: FuelNameType[];
  speed?: SpeedType;
  /** Keep wind out of the tooltip; Mission 1's fleet can't act on it. */
  hideWind?: boolean;
}

// Everything the plot's callbacks read. Rebuilt every render and handed to UPlotChart, which
// keeps the newest one reachable from options that were built once.
interface State {
  timeline: ChartData[];
  domain: [number, number];
  range: [number, number];
  hourTicks: number[];
  dayNight: DayNightSegment[];
  location: LocationType;
  blackoutSpans: Array<[number, number]>;
  shortfalls: ShortfallInterval[];
  currentMinute: number | null;
  minute: number;
  speed: SpeedType;
  sources: SupplySource[];
  bySource: number[][];
  supply: number[];
  totalDemand: number[];
  loadStack: number[][];
  startingYear: number;
  units: UnitSystemType;
  hideWind: boolean;
  highlightSurplus: boolean;
}

// Fuel boundaries stay lighter than the demand the player has to meet. Solid records and
// dashed forecasts meet at now; fills stay subtle so blackout shading remains visible.
const SUPPLY_WIDTH = 1.5;
const DEMAND_WIDTH = 3;
const SUPPLY_FORECAST_DASH = [2, 3];
const DEMAND_FORECAST_DASH = [8, 4];
type SupplySource = "Variable" | "Dispatchable" | "Storage" | "Interties";

const SOURCE_LEGEND: Record<SupplySource, string> = {
  Variable: "Variable (solar, wind)",
  Dispatchable: "Dispatchable (coal, gas…)",
  Storage: "Storage",
  Interties: "Trade",
};

function sourcePattern(source: SupplySource): LegendItemType["pattern"] {
  if (source === "Storage") return "hatch";
  if (source === "Interties") return "vertical";
  return undefined;
}

function sourceColor(source: SupplySource): string {
  if (source === "Variable") return chartPalette().variable;
  if (source === "Dispatchable") return chartPalette().onDemand;
  if (source === "Storage") return chartPalette().storage;
  return chartPalette().intertie;
}

export function productionStack(
  timeline: ChartData[],
  fuelOrder: FuelNameType[],
) {
  const present = new Set<FuelNameType>();
  timeline.forEach((tick) => {
    (Object.keys(tick.supplyByFuel) as FuelNameType[]).forEach((fuel) => {
      if ((tick.supplyByFuel[fuel] || 0) > 0) present.add(fuel);
    });
  });
  const fuels = [...new Set([...fuelOrder, ...present])].filter((fuel) =>
    present.has(fuel),
  );
  const byFuel = fuels.map((fuel) =>
    timeline.map((tick) => tick.supplyByFuel[fuel] || 0),
  );
  const production = timeline.map(() => 0);
  const stacked = byFuel.map((values) => {
    values.forEach((value, i) => (production[i] += value));
    return [...production];
  });
  return { fuels, byFuel, stacked, production };
}

function storageChargingW(tick: ChartData): number {
  return (tick.storageChargeW || 0) + (tick.customerBatteryGridChargeW || 0);
}

export function supplyDemandStack(
  timeline: ChartData[],
  fuelOrder: FuelNameType[],
) {
  const { fuels, byFuel, production } = productionStack(timeline, fuelOrder);
  const grouped = [timeline.map(() => 0), timeline.map(() => 0)];
  fuels.forEach((fuel, i) => {
    const group = WEATHER_DEPENDENT_FUELS.includes(fuel) ? 0 : 1;
    byFuel[i].forEach((value, j) => (grouped[group][j] += value));
  });
  const sources: SupplySource[] = [];
  const bySource: number[][] = [];
  const stacked: number[][] = [];
  const cumulative = timeline.map(() => 0);
  (["Variable", "Dispatchable"] as const).forEach((source, i) => {
    if (!grouped[i].some((value) => value > 0)) return;
    sources.push(source);
    bySource.push(grouped[i]);
    grouped[i].forEach((value, j) => (cumulative[j] += value));
    stacked.push([...cumulative]);
  });
  const supply = [...production];
  const flows: Array<[SupplySource, number[]]> = [
    ["Storage", timeline.map((tick) => tick.storageDischargeW || 0)],
    ["Interties", timeline.map((tick) => tick.importedW || 0)],
  ];
  // Include a source throughout the displayed day, even when its current output is zero.
  flows.forEach(([source, values]) => {
    const outward = timeline.some((tick) =>
      source === "Storage"
        ? storageChargingW(tick) > 0
        : (tick.exportedW || 0) > 0,
    );
    if (!outward && !values.some((value) => value > 0)) return;
    sources.push(source);
    bySource.push(values);
    values.forEach((value, i) => (supply[i] += value));
    stacked.push([...supply]);
  });
  // Charging is the power drawn from the grid, before storage conversion losses. Stored Wh
  // and those losses must not be added again to this power balance.
  const storageCharging = timeline.map(storageChargingW);
  const totalDemand = timeline.map(
    (tick, i) => tick.demandW + storageCharging[i] + (tick.exportedW || 0),
  );
  const loadStack = [
    timeline.map((tick) => tick.demandW),
    timeline.map((tick, i) => tick.demandW + storageCharging[i]),
    totalDemand,
  ];
  return {
    sources,
    bySource,
    stacked,
    supply,
    totalDemand,
    loadStack,
    storageCharging,
    fuels,
    byFuel,
  };
}

function sourceFill(
  source: SupplySource,
  allocation = false,
): uPlot.Series["fill"] {
  const palette = chartPalette();
  if (source === "Variable") return palette.variableFill;
  if (source === "Dispatchable") return palette.onDemandFill;
  // Loads allocate the production underneath them. A solid chart surface prevents the
  // generation tint bleeding through and keeps each flow's appearance consistent.
  return patternFill(
    sourcePattern(source) === "hatch" ? "hatch" : "vertical",
    allocation,
    source === "Storage",
  );
}

function buildOptions({
  getState,
  scale,
  registerDataUpdate,
}: BuildContext<State>): uPlot.Options {
  const { sources, highlightSurplus } = getState();
  const motion = productionChartMotion(getState);
  const loadBaseStart = sources.length + 1;
  const surplus = productionChartSurplus(
    sources.length,
    loadBaseStart + 2,
    highlightSurplus,
  );
  const fuelLineStart = loadBaseStart + 3;
  const chargingLineStart = fuelLineStart + sources.length * 2;
  const loadLineStart = chargingLineStart + 2;
  const demandLineStart = loadLineStart + 2;
  const strokes: ProductionStroke[] = [];
  const cache = productionChartStrokes(getState, strokes, motion.refresh);
  registerDataUpdate?.(cache.updateData);
  const linear = uPlot.paths.linear!();
  const linePair = (
    stroke: string,
    width: number,
    dash: number[],
    pastIndex: number,
  ): uPlot.Series[] => {
    strokes.push({ pastIndex, color: stroke, width, dash });
    return [
      {
        stroke,
        width,
        paths: cache.paths(linear),
        points: { show: false },
        spanGaps: false,
      },
      {
        stroke,
        width,
        dash,
        paths: cache.paths(anchoredForecastPaths(pastIndex)),
        points: { show: false },
        spanGaps: false,
      },
    ];
  };
  let nowFill: string | undefined;
  let nowHalfWidth: number | undefined;
  return {
    width: 0, // set by UPlotChart
    height: 0,
    pxAlign: 1,
    // Caption space follows the interface font, independently of plot width.
    padding: [14 * getInterfaceScale(), 16, 24 * getInterfaceScale(), 0],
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
      xAxis(getInterfaceScale(), {
        size: 27,
        splits: () => getState().hourTicks,
        values: (_u, splits) => splits.map(formatMinuteOfDayChartAxis),
      }),
      yAxis(scale, {
        values: (_u, splits) => splits.map((t) => formatWattsAxis(t, splits)),
      }),
    ],
    series: [
      {},
      ...sources.map((source) => ({
        fill: sourceFill(source),
        paths: surplus.paths(linear),
        width: 0,
        points: { show: false },
      })),
      { width: 0, points: { show: false } },
      { fill: sourceFill("Storage", true), width: 0, points: { show: false } },
      {
        fill: sourceFill("Interties", true),
        width: 0,
        points: { show: false },
      },
      ...sources.flatMap((source, i) =>
        linePair(
          sourceColor(source),
          SUPPLY_WIDTH,
          SUPPLY_FORECAST_DASH,
          fuelLineStart + i * 2,
        ),
      ),
      // Draw the charging/export divider after every fill so allocation bands cannot hide it.
      ...linePair(
        sourceColor("Storage"),
        SUPPLY_WIDTH,
        SUPPLY_FORECAST_DASH,
        chargingLineStart,
      ),
      ...linePair(
        chartPalette().demand,
        SUPPLY_WIDTH,
        SUPPLY_FORECAST_DASH,
        loadLineStart,
      ),
      ...linePair(
        chartPalette().demand,
        DEMAND_WIDTH,
        DEMAND_FORECAST_DASH,
        demandLineStart,
      ),
    ],
    bands: [
      ...sources
        .slice(1)
        .map((_source, i) => ({ series: [i + 2, i + 1] as [number, number] })),
      { series: [loadBaseStart + 1, loadBaseStart] },
      { series: [loadBaseStart + 2, loadBaseStart + 1] },
    ],
    plugins: [
      dayNightRibbonPlugin(getState),
      bandsPlugin(() => getState().blackoutSpans, chartPalette().blackout),
      shortfallHoverPlugin(() => getState().shortfalls),
      baselinePlugin(chartPalette().axis),
      surplus.plugin,
      cache.plugin,
      motion.plugin,
      verticalLinePlugin(
        () => (motion.active() ? null : getState().currentMinute),
        chartPalette().axis,
        1,
      ),
      {
        hooks: {
          draw: (u) => {
            if (motion.active()) return;
            const now = getState().currentMinute;
            if (now == null) return;
            const ratio = uPlot.pxRatio;
            u.ctx.save();
            u.ctx.font = chartFont(ratio);
            // Resolved on the first draw only: UPlotChart rebuilds these options (and so
            // this closure) on theme, text-size and font-ready changes.
            nowFill ??=
              getComputedStyle(document.documentElement).getPropertyValue(
                "--cursor-line",
              ) || tickLabelFill();
            u.ctx.fillStyle = nowFill;
            u.ctx.textAlign = "center";
            u.ctx.textBaseline = "alphabetic";
            nowHalfWidth ??= u.ctx.measureText("Now").width / 2;
            const x = Math.max(
              u.bbox.left + nowHalfWidth,
              Math.min(
                u.bbox.left + u.bbox.width - nowHalfWidth,
                u.valToPos(now, "x", true),
              ),
            );
            u.ctx.fillText("Now", x, u.bbox.top - 4 * ratio);
            u.ctx.restore();
          },
        },
      },
    ],
  };
}

// Descriptive conditions, independent of the simulation's facility-specific limits.
export function productionWeather(
  tick: Pick<ChartData, "temperatureC" | "windKph">,
  units: UnitSystemType,
  projected = true,
  hideWind = false,
): string[] {
  const conditions: string[] = [];
  if (tick.temperatureC !== undefined) {
    const label =
      tick.temperatureC <= 0 ? "Cold " : tick.temperatureC >= 30 ? "Hot " : "";
    conditions.push(
      `${label}${(projected ? formatForecastTemperature : formatTemperature)(tick.temperatureC, units)}`,
    );
  }
  if (!hideWind && tick.windKph !== undefined) {
    const speed = units === "imperial" ? tick.windKph / 1.609344 : tick.windKph;
    conditions.push(
      `${tick.windKph >= 30 ? "Windy" : "Wind"} ${(projected ? formatForecastNumber : formatNumber)(speed)} ${units === "imperial" ? "mph" : "km/h"}`,
    );
  }
  return conditions;
}

export function formatProductionTooltip(
  idx: number,
  state: Pick<
    State,
    | "timeline"
    | "sources"
    | "bySource"
    | "supply"
    | "totalDemand"
    | "startingYear"
  > & {
    units?: UnitSystemType;
    shortfalls?: ShortfallInterval[];
    minute?: number;
    hideWind?: boolean;
  },
  minute = state.timeline[idx].minute,
): string {
  const d = state.timeline[idx];
  const date = getDateFromMinute(minute, state.startingYear);
  const time = formatClockTime(date.minuteOfDay);
  const projected = d.minute >= (state.minute ?? 0);
  const watts = projected ? formatForecastWatts : formatWatts;
  const weather = productionWeather(
    d,
    state.units ?? "metric",
    projected,
    state.hideWind,
  );
  const loads: Array<[string, number | undefined]> = [
    ["Storage charging", storageChargingW(d)],
    [SOURCE_LEGEND.Interties, d.exportedW],
  ];
  const shortfall = shortfallTooltip(
    state.timeline,
    state.shortfalls || [],
    minute,
    watts,
  );
  const unusedSurplus = state.supply[idx] - state.totalDemand[idx];
  return [
    time + shortfall,
    `Total supply: ${watts(state.supply[idx])}`,
    ...state.sources.map(
      (source, i) =>
        `${source === "Interties" ? SOURCE_LEGEND.Interties : source}: ${watts(state.bySource[i][idx])}`,
    ),
    "",
    `Total load: ${watts(state.totalDemand[idx])}`,
    `Demand: ${watts(d.demandW)}`,
    ...loads
      .filter(([_label, value]) => value && value > 0)
      .map(([label, value]) => `${label}: ${watts(value!)}`),
    ...(unusedSurplus > 0.5 ? [`Unused surplus: ${watts(unusedSurplus)}`] : []),
    ...(weather.length ? ["", `Weather: ${weather.join(" · ")}`] : []),
  ].join("\n");
}

const ChartSupplyDemand = (props: Props): React.JSX.Element => {
  React.useSyncExternalStore(
    subscribeThemeMode,
    getThemeVersion,
    getThemeVersion,
  );
  const units = useUnits();
  const {
    startingYear,
    height,
    legend,
    timeline,
    location,
    fuelOrder = [],
    hideWind,
  } = props;
  const {
    sources,
    bySource,
    stacked,
    supply,
    totalDemand,
    loadStack,
    storageCharging,
    fuels,
    byFuel,
  } = supplyDemandStack(timeline, fuelOrder);
  // Figure out the boundaries of the chart data
  let domainMax = 0;
  const rangeMin = timeline[0].minute;
  const rangeMax = timeline[timeline.length - 1].minute;
  timeline.forEach((_d: ChartData, i) => {
    domainMax = Math.max(domainMax, supply[i], totalDemand[i]);
  });

  const dayNight = dayNightSegments(
    [rangeMin, rangeMax],
    startingYear,
    location,
  );

  // "Demand peaks in the early evening" only lands if you can read the clock off the axis
  const hourTicks = getHourTicks(rangeMin, rangeMax);

  // BLACKOUT CALCULATION
  let blackoutCount = 0;
  const blackouts = [
    {
      minute: rangeMin,
      value: 0,
    },
  ] as BlackoutEdges[];
  let prev = timeline[0];
  let isBlackout = prev.demandW > prev.supplyW;
  if (isBlackout) {
    blackouts.push({
      minute: rangeMin,
      value: domainMax,
    });
    blackoutCount++;
  }
  timeline.forEach((d: ChartData) => {
    if (d.demandW > d.supplyW && !isBlackout) {
      // Blackout starting: low then high edge
      const intersectionTime = getIntersectionX(
        prev.minute,
        prev.supplyW,
        d.minute,
        d.supplyW,
        prev.minute,
        prev.demandW,
        d.minute,
        d.demandW,
      );
      blackouts.push({ minute: intersectionTime, value: 0 });
      blackouts.push({ minute: intersectionTime, value: domainMax });
      isBlackout = true;
      blackoutCount++;
    } else if (d.demandW <= d.supplyW && isBlackout) {
      // Blackout ending: high then low edge
      const intersectionTime = getIntersectionX(
        prev.minute,
        prev.supplyW,
        d.minute,
        d.supplyW,
        prev.minute,
        prev.demandW,
        d.minute,
        d.demandW,
      );
      blackouts.push({ minute: intersectionTime, value: domainMax });
      blackouts.push({ minute: intersectionTime, value: 0 });
      isBlackout = false;
    }
    prev = d;
  });
  // Final entry
  blackouts.push({
    minute: rangeMax,
    value: isBlackout ? domainMax : 0,
  });

  // Fill continuous bands, then draw each boundary as solid history and dashed forecast.
  const currentMinute = props.currentMinute || 0;
  const isForecast = timeline.map((d: ChartData) => d.minute >= currentMinute);
  const fuelLines = stacked.flatMap((values) => {
    const split = splitPastProjected(values, isForecast, { bridgeEnd: true });
    return [split.past, split.projected];
  });
  const charging = splitPastProjected(
    loadStack[1].map((value, i) =>
      storageCharging[i] > 0 && (timeline[i].exportedW || 0) > 0 ? value : null,
    ),
    isForecast,
    { bridgeEnd: true },
  );
  const load = splitPastProjected(totalDemand, isForecast, {
    bridgeEnd: true,
  });
  const demand = splitPastProjected(
    timeline.map((tick) => tick.demandW),
    isForecast,
    {
      bridgeEnd: true,
    },
  );
  const minutes = new Array<number>(timeline.length);
  timeline.forEach((d: ChartData, i: number) => {
    minutes[i] = d.minute;
  });

  const state: State = {
    timeline,
    domain: [0, padRange(0, domainMax)[1]],
    range: [rangeMin, rangeMax],
    hourTicks,
    dayNight,
    location,
    blackoutSpans: spansFromEdges(blackouts),
    shortfalls: shortfallIntervals(timeline, spansFromEdges(blackouts)),
    currentMinute:
      currentMinute <= rangeMin || currentMinute >= rangeMax
        ? null
        : currentMinute,
    minute: currentMinute,
    speed: props.speed ?? "PAUSED",
    sources,
    bySource,
    supply,
    totalDemand,
    loadStack,
    startingYear,
    units,
    hideWind: hideWind ?? false,
    highlightSurplus: !!props.highlightSurplus,
  };

  return (
    <div id="chartSupplyDemand" className="dailyProductionChart">
      {legend && (
        <ChartLegend
          note={
            props.highlightSurplus &&
            supply.some((power, i) => power > totalDemand[i] + 0.5)
              ? "Supply above total load is unused surplus"
              : undefined
          }
          items={[
            { name: "Demand", color: chartPalette().demand, dash: "8,4" },
            ...sources.map((source) => ({
              name: SOURCE_LEGEND[source],
              color:
                source === "Interties"
                  ? chartPalette().powerFlowPattern
                  : sourceColor(source),
              pattern: sourcePattern(source),
              fill:
                source === "Storage"
                  ? chartPalette().storageFill
                  : source === "Interties"
                    ? chartPalette().powerFlowFill
                    : undefined,
            })),
          ]}
        />
      )}
      <UPlotChart<State>
        exactHeight={props.exactHeight}
        ariaLabel={`Chart of electricity supply and demand over the day. Day/night ribbon: ${describeDayNight(dayNight)}. Generation is grouped as Variable and Dispatchable. Storage discharge and imports add to supply; charging and exports use matching patterned bands above customer demand. The top load boundary includes charging and exports. Unfilled gaps between total load and supply show unused surplus. ${blackoutCount ? `${blackoutCount} blackout period${blackoutCount === 1 ? "" : "s"} shaded` : "No blackouts"}`}
        interactiveTooltip
        formatSummaryValue={(value, _series, point) =>
          (isForecast[point] ? formatForecastWatts : formatWatts)(value)
        }
        summaryRangeGroup={(_series, point) =>
          isForecast[point] ? "forecast" : "recorded"
        }
        height={height}
        state={state}
        data={[
          minutes,
          ...stacked,
          ...loadStack,
          ...fuelLines,
          charging.past,
          charging.projected,
          load.past,
          load.projected,
          demand.past,
          demand.projected,
        ]}
        summaryData={[
          minutes,
          ...bySource,
          ...byFuel,
          supply,
          timeline.map((tick) => tick.demandW),
          storageCharging,
          timeline.map((tick) => tick.exportedW || 0),
          totalDemand,
        ]}
        seriesLabels={[
          ...sources.map((source) =>
            source === "Storage"
              ? "Storage discharging"
              : source === "Interties"
                ? "Trade imports"
                : source,
          ),
          ...fuels,
          "Total supply",
          "Demand",
          "Storage charging",
          "Trade exports",
          "Total load",
        ]}
        buildOptions={buildOptions}
        structureKey={`${sources.join(",")}:${!!props.highlightSurplus}`}
        tooltip={formatProductionTooltip}
      />
    </div>
  );
};
export default React.memo(ChartSupplyDemand);
