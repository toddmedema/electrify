import cloneDeep from "lodash.clonedeep";
import { DAYS_PER_YEAR } from "../Constants";
import { parseSave, serializeSave } from "../SaveGame";
import {
  facilityAgeYears,
  facilityCashBack,
  facilityOutputFactor,
} from "../helpers/Financials";
import { currentTick } from "../helpers/GameSelectors";
import { retrofitCost } from "../helpers/Retrofit";
import { validateGameCommand } from "../multiplayer/Commands";
import { createGame } from "../testing/Simulator";
import reducer, { renewFacility, resume, tickState } from "./Game";

const scenario = () => createGame({ scenarioId: 102, seed: 4242 });
const year = DAYS_PER_YEAR * 1440;

it("renews equipment once, retains the original site and cannot generate instant resale profit", () => {
  const game = scenario();
  const plant = game.facilities.find((f) => f.peakW === 200000000)!;
  const minute = game.date.minute;
  const cost = retrofitCost(plant, game)!;
  expect(cost).toBeGreaterThan(0);
  const cash = currentTick(game)!.cash;
  const request = { facilityId: plant.id, quotedCost: cost };
  expect(validateGameCommand(game, "renewFacility", request)).toEqual({
    payload: request,
  });
  const after = reducer(game, renewFacility(request));
  const updated = after.facilities.find((f) => f.id === plant.id)!;
  expect(facilityAgeYears(updated, minute)).toBe(0);
  expect(facilityAgeYears(updated, minute + year)).toBe(1);
  expect(updated.minuteOperational).toBe(plant.minuteOperational);
  expect(updated.lifetimeExpenses).toBeCloseTo(plant.lifetimeExpenses + cost);
  expect(currentTick(after)!.cash).toBeCloseTo(cash - cost);
  expect(
    facilityCashBack(updated, minute) - facilityCashBack(plant, minute),
  ).toBeCloseTo(cost);
  expect(reducer(after, renewFacility(request))).toBe(after);
  expect(validateGameCommand(after, "renewFacility", request)).toHaveProperty(
    "error",
  );

  const saved = JSON.parse(JSON.stringify(serializeSave(after)));
  const parsed = parseSave(saved)!;
  expect(parsed).not.toBeNull();
  expect(
    parseSave(JSON.parse(JSON.stringify(serializeSave(parsed.game))))?.game
      .facilities,
  ).toEqual(parsed.game.facilities);
  const continued = cloneDeep(reducer(undefined, resume(parsed.game)));
  const played = cloneDeep(after);
  tickState(continued);
  tickState(played);
  expect(currentTick(continued)?.cash).toBeCloseTo(currentTick(played)!.cash);
  expect(continued.facilities).toEqual(played.facilities);
  const edited = saved.game.facilities.find(
    (f: { id: number }) => f.id === plant.id,
  );
  edited.renewal.minute = minute + 1;
  expect(parseSave(saved)).toBeNull();
  edited.renewal.minute = minute;
  edited.renewal.retainedDepreciation = -1;
  expect(parseSave(saved)).toBeNull();
});

it("rejects a stale price or insufficient cash and restores age-related output at exact cash", () => {
  const game = cloneDeep(createGame({ scenarioId: 108, seed: 4242 }));
  const plant = game.facilities.find((f) => f.annualOutputDegradation)!;
  plant.minuteOperational = game.date.minute - year * plant.lifespanYears;
  const cost = retrofitCost(plant, game)!;
  const request = { facilityId: plant.id, quotedCost: cost };
  expect(facilityOutputFactor(plant, game.date.minute)).toBeLessThan(1);
  currentTick(game)!.cash = cost - 1;
  expect(validateGameCommand(game, "renewFacility", request)).toHaveProperty(
    "error",
  );
  expect(reducer(game, renewFacility(request))).toBe(game);
  const funded = cloneDeep(game);
  currentTick(funded)!.cash = cost;
  expect(
    reducer(funded, renewFacility({ ...request, quotedCost: cost - 1 })),
  ).toBe(funded);
  const after = reducer(funded, renewFacility(request));
  expect(
    facilityOutputFactor(
      after.facilities.find((f) => f.id === plant.id)!,
      game.date.minute,
    ),
  ).toBe(1);
  expect(currentTick(after)!.cash).toBeCloseTo(0);
});
