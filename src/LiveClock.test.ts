import { openEvidence } from "./helpers/Evidence";
import { store } from "./Store";
import { MINUTES_PER_MONTH } from "./helpers/DateTime";
import { loaded, quit, resume, setSpeed, tick } from "./reducers/Game";
import {
  advanceThroughMonth,
  cancelMonthAdvance,
  setPlanningMonth,
  setPlanningComparison,
} from "./reducers/UI";
import { createGame } from "./testing/Simulator";
import { canAdvanceThroughMonth } from "./LiveClock";
import type { GameType } from "./Types";

let wall = 0;
beforeEach(() => {
  jest.useFakeTimers();
  wall = 0;
  jest.spyOn(performance, "now").mockImplementation(() => wall);
  store.dispatch(resume(createGame({ scenarioId: 100, seed: 188 })));
  store.dispatch(loaded());
  store.dispatch(setPlanningMonth(0));
});
afterEach(() => {
  store.dispatch(quit());
  jest.restoreAllMocks();
  jest.useRealTimers();
});

function catchUp() {
  wall += 1000;
  store.dispatch(tick());
}

it("caps a catch-up batch at the settled month and retains its frozen comparison", () => {
  const outcome = { minimumMarginW: 1, unservedWh: 2, closingCash: 3 };
  const estimate = {
    month: 0,
    financed: false,
    commissionedMinute: 15,
    baseline: outcome,
    proposed: outcome,
  };
  store.dispatch(setPlanningComparison(estimate));
  store.dispatch(advanceThroughMonth(0));
  expect(store.getState().game.speed).toBe("FAST");
  catchUp();
  expect(store.getState().game.date.minute).toBeLessThan(MINUTES_PER_MONTH);
  catchUp();
  const { game, ui } = store.getState();
  expect(game.date.minute).toBe(MINUTES_PER_MONTH);
  expect(game.monthlyHistory[0].month).toBe(1);
  expect(game.speed).toBe("PAUSED");
  expect(ui.advanceMonth).toBeUndefined();
  expect(ui.completedAdvance).toBe(0);
  expect(ui.planningComparison).toEqual(estimate);
  store.dispatch(advanceThroughMonth(0));
  expect(store.getState().game.speed).toBe("PAUSED");
  store.dispatch(setPlanningMonth(1));
  store.dispatch(setPlanningComparison(estimate));
  expect(store.getState().ui.planningComparison).toBeUndefined();
});

it("requires an explicit resume after interruption and pauses on cancel or pin change", () => {
  store.dispatch(advanceThroughMonth(0));
  catchUp();
  store.dispatch(setSpeed("PAUSED"));
  const stopped = store.getState().game.date.minute;
  store.dispatch(setSpeed("FAST"));
  catchUp();
  expect(store.getState().game.date.minute).toBe(stopped);
  expect(store.getState().ui.advanceMonth).toBe(0);
  store.dispatch(advanceThroughMonth(0));
  expect(store.getState().game.speed).toBe("FAST");
  store.dispatch(cancelMonthAdvance());
  expect(store.getState().game.speed).toBe("PAUSED");
  expect(store.getState().ui.advanceMonth).toBeUndefined();
  store.dispatch(advanceThroughMonth(0));
  store.dispatch(setPlanningMonth(undefined));
  expect(store.getState().game.speed).toBe("PAUSED");
  expect(store.getState().ui.advanceMonth).toBeUndefined();
});

it("rejects ineligible and unpinned targets", () => {
  const game = store.getState().game;
  expect(canAdvanceThroughMonth({ ...game, scenarioId: 0 }, 0)).toBe(false);
  expect(
    canAdvanceThroughMonth(
      { ...game, multiplayer: {} as GameType["multiplayer"] },
      0,
    ),
  ).toBe(false);
  expect(canAdvanceThroughMonth(game, 0.5)).toBe(false);
  expect(canAdvanceThroughMonth(game, 143)).toBe(true);
  expect(canAdvanceThroughMonth(game, 144)).toBe(false);
  expect(canAdvanceThroughMonth(game, 99999999)).toBe(false);
  store.dispatch(advanceThroughMonth(1));
  expect(store.getState().ui.advanceMonth).toBeUndefined();
  expect(store.getState().game.speed).toBe("PAUSED");
});

it("inspects another warning without replacing a running target", () => {
  store.dispatch(advanceThroughMonth(0));
  store.dispatch(
    openEvidence({
      card: "INSIGHTS",
      layer: "SPARE_CAPACITY",
      planningMonth: 1,
    }),
  );
  expect(store.getState().ui.advanceMonth).toBe(0);
  expect(store.getState().ui.planningMonth).toBe(0);
  expect(store.getState().game.speed).toBe("FAST");
  expect(store.getState().ui.evidenceRequest?.target).toMatchObject({
    planningMonth: 1,
  });
});
