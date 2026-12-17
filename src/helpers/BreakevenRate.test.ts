import { emptyTransmissionState } from "../data/AdjacentMarkets";
import { publicRateCap } from "./Customers";
import { createGame } from "../testing/Simulator";
import { annualRateForecast, breakevenRate } from "./BreakevenRate";

it.each([100, 107])(
  "quotes the first profitable tenth of a cent in scenario %i",
  (scenarioId) => {
    const game = createGame({ scenarioId, seed: 123 });
    const before = JSON.stringify(game);
    const max = publicRateCap(
      game.dollarsPerkWh,
      game.date,
      game.startingYear,
      game.seed,
    );
    const rate = breakevenRate(game, max);
    expect(typeof rate).toBe("number");
    if (typeof rate !== "number") return;
    expect(annualRateForecast(game, rate)!.profit).toBeGreaterThanOrEqual(0);
    expect(annualRateForecast(game, rate - 0.001)!.profit).toBeLessThan(0);
    expect(breakevenRate(game, rate - 0.001)).toBe("above-range");
    expect(JSON.stringify(game)).toBe(before);
  },
);

it("does not offer a price without electricity sales", () => {
  const game = createGame({ scenarioId: 107, seed: 123 });
  game.facilities = [];
  game.transmission = { ...emptyTransmissionState(), buyingRule: "NONE" };
  expect(breakevenRate(game, 0.048)).toBe("unavailable");
});
