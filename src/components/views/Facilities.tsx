import { usableStorageWh } from "../../helpers/Financials";
import "./Fleet.scss";
import { tutorialPresentation } from "../tutorials/Presentation";
import { getTutorialStep } from "../../data/Scenarios";
import { useFleetMapCue } from "../base/FleetMapCue";
import TerritoryNetwork from "./TerritoryNetwork";
import TerritorialAgreements from "./TerritorialAgreements";
import FleetAgreements from "./FleetAgreements";
import PowerAgreements from "../base/PowerAgreements";
import { agreementMarketFor } from "../../helpers/RegionalPowerContracts";
import {
  assetSeller,
  hasUtilityMarket,
  legacyAgreementMarketFor,
  acquisitionMarketFor,
} from "../../helpers/UtilityMarket";
import { isFirstTutorialGame } from "../../data/Scenarios";
import {
  getInterfaceScale,
  subscribeInterfaceScale,
} from "../../InterfaceScale";
import * as React from "react";
import { TransitionGroup } from "react-transition-group";
import RemovalCollapse from "../base/RemovalCollapse";
import { ToolScrollMemory } from "../base/GameToolMemory";
import RemovableDraggable, {
  RemovableDragList,
  fleetDragSensors,
} from "../base/RemovableDraggable";
import { Button, Chip, List, ListItem, Typography } from "@mui/material";
import { Tooltip } from "../base/ThemedTooltip";
import { DragHandleGlyph } from "../base/Glyphs";
import { ChevronDownGlyph } from "../base/Glyphs";
import {
  DragDropContext,
  DraggingStyle,
  Droppable,
  DropResult,
  DragStart,
  BeforeCapture,
  NotDraggingStyle,
} from "@hello-pangea/dnd";
import FacilityContextMenu, { FacilityMenuTarget } from "./FacilityContextMenu";
import { facilityGroupMoves } from "./FacilitySelection";
import { TickThrottle } from "../../helpers/RenderThrottle";
import { currentGenerationW } from "../../helpers/GameSelectors";
import {
  AcquireUtilityAction,
  FacilityOperatingType,
  isStorage,
  GameType,
  ReprioritizePowerAgreementAction,
  RenewFacilityAction,
  RetrofitFacilityAction,
  EvidenceRequestType,
  MapWorkspaceView,
  TransmissionLineOperatingType,
} from "../../Types";
import { AWAITING_TILE_CONNECTION } from "../../helpers/TerritoryConnections";
import {
  facilityPermanentlyShutdown,
  facilityRatedW,
} from "../../helpers/Financials";
import { storyOutputMultiplier } from "../../helpers/Story";
import {
  formatWattsInUnit,
  formatBuildMonths,
  formatDays,
} from "../../helpers/Format";
import {
  formatWattHoursOfPeak,
  formatSummaryWatts,
  formatWattsOfPeak,
  getSummaryWattUnit,
} from "../../helpers/SummaryFormat";
import ChartSupplyDemand from "../base/ChartSupplyDemand";
import { getDispatchOrderedFuels } from "../../helpers/Energy";
import FlowBar from "../base/FlowBar";
import FacilityRowIcon, {
  type FacilityActivityType,
  facilityStoredFraction,
} from "../base/FacilityRowIcon";
import { storageIsFull } from "../base/FacilityMapStatus";
import FacilityRowText from "../base/FacilityRowText";
import {
  constructionFraction,
  constructionStatus,
  facilityUpgradeWork,
} from "../base/ConstructionProgress";
import ExpandedFacilityDetails from "../base/ExpandedFacilityDetails";
import type { FacilityCapacityUpgradeActions } from "../base/FacilityCapacityUpgrade";
import GameCard from "../base/GameCard";
import { combineStoryEffects } from "../../data/WorldEvents";
import {
  COLD_DEFINITION_ID,
  facilityHazardStatus,
  FacilityHazardStatusType,
  HAIL_DEFINITION_ID,
  isUpgradingAt,
  retrofitOutputMultiplier,
  upgradeDaysLeft,
  upgradeInProgress,
} from "../../helpers/Hazards";
import {
  COAL_REPOWER_OPTIONS,
  coalRepowerInProgress,
} from "../../helpers/CoalRepower";
import { resilienceName } from "../base/WeatherResilienceText";
import TransmissionPanel from "./TransmissionPanel";
import { BuyingRuleType, SellingRuleType } from "../../Types";
import { corridorsForLocation } from "../../data/AdjacentMarkets";
import { GAME_TO_REAL_YEARS, TICKS_PER_HOUR } from "../../Constants";

interface FacilityListItemProps extends FacilityCapacityUpgradeActions {
  animate?: boolean;
  in?: boolean;
  onExited?: React.ComponentProps<typeof RemovableDraggable>["onExited"];
  arriving: boolean;
  tutorialPauseAvailable?: boolean;
  onArrivalShown?: (id: number) => void;
  facility: FacilityOperatingType;
  spotInList: number;
  game: GameType;
  selected: boolean;
  bulkSelected: boolean;
  selectionCount: number;
  onRowClick: (id: number, event: React.MouseEvent) => void;
  onContextMenu: (id: number, event: React.MouseEvent) => void;
  storyOutputMultiplier: number;
  limitReason: string;
  hazardStatus?: FacilityHazardStatusType;
  onTogglePause: DispatchProps["onTogglePause"];
  onSell: DispatchProps["onSell"];
  onRenew?: DispatchProps["onRenew"];
  onRetrofit?: DispatchProps["onRetrofit"];
  onCancelRetrofit?: DispatchProps["onCancelRetrofit"];
}

/**
 * A weather outage leads the row's status line, in amber, so a damaged plant reads as damaged
 * before its reduced output does. The long and short forms swap on row width like upgrade details.
 */
function hazardStatusText(status: FacilityHazardStatusType): {
  long: string;
  short: string;
  spoken: string;
} {
  const available = Math.round(status.availableFraction * 100);
  const days = status.daysLeft;
  const longParts = [
    status.label,
    `${available}% available`,
    days !== undefined ? `${formatDays(days)} to repair` : "",
  ].filter(Boolean);
  return {
    long: longParts.join(" · "),
    short: [
      { HAIL: "Hail", EXTREME_COLD: "Cold", WILDFIRE: "Fire" }[status.hazard],
      `${available}%`,
      days !== undefined ? `${days}d` : "",
    ]
      .filter(Boolean)
      .join(" · "),
    spoken: longParts.join(", "),
  };
}

function HazardStatusLead(props: {
  status: FacilityHazardStatusType;
}): React.JSX.Element {
  const { long, short } = hazardStatusText(props.status);
  // The row's disclosure carries the spoken form. The tooltip spells out the visual abbreviation.
  return (
    <>
      <span
        className="facilityHazardStatus"
        aria-hidden="true"
        data-themed-tooltip={long}
      >
        <span className="facilityHazardLong">{long}</span>
        <span className="facilityHazardShort">{short}</span>
      </span>
      <span className="facilityHazardSeparator" aria-hidden="true">
        {" · "}
      </span>
    </>
  );
}

// Weather hazards report themselves through the row's own status lead, so the generic story
// limit chip leaves them out rather than stating the same derate twice
function isWeatherHazardEvent(definitionId: string): boolean {
  return (
    definitionId === HAIL_DEFINITION_ID || definitionId === COLD_DEFINITION_ID
  );
}

const getDraggableStyle = (
  draggableStyle: DraggingStyle | NotDraggingStyle | undefined,
): React.CSSProperties => ({
  userSelect: "none",
  ...draggableStyle,
});

// Spoken form of the same thing, since the glyph is the only place some of these states are
// reported and a screen reader can't see a lightning bolt
const ACTIVITY_LABELS: { [k in FacilityActivityType]: string } = {
  BUILDING: "under construction",
  UPGRADING: "offline for an upgrade",
  PAUSED: "paused",
  IDLE: "idle",
  RUNNING: "running",
  CHARGING: "charging",
  DISCHARGING: "discharging",
};

// Display only: the row turns its water status red below 20%, rounded to a whole percent.
// Deliberately above LOW_RESERVOIR_FRACTION
// (HydroOutlook), which marks the point where output is already being held back and drives the
// "Nearly empty." forecast lead -- the row warns before that bites.
const RESERVOIR_WARNING_FRACTION = 0.2;

function FacilityListItem(props: FacilityListItemProps): React.JSX.Element {
  const {
    facility,
    game,
    onTogglePause,
    selected,
    storyOutputMultiplier,
    limitReason,
    hazardStatus,
    arriving: arrivalRequested,
    onArrivalShown,
  } = props;
  // Early walkthroughs hide reordering; keep the icon in their inspection target.
  const reorderDisabled = !!(
    game.inGame &&
    tutorialPresentation(getTutorialStep(game))?.hideUi?.includes(
      "facilityActions",
    )
  );
  const underConstruction = facility.yearsToBuildLeft > 0;
  // Names the company an acquired plant came from.
  const sellerName = assetSeller(
    acquisitionMarketFor(game),
    facility.startingAssetId,
  )?.name;
  const waitingForGrid = facility.yearsToBuildLeft === AWAITING_TILE_CONNECTION;
  const permanentlyShutdown = facilityPermanentlyShutdown(
    facility,
    game.date.minute,
  );
  const outputW = permanentlyShutdown ? 0 : facility.currentW;
  const installing = underConstruction
    ? undefined
    : upgradeInProgress(facility);
  const upgrading = !!installing && isUpgradingAt(facility, game.date.minute);
  const project = coalRepowerInProgress(facility);
  const repowering = upgrading && !!project;
  const renewing = upgrading && installing?.upgrade === "renewal";
  const partialUpgrade =
    upgrading && retrofitOutputMultiplier(facility, game.date.minute) > 0;
  const offlineForWork = underConstruction || (upgrading && !partialUpgrade);
  const storage = isStorage(facility) ? facility : undefined;
  const { updateCue } = useFleetMapCue();
  React.useEffect(
    () => () => {
      updateCue("pointer", facility.id, false);
      updateCue("focus", facility.id, false);
    },
    [facility.id, updateCue],
  );
  const disclosure = React.useRef<HTMLButtonElement>(null);
  const repowerProgressId = React.useId();
  const wasBuilding = React.useRef(underConstruction);
  const [arriving, setArriving] = React.useState(arrivalRequested);
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    if (arrivalRequested) {
      setArriving(true);
      onArrivalShown?.(facility.id);
    }
  }, [arrivalRequested, onArrivalShown, facility.id]);
  React.useEffect(() => {
    if (!arriving) return;
    // Also consume the cue when reduced motion prevents animationend from firing.
    const timer = window.setTimeout(() => setArriving(false), 240);
    return () => window.clearTimeout(timer);
  }, [arriving]);
  React.useEffect(() => {
    if (wasBuilding.current && !underConstruction) {
      setReady(true);
    }
    wasBuilding.current = underConstruction;
  }, [underConstruction]);
  React.useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => setReady(false), 2400);
    return () => window.clearTimeout(timer);
  }, [ready]);

  let activity: FacilityActivityType = "RUNNING";
  if (underConstruction) {
    activity = "BUILDING";
  } else if (upgrading && !repowering) {
    activity = "UPGRADING";
  } else if (facility.paused) {
    activity = "PAUSED";
  } else if (storage) {
    // Use the same dispatch reading as the flow bar. Render-to-render energy deltas
    // disappear on selection and cannot describe an already-running battery on mount.
    // Past the full charge level the meter reads 100%, so a trickle of charging would print
    // "100% · charging"; report idle instead.
    activity =
      facility.currentW < 0 && !storageIsFull(storage, game.date.minute)
        ? "CHARGING"
        : facility.currentW > 0
          ? "DISCHARGING"
          : "IDLE";
  } else if (facility.currentW <= 0) {
    activity = "IDLE";
  }

  const fuel = facility.fuel;
  const capacityFraction = facilityStoredFraction(facility, game.date.minute);
  // Signed: storage sets a negative currentW while it charges, which used to scaleX the row
  // bar backwards off its own left edge and read as an idle battery.
  const effectivePeakW = facilityRatedW(facility, game.date.minute);
  const outputFraction =
    effectivePeakW > 0
      ? Math.max(-1, Math.min(1, outputW / effectivePeakW))
      : 0;
  // The row's second line has to stay one line on a 360px phone, so it leads with the reading
  // and the state and leaves anything else to a trailing detail that truncates first. Rated
  // storage power and the reservoir's absolute size are both in the opened details.
  const upgradeWork = facilityUpgradeWork(facility, game.date.minute);
  const progress = underConstruction
    ? (constructionFraction(facility) ?? 0)
    : upgradeWork?.progress;
  const builtFraction = progress ?? 1;
  const unit = getSummaryWattUnit(effectivePeakW);
  const limitedW = effectivePeakW * storyOutputMultiplier;
  const digits =
    storyOutputMultiplier < 1 &&
    formatSummaryWatts(effectivePeakW) === formatSummaryWatts(limitedW)
      ? 3
      : 2;
  // Show the worn rating before applying any temporary event limit.
  const outputReading =
    storyOutputMultiplier < 1 ? (
      <>
        {formatWattsOfPeak(outputW, effectivePeakW).split("/")[0]}/
        <s>
          {formatWattsInUnit(effectivePeakW, unit, 3, digits).replace(
            /[^0-9.,]/g,
            "",
          )}
        </s>{" "}
        {formatWattsInUnit(limitedW, unit, 3, digits)}
      </>
    ) : (
      formatWattsOfPeak(outputW, effectivePeakW)
    );
  const repowerPercent = Math.floor(builtFraction * 100);
  const activityLabel = waitingForGrid
    ? "waiting for grid connection"
    : renewing
      ? facility.paused
        ? "retrofitting, operation paused"
        : "retrofitting, 50% of normal capacity available"
      : repowering
        ? `construction of ${COAL_REPOWER_OPTIONS[project.upgrade].name}, ${repowerPercent}% complete`
        : partialUpgrade
          ? "installing winterization, 90% capacity available"
          : undefined;
  let reading: React.ReactNode = "";
  let detail: React.ReactNode = null;
  if (waitingForGrid) {
    reading = "Waiting for grid connection";
  } else if (underConstruction) {
    ({ reading, detail } = constructionStatus(
      builtFraction,
      facility.yearsToBuildLeft,
    ));
  } else if (upgrading) {
    const daysLeft = upgradeDaysLeft(installing!, game.date.minute);
    reading = partialUpgrade
      ? outputReading
      : `Upgrading ${Math.round(builtFraction * 100)}%`;
    detail = (
      <>
        <span
          className={
            renewing
              ? "facilityStatusLong facilityStatusRenewal"
              : "facilityStatusLong"
          }
        >
          {repowering
            ? `Repowering ${repowerPercent}%`
            : renewing
              ? facility.paused
                ? "Retrofitting · paused"
                : "Retrofitting · 50% capacity"
              : partialUpgrade
                ? `Winterizing ${Math.round(builtFraction * 100)}% · 90% capacity available`
                : resilienceName(installing!.upgrade)}
          , {formatDays(daysLeft)} left
        </span>
        <span className="facilityStatusShort">
          {repowering
            ? `Repowering ${repowerPercent}%`
            : renewing
              ? `${facility.paused ? "Paused" : "Retrofit"} · ${daysLeft}d`
              : `${daysLeft}d left`}
        </span>
      </>
    );
  } else if (facility.peakWh) {
    reading = `${formatWattHoursOfPeak(facility.currentWh, usableStorageWh(facility, game.date.minute))} stored`;
  } else {
    reading = outputReading;
    // A reservoir row's percentage would read as how full it is, which its gauge already shows.
    if (!(fuel === "Hydro" && facility.reservoirCapacityWh))
      reading = (
        <>
          {reading} · {Math.round(Math.abs(outputFraction) * 100)}%
        </>
      );
    if (fuel === "Hydro" && facility.reservoirCapacityWh) {
      // Last-tick water balance stays meaningful on mount and selection. Paused turbines can
      // retain ramping currentW internally, so exclude their output from the water balance.
      const generatedWh = facility.paused
        ? 0
        : (facility.currentW / TICKS_PER_HOUR) * GAME_TO_REAL_YEARS;
      const changeWh = Math.round(
        (facility.hydroLastInflowWh || 0) -
          (facility.hydroLastSpillWh || 0) -
          (facility.hydroLastBypassWh || 0) -
          generatedWh,
      );
      const waterStatus =
        changeWh > 0
          ? "filling"
          : changeWh < 0
            ? "draining"
            : facility.hydroLastSpillWh
              ? "spilling"
              : "";
      const low =
        Math.round(capacityFraction! * 100) < RESERVOIR_WARNING_FRACTION * 100;
      detail = waterStatus ? (
        <span className={low ? "facilityStatusLow" : undefined}>
          {waterStatus}
          {low && <span className="srOnly"> low</span>}
        </span>
      ) : null;
    }
  }
  if (facility.expansionInProgress) {
    detail = (
      <>
        {detail}
        {detail && " · "}
        Upgrading
        {upgradeWork
          ? ` ${Math.round(upgradeWork.progress * 100)}%`
          : ""} ·{" "}
        {formatBuildMonths(facility.expansionInProgress.yearsToBuildLeft)} left
      </>
    );
  }
  // Output communicates normal operation; keep explicit labels for other states.
  const status =
    offlineForWork ||
    (partialUpgrade && !repowering) ||
    activity === "RUNNING" ? (
      reading
    ) : typeof reading === "string" ? (
      `${reading} · ${ACTIVITY_LABELS[activity]}`
    ) : (
      <>
        {reading} · {ACTIVITY_LABELS[activity]}
      </>
    );

  const icon = (
    <FacilityRowIcon
      minute={game.date.minute}
      facility={facility}
      activity={activity}
      activityLabel={activityLabel ?? ACTIVITY_LABELS[activity]}
      dimmed={offlineForWork}
    />
  );

  return (
    <RemovableDraggable
      animate={props.animate}
      in={props.in}
      onExited={props.onExited}
      draggableId={"f" + facility.id}
      index={props.spotInList}
      isDragDisabled={reorderDisabled}
    >
      {(provided, snapshot) => (
        <div
          ref={provided.innerRef}
          {...provided.draggableProps}
          role="listitem"
          className={`facilityRow${selected ? " selected" : ""}${props.bulkSelected ? " bulkSelected" : ""}${snapshot.isDragging ? " dragging" : ""}`}
          onContextMenu={(event) => props.onContextMenu(facility.id, event)}
          data-facility-id={facility.id}
          data-fuel={fuel}
          data-facility={facility.name}
          style={getDraggableStyle(provided.draggableProps?.style)}
          onMouseEnter={() => updateCue("pointer", facility.id, true)}
          onMouseLeave={() => updateCue("pointer", facility.id, false)}
          onFocus={(event) => {
            const previous = event.relatedTarget;
            if (
              previous instanceof Node &&
              event.currentTarget.contains(previous)
            )
              return;
            updateCue("focus", facility.id, true);
          }}
          onBlur={(event) => {
            const next = event.relatedTarget;
            if (next instanceof Node && event.currentTarget.contains(next))
              return;
            updateCue("focus", facility.id, false);
          }}
        >
          <div
            className={`facilityRowHeader${arriving ? " facilityArrival" : ""}${ready ? " facilityReady" : ""}`}
            data-storage={!!storage || undefined}
            onAnimationEnd={(event) => {
              if (event.animationName === "facilityArrival") setArriving(false);
            }}
          >
            {/* Behind the whole row, grip included, so the fill reads edge to edge. Tinted by
            fuel so the list reads as the same dispatch stack the supply-by-fuel chart draws, and
            transitioned in CSS so ramping is visible as movement */}
            {!offlineForWork && <FlowBar fraction={outputFraction} />}
            {!reorderDisabled && (
              <button
                type="button"
                {...provided.dragHandleProps}
                className="facilityDragHandle"
                aria-label={"Reorder " + facility.name}
                data-themed-tooltip="Drag to reorder"
                onClick={(event) => {
                  if (event.shiftKey || event.ctrlKey || event.metaKey)
                    props.onRowClick(facility.id, event);
                }}
              >
                <DragHandleGlyph aria-hidden />
                {icon}
                {snapshot.isDragging &&
                  props.bulkSelected &&
                  props.selectionCount > 1 && (
                    <span className="facilityDragCount">
                      {props.selectionCount} facilities
                    </span>
                  )}
              </button>
            )}
            <button
              type="button"
              ref={disclosure}
              className="facilityDisclosure"
              aria-describedby={repowering ? repowerProgressId : undefined}
              aria-label={
                `Inspect ${facility.name}` +
                (sellerName ? `, ${sellerName}` : "") +
                (hazardStatus && !underConstruction
                  ? `, ${hazardStatusText(hazardStatus).spoken}`
                  : "") +
                (storage || waitingForGrid ? `, ${status}` : "") +
                (facility.expansionInProgress
                  ? `, capacity upgrading${upgradeWork ? `, ${Math.round(upgradeWork.progress * 100)}% complete` : ""}, ${formatBuildMonths(facility.expansionInProgress.yearsToBuildLeft, "long")} left`
                  : "")
              }
              aria-expanded={selected}
              aria-pressed={props.bulkSelected}
              onClick={(event) => props.onRowClick(facility.id, event)}
            >
              <ListItem className="facility" component="span">
                {reorderDisabled && icon}
                <FacilityRowText
                  name={
                    <>
                      <span className="facilityName">{facility.name}</span>
                      {sellerName && (
                        <span className="facilityTerritoryLabel">
                          {sellerName}
                        </span>
                      )}
                      {ready && (
                        <span className="facilityReadyLabel">Ready</span>
                      )}
                      {storyOutputMultiplier < 1 && (
                        <Tooltip
                          title={limitReason}
                          placement="top"
                          describeChild
                        >
                          <Chip
                            className="storyDerateBadge"
                            color="warning"
                            size="small"
                            label={`${Math.round(storyOutputMultiplier * 100)}% limit`}
                            aria-label={`Temporarily limited to ${Math.round(storyOutputMultiplier * 100)}% of current maximum`}
                          />
                        </Tooltip>
                      )}
                    </>
                  }
                  lead={
                    hazardStatus && !underConstruction ? (
                      <HazardStatusLead status={hazardStatus} />
                    ) : undefined
                  }
                  status={status}
                  detail={detail}
                  progress={
                    progress !== undefined
                      ? {
                          builtFraction: progress,
                          paused: game.speed === "PAUSED",
                        }
                      : undefined
                  }
                />
                <ChevronDownGlyph className="facilityChevron" aria-hidden />
              </ListItem>
            </button>
            {props.tutorialPauseAvailable && (
              <Button
                type="button"
                variant="outlined"
                aria-label={`${facility.paused ? "Resume" : "Pause"} ${facility.name}`}
                onClick={() => onTogglePause(facility.id)}
                sx={{
                  alignSelf: "center",
                  flexShrink: 0,
                  minHeight: 44,
                  mr: 1,
                }}
              >
                {facility.paused ? "Resume" : "Pause"}
              </Button>
            )}
            {repowering && (
              <span id={repowerProgressId} className="srOnly">
                {activityLabel}
              </span>
            )}
          </div>
          {selected && (
            <ExpandedFacilityDetails
              facility={facility}
              game={game}
              onSell={props.onSell}
              onTogglePause={onTogglePause}
              onRenew={props.onRenew}
              onRetrofit={props.onRetrofit}
              onExpand={props.onExpand}
              onCancelExpansion={props.onCancelExpansion}
              onCancelRetrofit={
                props.onCancelRetrofit &&
                ((id) => {
                  props.onCancelRetrofit?.(id);
                  // The cancel button leaves with its project; the row stays.
                  disclosure.current?.focus();
                })
              }
            />
          )}
        </div>
      )}
    </RemovableDraggable>
  );
}

const FLEET_CHART_HEIGHT = 170;

// Always drawn rather than behind a phone-only disclosure: on a phone the chart scrolls away
// with the rest of the pane (see .facilitiesBody), the way Insights does
function FacilitySupplyChart({
  game,
  anchor,
}: {
  game: GameType;
  anchor: React.RefObject<HTMLDivElement>;
}) {
  const fuelOrder = getDispatchOrderedFuels(game.facilities);
  const scale = React.useSyncExternalStore(
    subscribeInterfaceScale,
    getInterfaceScale,
    () => 1,
  );
  // Split-screen reserves part of the chart's space for the rest of each fleet.
  const height = Math.round(
    FLEET_CHART_HEIGHT * scale * (window.electrifyCouch ? 0.8 : 1),
  );
  // A portrait tablet's sheet starts where this block ends.
  React.useLayoutEffect(() => {
    const element = anchor.current;
    const stage = element?.closest(".gameStage");
    if (!element || !stage) return;
    const publish = () => {
      const bottom =
        element.getBoundingClientRect().bottom -
        stage.getBoundingClientRect().top;
      document.documentElement.style.setProperty(
        "--game-chart-block",
        `${Math.round(bottom)}px`,
      );
    };
    publish();
    // The chart mounts after this block, so its height arrives a frame later.
    const observer = new ResizeObserver(publish);
    observer.observe(element);
    return () => observer.disconnect();
  }, [anchor]);
  return (
    <div
      ref={anchor}
      tabIndex={-1}
      className="operatingEvidence facilitySupplyChart"
      aria-label="Supply and demand"
    >
      <ChartSupplyDemand
        height={height}
        exactHeight
        timeline={game.timeline}
        fuelOrder={fuelOrder}
        currentMinute={game.date.minute}
        speed={game.speed}
        location={game.location}
        legend
        hideWind={isFirstTutorialGame(game)}
        highlightSurplus={game.scenarioId === 0 && game.tutorialStep >= 0}
        startingYear={game.startingYear}
        tooltipBelow
      />
    </div>
  );
}

export interface StateProps {
  tutorialPauseFacilityAssetId?: string;
  arrivingFacilityId?: number;
  evidenceRequest?: EvidenceRequestType;
  facilityDragActive?: boolean;
  game: GameType;
  // The row the player has open, from the UI slice rather than this component's own state:
  // Insights reads it too, and building a facility unmounts this pane
  selectedFacilityId: number | null;
}

export interface DispatchProps extends FacilityCapacityUpgradeActions {
  onArrivalShown?: (id: number) => void;
  onEvidenceReady?: (
    request: EvidenceRequestType,
    element: HTMLElement | null,
  ) => void;
  onSell: (id: FacilityOperatingType["id"]) => void;
  onTogglePause: (id: FacilityOperatingType["id"]) => void;
  onReprioritize: (spotInList: number, delta: number) => void;
  onRenew?: (payload: RenewFacilityAction) => void;
  onRetrofit?: (payload: RetrofitFacilityAction) => void;
  onCancelRetrofit?: (id: FacilityOperatingType["id"]) => void;
  onFacilityDragStart: (speed: GameType["speed"]) => void;
  onFacilityDragEnd: (
    sourceIndex: number,
    destinationIndex: number | null,
    resumeSpeed: GameType["speed"],
  ) => void;
  onAgreementDragEnd: (
    move: ReprioritizePowerAgreementAction | null,
    resumeSpeed: GameType["speed"],
  ) => void;
  onSelect: (id: FacilityOperatingType["id"] | null) => void;
  onStorageBuild: () => void;
  onTransmissionBuild: (corridorId: string, financed: boolean) => void;
  onTransmissionCancel?: (id: number) => void;
  onTransmissionPause?: (id: number) => void;

  onUtilityAcquire?: (
    payload: AcquireUtilityAction,
  ) => boolean | Promise<boolean>;
  onBuyingRule: (rule: BuyingRuleType) => void;
  onSellingRule: (rule: SellingRuleType) => void;
}

export interface Props extends StateProps, DispatchProps {
  paneId?: string;
  territoryView?: MapWorkspaceView;
  agreementPeer?: string;
  onTerritoryView?: (view: MapWorkspaceView, peer?: string) => void;
}

interface SelectionState {
  ids: number[];
  anchor: number | null;
  menu: FacilityMenuTarget | null;
  groupDragging: boolean;
  selectionMode: boolean;
  selectedIntertie: Pick<
    TransmissionLineOperatingType,
    "id" | "corridorId"
  > | null;
}

export default class Facilities extends React.Component<Props, SelectionState> {
  public state: SelectionState = {
    ids: [],
    anchor: null,
    menu: null,
    groupDragging: false,
    selectionMode: false,
    selectedIntertie: null,
  };
  private draggedIds: number[] = [];
  private removedFacilityIds = new Set<number>();

  private sellFacility = (id: number) => {
    this.removedFacilityIds.add(id);
    this.props.onSell(id);
  };

  private animateRemovedFacility = (
    child: React.ReactElement<FacilityListItemProps>,
  ) =>
    React.cloneElement(child, {
      animate: this.removedFacilityIds.has(child.props.facility.id),
    });
  private removingLastIntertie = false;

  private cancelFleetIntertie = (id: number) => {
    const lines = this.props.game.transmission?.lines;
    this.removingLastIntertie = lines?.length === 1 && lines[0].id === id;
    this.props.onTransmissionCancel?.(id);
  };

  private selectionFocus: HTMLButtonElement | null = null;
  private menuFocus: HTMLButtonElement | null = null;

  // One query list tracks whether this device supports mouse selection.
  private finePointer: MediaQueryList | null = null;

  private mouseEnabled = () =>
    (this.finePointer ??= window.matchMedia("(any-pointer: fine)")).matches &&
    !(
      this.props.game.inGame &&
      tutorialPresentation(getTutorialStep(this.props.game))?.hideUi?.includes(
        "facilityActions",
      )
    );

  private onRowClick = (id: number, event: React.MouseEvent) => {
    if (!this.mouseEnabled()) {
      this.props.onSelect(this.props.selectedFacilityId === id ? null : id);
      return;
    }
    const ids = this.props.game.facilities.map((f) => f.id);
    const current = this.state.ids.filter((selected) => ids.includes(selected));
    if (event.shiftKey) {
      const candidate = this.state.anchor ?? this.props.selectedFacilityId;
      const anchor =
        candidate !== null && ids.includes(candidate) ? candidate : id;
      const from = ids.indexOf(anchor);
      const to = ids.indexOf(id);
      const range = ids.slice(Math.min(from, to), Math.max(from, to) + 1);
      this.setState({
        ids:
          event.ctrlKey || event.metaKey
            ? [...new Set([...current, ...range])]
            : range,
        anchor,
        selectionMode: true,
      });
      this.props.onSelect(null);
    } else if (event.ctrlKey || event.metaKey) {
      this.setState({
        ids: current.includes(id)
          ? current.filter((selected) => selected !== id)
          : [...current, id],
        anchor: id,
        selectionMode: true,
      });
      this.props.onSelect(null);
    } else {
      if (!this.selectionModeActive()) this.setState({ ids: [id], anchor: id });
      this.props.onSelect(this.props.selectedFacilityId === id ? null : id);
    }
  };

  private onContextMenu = (id: number, event: React.MouseEvent) => {
    if (!this.mouseEnabled()) return;
    event.preventDefault();
    event.stopPropagation();
    // macOS emits contextmenu with button 0 for Ctrl-click, with no click afterward.
    if (event.ctrlKey && event.button === 0) {
      this.onRowClick(id, event);
      return;
    }
    const button = event.currentTarget.querySelector<HTMLButtonElement>(
      ".facilityDisclosure",
    );
    this.menuFocus = button;
    button?.focus();
    const bounds = button?.getBoundingClientRect();
    const ids = this.state.ids.includes(id) ? this.state.ids : [id];
    this.setState({
      ids,
      anchor: this.state.ids.includes(id) ? this.state.anchor : id,
      menu: {
        ids,
        top: event.clientY || bounds?.top || 0,
        left: event.clientX || bounds?.left || 0,
      },
    });
  };

  private closeMenu = () => this.setState({ menu: null });

  private openActions = (event: React.MouseEvent<HTMLButtonElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    this.menuFocus =
      this.scrollBody.current?.querySelector<HTMLButtonElement>(
        ".bulkSelected .facilityDisclosure",
      ) ?? null;
    this.setState({
      menu: {
        ids: this.props.game.facilities
          .filter((facility) => this.state.ids.includes(facility.id))
          .map((facility) => facility.id),
        top: bounds.bottom,
        left: bounds.left,
      },
    });
  };

  private liveSelectionCount = (ids = new Set(this.state.ids)) =>
    ids.size
      ? this.props.game.facilities.reduce(
          (count, facility) => (ids.has(facility.id) ? count + 1 : count),
          0,
        )
      : 0;

  // Empty selections remain editable until explicitly cleared. Stale IDs from
  // departed facilities must still leave Escape to the active screen.
  private selectionModeActive = (count?: number) =>
    this.state.selectionMode &&
    (!this.state.ids.length || (count ?? this.liveSelectionCount()) > 0);

  private modalOpen = () =>
    !!document.querySelector(
      '.MuiModal-root:not(.MuiModal-hidden), [data-manual-help="true"], [data-data-center-guide="true"]',
    );

  private onGlobalSelectionKeyDown = (event: KeyboardEvent) =>
    this.onSelectionKeyDown(event, true);

  private onSelectionKeyDown = (
    event: KeyboardEvent | React.KeyboardEvent,
    multiOnly = false,
  ) => {
    if (
      event.key === "Escape" &&
      !event.defaultPrevented &&
      !this.dragging &&
      !this.scrollBody.current?.closest(
        '[inert], [data-map-window-front="false"]',
      ) &&
      (this.liveSelectionCount() > (multiOnly ? 1 : 0) ||
        this.selectionModeActive())
    ) {
      const ownsEscape = !!this.state.menu || !this.modalOpen();
      this.clearSelection();
      // Clearing our actions menu dismisses it in capture. Its Escape must not
      // fall through to the Fleet window once the menu leaves the DOM.
      // An independent modal still handles its own dismissal.
      if (ownsEscape) event.preventDefault();
    }
  };

  private clearSelection = () => {
    this.clearBulkSelection();
    this.props.onSelect(null);
  };

  private clearBulkSelection = () => {
    const active = document.activeElement;
    const focus =
      active
        ?.closest(".facilityRow")
        ?.querySelector<HTMLButtonElement>(".facilityDisclosure") ??
      (this.state.menu ? this.menuFocus : null) ??
      (active?.closest(".facilitySelectionBar")
        ? this.scrollBody.current?.querySelector<HTMLButtonElement>(
            ".facilityDisclosure",
          )
        : null);
    const menuOpen = !!this.state.menu;
    // The menu's focus trap must finish exiting before a removed toolbar trigger can be
    // replaced with a row target. Otherwise it immediately pulls focus back into the menu.
    if (menuOpen) this.selectionFocus = focus ?? null;
    this.setState(
      {
        ids: [],
        anchor: null,
        menu: null,
        selectionMode: false,
      },
      () => {
        if (!menuOpen) focus?.focus();
      },
    );
  };

  private restoreSelectionFocus = () => {
    if (this.selectionFocus?.isConnected) this.selectionFocus.focus();
    this.selectionFocus = null;
  };
  constructor(props: Props) {
    super(props);
    this.onBeforeDragStart = this.onBeforeDragStart.bind(this);
    this.onDragEnd = this.onDragEnd.bind(this);
  }

  private throttle = new TickThrottle();
  private scrollBody: React.MutableRefObject<HTMLDivElement | null> = {
    current: null,
  };
  private fleetList = React.createRef<HTMLDivElement>();
  private tradeBody = React.createRef<HTMLDivElement>();

  // Native wheel movement can be abandoned while the live fleet repaints. Apply its delta
  // directly to the current scroll region so ticking never interrupts the gesture.
  private onWheel = (event: WheelEvent) => {
    if (
      event.defaultPrevented ||
      !event.cancelable ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !event.deltaY
    )
      return;
    let node = event.target instanceof Element ? event.target : null;
    while (node) {
      if (
        node instanceof HTMLElement &&
        /(auto|scroll)/.test(getComputedStyle(node).overflowY)
      ) {
        const maximum = node.scrollHeight - node.clientHeight;
        if (maximum > 0) {
          const lineHeight =
            parseFloat(getComputedStyle(node).lineHeight) || 16;
          const unit =
            event.deltaMode === WheelEvent.DOM_DELTA_LINE
              ? lineHeight
              : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
                ? node.clientHeight
                : 1;
          const next = Math.max(
            0,
            Math.min(maximum, node.scrollTop + event.deltaY * unit),
          );
          if (next !== node.scrollTop) {
            event.preventDefault();
            node.scrollTop = next;
          }
          // Leave unconsumed gestures to the browser, including scroll chaining at an edge.
          return;
        }
      }
      node = node.parentElement;
    }
  };

  private setScrollBody = (node: HTMLDivElement | null) => {
    this.scrollBody.current?.removeEventListener("wheel", this.onWheel, true);
    this.scrollBody.current = node;
    // React's passive wheel listener cannot cancel the native delta after we consume it.
    node?.addEventListener("wheel", this.onWheel, {
      capture: true,
      passive: false,
    });
  };

  // The drag library already animates every row while a reorder is active. Letting the 10ms
  // FAST clock replace the whole list underneath it adds a second stream of layout work and can
  // make the pointer fall seconds behind. The drag callbacks briefly suspend that clock too;
  // this guard keeps an already-queued tick from replacing the rows before it stops.
  private dragging = false;
  private speedBeforeDrag: GameType["speed"] = "PAUSED";

  // Keep 1x presentation unchanged, but cap FAST's 100 simulation ticks/sec to 25 visual
  // refreshes/sec. Intermediate simulation ticks still run; the pane simply presents the newest.
  public shouldComponentUpdate(
    nextProps: Props,
    nextState: Readonly<SelectionState>,
  ) {
    if (nextState !== this.state) return true;
    if (this.dragging) {
      return false;
    }
    // Opening a row is something the player just did, not something the clock did, so it
    // goes through whatever the throttle is up to - otherwise the row waits for the next
    // unskipped frame, and at FAST that reads as a click that missed
    if (
      nextProps.game.speed !== this.props.game.speed ||
      nextProps.game.transmission?.agreementDispatchOrder !==
        this.props.game.transmission?.agreementDispatchOrder ||
      nextProps.evidenceRequest !== this.props.evidenceRequest ||
      nextProps.territoryView !== this.props.territoryView ||
      nextProps.agreementPeer !== this.props.agreementPeer ||
      nextProps.game.multiplayer?.territorial?.claims.length !==
        this.props.game.multiplayer?.territorial?.claims.length ||
      nextProps.arrivingFacilityId !== this.props.arrivingFacilityId ||
      nextProps.facilityDragActive !== this.props.facilityDragActive ||
      (nextProps.game.speed !== "FAST" && nextProps.game.speed !== "ULTRA") ||
      nextProps.selectedFacilityId !== this.props.selectedFacilityId ||
      nextProps.game.facilities.length !== this.props.game.facilities.length ||
      nextProps.game.facilities.some(
        (facility, index) =>
          facility.id !== this.props.game.facilities[index].id,
      )
    ) {
      return true;
    }
    return this.throttle.due(nextProps.game.date.minute, 4);
  }

  // A cancelled line number can be reused. Keep selection through status changes
  // and refused commands, but never across removal or a different corridor.
  public static getDerivedStateFromProps(
    props: Props,
    { selectedIntertie }: SelectionState,
  ): Partial<SelectionState> | null {
    if (
      selectedIntertie &&
      !props.game.transmission?.lines.some(
        (line) =>
          line.id === selectedIntertie.id &&
          line.corridorId === selectedIntertie.corridorId,
      )
    )
      return { selectedIntertie: null };
    return null;
  }

  public getSnapshotBeforeUpdate(previous: Props, state: SelectionState) {
    const selected = state.selectedIntertie;
    if (
      previous.territoryView !== "AGREEMENTS" ||
      this.props.territoryView !== "AGREEMENTS" ||
      !selected ||
      this.props.game.transmission?.lines.some(
        (line) =>
          line.id === selected.id && line.corridorId === selected.corridorId,
      )
    )
      return null;
    // The confirmation is portalled. Never take focus from another dialog or row.
    const active = document.activeElement;
    if (!active?.matches(":focus-visible")) return null;
    const row = this.tradeBody.current?.querySelector(
      ".transmissionLine.selected",
    );
    const confirmation = active
      .closest('[role="dialog"]')
      ?.querySelector(`[data-cancel-intertie="${selected.id}"]`);
    return row?.contains(active) || confirmation ? selected.corridorId : null;
  }

  public componentDidUpdate(
    previous: Props,
    _state: SelectionState,
    removedCorridor: string | null,
  ) {
    // A departing row can still be mounted, but inert, during the exit animation.
    if (
      removedCorridor &&
      (document.activeElement === document.body ||
        document.activeElement?.closest("[inert]"))
    ) {
      const pane = this.tradeBody.current;
      const inspect = pane?.querySelector<HTMLButtonElement>(
        ".transmissionLine:not([inert] *) .facilityDisclosure:enabled",
      );
      const projects = pane?.querySelector(".availableInterties");
      const card = projects?.querySelector(
        `[data-corridor-id="${CSS.escape(removedCorridor)}"]`,
      );
      (
        inspect ??
        (card ?? projects)?.querySelector<HTMLButtonElement>(
          "button:enabled[aria-expanded]",
        )
      )?.focus();
    }
    if (
      this.props.selectedFacilityId !== previous.selectedFacilityId &&
      this.props.selectedFacilityId !== null &&
      (this.props.territoryView === "FACILITIES" ||
        (this.props.territoryView === undefined &&
          (hasUtilityMarket(this.props.game) ||
            !!this.props.game.multiplayer?.territorial)))
    )
      this.props.onTerritoryView?.("FLEET");
    this.resolveEvidence();
    this.throttle.rendered(this.props.game.date.minute);
  }

  public componentDidMount() {
    this.resolveEvidence();
    document.addEventListener("keydown", this.onGlobalSelectionKeyDown, true);
  }

  public componentWillUnmount() {
    document.removeEventListener(
      "keydown",
      this.onGlobalSelectionKeyDown,
      true,
    );
  }

  private evidenceAnchor = React.createRef<HTMLDivElement>();
  private intertiesAnchor = React.createRef<HTMLElement>();

  private resolveEvidence() {
    const request = this.props.evidenceRequest;
    if (!request || this.dragging || this.props.facilityDragActive) return;
    if (
      this.props.territoryView
        ? this.props.territoryView !== "FLEET"
        : hasUtilityMarket(this.props.game) ||
          !!this.props.game.multiplayer?.territorial
    )
      return;
    if (request.target === "interties") {
      this.props.onEvidenceReady?.(request, this.intertiesAnchor.current);
      return;
    }
    if (
      request.target !== "supply-demand" &&
      !(
        typeof request.target === "object" &&
        request.target.card === "FACILITIES" &&
        request.target.view !== "BUILD_GENERATORS"
      )
    )
      return;
    this.props.onEvidenceReady?.(request, this.evidenceAnchor.current);
  }

  public onBeforeDragStart(start?: DragStart) {
    const id = start?.draggableId.startsWith("f")
      ? Number(start.draggableId.slice(1))
      : undefined;
    this.draggedIds =
      id !== undefined && this.mouseEnabled() && this.state.ids.includes(id)
        ? [...this.state.ids]
        : [];
    this.setState({ groupDragging: this.draggedIds.length > 1 });
    this.startDispatchDrag();
  }

  private collapseExpandedDetails = () => {
    if (this.props.selectedFacilityId !== null) this.props.onSelect(null);
    if (this.state.selectedIntertie !== null) this.selectIntertie(null);
  };

  private dragSensors = fleetDragSensors(this.collapseExpandedDetails);

  private collapseBeforeFacilityDragCapture = ({
    draggableId,
    mode,
  }: BeforeCapture) => {
    if (
      mode === "FLUID" &&
      draggableId === `f${this.props.selectedFacilityId}`
    ) {
      // Measure a compact source. Keep other details open so collapsing them
      // cannot shift a different row during this lift or the next one.
      this.props.onSelect(null);
    }
  };

  private selectIntertie = (id: number | null) => {
    const line = this.props.game.transmission?.lines.find(
      (item) => item.id === id,
    );
    this.setState({
      selectedIntertie: line
        ? { id: line.id, corridorId: line.corridorId }
        : null,
    });
  };

  private startDispatchDrag = () => {
    this.dragging = true;
    this.speedBeforeDrag = this.props.game.speed;
    this.props.onFacilityDragStart(this.speedBeforeDrag);
  };

  public onDragEnd(result: DropResult) {
    this.dragging = false;
    this.setState({ groupDragging: false });
    if (
      result.reason === "CANCEL" &&
      (this.liveSelectionCount() > 1 || this.selectionModeActive())
    )
      this.clearBulkSelection();
    const bulk = this.draggedIds.length > 1;
    if (bulk && result.destination) {
      for (const move of facilityGroupMoves(
        this.props.game.facilities.map((f) => f.id),
        this.draggedIds,
        result.source.index,
        result.destination.index,
      )) {
        this.props.onReprioritize(move.spotInList, move.delta);
      }
    }
    this.draggedIds = [];
    this.props.onFacilityDragEnd(
      result.source.index,
      bulk ? null : (result.destination?.index ?? null),
      this.speedBeforeDrag,
    );
  }

  private finishAgreementDrag = (
    move: ReprioritizePowerAgreementAction | null,
  ) => {
    this.dragging = false;
    this.props.onAgreementDragEnd(move, this.speedBeforeDrag);
  };

  public render() {
    const {
      game,
      onTogglePause,
      onTransmissionBuild,

      onBuyingRule,
      onSellingRule,
      selectedFacilityId,
    } = this.props;
    const selectionEnabled = this.mouseEnabled();
    const facilitiesCount = game.facilities.length;
    const utilityMarket = hasUtilityMarket(game);
    const powerContracts = !!agreementMarketFor(game);
    const showInterties = !legacyAgreementMarketFor(game);
    const territorial = !!game.multiplayer?.territorial;
    const territoryView =
      this.props.territoryView ??
      (territorial || utilityMarket ? "FACILITIES" : "FLEET");
    const showFleet = territoryView === "FLEET";
    const selectedIds = new Set(this.state.ids);
    const selectionCount = showFleet ? this.liveSelectionCount(selectedIds) : 0;
    const selectionMode = this.selectionModeActive(selectionCount);
    // The host refuses work that takes months until a starting grid's clock runs.
    const buildingStartingGrid = !!game.multiplayer?.buildingStartingGrid;
    const onRetrofit = buildingStartingGrid ? undefined : this.props.onRetrofit;
    const onExpand = buildingStartingGrid ? undefined : this.props.onExpand;
    const facilityActions = {
      onSell: this.sellFacility,
      onTogglePause,
      onRetrofit,
      onRenew: this.props.onRenew,
      onExpand,
      onCancelExpansion: this.props.onCancelExpansion,
      onCancelRetrofit: this.props.onCancelRetrofit,
    };
    const intertiesAvailable =
      !territorial &&
      !!(
        game.transmission &&
        (game.multiplayer || corridorsForLocation(game.location).length)
      );
    const interties = showInterties &&
      intertiesAvailable &&
      !!game.transmission?.lines.length && (
        <TransmissionPanel
          game={game}
          territoryView={territoryView}
          showAgreements={
            !showFleet && powerContracts && !!game.regionalContracts
          }
          lineSelection={{
            id: this.state.selectedIntertie?.id ?? null,
            onChange: this.selectIntertie,
          }}
          onBuild={onTransmissionBuild}
          onCancel={
            showFleet && this.props.onTransmissionCancel
              ? this.cancelFleetIntertie
              : this.props.onTransmissionCancel
          }
          onPause={this.props.onTransmissionPause}
          onBuyingRule={onBuyingRule}
          onSellingRule={onSellingRule}
        />
      );
    const activeStoryEvents = showFleet
      ? game.worldEvents.active.filter(
          (event) =>
            game.date.minute >= event.startsMinute &&
            game.date.minute < event.endsMinute &&
            !isWeatherHazardEvent(event.definitionId),
        )
      : [];
    const storyEffects = activeStoryEvents.length
      ? combineStoryEffects(activeStoryEvents)
      : {};

    return (
      <GameCard
        className={showFleet ? "facilities" : undefined}
        id={this.props.paneId ?? "facilitiesPane"}
      >
        <>
          {territoryView === "FACILITIES" && (
            <div className="territoryWorkspace">
              <TerritoryNetwork
                game={game}
                onAcquire={this.props.onUtilityAcquire}
                onAgreements={(peer) =>
                  this.props.onTerritoryView?.("AGREEMENTS", peer)
                }
                facilityActions={facilityActions}
              />
            </div>
          )}
          {territorial && territoryView === "AGREEMENTS" && (
            <div className="scrollable territoryWorkspace" ref={this.tradeBody}>
              <TerritorialAgreements
                game={game}
                selectedPeer={this.props.agreementPeer}
                onBuyingRule={onBuyingRule}
                onSellingRule={onSellingRule}
              />
            </div>
          )}
          {!territorial && territoryView === "AGREEMENTS" && (
            <div className="scrollable territoryWorkspace" ref={this.tradeBody}>
              <div className="territoryAgreements">
                {interties}
                {showInterties && !intertiesAvailable && (
                  <Typography variant="body2" color="textSecondary">
                    Interties are unavailable for this grid.
                  </Typography>
                )}
                {powerContracts && <PowerAgreements game={game} />}
                {showInterties && intertiesAvailable && (
                  <TransmissionPanel
                    game={game}
                    projectsOnly
                    onBuild={onTransmissionBuild}

                    onBuyingRule={onBuyingRule}
                    onSellingRule={onSellingRule}
                  />
                )}
              </div>
            </div>
          )}
          {showFleet && (
            <div className="scrollable facilitiesBody" ref={this.setScrollBody}>
              {!this.props.tutorialPauseFacilityAssetId && (
                <FacilitySupplyChart game={game} anchor={this.evidenceAnchor} />
              )}
              {/* Each dispatch list has its own drop targets inside the Fleet scroller. */}
              <List
                dense
                component="div"
                className="scrollable unifiedFacilitiesList"
                ref={this.fleetList}
                data-group-dragging={this.state.groupDragging || undefined}
                onKeyDown={this.onSelectionKeyDown}
              >
                <Typography
                  component="div"
                  id="dispatch-order"
                  className={`facilitySectionLabel facilityDispatchHeader${selectionMode || selectionCount > 1 ? " facilityDispatchSelecting" : ""}`}
                  variant="subtitle2"
                >
                  <span className="facilitySectionTitle">Plants & storage</span>
                  {selectionEnabled && (selectionMode || selectionCount > 1) ? (
                    <div className="facilitySelectionBar">
                      <span role="status" aria-label="Facility selection">
                        {selectionCount}{" "}
                        {selectionCount === 1 ? "facility" : "facilities"}{" "}
                        selected
                      </span>
                      <div className="facilitySelectionActions">
                        <Button
                          size="small"
                          endIcon={<ChevronDownGlyph />}
                          aria-haspopup="menu"
                          aria-expanded={!!this.state.menu}
                          disabled={!selectionCount}
                          onClick={this.openActions}
                        >
                          Actions
                        </Button>
                        <Button
                          size="small"
                          aria-label="Clear selection"
                          onClick={this.clearSelection}
                        >
                          Clear
                          <span className="facilityClearFullLabel">
                            selection
                          </span>
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <span className="facilitySectionFlow">
                      {"Generating " +
                        formatSummaryWatts(currentGenerationW(game))}
                    </span>
                  )}
                </Typography>
                <DragDropContext
                  enableDefaultSensors={false}
                  sensors={this.dragSensors}
                  onBeforeCapture={this.collapseBeforeFacilityDragCapture}
                  onBeforeDragStart={this.onBeforeDragStart}
                  onDragEnd={this.onDragEnd}
                >
                  <Droppable droppableId="droppable">
                    {(provided) => (
                      <RemovableDragList
                        provided={provided}
                        label="Plants and storage"
                        childFactory={this.animateRemovedFacility}
                      >
                        {game.facilities.map(
                          (g: FacilityOperatingType, i: number) => (
                            <FacilityListItem
                              arriving={this.props.arrivingFacilityId === g.id}
                              onArrivalShown={this.props.onArrivalShown}
                              facility={g}
                              tutorialPauseAvailable={
                                !!g.startingAssetId &&
                                g.startingAssetId ===
                                  this.props.tutorialPauseFacilityAssetId
                              }
                              game={game}
                              key={g.id}
                              onSell={this.sellFacility}
                              onExited={() => {
                                this.removedFacilityIds.delete(g.id);
                              }}
                              onTogglePause={onTogglePause}
                              onRenew={this.props.onRenew}
                              onRetrofit={onRetrofit}
                              onExpand={onExpand}
                              onCancelExpansion={this.props.onCancelExpansion}
                              onCancelRetrofit={this.props.onCancelRetrofit}
                              onRowClick={this.onRowClick}
                              onContextMenu={this.onContextMenu}
                              bulkSelected={selectedIds.has(g.id)}
                              selectionCount={selectionCount}
                              selected={selectedFacilityId === g.id}
                              storyOutputMultiplier={storyOutputMultiplier(
                                g,
                                storyEffects,
                                game.date.minute,
                              )}
                              limitReason={(() => {
                                const reasons = activeStoryEvents
                                  .filter(
                                    (event) =>
                                      storyOutputMultiplier(
                                        g,
                                        event.effects,
                                        game.date.minute,
                                      ) < 1,
                                  )
                                  .map((event) => event.title || event.message)
                                  .filter(Boolean);
                                return reasons.length
                                  ? `Limited due to ${Array.from(new Set(reasons)).join("; ")}`
                                  : "Limited by an active event";
                              })()}
                              hazardStatus={facilityHazardStatus(game, g)}
                              spotInList={i}
                            />
                          ),
                        )}
                      </RemovableDragList>
                    )}
                  </Droppable>
                </DragDropContext>
                {facilitiesCount < 2 && (
                  <Typography
                    color="textSecondary"
                    variant="body2"
                    style={{ textAlign: "center", marginTop: "12px" }}
                  >
                    Open Build to add a generator or storage.
                  </Typography>
                )}
                {powerContracts && game.transmission && (
                  <FleetAgreements
                    game={game}
                    sensors={this.dragSensors}
                    onDragStart={this.startDispatchDrag}
                    onDragEnd={this.finishAgreementDrag}
                  />
                )}
                <TransitionGroup
                  component={null}
                  childFactory={(
                    child: React.ReactElement<
                      React.ComponentProps<typeof RemovalCollapse>
                    >,
                  ) =>
                    React.cloneElement(child, {
                      animate: this.removingLastIntertie,
                    })
                  }
                >
                  {interties && (
                    <RemovalCollapse
                      key="interties"
                      onExited={() => {
                        this.removingLastIntertie = false;
                      }}
                    >
                      <section
                        aria-label="Intertie management"
                        ref={this.intertiesAnchor}
                        tabIndex={-1}
                      >
                        {interties}
                      </section>
                    </RemovalCollapse>
                  )}
                </TransitionGroup>
              </List>
              {this.props.tutorialPauseFacilityAssetId && (
                <FacilitySupplyChart game={game} anchor={this.evidenceAnchor} />
              )}
            </div>
          )}
          {showFleet && (
            <>
              <ToolScrollMemory scrollRef={this.scrollBody} id="fleet.scroll" />
              <ToolScrollMemory
                scrollRef={this.fleetList}
                id="fleet.list.scroll"
              />
            </>
          )}
          {territoryView === "AGREEMENTS" && (
            <ToolScrollMemory scrollRef={this.tradeBody} id="trade.scroll" />
          )}
          <FacilityContextMenu
            game={game}
            target={this.state.menu}
            onClose={this.closeMenu}
            onMenuExited={this.restoreSelectionFocus}
            onSell={this.sellFacility}
            onTogglePause={onTogglePause}
            onRetrofit={onRetrofit}
            onCancelRetrofit={this.props.onCancelRetrofit}
          />
        </>
      </GameCard>
    );
  }
}
