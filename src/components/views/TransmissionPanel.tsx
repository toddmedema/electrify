import "./Fleet.scss";
import { TransitionGroup } from "react-transition-group";
import RemovalCollapse from "../base/RemovalCollapse";
import { corridorsForGame } from "../../data/IntertieAccess";
import UtilityLogoIcon from "../base/UtilityLogoIcon";
import { gamePlayerColor } from "../base/PlayerColor";
import { gameUtilityBranding } from "../../helpers/UtilityBranding";
import { CouchPlayerText } from "../../couch/PlayerColor";
import { CurrencyType } from "../../helpers/Currency";
import { currencyFormatters } from "../../helpers/Format";
import { useMoney } from "../base/CurrencyContext";
import PowerAgreements, { agreementSummary } from "../base/PowerAgreements";
import { inheritedUtilityForCorridor } from "../../helpers/PowerAgreements";
import { hasMinimumPurchaseCommitment } from "../../helpers/RegionalPowerContracts";
import { BUYING_LABELS, SELLING_LABELS } from "../../helpers/TradingRules";
import { getCostTableIndex } from "../../data/Economy";
import { activeScenario, currentTick } from "../../helpers/GameSelectors";
import ManualLink from "../base/ManualLink";
import { MANUAL_ENTRY } from "../base/ManualEntries";
import { INTERTIE_ARCHETYPES } from "../../data/IntertieArchetypes";
import * as React from "react";
import AppIcon from "../base/AppIcon";
import { ArrowLeftIcon } from "@phosphor-icons/react/dist/csr/ArrowLeft";
import { ArrowRightIcon } from "@phosphor-icons/react/dist/csr/ArrowRight";
import { MinusIcon } from "@phosphor-icons/react/dist/csr/Minus";
import { ChevronDownGlyph } from "../base/Glyphs";
import {
  Box,
  Button,
  Chip,
  FormControl,
  InputLabel,
  List,
  ListItem,
  MenuItem,
  Select,
  Typography,
  useTheme,
} from "@mui/material";
import {
  MONTH_NAMES,
  MONTHS,
  TICK_MINUTES,
  YEARS_PER_TICK,
} from "../../Constants";
import {
  adjacentMarketForCorridor,
  corridorsForLocation,
} from "../../data/AdjacentMarkets";
import { importEmissionsKgco2ePerMWh } from "../../data/ImportEmissions";
import {
  corridorAvailableFromYear,
  corridorOpenInYear,
} from "../../data/IntertieTrends";
import {
  formatBuildMonths,
  formatForecastPercent,
  formatForecastWatts,
  formatWatts,
  formatWattsOfPeak as formatDetailedWattsOfPeak,
} from "../../helpers/Format";
import {
  formatSummaryWatts,
  formatWattsOfPeak,
} from "../../helpers/SummaryFormat";
import {
  adjacentMarketPricePerMWh,
  intertieContextForGame,
  intertieDirectionalCapacities,
  intertieImportLimitW,
  transmissionRatingW,
  neighborImportSupplyW,
} from "../../helpers/Transmission";
import {
  intertieOutlook,
  intertieForecastKey,
  IntertieOutlook,
  pricePeriodCaption,
} from "../../helpers/IntertieOutlook";
import { purchaseTerms } from "../../helpers/Financials";
import {
  GameType,
  MapWorkspaceView,
  BuyingRuleType,
  SellingRuleType,
  TransmissionProjectType,
  UnitSystemType,
} from "../../Types";
import {
  formatLargeMassValueConcise,
  formatMass,
  largeMassUnit,
} from "../../helpers/Units";
import { useUnits } from "../base/UnitsContext";
import ConceptIcon from "../base/ConceptIcon";
import BuildOptionCard from "../base/BuildOptionCard";
import PurchaseReviewDialog, {
  financingShortfallText,
} from "../base/PurchaseReviewDialog";
import InteractiveSparkline from "../base/InteractiveSparkline";
import { useOutlookWorker } from "../base/useOutlookWorker";
import {
  forecastCutoffIndex,
  IntertieForecastTick,
} from "../base/OutlookForecast";
import BuildMetric from "../base/BuildMetric";
import BuildDetails, { BuildDetailRow } from "../base/BuildDetails";
import FlowBar from "../base/FlowBar";
import FacilityRowText from "../base/FacilityRowText";
import { constructionStatus } from "../base/ConstructionProgress";
import { XCircleIcon } from "@phosphor-icons/react/dist/csr/XCircle";
import ConfirmDialog from "../base/ConfirmDialog";
import { ownedUtilityConnection } from "../../helpers/UtilityMarket";

// The row's flow reading leads with one of these, in the import/export vocabulary the section
// header, exchange summary and chart already use: "Sell" on this list means disposing of a
// facility. "Exporting 150/150MW" fits a 360px phone, so there is no short form.
type IntertieDirection = "IMPORTING" | "EXPORTING" | "IDLE";
const DIRECTION_WORDS: Record<IntertieDirection, string> = {
  IMPORTING: "Importing",
  EXPORTING: "Exporting",
  IDLE: "Idle",
};

function priceRange(outlook: IntertieOutlook, currency: CurrencyType): string {
  const { formatForecastMoney } = currencyFormatters(currency);
  // Typical ranges are estimates, so use the forecast formatter.
  const low = formatForecastMoney(outlook.priceLow);
  const high = formatForecastMoney(outlook.priceHigh);
  return low === high
    ? `${low}/MWh`
    : `${low}–${high.replace(currency.symbol, "")}/MWh`;
}

/**
 * A two-year hourly forecast, refreshed each month and whenever a portfolio, policy or story
 * decision changes its inputs. Excludes unfinished assets. Undefined while disabled or before
 * the first tick exists. A refresh is
 * computed in a worker, so monthly refreshes never block the game's animation frames.
 */
function useIntertieForecast(
  game: GameType,
  enabled: boolean,
): IntertieForecastTick[] | undefined {
  return useOutlookWorker(
    "intertie",
    enabled ? intertieForecastKey(game) : undefined,
    game,
  );
}

/** Typical-year import room, drawn like the generator build cards' output lines */
function IntertieYear({
  outlook,
  prominent = false,
}: {
  outlook: IntertieOutlook;
  prominent?: boolean;
}) {
  const { monthly, lowMonth, importCapacityW } = outlook;
  const highMonth = monthly.reduce(
    (high, value, month) => (value > monthly[high] ? month : high),
    0,
  );
  return (
    <figure
      className={`intertieYear${prominent ? " intertieAvailability" : ""}`}
    >
      {prominent && (
        <Typography
          variant="caption"
          color="textSecondary"
          component="figcaption"
        >
          Typical import availability · % of import capacity
        </Typography>
      )}
      {prominent && <span className="intertieAvailabilityLimit">100%</span>}
      <InteractiveSparkline
        className="intertieYearTrend"
        captionClassName={prominent ? "intertieAvailabilityLabels" : undefined}
        label="Typical monthly import availability"
        defaultIndex={lowMonth}
        caption={(month) =>
          `${MONTHS[month]}: ${formatForecastPercent(monthly[month])} · ${formatForecastWatts(monthly[month] * importCapacityW)}`
        }
        defaultCaption={
          prominent ? (
            <>
              <span>Jan</span>
              <span>
                Low {MONTHS[lowMonth]}{" "}
                {formatForecastWatts(monthly[lowMonth] * importCapacityW)}
              </span>
              <span>Dec</span>
            </>
          ) : (
            `Typical year · Low ${MONTHS[lowMonth]} ${formatForecastWatts(monthly[lowMonth] * importCapacityW)}`
          )
        }
        chartFooter={
          prominent && <span className="intertieAvailabilityLimit">0%</span>
        }
        values={monthly}
        domain={[0, 1]}
        width={prominent ? 480 : 96}
        height={prominent ? 80 : 24}
        stretch
        baseline
        fill
        lowMarker={!prominent}
        ariaLabel={`Typical year of import room: most in ${MONTH_NAMES[highMonth]} at ${formatForecastWatts(monthly[highMonth] * importCapacityW)}, least in ${MONTH_NAMES[lowMonth]} at ${formatForecastWatts(monthly[lowMonth] * importCapacityW)}.`}
      />
    </figure>
  );
}

function PriceMetric({
  outlook,
  marketOnly = false,
}: {
  outlook: IntertieOutlook;
  marketOnly?: boolean;
}) {
  const { currency } = useMoney();
  const periods = pricePeriodCaption(outlook);
  return (
    <div className="facilityStat">
      <dt>{marketOnly ? "Typical market price" : "Typical price"}</dt>
      <dd className="facilityStatValue">
        {priceRange(outlook, currency)}
        {periods && <span className="facilityStatNote">{periods}</span>}
      </dd>
    </div>
  );
}

/**
 * One buildable corridor, laid out like the generator and storage purchase cards: heading and
 * Review button, the reason it can't be bought when it can't, a metric grid, then everything
 * that helps you compare neighbours behind the same disclosure. Supply availability leads the
 * details, followed by import conditions and construction emissions.
 */
function IntertieBuildItem(props: {
  corridor: TransmissionProjectType;
  cash: number | undefined;
  interestRate: number;
  outlook?: IntertieOutlook;
  units: UnitSystemType;
  onReview: () => void;
  importCapacityW: number;
  exportCapacityW: number;
  year: number;
}): React.JSX.Element {
  const { currency, formatSummaryMoney } = useMoney();
  const { cash, corridor, outlook, units } = props;
  const market = adjacentMarketForCorridor(corridor.id);
  const name = market?.name || corridor.name;
  const loan = purchaseTerms(corridor.buildCost, true, props.interestRate);
  // The loan is the cheaper of the two ways in, so it sets the bar for whether this is a
  // decision at all. Cash purchase is still offered in the review dialog when it's affordable.
  const buildable = cash !== undefined && cash >= loan.downpayment;
  return (
    <BuildOptionCard
      name={name}
      iconSrc="/images/transmission.svg"
      iconAlt=""
      className="transmissionProject"
      cardProps={{
        "data-corridor-id": corridor.id,
        "data-testid": `transmission-project-${corridor.id}`,
      }}
      // These corridor names were headings before the card layout, and a list of purchase
      // options is exactly what heading navigation is for. MUI's default span would take that
      // away for no visual difference. h6 is what the old `variant="subtitle1"` emitted and
      // what the dialog's own "Build..." title is, so the list stays navigable without jumping
      // back up a level underneath it.
      titleComponent="h6"
      review={{
        id: `review-intertie-${corridor.id}`,
        ariaLabel: `Review purchase of ${name} intertie`,
        disabled: !buildable,
        onClick: props.onReview,
      }}
      context={
        <>
          <span className="nowrap">
            {corridor.routeType === "EXISTING"
              ? "Existing corridor"
              : "New corridor"}
          </span>
          {market && (
            <>
              {" · "}
              <span className="nowrap">
                {INTERTIE_ARCHETYPES[market.archetype].label}
              </span>
            </>
          )}
        </>
      }
      warning={
        !buildable
          ? financingShortfallText(cash || 0, loan.downpayment, currency)
          : undefined
      }
      metrics={
        <>
          <BuildMetric
            label="Import capacity"
            entry={MANUAL_ENTRY.AGREEMENTS}
            value={formatSummaryWatts(props.importCapacityW)}
          />
          <BuildMetric
            label="Export capacity"
            entry={MANUAL_ENTRY.AGREEMENTS}
            value={formatSummaryWatts(props.exportCapacityW)}
          />
          <BuildMetric
            label="Build time"
            entry={MANUAL_ENTRY.AGREEMENTS}
            value={formatBuildMonths(corridor.yearsToBuild)}
          />
          <BuildMetric
            label="Total cost"
            entry={MANUAL_ENTRY.AGREEMENTS}
            value={formatSummaryMoney(corridor.buildCost)}
          />
          {market && (
            <BuildMetric
              label="Emissions"
              entry={MANUAL_ENTRY.EMISSIONS}
              value={`${formatMass(importEmissionsKgco2ePerMWh(market.id, props.year), units)}/MWh`}
            />
          )}
        </>
      }
      details={
        <>
          {outlook && (
            <Box className="buildOptionDetailBody">
              <IntertieYear outlook={outlook} prominent />
            </Box>
          )}
          {market && (
            <Typography
              className="buildOptionDescription"
              variant="body2"
              color="textSecondary"
            >
              {INTERTIE_ARCHETYPES[market.archetype].summary}
            </Typography>
          )}
          <BuildDetails label="intertie properties">
            {outlook && (
              <>
                <BuildDetailRow
                  label="At your peak"
                  value={`~${formatForecastWatts(outlook.atPeak * outlook.importCapacityW)}`}
                  entry={MANUAL_ENTRY.AGREEMENTS}
                />
                <BuildDetailRow
                  label="Typical import price"
                  value={
                    <>
                      {priceRange(outlook, currency)}
                      {pricePeriodCaption(outlook) && (
                        <Typography
                          variant="caption"
                          color="textSecondary"
                          component="div"
                        >
                          {pricePeriodCaption(outlook)}
                        </Typography>
                      )}
                    </>
                  }
                  entry={MANUAL_ENTRY.AGREEMENTS}
                />
              </>
            )}
            <BuildDetailRow
              label="Construction emissions"
              value={`${formatLargeMassValueConcise(corridor.constructionKgco2eTotal, units)} ${largeMassUnit(units)}`}
              entry={MANUAL_ENTRY.EMISSIONS}
            />
          </BuildDetails>
        </>
      }
    />
  );
}

export interface TransmissionPanelProps {
  onCancel?: (id: number) => void;
  onPause?: (id: number) => void;
  game: GameType;
  territoryView?: MapWorkspaceView;
  projectsOnly?: boolean;
  showAgreements?: boolean;
  onBuild: (corridorId: string, financed: boolean) => void;
  onBuyingRule: (rule: BuyingRuleType) => void;
  onSellingRule: (rule: SellingRuleType) => void;
  lineSelection?: { id: number | null; onChange: (id: number | null) => void };
}

function hasTradingConnection(game: GameType): boolean {
  return !!game.transmission?.lines.some(
    (line) => !ownedUtilityConnection(game, line.corridorId),
  );
}

// Keep the row and its spoken name in sync when rounding would imply a full line.
function intertieFlowReading(flowW: number, capacityW: number) {
  const amount = Math.abs(flowW);
  const close =
    amount !== capacityW &&
    formatSummaryWatts(amount) === formatSummaryWatts(capacityW);
  const watts = close ? formatWatts : formatSummaryWatts;
  const limit = watts(capacityW);
  const current = watts(amount);
  if (close && current === limit) {
    return {
      reading: `${amount < capacityW ? "<" : ">"}100% of ${limit}`,
      spoken: `${amount < capacityW ? "less" : "more"} than 100% of ${limit}`,
    };
  }
  return {
    reading: close
      ? formatDetailedWattsOfPeak(amount, capacityW)
      : formatWattsOfPeak(amount, capacityW),
    spoken: `${current} of ${limit}`,
  };
}

// Live state for the section header, beside the rule it results from
function tradingFlowText(game: GameType): string | null {
  const lines = game.transmission?.lines ?? [];
  if (!hasTradingConnection(game)) return null;
  if (lines.every((line) => line.yearsToBuildLeft > 0)) {
    return null;
  }
  const now = currentTick(game);
  const importedW = now?.importedW || 0;
  const exportedW = now?.exportedW || 0;
  if (importedW > 0) return "Importing " + formatSummaryWatts(importedW);
  if (exportedW > 0) return "Exporting " + formatSummaryWatts(exportedW);
  return "No power flowing";
}

// The two directions are independent choices beside the connections they govern.
export function TradingControls({
  game,
  onBuyingRule,
  onSellingRule,
}: Pick<TransmissionPanelProps, "game" | "onBuyingRule" | "onSellingRule">) {
  const state = game.transmission;
  const id = React.useId();
  if (!state?.lines.length || !hasTradingConnection(game)) return null;
  const buyingLabel = state.lines.some(({ corridorId }) =>
    inheritedUtilityForCorridor(game, corridorId),
  )
    ? "Market buying"
    : "Buying";
  return (
    <div className="tradingControls">
      <div className="tradingRuleFields">
        <FormControl fullWidth size="small" className="buyingRule">
          <InputLabel id={`${id}-buying`}>{buyingLabel}</InputLabel>
          <Select
            labelId={`${id}-buying`}
            SelectDisplayProps={
              game.multiplayer
                ? // The display node takes the panel's primary focus. It gets no
                  // id of its own: a remount would change any useId-based id and
                  // defeat the tool's remembered-focus restoration.
                  ({
                    "data-dialog-primary": true,
                  } as React.HTMLAttributes<HTMLDivElement>)
                : undefined
            }
            label={buyingLabel}
            value={state.buyingRule}
            onChange={(event) =>
              onBuyingRule(event.target.value as BuyingRuleType)
            }
          >
            {Object.entries(BUYING_LABELS).map(([value, label]) => (
              <MenuItem key={value} value={value}>
                {label}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
        <FormControl fullWidth size="small" className="sellingRule">
          <InputLabel id={`${id}-selling`}>Selling</InputLabel>
          <Select
            labelId={`${id}-selling`}
            label="Selling"
            value={state.sellingRule}
            onChange={(event) =>
              onSellingRule(event.target.value as SellingRuleType)
            }
          >
            {Object.entries(SELLING_LABELS).map(([value, label]) => (
              <MenuItem key={value} value={value}>
                {label}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
      </div>
    </div>
  );
}

export default function TransmissionPanel({
  game,
  onBuild,
  onBuyingRule,
  onSellingRule,
  onCancel,
  onPause,
  territoryView = "AGREEMENTS",
  projectsOnly = false,
  showAgreements = false,
  lineSelection,
}: TransmissionPanelProps) {
  const { formatMoneyConcise, formatSummaryMoney, formatSummaryRate } =
    useMoney();
  const units = useUnits();
  const theme = useTheme();
  const headingId = React.useId();
  const [projectsOpen, setProjectsOpen] = React.useState(false);
  const [cancelLineId, setCancelLineId] = React.useState<number | null>(null);
  const [localLineId, setLocalLineId] = React.useState<number | null>(null);
  const selectedLine = lineSelection ? lineSelection.id : localLineId;
  const setSelectedLine = lineSelection?.onChange ?? setLocalLineId;
  const [reviewId, setReviewId] = React.useState<string | null>(null);
  const state = game.transmission ?? {
    buyingRule: "SHORTAGES",
    sellingRule: "SURPLUS",
    lines: [],
  };
  const tradingLines = state.lines.filter(
    (line) => !ownedUtilityConnection(game, line.corridorId),
  );
  const cancelLine =
    !projectsOnly && cancelLineId === selectedLine && cancelLineId !== null
      ? tradingLines.find(({ id }) => id === cancelLineId)
      : undefined;
  const availableCorridors = corridorsForGame(game);
  const now = currentTick(game);
  const intertieContext = intertieContextForGame(game);
  const forecast = useIntertieForecast(
    game,
    !game.multiplayer && (projectsOpen || selectedLine !== null),
  );
  const contextKey = JSON.stringify(intertieContext);
  const cutoff = forecast ? forecastCutoffIndex(forecast, game.date.minute) : 0;
  const outlookCache = React.useMemo(
    () => new Map<string, IntertieOutlook | undefined>(),
    // These inputs invalidate the cache populated by outlookFor below.
    [forecast, contextKey, cutoff], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const outlookFor = (corridorId: string, capacityW?: number) => {
    if (!forecast) return undefined;
    const key = `${corridorId}|${capacityW ?? "default"}`;
    if (outlookCache.has(key)) return outlookCache.get(key);
    const outlook = intertieOutlook(
      corridorId,
      intertieContext,
      forecast,
      game.date.minute,
      capacityW,
    );
    outlookCache.set(key, outlook);
    return outlook;
  };
  const flowText = tradingFlowText(game);
  // The guided mission names the northern project. Showing only that choice until it is approved
  // makes an exploratory tap recoverable instead of letting a much dearer three-year project
  // consume the cash and time needed by the lesson.
  const corridors =
    game.scenarioId === 112 &&
    !state.lines.some(({ corridorId }) => corridorId === "california-north")
      ? availableCorridors.filter(({ id }) => id === "california-north")
      : availableCorridors;
  const unbuiltCorridors = corridors.filter(
    (corridor) =>
      !state.lines.some(({ corridorId }) => corridorId === corridor.id),
  );
  const review = unbuiltCorridors.find(({ id }) => id === reviewId);
  const reviewMarket = review && adjacentMarketForCorridor(review.id);
  const reviewCapacity =
    review &&
    intertieDirectionalCapacities(review.id, intertieContext, review.capacityW);
  const approve = (financed: boolean) => {
    if (!review) return;
    onBuild(review.id, financed);
    setProjectsOpen(false);
    setReviewId(null);
  };

  // Paths whose real counterpart had not been built yet in this year, soonest first.
  const upcomingCorridors = (
    game.multiplayer ? [] : corridorsForLocation(game.location)
  )
    .filter(
      ({ id }) =>
        !corridorOpenInYear(id, game.date.year) &&
        corridorAvailableFromYear(id) > game.date.year,
    )
    .sort(
      (a, b) =>
        corridorAvailableFromYear(a.id) - corridorAvailableFromYear(b.id),
    );

  if (!corridors.length && !upcomingCorridors.length && !state.lines.length) {
    return null;
  }

  const Panel = projectsOnly ? "section" : "div";

  return (
    <Panel
      className={
        projectsOnly
          ? "transmissionPanel availableInterties"
          : "transmissionFleet"
      }
      aria-label={projectsOnly ? "Available Interties" : undefined}
    >
      {projectsOnly && !state.lines.length && (
        <>
          <Typography component="h3" variant="subtitle2">
            Interties
          </Typography>
          {!!unbuiltCorridors.length && (
            <Typography variant="body2" color="textSecondary">
              Build an intertie to trade power with a neighbor. You can compare
              offers when it opens.
            </Typography>
          )}
        </>
      )}
      {projectsOnly && !!unbuiltCorridors.length && (
        <Button
          className="intertieBuildToggle"
          variant={state.lines.length ? "outlined" : "contained"}
          aria-expanded={projectsOpen}
          onClick={() => setProjectsOpen(!projectsOpen)}
          endIcon={<ChevronDownGlyph aria-hidden />}
        >
          Build an intertie
        </Button>
      )}
      {projectsOnly && projectsOpen && !!unbuiltCorridors.length && (
        <Typography component="h3" variant="subtitle2">
          Available Interties
        </Typography>
      )}
      {!projectsOnly && (
        <section aria-labelledby={headingId}>
          <Typography
            component="h3"
            id={headingId}
            className="facilitySectionLabel"
            variant="subtitle2"
          >
            Interties
            {flowText && (
              <span className="facilitySectionFlow">{flowText}</span>
            )}
          </Typography>
          <TradingControls
            game={game}
            onBuyingRule={onBuyingRule}
            onSellingRule={onSellingRule}
          />
          {(now?.storageImportedW || 0) > 0 && (
            <Typography
              variant="caption"
              color="textSecondary"
              component="p"
              sx={{ px: 2, pb: 1 }}
              data-testid="import-uses"
            >
              {formatSummaryWatts(
                Math.max(
                  0,
                  (now?.importedW || 0) - (now?.storageImportedW || 0),
                ),
              )}{" "}
              for customers · {formatSummaryWatts(now?.storageImportedW || 0)}{" "}
              for storage
            </Typography>
          )}
          {!state.lines.length && (
            <Typography
              variant="body2"
              color="textSecondary"
              sx={{ px: 2, pb: 2 }}
            >
              Open Agreements to build your first intertie.
            </Typography>
          )}
          <TransitionGroup component="div" role="list" aria-label="Interties">
            {tradingLines.map((line) => {
              const inherited = inheritedUtilityForCorridor(
                game,
                line.corridorId,
              );
              const agreementText =
                !showAgreements && agreementSummary(game, line.corridorId);
              const peer = game.multiplayer?.peers?.find(
                (p) => p.corridor.id === line.corridorId,
              );
              const logo = gameUtilityBranding(game).forOwner(
                peer ? `peer:${peer.id}` : inherited,
              );
              const market = adjacentMarketForCorridor(line.corridorId);
              const capacities = intertieDirectionalCapacities(
                line.corridorId,
                intertieContext,
                line.capacityW,
              );
              const rating =
                peer?.ratingW ??
                (now ? transmissionRatingW(line, now) : line.capacityW);
              const routeLimitW =
                now?.transmissionCapacityLimitsWByCorridor?.[line.corridorId];
              const retainedCapacity =
                routeLimitW === undefined
                  ? 1
                  : Math.min(1, routeLimitW / line.capacityW);
              const restricted = retainedCapacity <= 0.9;
              const building = line.yearsToBuildLeft > 0;
              // Remaining time plus elapsed simulation time preserves the original build duration.
              const elapsedYears =
                (Math.max(0, game.date.minute - line.minuteCreated) /
                  TICK_MINUTES) *
                YEARS_PER_TICK;
              const builtFraction = building
                ? elapsedYears / (elapsedYears + line.yearsToBuildLeft)
                : 1;
              const construction = building
                ? constructionStatus(builtFraction, line.yearsToBuildLeft)
                : undefined;
              // Dims the whole icon, badge included, the way a plant's icon is dimmed
              const constructionStyle = building
                ? { opacity: theme.palette.action.disabledOpacity }
                : undefined;
              const importableW = peer
                ? Math.min(rating, peer.availableSupplyW ?? 0)
                : now
                  ? intertieImportLimitW(line, intertieContext, now.minute, now)
                  : rating;
              const outlook =
                selectedLine === line.id
                  ? outlookFor(line.corridorId, line.capacityW)
                  : undefined;
              // Signed against capacity in the direction of flow, so the row reads the same way a
              // facility row does: positive is power arriving, negative is power being exported.
              const flowW = building ? 0 : line.currentFlowW || 0;
              const flowCapacityW =
                flowW < 0
                  ? capacities.exportCapacityW
                  : capacities.importCapacityW;
              const flowFraction =
                flowCapacityW > 0
                  ? Math.max(-1, Math.min(1, flowW / flowCapacityW))
                  : 0;
              const direction: IntertieDirection =
                flowW > 0 ? "IMPORTING" : flowW < 0 ? "EXPORTING" : "IDLE";
              const word = DIRECTION_WORDS[direction];
              const flow = intertieFlowReading(flowW, flowCapacityW);
              // aria-label replaces a button's descendant content for its accessible name, so a
              // visually hidden span inside the row would never be announced. The label repeats
              // the visible direction word, so speech input can name what the screen shows.
              const flowDescription = construction
                ? construction.label
                : line.paused
                  ? "paused"
                  : direction === "IDLE"
                    ? `idle, ${formatSummaryWatts(flowCapacityW)} available`
                    : `${word.toLowerCase()} ${flow.spoken}`;
              // Badged like a storage row's activity, but on the left/right axis the exchange
              // summary uses, so exporting never borrows a battery's up/down "charging" arrow.
              // Decorative: the reading and the button's name already say it.
              const icon = (
                <span className="transmissionIcon" style={constructionStyle}>
                  {logo ? (
                    <UtilityLogoIcon
                      logo={logo}
                      color={peer && gamePlayerColor(game.multiplayer, peer.id)}
                      className="transmissionListIcon facilityRowIcon"
                    />
                  ) : (
                    <img
                      className="transmissionListIcon facilityRowIcon"
                      src="/images/transmission.svg"
                      alt=""
                    />
                  )}
                  <span className="facilityActivity" aria-hidden>
                    {building ? (
                      <ConceptIcon concept="construction" />
                    ) : line.paused ? (
                      <ConceptIcon concept="pause" />
                    ) : direction === "IMPORTING" ? (
                      <AppIcon glyph={ArrowLeftIcon} weight="bold" />
                    ) : direction === "EXPORTING" ? (
                      <AppIcon glyph={ArrowRightIcon} weight="bold" />
                    ) : (
                      <AppIcon glyph={MinusIcon} weight="bold" />
                    )}
                  </span>
                </span>
              );
              return (
                <RemovalCollapse animate={building} key={line.id}>
                  <div
                    role="listitem"
                    data-corridor-id={line.corridorId}
                    className={`transmissionLine${selectedLine === line.id ? " selected" : ""}`}
                  >
                    <div className="facilityRowHeader">
                      {!building && <FlowBar fraction={flowFraction} />}
                      <button
                        type="button"
                        id={`inspect-intertie-${territoryView}-${line.id}-${line.corridorId}`}
                        className="facilityDisclosure"
                        aria-label={`Inspect ${line.name}, ${flowDescription}`}
                        aria-expanded={selectedLine === line.id}
                        onClick={() =>
                          setSelectedLine(
                            selectedLine === line.id ? null : line.id,
                          )
                        }
                      >
                        {/* The same row anatomy as a plant: icon, FacilityRowText, chevron */}
                        <ListItem className="facility" component="span">
                          {icon}
                          <FacilityRowText
                            name={
                              <>
                                <CouchPlayerText
                                  className="facilityName"
                                  seatId={peer?.id}
                                >
                                  {line.name}
                                </CouchPlayerText>
                                {restricted && !building && (
                                  <Chip
                                    className="storyDerateBadge"
                                    color="warning"
                                    size="small"
                                    label={`${Math.round(retainedCapacity * 100)}% limit`}
                                    aria-label={`Temporarily limited to ${Math.round(retainedCapacity * 100)}% of rated capacity`}
                                  />
                                )}
                              </>
                            }
                            status={
                              construction
                                ? construction.reading
                                : line.paused
                                  ? "Paused"
                                  : inherited && direction === "IDLE"
                                    ? `Idle · ${formatSummaryWatts(flowCapacityW)}`
                                    : `${word} ${flow.reading}`
                            }
                            detail={construction?.detail}
                            progress={
                              building
                                ? {
                                    builtFraction,
                                    paused: game.speed === "PAUSED",
                                  }
                                : undefined
                            }
                          >
                            {agreementText && (
                              <Typography
                                component="span"
                                variant="caption"
                                color="textSecondary"
                                className="powerAgreementSummary"
                              >
                                {agreementText}
                              </Typography>
                            )}
                          </FacilityRowText>
                          <ChevronDownGlyph
                            className="facilityChevron"
                            aria-hidden
                          />
                        </ListItem>
                      </button>
                    </div>
                    {selectedLine === line.id && (
                      <div className="transmissionLineDetails">
                        <dl className="transmissionMetrics facilityStats">
                          <div className="facilityStat">
                            <dt>Import capacity</dt>
                            <dd className="facilityStatValue">
                              {formatSummaryWatts(capacities.importCapacityW)}
                            </dd>
                          </div>
                          <div className="facilityStat">
                            <dt>Export capacity</dt>
                            <dd className="facilityStatValue">
                              {formatSummaryWatts(capacities.exportCapacityW)}
                            </dd>
                          </div>
                          {building && (
                            <div className="facilityStat">
                              <dt>Refund if canceled</dt>
                              <dd className="facilityStatValue">
                                {formatMoneyConcise(
                                  line.buildCost - line.loanAmountLeft,
                                )}
                                {line.loanAmountLeft > 0 && (
                                  <span className="facilityStatNote">
                                    After loan payoff
                                  </span>
                                )}
                              </dd>
                            </div>
                          )}
                          {!building && now && (
                            <>
                              <div className="facilityStat">
                                <dt>
                                  {inherited ? "Market price now" : "Price now"}
                                </dt>
                                <dd className="facilityStatValue">
                                  {formatSummaryRate(
                                    peer
                                      ? (game.multiplayer?.pricePerMWh ?? 0)
                                      : adjacentMarketPricePerMWh(
                                          line.corridorId,
                                          intertieContext,
                                          now.minute,
                                          now,
                                        ),
                                  )}
                                  /MWh
                                </dd>
                              </div>
                              <div className="facilityStat">
                                <dt>
                                  {inherited
                                    ? "Total import limit"
                                    : "Import available now"}
                                </dt>
                                <dd className="facilityStatValue">
                                  {formatSummaryWatts(importableW)}
                                </dd>
                              </div>
                            </>
                          )}
                          {market && (
                            <div className="facilityStat">
                              <dt>
                                {inherited
                                  ? "Market emissions (CO₂e)"
                                  : "Emissions (CO₂e)"}
                              </dt>
                              <dd className="facilityStatValue">
                                {formatMass(
                                  importEmissionsKgco2ePerMWh(
                                    market.id,
                                    game.date.year,
                                  ),
                                  units,
                                )}
                                /MWh
                              </dd>
                            </div>
                          )}
                          {outlook && (
                            <PriceMetric
                              outlook={outlook}
                              marketOnly={!!inherited}
                            />
                          )}
                          {line.loanAmountLeft > 0 && (
                            <div className="facilityStat">
                              <dt>Loan balance</dt>
                              <dd className="facilityStatValue">
                                {formatSummaryMoney(line.loanAmountLeft)}
                              </dd>
                            </div>
                          )}
                        </dl>
                        {outlook && (
                          <div className="transmissionArchetype">
                            <Typography variant="body2" color="textSecondary">
                              {inherited && "Market availability: "}
                              {outlook.archetype.summary}
                            </Typography>
                          </div>
                        )}
                        {inherited &&
                          !line.paused &&
                          state.buyingRule === "NONE" && (
                            <Typography variant="body2" color="textSecondary">
                              Market buying is off. Signed agreements continue.
                            </Typography>
                          )}
                        {!building && now && !inherited && (
                          <Typography variant="body2" color="textSecondary">
                            Flow limited by:{" "}
                            {game.multiplayer
                              ? "Player generation, demand, and shared line capacity"
                              : line.paused
                                ? "Paused"
                                : (state.buyingRule === "NONE" && flowW >= 0) ||
                                    (state.sellingRule === "NONE" && flowW < 0)
                                  ? "Trading rule"
                                  : flowW < 0
                                    ? Math.abs(flowW) >=
                                      capacities.exportCapacityW - 1
                                      ? "Export capacity"
                                      : Math.abs(flowW) >= rating - 1
                                        ? "Weather"
                                        : "Local surplus"
                                    : Math.abs(flowW) < importableW - 1
                                      ? "Local demand or trading rule"
                                      : neighborImportSupplyW(
                                            line.corridorId,
                                            intertieContext,
                                            now.minute,
                                            now,
                                          ) < rating
                                        ? "Neighbor supply"
                                        : rating < capacities.importCapacityW
                                          ? "Weather"
                                          : "Import capacity"}
                            .
                          </Typography>
                        )}
                        {outlook && !inherited && (
                          <IntertieYear outlook={outlook} />
                        )}
                        {inherited && !game.regionalContracts && (
                          <PowerAgreements game={game} line={line} />
                        )}
                        {((building && onCancel) || (!building && onPause)) && (
                          <div
                            className="facilityActions"
                            role="group"
                            aria-label="Facility actions"
                          >
                            {building && onCancel && (
                              <Button
                                className="facilityCancelConstruction"
                                variant="outlined"
                                startIcon={
                                  <AppIcon glyph={XCircleIcon} weight="fill" />
                                }
                                aria-label={`Cancel construction of ${line.name}`}
                                onClick={() => setCancelLineId(line.id)}
                              >
                                <span className="facilityActionLabel">
                                  Cancel construction
                                </span>
                              </Button>
                            )}
                            {!building && onPause && (
                              <Button
                                disabled={
                                  !line.paused &&
                                  hasMinimumPurchaseCommitment(
                                    game,
                                    line.corridorId,
                                  )
                                }
                                variant="outlined"
                                startIcon={
                                  <ConceptIcon
                                    concept={line.paused ? "play" : "pause"}
                                  />
                                }
                                aria-label={
                                  !line.paused &&
                                  hasMinimumPurchaseCommitment(
                                    game,
                                    line.corridorId,
                                  )
                                    ? `Pause ${line.name} (locked by minimum purchase)`
                                    : `${line.paused ? "Resume" : "Pause"} ${line.name}`
                                }
                                onClick={() => onPause(line.id)}
                              >
                                <span className="facilityActionLabel">
                                  {!line.paused &&
                                  hasMinimumPurchaseCommitment(
                                    game,
                                    line.corridorId,
                                  )
                                    ? "Pause · under contract"
                                    : line.paused
                                      ? "Resume"
                                      : "Pause"}
                                </span>
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                    {showAgreements && !building && (
                      <PowerAgreements game={game} line={line} />
                    )}
                  </div>
                </RemovalCollapse>
              );
            })}
          </TransitionGroup>
        </section>
      )}

      {projectsOnly && !state.lines.length && !unbuiltCorridors.length && (
        <Typography variant="body2" color="textSecondary">
          No connections can be built yet.
        </Typography>
      )}
      {projectsOnly && projectsOpen && !!unbuiltCorridors.length && (
        <section
          className="transmissionProjects"
          aria-label="Connection projects"
        >
          <List dense className="cardList">
            {unbuiltCorridors.map((corridor) => {
              const capacities = intertieDirectionalCapacities(
                corridor.id,
                intertieContext,
                corridor.capacityW,
              );
              return (
                <IntertieBuildItem
                  key={corridor.id}
                  corridor={corridor}
                  importCapacityW={capacities.importCapacityW}
                  exportCapacityW={capacities.exportCapacityW}
                  year={game.date.year}
                  cash={now?.cash}
                  interestRate={game.interestRate}
                  outlook={outlookFor(corridor.id, corridor.capacityW)}
                  units={units}
                  onReview={() => setReviewId(corridor.id)}
                />
              );
            })}
          </List>
        </section>
      )}
      {projectsOnly &&
        (projectsOpen || !unbuiltCorridors.length) &&
        !!upcomingCorridors.length && (
          <Typography
            className="transmissionUpcoming"
            variant="body2"
            color="textSecondary"
          >
            Opens later:{" "}
            {upcomingCorridors
              .map(
                ({ id, name }) =>
                  `${adjacentMarketForCorridor(id)?.name || name} in ${corridorAvailableFromYear(id)}`,
              )
              .join(", ")}
          </Typography>
        )}
      {projectsOnly && (
        <ManualLink
          entry={MANUAL_ENTRY.AGREEMENTS}
          text="How power trading works"
        />
      )}
      {cancelLine && (
        <ConfirmDialog
          open
          destructive
          title={`Cancel construction of ${cancelLine.name}?`}
          cancelLabel="Never mind"
          confirmLabel="Cancel construction"
          onCancel={() => setCancelLineId(null)}
          onConfirm={() => {
            setCancelLineId(null);
            onCancel?.(cancelLine.id);
          }}
        >
          <Typography data-cancel-intertie={cancelLine.id}>
            Receive{" "}
            {formatMoneyConcise(
              cancelLine.buildCost - cancelLine.loanAmountLeft,
            )}{" "}
            back
            {cancelLine.loanAmountLeft > 0
              ? " after settling the outstanding loan"
              : ""}
            .
          </Typography>
        </ConfirmDialog>
      )}
      {review && (
        <PurchaseReviewDialog
          open
          onClose={() => setReviewId(null)}
          titleId="intertie-review-title"
          loanButtonId={`approve-intertie-${review.id}`}
          title={`Build ${reviewMarket?.name ?? review.name}?`}
          cash={now?.cash ?? 0}
          buildCost={review.buildCost}
          interestRate={game.interestRate}
          cashDisabled={!now}
          loanDisabled={!now}
          onlineInMonths={Math.round(review.yearsToBuild * 12)}
          extraFacts={[
            {
              concept: "supply",
              label: "Import capacity",
              value: formatWatts(reviewCapacity?.importCapacityW || 0),
              detail: "Maximum power you can buy.",
            },
            {
              concept: "supply",
              label: "Export capacity",
              value: formatWatts(reviewCapacity?.exportCapacityW || 0),
              detail: "Maximum surplus power you can sell.",
            },
          ]}
          preface={
            game.date.monthsElapsed + review.yearsToBuild * 12 >=
            (activeScenario(game)?.durationMonths ?? Infinity) ? (
              <Typography
                variant="body2"
                color="warning.main"
                sx={{ px: 2, pb: 1 }}
              >
                Won’t open before this mission ends.
              </Typography>
            ) : undefined
          }
          upkeepPerMonth={
            (review.annualOperatingCost *
              getCostTableIndex(game.date, game.startingYear, game.seed)) /
            12
          }
          upkeepDetail="Plus electricity purchases and loan payments."
          onPurchase={approve}
        />
      )}
    </Panel>
  );
}
