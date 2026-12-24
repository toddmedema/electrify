import type { ActiveWorldEventType, GameType } from "../Types";
import { GAS_CONVERSION_MINUTES } from "./GasConversion";
import { RETROFIT_DOWNTIME_MINUTES } from "./Hazards";

/** How long after its charge a receipted retrofit can still be canceled. */
export function cancelWindowMinutes(upgrade: unknown): number | undefined {
  if (upgrade === "coldWeatherPackage") return RETROFIT_DOWNTIME_MINUTES;
  if (upgrade === "combinedCycle") return GAS_CONVERSION_MINUTES;
  return undefined;
}

const RECEIPT_ATTRIBUTES = ["retrofit", "facilityId", "upgrade", "cost"];

/** A zero-length receipt carries one signed transfer and no other effects. */
function validReceipt(event: ActiveWorldEventType): boolean {
  const { retrofit, facilityId, upgrade, cost } = event.attributes;
  const prefix = Number(cost) < 0 ? "retrofit-refund" : "retrofit";
  const key = `${prefix}:${facilityId}:${upgrade}:${event.startsMinute}`;
  return (
    retrofit === true &&
    typeof facilityId === "number" &&
    Number.isSafeInteger(facilityId) &&
    facilityId >= 0 &&
    cancelWindowMinutes(upgrade) !== undefined &&
    Number.isSafeInteger(cost) &&
    Number.isSafeInteger(event.startsMinute) &&
    Object.keys(event.attributes).every((name) =>
      RECEIPT_ATTRIBUTES.includes(name),
    ) &&
    Object.keys(event.effects).length === 0 &&
    event.key === key &&
    event.definitionId === key &&
    event.endsMinute === event.startsMinute
  );
}

export function isRetrofitRefund(value: object): boolean {
  const event = value as ActiveWorldEventType;
  return Number(event.attributes.cost) < 0 && validReceipt(event);
}

/** Each refund reverses the latest charge for that project. A past refund can outlive
 * its charge in the bounded event log. Renewal receipts have their own start identities.
 */
export function validRetrofitRefunds({
  date,
  facilities,
  worldEvents,
  timeline,
}: Pick<
  GameType,
  "date" | "facilities" | "worldEvents" | "timeline"
>): boolean {
  if (worldEvents.active.some((event) => event.attributes.retrofit === true))
    return false;
  const charges = new Map<string, ActiveWorldEventType | null>();
  const transfers = new Map<number, number>();
  for (const event of worldEvents.occurrences) {
    const { retrofit, facilityId, upgrade, cost } = event.attributes;
    if (retrofit !== true || upgrade === "renewal") continue;
    if (!validReceipt(event) || event.startsMinute > date.minute) return false;
    if (event.startsMinute >= (timeline[0]?.minute ?? date.minute))
      transfers.set(
        event.startsMinute,
        (transfers.get(event.startsMinute) ?? 0) + Number(cost),
      );
    const project = `${facilityId}:${upgrade}`;
    if (Number(cost) >= 0) {
      charges.set(project, event);
      continue;
    }
    const charge = charges.get(project);
    if (charge) {
      const elapsed = event.startsMinute - charge.startsMinute;
      if (
        charge.attributes.cost !== -Number(cost) ||
        elapsed < 0 ||
        elapsed >= cancelWindowMinutes(upgrade)!
      )
        return false;
    } else if (charge === null || event.startsMinute === date.minute)
      return false;
    charges.set(project, null);
  }
  // Historical receipts may be trimmed. Current or future postings must always
  // match, as must any earlier debit still present in the retained timeline.
  for (const tick of timeline) {
    const booked = tick.expensesRetrofit;
    if (booked !== undefined && !Number.isSafeInteger(booked)) return false;
    if (
      (tick.minute >= date.minute || transfers.has(tick.minute)) &&
      (booked ?? 0) !== (transfers.get(tick.minute) ?? 0)
    )
      return false;
    transfers.delete(tick.minute);
  }
  if (transfers.size) return false;
  return facilities.every(
    ({ id, upgradeInProgress }) =>
      !upgradeInProgress ||
      charges.get(`${id}:${upgradeInProgress.upgrade}`) !== null,
  );
}
