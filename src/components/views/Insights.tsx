import "./Insights.scss";
import { TransitionGroup } from "react-transition-group";
import RemovalCollapse from "../base/RemovalCollapse";
import { currencyForLocation, CurrencyType } from "../../helpers/Currency";
import { currencyFormatters } from "../../helpers/Format";
import { activeScenario, currentTick } from "../../helpers/GameSelectors";
import * as React from "react";
import {
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  IconButton,
  ListSubheader,
  Menu,
  MenuItem,
  Select,
  SelectChangeEvent,
  TextField,
  Toolbar,
  Typography,
} from "@mui/material";
import { Tooltip } from "../base/ThemedTooltip";
import AppIcon from "../base/AppIcon";
import DecisionDialog from "../base/DecisionDialog";
import { ArrowDownIcon } from "@phosphor-icons/react/dist/csr/ArrowDown";
import { ArrowUpIcon } from "@phosphor-icons/react/dist/csr/ArrowUp";
import {
  ChevronLeftGlyph,
  ChevronRightGlyph,
  OverflowMenuGlyph,
} from "../base/Glyphs";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus";
import { CornersOutIcon } from "@phosphor-icons/react/dist/csr/CornersOut";
import { CornersInIcon } from "@phosphor-icons/react/dist/csr/CornersIn";
import { FloppyDiskIcon } from "@phosphor-icons/react/dist/csr/FloppyDisk";
import { ArrowClockwiseIcon } from "@phosphor-icons/react/dist/csr/ArrowClockwise";
import { TrashIcon } from "@phosphor-icons/react/dist/csr/Trash";
import { PencilSimpleIcon } from "@phosphor-icons/react/dist/csr/PencilSimple";
import { MagnifyingGlassPlusIcon } from "@phosphor-icons/react/dist/csr/MagnifyingGlassPlus";
import { MagnifyingGlassMinusIcon } from "@phosphor-icons/react/dist/csr/MagnifyingGlassMinus";
import {
  DerivedHistoryKeysType,
  EvidenceRequestType,
  FuelNameType,
  GameType,
  MonthlyHistoryType,
  PricedFuelNameType,
  StoryActionTargetType,
  TickPresentFutureType,
  UnitSystemType,
} from "../../Types";
import { MONTHS, PRICED_FUELS } from "../../Constants";
import { FORECASTING_HEAT_WAVE_KEY } from "../../data/OfficialScenarioRules";
import {
  deriveExpandedSummary,
  getDateFromMinute,
  MINUTES_PER_MONTH,
} from "../../helpers/DateTime";
import { getDispatchOrderedFuels } from "../../helpers/Energy";
import {
  formatForecastNumber,
  formatForecastPercent,
  formatForecastWatts,
  formatForecastWattHours,
  formatCustomerCount,
  formatPercent,
} from "../../helpers/Format";
import {
  getStorageJson,
  getStorageString,
  setStorageKeyValue,
} from "../../LocalStorage";
import {
  forecastViewportBounds,
  projectionCashOffset,
  ProjectionView,
} from "../../helpers/Projection";
import {
  projectionReady,
  readProjection,
  requestProjection,
  signature as projectionSignature,
  subscribeProjection,
} from "../base/DeferredProjection";
import {
  chartPalette,
  demandTypeColors,
  fuelColors,
  fuelDashArrays,
  waterDashArrays,
  withAlpha,
} from "../../Theme";
import ChartForecastDemandByType, {
  demandTypesBySizeAtStart,
} from "../base/ChartForecastDemandByType";
import ChartFinances from "../base/ChartFinances";
import ManualLink from "../base/ManualLink";
import ConceptIcon from "../base/ConceptIcon";
import { MANUAL_SECTION, ManualSectionTitleType } from "../base/ManualEntries";
import FuelFilter from "../base/FuelFilter";
import { ExpandedChartPresentation } from "../base/ChartPresentationContext";
import { SuspendCoveredMap } from "../base/WorkspaceMapRendering";
import ChartForecastFuelPrices from "../base/ChartForecastFuelPrices";
import ChartForecastPowerExchange from "../base/ChartForecastPowerExchange";
import ChartForecastStorage from "../base/ChartForecastStorage";
import ChartForecastSupplyByFuel, {
  forecastFuels,
} from "../base/ChartForecastSupplyByFuel";
import ChartForecastSupplyDemand from "../base/ChartForecastSupplyDemand";
import ChartForecastWater from "../base/ChartForecastWater";
import ChartForecastWeather from "../base/ChartForecastWeather";
import ChartLegend from "../base/ChartLegend";
import GameCard from "../base/GameCard";
import {
  firstShortfallMinute,
  forecastShortfalls,
} from "../../helpers/ForecastShortfalls";
import {
  largeMassUnit,
  temperatureUnit,
  toDisplayLargeMass,
} from "../../helpers/Units";
import { UnitsContext } from "../base/UnitsContext";
import {
  HistoryMetricKeyType,
  historyMetrics,
} from "../../helpers/HistoryMetrics";
import { sampleForecastTimeline } from "../../helpers/ForecastSampling";
import { useAppSelector } from "../../Store";
import {
  ChartAnnotationsContext,
  type ChartAnnotationsValue,
} from "../base/ChartAnnotationsContext";
import { ChartAxisAlignment } from "../base/ChartAxisAlignment";
import InsightEventRail from "../base/InsightEventRail";
import { UpcomingStoryEventType } from "./StoryEventSelectors";
import {
  ChartViewportContext,
  ChartViewportRange,
  clampChartViewport,
  eventChartViewport,
  panChartViewport,
  rangesEqual,
  zoomChartViewport,
} from "../base/ChartViewportContext";
import PowerExchangeSummary, {
  LivePowerExchangeSummary,
} from "../base/PowerExchangeSummary";
import { transmissionAvailable } from "../../data/AdjacentMarkets";
import ChartSupplyDemandRanges, {
  monthlyShortfalls,
  shortfallsWithin,
  supplyDemandMonthlyRanges,
} from "../base/ChartSupplyDemandRanges";
import ChartMonthlySpareCapacity from "../base/ChartMonthlySpareCapacity";
import { ToolScrollMemory } from "../base/GameToolMemory";
import InsightsFinances, { financeCashSnapshot } from "./InsightsFinances";
import "./InsightsControls.scss";

// Matched by target rather than step number, which shifts whenever a tutorial step is edited.

export type InsightLayerId =
  | "supplyDemand"
  | "spareCapacity"
  | "powerExchange"
  | "demandByType"
  | "supplyByFuel"
  | "storage"
  | "fuelPrices"
  | "water"
  | "weather"
  | "profit"
  | "cash"
  | "customers"
  | "emissions"
  | "financeDetails"
  | "inflationInterest";

const STORY_INSIGHT_LAYERS: Record<
  NonNullable<Extract<StoryActionTargetType, { card: "INSIGHTS" }>["layer"]>,
  InsightLayerId
> = {
  FINANCES: "financeDetails",
  SUPPLY_DEMAND: "supplyDemand",
  SPARE_CAPACITY: "spareCapacity",
  CASH: "cash",
  FUEL_PRICES: "fuelPrices",
};

export function storyInsightLayer(layer?: string): InsightLayerId | undefined {
  return layer !== undefined && Object.hasOwn(STORY_INSIGHT_LAYERS, layer)
    ? STORY_INSIGHT_LAYERS[layer as keyof typeof STORY_INSIGHT_LAYERS]
    : undefined;
}

type LayerGroup = "Grid" | "Customers" | "Economics" | "Environment";

export interface InsightLayerDefinition {
  id: InsightLayerId;
  label: string;
  group: LayerGroup;
  availability?: "storage" | "hydro" | "transmission";
}

export const INSIGHT_LAYERS: readonly InsightLayerDefinition[] = [
  { id: "supplyDemand", label: "Supply & Demand", group: "Grid" },
  { id: "spareCapacity", label: "Lowest reserve", group: "Grid" },
  {
    id: "powerExchange",
    label: "Trade",
    group: "Grid",
    availability: "transmission",
  },
  {
    id: "demandByType",
    label: "Demand by use",
    group: "Customers",
  },
  { id: "supplyByFuel", label: "Supply by Fuel", group: "Grid" },
  {
    id: "storage",
    label: "Stored Energy",
    group: "Grid",
    availability: "storage",
  },
  { id: "customers", label: "Customers", group: "Customers" },
  { id: "profit", label: "Profit", group: "Economics" },
  { id: "cash", label: "Cash", group: "Economics" },
  { id: "financeDetails", label: "Finance details", group: "Economics" },
  { id: "fuelPrices", label: "Fuel Prices", group: "Economics" },
  {
    id: "inflationInterest",
    label: "Inflation & Interest",
    group: "Economics",
  },
  {
    id: "emissions",
    label: "Emissions (CO₂e)",
    group: "Environment",
  },
  { id: "weather", label: "Temperature", group: "Environment" },
  { id: "water", label: "Water", group: "Environment", availability: "hydro" },
] as const;

/** Ledger and other table-led layers own their controls inside the layer. */
const TABLE_LAYERS = ["financeDetails"] as const;
export type ChartLayerId = Exclude<
  InsightLayerId,
  (typeof TABLE_LAYERS)[number]
>;

export function isChartLayer(id: InsightLayerId): id is ChartLayerId {
  return !(TABLE_LAYERS as readonly InsightLayerId[]).includes(id);
}

/** Every chart opens only its own subsection of Insights & data layers. */
export const INSIGHT_LAYER_MANUAL: Record<
  ChartLayerId,
  ManualSectionTitleType
> = {
  supplyDemand: MANUAL_SECTION.SUPPLY_DEMAND,
  spareCapacity: MANUAL_SECTION.LOWEST_RESERVE,
  powerExchange: MANUAL_SECTION.POWER_EXCHANGE,
  demandByType: MANUAL_SECTION.DEMAND_BY_USE,
  supplyByFuel: MANUAL_SECTION.SUPPLY_BY_FUEL,
  storage: MANUAL_SECTION.STORED_ENERGY,
  customers: MANUAL_SECTION.CUSTOMERS,
  profit: MANUAL_SECTION.PROFIT,
  cash: MANUAL_SECTION.CASH,
  fuelPrices: MANUAL_SECTION.FUEL_PRICES,
  inflationInterest: MANUAL_SECTION.INFLATION_INTEREST,
  emissions: MANUAL_SECTION.EMISSIONS,
  weather: MANUAL_SECTION.TEMPERATURE,
  water: MANUAL_SECTION.WATER,
};

export type DefaultInsightPresetId =
  "overview" | "reliability" | "profitability" | "growth" | "decarbonization";

export type InsightPresetId =
  DefaultInsightPresetId | "custom" | `saved:${string}`;

export interface CustomInsightPreset {
  id: string;
  name: string;
  layers: InsightLayerId[];
}

interface InsightPresetLibrary {
  defaults: Partial<Record<DefaultInsightPresetId, InsightLayerId[]>>;
  custom: CustomInsightPreset[];
}

export const INSIGHT_PRESETS: Record<
  DefaultInsightPresetId,
  { label: string; layers: InsightLayerId[] }
> = {
  // Each preset reads from the outcome a player is trying to protect into the causes they can
  // act on. Overview keeps reliability, affordability and climate impact together; the
  // diagnostic presets explain the causes without filling the opening view with every metric.
  overview: {
    label: "Overview",
    layers: ["supplyDemand", "spareCapacity", "cash", "emissions"],
  },
  reliability: {
    label: "Reliability",
    layers: [
      "supplyDemand",
      "spareCapacity",
      "powerExchange",
      "supplyByFuel",
      "storage",
      "weather",
      "water",
    ],
  },
  profitability: {
    label: "Profitability",
    layers: ["financeDetails", "profit", "cash", "fuelPrices"],
  },
  growth: {
    label: "Growth & pricing",
    layers: ["customers", "demandByType", "supplyDemand", "profit"],
  },
  decarbonization: {
    label: "Emissions",
    layers: [
      "emissions",
      "supplyByFuel",
      "supplyDemand",
      "fuelPrices",
      "profit",
    ],
  },
};

const LAYERS_KEY = "insightsLayers";
const ACTIVE_PRESET_KEY = "insightsActivePreset";
const PRESET_LIBRARY_KEY = "insightsPresetLibrary";
export const MAX_CUSTOM_INSIGHT_PRESETS = 10;
const MAX_PRESET_NAME_LENGTH = 40;
const SYNC_KEY = "insights";
const GROUPS: LayerGroup[] = ["Grid", "Customers", "Economics", "Environment"];
const ALL_LAYER_IDS = new Set(INSIGHT_LAYERS.map((layer) => layer.id));

// The forecast skips ordinary ticks. Only wake the annotation consumers for the live clock.
function LiveChartAnnotations({
  value,
  children,
}: React.ProviderProps<ChartAnnotationsValue>) {
  const now = useAppSelector((state) => state.game.date.minute);
  return (
    <ChartAnnotationsContext.Provider value={{ ...value, now }}>
      {children}
    </ChartAnnotationsContext.Provider>
  );
}

export interface StateProps {
  systemCurrency?: CurrencyType;
  planningMonth?: number;
  savedViewport?: SavedViewport;
  evidenceRequest?: import("../../Types").EvidenceRequestType;
  evidenceRunId?: number;
  activeCard?: import("../../Types").CardNameType;
  game: GameType;
  /** The connected game reads the live exchange from its own subscription. */
  live?: boolean;
  selectedFacilityId: number | null;
  facilityDragActive: boolean;
  focusLayer?: InsightLayerId;
  tutorialResultLayer?: InsightLayerId;
  upcomingEvents?: UpcomingStoryEventType[];
}

export interface DispatchProps {
  onPlanningMonth?: (month: number) => void;
  onViewportChange?: (saved: SavedViewport) => void;
  onEvidenceReady?: (
    request: import("../../Types").EvidenceRequestType,
    element: HTMLElement | null,
  ) => void;
  /** Announces a chart entering or leaving full screen, for the tutorial's expand step. */
  onChartExpandedChange?: (layer: string | undefined) => void;
}

export interface Props extends StateProps, DispatchProps {}

type SavedViewport = { viewport: [number, number]; month: number };

interface State {
  compact: boolean;
  expandedLayer?: InsightLayerId;
  expandedPlaceholderHeight: number;
  selectedPriceFuel?: PricedFuelNameType;
  selectedSupplyFuel?: FuelNameType;
  temporaryLayer?: InsightLayerId;
  layers: InsightLayerId[];
  preset: InsightPresetId;
  presetDirty: boolean;
  presetLibrary: InsightPresetLibrary;
  presetMenuAnchor: HTMLElement | null;
  presetDialog: "saveAs" | "rename" | "delete" | "restore" | null;
  presetName: string;
  presetNameError: string;
  layersOpen: boolean;
  activeEventKey?: string;
  viewport: ChartViewportRange;
  // The game month the viewport was last advanced to
  viewportMonth: number;
  viewportTermStartMonth: number;
  viewportAnnouncement: string;
  // When set, the charts ease toward `viewport` over this duration instead of jumping.
  // Button and deep-link moves set it; gesture-driven moves clear it so they track the input.
  viewportAnimationMs?: number;
  // Charts that have started animating a button-driven move and not yet resolved it. While
  // any is in flight, the charts' data window covers the whole travel of the move, so the
  // series stay drawn end to end while the frame slides.
  easeActiveCount: number;
  // Where the button-driven move above started, the other end of that travel.
  viewportFrom?: ChartViewportRange;
}

const VIEWPORT_ZOOM_FACTOR = 0.5;
const VIEWPORT_PAN_FRACTION = 0.25;
// Button-driven moves ease so the range visibly settles; drag, pinch and wheel stay instant.
const VIEWPORT_ZOOM_ANIMATION_MS = 500;
const VIEWPORT_PAN_ANIMATION_MS = 300;

function scenarioEndMinute(game: GameType): number | undefined {
  const months = activeScenario(game)?.durationMonths;
  return months
    ? (months + (game.campaign?.termStartMonth ?? 0)) * MINUTES_PER_MONTH
    : undefined;
}

// Begin with the scenario's planning horizon; unbounded games use twenty years.
function initialViewport(game: GameType): ChartViewportRange {
  const bounds = forecastViewportBounds(game);
  return clampChartViewport(
    bounds,
    [0, scenarioEndMinute(game) ?? 20 * 12 * MINUTES_PER_MONTH],
    MINUTES_PER_MONTH,
  );
}

// A range pinned to scenario start or end keeps that edge as months pass; any other edge slides
// with the calendar so a zoomed "next few months" window stays ahead of the player.
function advanceViewport(
  game: GameType,
  viewport: ChartViewportRange,
  elapsedMonths: number,
): ChartViewportRange {
  const bounds = forecastViewportBounds(game);
  const delta = elapsedMonths * MINUTES_PER_MONTH;
  const end = scenarioEndMinute(game);
  return clampChartViewport(
    bounds,
    [
      viewport[0] === bounds[0] ? bounds[0] : viewport[0] + delta,
      viewport[1] === end ? end : viewport[1] + delta,
    ],
    MINUTES_PER_MONTH,
  );
}

function viewportLabel(
  range: ChartViewportRange,
  startingYear: number,
): string {
  const start = getDateFromMinute(range[0], startingYear);
  // The end is exclusive: a range to 1 Jan 2032 covers the scenario years 2020–31.
  const end = getDateFromMinute(Math.max(range[0], range[1] - 1), startingYear);
  if (start.year !== end.year) {
    const sameCentury =
      Math.floor(start.year / 100) === Math.floor(end.year / 100);
    const endYear = sameCentury ? String(end.year).slice(-2) : end.year;
    return `${start.year}–${endYear}`;
  }
  if (start.month === end.month) return `${start.month} ${start.year}`;
  return `${start.month}–${end.month} ${start.year}`;
}

function monthWindow(month: number): [number, number] {
  return [month * MINUTES_PER_MONTH, (month + 1) * MINUTES_PER_MONTH];
}

function PlanningDate({
  label,
  first,
  end,
  suggested,
  startingYear,
  updating,
  onTrack,
}: {
  label: string;
  first: number;
  end: number;
  suggested: number;
  startingYear: number;
  updating: boolean;
  onTrack?: (month: number) => void;
}) {
  const [choice, setChoice] = React.useState<number>();
  const date = (
    <Typography
      component="span"
      className="insightsViewportDate"
      variant="body2"
      aria-label={`Displayed date range: ${label}`}
    >
      {label}
    </Typography>
  );
  if (!onTrack || first >= end) return date;
  const dismiss = () => setChoice(undefined);
  const valid = choice !== undefined && choice >= first && choice < end;
  const firstYear = Math.floor(first / 12);
  const lastYear = Math.floor((end - 1) / 12);
  const year = valid ? Math.floor(choice / 12) : firstYear;
  return (
    <>
      <Tooltip title="Track a month">
        <button
          type="button"
          className="insightsPlanningDate"
          aria-label={`Track a month. Showing ${label}`}
          aria-haspopup="dialog"
          onClick={() =>
            setChoice(Math.min(end - 1, Math.max(first, suggested)))
          }
        >
          {date}
          <span className="insightsTrackLabel">Track month</span>
        </button>
      </Tooltip>
      {choice !== undefined && (
        <DecisionDialog
          open
          title="Track a month"
          onClose={dismiss}
          maxWidth="xs"
          fullWidth
          actions={
            <>
              <Button onClick={dismiss}>Cancel</Button>
              <Button
                variant="contained"
                disabled={!valid || updating}
                onClick={() => {
                  onTrack(choice);
                  dismiss();
                }}
              >
                Track month
              </Button>
            </>
          }
        >
          <DialogContentText>
            Keep this month in view while you compare projects. Forecasts can
            change as you play.
          </DialogContentText>
          <div className="insightsPlanningFields">
            <TextField
              select
              fullWidth
              margin="normal"
              label="Forecast year"
              slotProps={{ select: { native: true } }}
              value={year}
              onChange={(e) =>
                setChoice(
                  Math.min(
                    end - 1,
                    Math.max(
                      first,
                      Number(e.target.value) * 12 + (choice % 12),
                    ),
                  ),
                )
              }
            >
              {Array.from({ length: lastYear - firstYear + 1 }, (_, index) => {
                const offset = firstYear + index;
                return (
                  <option key={offset} value={offset}>
                    {startingYear + offset}
                  </option>
                );
              })}
            </TextField>
            <TextField
              select
              fullWidth
              margin="normal"
              label="Forecast month"
              slotProps={{ select: { native: true } }}
              value={valid ? choice : ""}
              onChange={(e) => setChoice(Number(e.target.value))}
            >
              {!valid && (
                <option value="" disabled>
                  Choose
                </option>
              )}
              {MONTHS.map((name, index) => {
                const month = year * 12 + index;
                return (
                  <option
                    key={month}
                    value={month}
                    disabled={month < first || month >= end}
                  >
                    {name}
                  </option>
                );
              })}
            </TextField>
          </div>
          {updating && <div role="status">Updating forecast…</div>}
        </DecisionDialog>
      )}
    </>
  );
}

function viewportAnnouncement(
  range: ChartViewportRange,
  startingYear: number,
): string {
  return `Showing ${viewportLabel(range, startingYear)}`;
}

function timelineWithin(
  timeline: TickPresentFutureType[],
  range: ChartViewportRange,
  completeMonths = false,
): TickPresentFutureType[] {
  if (timeline.length <= 2) return timeline;
  let first = 0;
  let last = timeline.length;
  while (first < last) {
    const middle = Math.floor((first + last) / 2);
    if (timeline[middle].minute < range[0]) first = middle + 1;
    else last = middle;
  }
  let from = Math.max(0, first - 1);
  first = from;
  last = timeline.length;
  while (first < last) {
    const middle = Math.floor((first + last) / 2);
    if (timeline[middle].minute <= range[1]) first = middle + 1;
    else last = middle;
  }
  let to = Math.min(timeline.length, first + 1);
  if (completeMonths) {
    // Keep every available hour in the edge months, including the neighbouring points used
    // for clipping. Panning must not change a month's extrema, peak shortfall or unmet share.
    const firstMonth = Math.floor(timeline[from].minute / MINUTES_PER_MONTH);
    const lastMonth = Math.floor(timeline[to - 1].minute / MINUTES_PER_MONTH);
    while (
      from > 0 &&
      Math.floor(timeline[from - 1].minute / MINUTES_PER_MONTH) === firstMonth
    )
      from--;
    while (
      to < timeline.length &&
      Math.floor(timeline[to].minute / MINUTES_PER_MONTH) === lastMonth
    )
      to++;
  }
  return timeline.slice(from, to);
}

function sameLayers(left: InsightLayerId[], right: InsightLayerId[]): boolean {
  return (
    left.length === right.length &&
    left.every((layer, index) => layer === right[index])
  );
}

function validLayers(value: unknown): InsightLayerId[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (id, index): id is InsightLayerId =>
      typeof id === "string" &&
      ALL_LAYER_IDS.has(id as InsightLayerId) &&
      value.indexOf(id) === index,
  );
}

function storedPresetLibrary(): InsightPresetLibrary {
  const stored = getStorageJson<{
    defaults?: Partial<Record<DefaultInsightPresetId, unknown>>;
    custom?: unknown[];
  }>(PRESET_LIBRARY_KEY, {});
  const defaults: InsightPresetLibrary["defaults"] = {};
  for (const id of Object.keys(INSIGHT_PRESETS) as DefaultInsightPresetId[]) {
    const layers = validLayers(stored.defaults?.[id]);
    if (layers.length) {
      defaults[id] = layers;
    }
  }

  const names = new Set<string>();
  const ids = new Set<string>();
  const custom: CustomInsightPreset[] = [];
  for (const value of stored.custom || []) {
    if (!value || typeof value !== "object") {
      continue;
    }
    const candidate = value as Partial<CustomInsightPreset>;
    const id = typeof candidate.id === "string" ? candidate.id : "";
    const name =
      typeof candidate.name === "string" ? candidate.name.trim() : "";
    const layers = validLayers(candidate.layers);
    const normalizedName = name.toLocaleLowerCase();
    if (
      !id ||
      !name ||
      name.length > MAX_PRESET_NAME_LENGTH ||
      !layers.length ||
      ids.has(id) ||
      names.has(normalizedName)
    ) {
      continue;
    }
    ids.add(id);
    names.add(normalizedName);
    custom.push({ id, name, layers });
    if (custom.length === MAX_CUSTOM_INSIGHT_PRESETS) {
      break;
    }
  }
  return { defaults, custom };
}

function presetDefinition(
  id: InsightPresetId,
  library: InsightPresetLibrary,
): { label: string; layers: InsightLayerId[] } | undefined {
  if (id === "custom") {
    return undefined;
  }
  if (id.startsWith("saved:")) {
    const saved = library.custom.find(
      (preset) => preset.id === id.slice("saved:".length),
    );
    return saved ? { label: saved.name, layers: saved.layers } : undefined;
  }
  const defaultPreset = INSIGHT_PRESETS[id as DefaultInsightPresetId];
  return defaultPreset
    ? {
        label: defaultPreset.label,
        layers:
          library.defaults[id as DefaultInsightPresetId] ||
          defaultPreset.layers,
      }
    : undefined;
}

function matchingPreset(
  layers: InsightLayerId[],
  library: InsightPresetLibrary,
): InsightPresetId {
  for (const id of Object.keys(INSIGHT_PRESETS) as DefaultInsightPresetId[]) {
    if (sameLayers(layers, presetDefinition(id, library)!.layers)) {
      return id;
    }
  }
  const custom = library.custom.find((preset) =>
    sameLayers(layers, preset.layers),
  );
  return custom ? `saved:${custom.id}` : "custom";
}

function isStoredPreset(
  id: string,
  library: InsightPresetLibrary,
): id is InsightPresetId {
  return !!presetDefinition(id as InsightPresetId, library);
}

function nextCustomPresetId(custom: CustomInsightPreset[]): string {
  return String(
    custom.reduce((highest, preset) => {
      const numericId = Number(preset.id);
      return Number.isInteger(numericId)
        ? Math.max(highest, numericId)
        : highest;
    }, 0) + 1,
  );
}

function storedLayers(): InsightLayerId[] {
  const valid = validLayers(getStorageJson<string[]>(LAYERS_KEY, []));
  return valid.length ? valid : [...INSIGHT_PRESETS.overview.layers];
}

function requiredTutorialLayers(scenarioId: number): InsightLayerId[] {
  switch (scenarioId) {
    case 4:
      return ["profit", "financeDetails", "cash"];
    case 3:
      return ["customers"];
    case 5:
      return ["supplyDemand"];
    default:
      return [];
  }
}

export function withRequiredLayers(
  layers: InsightLayerId[],
  scenarioId: number,
): InsightLayerId[] {
  const next = [...layers];
  if (scenarioId === 4 && !next.includes("financeDetails"))
    next.unshift("financeDetails");
  for (const id of requiredTutorialLayers(scenarioId)) {
    if (!next.includes(id)) {
      next.push(id);
    }
  }
  return next;
}

// The history metric each finance layer charts
const FINANCE_LAYER_METRICS: Partial<
  Record<InsightLayerId, HistoryMetricKeyType & DerivedHistoryKeysType>
> = {
  profit: "profit",
  cash: "cash",
  customers: "customers",
  emissions: "kgco2e",
};

function financeMetadata(
  id: InsightLayerId,
  units: UnitSystemType,
  currency: CurrencyType,
): {
  key: DerivedHistoryKeysType;
  label: string;
  format: (value: number) => string;
  formatProjected: (value: number) => string;
} | null {
  const key = FINANCE_LAYER_METRICS[id];
  if (!key) {
    return null;
  }
  const metric = historyMetrics(units, currency)[key];
  return {
    key,
    label: metric.suffix ? `${metric.label} (${metric.suffix})` : metric.label,
    format: metric.format,
    formatProjected:
      key === "kgco2e"
        ? (value) => formatForecastNumber(toDisplayLargeMass(value, units))
        : key === "customers"
          ? formatForecastNumber
          : currencyFormatters(currency).formatForecastMoney,
  };
}

function financeSeries(
  key: DerivedHistoryKeysType,
  past: MonthlyHistoryType[],
  projected: MonthlyHistoryType[],
  domain?: ChartViewportRange,
  startingYear?: number,
  projectedValueOffset = 0,
) {
  const point = (month: MonthlyHistoryType, isProjected: boolean) => {
    const summary = deriveExpandedSummary(month);
    return {
      month: summary.year * 12 + summary.month,
      year: summary.year,
      value: summary[key] + (isProjected ? projectedValueOffset : 0),
      projected: isProjected,
    };
  };
  const points = [
    ...[...past].reverse().map((month) => point(month, false)),
    ...projected.map((month) => point(month, true)),
  ];
  if (!domain || startingYear === undefined || points.length <= 2)
    return points;
  const minutes = points.map(
    (value) => (value.month - startingYear * 12 - 1) * MINUTES_PER_MONTH,
  );
  const firstInside = minutes.findIndex((minute) => minute >= domain[0]);
  const first =
    firstInside < 0 ? points.length - 1 : Math.max(0, firstInside - 1);
  const firstAfter = minutes.findIndex((minute) => minute > domain[1]);
  const end = firstAfter < 0 ? points.length : firstAfter + 1;
  return points.slice(first, Math.max(first + 1, Math.min(points.length, end)));
}

export default class Insights extends React.Component<Props, State> {
  static contextType = UnitsContext;

  private paneRef = React.createRef<HTMLDivElement>();
  private presetActionsRef = React.createRef<HTMLButtonElement>();
  private paneObserver?: ResizeObserver;
  // The projection the pane last drew, kept on screen while a stale one is recomputed
  private shownProjection?: {
    projection: ProjectionView;
    scenarioId: number;
    seed: number;
    monthsElapsed: number;
    scope: unknown;
  };
  private unsubscribeProjection?: () => void;

  private shortfallCache:
    | {
        projection: ProjectionView;
        range: ChartViewportRange;
        shortfall: ProjectionView["shortfall"];
      }
    | undefined;

  constructor(props: Props) {
    super(props);
    const presetLibrary = storedPresetLibrary();
    const layers = storedLayers();
    const storedPreset = getStorageString(ACTIVE_PRESET_KEY, "");
    const preset = isStoredPreset(storedPreset, presetLibrary)
      ? storedPreset
      : matchingPreset(layers, presetLibrary);
    const savedLayers = presetDefinition(preset, presetLibrary)?.layers;
    this.state = {
      compact: false,
      expandedPlaceholderHeight: 0,
      temporaryLayer: props.focusLayer,
      layers,
      preset,
      presetDirty: !savedLayers || !sameLayers(layers, savedLayers),
      presetLibrary,
      presetMenuAnchor: null,
      presetDialog: null,
      presetName: "",
      presetNameError: "",
      layersOpen: false,
      activeEventKey: undefined,
      viewport: props.savedViewport
        ? this.restoredViewport(props.savedViewport)
        : initialViewport(props.game),
      viewportMonth: props.game.date.monthsElapsed,
      viewportTermStartMonth: props.game.campaign?.termStartMonth ?? 0,
      viewportAnnouncement: "",
      easeActiveCount: 0,
    };
  }

  // Slide the viewport in the same render as the month that moved it. Advancing it from
  // componentDidUpdate rendered every chart a second time on each month boundary.
  //
  // While a lower-priority update is pending (a landed projection, a resize), React keeps
  // derived state out of the queue's base state, so every synchronous render until then
  // derives the same month again from the older state. That must stay idempotent: the result
  // is the same range each time. Automatic following can be restored from an older saved month;
  // only player/evidence viewport changes need a Redux update.
  public static getDerivedStateFromProps(
    props: Props,
    state: State,
  ): Partial<State> | null {
    const month = props.game.date.monthsElapsed;
    const termStart = props.game.campaign?.termStartMonth ?? 0;
    if (termStart !== state.viewportTermStartMonth) {
      const duration = activeScenario(props.game)?.durationMonths ?? 240;
      const previousEnd =
        (state.viewportTermStartMonth + duration) * MINUTES_PER_MONTH;
      const viewport: ChartViewportRange =
        state.viewport[1] === previousEnd
          ? [state.viewport[0], scenarioEndMinute(props.game)!]
          : state.viewport;
      return {
        viewport,
        viewportMonth: month,
        viewportTermStartMonth: termStart,
      };
    }
    if (month === state.viewportMonth) return null;
    if (
      props.planningMonth !== undefined &&
      rangesEqual(state.viewport, monthWindow(props.planningMonth))
    )
      return { viewportMonth: month };
    const advanced = advanceViewport(
      props.game,
      state.viewport,
      month - state.viewportMonth,
    );
    const viewport = rangesEqual(advanced, state.viewport)
      ? state.viewport
      : advanced;
    return {
      viewport,
      viewportMonth: month,
      viewportAnnouncement: viewportAnnouncement(
        viewport,
        props.game.startingYear,
      ),
    };
  }

  public shouldComponentUpdate(nextProps: Props, nextState: State) {
    // Projection generation simulates as much as twenty years and then redraws every visible
    // chart. Doing that in the middle of a pointer-driven fleet reorder is the periodic desktop
    // hitch users feel most. Keep the last projection for the few hundred milliseconds of the
    // drag, then catch up once on release.
    if (nextProps.facilityDragActive) {
      return false;
    }
    if (this.props.facilityDragActive) {
      return true;
    }
    return (
      nextState !== this.state ||
      nextProps.systemCurrency !== this.props.systemCurrency ||
      nextProps.planningMonth !== this.props.planningMonth ||
      nextProps.evidenceRequest !== this.props.evidenceRequest ||
      nextProps.evidenceRunId !== this.props.evidenceRunId ||
      nextProps.activeCard !== this.props.activeCard ||
      nextProps.game.date.monthsElapsed !==
        this.props.game.date.monthsElapsed ||
      (this.cashOffset(nextProps.game) !== this.cashOffset(this.props.game) &&
        this.displayedLayers(nextProps.game.scenarioId).includes("cash")) ||
      (financeCashSnapshot(nextProps.game) !==
        financeCashSnapshot(this.props.game) &&
        this.displayedLayers(nextProps.game.scenarioId).includes(
          "financeDetails",
        )) ||
      (!nextProps.live &&
        this.state.layers.includes("powerExchange") &&
        (nextProps.game.date.minute !== this.props.game.date.minute ||
          nextProps.game.speed !== this.props.game.speed)) ||
      nextProps.game.dollarsPerkWh !== this.props.game.dollarsPerkWh ||
      nextProps.game.feePerKgCO2e !== this.props.game.feePerKgCO2e ||
      nextProps.selectedFacilityId !== this.props.selectedFacilityId ||
      nextProps.focusLayer !== this.props.focusLayer ||
      nextProps.tutorialResultLayer !== this.props.tutorialResultLayer ||
      nextProps.upcomingEvents !== this.props.upcomingEvents ||
      nextProps.game.monthlyHistory !== this.props.game.monthlyHistory ||
      projectionSignature(nextProps.game) !==
        projectionSignature(this.props.game)
    );
  }

  public componentWillUnmount() {
    this.paneObserver?.disconnect();
    this.unsubscribeProjection?.();
    this.cancelPendingLayerEvidence();
    if (this.state.expandedLayer) this.props.onChartExpandedChange?.(undefined);
  }

  public componentDidMount() {
    // forceUpdate because the new projection is not a prop or state change. A fleet drag holds
    // renders back on purpose (see shouldComponentUpdate) and catches up on release anyway.
    this.unsubscribeProjection = subscribeProjection(() => {
      if (!this.props.facilityDragActive) this.forceUpdate();
    });
    this.requestStaleProjection();
    const pane = this.paneRef.current;
    if (pane && typeof ResizeObserver !== "undefined") {
      const measure = () => {
        const compact = pane.getBoundingClientRect().width <= 700;
        if (compact !== this.state.compact) this.setState({ compact });
      };
      measure();
      this.paneObserver = new ResizeObserver(measure);
      this.paneObserver.observe(pane);
    }
    this.resolveEvidence();
  }

  public componentDidUpdate(previousProps: Props, previousState: State) {
    if (previousState.presetDialog && !this.state.presetDialog) {
      this.presetActionsRef.current?.focus({ preventScroll: true });
    }
    this.requestStaleProjection();
    // Compare values, not identity: see getDerivedStateFromProps
    const { viewport } = this.state;
    const month = this.props.game.date.monthsElapsed;
    const saved = this.props.savedViewport;
    const automaticallyAdvanced =
      month !== previousState.viewportMonth &&
      rangesEqual(
        viewport,
        advanceViewport(
          this.props.game,
          previousState.viewport,
          month - previousState.viewportMonth,
        ),
      );
    // A held month did not advance with the clock. Start following from here on release.
    const released =
      previousProps.planningMonth !== undefined &&
      previousProps.planningMonth !== this.props.planningMonth &&
      rangesEqual(viewport, monthWindow(previousProps.planningMonth));
    if (
      (released ||
        (!rangesEqual(viewport, previousState.viewport) &&
          !automaticallyAdvanced)) &&
      !(saved && saved.month === month && rangesEqual(saved.viewport, viewport))
    ) {
      this.props.onViewportChange?.({ viewport: [...viewport], month });
    }
    if (
      this.props.evidenceRunId !== previousProps.evidenceRunId ||
      (this.props.activeCard !== previousProps.activeCard &&
        !this.props.evidenceRequest)
    ) {
      if (this.state.temporaryLayer)
        this.setState({ temporaryLayer: undefined });
    }
    this.resolveEvidence();
    if (
      this.props.focusLayer &&
      this.props.focusLayer !== previousProps.focusLayer &&
      !this.state.layers.includes(this.props.focusLayer)
    ) {
      this.setState({ temporaryLayer: this.props.focusLayer });
    }
  }

  private restoredViewport(origin: SavedViewport): ChartViewportRange {
    const termStart = this.props.game.campaign?.termStartMonth ?? 0;
    const viewport: ChartViewportRange =
      termStart > 0 && origin.viewport[1] === termStart * MINUTES_PER_MONTH
        ? [origin.viewport[0], scenarioEndMinute(this.props.game)!]
        : origin.viewport;
    if (
      this.props.planningMonth !== undefined &&
      rangesEqual(viewport, monthWindow(this.props.planningMonth))
    )
      return viewport;
    return advanceViewport(
      this.props.game,
      viewport,
      this.props.game.date.monthsElapsed - origin.month,
    );
  }

  private selectedEventRequest?: EvidenceRequestType;
  private pendingLayerEvidence?: {
    request: EvidenceRequestType;
    frame: number;
  };

  private cancelPendingLayerEvidence() {
    if (!this.pendingLayerEvidence) return;
    cancelAnimationFrame(this.pendingLayerEvidence.frame);
    this.pendingLayerEvidence = undefined;
  }

  private resolveEvidence() {
    const request = this.props.evidenceRequest;
    if (this.pendingLayerEvidence) {
      if (this.pendingLayerEvidence.request === request) return;
      this.cancelPendingLayerEvidence();
    }
    if (!request || this.props.facilityDragActive) return;
    const target = request.target;
    if (
      typeof target === "object" &&
      target.card === "INSIGHTS" &&
      target.eventKey
    ) {
      const event = this.props.upcomingEvents?.find(
        (item) => item.key === target.eventKey,
      );
      const start = event?.startsMinute;
      const [min, max] = forecastViewportBounds(this.props.game);
      // A held announcement can expire before activation, and some events fall
      // beyond the charts' forecast horizon. In either case open the layer below.
      if (event && start !== undefined && start >= min && start <= max) {
        if (this.selectedEventRequest !== request) {
          const now = currentTick(this.props.game);
          const bounds = now && this.getProjection(now)?.domain.x;
          if (!bounds || start < bounds[0] || start > bounds[1]) return;
          const minSpan = Math.min(bounds[1] - bounds[0], MINUTES_PER_MONTH);
          this.selectedEventRequest = request;
          this.setState({
            activeEventKey: event.key,
            viewport: eventChartViewport(
              bounds,
              start,
              event.endsMinute,
              minSpan,
            ),
            // The move eases, so the data window covers the whole travel from
            // where the range is now to the event.
            viewportFrom: this.state.viewport,
            viewportAnimationMs: VIEWPORT_ZOOM_ANIMATION_MS,
          });
          return;
        }
        this.props.onEvidenceReady?.(
          request,
          document.querySelector<HTMLElement>(
            ".insightsChartDialog .insightEventChip.active",
          ) ??
            this.paneRef.current?.querySelector<HTMLElement>(
              ".insightEventChip.active",
            ) ??
            null,
        );
        return;
      }
    }
    let layer: InsightLayerId | undefined;
    if (target === "finances") layer = "financeDetails";
    else if (typeof target === "object" && target.card === "INSIGHTS") {
      layer = storyInsightLayer(target.layer) ?? "supplyDemand";
      if (target.planningMonth !== undefined) {
        if (!projectionReady(this.props.game)) return;
        const bounds = this.shownProjection?.projection.domain.x;
        if (!bounds) return;
        const range = clampChartViewport(
          bounds,
          monthWindow(target.planningMonth),
          MINUTES_PER_MONTH,
        );
        if (!rangesEqual(range, this.state.viewport)) {
          this.setViewport(bounds, MINUTES_PER_MONTH, range);
          return;
        }
      }
    }
    if (!layer) return;
    if (
      !this.state.layers.includes(layer) &&
      this.state.temporaryLayer !== layer
    ) {
      this.setState({ temporaryLayer: layer });
      return;
    }
    // The plots above the target can finish sizing after this commit and move
    // the evidence below the viewport. Focus once their initial layout is ready.
    const frame = requestAnimationFrame(() => {
      this.pendingLayerEvidence = undefined;
      if (
        this.props.facilityDragActive ||
        this.props.evidenceRequest !== request
      )
        return;
      this.props.onEvidenceReady?.(
        request,
        this.paneRef.current?.querySelector<HTMLElement>(
          `[data-layer="${layer}"]`,
        ) ?? null,
      );
    });
    this.pendingLayerEvidence = { request, frame };
  }

  private displayedLayers(scenarioId: number): InsightLayerId[] {
    return withRequiredLayers(
      this.state.temporaryLayer &&
        !this.state.layers.includes(this.state.temporaryLayer)
        ? [...this.state.layers, this.state.temporaryLayer]
        : this.state.layers,
      scenarioId,
    );
  }

  private setLayers(
    layers: InsightLayerId[],
    preset: InsightPresetId = this.state.preset,
  ) {
    const required = layers;
    const savedLayers = presetDefinition(
      preset,
      this.state.presetLibrary,
    )?.layers;
    setStorageKeyValue(LAYERS_KEY, required);
    setStorageKeyValue(ACTIVE_PRESET_KEY, preset);
    this.setState({
      temporaryLayer: undefined,
      layers: required,
      preset,
      presetDirty: !savedLayers || !sameLayers(required, savedLayers),
    });
  }

  private removedLayer?: InsightLayerId;

  private toggleLayer(id: InsightLayerId) {
    const required = requiredTutorialLayers(this.props.game.scenarioId);
    if (this.state.layers.includes(id)) {
      if (!required.includes(id)) {
        this.removedLayer = id;
        this.setLayers(this.state.layers.filter((layer) => layer !== id));
      }
    } else {
      this.setLayers([...this.state.layers, id]);
    }
  }

  private applyPreset(id: Exclude<InsightPresetId, "custom">) {
    const preset = presetDefinition(id, this.state.presetLibrary);
    if (!preset) {
      return;
    }
    const layers = [...preset.layers];
    setStorageKeyValue(LAYERS_KEY, layers);
    setStorageKeyValue(ACTIVE_PRESET_KEY, id);
    this.setState({
      layers,
      preset: id,
      presetDirty: false,
      temporaryLayer: undefined,
    });
  }

  private moveLayer(id: InsightLayerId, neighbour: InsightLayerId) {
    const layers = [...this.state.layers];
    const from = layers.indexOf(id);
    const to = layers.indexOf(neighbour);
    if (from < 0 || to < 0) {
      // An explicit edit ends temporary evidence, but never adds an unconfigured chart.
      this.setLayers(layers);
      return;
    }
    [layers[from], layers[to]] = [layers[to], layers[from]];
    this.setLayers(layers);
  }

  private savePresetLibrary(library: InsightPresetLibrary) {
    setStorageKeyValue(PRESET_LIBRARY_KEY, library);
  }

  private selectedCustomPreset(): CustomInsightPreset | undefined {
    if (!this.state.preset.startsWith("saved:")) {
      return undefined;
    }
    return this.state.presetLibrary.custom.find(
      (preset) => preset.id === this.state.preset.slice("saved:".length),
    );
  }

  private savePresetChanges() {
    const { layers, preset, presetLibrary } = this.state;
    if (!layers.length || preset === "custom") {
      this.openPresetDialog("saveAs");
      return;
    }

    let library: InsightPresetLibrary;
    if (preset.startsWith("saved:")) {
      const id = preset.slice("saved:".length);
      library = {
        ...presetLibrary,
        custom: presetLibrary.custom.map((saved) =>
          saved.id === id ? { ...saved, layers: [...layers] } : saved,
        ),
      };
    } else {
      const defaultId = preset as DefaultInsightPresetId;
      const defaults = { ...presetLibrary.defaults };
      if (sameLayers(layers, INSIGHT_PRESETS[defaultId].layers)) {
        delete defaults[defaultId];
      } else {
        defaults[defaultId] = [...layers];
      }
      library = { ...presetLibrary, defaults };
    }
    this.savePresetLibrary(library);
    setStorageKeyValue(ACTIVE_PRESET_KEY, preset);
    this.setState({ presetLibrary: library, presetDirty: false });
  }

  private openPresetDialog(dialog: Exclude<State["presetDialog"], null>) {
    const selected = this.selectedCustomPreset();
    this.setState({
      presetMenuAnchor: null,
      presetDialog: dialog,
      presetName: dialog === "rename" ? selected?.name || "" : "",
      presetNameError: "",
    });
  }

  private closePresetDialog() {
    this.setState({
      presetDialog: null,
      presetName: "",
      presetNameError: "",
    });
  }

  private validatedPresetName(excludeId?: string): string | null {
    const name = this.state.presetName.trim();
    if (!name) {
      this.setState({ presetNameError: "Enter a name." });
      return null;
    }
    const duplicateDefault = Object.values(INSIGHT_PRESETS).some(
      (preset) => preset.label.toLocaleLowerCase() === name.toLocaleLowerCase(),
    );
    const duplicateCustom = this.state.presetLibrary.custom.some(
      (preset) =>
        preset.id !== excludeId &&
        preset.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
    );
    if (duplicateDefault || duplicateCustom) {
      this.setState({ presetNameError: "That name is already in use." });
      return null;
    }
    return name;
  }

  private createCustomPreset() {
    if (
      !this.state.layers.length ||
      this.state.presetLibrary.custom.length >= MAX_CUSTOM_INSIGHT_PRESETS
    ) {
      return;
    }
    const name = this.validatedPresetName();
    if (!name) {
      return;
    }
    const id = nextCustomPresetId(this.state.presetLibrary.custom);
    const preset: CustomInsightPreset = {
      id,
      name,
      layers: [...this.state.layers],
    };
    const library = {
      ...this.state.presetLibrary,
      custom: [...this.state.presetLibrary.custom, preset],
    };
    const presetId = `saved:${id}` as const;
    this.savePresetLibrary(library);
    setStorageKeyValue(ACTIVE_PRESET_KEY, presetId);
    this.setState({
      presetLibrary: library,
      preset: presetId,
      presetDirty: false,
      presetDialog: null,
      presetName: "",
      presetNameError: "",
    });
  }

  private renameCustomPreset() {
    const selected = this.selectedCustomPreset();
    if (!selected) {
      return;
    }
    const name = this.validatedPresetName(selected.id);
    if (!name) {
      return;
    }
    const library = {
      ...this.state.presetLibrary,
      custom: this.state.presetLibrary.custom.map((preset) =>
        preset.id === selected.id ? { ...preset, name } : preset,
      ),
    };
    this.savePresetLibrary(library);
    this.setState({
      presetLibrary: library,
      presetDialog: null,
      presetName: "",
      presetNameError: "",
    });
  }

  private deleteCustomPreset() {
    const selected = this.selectedCustomPreset();
    if (!selected) {
      return;
    }
    const library = {
      ...this.state.presetLibrary,
      custom: this.state.presetLibrary.custom.filter(
        (preset) => preset.id !== selected.id,
      ),
    };
    this.savePresetLibrary(library);
    setStorageKeyValue(ACTIVE_PRESET_KEY, "custom");
    this.setState({
      presetLibrary: library,
      preset: "custom",
      presetDirty: true,
      presetDialog: null,
    });
  }

  private restoreDefaultPreset() {
    const { preset, presetLibrary } = this.state;
    if (preset === "custom" || preset.startsWith("saved:")) {
      return;
    }
    const defaultId = preset as DefaultInsightPresetId;
    const defaults = { ...presetLibrary.defaults };
    delete defaults[defaultId];
    const library = { ...presetLibrary, defaults };
    const layers = [...INSIGHT_PRESETS[defaultId].layers];
    this.savePresetLibrary(library);
    setStorageKeyValue(LAYERS_KEY, layers);
    setStorageKeyValue(ACTIVE_PRESET_KEY, preset);
    this.setState({
      presetLibrary: library,
      temporaryLayer: undefined,
      layers,
      presetDirty: false,
      presetDialog: null,
    });
  }

  /**
   * The full planning forecast is independent of the shorter top-bar forecast.
   *
   * When a month rollover or a decision has made it stale, the pane keeps drawing the one it
   * already has, and componentDidUpdate asks for the new one after paint (see
   * DeferredProjection). That keeps the twenty-year simulation out of the rollover frame.
   * Another run's projection is never shown. With nothing to keep, the pane shows a loading
   * state while the worker starts; a slow worker never triggers a synchronous recovery.
   */
  private getProjection(
    now: TickPresentFutureType,
  ): ProjectionView | undefined {
    const { game } = this.props;
    const shown = this.shownProjection;
    const monthsBehind = shown && game.date.monthsElapsed - shown.monthsElapsed;
    if (
      shown &&
      shown.scenarioId === game.scenarioId &&
      shown.seed === game.seed &&
      shown.scope ===
        (game.runIdentity ?? game.location ?? game.monthlyHistory) &&
      monthsBehind !== undefined &&
      monthsBehind >= 0 &&
      !projectionReady(game)
    ) {
      return shown.projection;
    }
    if (!projectionReady(game) && typeof Worker !== "undefined")
      return undefined;
    const projection = readProjection(game, now);
    this.shownProjection = {
      projection,
      scenarioId: game.scenarioId,
      seed: game.seed,
      monthsElapsed: game.date.monthsElapsed,
      scope: game.runIdentity ?? game.location ?? game.monthlyHistory,
    };
    return projection;
  }

  private requestStaleProjection() {
    const { game } = this.props;
    if (projectionReady(game)) return;
    const now = currentTick(game);
    if (now) requestProjection(game, now);
  }

  private cashOffset(game: GameType): number {
    const shown = this.shownProjection;
    // Leave the previous month's forecast in place until its replacement arrives.
    if (!shown || shown.monthsElapsed !== game.date.monthsElapsed) return 0;
    const now = currentTick(game);
    return now
      ? projectionCashOffset(shown.projection, game.date.minute, now.cash)
      : 0;
  }

  private available(layer: InsightLayerDefinition, projection: ProjectionView) {
    return (
      !layer.availability ||
      (layer.availability === "storage" && projection.hasStorage) ||
      (layer.availability === "hydro" && projection.hasHydro) ||
      (layer.availability === "transmission" &&
        (this.props.game.multiplayer ||
          transmissionAvailable(this.props.game.location)) &&
        !!this.props.game.transmission?.lines.some(
          ({ yearsToBuildLeft }) => yearsToBuildLeft <= 0,
        ))
    );
  }

  // Escape inside the layer editor closes just the editor, returning focus to its toggle; the
  // workspace's own Escape (close the whole pane) skips a handled event.
  private closeLayersOnEscape = (event: React.KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (!this.state.layersOpen) return;
    event.preventDefault();
    this.setState({ layersOpen: false });
    document.getElementById("insightsLayersButton")?.focus();
  };

  private renderLayerPanel(projection: ProjectionView) {
    if (!this.state.layersOpen) {
      return null;
    }
    const required = requiredTutorialLayers(this.props.game.scenarioId);
    return (
      <section
        id="insightsLayerPanel"
        className="insightsLayerPanel"
        aria-label="Charts"
        onKeyDown={this.closeLayersOnEscape}
      >
        {GROUPS.map((group) => {
          const layers = INSIGHT_LAYERS.filter(
            (layer) =>
              layer.group === group && this.available(layer, projection),
          );
          return (
            <div className="insightsLayerGroup" key={group}>
              <Typography component="h3" variant="subtitle2">
                {group}
              </Typography>
              {layers.map((layer) => (
                <FormControlLabel
                  key={layer.id}
                  control={
                    <Checkbox
                      id={`insightsLayer${layer.id[0].toUpperCase()}${layer.id.slice(1)}`}
                      checked={
                        required.includes(layer.id) ||
                        this.state.layers.includes(layer.id)
                      }
                      disabled={required.includes(layer.id)}
                      onChange={() => this.toggleLayer(layer.id)}
                    />
                  }
                  label={layer.label}
                />
              ))}
            </div>
          );
        })}
      </section>
    );
  }

  // Counts only simulated hours inside the displayed range: recorded months are averages, and a
  // range wholly in the past has no forecast to report.
  private rangeShortfall(
    projection: ProjectionView,
    range: ChartViewportRange,
  ): ProjectionView["shortfall"] {
    const cached = this.shortfallCache;
    if (cached?.projection === projection && rangesEqual(cached.range, range)) {
      return cached.shortfall;
    }
    const forecast = projection.forecast.filter(
      (tick) => tick.minute >= range[0] && tick.minute < range[1],
    );
    const { blackoutTotalWh, peakW } = forecastShortfalls(
      forecast,
      projection.projectionStepMinutes,
      0,
    );
    const firstMinute = firstShortfallMinute(forecast);
    const shortfall =
      blackoutTotalWh > 0 && firstMinute !== undefined
        ? {
            wh: blackoutTotalWh,
            peakW,
            startYear: getDateFromMinute(
              firstMinute,
              this.props.game.startingYear,
            ).year,
          }
        : undefined;
    this.shortfallCache = { projection, range, shortfall };
    return shortfall;
  }

  private augustHeatWavePeakShortfall(projection: ProjectionView) {
    const heatWave = this.props.upcomingEvents?.find(
      ({ key }) => key === FORECASTING_HEAT_WAVE_KEY,
    );
    const start = heatWave?.startsMinute;
    const end = heatWave?.endsMinute;
    const [left, right] = projection.domain.x;
    if (
      start === undefined ||
      end === undefined ||
      start >= right ||
      end <= left
    )
      return undefined;
    const hours = timelineWithin(projection.forecast, [start, end]).filter(
      ({ minute }) => minute >= start && minute < end,
    );
    return hours.length
      ? Math.max(0, ...hours.map(({ demandW, supplyW }) => demandW - supplyW))
      : undefined;
  }

  private setViewport(
    bounds: ChartViewportRange,
    minSpan: number,
    next: ChartViewportRange,
    announce = true,
    animateMs = 0,
  ) {
    const clamped = clampChartViewport(bounds, next, minSpan);
    this.setState({
      viewport: clamped,
      // The move's origin: while the charts ease between the two, their data window covers
      // both, so a sliding frame never shows series that stop short of its edge.
      viewportFrom: this.state.viewport,
      // Anchors the range to this month, so a render that derives from an older base state
      // (see getDerivedStateFromProps) does not slide the player's own choice again
      viewportMonth: this.props.game.date.monthsElapsed,
      viewportAnnouncement: announce
        ? viewportAnnouncement(clamped, this.props.game.startingYear)
        : this.state.viewportAnnouncement,
      viewportAnimationMs: animateMs > 0 ? animateMs : undefined,
    });
  }

  // A chart reports that it started, or finished, animating a viewport move.
  private handleEaseChange = (active: 1 | -1) => {
    this.setState((prev) => {
      const count = Math.max(0, prev.easeActiveCount + active);
      if (count === prev.easeActiveCount) return prev;
      return {
        ...prev,
        easeActiveCount: count,
        // The last move to settle consumes the animation request and its origin, so a
        // later render -- a game tick, a month the clock advanced on its own -- cannot
        // ease a move the charts already made, or keep the data window wide past it.
        viewportAnimationMs: count > 0 ? prev.viewportAnimationMs : undefined,
        viewportFrom: count > 0 ? prev.viewportFrom : undefined,
      };
    });
  };

  private renderViewportControls(
    bounds: ChartViewportRange,
    range: ChartViewportRange,
    minSpan: number,
    hintId: string,
    updating: boolean,
  ) {
    const full = rangesEqual(bounds, range);
    const scenarioRange = clampChartViewport(
      bounds,
      [0, scenarioEndMinute(this.props.game) ?? 20 * 12 * MINUTES_PER_MONTH],
      minSpan,
    );
    // Successor scenarios share a continuous campaign clock but own a new term.
    const termStartMinute =
      (this.props.game.campaign?.termStartMonth ?? 0) * MINUTES_PER_MONTH;
    const cappedEndMinute = termStartMinute + 20 * 12 * MINUTES_PER_MONTH;
    const fullTimelineRange = clampChartViewport(
      bounds,
      [
        termStartMinute,
        Math.min(
          scenarioEndMinute(this.props.game) ?? cappedEndMinute,
          cappedEndMinute,
        ),
      ],
      minSpan,
    );
    const span = range[1] - range[0];
    const rangeLabel = viewportLabel(range, this.props.game.startingYear);
    const setRange = (next: ChartViewportRange, animateMs = 0) =>
      this.setViewport(bounds, minSpan, next, true, animateMs);
    const iconButton = (
      label: string,
      icon: React.ReactNode,
      disabled: boolean,
      onClick: () => void,
    ) => (
      <Tooltip title={label}>
        <span className="insightsViewportButton">
          <IconButton
            size="small"
            aria-label={label}
            disabled={disabled}
            onClick={onClick}
          >
            {icon}
          </IconButton>
        </span>
      </Tooltip>
    );
    return (
      <section
        className="insightsViewportToolbar"
        aria-label="Chart time navigation"
        aria-describedby={hintId}
      >
        <div className="insightsViewportReadout">
          <PlanningDate
            label={rangeLabel}
            first={this.props.game.date.monthsElapsed}
            end={Math.floor(bounds[1] / MINUTES_PER_MONTH)}
            suggested={
              this.props.planningMonth ??
              Math.floor(range[0] / MINUTES_PER_MONTH)
            }
            startingYear={this.props.game.startingYear}
            updating={updating}
            onTrack={
              this.props.game.tutorialStep < 0 && this.props.onPlanningMonth
                ? (month) => {
                    this.props.onPlanningMonth?.(month);
                    setRange(monthWindow(month));
                  }
                : undefined
            }
          />
          {/* Keep the live region mounted so a refresh changes its contents. */}
          <div className="insightsForecastStatus" role="status">
            {updating && (
              <>
                <span className="srOnly">Updating forecast</span>
                <span aria-hidden="true">Updating…</span>
                <CircularProgress
                  size="0.75rem"
                  color="inherit"
                  aria-hidden="true"
                />
              </>
            )}
          </div>
        </div>
        <div className="insightsViewportButtons">
          {iconButton(
            "Pan earlier",
            <ChevronLeftGlyph />,
            full || range[0] <= bounds[0],
            () =>
              setRange(
                panChartViewport(
                  bounds,
                  range,
                  minSpan,
                  -span * VIEWPORT_PAN_FRACTION,
                ),
                VIEWPORT_PAN_ANIMATION_MS,
              ),
          )}
          {/* Widens the current range around its center by the zoom button's own
              increment, so a press steps out one level instead of leaping back
              to the scenario horizon. */}
          {iconButton(
            "Zoom out",
            <AppIcon glyph={MagnifyingGlassMinusIcon} />,
            full || rangesEqual(scenarioRange, range),
            () =>
              setRange(
                zoomChartViewport(
                  bounds,
                  range,
                  minSpan,
                  1 / VIEWPORT_ZOOM_FACTOR,
                ),
                VIEWPORT_ZOOM_ANIMATION_MS,
              ),
          )}
          {iconButton(
            "Fit full timeline",
            <AppIcon glyph={CornersInIcon} />,
            rangesEqual(fullTimelineRange, range),
            () => setRange(fullTimelineRange, VIEWPORT_ZOOM_ANIMATION_MS),
          )}
          {iconButton(
            "Zoom in",
            <AppIcon glyph={MagnifyingGlassPlusIcon} />,
            span <= minSpan,
            () =>
              setRange(
                zoomChartViewport(bounds, range, minSpan, VIEWPORT_ZOOM_FACTOR),
                VIEWPORT_ZOOM_ANIMATION_MS,
              ),
          )}
          {iconButton(
            "Pan later",
            <ChevronRightGlyph />,
            full || range[1] >= bounds[1],
            () =>
              setRange(
                panChartViewport(
                  bounds,
                  range,
                  minSpan,
                  span * VIEWPORT_PAN_FRACTION,
                ),
                VIEWPORT_PAN_ANIMATION_MS,
              ),
          )}
        </div>
        <span id={hintId} className="srOnly">
          Drag a finger to inspect values. Pinch to zoom. Drag with two fingers
          or a mouse to move through time, or use the zoom and pan controls.
        </span>
        <span className="srOnly" aria-live="polite">
          {this.state.viewportAnnouncement}
        </span>
      </section>
    );
  }

  private renderTrackBody(
    id: InsightLayerId,
    projection: ProjectionView,
    expanded = false,
  ) {
    const { game, selectedFacilityId } = this.props;
    const syncKey = expanded ? "insights-expanded" : SYNC_KEY;
    const multiyear =
      projection.domain.x[1] - projection.domain.x[0] > 12 * MINUTES_PER_MONTH;
    const fuels = forecastFuels(
      getDispatchOrderedFuels(game.facilities),
      projection.sampled,
    );
    const selected = game.facilities.find(
      (facility) => facility.id === selectedFacilityId,
    );
    const highlightFuel =
      selected?.fuel && fuels.includes(selected.fuel)
        ? selected.fuel
        : undefined;
    const finance = financeMetadata(
      id,
      this.context as UnitSystemType,
      this.props.systemCurrency ??
        currencyForLocation(game.location, game.startingYear),
    );
    const chartId = `chartInsights${id[0].toUpperCase()}${id.slice(1)}Plot`;

    let body: React.ReactNode;
    if (finance) {
      body = (
        <>
          <ChartFinances
            hideTitle
            id={chartId}
            height={140}
            timeline={financeSeries(
              finance.key,
              projection.financePast,
              projection.financeProjected,
              projection.domain.x,
              game.startingYear,
              finance.key === "cash" ? this.cashOffset(game) : 0,
            )}
            title={finance.label}
            format={id === "customers" ? formatCustomerCount : finance.format}
            formatProjected={finance.formatProjected}
            formatAxis={
              id === "customers"
                ? (value) => formatCustomerCount(value, 2)
                : undefined
            }
            // Cash clips at zero and says so; profit keeps its axis and names its losses
            domainMin={finance.key === "cash" ? 0 : undefined}
            negativeNote={
              finance.key === "cash"
                ? "Cash negative"
                : finance.key === "profit"
                  ? "Loss"
                  : undefined
            }
            startingYear={game.startingYear}
            domain={projection.domain.x}
            syncKey={syncKey}
          />
        </>
      );
    } else {
      switch (id) {
        case "inflationInterest":
          body = (
            <>
              {(["inflationRate", "interestRate"] as const).map((key) => (
                <ChartFinances
                  key={key}
                  id={chartId + key}
                  height={140}
                  timeline={financeSeries(
                    key,
                    projection.financePast,
                    projection.financeProjected,
                    projection.domain.x,
                    game.startingYear,
                  )}
                  title={
                    key === "inflationRate" ? "Inflation" : "Interest rate"
                  }
                  format={(value) => formatPercent(value, 2)}
                  formatProjected={formatForecastPercent}
                  startingYear={game.startingYear}
                  domain={projection.domain.x}
                  syncKey={syncKey}
                />
              ))}
            </>
          );
          break;
        case "spareCapacity":
          body = (
            <>
              <ChartMonthlySpareCapacity
                height={140}
                past={projection.financePast}
                projected={projection.financeProjected}
                startingYear={game.startingYear}
                domain={projection.domain}
                syncKey={syncKey}
              />
              <Typography
                variant="caption"
                component="p"
                sx={{ mx: 2, my: 1, color: "text.secondary" }}
              >
                Lowest reserve in each month. Below zero is a shortage.
              </Typography>
            </>
          );
          break;
        case "supplyDemand": {
          const augustMargin =
            this.props.tutorialResultLayer === "supplyDemand"
              ? game.monthlyHistory.find(
                  (month) =>
                    month.year === game.startingYear && month.month === 8,
                )?.minimumSupplyMarginW
              : undefined;
          const augustPeakShortfallW =
            this.augustHeatWavePeakShortfall(projection);
          // Beyond two years the chart aggregates to monthly ranges, whose shortfall markers
          // are derived from those ranges rather than from the hourly blackout spans. The
          // legend follows the markers that reach into the viewport, not the hourly shortfall
          // total, so a mark on the plot always has its key.
          const rangedSupplyDemand =
            projection.domain.x[1] - projection.domain.x[0] >
            24 * MINUTES_PER_MONTH;
          // Share the hourly aggregation with the chart; the legend must not repeat it.
          const monthlyRanges = rangedSupplyDemand
            ? supplyDemandMonthlyRanges(
                projection.supplyDemandTimeline,
                projection.forecast[0]?.minute,
              )
            : [];
          const unmetDemandMarked =
            (augustPeakShortfallW !== undefined && !!projection.shortfall) ||
            shortfallsWithin(
              monthlyShortfalls(monthlyRanges),
              projection.domain.x,
            ).length > 0;
          body = (
            <>
              <ChartLegend
                items={[
                  { name: "Supply", color: chartPalette().supply, dash: "20" },
                  { name: "Demand", color: chartPalette().demand, dash: "20" },
                  ...(unmetDemandMarked
                    ? [
                        {
                          name: "Unmet demand",
                          color: chartPalette().blackout,
                          pattern: "cap" as const,
                          fill: withAlpha(
                            chartPalette().blackout,
                            chartPalette().bandAlpha,
                          ),
                        },
                      ]
                    : []),
                ]}
              />
              {augustMargin !== undefined ? (
                <Typography component="p" variant="body2" sx={{ mx: 1 }}>
                  <strong>August recorded</strong> ·{" "}
                  {formatForecastWatts(Math.abs(augustMargin))}{" "}
                  {augustMargin < 0 ? "peak shortage" : "minimum reserve"}
                </Typography>
              ) : augustPeakShortfallW !== undefined ? (
                <Typography
                  variant="body2"
                  role="note"
                  aria-label="August heat wave forecast"
                  sx={{
                    mx: 1.5,
                    my: 1,
                    color:
                      augustPeakShortfallW > 0
                        ? "var(--delta-bad)"
                        : "text.secondary",
                  }}
                >
                  <strong>Full August forecast</strong>
                  {" · "}
                  {augustPeakShortfallW > 0
                    ? `About ${formatForecastWatts(augustPeakShortfallW)} short at peak`
                    : "Enough supply for the heat wave"}
                </Typography>
              ) : null}
              {rangedSupplyDemand ? (
                <ChartSupplyDemandRanges
                  height={160}
                  ranges={monthlyRanges}
                  domain={projection.domain}
                  startingYear={game.startingYear}
                  syncKey={syncKey}
                />
              ) : (
                <ChartForecastSupplyDemand
                  height={140}
                  timeline={projection.supplyDemandTimeline}
                  blackouts={projection.blackouts}
                  domain={projection.domain}
                  startingYear={game.startingYear}
                  multiyear={multiyear}
                  // Cached simulated hours never become recorded observations as the clock advances.
                  currentMinute={projection.forecast[0]?.minute}
                  syncKey={syncKey}
                />
              )}
              {projection.shortfall && (
                <Typography
                  className="insightsWarning"
                  variant="body2"
                  role="note"
                  aria-label={`Forecast shortfalls start ${projection.shortfall.startYear}: about ${formatForecastWattHours(projection.shortfall.wh)} of demand unmet, about ${formatForecastWatts(projection.shortfall.peakW)} peak`}
                >
                  <ConceptIcon
                    concept="danger"
                    fontSize="small"
                    color="inherit"
                    decorative
                  />
                  <span>
                    <strong>
                      Shortfalls start {projection.shortfall.startYear}:
                    </strong>{" "}
                    ~{formatForecastWattHours(projection.shortfall.wh)} unmet ·
                    ~{formatForecastWatts(projection.shortfall.peakW)} peak
                  </span>
                </Typography>
              )}
            </>
          );
          break;
        }
        case "powerExchange":
          body = (
            <>
              {/* What is crossing the lines right now; the chart carries the rest of the time */}
              {this.props.live ? (
                <LivePowerExchangeSummary />
              ) : (
                <PowerExchangeSummary game={game} now={currentTick(game)!} />
              )}
              <ChartForecastPowerExchange
                height={140}
                timeline={projection.timeline}
                domain={{ x: projection.domain.x }}
                startingYear={game.startingYear}
                multiyear={multiyear}
                syncKey={syncKey}
                currentMinute={projection.forecast[0]?.minute}
                transmission={game.transmission}
              />
            </>
          );
          break;
        case "demandByType": {
          const demandTypes = demandTypesBySizeAtStart(
            projection.sampled,
            projection.domain.x[0],
          );
          const demandTypeLabels = Object.fromEntries(
            game.loadAdditions.map((addition) => [
              addition.demandType,
              addition.label,
            ]),
          );
          body = (
            <>
              <ChartLegend
                items={demandTypes.map((type) => ({
                  name: demandTypeLabels[type] || type,
                  color: demandTypeColors()[type],
                }))}
              />
              <ChartForecastDemandByType
                height={140}
                timeline={projection.sampled}
                domain={{ x: projection.domain.x }}
                displayTypes={demandTypes}
                typeLabels={demandTypeLabels}
                startingYear={game.startingYear}
                multiyear={multiyear}
                syncKey={syncKey}
              />
            </>
          );
          break;
        }
        case "supplyByFuel": {
          // A fuel that has left the forecast can no longer be the one chosen
          const selectedFuel = fuels.find(
            (fuel) => fuel === this.state.selectedSupplyFuel,
          );
          body = (
            <>
              <FuelFilter
                label="Show supply by fuel"
                // Top of the stack first, so the key reads in the order the bands do
                fuels={[...fuels].reverse()}
                selectedFuel={selectedFuel}
                onChange={(selectedSupplyFuel) =>
                  this.setState({ selectedSupplyFuel })
                }
                sample={(fuel) => ({ kind: "fill", color: fuelColors()[fuel] })}
                overlay={{
                  name: "Demand",
                  sample: {
                    kind: "line",
                    color: chartPalette().demand,
                    dash: "4,2",
                  },
                }}
              />
              <ChartForecastSupplyByFuel
                height={140}
                timeline={projection.sampled}
                domain={{ x: projection.domain.x }}
                startingYear={game.startingYear}
                multiyear={multiyear}
                fuels={selectedFuel ? [selectedFuel] : fuels}
                syncKey={syncKey}
                // One band alone has nothing to be faded against
                highlightFuel={selectedFuel ? undefined : highlightFuel}
                currentMinute={projection.forecast[0]?.minute}
              />
            </>
          );
          break;
        }
        case "storage":
          body = (
            <ChartForecastStorage
              height={140}
              timeline={projection.sampled}
              domain={{ x: projection.domain.x }}
              startingYear={game.startingYear}
              multiyear={multiyear}
              syncKey={syncKey}
            />
          );
          break;
        case "fuelPrices":
          body = (
            <>
              <FuelFilter
                label="Show fuel prices"
                fuels={PRICED_FUELS}
                selectedFuel={this.state.selectedPriceFuel}
                onChange={(selectedPriceFuel) =>
                  this.setState({ selectedPriceFuel })
                }
                sample={(fuel) => ({
                  kind: "line",
                  color: fuelColors()[fuel],
                  dash: fuelDashArrays[fuel],
                })}
              />
              <ChartForecastFuelPrices
                selectedFuel={this.state.selectedPriceFuel}
                height={140}
                timeline={projection.sampled}
                domain={{ x: projection.domain.x }}
                startingYear={game.startingYear}
                multiyear={multiyear}
                syncKey={syncKey}
              />
            </>
          );
          break;
        case "water":
          body = (
            <>
              <ChartLegend
                items={[
                  {
                    name: "Precipitation",
                    color: chartPalette().precipitation,
                    dash: waterDashArrays.precipitation,
                  },
                  {
                    name: "Snowpack",
                    color: chartPalette().snowpack,
                    dash: waterDashArrays.snowpack,
                  },
                  {
                    name: "Reservoir",
                    color: chartPalette().reservoir,
                    dash: waterDashArrays.reservoir,
                  },
                ]}
              />
              <ChartForecastWater
                height={140}
                timeline={projection.sampled}
                domain={{ x: projection.domain.x }}
                startingYear={game.startingYear}
                multiyear={multiyear}
                syncKey={syncKey}
              />
            </>
          );
          break;
        case "weather":
          body = (
            <ChartForecastWeather
              height={140}
              timeline={projection.timeline}
              domain={{ x: projection.domain.x }}
              startingYear={game.startingYear}
              multiyear={multiyear}
              syncKey={syncKey}
            />
          );
          break;
        case "financeDetails":
          body = (
            <InsightsFinances
              key={game.scenarioId === 4 ? game.tutorialStep : undefined}
              game={game}
              projected={projection.financeProjected}
              projectionCurrent={projectionReady(game)}
              selectedFacilityId={this.props.selectedFacilityId}
            />
          );
          break;
        default:
          body = null;
      }
    }

    // Stable wrappers keep existing walkthrough/deep-link targets while the canvas itself gets
    // a unique id per financial layer.
    if (id === "profit") {
      body = <div id="chartFinances">{body}</div>;
    } else if (id === "customers") {
      body = <div id="chartInsightsCustomers">{body}</div>;
    }

    return body;
  }

  private closeExpandedChart() {
    this.setState({ expandedLayer: undefined });
    this.props.onChartExpandedChange?.(undefined);
  }

  private renderTrack(
    id: InsightLayerId,
    index: number,
    visible: InsightLayerId[],
    projection: ProjectionView,
  ) {
    const { game } = this.props;
    const definition = INSIGHT_LAYERS.find((layer) => layer.id === id)!;
    const title =
      id === "weather"
        ? `Temperature (${temperatureUnit(this.context as UnitSystemType)})`
        : id === "emissions"
          ? `Emissions (${largeMassUnit(this.context as UnitSystemType)} CO₂e)`
          : definition.label;
    const configured = this.state.layers.includes(id);
    const previousConfigured = visible
      .slice(0, index)
      .reverse()
      .find((layer) => this.state.layers.includes(layer));
    const nextConfigured = visible
      .slice(index + 1)
      .find((layer) => this.state.layers.includes(layer));

    return (
      <section
        className="insightsTrack"
        key={id}
        data-layer={id}
        tabIndex={-1}
        aria-label={`${definition.label} evidence`}
      >
        <Toolbar className="insightsTrackHeader">
          <Typography component="h3" variant="h6" aria-label={title}>
            {isChartLayer(id) ? (
              <ManualLink entry={INSIGHT_LAYER_MANUAL[id]}>{title}</ManualLink>
            ) : (
              definition.label
            )}
          </Typography>
          {isChartLayer(id) && (
            <>
              <Tooltip title={`Expand ${definition.label} chart`}>
                <IconButton
                  className="insightsExpandChart"
                  size="small"
                  aria-label={`Expand ${definition.label} chart`}
                  onClick={(event) => {
                    this.setState({
                      expandedLayer: id,
                      expandedPlaceholderHeight:
                        event.currentTarget
                          .closest(".insightsTrack")
                          ?.querySelector(".insightsTrackBody")
                          ?.getBoundingClientRect().height || 0,
                    });
                    this.props.onChartExpandedChange?.(id);
                  }}
                >
                  <AppIcon glyph={CornersOutIcon} fontSize="small" />
                </IconButton>
              </Tooltip>
            </>
          )}
          {this.state.layersOpen && (
            <span
              className="insightsTrackActions"
              onKeyDown={this.closeLayersOnEscape}
            >
              <IconButton
                size="small"
                aria-label={`Move ${definition.label} up`}
                disabled={!configured || !previousConfigured}
                onClick={() =>
                  previousConfigured && this.moveLayer(id, previousConfigured)
                }
              >
                <AppIcon glyph={ArrowUpIcon} weight="bold" fontSize="small" />
              </IconButton>
              <IconButton
                size="small"
                aria-label={`Move ${definition.label} down`}
                disabled={!configured || !nextConfigured}
                onClick={() =>
                  nextConfigured && this.moveLayer(id, nextConfigured)
                }
              >
                <AppIcon glyph={ArrowDownIcon} weight="bold" fontSize="small" />
              </IconButton>
              <IconButton
                size="small"
                aria-label={
                  this.state.temporaryLayer === id &&
                  !this.state.layers.includes(id)
                    ? `Keep ${definition.label}`
                    : `Remove ${definition.label}`
                }
                disabled={requiredTutorialLayers(game.scenarioId).includes(id)}
                onClick={() => this.toggleLayer(id)}
              >
                {this.state.temporaryLayer === id && !configured ? (
                  <AppIcon glyph={PlusIcon} weight="bold" fontSize="small" />
                ) : (
                  <AppIcon glyph={XIcon} weight="bold" fontSize="small" />
                )}
              </IconButton>
            </span>
          )}
        </Toolbar>
        <div
          className="insightsTrackBody"
          style={
            this.state.expandedLayer === id
              ? { height: this.state.expandedPlaceholderHeight }
              : undefined
          }
        >
          {this.state.expandedLayer !== id &&
            this.renderTrackBody(id, projection)}
        </div>
      </section>
    );
  }

  private renderPresetDialogs() {
    const { presetDialog, presetName, presetNameError, presetLibrary } =
      this.state;
    if (!presetDialog) {
      return <></>;
    }
    const selected =
      presetDefinition(this.state.preset, presetLibrary)?.label || "preset";
    const naming = presetDialog === "saveAs" || presetDialog === "rename";
    const title =
      presetDialog === "saveAs"
        ? "Save as a new preset"
        : presetDialog === "rename"
          ? "Rename preset"
          : presetDialog === "delete"
            ? `Delete “${selected}”?`
            : `Restore “${selected}”?`;
    const description =
      presetDialog === "saveAs"
        ? null
        : presetDialog === "rename"
          ? "Give this preset a short, recognizable name."
          : presetDialog === "delete"
            ? "Deletes this preset. The charts stay open, unsaved."
            : "Restores the original charts and order. Custom presets stay.";

    const commit = () => {
      if (presetDialog === "saveAs") {
        this.createCustomPreset();
      } else if (presetDialog === "rename") {
        this.renameCustomPreset();
      } else if (presetDialog === "delete") {
        this.deleteCustomPreset();
      } else {
        this.restoreDefaultPreset();
      }
    };

    return (
      <DecisionDialog
        className="insightsPresetDialog"
        open
        title={title}
        onClose={() => this.closePresetDialog()}
        fullWidth
        maxWidth="xs"
        disableRestoreFocus
        aria-describedby={
          description ? "insight-preset-dialog-description" : undefined
        }
        actions={
          <>
            <Button
              onClick={() => this.closePresetDialog()}
              autoFocus={!naming}
            >
              Cancel
            </Button>
            <Button variant="contained" onClick={commit}>
              {presetDialog === "saveAs"
                ? "Save preset"
                : presetDialog === "rename"
                  ? "Rename"
                  : presetDialog === "delete"
                    ? "Delete"
                    : "Restore"}
            </Button>
          </>
        }
      >
        {description && (
          <DialogContentText id="insight-preset-dialog-description">
            {description}
          </DialogContentText>
        )}
        {naming && (
          <TextField
            autoFocus
            fullWidth
            margin="dense"
            label="Preset name"
            value={presetName}
            error={!!presetNameError}
            helperText={
              presetNameError ||
              (presetDialog === "saveAs"
                ? `${presetName.length}/${MAX_PRESET_NAME_LENGTH} characters · ${presetLibrary.custom.length}/${MAX_CUSTOM_INSIGHT_PRESETS} custom presets`
                : `${presetName.length}/${MAX_PRESET_NAME_LENGTH} characters`)
            }
            slotProps={{ htmlInput: { maxLength: MAX_PRESET_NAME_LENGTH } }}
            onChange={(event) =>
              this.setState({
                presetName: event.target.value,
                presetNameError: "",
              })
            }
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                commit();
              }
            }}
          />
        )}
      </DecisionDialog>
    );
  }

  public render() {
    const { game } = this.props;
    const now = currentTick(game);
    if (!now) {
      return <span />;
    }
    const projection = this.getProjection(now);
    if (!projection) {
      return (
        <GameCard className="insights" id="insightsPane">
          <div className="scrollable" ref={this.paneRef}>
            <div className="insightsStickyHeader">
              <Toolbar className="paneHeader insightsTitle">
                <Typography variant="h6">Insights</Typography>
              </Toolbar>
            </div>
            <div className="insightsForecastLoading" role="status">
              <CircularProgress size={20} aria-hidden="true" />
              <Typography>Calculating forecast…</Typography>
            </div>
          </div>
          <ToolScrollMemory scrollRef={this.paneRef} id="insights.scroll" />
        </GameCard>
      );
    }
    const updating = !projectionReady(game);
    const viewportBounds = projection.domain.x;
    const minViewportSpan = Math.min(
      viewportBounds[1] - viewportBounds[0],
      MINUTES_PER_MONTH,
    );
    const viewportRange = clampChartViewport(
      viewportBounds,
      this.state.viewport,
      minViewportSpan,
    );
    // While a move is animating, the on-screen range travels between where it started and
    // where it is going, so the data window covers that whole travel: a sliding frame keeps
    // its series drawn edge to end instead of growing them in. At rest it windows only the
    // viewport. The scale target stays the viewport; the chart eases between the two.
    const dataWindow: ChartViewportRange =
      this.state.easeActiveCount > 0 && this.state.viewportFrom
        ? [
            Math.min(this.state.viewportFrom[0], viewportRange[0]),
            Math.max(this.state.viewportFrom[1], viewportRange[1]),
          ]
        : viewportRange;
    const viewportTimeline = timelineWithin(projection.timeline, dataWindow);
    const monthlySupplyDemand =
      viewportRange[1] - viewportRange[0] > 24 * MINUTES_PER_MONTH;
    const viewportSupplyDemand = timelineWithin(
      projection.supplyDemandTimeline,
      dataWindow,
      monthlySupplyDemand,
    );
    const viewportSampleInterval = Math.max(
      projection.projectionStepMinutes,
      Math.ceil(
        (viewportRange[1] - viewportRange[0]) /
          1600 /
          projection.projectionStepMinutes,
      ) * projection.projectionStepMinutes,
    );
    const sampled = sampleForecastTimeline(
      viewportTimeline,
      viewportSampleInterval,
    );
    // Range bands must see every modeled hour so brief peaks and shortages survive aggregation.
    const supplyDemandTimeline = monthlySupplyDemand
      ? viewportSupplyDemand
      : sampleForecastTimeline(viewportSupplyDemand, viewportSampleInterval);
    let viewportDomainMin = Number.POSITIVE_INFINITY;
    let viewportDomainMax = Number.NEGATIVE_INFINITY;
    for (const tick of supplyDemandTimeline) {
      viewportDomainMin = Math.min(
        viewportDomainMin,
        tick.supplyW,
        tick.demandW,
      );
      viewportDomainMax = Math.max(
        viewportDomainMax,
        tick.supplyW,
        tick.demandW,
      );
    }
    const viewportProjection: ProjectionView = {
      ...projection,
      domain: {
        x:
          this.state.easeActiveCount > 0 && this.state.viewportFrom
            ? dataWindow
            : viewportRange,
        y:
          Number.isFinite(viewportDomainMin) &&
          Number.isFinite(viewportDomainMax)
            ? [viewportDomainMin, viewportDomainMax]
            : projection.domain.y,
      },
      timeline: viewportTimeline,
      sampled,
      supplyDemandTimeline,
      shortfall: this.rangeShortfall(projection, viewportRange),
    };
    const viewportContext = {
      bounds: viewportBounds,
      range: viewportRange,
      minSpan: minViewportSpan,
      onRangeChange: (range: ChartViewportRange, announce = false) =>
        this.setViewport(viewportBounds, minViewportSpan, range, announce),
      // Double-click resets to the whole horizon: the same move the fit button makes.
      onReset: (announce = false) =>
        this.setViewport(
          viewportBounds,
          minViewportSpan,
          viewportBounds,
          announce,
          VIEWPORT_ZOOM_ANIMATION_MS,
        ),
      animateMs: this.state.viewportAnimationMs,
      onEaseChange: this.handleEaseChange,
    };
    const visible = this.displayedLayers(game.scenarioId).filter((id) => {
      const definition = INSIGHT_LAYERS.find((layer) => layer.id === id);
      return !!definition && this.available(definition, projection);
    });
    const selectedPreset = presetDefinition(
      this.state.preset,
      this.state.presetLibrary,
    );
    const selectedCustom = this.selectedCustomPreset();
    const selectedDefault =
      this.state.preset !== "custom" && !this.state.preset.startsWith("saved:")
        ? (this.state.preset as DefaultInsightPresetId)
        : null;
    const customLimitReached =
      this.state.presetLibrary.custom.length >= MAX_CUSTOM_INSIGHT_PRESETS;
    const upcomingEvents = (this.props.upcomingEvents || []).filter(
      (event) =>
        event.startsMinute !== undefined &&
        event.startsMinute >= viewportRange[0] &&
        event.startsMinute <= viewportRange[1],
    );
    const expandedOpen =
      !!this.state.expandedLayer && visible.includes(this.state.expandedLayer);
    // The numbered events the charts mark, named once. Inside the full-screen chart the details
    // open in place, because a portalled popper would sit outside the dialog's focus trap.
    const renderEventRail = (showDetails: boolean, inDialog = false) => (
      <InsightEventRail
        events={upcomingEvents}
        activeKey={this.state.activeEventKey}
        showDetails={showDetails}
        disablePortal={inDialog}
        onActiveChange={(activeEventKey) => this.setState({ activeEventKey })}
        onZoom={(event) =>
          this.setViewport(
            viewportBounds,
            minViewportSpan,
            eventChartViewport(
              viewportBounds,
              event.startsMinute!,
              event.endsMinute,
              minViewportSpan,
            ),
            true,
            VIEWPORT_ZOOM_ANIMATION_MS,
          )
        }
      />
    );
    const AnnotationProvider = this.props.live
      ? LiveChartAnnotations
      : ChartAnnotationsContext.Provider;
    const annotations = {
      now: game.date.minute,
      events: upcomingEvents.map((event, index) => ({
        key: event.key,
        x: event.startsMinute!,
        number: index + 1,
        title: event.title || "Scenario event",
      })),
      activeEventKey: this.state.activeEventKey,
    };

    return (
      <GameCard
        className={"insights" + (this.state.compact ? " insightsCompact" : "")}
        id="insightsPane"
      >
        <div className="scrollable" ref={this.paneRef}>
          <div className="insightsStickyHeader">
            <Toolbar className="paneHeader insightsTitle">
              <Typography variant="h6">Insights</Typography>
            </Toolbar>
          </div>
          <div className="insightsNavigation">
            <Toolbar className="insightsHeader">
              <div className="insightsHeaderControls">
                <div
                  className="insightsPresetControls"
                  role="group"
                  aria-label="Preset controls"
                >
                  <Select
                    id="insightsPreset"
                    value={this.state.preset}
                    onChange={(event: SelectChangeEvent<InsightPresetId>) => {
                      const preset = event.target.value as InsightPresetId;
                      if (preset !== "custom") {
                        this.applyPreset(preset);
                      }
                    }}
                    className="insightsPreset"
                    aria-label="Insight preset"
                    renderValue={() => (
                      <span className="insightsPresetValue">
                        <span className="insightsPresetName">
                          {selectedPreset?.label || "Unsaved view"}
                        </span>
                        {this.state.presetDirty && selectedPreset && (
                          <span
                            className={
                              this.state.compact
                                ? "insightsPresetEdited srOnly"
                                : "insightsPresetEdited"
                            }
                            role="status"
                            aria-label="Unsaved changes"
                          >
                            Edited
                          </span>
                        )}
                      </span>
                    )}
                  >
                    {!!this.state.presetLibrary.custom.length && (
                      <ListSubheader>Default presets</ListSubheader>
                    )}
                    {Object.entries(INSIGHT_PRESETS).map(([id, preset]) => (
                      <MenuItem key={id} value={id} data-insight-preset={id}>
                        {preset.label}
                      </MenuItem>
                    ))}
                    {!!this.state.presetLibrary.custom.length && (
                      <ListSubheader>Your presets</ListSubheader>
                    )}
                    {this.state.presetLibrary.custom.map((preset) => (
                      <MenuItem
                        key={preset.id}
                        value={`saved:${preset.id}`}
                        data-insight-preset={preset.id}
                      >
                        <span className="insightsPresetMenuName">
                          {preset.name}
                        </span>
                      </MenuItem>
                    ))}
                    {this.state.preset === "custom" && (
                      <MenuItem value="custom" disabled>
                        Unsaved view
                      </MenuItem>
                    )}
                  </Select>
                  <Tooltip title="Rename, save a copy, restore, or delete">
                    <IconButton
                      className="insightsPresetActions"
                      ref={this.presetActionsRef}
                      size="small"
                      aria-label="Preset actions"
                      aria-haspopup="menu"
                      aria-controls={
                        this.state.presetMenuAnchor
                          ? "insightsPresetActionsMenu"
                          : undefined
                      }
                      aria-expanded={!!this.state.presetMenuAnchor}
                      onClick={(event) =>
                        this.setState({ presetMenuAnchor: event.currentTarget })
                      }
                    >
                      <OverflowMenuGlyph fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </div>
                <Tooltip
                  title={`Choose and reorder charts (${visible.length} shown)`}
                >
                  <Button
                    id="insightsLayersButton"
                    className="insightsLayerControls"
                    size="small"
                    onClick={() =>
                      this.setState({ layersOpen: !this.state.layersOpen })
                    }
                    aria-label={
                      this.state.layersOpen
                        ? "Done choosing charts"
                        : `Charts (${visible.length} shown)`
                    }
                    aria-expanded={this.state.layersOpen}
                    aria-controls="insightsLayerPanel"
                    onKeyDown={this.closeLayersOnEscape}
                  >
                    {this.state.layersOpen ? "Done" : "Charts"}
                  </Button>
                </Tooltip>
              </div>
              <Menu
                id="insightsPresetActionsMenu"
                className={this.state.compact ? "insightsCompact" : undefined}
                anchorEl={this.state.presetMenuAnchor}
                open={!!this.state.presetMenuAnchor}
                onClose={() => this.setState({ presetMenuAnchor: null })}
              >
                <MenuItem
                  className="insightsPresetSaveMenuItem"
                  disabled={
                    !this.state.layers.length ||
                    (this.state.preset !== "custom" &&
                      !this.state.presetDirty) ||
                    (this.state.preset === "custom" && customLimitReached)
                  }
                  onClick={() => {
                    this.setState({ presetMenuAnchor: null }, () =>
                      this.savePresetChanges(),
                    );
                  }}
                >
                  <AppIcon glyph={FloppyDiskIcon} fontSize="small" />
                  {this.state.preset === "custom"
                    ? "Save as new"
                    : "Save changes"}
                </MenuItem>
                {this.state.preset !== "custom" && (
                  <MenuItem
                    className="insightsPresetSaveAsMenuItem"
                    disabled={customLimitReached || !this.state.layers.length}
                    onClick={() => this.openPresetDialog("saveAs")}
                  >
                    <AppIcon glyph={PlusIcon} weight="bold" fontSize="small" />
                    Save as new
                  </MenuItem>
                )}
                {selectedCustom && (
                  <MenuItem
                    className="insightsPresetRenameMenuItem"
                    onClick={() => this.openPresetDialog("rename")}
                  >
                    <AppIcon glyph={PencilSimpleIcon} fontSize="small" />
                    Rename
                  </MenuItem>
                )}
                {selectedCustom && (
                  <MenuItem
                    className="insightsPresetResetMenuItem"
                    onClick={() => this.openPresetDialog("delete")}
                  >
                    <AppIcon glyph={TrashIcon} fontSize="small" />
                    Delete custom
                  </MenuItem>
                )}
                {selectedDefault &&
                  (this.state.presetDirty ||
                    this.state.presetLibrary.defaults[selectedDefault]) && (
                    <MenuItem
                      className="insightsPresetResetMenuItem"
                      onClick={() => this.openPresetDialog("restore")}
                    >
                      <AppIcon glyph={ArrowClockwiseIcon} fontSize="small" />
                      Reset to default
                    </MenuItem>
                  )}
              </Menu>
            </Toolbar>
            <div className="insightsViewportSticky">
              {this.renderViewportControls(
                viewportBounds,
                viewportRange,
                minViewportSpan,
                "insightsViewportHint",
                updating,
              )}
            </div>
          </div>
          {this.renderLayerPanel(projection)}
          {!!upcomingEvents.length &&
            // The full-screen chart carries its own rail; two would open the same details twice.
            renderEventRail(!expandedOpen)}
          <ChartViewportContext.Provider value={viewportContext}>
            <AnnotationProvider value={annotations}>
              <ChartAxisAlignment>
                <div className="insightsTracks">
                  <TransitionGroup
                    component={null}
                    childFactory={(
                      child: React.ReactElement<
                        React.ComponentProps<typeof RemovalCollapse>
                      >,
                    ) =>
                      React.cloneElement(child, {
                        animate: child.props.id === this.removedLayer,
                      })
                    }
                  >
                    {visible.map((id, index) => (
                      <RemovalCollapse id={id} key={id}>
                        {this.renderTrack(
                          id,
                          index,
                          visible,
                          viewportProjection,
                        )}
                      </RemovalCollapse>
                    ))}
                  </TransitionGroup>
                  {!visible.length && (
                    <Typography className="insightsEmpty" color="textSecondary">
                      Choose Charts to add them.
                    </Typography>
                  )}
                </div>
              </ChartAxisAlignment>
              {this.state.expandedLayer && expandedOpen && (
                <Dialog
                  fullScreen
                  open
                  className="insightsChartDialog"
                  aria-labelledby="expanded-chart-title"
                  onClose={() => this.closeExpandedChart()}
                >
                  <SuspendCoveredMap />
                  <DialogTitle
                    id="expanded-chart-heading"
                    className="expandedChartTitle"
                  >
                    <span className="expandedChartHeading">
                      <span
                        id="expanded-chart-title"
                        aria-label={
                          INSIGHT_LAYERS.find(
                            (layer) => layer.id === this.state.expandedLayer,
                          )!.label
                        }
                      >
                        {isChartLayer(this.state.expandedLayer) ? (
                          <ManualLink
                            entry={
                              INSIGHT_LAYER_MANUAL[this.state.expandedLayer]
                            }
                          >
                            {
                              INSIGHT_LAYERS.find(
                                (layer) =>
                                  layer.id === this.state.expandedLayer,
                              )!.label
                            }
                          </ManualLink>
                        ) : (
                          INSIGHT_LAYERS.find(
                            (layer) => layer.id === this.state.expandedLayer,
                          )!.label
                        )}
                      </span>
                    </span>
                    <IconButton
                      autoFocus
                      aria-label={`Close ${INSIGHT_LAYERS.find((layer) => layer.id === this.state.expandedLayer)!.label} chart`}
                      onClick={() => this.closeExpandedChart()}
                    >
                      <AppIcon glyph={XIcon} weight="bold" />
                    </IconButton>
                  </DialogTitle>
                  {this.renderViewportControls(
                    viewportBounds,
                    viewportRange,
                    minViewportSpan,
                    "expandedViewportHint",
                    updating,
                  )}
                  {!!upcomingEvents.length && renderEventRail(true, true)}
                  <DialogContent className="expandedChartContent">
                    <ExpandedChartPresentation
                      plots={
                        this.state.expandedLayer === "inflationInterest" ? 2 : 1
                      }
                    >
                      <ChartAxisAlignment>
                        {this.renderTrackBody(
                          this.state.expandedLayer,
                          viewportProjection,
                          true,
                        )}
                      </ChartAxisAlignment>
                    </ExpandedChartPresentation>
                  </DialogContent>
                </Dialog>
              )}
            </AnnotationProvider>
          </ChartViewportContext.Provider>
        </div>
        <ToolScrollMemory scrollRef={this.paneRef} id="insights.scroll" />
        {this.renderPresetDialogs()}
      </GameCard>
    );
  }
}
