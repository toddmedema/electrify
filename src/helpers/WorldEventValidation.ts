import { validRuleTargetBindings } from "./ScenarioRuleValidation";
import { isRetrofitRefund } from "./RetrofitReceipts";
import type { ActiveWorldEventType } from "../Types";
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
  // Money amounts the tick books directly. The reducer only ever records them as non-negative,
  // so a negative one in a save could only come from an edit that turns a charge into income.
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
      if (
        key === "cost" &&
        isRetrofitRefund(value as unknown as ActiveWorldEventType)
      )
        return false;
      const amount = attributes[key];
      return amount !== undefined && !(finite(amount) && amount >= 0);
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
