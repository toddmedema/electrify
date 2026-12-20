import "./EventLog.scss";
import { CouchPlayerText } from "../../couch/PlayerColor";
import { facilityDestination } from "../../helpers/RegionalMap";
import { isSoloRegionalGame } from "../../helpers/SoloMapVersion";
import * as React from "react";
import {
  Button,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Typography,
} from "@mui/material";
import { Tooltip } from "../base/ThemedTooltip";
import AppIcon from "../base/AppIcon";
import { CheckIcon } from "@phosphor-icons/react/dist/csr/Check";
import { FunnelSimpleIcon } from "@phosphor-icons/react/dist/csr/FunnelSimple";
import GameCard from "../base/GameCard";
import {
  ConceptNameType,
  GameEventKindType,
  GameEventType,
  FastForwardBlackoutSummary,
  StoryActionTargetType,
} from "../../Types";
import ConceptIcon from "../base/ConceptIcon";
import { UpcomingStoryEventType } from "./StoryEventSelectors";
import { getStorageJson, setStorageKeyValue } from "../../LocalStorage";
import { isPaneLayout } from "../../Globals";
import { EvidenceTargetType, GameType } from "../../Types";
import EventCard from "../base/EventCard";
import { formatWatts } from "../../helpers/Format";
import { getScenario } from "../../data/Scenarios";
import StoryEventCard from "./StoryEventCard";
import { ToolScrollMemory } from "../base/GameToolMemory";

/**
 * What has happened to the company, in the order it happened.
 *
 * Everything in here used to be told to the player exactly once and then thrown away: a blackout
 * was a toolbar that pulsed until it stopped, a finished plant a toast that lasted four seconds.
 * Look away, or look at another pane, and there was no way to find out what you had missed --
 * which makes a simulation feel arbitrary rather than causal. This is the run's own record of it.
 */

const KIND_CONCEPTS: { [k in GameEventKindType]: ConceptNameType } = {
  BLACKOUT: "blackout",
  BLACKOUT_OVER: "supply",
  CONSTRUCTION: "construction",
  BUILD: "build",
  SELL: "money",
  LOAN: "finances",
  FUEL_PRICE: "fuel",
  FUEL_CROSSOVER: "fuel",
  WORLD_EVENT: "forecast",
};

type EventHistoryFilterType =
  "WORLD" | "BLACKOUTS" | "PROJECTS" | "MARKET_FINANCE";

const EVENT_HISTORY_FILTERS: {
  value: EventHistoryFilterType;
  label: string;
  // Matches the glyph the filter's rows show, so the menu previews what it keeps
  concept: ConceptNameType;
  emptyMessage?: string;
  kinds: GameEventKindType[];
}[] = [
  {
    // Scenario stories, wildfires and weather hazards all log as world events
    value: "WORLD",
    label: "World events",
    concept: KIND_CONCEPTS.WORLD_EVENT,
    emptyMessage: "No world or weather events yet.",
    kinds: ["WORLD_EVENT"],
  },
  {
    value: "BLACKOUTS",
    label: "Blackouts",
    concept: KIND_CONCEPTS.BLACKOUT,
    emptyMessage: "No blackout events yet.",
    kinds: ["BLACKOUT", "BLACKOUT_OVER"],
  },
  {
    value: "PROJECTS",
    label: "Projects",
    concept: KIND_CONCEPTS.BUILD,
    emptyMessage: "No project events yet.",
    kinds: ["BUILD", "CONSTRUCTION", "SELL"],
  },
  {
    value: "MARKET_FINANCE",
    label: "Market & finance",
    concept: KIND_CONCEPTS.LOAN,
    emptyMessage: "No market or finance events yet.",
    kinds: ["FUEL_PRICE", "FUEL_CROSSOVER", "LOAN"],
  },
];

export interface StateProps {
  game?: GameType;
  evidenceRequest?: import("../../Types").EvidenceRequestType;
  facilityDragActive?: boolean;
  events: GameEventType[];
  historyDetails?: ReadonlyMap<number, string>;
  tutorialOpening?: GameEventType;
  blackoutSummary?: FastForwardBlackoutSummary;
  upcoming?: UpcomingStoryEventType[];
  ongoing?: UpcomingStoryEventType[];
}

export interface DispatchProps {
  onEvidence?: (target: EvidenceTargetType) => void;
  onEvidenceReady?: (
    request: import("../../Types").EvidenceRequestType,
    element: HTMLElement | null,
  ) => void;
  onOpen: () => void;
  onSelect: (target?: StoryActionTargetType) => void;
}

export interface Props extends StateProps, DispatchProps {}

// A focused announcement can stay mounted when the same key moves into ongoing events.
interface EventFlash {
  section: "ongoing" | "upcoming" | "history";
  target: string | number;
  alternate: boolean;
}

function flashClass(
  flash: EventFlash | undefined,
  section: EventFlash["section"],
  target: string | number,
) {
  if (flash?.section !== section || flash.target !== target) return "";
  return flash.alternate
    ? " eventLogFlash eventLogFlashAlternate"
    : " eventLogFlash";
}

// The history does not change with the tick, so it skips rendering while its list is the same
const EventHistoryList = React.memo(function EventHistoryList({
  events,
  details,
  onSelect,
  tutorialOpeningId,
  offMapIds,
  flash,
}: {
  events: GameEventType[];
  details?: ReadonlyMap<number, string>;
  tutorialOpeningId?: number;
  offMapIds: ReadonlySet<number>;
  onSelect: (target?: StoryActionTargetType) => void;
  flash?: EventFlash;
}): React.JSX.Element {
  return (
    <ul className="eventLogList">
      {events.map((event: GameEventType) => (
        <EventCard
          className={`kind-${event.kind} importance-${event.importance || "ROUTINE"}${flashClass(flash, "history", event.id)}`}
          key={event.id}
          data-event-id={event.id}
          tabIndex={event.actionTarget ? undefined : -1}
          data-tutorial-construction-opening={
            event.id === tutorialOpeningId || undefined
          }
          icon={
            <ConceptIcon
              concept={event.concept || KIND_CONCEPTS[event.kind]}
              weight="fill"
              color="inherit"
              monochrome
              fontSize="small"
            />
          }
          heading={event.title}
          meta={event.label}
          onActivate={
            event.actionTarget ? () => onSelect(event.actionTarget) : undefined
          }
        >
          {details?.get(event.id)}
          {details?.has(event.id) ? " " : null}
          {event.message}
          {event.actionTarget?.card === "FACILITIES" &&
            event.actionTarget.facilityId !== undefined && (
              <>
                {" "}
                ·{" "}
                <strong>
                  {offMapIds.has(event.actionTarget.facilityId)
                    ? "Show in Fleet"
                    : "Show on map"}
                </strong>
              </>
            )}
        </EventCard>
      ))}
    </ul>
  );
});

export default function EventLog(props: Props): React.JSX.Element {
  const operations = isPaneLayout() && !!props.game;
  const multiplayer = props.game?.multiplayer;
  const companyName =
    multiplayer?.clock?.players.find((player) => player.id === multiplayer.seat)
      ?.name ??
    multiplayer?.results?.find((result) => result.id === multiplayer.seat)
      ?.name ??
    "your company";
  const { evidenceRequest, facilityDragActive, onEvidenceReady } = props;
  const target = evidenceRequest?.target;
  const requestsBlackouts =
    typeof target === "object" &&
    target.card === "EVENTS" &&
    target.history === "BLACKOUTS";
  const requestedEventId =
    typeof target === "object" && target.card === "EVENTS"
      ? target.eventId
      : undefined;
  const [revealedEventId, setRevealedEventId] = React.useState<number>();
  const historyEventId = requestedEventId ?? revealedEventId;
  const [showBlackoutsForVisit, setShowBlackoutsForVisit] =
    React.useState(false);
  // A header readout that jumps to one event flashes its card, then lets it settle. The flash
  // target is the announced or logged event the request names; the timeout lifts the highlight.
  const [flash, setFlash] = React.useState<EventFlash>();
  React.useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(undefined), 1600);
    return () => window.clearTimeout(timer);
  }, [flash]);
  const revealBlackouts = requestsBlackouts || showBlackoutsForVisit;
  const openedForEvidence = React.useRef(!!evidenceRequest);
  const evidenceAnchor = React.useRef<HTMLDivElement>(null);
  const historyAnchor = React.useRef<HTMLElement>(null);
  const blackoutSummaryAnchor = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    const request = evidenceRequest;
    if (
      request &&
      typeof request.target === "object" &&
      request.target.card === "EVENTS" &&
      !facilityDragActive
    ) {
      if (requestsBlackouts) setShowBlackoutsForVisit(true);
      if (requestedEventId !== undefined) setRevealedEventId(requestedEventId);
      // An ongoing event has its own card above history. Once it ends, its exact
      // history entry is the destination even if a filter normally hides it.
      let element: HTMLElement | null = null;
      if (request.target.eventKey) {
        const key = request.target.eventKey;
        const card = Array.from(
          evidenceAnchor.current?.querySelectorAll<HTMLElement>(
            "[data-event-key]",
          ) ?? [],
        ).find((item) => item.dataset.eventKey === key);
        element = card?.querySelector<HTMLElement>("button") ?? card ?? null;
      }
      const section = element
        ? element.classList.contains("ongoing")
          ? "ongoing"
          : "upcoming"
        : "history";
      const destination = element ? request.target.eventKey : requestedEventId;
      if (!element && requestedEventId !== undefined) {
        const card = historyAnchor.current?.querySelector<HTMLElement>(
          '[data-event-id="' + requestedEventId + '"]',
        );
        element = card?.querySelector<HTMLElement>("button") ?? card ?? null;
      }
      // Alternating animation names restarts a repeated pulse without remounting the focused card.
      if (element && destination !== undefined) {
        setFlash((previous) => ({
          section,
          target: destination,
          alternate: !previous?.alternate,
        }));
      }
      if (!element && requestsBlackouts)
        element = blackoutSummaryAnchor.current;
      onEvidenceReady?.(
        request,
        element ??
          (operations || requestsBlackouts || requestedEventId !== undefined
            ? historyAnchor.current
            : evidenceAnchor.current),
      );
    }
  }, [
    evidenceRequest,
    facilityDragActive,
    onEvidenceReady,
    operations,
    requestsBlackouts,
    requestedEventId,
  ]);
  const {
    events,
    onOpen,
    onSelect,
    onEvidence,
    upcoming = [],
    ongoing = [],
  } = props;
  const operationsKey = `${props.game?.scenarioId}:${props.game?.seed}:${props.game?.startingYear}`;
  const [heldAnnouncement, setHeldAnnouncement] = React.useState<{
    run: string;
    event: UpcomingStoryEventType;
  }>();
  const next = operations && props.onEvidence ? upcoming[0] : undefined;
  const held =
    operations && heldAnnouncement?.run === operationsKey
      ? heldAnnouncement.event
      : undefined;
  // Keep the old card under the pointer or focus through a rollover. Its replacement
  // uses the same list so it stays mounted when focus moves to it and releases the old card.
  const priorityUpcoming: UpcomingStoryEventType[] = [];
  if (held) priorityUpcoming.push(held);
  if (next && next.key !== held?.key) priorityUpcoming.push(next);
  const laterUpcoming =
    next || held
      ? upcoming.filter(({ key }) => key !== next?.key && key !== held?.key)
      : upcoming;
  // The merged pane keeps one list: the held and next announcements lead, the rest follow.
  const list = operations
    ? [...priorityUpcoming, ...laterUpcoming]
    : laterUpcoming;
  const [historyFilters, setHistoryFilters] = React.useState<
    EventHistoryFilterType[]
  >(() => {
    const all = EVENT_HISTORY_FILTERS.map((filter) => filter.value);
    const saved = getStorageJson<unknown[]>("eventHistoryFilters", all);
    return Array.isArray(saved)
      ? all.filter((value) => saved.includes(value))
      : all;
  });
  React.useEffect(() => {
    setStorageKeyValue("eventHistoryFilters", historyFilters);
  }, [historyFilters]);
  const [filterAnchor, setFilterAnchor] = React.useState<HTMLElement | null>(
    null,
  );
  const activeFilters = React.useMemo(
    () =>
      EVENT_HISTORY_FILTERS.filter(
        ({ value }) =>
          historyFilters.includes(value) ||
          (revealBlackouts && value === "BLACKOUTS"),
      ),
    [historyFilters, revealBlackouts],
  );
  const toggleHistoryFilter = (filter: EventHistoryFilterType) => {
    setRevealedEventId(undefined);
    if (filter === "BLACKOUTS") {
      setShowBlackoutsForVisit(false);
      if (revealBlackouts && !historyFilters.includes(filter)) return;
    }
    setHistoryFilters((saved) =>
      saved.includes(filter)
        ? saved.filter((value) => value !== filter)
        : [...saved, filter],
    );
  };
  const allSelected = activeFilters.length === EVENT_HISTORY_FILTERS.length;
  const filterLabel = allSelected
    ? "All events"
    : activeFilters.length
      ? activeFilters.map((filter) => filter.label).join(", ")
      : "No event types selected";
  const { tutorialOpening, blackoutSummary, game } = props;
  const showBlackoutSummary =
    blackoutSummary && activeFilters.some(({ value }) => value === "BLACKOUTS");
  const retainsCustomers =
    showBlackoutSummary &&
    game &&
    getScenario(game.scenarioId, game.customScenario)
      ?.retainCustomersDuringShortages;
  // Keep the history memo stable as per-tick facility output changes.
  const offMapKey = game?.facilities
    .filter(
      (f) =>
        facilityDestination(isSoloRegionalGame(game), f, game.startingMonth) ===
        "FLEET",
    )
    .map((f) => f.id)
    .join(",");
  const offMapIds = React.useMemo(
    () => new Set(offMapKey ? offMapKey.split(",").map(Number) : []),
    [offMapKey],
  );
  const visibleEvents = React.useMemo(() => {
    const filtered = events.filter(
      (event) =>
        event.id !== tutorialOpening?.id &&
        (event.id === historyEventId ||
          activeFilters.some((filter) => filter.kinds.includes(event.kind))),
    );
    return tutorialOpening ? [tutorialOpening, ...filtered] : filtered;
  }, [activeFilters, events, tutorialOpening, historyEventId]);
  // An effect may only return a cleanup function. Redux dispatch returns the dispatched action,
  // so the expression-bodied form returned an object here; React later tried to call that object
  // while unmounting this phone-only pane and crashed the app to a blank screen.
  React.useEffect(() => {
    // A semantic evidence request changes presentation only. Ordinary visits retain the
    // existing mark-read action; resolving or acknowledging a request must not dispatch it.
    if (!openedForEvidence.current) onOpen();
  }, [onOpen]);
  return (
    <GameCard
      className={`eventLog${operations ? " operationsPane" : ""}`}
      title={operations ? "Operations" : "Events"}
      id="eventsPane"
    >
      <div
        className="scrollable"
        ref={evidenceAnchor}
        tabIndex={-1}
        aria-label="Announced events and event history evidence"
      >
        {multiplayer && (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ px: 2, py: 1, overflowWrap: "anywhere" }}
          >
            Events for{" "}
            <CouchPlayerText seatId={multiplayer.seat}>
              {companyName}
            </CouchPlayerText>
            .
          </Typography>
        )}
        {ongoing.length > 0 && (
          <section
            className="eventLogSection ongoingEvents"
            aria-labelledby="ongoingEventsTitle"
          >
            <header className="eventLogSectionHeader">
              <Typography
                id="ongoingEventsTitle"
                component="h3"
                variant="subtitle2"
              >
                Ongoing events
              </Typography>
            </header>
            <ul className="eventLogList">
              {ongoing.map((event) => (
                <StoryEventCard
                  className={`ongoing${flashClass(flash, "ongoing", event.key)}`}
                  event={event}
                  key={event.key}
                  data-event-key={event.key}
                  tabIndex={event.actionTarget ? undefined : -1}
                  onActivate={
                    event.actionTarget
                      ? () => onSelect(event.actionTarget)
                      : undefined
                  }
                />
              ))}
            </ul>
          </section>
        )}
        <div>
          {list.length > 0 && (
            <section
              className="eventLogSection upcomingEvents"
              aria-labelledby="upcomingEventsTitle"
            >
              <header className="eventLogSectionHeader">
                <Typography
                  id="upcomingEventsTitle"
                  component="h3"
                  variant="subtitle2"
                >
                  Upcoming events
                </Typography>
              </header>
              <ul className="eventLogList">
                {list.map((event, index) => {
                  // The held and next announcements lead the operations list so focus survives a rollover.
                  const priority =
                    operations &&
                    (event.key === next?.key || event.key === held?.key);
                  return (
                    <StoryEventCard
                      className={`upcoming${flashClass(flash, "upcoming", event.key)}`}
                      // The first card is the pane's headline, so an unnamed one still reads.
                      event={
                        (index === 0 || priority) && !event.title
                          ? { ...event, title: "Next announced event" }
                          : event
                      }
                      key={event.key}
                      data-event-key={event.key}
                      onPointerEnter={
                        priority
                          ? ({ currentTarget }) => {
                              const active = document.activeElement;
                              // Moving the pointer over the replacement must preserve
                              // keyboard focus on the held announcement until the player
                              // moves it themselves.
                              if (
                                currentTarget.contains(active) ||
                                !currentTarget.parentElement?.contains(active)
                              )
                                setHeldAnnouncement({
                                  run: operationsKey,
                                  event,
                                });
                            }
                          : undefined
                      }
                      onPointerLeave={
                        priority
                          ? (pointer) => {
                              if (
                                !pointer.currentTarget.parentElement?.contains(
                                  document.activeElement,
                                )
                              )
                                setHeldAnnouncement(undefined);
                            }
                          : undefined
                      }
                      onFocus={
                        priority
                          ? () =>
                              setHeldAnnouncement({
                                run: operationsKey,
                                event,
                              })
                          : undefined
                      }
                      onBlur={
                        priority
                          ? (focus) => {
                              if (!focus.currentTarget.matches(":hover"))
                                setHeldAnnouncement(undefined);
                            }
                          : undefined
                      }
                      onActivate={
                        priority
                          ? () =>
                              onEvidence?.({
                                card: "INSIGHTS",
                                eventKey: event.key,
                              })
                          : () =>
                              onSelect({
                                card: "INSIGHTS",
                                eventKey: event.key,
                              })
                      }
                    />
                  );
                })}
              </ul>
            </section>
          )}
          <section
            id={operations ? "operationsHistory" : undefined}
            ref={historyAnchor}
            tabIndex={-1}
            className="eventLogSection eventHistory"
            aria-labelledby="eventHistoryTitle"
          >
            <header className="eventLogSectionHeader">
              <Typography
                id="eventHistoryTitle"
                component="h3"
                variant="subtitle2"
              >
                Event history
              </Typography>
              <Tooltip
                title={
                  allSelected
                    ? "Filter event history"
                    : `Filter: ${filterLabel}`
                }
              >
                <Button
                  id="eventHistoryFilterButton"
                  className="eventLogSectionAction"
                  size="small"
                  onClick={(event) => setFilterAnchor(event.currentTarget)}
                  aria-label={`Filter event history, ${filterLabel}`}
                  startIcon={
                    <AppIcon glyph={FunnelSimpleIcon} fontSize="small" />
                  }
                  aria-controls={
                    filterAnchor ? "eventHistoryFilterMenu" : undefined
                  }
                  aria-expanded={filterAnchor ? true : undefined}
                  aria-haspopup="menu"
                >
                  {allSelected
                    ? "Filter"
                    : `Types ${activeFilters.length}/${EVENT_HISTORY_FILTERS.length}`}
                </Button>
              </Tooltip>
              <Menu
                id="eventHistoryFilterMenu"
                anchorEl={filterAnchor}
                open={Boolean(filterAnchor)}
                onClose={() => setFilterAnchor(null)}
                anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
                transformOrigin={{ vertical: "top", horizontal: "right" }}
                slotProps={{
                  list: {
                    "aria-labelledby": "eventHistoryFilterButton",
                    sx: {
                      "& .MuiMenuItem-root": {
                        minHeight: 40,
                        "@media (pointer: coarse)": { minHeight: 44 },
                      },
                    },
                  },
                }}
              >
                <MenuItem
                  onClick={() =>
                    setHistoryFilters(
                      EVENT_HISTORY_FILTERS.map((filter) => filter.value),
                    )
                  }
                >
                  <ListItemIcon className="eventHistoryFilterCheck" />
                  <ListItemIcon />
                  <ListItemText>Show all events</ListItemText>
                </MenuItem>
                {EVENT_HISTORY_FILTERS.map((filter) => (
                  <MenuItem
                    key={filter.value}
                    role="menuitemcheckbox"
                    aria-checked={activeFilters.includes(filter)}
                    selected={activeFilters.includes(filter)}
                    onClick={() => toggleHistoryFilter(filter.value)}
                  >
                    <ListItemIcon className="eventHistoryFilterCheck">
                      {activeFilters.includes(filter) && (
                        <AppIcon
                          glyph={CheckIcon}
                          weight="bold"
                          fontSize="small"
                        />
                      )}
                    </ListItemIcon>
                    <ListItemIcon>
                      <ConceptIcon
                        concept={filter.concept}
                        fontSize="small"
                        // Neutral here: a red blackout glyph would read as a live alarm
                        color="inherit"
                        decorative
                      />
                    </ListItemIcon>
                    <ListItemText>{filter.label}</ListItemText>
                  </MenuItem>
                ))}
                <MenuItem onClick={() => setFilterAnchor(null)}>
                  <ListItemIcon className="eventHistoryFilterCheck" />
                  <ListItemIcon />
                  <ListItemText>Done</ListItemText>
                </MenuItem>
              </Menu>
            </header>
            {events.length === 0 && (
              <Typography
                className="eventLogEmpty"
                variant="body2"
                color="textSecondary"
              >
                Blackouts, completed builds, loans, and fuel-price changes
                appear here.
              </Typography>
            )}
            {events.length > 0 && visibleEvents.length === 0 && (
              <Typography
                className="eventLogEmpty"
                variant="body2"
                color="textSecondary"
              >
                {activeFilters.length === 0
                  ? "Select an event type to show its history."
                  : activeFilters.length === 1
                    ? activeFilters[0].emptyMessage
                    : "No events match the selected types yet."}
              </Typography>
            )}
            {showBlackoutSummary && (
              <section
                className="eventBlackoutSummary"
                ref={blackoutSummaryAnchor}
                tabIndex={-1}
                aria-label="Blackouts during fast-forward"
              >
                <Typography component="h4" variant="subtitle2">
                  Latest fast-forward blackouts
                </Typography>
                <Typography variant="body2">
                  {blackoutSummary.count}{" "}
                  {blackoutSummary.count === 1 ? "blackout" : "blackouts"} ·{" "}
                  {formatWatts(blackoutSummary.peakShortfallW)} peak shortage
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  First shortage {formatWatts(blackoutSummary.firstShortfallW)}{" "}
                  ·{" "}
                  {blackoutSummary.ongoing
                    ? "Blackout ongoing"
                    : "Power restored"}
                  {retainsCustomers && ". Blackouts reduce your score."}
                </Typography>
              </section>
            )}
            <EventHistoryList
              events={visibleEvents}
              details={props.historyDetails}
              offMapIds={offMapIds}
              onSelect={onSelect}
              tutorialOpeningId={tutorialOpening?.id}
              flash={flash?.section === "history" ? flash : undefined}
            />
          </section>
        </div>
      </div>
      <ToolScrollMemory
        scrollRef={evidenceAnchor}
        id={operations ? "operations.scroll" : "events.scroll"}
      />
    </GameCard>
  );
}
