import { parseSave } from "../SaveGame";
import { currentTick } from "../helpers/GameSelectors";
import {
  STANDARD_BALANCE_PLAYS,
  INTERN_ONE_BUILD_PLAYS,
} from "./BalancePlaybooks";
import { playOfficialExecution } from "./OfficialScenarioExecutionFixtures";
import { roundTrip } from "./SaveForgery";

const key = "story:103:shale-boom:gas-contract";
function play(option: "market" | "reserve", gasFleet: boolean) {
  let opening = 0;
  let premium: number | undefined;
  const { game, violations } = playOfficialExecution(
    103,
    {
      throughMonth: 100,
      choice(state, phase, id) {
        expect(id).toBe(key);
        expect(state.date.monthsElapsed).toBe(84);
        if (phase === "pending") opening = currentTick(state)!.cash;
        else premium = opening - currentTick(state)!.cash;
      },
      monthClose(state) {
        if (state.date.monthsElapsed === 97)
          expect(parseSave(roundTrip(state))).not.toBeNull();
      },
    },
    {
      difficulty: gasFleet ? "CEO" : "Intern",
      plan: {
        ...(gasFleet ? STANDARD_BALANCE_PLAYS : INTERN_ONE_BUILD_PLAYS)[103],
        scenarioResponses: { [key]: option },
      },
    },
  );
  expect(violations).toEqual([]);
  expect(premium).toBeCloseTo(option === "market" ? 0 : 4e6, 4);
  expect(
    game.worldEvents.occurrences
      .filter((event) => event.definitionId.endsWith("freeze-warning"))
      .map((event) => event.definitionId),
  ).toEqual([
    option === "reserve"
      ? "shale-boom:reserved-freeze-warning"
      : "shale-boom:freeze-warning",
  ]);
  const freezes = game.worldEvents.occurrences.filter((event) =>
    ["shale-boom:freeze", "shale-boom:freeze-reserved"].includes(
      event.definitionId,
    ),
  );
  expect(freezes).toHaveLength(1);
  expect(game.worldEvents.active.map((event) => event.key)).toEqual([
    "story:103:shale-boom:regional-glut",
  ]);
  return { cash: currentTick(game)!.cash, freeze: freezes[0] };
}

it("reserving winter gas halves both freeze penalties for gas plants, without stacking the two contracts", () => {
  const market = play("market", true);
  const reserved = play("reserve", true);
  expect(market.freeze.effects).toMatchObject({
    fuelPriceMultipliers: { "Natural Gas": 2.1 },
    facilityOutputMultipliersByFuel: { "Natural Gas": 0.6 },
  });
  expect(reserved.freeze.effects).toMatchObject({
    fuelPriceMultipliers: { "Natural Gas": 1.55 },
    facilityOutputMultipliersByFuel: { "Natural Gas": 0.8 },
  });
  expect(reserved.freeze.attributes.effectiveGasPriceMultiplier).toBeCloseTo(
    1.24,
  );
  expect(reserved.cash).toBeGreaterThan(market.cash);
});

it("a coal fleet avoids a wasted reservation fee by buying on the market", () => {
  expect(play("market", false).cash).toBeGreaterThan(
    play("reserve", false).cash,
  );
});
