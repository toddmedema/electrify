import { parseSave, serializeSave } from "./SaveGame";
import { createGame } from "./testing/Simulator";
import gameReducer, {
  delta,
  loaded,
  resume,
  start,
  tickState,
} from "./reducers/Game";
import { createNextState } from "@reduxjs/toolkit";
import { TICK_MINUTES } from "./Constants";
import type { GameType } from "./Types";

jest.setTimeout(60000);

let game: GameType;
beforeAll(() => {
  game = createGame({ scenarioId: 100, seed: 61 });
});

it("starts a new game without inheriting a continued run's forecast-refresh marker", () => {
  const continued = { ...game, rulesChanged: true, runIdentity: undefined };
  const fresh = gameReducer(continued, start(101));
  expect(fresh.rulesChanged).toBeUndefined();
});

it("keeps the forecast-refresh marker through generic gameplay updates", () => {
  const continued = { ...game, rulesChanged: true, runIdentity: undefined };
  const updated = gameReducer(
    continued,
    delta({ rulesChanged: false, dollarsPerkWh: 0.12 }),
  );
  expect(updated.rulesChanged).toBe(true);
  expect(updated.dollarsPerkWh).toBe(0.12);
});

it("refreshes changed-rule future forecasts on resume while preserving recorded progress", () => {
  jest.useFakeTimers();
  try {
    const played = createGame({ scenarioId: 101, seed: 31337 });
    while (played.date.monthsElapsed < 1) tickState(played);
    tickState(played);
    const raw = JSON.parse(JSON.stringify(serializeSave(played)));
    raw.game.runIdentity.compatibilityId = `rules-1-${"0".repeat(64)}`;
    const current = raw.game.timeline.find(
      (t: { minute: number }) => t.minute === played.date.minute,
    );
    current.deferredResidential = [
      {
        energyWh: 3_000_000,
        recoveryStartMinute: played.date.minute + TICK_MINUTES,
        recoveryEndMinute: played.date.minute + TICK_MINUTES + 8 * 60,
      },
    ];
    current.deferredResidentialWh = 3_000_000;
    const reference = JSON.parse(JSON.stringify(raw));
    const originalNext = reference.game.timeline.find(
      (t: { minute: number }) => t.minute > played.date.minute,
    );
    for (const future of raw.game.timeline) {
      if (future.minute > played.date.minute) {
        future.demandW *= 2;
        future.windKph = 12345;
        future.Coal *= 2;
        future.supplyW *= 2;
      }
    }
    const continued = parseSave(raw)!;
    expect(continued).not.toBeNull();
    const recorded = JSON.stringify(
      continued.game.timeline.filter((t) => t.minute <= played.date.minute),
    );
    const history = JSON.stringify(continued.game.monthlyHistory);
    const restored = gameReducer(
      gameReducer(undefined, resume(continued.game)),
      loaded(),
    );
    const next = restored.timeline.find((t) => t.minute > played.date.minute)!;
    const expected = gameReducer(
      gameReducer(undefined, resume(parseSave(reference)!.game)),
      loaded(),
    );
    const expectedNext = expected.timeline.find(
      (t) => t.minute > played.date.minute,
    )!;
    expect(next.demandW).toBe(expectedNext.demandW);
    expect(next.windKph).toBe(expectedNext.windKph);
    expect(next.Coal).toBe(expectedNext.Coal);
    expect(next.windKph).toBe(originalNext.windKph);
    expect(next.Coal).toBe(originalNext.Coal);
    expect(restored.timeline).toEqual(expected.timeline);
    expect(next.supplyW).toBe(expectedNext.supplyW);
    expect(next.supplyByFuel).toEqual(expectedNext.supplyByFuel);
    expect(next.cash).toBe(expectedNext.cash);
    expect(next.deferredResidentialStart).toEqual(current.deferredResidential);
    expect(
      JSON.stringify(
        restored.timeline.filter((t) => t.minute <= played.date.minute),
      ),
    ).toBe(recorded);
    expect(JSON.stringify(restored.monthlyHistory)).toBe(history);
    expect(restored.facilities).toEqual(continued.game.facilities);
    expect(restored.policies).toEqual(continued.game.policies);
    const persisted = parseSave(
      JSON.parse(JSON.stringify(serializeSave(restored))),
    )!;
    const repeated = gameReducer(
      gameReducer(undefined, resume(persisted.game)),
      loaded(),
    );
    expect(serializeSave(repeated).commitmentForecast).toEqual(
      serializeSave(restored).commitmentForecast,
    );
    expect(repeated.timeline).toEqual(restored.timeline);
    const advanced = createNextState(restored, (state) => {
      tickState(state);
    });
    const advancedAgain = createNextState(repeated, (state) => {
      tickState(state);
    });
    expect(advanced.timeline).toEqual(advancedAgain.timeline);
    expect(advanced.monthlyHistory).toEqual(advancedAgain.monthlyHistory);
    expect(advanced.rulesChanged).toBe(true);
  } finally {
    jest.clearAllTimers();
    jest.useRealTimers();
  }
});

it.each([{ valueOf: null, toString: null }, "1", null, -1, 1.5])(
  "rejects malformed regional line ID %p without coercion or throwing",
  (id) => {
    const raw = JSON.parse(JSON.stringify(serializeSave(game)));
    raw.game.transmission.lines = [{ id }];
    expect(() => parseSave(raw)).not.toThrow();
    expect(parseSave(raw)).toBeNull();
  },
);
