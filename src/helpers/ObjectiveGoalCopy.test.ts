import { reliabilityRuleText, SOLVENCY_GOAL } from "./ObjectiveGoalCopy";
import type { DifficultyType } from "../Types";

test.each<[DifficultyType, string]>([
  ["Intern", "10%"],
  ["Employee", "5%"],
  ["Manager", "3%"],
  ["VP", "1%"],
  ["CEO", "0.5%"],
])(
  "%s states the unserved share rather than the supply target",
  (difficulty, share) => {
    expect(reliabilityRuleText(difficulty)).toBe(
      `Keep the power flowing. Don't leave more than ${share} of demand unserved in each of 3 consecutive months.`,
    );
  },
);

test("solvency and no-minimum reliability are separate goals", () => {
  expect(SOLVENCY_GOAL).toBe("Stay solvent. Don't go bankrupt.");
  expect(
    reliabilityRuleText("Employee", {
      reliabilityFailureDisabled: true,
      retainCustomersDuringShortages: true,
    }),
  ).toBe(
    "No minimum reliability requirement. Blackouts reduce your score, but do not end the run.",
  );
});
