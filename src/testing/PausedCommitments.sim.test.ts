import cloneDeep from "lodash.clonedeep";
import { parseSave } from "../SaveGame";
import { updateCustomerRate } from "../helpers/Customers";
import { currentTick } from "../helpers/GameSelectors";
import { pendingScenarioChoice } from "../helpers/ScenarioChoices";
import reducer, { delta, tickState } from "../reducers/Game";
import { chooseScenarioResponse } from "../reducers/GameActions";
import {
  copyOfficialGame,
  officialCommand,
  playOfficialExecution,
} from "./OfficialScenarioExecutionFixtures";
import { runMonths } from "./RunMonths";
import { roundTrip } from "./SaveForgery";

test.each<[number, number, string, string, number, number?]>([
  [101, 71, "reserve", "defer", 10e6],
  [103, 84, "reserve", "market", 4e6],
  [105, 126, "reserve", "market", 15e6],
  [106, 48, "fast-track", "phased", 0, 15e6],
  [113, 29, "overhaul", "defer", 12e6],
  [114, 33, "reduce", "firm", 3e6],
  [117, 120, "survey", "defer", 15000],
])(
  "scenario %i preserves settled delivery when booking a future commitment",
  (scenarioId, month, commit, free, cost, grant = 0) => {
    const { game, violations } = playOfficialExecution(
      scenarioId,
      { throughMonth: month - 1 },
      scenarioId === 117
        ? {
            seed: 611,
            plan: {
              scheduledActions: [
                {
                  month: 0,
                  type: "build",
                  build: { name: "Coal", peakW: 50000, financed: true },
                },
                {
                  month: 80,
                  type: "build",
                  build: { name: "Coal", peakW: 100000, financed: true },
                },
              ],
            },
          }
        : {},
    );
    expect(violations).toEqual([]);
    const before = officialCommand(
      game,
      delta({ dollarsPerkWh: game.dollarsPerkWh + 0.01 }),
    );
    runMonths(before, 1);
    const decisionId = pendingScenarioChoice(before)!.id;
    const answer = (optionId: string) =>
      chooseScenarioResponse({ decisionId, optionId });
    const settled = currentTick(before)!;
    expect(before.date.monthsElapsed).toBe(month);
    expect(before.transmission?.buyingRule).toBe(
      [105, 117].includes(scenarioId) ? undefined : "SHORTAGES",
    );
    expect(before.transmission?.acceptedAgreements ?? []).toEqual([]);
    expect(settled.cash).toBeGreaterThanOrEqual(cost);
    expect(settled.customerRate).not.toBe(settled.customerBillingRate);
    // Reject an unaffordable order atomically. A contribution is available even in debt.
    const short = cloneDeep(before);
    currentTick(short)!.cash = cost - 1;
    const attempted = reducer(short, answer(commit));
    expect(attempted === short).toBe(cost > 0);
    expect(currentTick(attempted)!.cash).toBe(cost - 1 + grant);
    function respond(option: string, fee: number, funding: number) {
      const transfer = funding - fee;
      const after = reducer(before, answer(option));
      const now = currentTick(after)!;
      expect(after.date.minute).toBe(before.date.minute);
      expect(now.customerRate).toBe(settled.customerRate);
      expect(now).toEqual({
        ...settled,
        cash: settled.cash + transfer,
        netWorth: settled.netWorth + transfer,
        expensesOM: settled.expensesOM + fee,
        revenue: settled.revenue + funding,
        revenueGrants: (settled.revenueGrants ?? 0) + funding,
      });
      expect(reducer(after, answer(option))).toBe(after);
      const resumed = parseSave(roundTrip(after))!.game;
      expect(currentTick(resumed)!.customerRate).toBe(settled.customerRate);
      expect(reducer(resumed, answer(option))).toBe(resumed);
      return after;
    }
    const booked = respond(commit, cost, grant);
    // Compare the projection with a real tick. The opening forecast predates pre-roll.
    const uncharged = copyOfficialGame(respond(free, 0, 0));
    tickState(uncharged);
    expect(booked.timeline[1].customerRate).toBe(
      updateCustomerRate(settled.customerRate, settled.customerBillingRate!),
    );
    expect(booked.timeline[1].cash).toBeCloseTo(
      currentTick(uncharged)!.cash + grant - cost,
      3,
    );
  },
);
