import { SCENARIO_CHOICES } from "../data/ScenarioChoices";
import { SCENARIOS } from "../data/Scenarios";
import { runSimulation, SimOptionsType, SimResultType } from "./Simulator";

export { runMonths } from "./RunMonths";

/** Ordinary objective scenarios; recovery scoring has its own balance comparisons. */
export const ECONOMICS_SCENARIOS = SCENARIOS.filter(
  (scenario) => !scenario.tutorialSteps && !scenario.reliabilityFailureDisabled,
);

export function baselineMeaningfulChoices(
  scenarioId: number,
  result: SimResultType,
) {
  return SCENARIO_CHOICES.filter((choice) => {
    if (
      choice.scenarioId !== scenarioId ||
      choice.atMonth >= result.months.length
    )
      return false;
    // State-priced bulk work has no meaningful static price. Read the branch actually taken.
    const receipt = result.storyOccurrences.find(
      (event) => event.key === choice.id,
    );
    const option = choice.options.find(
      (option) => option.id === receipt?.attributes.choice,
    );
    if (!option || option.meaningful === false) return false;
    const work = receipt?.attributes.retrofitFacilityIds;
    return !Array.isArray(work) || work.length > 0;
  }).length;
}

/**
 * runSimulation, remembering each result for the rest of the test file. Runs are a pure function
 * of their options, so tests in one file that need the same playthrough share a single run.
 * Callers must treat the result as read-only.
 */
const simulationResults = new Map<string, SimResultType>();
export function runSimulationOnce(options: SimOptionsType): SimResultType {
  // Sorted keys, so the same options spread in a different order still share a run
  const key = JSON.stringify(options, (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : value,
  );
  let result = simulationResults.get(key);
  if (!result) {
    result = runSimulation(options);
    simulationResults.set(key, result);
  }
  return result;
}

function describeViolations(result: SimResultType): string {
  return result.violations
    .map((v) => `\n  [${v.rule}] ${v.when}: ${v.detail}`)
    .join("");
}

export function expectNoViolations(result: SimResultType) {
  expect(
    `${result.violationCount} violations${describeViolations(result)}`,
  ).toBe("0 violations");
}
