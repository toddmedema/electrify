import { MINUTES_PER_MONTH } from "../helpers/DateTime";
import {
  STANDARD_BALANCE_PLAYS,
  INTERN_ONE_BUILD_PLAYS,
} from "./BalancePlaybooks";
import { runSimulation } from "./Simulator";
import { expectNoViolations } from "./SimulationTestHelpers";
import { TRANSITION_GRANT_KEY } from "../data/CarbonTransition";

jest.setTimeout(120000);
it.each(["Intern", "CEO"] as const)(
  "funds replacement power through retirement on %s",
  (difficulty) => {
    const base =
      difficulty === "CEO"
        ? STANDARD_BALANCE_PLAYS[100]
        : INTERN_ONE_BUILD_PLAYS[100];
    const result = runSimulation({
      ...base,
      scenarioId: 100,
      difficulty,
      sellFacilityId: undefined,
      sellAtMonth: undefined,
      scheduledActions: base.scheduledActions?.filter(
        (action) => action.type !== "toggle",
      ),
      scenarioResponses: { [TRANSITION_GRANT_KEY]: "retire" },
    });
    expectNoViolations(result);
    expect(
      result.storyOccurrences.find(
        (event) => event.key === TRANSITION_GRANT_KEY,
      )?.attributes.choice,
    ).toBe("retire");
    expect(result.finalFacilities.find((f) => f.fuel === "Coal")?.paused).toBe(
      true,
    );
    expect(result.outcome).toBe("completed");
  },
);

test("replacement ordered after receiving the grant opens before retirement", () => {
  const result = runSimulation({
    scenarioId: 100,
    difficulty: "Intern",
    scheduledActions: [
      {
        month: 13,
        type: "build",
        build: { name: "Natural Gas CC", peakW: 500e6, financed: true },
      },
    ],
    scenarioResponses: { [TRANSITION_GRANT_KEY]: "retire" },
  });
  expectNoViolations(result);
  const replacement = result.finalFacilities.find(
    (f) =>
      f.name === "Natural Gas CC" && f.minuteCreated >= 13 * MINUTES_PER_MONTH,
  );
  expect(replacement?.minuteOperational).toBeLessThan(48 * MINUTES_PER_MONTH);
  expect(result.outcome).toBe("completed");
});
