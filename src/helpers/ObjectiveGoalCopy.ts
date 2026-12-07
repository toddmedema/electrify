import type { DifficultyType, ScenarioType } from "../Types";
import {
  formatRequiredShare,
  reliabilityRuleText as legacyReliabilityRuleText,
  reliabilityThreshold,
} from "./ObjectiveRules";

export const SOLVENCY_GOAL_TITLE = "Stay solvent";
export const SOLVENCY_GOAL_TEXT = "Don't go bankrupt.";
export const SOLVENCY_GOAL = `${SOLVENCY_GOAL_TITLE}. ${SOLVENCY_GOAL_TEXT}`;
export const RELIABILITY_GOAL_TITLE = "Keep the power flowing";

export const allowedBlackouts = (difficulty: DifficultyType): string =>
  formatRequiredShare(1 - reliabilityThreshold(difficulty));

export function reliabilityGoalText(difficulty: DifficultyType): string {
  return `Don't leave more than ${allowedBlackouts(
    difficulty,
  )} of demand unserved in each of 3 consecutive months.`;
}

export function reliabilityRuleText(
  difficulty: DifficultyType,
  scenario?: Pick<
    ScenarioType,
    "reliabilityFailureDisabled" | "retainCustomersDuringShortages"
  >,
): string {
  return scenario?.reliabilityFailureDisabled
    ? legacyReliabilityRuleText(difficulty, scenario)
    : `${RELIABILITY_GOAL_TITLE}. ${reliabilityGoalText(difficulty)}`;
}
