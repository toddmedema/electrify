import {
  createAction,
  createReducer,
  type UnknownAction,
} from "@reduxjs/toolkit";
import reducer, {
  setSpeed,
  continueLegacyCampaign,
  initGame,
  tick,
} from "./reducers/Game";
import {
  chooseScenarioResponse,
  navigate,
  navigateBack,
  manualHelpOpen,
  manualHelpClose,
  cloudSavePromptVisible,
  systemSuspend,
  pageHidden,
  pageVisible,
  dialogOpen,
  dialogClose,
  openPolicyDecision,
  closePolicyDecision,
  victoryOpen,
  victoryClose,
  resume,
  quit,
  start,
  launchRun,
} from "./reducers/GameActions";
import { isRankedScenarioId } from "./data/Scenarios";
import {
  isLegacyCampaignScenario,
  LEGACY_CAMPAIGN_ID,
} from "./data/LegacyCampaign";
import { scoreVersionForScenario } from "./helpers/ScoreSeason";
import { pendingScenarioChoice } from "./helpers/ScenarioChoices";
import type { GameType, SpeedType } from "./Types";

/** Keep a deliberate pause after dismissing a clock-blocking notice. */
export const keepClockPaused = createAction("live/keepClockPaused");

/** The window owns its nested pause controls. They never enter a save or a worker. */
export function createLiveGameReducer() {
  // Only for restoring speed after a blocking dialog (bankrupt/fired/win) closes -- NOT used to
  // decide whether the tick loop needs restarting, since state.speed can change without going
  // through setSpeed (e.g. dialogClose below), which would desync a "previous speed" comparison.
  let speedBeforeDialog = "PAUSED" as SpeedType;
  let dialogBlocksSpeed = false;
  // Same idea for full-screen decision cards over a game that would otherwise keep ticking.
  // Undefined whenever a card isn't what paused us, so leaving one never resumes a deliberate
  // pause. Construction catalogs belong here too: the quote should not change while it is read.
  let speedBeforeBlockingCard: SpeedType | undefined;
  // The construction catalogs show the speed control, so the player may change speed while one is
  // open. Every other blocking card keeps the clock frozen until it closes.
  let blockingCardAllowsSpeed = false;
  let speedBeforeManualHelp: SpeedType | undefined;
  let speedBeforeCloudSavePrompt: SpeedType | undefined;
  // While hidden, pause owners read and update this foreground speed; the real clock stays
  // paused even if a dialog or card opens or closes before the page returns.
  let speedBeforeHidden: SpeedType | undefined;
  const BLOCKING_CARDS = new Set([
    "CAMPAIGN",
    "MAIN_MENU",
    "ACHIEVEMENTS",
    "SAVED_GAMES",
    "MODS",
    "MANUAL",
    "BUILD_GENERATORS",
    "BUILD_STORAGE",
    "BUILD_INTERTIES",
    "CHALLENGE",
    "NEW_GAME",
    "NEW_GAME_DETAILS",
    "CUSTOM_GAME",
    "DATA_CENTER_SETUP",
  ]);
  // Backgrounding is an outer pause: UI transitions still update the speed to restore,
  // but may never restart the actual clock until the page is visible.
  function foregroundSpeed(state: GameType): SpeedType {
    return speedBeforeCloudSavePrompt ?? speedBeforeHidden ?? state.speed;
  }

  function setForegroundSpeed(state: GameType, speed: SpeedType) {
    if (state.campaign?.pendingHandover) speed = "PAUSED";
    if (speedBeforeCloudSavePrompt !== undefined) {
      speedBeforeCloudSavePrompt = speed;
    } else if (speedBeforeHidden !== undefined) {
      speedBeforeHidden = speed;
    } else {
      state.speed = speed;
    }
  }

  /**
   * Whether opening this card holds the clock. A shared multiplayer clock belongs to every company,
   * so its construction catalogs never freeze it for the player shopping.
   */
  function blocksClock(state: GameType, name: string): boolean {
    return (
      BLOCKING_CARDS.has(name) &&
      !(state.multiplayer && name.startsWith("BUILD_"))
    );
  }

  function enterBlockingCard(state: GameType, name: string) {
    if (!state.inGame) return;
    const enteringFlow = speedBeforeBlockingCard === undefined;
    if (enteringFlow) {
      speedBeforeBlockingCard =
        state.policyPause?.speed ?? foregroundSpeed(state);
      delete state.policyPause;
    }
    blockingCardAllowsSpeed = name.startsWith("BUILD_");
    // Build tabs retain a chosen speed; strict destinations always freeze their own clock.
    if (enteringFlow || !blockingCardAllowsSpeed)
      setForegroundSpeed(state, "PAUSED");
  }

  // Puts the clock back the way the player left it before a full-screen card paused it
  function restoreSpeedAfterBlockingCard(state: GameType) {
    if (speedBeforeBlockingCard === undefined) {
      return;
    }
    // Only put the old speed back if the clock is still paused; a speed picked while the card was
    // open is the player's newer choice
    if (foregroundSpeed(state) === "PAUSED") {
      setForegroundSpeed(state, speedBeforeBlockingCard);
    }
    speedBeforeBlockingCard = undefined;
    blockingCardAllowsSpeed = false;
  }

  function reset() {
    speedBeforeBlockingCard =
      speedBeforeManualHelp =
      speedBeforeCloudSavePrompt =
      speedBeforeHidden =
        undefined;
    speedBeforeDialog = "PAUSED";
    blockingCardAllowsSpeed = dialogBlocksSpeed = false;
  }
  const controls = createReducer(
    reducer(undefined, { type: "@@clock/init" }),
    (builder) => {
      // Opening a reading or construction card pauses the game, and closing it puts the speed back.
      // The sim should not punish the player for reading, or mutate a quote during a decision.
      builder.addCase(navigate, (state, action) => {
        const payload = action.payload;
        const name = typeof payload === "string" ? payload : payload?.name;
        if (!name || !blocksClock(state, name)) {
          // Navigating anywhere else (rather than backing out) still counts as leaving it
          restoreSpeedAfterBlockingCard(state);
        } else enterBlockingCard(state, name);
      });
      builder.addCase(navigateBack, (state, action) => {
        if (!action.payload || !blocksClock(state, action.payload))
          restoreSpeedAfterBlockingCard(state);
        else enterBlockingCard(state, action.payload);
      });
      builder.addCase(keepClockPaused, (state) => {
        if (speedBeforeBlockingCard !== undefined)
          speedBeforeBlockingCard = "PAUSED";
        setForegroundSpeed(state, "PAUSED");
      });
      builder.addCase(manualHelpOpen, (state) => {
        if (state.inGame && speedBeforeManualHelp === undefined) {
          speedBeforeManualHelp = foregroundSpeed(state);
          setForegroundSpeed(state, "PAUSED");
        }
      });
      builder.addCase(manualHelpClose, (state) => {
        if (speedBeforeManualHelp !== undefined) {
          setForegroundSpeed(state, speedBeforeManualHelp);
          speedBeforeManualHelp = undefined;
        }
      });
      builder.addCase(cloudSavePromptVisible, (state, action) => {
        if (action.payload) {
          if (state.inGame && speedBeforeCloudSavePrompt === undefined) {
            const remembered = foregroundSpeed(state);
            setForegroundSpeed(state, "PAUSED");
            speedBeforeCloudSavePrompt = remembered;
          }
        } else if (speedBeforeCloudSavePrompt !== undefined) {
          const remembered = speedBeforeCloudSavePrompt;
          speedBeforeCloudSavePrompt = undefined;
          setForegroundSpeed(state, remembered);
        }
      });
      builder.addCase(systemSuspend, (state) => {
        state.speed = "PAUSED";
        speedBeforeDialog = "PAUSED";
        if (speedBeforeHidden !== undefined) speedBeforeHidden = "PAUSED";
        if (speedBeforeBlockingCard !== undefined)
          speedBeforeBlockingCard = "PAUSED";
        if (speedBeforeManualHelp !== undefined)
          speedBeforeManualHelp = "PAUSED";
        if (speedBeforeCloudSavePrompt !== undefined)
          speedBeforeCloudSavePrompt = "PAUSED";
        if (state.policyPause) state.policyPause.speed = "PAUSED";
        if (state.scenarioChoicePause !== undefined)
          state.scenarioChoicePause = "PAUSED";
      });
      builder.addCase(pageHidden, (state) => {
        // A shared clock keeps running for the other companies while this window is in the
        // background, so only a game this renderer owns freezes with the page.
        if (
          state.inGame &&
          !state.multiplayer &&
          speedBeforeHidden === undefined
        ) {
          speedBeforeHidden = state.speed;
          state.speed = "PAUSED";
        }
      });
      builder.addCase(pageVisible, (state) => {
        if (speedBeforeHidden === undefined) return;
        state.speed = speedBeforeHidden;
        speedBeforeHidden = undefined;
      });
      builder.addCase(dialogOpen, (state, action) => {
        delete state.policyPause;
        dialogBlocksSpeed = !!action.payload.notCancellable;
        speedBeforeDialog = foregroundSpeed(state);
        setForegroundSpeed(state, "PAUSED");
      });
      builder.addCase(dialogClose, (state) => {
        dialogBlocksSpeed = false;
        setForegroundSpeed(state, speedBeforeDialog);
      });
      builder.addCase(openPolicyDecision, (state, action) => {
        if (!state.policyPause) {
          state.policyPause = {
            token: action.payload,
            speed: foregroundSpeed(state),
          };
          setForegroundSpeed(state, "PAUSED");
        }
      });
      builder.addCase(closePolicyDecision, (state, action) => {
        if (state.policyPause?.token === action.payload) {
          if (foregroundSpeed(state) === "PAUSED")
            setForegroundSpeed(state, state.policyPause.speed);
          delete state.policyPause;
        }
      });
      // The score screen stops the clock the same way any other dialog does - "Keep playing"
      // resumes at whatever speed the run was going when it ended
      builder.addCase(victoryOpen, (state) => {
        delete state.policyPause;
        speedBeforeDialog = foregroundSpeed(state);
        setForegroundSpeed(state, "PAUSED");
      });
      builder.addCase(victoryClose, (state) => {
        setForegroundSpeed(state, speedBeforeDialog);
      });
    },
  );
  return (state: GameType | undefined, action: UnknownAction): GameType => {
    if (state && setSpeed.match(action)) {
      if (
        (dialogBlocksSpeed ||
          (speedBeforeBlockingCard !== undefined && !blockingCardAllowsSpeed) ||
          speedBeforeManualHelp !== undefined ||
          speedBeforeCloudSavePrompt !== undefined ||
          speedBeforeHidden !== undefined) &&
        action.payload !== "PAUSED"
      ) {
        return state;
      }
    }
    const next = reducer(state, action);
    if (
      resume.match(action) ||
      quit.match(action) ||
      start.match(action) ||
      (launchRun.match(action) && next !== state)
    )
      reset();
    if (
      state &&
      next !== state &&
      ((chooseScenarioResponse.match(action) &&
        state.scenarioChoicePause !== undefined &&
        next.scenarioChoicePause === undefined) ||
        continueLegacyCampaign.match(action) ||
        (initGame.match(action) && pendingScenarioChoice(next)))
    ) {
      if (speedBeforeCloudSavePrompt !== undefined)
        speedBeforeCloudSavePrompt = "PAUSED";
      else if (speedBeforeHidden !== undefined) speedBeforeHidden = "PAUSED";
    }
    if (
      tick.match(action) &&
      action.payload &&
      state?.speed !== "PAUSED" &&
      next.speed === "PAUSED" &&
      speedBeforeBlockingCard !== undefined
    )
      speedBeforeBlockingCard = "PAUSED";
    const controlled = controls(next, action);
    if (initGame.match(action)) {
      const scoreScenario = isLegacyCampaignScenario(controlled.scenarioId)
        ? LEGACY_CAMPAIGN_ID
        : controlled.scenarioId;
      return {
        ...controlled,
        scoreVersionAtStart:
          !controlled.multiplayer && isRankedScenarioId(scoreScenario)
            ? scoreVersionForScenario(scoreScenario)
            : undefined,
      };
    }
    if (start.match(action) && controlled.scoreVersionAtStart !== undefined)
      return { ...controlled, scoreVersionAtStart: undefined };
    return controlled;
  };
}
