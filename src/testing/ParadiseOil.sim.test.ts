import { MINUTES_PER_MONTH } from "../helpers/DateTime";
import { runSimulation } from "./Simulator";

const key = "story:105:island-energy:oil-reserve";

function play(peakW: number, option: "market" | "reserve") {
  const result = runSimulation({
    scenarioId: 105,
    difficulty: "Manager",
    seed: 12345,
    dollarsPerkWh: 0.1,
    initialBuild: { name: "Natural Gas CC", peakW, financed: true },
    scenarioResponses: { [key]: option },
  });
  expect(result.violations).toEqual([]);
  expect(result.outcome).toBe("completed");
  const decision = result.storyOccurrences.find((event) => event.key === key);
  expect(decision?.startsMinute).toBe(126 * MINUTES_PER_MONTH);
  expect(decision?.attributes).toMatchObject({
    choice: option,
    cost: option === "reserve" ? 15000000 : 0,
  });
  const shocks = result.storyOccurrences.filter(
    (event) => event.effects.fuelPriceMultipliers?.Oil,
  );
  expect(shocks).toHaveLength(1);
  expect(shocks[0].effects.fuelPriceMultipliers?.Oil).toBeCloseTo(
    option === "reserve" ? 1.225 : 1.45,
  );
  expect(shocks[0].startsMinute).toBe(128 * MINUTES_PER_MONTH);
  expect(shocks[0].endsMinute).toBe(131 * MINUTES_PER_MONTH);
  return result;
}

test("a reserve halves only the September–November surcharge and pays off with substantial oil use", () => {
  const market = play(500e6, "market");
  const reserve = play(500e6, "reserve");
  // August's closing frame already uses the September opening price.
  const savings = (month: number) =>
    market.months[month].expensesFuel - reserve.months[month].expensesFuel;
  expect(savings(126)).toBeCloseTo(0);
  for (const month of [128, 129, 130])
    expect(savings(month)).toBeGreaterThan(0);
  expect(savings(131)).toBeCloseTo(0);
  expect(reserve.finalCash).toBeGreaterThan(market.finalCash);
});

test("a grid that rarely uses oil keeps more cash by declining the reserve", () => {
  const market = play(900e6, "market");
  const reserve = play(900e6, "reserve");
  expect(market.finalCash).toBeGreaterThan(reserve.finalCash);
});
