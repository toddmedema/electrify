import { utilityMarketFor } from "../helpers/UtilityMarket";
import { ownedUtility } from "../helpers/Expansion";
import { MINUTES_PER_MONTH } from "../helpers/DateTime";
import { formatWatts, formatWattHours } from "../helpers/Format";
import { type LiveTickReceipt } from "../LiveTick";
import {
  FacilityOperatingType,
  GameEventKindType,
  GameEventImportanceType,
  GameEventType,
  GameType,
  isStorage,
} from "../Types";

// How much history the log keeps. Long enough to cover the run a player is likely to scroll
// back through, short enough that it never becomes the biggest thing in a save file
const MAX_EVENTS = 100;

/**
 * How long a blackout lasted, in whichever unit reads honestly at that length.
 *
 * The game simulates one day per month, so an outage that runs into a second day has already
 * crossed a month boundary -- reporting that as "27h" reads as a bad night rather than as the
 * quarter of a year the calendar above it just moved through.
 */
export function blackoutLength(minutes: number): string {
  if (minutes >= MINUTES_PER_MONTH) {
    const months = Math.round(minutes / MINUTES_PER_MONTH);
    return `${months} month${months === 1 ? "" : "s"}`;
  }
  return `${Math.max(1, Math.round(minutes / 60))}h`;
}

/**
 * Records something that happened to the company, newest first.
 *
 * Only ever called from a real tick or a player action: the forecast runs the same code over
 * months that haven't happened, and a log full of blackouts the player was never in would be
 * worse than no log at all.
 */
export function logGameEvent(
  state: GameType,
  kind: GameEventKindType,
  message: string,
  options: {
    importance?: GameEventImportanceType;
    actionTarget?: GameEventType["actionTarget"];
    title?: string;
    concept?: GameEventType["concept"];
    storyPhaseKey?: string;
    turningPointPriority?: number;
    reportedKey?: string;
    pause?: boolean;
  } = {},
): boolean {
  if (
    options.reportedKey &&
    state.reportedEventKeys.includes(options.reportedKey)
  ) {
    return false;
  }
  const log = state.eventLog;
  log.unshift({
    id: (log.length > 0 ? log[0].id : 0) + 1,
    kind,
    label: `${state.date.month} ${state.date.year}`,
    message,
    importance: options.importance,
    actionTarget: options.actionTarget,
    title: options.title,
    concept: options.concept,
    storyPhaseKey: options.storyPhaseKey,
    turningPointPriority: options.turningPointPriority,
  });
  if (options.reportedKey) {
    state.reportedEventKeys.push(options.reportedKey);
  }
  if (log.length > MAX_EVENTS) {
    log.length = MAX_EVENTS;
  }
  // An important event creates a decision point and pauses the clock.
  if (options.pause) {
    state.speed = "PAUSED";
  }
  return true;
}

/** Map-linked construction entries represent actual commissioning, including pre-roll. */
export function facilityCompletionsSince(
  log: readonly GameEventType[],
  previousEventId: number,
): number[] {
  const facilities: number[] = [];
  for (const event of log) {
    if (event.id <= previousEventId) break;
    if (
      event.kind === "CONSTRUCTION" &&
      event.actionTarget?.card === "FACILITIES" &&
      event.actionTarget.facilityId !== undefined
    )
      facilities.push(event.actionTarget.facilityId);
  }
  return facilities.reverse();
}

export function announceConstructionCompletion(
  state: GameType,
  facility: FacilityOperatingType,
  live?: LiveTickReceipt,
) {
  const capacity = isStorage(facility)
    ? formatWattHours(facility.peakWh)
    : formatWatts(facility.peakW);
  const message = `Construction complete: ${facility.name}, ${capacity}`;
  logGameEvent(state, "CONSTRUCTION", message, {
    actionTarget: { card: "FACILITIES", facilityId: facility.id },
  });
  live?.notices?.push({
    kind: "construction",
    message,
    minute: state.date.minute,
    facilityId: facility.id,
  });
}

/** Calendar-owned notices; cap changes themselves remain a pure dated entitlement lookup. */
export function recordExpansionMilestones(state: GameType): void {
  const market = utilityMarketFor(state);
  if (!market || !state.utilityExpansion || state.date.monthNumber !== 1)
    return;
  for (const notice of market.notices ?? [])
    if (
      state.date.year === notice.year &&
      (notice.ownedUtilityId === undefined ||
        ownedUtility(state, notice.ownedUtilityId))
    )
      logGameEvent(state, "WORLD_EVENT", notice.text, {
        title: notice.title,
        importance: notice.importance,
        reportedKey: notice.reportedKey,
        actionTarget: notice.actionTarget,
      });
}
