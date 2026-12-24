import { getTimeFromTimeline } from "../helpers/DateTime";
import { parseSave } from "../SaveGame";
import { STANDARD_BALANCE_PLAYS } from "./BalancePlaybooks";
import { playOfficialExecution } from "./OfficialScenarioExecutionFixtures";
import { roundTrip } from "./SaveForgery";
import type { GameType } from "../Types";

const key = "story:114:kariba-drought:mine-contract";
const now = (game: GameType) =>
  getTimeFromTimeline(game.date.minute, game.timeline)!;

function play(
  option: "firm" | "reduce",
  name: "Natural Gas Peaker" | "Oil" = "Oil",
) {
  const mining: number[] = [];
  let before = 0,
    charge = 0;
  const { game, violations } = playOfficialExecution(
    114,
    {
      choice(state, phase, id) {
        expect(id).toBe(key);
        expect(state.date.monthsElapsed).toBe(33);
        if (phase === "pending") before = now(state).cash;
        else charge = before - now(state).cash;
      },
      monthClose(state) {
        const month = state.date.monthsElapsed;
        mining[month] = now(state).demandByType.Mining;
        if (month === 48) expect(parseSave(roundTrip(state))).not.toBeNull();
      },
    },
    {
      plan: {
        ...STANDARD_BALANCE_PLAYS[114],
        initialBuild: { name, peakW: 150e6, financed: true },
        scenarioResponses: { [key]: option },
      },
    },
  );
  expect(violations).toEqual([]);
  expect(game.date.monthsElapsed).toBe(72);
  return { mining, charge, cash: now(game).cash };
}

test("the Copperbelt contract buys 25 MW of relief only during the 2015–16 drought", () => {
  const firm = play("firm");
  const reduced = play("reduce");
  expect(reduced.cash).toBeGreaterThan(firm.cash);
  expect(firm.charge).toBe(0);
  expect(reduced.charge).toBeCloseTo(3000000, 4);
  for (let month = 34; month <= 61; month++) {
    expect(firm.mining[month] - reduced.mining[month]).toBeCloseTo(
      month >= 36 && month < 60 ? 25000000 : 0,
      4,
    );
  }
});

test("with cheaper gas covering the drought, keeping the mine sales pays more", () => {
  expect(play("firm", "Natural Gas Peaker").cash).toBeGreaterThan(
    play("reduce", "Natural Gas Peaker").cash,
  );
});
