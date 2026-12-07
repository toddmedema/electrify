import {
  configureStore,
  ThunkAction,
  Action,
  Middleware,
} from "@reduxjs/toolkit";
import { TypedUseSelectorHook, useDispatch, useSelector } from "react-redux";
import { browserNavigationMiddleware } from "./BrowserNavigation";
import savesReducer from "./SaveLibrary";
import { bindRunOutcomeSave, saveSessionMiddleware } from "./SaveSession";
import { registerStore } from "./StoreRegistry";
import cardReducer from "./reducers/Card";
import gameReducer, { facilityCompletionsSince, tick } from "./reducers/Game";
import settingsReducer from "./reducers/Settings";
import { tutorialGateMiddleware } from "./reducers/Tutorial";
import uiReducer, {
  showFacilityCompletionPause,
  showFastForwardBlackouts,
} from "./reducers/UI";
import userReducer, { submitHighscore } from "./reducers/User";
import { logEvent } from "./Globals";
import { recordScenarioPlayed } from "./LocalStorage";
import { multiplayerMiddleware } from "./multiplayer/Registry";
import { invalidateLeaderboards } from "./Leaderboard";
import { victoryOpen } from "./reducers/GameActions";
import type { AppStateType, SpeedType } from "./Types";
import { withLiveTickEffects } from "./SaveEffects";
import type { MonthEndVerdict } from "./helpers/ObjectiveRules";
import { presentMonthEnd } from "./RunEndEffects";
import {
  captureFastForwardBlackouts,
  summarizeFastForwardBlackouts,
} from "./helpers/BlackoutToast";

// Refresh before result subscribers read standings, including losses and guest/custom runs.
// Successful score writes still invalidate again after the remote board changes.
const leaderboardCacheMiddleware: Middleware = () => (next) => (action) => {
  if (victoryOpen.match(action)) invalidateLeaderboards();
  return next(action);
};

const isFastForward = (speed: SpeedType) =>
  speed === "FAST" || speed === "ULTRA";

/** Commissioning pauses and blackout summaries both belong to the live solo clock. */
const liveClockMiddleware: Middleware = (api) => {
  let groupingBlackouts = false;
  return (next) => (action) => {
    if (!tick.match(action)) {
      const result = next(action);
      if (!isFastForward((api.getState() as AppStateType).game.speed))
        groupingBlackouts = false;
      return result;
    }
    const before = api.getState() as AppStateType;
    const { game, settings } = before;
    if (!game.inGame || game.multiplayer || game.speed === "PAUSED")
      return next(action);

    const continuingGroup = groupingBlackouts;
    const saveOutcome = bindRunOutcomeSave();
    let verdict: MonthEndVerdict | undefined;
    const advance = () =>
      withLiveTickEffects(
        {
          monthEnd: (result) => {
            verdict = result;
          },
        },
        () =>
          next(
            settings.autoPauseOnFacilityCompletion === false
              ? action
              : tick(true),
          ),
      );
    const captured = isFastForward(game.speed)
      ? captureFastForwardBlackouts(
          advance,
          continuingGroup && before.ui.fastForwardBlackouts?.ongoing,
        )
      : undefined;
    const result = captured ? captured.result : advance();
    const after = api.getState() as AppStateType;
    if (
      !after.game.inGame ||
      after.ui.evidenceRunId !== before.ui.evidenceRunId
    ) {
      groupingBlackouts = false;
      return result;
    }

    const previous = after.ui.fastForwardBlackouts;
    const settledBatch =
      captured && after.game.date.minute !== game.date.minute;
    const summary = settledBatch
      ? summarizeFastForwardBlackouts(
          continuingGroup ? previous : undefined,
          captured.batch,
        )
      : undefined;
    if (settledBatch) {
      // A quiet tick can keep the burst alive, but doesn't open a new notice.
      groupingBlackouts = !!summary && isFastForward(after.game.speed);
    }
    if (summary && summary !== previous) {
      api.dispatch(showFastForwardBlackouts(summary));
    } else if (
      !summary &&
      previous?.ongoing &&
      game.blackout &&
      !after.game.blackout
    ) {
      api.dispatch(showFastForwardBlackouts({ ...previous, ongoing: false }));
    }

    if (
      settings.autoPauseOnFacilityCompletion !== false &&
      after.game.eventLog !== game.eventLog
    ) {
      const facilityIds = facilityCompletionsSince(
        after.game.eventLog,
        game.eventLog[0]?.id ?? 0,
      );
      if (facilityIds.length)
        api.dispatch(
          showFacilityCompletionPause({
            facilityIds,
            minute: after.game.date.minute,
            resumeSpeed: game.speed,
          }),
        );
    }
    if (verdict) presentMonthEnd(after.game, verdict, saveOutcome);
    return result;
  };
};

export const store = configureStore({
  reducer: {
    saves: savesReducer,
    card: cardReducer,
    game: gameReducer,
    settings: settingsReducer,
    ui: uiReducer,
    user: userReducer,
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware({
      // Timeline/history dominate the state by several orders of magnitude and are replaced only
      // by reducer-owned simulation code. Walking every tick of both after every 1x/12x action
      // made development builds spend more time validating forecasts than running them.
      immutableCheck: {
        ignoredPaths: ["game.timeline", "game.monthlyHistory"],
      },
      // The shared dialog/snackbar layer predates this store and deliberately carries React
      // content and click callbacks. Those values never leave the live UI state, but Redux
      // Toolkit otherwise reports them on every simulation tick, burying actionable warnings
      // under hundreds of identical messages. Keep serializability checks everywhere else.
      serializableCheck: {
        // Snapshots carry the same authoritative timeline excluded from state below. Walking
        // its action payload on every network update can starve renderer heartbeats in dev.
        ignoredActions: [
          "ui/dialogOpen",
          "ui/snackbarOpen",
          "game/multiplayerSnapshot",
        ],
        ignoredPaths: [
          "ui.dialog.message",
          "ui.dialog.action",
          "ui.dialog.secondaryAction",
          "ui.dialog.tertiaryAction",
          "ui.snackbar.action",
          "game.timeline",
          "game.monthlyHistory",
        ],
      },
    }).concat(
      multiplayerMiddleware,
      liveClockMiddleware,
      tutorialGateMiddleware,
      browserNavigationMiddleware,
      leaderboardCacheMiddleware,
      saveSessionMiddleware,
    ),
});

export type AppStore = typeof store;

// Lets the game reducer dispatch follow-up actions without importing this module back
registerStore(store, {
  logEvent,
  recordScenarioPlayed,
  submitHighscore: (submission) => {
    void store.dispatch(submitHighscore(submission));
  },
});

// Use throughout your app instead of plain `useDispatch` and `useSelector`
export const useAppDispatch = () => useDispatch<AppDispatch>();
export const useAppSelector: TypedUseSelectorHook<RootState> = useSelector;

export type AppDispatch = typeof store.dispatch;
export type RootState = ReturnType<typeof store.getState>;
export type AppThunk<ReturnType = void> = ThunkAction<
  ReturnType,
  RootState,
  unknown,
  Action<string>
>;
