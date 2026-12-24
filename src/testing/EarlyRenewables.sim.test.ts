import { MINUTES_PER_MONTH } from "../helpers/DateTime";
import { GENERATORS } from "../data/Facilities";
import { pendingScenarioChoice } from "../helpers/ScenarioChoices";
import { currentTick } from "../helpers/GameSelectors";
import { parseSave } from "../SaveGame";
import { STANDARD_BALANCE_PLAYS } from "./BalancePlaybooks";
import { playOfficialExecution } from "./OfficialScenarioExecutionFixtures";
import { roundTrip } from "./SaveForgery";
import type { GameType } from "../Types";

const key = "story:101:renewables-scale:early-orders";

function prices(game: GameType, peakW: number) {
  const quotes = GENERATORS(game, peakW, [20], [500]);
  const cost = (name: string) => {
    const quote = quotes.find((item) => item.name === name)!;
    return quote.buildCost - (quote.landCost ?? 0);
  };
  return {
    solar: cost("Solar"),
    wind: cost("Wind"),
    gas: cost("Natural Gas CC"),
  };
}

function play(option: string) {
  const orderMonth = option === "reserve" ? 72 : 84;
  const orders = new Map<number, ReturnType<typeof prices>>();
  let before = 0;
  let paid: number | undefined;
  let small = 0;
  const { game, violations } = playOfficialExecution(
    101,
    {
      choice(state, phase, id) {
        expect(id).toBe(key);
        expect(state.date.monthsElapsed).toBe(71);
        if (phase === "pending") {
          expect(pendingScenarioChoice(state)?.message).toContain(
            "20% off solar and 6% off onshore wind",
          );
          before = currentTick(state)!.cash;
        } else {
          paid = before - currentTick(state)!.cash;
          orders.set(71, prices(state, 100e6));
        }
      },
      monthClose(state) {
        const month = state.date.monthsElapsed;
        if ([72, 83, 84].includes(month))
          orders.set(month, prices(state, 100e6));
        if (month === 72) {
          small = prices(state, 1e6).wind;
          expect(parseSave(roundTrip(state))).not.toBeNull();
        }
      },
    },
    {
      plan: {
        ...STANDARD_BALANCE_PLAYS[101],
        scheduledActions: [
          ...STANDARD_BALANCE_PLAYS[101].scheduledActions!,
          {
            month: orderMonth,
            type: "build",
            build: { name: "Solar", peakW: 100e6, financed: true },
          },
        ],
        scenarioResponses: { [key]: option },
      },
    },
  );
  expect(violations).toEqual([]);
  expect(game.date.monthsElapsed).toBe(144);
  const solar = game.facilities.find((f) => f.name === "Solar")!;
  expect(solar.minuteCreated).toBe(orderMonth * MINUTES_PER_MONTH);
  expect(solar.buildCost - (solar.landCost ?? 0)).toBeCloseTo(
    orders.get(orderMonth)!.solar,
    2,
  );
  expect(solar.yearsToBuildLeft).toBe(0);
  return { orders, paid, small, online: solar.minuteOperational! };
}

test("a renewable reservation buys one year of cheaper orders and can lose money on a small project", () => {
  const deferred = play("defer");
  expect(deferred.paid).toBe(0);
  const reserve = play("reserve");
  expect(reserve.online).toBeLessThan(deferred.online);
  expect(reserve.paid).toBeCloseTo(10000000, 3);
  expect(reserve.orders.get(71)).toEqual(deferred.orders.get(71));
  for (const month of [72, 83]) {
    const full = deferred.orders.get(month)!;
    const early = reserve.orders.get(month)!;
    expect(early.solar / full.solar).toBeCloseTo(0.8);
    expect(early.wind / full.wind).toBeCloseTo(0.94);
    expect(early.gas).toBe(full.gas);
  }
  expect(reserve.orders.get(84)).toEqual(deferred.orders.get(84));
  expect(deferred.small - reserve.small).toBeLessThan(reserve.paid!);
  expect(
    deferred.orders.get(72)!.solar - reserve.orders.get(72)!.solar,
  ).toBeGreaterThan(reserve.paid!);
});
