import type {
  GameType,
  PolicyId,
  PolicyProgramType,
  ParticipationTarget,
} from "../Types";
import { getInflationIndex } from "../data/Economy";
import {
  MANAGED_CHARGING,
  managedChargingAnnualCost,
} from "../data/ElectricVehicles";
import {
  CUSTOMER_BATTERIES,
  homeBatteryProgramAvailable,
} from "../data/CustomerBatteries";
import {
  customerBatteryFleet,
  batteryMonthlyCompensation,
} from "./CustomerBatteries";
import { getDateFromMinute, MINUTES_PER_MONTH } from "./DateTime";
import { programCustomers } from "./ProgramCustomers";
import { managedChargingShiftableW } from "./ManagedCharging";
import {
  participationCostFactor,
  targetShare,
  targetReached,
} from "./ProgramParticipation";

// Shifting 0.5% of peak load can cover 5% of a reference shortfall of 10% of peak.
// Measure the existing demand profile so a large EV fleet alone cannot unlock a tiny offer.
const MIN_EV_SHIFTABLE_PEAK_SHARE = 0.005;

export type FlexibilityPolicyId = "evCharging" | "battery";
export const FLEXIBILITY_IDS: FlexibilityPolicyId[] = ["evCharging", "battery"];
export const isFlexibilityPolicy = (id: PolicyId): id is FlexibilityPolicyId =>
  id === "evCharging" || id === "battery";
export const flexibilityMonths = (id: FlexibilityPolicyId) =>
  id === "battery"
    ? CUSTOMER_BATTERIES.buildoutMonths
    : MANAGED_CHARGING.enrollmentMonths;
/** Enrollment and cohort expiry are identical in monthly settlement and the UI quote. */
export function advanceFlexibilityEnrollment(
  program: PolicyProgramType,
  id: FlexibilityPolicyId,
  month: number,
) {
  if (
    id === "battery" &&
    program.installs?.length &&
    program.installs[0][0] <= month - CUSTOMER_BATTERIES.endLifeMonths
  ) {
    program.installs = program.installs.filter(
      ([joined]) => joined > month - CUSTOMER_BATTERIES.endLifeMonths,
    );
    program.adoption = Math.min(
      1,
      program.installs.reduce((sum, [, share]) => sum + share, 0),
    );
    delete program.completedMonth;
  }
  if (
    program.tier !== "On" ||
    targetReached(program.adoption, targetShare(program))
  )
    return;
  const increment = Math.min(
    targetShare(program) - program.adoption,
    1 / flexibilityMonths(id),
  );
  (program.installs ??= []).push([month, increment]);
  program.adoption += increment;
  if (targetReached(program.adoption, targetShare(program)))
    program.adoption = targetShare(program);
}
/** Forecast only enrollment (not dispatch) for the selected funded target. */
export function quoteFlexibilityEnrollment(
  program: PolicyProgramType,
  id: FlexibilityPolicyId,
  startMonth: number,
  target: ParticipationTarget,
) {
  const proposed: PolicyProgramType = {
    ...program,
    tier: "On",
    participationTarget: target,
    installs: (program.installs ?? []).slice(),
  };
  let finish = startMonth;
  for (
    let month = startMonth;
    month < startMonth + flexibilityMonths(id);
    month++
  ) {
    advanceFlexibilityEnrollment(proposed, id, month);
    finish = month;
    if (targetReached(proposed.adoption, target / 100)) break;
  }
  return { proposed, finish };
}
const yearAt = (game: GameType, month: number) =>
  game.startingYear + Math.floor(month / 12);
export function flexibilityAvailable(
  game: GameType,
  id: FlexibilityPolicyId,
  month = game.date.monthsElapsed,
): boolean {
  const year = yearAt(game, month);
  if (id === "battery") return homeBatteryProgramAvailable(year);
  let peakW = 0;
  let transportW = 0;
  for (const tick of game.timeline) {
    peakW = Math.max(peakW, tick.demandW);
    transportW += tick.demandByType.Transportation;
  }
  return (
    peakW > 0 &&
    managedChargingShiftableW(
      transportW / game.timeline.length,
      programCustomers(game),
      year,
      game.location,
    ) >=
      peakW * MIN_EV_SHIFTABLE_PEAK_SHARE
  );
}
export function flexibilityMonthlyCost(
  game: GameType,
  id: FlexibilityPolicyId,
  month: number,
  representedTransportationW?: number,
): number {
  const program = game.policies?.programs[id];
  if (!program || program.tier === "Off") return 0;
  const customers = programCustomers(game);
  const cost =
    id === "evCharging"
      ? managedChargingAnnualCost(
          customers,
          yearAt(game, month),
          game.location,
          MANAGED_CHARGING.maxEnrollment * program.adoption,
          representedTransportationW ??
            (game.timeline.length
              ? game.timeline.reduce(
                  (sum, tick) => sum + tick.demandByType.Transportation,
                  0,
                ) / game.timeline.length
              : 0),
        ) / 12
      : batteryMonthlyCompensation(
          customerBatteryFleet(
            program,
            month,
            game.startingYear,
            customers,
            game.location,
          ),
        );
  return (
    cost *
    participationCostFactor(program.adoption) *
    getInflationIndex(
      getDateFromMinute(month * MINUTES_PER_MONTH, game.startingYear),
      game.startingYear,
      game.seed,
    )
  );
}
