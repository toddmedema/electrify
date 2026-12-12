import { summarizeHistory } from "../helpers/DateTime";
import {
  computeScoreBreakdown,
  startingDollarRevenue,
  totalScore,
} from "../helpers/Scoring";
import { expectNoViolations } from "./SimulationTestHelpers";
import { runSimulation, type SimResultType } from "./Simulator";

function scoreRun(result: SimResultType) {
  const history = [...result.months].reverse();
  return totalScore(
    computeScoreBreakdown(
      result.scenario,
      summarizeHistory(history),
      startingDollarRevenue(
        history,
        result.scenario.startingYear,
        result.options.seed,
      ),
    ),
  );
}

it("scores a funded Wildfire Emergency win on Easy at zero or higher", () => {
  const result = runSimulation({
    scenarioId: 111,
    difficulty: "Employee",
    seed: 12345,
    scheduledActions: [
      { month: 0, type: "rate", dollarsPerkWh: 0.05 },
      {
        month: 10,
        type: "build",
        build: { name: "Solar", peakW: 8e6, financed: true },
      },
    ],
  });
  expectNoViolations(result);
  expect(result.builds).toHaveLength(1);
  expect(result.outcome).toBe("completed");
  expect(scoreRun(result)).toBeGreaterThanOrEqual(0);
});
