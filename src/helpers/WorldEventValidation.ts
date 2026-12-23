import { MINUTES_PER_MONTH } from "./DateTime";
import type {
  ActiveWorldEventType,
  FacilityOperatingType,
  TickPresentFutureType,
} from "../Types";
import { validRuleTargetBindings } from "./ScenarioRuleValidation";
import { isRetrofitRefund } from "./RetrofitReceipts";
/** Resolved physical route availability shared by saved events and forecast ticks. */
export function validTransmissionCapacityLimits(value: unknown): boolean {
  return (
    record(value) &&
    Object.entries(value).every(
      ([id, limitW]) => id.length > 0 && finite(limitW) && limitW >= 0,
    )
  );
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

const NON_NEGATIVE_ATTRIBUTES: readonly string[] = [
  "cost",
  "annualCost",
  "oneTimeCost",
  "repairCost",
  "upfrontGrant",
];

/** Validate persisted occurrences before simulation or story presentation dereferences them. */
export function validWorldEvent(value: unknown): boolean {
  if (!record(value)) return false;
  if (
    typeof value.key !== "string" ||
    !value.key.length ||
    typeof value.definitionId !== "string" ||
    !value.definitionId.length ||
    !finite(value.startsMinute) ||
    value.startsMinute < 0 ||
    !finite(value.endsMinute) ||
    value.endsMinute < value.startsMinute ||
    !record(value.attributes) ||
    !record(value.effects)
  )
    return false;
  if (
    !Object.values(value.attributes).every(
      (attribute) =>
        typeof attribute === "string" ||
        typeof attribute === "boolean" ||
        finite(attribute) ||
        (Array.isArray(attribute) &&
          (attribute.every((entry) => typeof entry === "string") ||
            attribute.every(finite))),
    )
  )
    return false;
  // Booked monetary attributes are non-negative except for a verified renewal
  // refund. Its purchase receipt is cross-checked by the save reader.
  const attributes = value.attributes;
  if (
    attributes.ruleEvent === true &&
    !validRuleTargetBindings(attributes.ruleTargets)
  )
    return false;
  if (
    value.key.includes(":preparedness:") &&
    value.key.startsWith("wildfire:")
  ) {
    if (
      !/^wildfire:[^:]+:preparedness:\d+$/.test(value.key) ||
      !["prepare", "stop"].includes(String(attributes.choice)) ||
      !finite(attributes.annualCost) ||
      attributes.annualCost < 0 ||
      !finite(attributes.startEffectiveness) ||
      attributes.startEffectiveness < 0 ||
      attributes.startEffectiveness > 1
    )
      return false;
  }
  if (
    NON_NEGATIVE_ATTRIBUTES.some((key) => {
      // The one negative the reducer records; validRetrofitRefunds matches it to its charge.
      if (key === "cost" && isRetrofitRefund(value)) return false;
      const amount = attributes[key];
      return (
        amount !== undefined &&
        !(
          finite(amount) &&
          (amount >= 0 ||
            (key === "cost" && validRenewalRefund(value, attributes)))
        )
      );
    })
  )
    return false;
  if (
    value.effects.transmissionCapacityLimitsWByCorridor !== undefined &&
    !validTransmissionCapacityLimits(
      value.effects.transmissionCapacityLimitsWByCorridor,
    )
  )
    return false;
  const scalarEffects = [
    "temperatureOffsetC",
    "demandMultiplier",
    "hydroRunoffMultiplier",
    "carbonFeePerKgCO2e",
    "operatingExpensePerMonth",
  ];
  const mapEffects = [
    "fuelPriceMultipliers",
    "buildCostMultipliersByFuel",
    "operatingCostMultipliersByFuel",
    "facilityOutputMultipliersByFuel",
    "winterizationOutputMultipliersByFuel",
    "facilityOutputMultipliersById",
    "transmissionCapacityLimitsWByCorridor",
  ];
  if (
    !Object.entries(value.effects).every(([key, effect]) =>
      scalarEffects.includes(key)
        ? finite(effect) && (key === "temperatureOffsetC" || effect >= 0)
        : mapEffects.includes(key) &&
          record(effect) &&
          Object.values(effect).every(
            (amount) => finite(amount) && amount >= 0,
          ),
    )
  )
    return false;
  if (
    ["title", "message", "concept", "importance"].some(
      (key) => value[key] !== undefined && typeof value[key] !== "string",
    ) ||
    (value.forecastable !== undefined &&
      typeof value.forecastable !== "boolean")
  )
    return false;
  if (value.actionTarget !== undefined) {
    if (
      !record(value.actionTarget) ||
      !["FACILITIES", "INSIGHTS", "EVENTS"].includes(
        value.actionTarget.card as string,
      ) ||
      ["view", "fuel", "layer"].some(
        (key) =>
          value.actionTarget &&
          record(value.actionTarget) &&
          value.actionTarget[key] !== undefined &&
          typeof value.actionTarget[key] !== "string",
      )
    )
      return false;
  }
  return true;
}

/** A signed renewal reversal can only refer to a real, still-unfinished purchase. */
function validRenewalRefund(
  event: Record<string, unknown>,
  attributes: Record<string, unknown>,
): boolean {
  const { facilityId, upgrade, retrofit, renewalStart, cost } = attributes;
  const minute = event.startsMinute;
  return (
    retrofit === true &&
    upgrade === "renewal" &&
    finite(facilityId) &&
    Number.isSafeInteger(facilityId) &&
    facilityId >= 0 &&
    finite(renewalStart) &&
    Number.isSafeInteger(renewalStart) &&
    renewalStart >= 0 &&
    finite(minute) &&
    Number.isSafeInteger(minute) &&
    renewalStart <= minute &&
    minute < renewalStart + MINUTES_PER_MONTH &&
    event.endsMinute === minute &&
    finite(cost) &&
    Number.isSafeInteger(cost) &&
    cost < 0 &&
    event.key ===
      `retrofit-refund:${facilityId}:renewal:${minute}:${renewalStart}` &&
    event.definitionId === event.key
  );
}

/** Future/current signed receipts can re-enter dispatch; bound them to paid starts.
 * Historical starts may have been removed by the ordinary bounded event log.
 */
export function validRenewalRefunds(
  occurrences: readonly ActiveWorldEventType[],
  minute: number,
  facilities: readonly FacilityOperatingType[],
  timeline: readonly TickPresentFutureType[],
): boolean {
  const transfers = new Map<number, number>();
  const paid = new Map<string, { amount: number; minute: number }>();
  const refunded = new Map<string, { amount: number; current: boolean }>();
  const keys = new Set<string>();
  for (const event of occurrences) {
    const attrs = event.attributes;
    if (attrs.retrofit !== true || attrs.upgrade !== "renewal") continue;
    if (keys.has(event.key) || event.startsMinute > minute) return false;
    keys.add(event.key);
    const cost = Number(attrs.cost);
    if (
      !Number.isSafeInteger(cost) ||
      cost === 0 ||
      typeof attrs.facilityId !== "number" ||
      !Number.isSafeInteger(attrs.facilityId) ||
      attrs.facilityId < 0 ||
      Object.keys(event.effects).length !== 0 ||
      Object.keys(attrs).some(
        (key) =>
          ![
            "retrofit",
            "facilityId",
            "upgrade",
            "cost",
            "renewalStart",
          ].includes(key),
      )
    )
      return false;
    if (event.startsMinute >= (timeline[0]?.minute ?? minute))
      transfers.set(
        event.startsMinute,
        (transfers.get(event.startsMinute) ?? 0) + cost,
      );
    if (cost > 0) {
      if (
        event.key !==
          `retrofit:${attrs.facilityId}:renewal:${event.startsMinute}` ||
        event.endsMinute !== event.startsMinute ||
        event.definitionId !== event.key
      )
        return false;
      if (attrs.renewalStart !== undefined) return false;
      paid.set(event.key, { amount: cost, minute: event.startsMinute });
    } else {
      if (
        !validRenewalRefund(event as unknown as Record<string, unknown>, attrs)
      )
        return false;
      const start = `retrofit:${attrs.facilityId}:renewal:${attrs.renewalStart}`;
      const old = refunded.get(start);
      refunded.set(start, {
        amount: (old?.amount ?? 0) - cost,
        current: !!old?.current || event.startsMinute === minute,
      });
    }
  }
  if (
    [...refunded].some(([key, refund]) =>
      paid.has(key) ? refund.amount > paid.get(key)!.amount : refund.current,
    )
  )
    return false;
  // Receipts can outlive last month's timeline. Reconcile every retained
  // settlement, including a cancellation with no project left to re-price.
  for (const tick of timeline) {
    const booked = tick.expensesRenewal;
    if (booked !== undefined && !Number.isSafeInteger(booked)) return false;
    if ((booked ?? 0) !== (transfers.get(tick.minute) ?? 0)) return false;
    transfers.delete(tick.minute);
  }
  if (transfers.size) return false;
  const pending = new Map<string, number>(
    facilities.flatMap((facility) => {
      const work = facility.upgradeInProgress;
      return work?.upgrade === "renewal"
        ? [
            [
              `retrofit:${facility.id}:renewal:${work.startsMinute}`,
              work.cost,
            ] as const,
          ]
        : [];
    }),
  );
  for (const [key, quotedCost] of pending) {
    if (
      (paid.get(key)?.amount ?? 0) - (refunded.get(key)?.amount ?? 0) !==
      quotedCost
    )
      return false;
  }
  // Before the scheduled finish, all paid work is either still pending or
  // refunded. A completed overhaul never has a cancellation receipt.
  for (const [key, start] of paid) {
    if (
      minute < start.minute + MINUTES_PER_MONTH &&
      start.amount - (refunded.get(key)?.amount ?? 0) !==
        (pending.get(key) ?? 0)
    )
      return false;
  }
  return true;
}
