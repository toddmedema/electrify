import {
  configureStore,
  ThunkAction,
  Action,
  Middleware,
} from "@reduxjs/toolkit";
import { TypedUseSelectorHook, useDispatch, useSelector } from "react-redux";
import savesReducer from "./SaveLibrary";
import { saveSessionMiddleware } from "./SaveSession";
import { registerStore } from "./StoreRegistry";
import cardReducer, { navigationDestinationMiddleware } from "./reducers/Card";
import gameReducer, { facilityCompletionsSince, tick } from "./reducers/Game";
import settingsReducer from "./reducers/Settings";
import { tutorialGateMiddleware } from "./reducers/Tutorial";
import uiReducer, { showFacilityCompletionPause } from "./reducers/UI";
import userReducer, { submitHighscore } from "./reducers/User";
import { logEvent } from "./Globals";
import { recordScenarioPlayed } from "./LocalStorage";
import { multiplayerMiddleware } from "./multiplayer/Registry";
import { invalidateLeaderboards } from "./Leaderboard";
import { victoryOpen } from "./reducers/GameActions";
import type { AppStateType } from "./Types";

// Refresh before result subscribers read standings, including losses and guest/custom runs.
// Successful score writes still invalidate again after the remote board changes.
const leaderboardCacheMiddleware: Middleware = () => (next) => (action) => {
  if (victoryOpen.match(action)) invalidateLeaderboards();
  return next(action);
};

/** Inject the device preference only into the live browser clock. */
const completionPauseMiddleware: Middleware = (api) => (next) => (action) => {
  if (!tick.match(action)) return next(action);
  const before = api.getState() as AppStateType;
  const { game, settings } = before;
  if (
    !game.inGame ||
    game.multiplayer ||
    game.speed === "PAUSED" ||
    settings.autoPauseOnFacilityCompletion === false
  )
    return next(action);

  const result = next(tick(true));
  const after = api.getState() as AppStateType;
  if (
    after.game.inGame &&
    after.game.eventLog !== game.eventLog &&
    after.ui.evidenceRunId === before.ui.evidenceRunId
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
  return result;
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
      completionPauseMiddleware,
      tutorialGateMiddleware,
      navigationDestinationMiddleware,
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
