import type { ChallengeInvitation } from "../Types";
import { createAction } from "@reduxjs/toolkit";
import type { GameType, PolicyChangeType, TutorialActionType } from "../Types";

// UI actions observed by the game are dependency-free: importing the forecasting
// reducer must not initialize navigation, account services or browser storage.
export const navigate = createAction<
  import("../Types").CardNameType | import("../Types").NavigateActionType
>("card/navigate");
export const navigateBack = createAction<
  import("../Types").CardNameType | undefined
>("card/navigateBack");
export const manualHelpOpen = createAction<string>("ui/manualHelpOpen");
export const manualHelpClose = createAction("ui/manualHelpClose");
export const dialogOpen =
  createAction<import("../Types").DialogType>("ui/dialogOpen");
export const dialogClose = createAction("ui/dialogClose");
export const snackbarOpen = createAction<
  string | import("../Types").SnackbarType
>("ui/snackbarOpen");
export const victoryOpen =
  createAction<import("../Types").VictoryType>("ui/victoryOpen");
export const victoryClose = createAction("ui/victoryClose");

export const schedulePolicy = createAction<PolicyChangeType>(
  "game/schedulePolicy",
);
export const cancelPolicy = createAction<PolicyChangeType>("game/cancelPolicy");
export const openPolicyDecision = createAction<string>(
  "game/openPolicyDecision",
);
export const closePolicyDecision = createAction<string>(
  "game/closePolicyDecision",
);

/**
 * The game actions that other slices react to, declared here rather than by the game slice so that
 * Card and UI can listen for them without importing the reducer.
 *
 * Game reaches out to Store (to dispatch follow-up actions) and to Scenarios (which imports Card),
 * so a direct Card -> Game import closes a cycle. Because Card needs these action creators while
 * its own slice is still being built, whichever module happened to load first would find them
 * undefined and the store would fail to assemble. This module imports nothing but Redux Toolkit
 * and types, so nothing can cycle back through it.
 *
 * The type strings are the ones createSlice generated for a slice named "game", so devtools traces
 * and anything matching on action type are unaffected.
 */
export const launchRun = createAction<ChallengeInvitation>("game/launchRun");
export const start = createAction<number>("game/start");
export const loaded = createAction("game/loaded");
/** An authoritative co-op snapshot; the renderer never advances this grid's clock. */
export const multiplayerSnapshot = createAction<GameType>(
  "game/multiplayerSnapshot",
);
/**
 * Ends the scenario. Pass { toScenarioList: true } to land on the scenario list rather than the
 * title screen - what you want after finishing (or failing) a scenario, since the next thing a
 * player wants is another scenario. Request music continuity for a direct end-screen handoff.
 */
export const quit = createAction<
  { toScenarioList?: boolean; continueMusic?: boolean } | undefined
>("game/quit");
/**
 * Restores a saved game slice, then routes to the loading screen the same way start does so that
 * the weather and fuel price CSVs are back in memory before the first tick.
 */
export const resume = createAction<GameType>("game/resume");
export const chooseScenarioResponse = createAction<{
  decisionId: string;
  optionId: string;
}>("game/chooseScenarioResponse");

/**
 * The page (or app) went to the background: pause the clock, remembering the speed it was at.
 * Cordova's pause/resume and visibilitychange both dispatch these from App.tsx, so the game
 * slice -- which owns the tick loop -- reacts without App importing its action creators.
 */
export const pageHidden = createAction("game/pageHidden");
export const pageVisible = createAction("game/pageVisible");
/** System sleep discards every automatic speed restoration; waking needs fresh player input. */
export const systemSuspend = createAction("game/systemSuspend");
export const cloudSavePromptVisible = createAction<boolean>(
  "game/cloudSavePromptVisible",
);

/** Player-acknowledged, tutorial-only stress exercise. */
export const generatorSizeChanged = createAction("game/generatorSizeChanged");
export const prepareStorageReorder = createAction("game/prepareStorageReorder");

export const tutorialViewedMapTool = createAction<TutorialActionType>(
  "tutorial/viewedMapTool",
);
export const tutorialRateCommitted = createAction("tutorial/rateCommitted");
export const tutorialGeneratorPowerChanged = createAction<number>(
  "tutorial/generatorPowerChanged",
);
export const tutorialInspectedMapFacility = createAction<number>(
  "tutorial/inspectedMapFacility",
);

export const beginIntertieStress = createAction("game/beginIntertieStress");

/** A dated acquisition quote, revalidated atomically at the host's tick boundary. */
export const acceptPowerAgreement = createAction<
  import("../Types").AcceptPowerAgreementAction
>("game/acceptPowerAgreement");
export const acquireUtility = createAction<
  import("../Types").AcquireUtilityAction
>("game/acquireUtility");

export const acquireTile =
  createAction<import("../Types").AcquireTileAction>("game/acquireTile");
export const acquireLand =
  createAction<import("../Types").AcquireLandAction>("game/acquireLand");

/** Cash-funded standing capacity; the reducer revalidates the dated quote. */
export const expandFacility = createAction<
  import("../Types").ExpandFacilityAction
>("game/expandFacility");
export const cancelFacilityExpansion = createAction<
  import("../Types").CancelFacilityExpansionAction
>("game/cancelFacilityExpansion");
