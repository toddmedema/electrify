import type { ActiveWorldEventType, GameType } from "../Types";
import { GAS_CONVERSION_MINUTES } from "./GasConversion";
import { RETROFIT_DOWNTIME_MINUTES } from "./Hazards";

/** How long after its charge a receipted retrofit can still be canceled. */
function cancelWindowMinutes(upgrade: unknown): number | undefined {
  if (upgrade === "coldWeatherPackage") return RETROFIT_DOWNTIME_MINUTES;
  if (upgrade === "combinedCycle") return GAS_CONVERSION_MINUTES;
  return undefined;
}

const REFUND_ATTRIBUTES = ["retrofit", "facilityId", "upgrade", "cost"];

/**
 * A cancellation refund exactly as the reducer records it, with nothing else riding on it. The
 * value must already have an event's shape; validWorldEvent asks once it has checked that.
 */
export function isRetrofitRefund(value: object): boolean {
  const event = value as ActiveWorldEventType;
  const { retrofit, facilityId, upgrade, cost } = event.attributes;
  const key = `retrofit-refund:${facilityId}:${upgrade}:${event.startsMinute}`;
  return (
    retrofit === true &&
    Number.isSafeInteger(facilityId) &&
    cancelWindowMinutes(upgrade) !== undefined &&
    typeof cost === "number" &&
    Number.isFinite(cost) &&
    cost < 0 &&
    Object.keys(event.attributes).every((name) =>
      REFUND_ATTRIBUTES.includes(name),
    ) &&
    Object.keys(event.effects).length === 0 &&
    event.key === key &&
    event.definitionId === key &&
    event.endsMinute === event.startsMinute
  );
}

/**
 * A refund is money in, so one that can still reach cash must hand back an earlier charge in full
 * while that work could be canceled. A past refund is never booked again, and its charge may have
 * left the bounded event log.
 */
export function validRetrofitRefunds({
  date,
  facilities,
  worldEvents,
}: Pick<GameType, "date" | "facilities" | "worldEvents">): boolean {
  if (worldEvents.active.some(isRetrofitRefund)) return false;
  // Each plant's latest receipt per project: an unrefunded charge, or null once handed back.
  const charges = new Map<string, ActiveWorldEventType | null>();
  for (const event of worldEvents.occurrences) {
    const { retrofit, facilityId, upgrade, cost } = event.attributes;
    if (retrofit !== true) continue;
    const project = `${facilityId}:${upgrade}`;
    if (!isRetrofitRefund(event)) {
      charges.set(project, event);
      continue;
    }
    const charge = charges.get(project);
    if (
      event.startsMinute >= date.minute &&
      !(
        event.startsMinute === date.minute &&
        charge &&
        charge.attributes.cost === -Number(cost) &&
        date.minute - charge.startsMinute < cancelWindowMinutes(upgrade)!
      )
    )
      return false;
    charges.set(project, null);
  }
  // A plant still doing the work can't also have had its price handed back.
  return facilities.every(
    ({ id, upgradeInProgress }) =>
      !upgradeInProgress ||
      charges.get(`${id}:${upgradeInProgress.upgrade}`) !== null,
  );
}
