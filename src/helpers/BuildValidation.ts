import {
  COAL_REPOWER_UPGRADES,
  FacilityShoppingType,
  FacilityOperatingType,
  GameType,
  GasCycleType,
  FacilityUpgradeType,
  RetrofitFacilityAction,
  isCoalRepower,
} from "../Types";
import { hasEconomy } from "../data/Economy";
import { DESIGN_MIN_TEMP_BOUNDS_C } from "../data/Hazards";
import { RepowerContext, validCoalRepowerSchedule } from "./CoalRepower";
import { maxLoanAmount } from "./Financials";
import { getDateFromMinute, MINUTES_PER_MONTH } from "./DateTime";
import { validPaidRenewalCost } from "./Retrofit";

const MAXIMUM_CONSTRUCTION_KGCO2E: Readonly<Record<string, number>> = {
  constructionKgco2ePerW: 20,
  constructionKgco2ePerWh: 1,
};

function nonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** Storage may omit derived watts, but supplied dimensions must always be positive. */
export function requestedFacilitySize(request: {
  peakW?: unknown;
  peakWh?: unknown;
}): number | undefined {
  const { peakW, peakWh } = request;
  if (peakW !== undefined && (!nonNegative(peakW) || peakW === 0))
    return undefined;
  const size = peakWh === undefined ? peakW : peakWh;
  return nonNegative(size) && size > 0 ? size : undefined;
}

const FACILITY_UPGRADES: readonly FacilityUpgradeType[] = [
  "coldWeatherPackage",
  "solarTrackers",
  "combinedCycle",
  ...COAL_REPOWER_UPGRADES,
];

const RESILIENCE_FIELDS_BY_FUEL: Readonly<Record<string, readonly string[]>> = {
  Sun: ["solarTrackers", "trackerHailDamageFactor"],
  "Natural Gas": ["coldWeatherPackage", "designMinTempC"],
  Coal: ["coldWeatherPackage"],
  Uranium: ["coldWeatherPackage"],
  Wind: ["coldWeatherPackage"],
};

/**
 * Weather hardening on a quote or a saved facility: known flags only, each on the technology it
 * applies to, with a bounded gas design temperature and tracker hail share, so an edited save
 * cannot harden a plant it does not describe.
 */
export function validResilienceRecord(fuel: unknown, raw: unknown): boolean {
  if (raw === undefined) return true;
  if (!raw || typeof raw !== "object") return false;
  const allowed = RESILIENCE_FIELDS_BY_FUEL[String(fuel)] ?? [];
  return Object.entries(raw as Record<string, unknown>).every(
    ([key, value]) => {
      if (!allowed.includes(key)) return false;
      if (value === undefined) return true;
      if (key === "designMinTempC") {
        return (
          typeof value === "number" &&
          Number.isFinite(value) &&
          value >= DESIGN_MIN_TEMP_BOUNDS_C.min &&
          value <= DESIGN_MIN_TEMP_BOUNDS_C.max
        );
      }
      if (key === "trackerHailDamageFactor") {
        return (
          typeof value === "number" &&
          Number.isFinite(value) &&
          value > 0 &&
          value <= 1
        );
      }
      return typeof value === "boolean";
    },
  );
}

const GAS_CYCLES: readonly GasCycleType[] = ["simple", "combined", "steam"];

/**
 * A gas plant's turbine arrangement. Optional, so a crafted record without one stays loadable,
 * but when present it must be a known cycle on a gas plant: the dispatch default reads it.
 */
export function validGasCycle(fuel: unknown, raw: unknown): boolean {
  if (raw === undefined) return true;
  return fuel === "Natural Gas" && GAS_CYCLES.includes(raw as GasCycleType);
}

/** Finishes the price check a renewal read before the price index loaded had to skip. */
export function validRenewalPrices(game: GameType): boolean {
  return game.facilities.every(
    (facility) =>
      facility.upgradeInProgress?.upgrade !== "renewal" ||
      validUpgradeInProgress(
        facility.upgradeInProgress,
        facility as unknown as Record<string, unknown>,
        game,
      ),
  );
}

/** A saved retrofit in progress: a known upgrade, a non-negative price and an ordered window. */
export function validUpgradeInProgress(
  raw: unknown,
  facility: Record<string, unknown>,
  game: RepowerContext & Pick<GameType, "seed">,
): boolean {
  if (raw === undefined) return true;
  if (!raw || typeof raw !== "object") return false;
  const upgrade = raw as Record<string, unknown>;
  if (upgrade.upgrade === "renewal") {
    const { cost } = upgrade;
    const previous =
      (facility.renewal as { minute?: number } | undefined)?.minute ??
      facility.minuteOperational;
    const valid =
      Object.keys(upgrade).every((key) =>
        ["upgrade", "cost", "startsMinute", "completesMinute"].includes(key),
      ) &&
      nonNegative(cost) &&
      cost > 0 &&
      nonNegative(upgrade.startsMinute) &&
      Number.isSafeInteger(upgrade.startsMinute) &&
      upgrade.completesMinute === upgrade.startsMinute + MINUTES_PER_MONTH &&
      upgrade.startsMinute <= game.date.minute &&
      game.date.minute < (upgrade.completesMinute as number) &&
      typeof previous === "number" &&
      Number.isFinite(previous) &&
      nonNegative(facility.lifespanYears) &&
      facility.lifespanYears > 0 &&
      upgrade.startsMinute - previous >
        (facility.lifespanYears * 12 * MINUTES_PER_MONTH) / 2 &&
      facility.yearsToBuildLeft === 0 &&
      facility.expansionInProgress === undefined;
    if (!valid) return false;
    // Continue and import read a save before the price index downloads, when
    // there is nothing to re-quote against. Its receipts must still match.
    if (!hasEconomy()) return true;
    // A current-format restore must not turn a forged project price into a
    // cash refund. Re-price the original start, ignoring only the pending work.
    try {
      const source = {
        ...facility,
        upgradeInProgress: undefined,
      } as unknown as FacilityOperatingType;
      return validPaidRenewalCost(
        source,
        {
          ...game,
          date: getDateFromMinute(
            upgrade.startsMinute as number,
            game.startingYear,
          ),
        },
        cost,
      );
    } catch {
      return false;
    }
  }
  const kind = upgrade.upgrade as FacilityUpgradeType;
  if (
    !FACILITY_UPGRADES.includes(kind) ||
    !nonNegative(upgrade.cost) ||
    !nonNegative(upgrade.startsMinute) ||
    !nonNegative(upgrade.completesMinute) ||
    upgrade.completesMinute < upgrade.startsMinute
  )
    return false;
  if (!isCoalRepower(kind)) return true;
  return (
    facility.fuel === "Coal" &&
    facility.peakWh === undefined &&
    facility.yearsToBuildLeft === 0 &&
    !facility.saleRestricted &&
    facility.permanentShutdownMonth === undefined &&
    nonNegative(facility.peakW) &&
    facility.peakW > 0 &&
    nonNegative(upgrade.constructionKgco2eTotal) &&
    nonNegative(upgrade.targetPeakW) &&
    upgrade.constructionKgco2eTotal <= upgrade.targetPeakW * 20 &&
    Number.isSafeInteger(upgrade.startsMinute) &&
    Number.isSafeInteger(upgrade.completesMinute) &&
    validCoalRepowerSchedule(
      game,
      kind,
      facility.peakW,
      upgrade.startsMinute,
      upgrade.completesMinute,
      upgrade.targetPeakW,
    )
  );
}

/** A separate conversion loan can belong to active coal work or the commissioned gas site. */
export function validRepowerLoan(facility: Record<string, unknown>): boolean {
  if (facility.repowerLoan === undefined) return true;
  if (
    !facility.repowerLoan ||
    typeof facility.repowerLoan !== "object" ||
    facility.peakWh !== undefined ||
    facility.yearsToBuildLeft !== 0
  )
    return false;
  const work = facility.upgradeInProgress as
    { upgrade?: unknown; cost?: unknown } | undefined;
  const cost =
    facility.fuel === "Coal" && isCoalRepower(work?.upgrade)
      ? work?.cost
      : facility.fuel === "Natural Gas" &&
          validGasCycle(facility.fuel, facility.gasCycle) &&
          facility.gasCycle !== undefined
        ? facility.buildCost
        : undefined;
  const loan = facility.repowerLoan as Record<string, unknown>;
  const {
    loanAmountLeft: left,
    loanAmountTotal: total,
    loanMonthlyPayment: payment,
    interestRate: rate,
  } = loan;
  return (
    nonNegative(cost) &&
    cost > 0 &&
    nonNegative(total) &&
    total > 0 &&
    Math.abs(total - maxLoanAmount(cost)) <= cost * 1e-9 &&
    nonNegative(left) &&
    left <= total &&
    nonNegative(rate) &&
    nonNegative(payment) &&
    payment > (total * rate) / 12
  );
}

/** A quote's weather hardening and the share of its price the options account for. */
function validResilience(facility: Record<string, unknown>): boolean {
  if (
    facility.resilienceExtraBuildCost !== undefined &&
    (!nonNegative(facility.resilienceExtraBuildCost) ||
      facility.resilienceExtraBuildCost > (facility.buildCost as number))
  )
    return false;
  return validResilienceRecord(facility.fuel, facility.resilience);
}

/** Validate retrofit requests at the reducer boundary. */
export function validRetrofitFacility(
  raw: unknown,
): raw is RetrofitFacilityAction {
  if (!raw || typeof raw !== "object") return false;
  const payload = raw as Record<string, unknown>;
  return (
    Number.isSafeInteger(payload.facilityId) &&
    (payload.facilityId as number) >= 0 &&
    FACILITY_UPGRADES.includes(payload.upgrade as FacilityUpgradeType) &&
    (payload.financed === undefined ||
      (isCoalRepower(payload.upgrade) && typeof payload.financed === "boolean"))
  );
}

/** Validate shopping quotes before the reducer accepts them. */
export function validBuildFacility(raw: unknown): raw is {
  facility: FacilityShoppingType;
  financed: boolean;
} {
  if (!raw || typeof raw !== "object") return false;
  const payload = raw as Record<string, unknown>;
  if (typeof payload.financed !== "boolean") return false;
  if (!payload.facility || typeof payload.facility !== "object") return false;
  const facility = payload.facility as Record<string, unknown>;
  if (
    typeof facility.name !== "string" ||
    !facility.name.length ||
    typeof facility.description !== "string" ||
    typeof facility.available !== "boolean" ||
    ![
      "buildCost",
      "annualOperatingCost",
      "peakW",
      "lifespanYears",
      "yearsToBuild",
    ].every((key) => nonNegative(facility[key])) ||
    facility.peakW === 0 ||
    facility.lifespanYears === 0 ||
    [
      "annualOutputDegradation",
      "minimumStableOutput",
      "costPerStart",
      "assumedStartsPerYear",
      "variableOperatingCostPerMWh",
      "reservoirCapacityWh",
      "hydroWhPerMm",
      "hydroMeanMonthlyInflowWh",
      "viableLocationsRemaining",
      "constructionKgco2ePerW",
      "constructionKgco2ePerWh",
    ].some(
      (key) => facility[key] !== undefined && !nonNegative(facility[key]),
    ) ||
    ["annualOutputDegradation", "minimumStableOutput"].some(
      (key) => typeof facility[key] === "number" && facility[key] > 1,
    ) ||
    (facility.tracksStarts !== undefined &&
      typeof facility.tracksStarts !== "boolean") ||
    // Bounded as well as non-negative. These quotes go straight into the run's emissions and
    // score, so an unbounded value from a crafted quote would poison both. The ceilings sit an
    // order of magnitude above the dirtiest thing buildable (hydro at 2 kgCO2e/W, batteries at
    // 0.08 kgCO2e/Wh), which leaves plenty of headroom for any future technology without letting
    // an arbitrary number through.
    ["constructionKgco2ePerW", "constructionKgco2ePerWh"].some(
      (key) =>
        typeof facility[key] === "number" &&
        facility[key] > MAXIMUM_CONSTRUCTION_KGCO2E[key],
    ) ||
    !validResilience(facility) ||
    !validGasCycle(facility.fuel, facility.gasCycle)
  )
    return false;
  if (
    (facility.name === "Hydro" || facility.fuel === "Hydro") &&
    (facility.name !== "Hydro" ||
      facility.fuel !== "Hydro" ||
      facility.peakWh !== undefined ||
      !Number.isSafeInteger(facility.peakW))
  )
    return false;
  if (facility.name !== "Hydro" && facility.hydroSiteId !== undefined)
    return false;
  if (facility.peakWh !== undefined) {
    return (
      ["peakWh", "maxPeakWh", "roundTripEfficiency", "hourlyLoss"].every(
        (key) => nonNegative(facility[key]),
      ) &&
      (facility.peakWh as number) > 0 &&
      (facility.maxPeakWh as number) > 0 &&
      (facility.peakWh as number) <= (facility.maxPeakWh as number) &&
      (facility.roundTripEfficiency as number) > 0 &&
      (facility.roundTripEfficiency as number) <= 1 &&
      (facility.hourlyLoss as number) <= 1
    );
  }
  return (
    [
      "Coal",
      "Biomass",
      "Wind",
      "Offshore Wind",
      "Airborne Wind",
      "Sun",
      "Natural Gas",
      "Uranium",
      "Oil",
      "Geothermal",
      "Hydro",
    ].includes(facility.fuel as string) &&
    ["maxPeakW", "capacityFactor", "spinMinutes", "btuPerWh"].every((key) =>
      nonNegative(facility[key]),
    ) &&
    (facility.maxPeakW as number) > 0 &&
    (facility.peakW as number) <= (facility.maxPeakW as number) &&
    (facility.capacityFactor as number) <= 1 &&
    (facility.spinMinutes as number) > 0
  );
}
