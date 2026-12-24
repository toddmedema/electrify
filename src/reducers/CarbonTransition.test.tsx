import { facilityCashBack } from "../helpers/Financials";
import { formatMoneyConcise, formatWatts } from "../helpers/Format";
import cloneDeep from "lodash.clonedeep";
import { createGame } from "../testing/Simulator";
import { runMonths } from "../testing/SimulationTestHelpers";
import { pendingScenarioChoice } from "../helpers/ScenarioChoices";
import { currentTick } from "../helpers/GameSelectors";
import { roundTrip } from "../testing/SaveForgery";
import { parseSave } from "../SaveGame";
import reducer, { sellFacility, togglePauseFacility } from "./Game";
import { chooseScenarioResponse } from "./GameActions";
import type { GameType } from "../Types";

const coal = (game: GameType) =>
  game.facilities.find((f) => f.startingAssetId === "scenario-100-coal")!;
function offer() {
  const game = cloneDeep(
    createGame({ scenarioId: 100, seed: 12345, difficulty: "CEO" }),
  );
  runMonths(game, 12);
  expect(pendingScenarioChoice(game)).toBeDefined();
  return game;
}
const choose = (optionId: string) =>
  chooseScenarioResponse({
    decisionId: "story:100:carbon-fee-ratchet:transition-grant",
    optionId,
  });

test("a grant locks the original plant, pays once and retires it when the fee rises", () => {
  const before = offer();
  const prompt = pendingScenarioChoice(before)!.message;
  expect(prompt).toContain(formatWatts(coal(before).peakW));
  expect(prompt).toContain(
    formatMoneyConcise(facilityCashBack(coal(before), before.date.minute)),
  );
  const funded = reducer(before, choose("retire"));
  const id = coal(funded).id;
  expect(currentTick(funded)!.cash - currentTick(before)!.cash).toBeCloseTo(
    205e6,
  );
  expect(reducer(funded, choose("retire"))).toBe(funded);
  expect(reducer(funded, sellFacility(id))).toBe(funded);
  const save = parseSave(roundTrip(funded));
  expect(save).not.toBeNull();
  const game = save!.game;
  runMonths(game, 35);
  expect(coal(game).paused).not.toBe(true);
  runMonths(game, 1);
  expect(game.date.year).toBe(2024);
  expect(coal(game).paused).toBe(true);
  expect(reducer(game, togglePauseFacility(id))).toBe(game);
  expect(parseSave(roundTrip(game))).not.toBeNull();
  for (const key of ["saleRestricted", "permanentShutdownMonth"] as const) {
    const forged = roundTrip(game);
    delete coal(forged.game)[key];
    expect(parseSave(forged)).toBeNull();
  }
  const missing = roundTrip(game);
  missing.game.facilities = missing.game.facilities.filter(
    (f: { id: number }) => f.id !== id,
  );
  expect(parseSave(missing)).toBeNull();
});

test("declining preserves sale rights and a sold plant earns no grant", () => {
  const before = offer();
  const id = coal(before).id;
  const declined = reducer(before, choose("flexible"));
  expect(currentTick(declined)!.cash).toBe(currentTick(before)!.cash);
  expect(coal(reducer(declined, sellFacility(id)))).toBeUndefined();
  const sold = reducer(before, sellFacility(id));
  expect(pendingScenarioChoice(sold)?.options.map((o) => o.id)).toEqual([
    "flexible",
  ]);
  expect(reducer(sold, choose("retire"))).toBe(sold);
  expect(
    pendingScenarioChoice(reducer(sold, choose("flexible"))),
  ).toBeUndefined();
});
