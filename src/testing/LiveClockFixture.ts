import { store } from "../Store";
import { loaded, resume, setSpeed, tick as tickAction } from "../reducers/Game";
import { applyPresentation } from "../reducers/Settings";
import { TICK_MS } from "../Constants";
import type { GameType } from "../Types";

/** Resume the fixture and advance through the real live clock middleware. */
export function playOutOnTheStore(state: GameType, untilMonth: number) {
  const { autoPauseOnFacilityCompletion } = store.getState().settings;
  // The loop paces itself off the wall clock, which stands still inside a synchronous test - so
  // the clock is what gets driven here, one tick's worth per dispatch
  let wallClockMs = 0;
  const now = jest
    .spyOn(performance, "now")
    .mockImplementation(() => wallClockMs);
  try {
    // These unattended runs advance to scenario milestones without stopping at commissioning.
    store.dispatch(applyPresentation({ autoPauseOnFacilityCompletion: false }));
    store.dispatch(resume(state));
    store.dispatch(loaded()); // Marks the game live, the way the loading screen does
    store.dispatch(setSpeed("FAST"));
    // Bounded so that a tick loop which stops advancing fails the assertion below rather than
    // hanging the suite
    for (
      let i = 0;
      i < 10000 && store.getState().game.date.monthsElapsed < untilMonth;
      i++
    ) {
      wallClockMs += TICK_MS.FAST * 2;
      store.dispatch(tickAction());
    }
  } finally {
    now.mockRestore();
    store.dispatch(applyPresentation({ autoPauseOnFacilityCompletion }));
  }
  expect(store.getState().game.date.monthsElapsed).toBe(untilMonth);
}
