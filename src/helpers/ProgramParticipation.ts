import type {
  ParticipationTarget,
  PolicyId,
  PolicyProgramType,
} from "../Types";

export const PARTICIPATION_TARGETS: readonly ParticipationTarget[] = [
  25, 50, 100,
];
export const scalableProgram = (id: PolicyId) =>
  id === "efficiency" ||
  id === "solar" ||
  id === "evCharging" ||
  id === "battery";
export const participationTarget = (
  program?: Pick<PolicyProgramType, "participationTarget">,
): ParticipationTarget => program?.participationTarget ?? 100;
export const targetShare = (
  program?: Pick<PolicyProgramType, "participationTarget">,
) => participationTarget(program) / 100;
export const targetReached = (adoption: number, target = 1) =>
  adoption >= target - 1e-9;
export const canFundTarget = (adoption: number, target = 1) =>
  adoption <= target + 1e-9;

/** Earlier participants are cheaper to recruit. The nominal total cost of reaching the
 * whole modeled pool is unchanged: cumulative normalized cost = 0.65x + 0.35x².
 * Each cohort pays only its own increment; existing installations are never rebilled. */
export const participationCostFactor = (share: number) =>
  0.65 + 0.35 * Math.max(0, Math.min(1, share));
const cumulativeCost = (share: number) =>
  share * participationCostFactor(share);
export const incrementalParticipationCost = (from: number, to: number) =>
  Math.max(0, cumulativeCost(to) - cumulativeCost(from));
