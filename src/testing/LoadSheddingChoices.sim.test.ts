import { STANDARD_BALANCE_PLAYS } from "./BalancePlaybooks";
import { runSimulation } from "./Simulator";
import { expectNoViolations } from "./SimulationTestHelpers";

test("a 40 MW oil reserve lets a CEO bridge the outage and recover the overhaul cost", () => {
  const play = STANDARD_BALANCE_PLAYS[113];
  function simulate(option: "overhaul" | "defer") {
    const result = runSimulation({
      ...play,
      scenarioId: 113,
      difficulty: "CEO",
      scheduledActions: [
        ...play.scheduledActions!,
        {
          month: 2,
          type: "build",
          build: { name: "Oil", peakW: 40e6, financed: true },
        },
      ],
      scenarioResponses: { "story:113:load-shedding:maintenance-plan": option },
    });
    expectNoViolations(result);
    expect(result.outcome).toBe("completed");
    return {
      cash: result.finalCash,
      unserved: result.months
        .slice(36)
        .reduce((sum, m) => sum + m.demandWh - m.supplyWh, 0),
    };
  }
  const repaired = simulate("overhaul");
  const deferred = simulate("defer");
  expect(repaired.cash).toBeGreaterThan(deferred.cash);
  expect(repaired.unserved).toBeLessThan(deferred.unserved);
}, 30000);
