import { getNextTutorial, getScenario, TUTORIALS } from "./data/Scenarios";
import { nextFacilityId } from "./helpers/FacilityIds";
import { encodeSave } from "./SaveEncoding";
import { parseSave, serializeSave } from "./SaveGame";
import {
  SaveRepositoryError,
  type StoredTutorialCampaign,
} from "./SaveRepository";
import {
  getSaveErrorMessage,
  quitSavedGame,
  registerTutorialTransitionCheckpoint,
  runSaveTransition,
  SAVE_CHECKPOINT_MS,
  saveRepository,
} from "./SaveSession";
import type { AppDispatch } from "./Store";
import { getStore } from "./StoreRegistry";
import type { GameType, SaveGameType } from "./Types";
import { navigate } from "./reducers/Card";
import { delta, setSpeed, startTutorial } from "./reducers/Game";
import { quit, resume } from "./reducers/GameActions";
import { delta as uiDelta, dialogClose, dialogOpen } from "./reducers/UI";

const CAMPAIGN_HINT_KEY = "electrify-tutorial-campaign";
const ELECTRICITY = TUTORIALS[0].id;
const GENERATORS = TUTORIALS[1].id;
const SAVE_AFTER_PAUSE_MS = 500;

export const TUTORIAL_PRACTICE_STEP = -2;

interface CampaignSession {
  revision: number;
  opening?: SaveGameType;
  teachingGrid?: SaveGameType;
  savedGame?: GameType;
  write?: Promise<void>;
  unsubscribe?: () => void;
  unregisterTransitionCheckpoint?: () => void;
  interval?: ReturnType<typeof setInterval>;
  debounce?: ReturnType<typeof setTimeout>;
  leaving?: boolean;
}

let active: CampaignSession | undefined;
let openingCampaign = false;
const packedCheckpoints = new WeakMap<SaveGameType, unknown>();

export function hasTutorialCampaign(): boolean {
  try {
    return localStorage.getItem(CAMPAIGN_HINT_KEY) === "true";
  } catch {
    return false;
  }
}

function rememberCampaign(): void {
  try {
    localStorage.setItem(CAMPAIGN_HINT_KEY, "true");
  } catch {
    // IndexedDB remains the source of the checkpoint.
  }
}

function onTeachingGrid(scenarioId: number): boolean {
  return scenarioId === ELECTRICITY || scenarioId === GENERATORS;
}

export function carriesTutorialGrid(before: number, after: number): boolean {
  return before === ELECTRICITY && after === GENERATORS;
}

export function tutorialChapterHandoff(before: number, after: number): string {
  if (carriesTutorialGrid(before, after))
    return "Your grid, fleet, and cash carry forward.";
  if (onTeachingGrid(before))
    return "The next chapter uses its own grid. Open Practice on your grid from the game menu to return to this one.";
  return "The next chapter uses its own grid. You can revisit these instructions in Earlier chapters.";
}

export function tutorialChapterName(scenarioId: number): string {
  return (
    getScenario(scenarioId)?.name.replace(/^Mission /, "Chapter ") ?? "Tutorial"
  );
}

function readCheckpoint(value: unknown): SaveGameType | undefined {
  const save = parseSave(value);
  return save?.game.tutorialCampaign ? save : undefined;
}

export function decodeTutorialCampaign(raw: StoredTutorialCampaign) {
  const current = readCheckpoint(raw.current);
  const opening = readCheckpoint(raw.opening);
  const teachingGrid =
    raw.teachingGrid === undefined
      ? undefined
      : readCheckpoint(raw.teachingGrid);
  if (
    !Number.isSafeInteger(raw.revision) ||
    raw.revision < 1 ||
    !current ||
    !opening ||
    current.game.scenarioId !== opening.game.scenarioId ||
    current.game.seed !== opening.game.seed ||
    current.game.tutorialChapterFirstFacilityId !==
      opening.game.tutorialChapterFirstFacilityId ||
    (raw.teachingGrid !== undefined &&
      (!teachingGrid || !onTeachingGrid(teachingGrid.game.scenarioId)))
  )
    return undefined;
  return { current, opening, teachingGrid, revision: raw.revision };
}

function packedCheckpoint(checkpoint: SaveGameType): unknown {
  const cached = packedCheckpoints.get(checkpoint);
  if (cached) return cached;
  const packed = encodeSave(checkpoint);
  packedCheckpoints.set(checkpoint, packed);
  return packed;
}

function flushCheckpoint(session: CampaignSession): Promise<void> {
  const { game } = getStore().getState();
  if (
    active !== session ||
    !game.inGame ||
    !game.tutorialCampaign ||
    game.tutorialStep < 0
  )
    return Promise.resolve();
  if (session.write) return session.write.then(() => flushCheckpoint(session));
  if (game === session.savedGame) return Promise.resolve();

  const save = serializeSave(game);
  const opening = session.opening ?? save;
  session.write = saveRepository
    .writeTutorialCampaign(session.revision, {
      current: packedCheckpoint(save),
      opening: packedCheckpoint(opening),
      teachingGrid: session.teachingGrid
        ? packedCheckpoint(session.teachingGrid)
        : undefined,
    })
    .then((revision) => {
      session.revision = revision;
      session.opening = opening;
      session.savedGame = game;
      rememberCampaign();
    })
    .finally(() => {
      session.write = undefined;
    });
  return session.write;
}

function stopSaving(session: CampaignSession): void {
  session.unsubscribe?.();
  session.unregisterTransitionCheckpoint?.();
  clearInterval(session.interval);
  clearTimeout(session.debounce);
  document.removeEventListener("visibilitychange", saveWhenHidden);
  window.removeEventListener("pagehide", saveBeforePageCloses);
  if (active === session) active = undefined;
}

function backgroundCheckpoint(session: CampaignSession): void {
  if (!session.leaving) void flushCheckpoint(session).catch(() => undefined);
}

function saveBeforePageCloses(): void {
  if (active) backgroundCheckpoint(active);
}

function saveWhenHidden(): void {
  if (document.hidden) saveBeforePageCloses();
}

/** Wait for the latest chapter before the native app mirrors the save database. */
export function checkpointTutorialCampaignForExit(): Promise<void> {
  return active ? flushCheckpoint(active) : Promise.resolve();
}

function monitorCampaign(session: CampaignSession): void {
  if (active) stopSaving(active);
  active = session;
  session.unregisterTransitionCheckpoint = registerTutorialTransitionCheckpoint(
    () => flushCheckpoint(session),
  );
  let previous = getStore().getState().game;
  session.unsubscribe = getStore().subscribe(() => {
    if (session.leaving) return;
    const { game } = getStore().getState();
    if (game === previous) return;
    previous = game;
    if (!game.tutorialCampaign) {
      stopSaving(session);
      return;
    }
    if (game.inGame && game.tutorialStep >= 0) {
      session.opening ??= serializeSave(game);
      if (game.speed === "PAUSED") scheduleCheckpoint(session);
    }
  });
  session.interval = setInterval(
    () => backgroundCheckpoint(session),
    SAVE_CHECKPOINT_MS,
  );
  document.addEventListener("visibilitychange", saveWhenHidden);
  window.addEventListener("pagehide", saveBeforePageCloses);
}

function restoreCheckpoint(dispatch: AppDispatch, save: SaveGameType): void {
  dispatch(quit({ continueMusic: true }));
  dispatch(resume(save.game));
}

export async function openTutorialCampaign(
  dispatch: AppDispatch,
  firstScenarioId: number,
  discard?: { revision: number },
): Promise<void> {
  if (openingCampaign) return;
  openingCampaign = true;
  const requestedFrom = getStore().getState().card;
  try {
    if (discard) {
      await saveRepository.discardTutorialCampaign(discard.revision);
      try {
        localStorage.removeItem(CAMPAIGN_HINT_KEY);
      } catch {
        // IndexedDB remains the source of the checkpoint.
      }
    }
    const stored = await saveRepository.readTutorialCampaign();
    if (getStore().getState().card !== requestedFrom) return;
    const saved = stored && !stored.discarded ? stored : undefined;
    const checkpoint = saved && decodeTutorialCampaign(saved);
    if (saved && !checkpoint) {
      const { revision } = saved;
      dispatch(
        dialogOpen({
          title: "Could not open the tutorial",
          message:
            "This tutorial checkpoint couldn’t be opened. Start over to discard the saved grid and start a new lesson.",
          open: true,
          destructive: true,
          actionLabel: "Start over",
          action: () =>
            void openTutorialCampaign(dispatch, firstScenarioId, { revision }),
        }),
      );
      return;
    }
    await runSaveTransition(() => {
      if (checkpoint) restoreCheckpoint(dispatch, checkpoint.current);
      else {
        startTutorial(dispatch, firstScenarioId);
        dispatch(delta({ tutorialCampaign: true }));
      }
      monitorCampaign(
        checkpoint
          ? {
              revision: checkpoint.revision,
              opening: checkpoint.opening,
              teachingGrid: checkpoint.teachingGrid,
            }
          : { revision: stored?.revision ?? 0 },
      );
    });
  } catch (error) {
    dispatch(
      dialogOpen({
        title: "Could not open the tutorial",
        message:
          error instanceof SaveRepositoryError && error.code === "conflict"
            ? error.message
            : getSaveErrorMessage(error),
        open: true,
      }),
    );
  } finally {
    openingCampaign = false;
  }
}

async function saveBeforeLeaving(
  dispatch: AppDispatch,
  then: (session: CampaignSession, game: GameType) => void,
): Promise<void> {
  const session = active;
  if (!session || session.leaving) return;
  session.leaving = true;
  dispatch(setSpeed("PAUSED"));
  try {
    await flushCheckpoint(session);
    const { game } = getStore().getState();
    if (game.tutorialCampaign) then(session, game);
  } catch (error) {
    dispatch(
      dialogOpen({
        title: "Could not save tutorial progress",
        message: `${
          error instanceof SaveRepositoryError && error.code === "conflict"
            ? error.message
            : getSaveErrorMessage(error)
        } Returning to the menu will leave your last checkpoint as it was.`,
        open: true,
        actionLabel: "Retry",
        action: () => void saveBeforeLeaving(dispatch, then),
        secondaryLabel: "Main menu",
        secondaryAction: () => {
          stopSaving(session);
          void quitSavedGame();
        },
      }),
    );
  } finally {
    session.leaving = false;
  }
}

export function leaveTutorialCampaign(dispatch: AppDispatch): void {
  void saveBeforeLeaving(dispatch, (session) => {
    stopSaving(session);
    void quitSavedGame();
  });
}

export function continueTutorialCampaign(
  dispatch: AppDispatch,
  nextScenarioId: number,
): void {
  void saveBeforeLeaving(dispatch, (session, game) => {
    if (getNextTutorial(game.scenarioId)?.id !== nextScenarioId) return;
    session.opening = undefined;
    if (carriesTutorialGrid(game.scenarioId, nextScenarioId)) {
      dispatch(uiDelta({ tutorialReview: undefined }));
      dispatch(dialogClose());
      dispatch(navigate("FACILITIES"));
      dispatch(
        delta({
          scenarioId: nextScenarioId,
          tutorialStep: 0,
          tutorialChapterFirstFacilityId: nextFacilityId(game),
        }),
      );
      session.opening = serializeSave(getStore().getState().game);
      scheduleCheckpoint(session);
      return;
    }
    if (onTeachingGrid(game.scenarioId))
      session.teachingGrid = serializeSave(game);
    startTutorial(dispatch, nextScenarioId, true);
    dispatch(delta({ tutorialCampaign: true }));
  });
}

function scheduleCheckpoint(session: CampaignSession): void {
  clearTimeout(session.debounce);
  session.debounce = setTimeout(
    () => backgroundCheckpoint(session),
    SAVE_AFTER_PAUSE_MS,
  );
}

/** Keep capstone retries and authored exercise resets in the open campaign. */
export function resetTutorialCampaignExercise(
  dispatch: AppDispatch,
  scenarioId: number,
  tutorialStep: number,
): boolean {
  const session = active;
  if (!session || session.leaving || !isActiveTutorialCampaign()) return false;
  session.leaving = true;
  clearTimeout(session.debounce);
  const opening = session.opening;
  if (opening?.game.tutorialChapterFirstFacilityId !== undefined) {
    restoreCheckpoint(dispatch, {
      ...opening,
      game: { ...opening.game, tutorialStep },
    });
  } else {
    startTutorial(dispatch, scenarioId, true);
    dispatch(delta({ tutorialCampaign: true, tutorialStep }));
  }
  session.leaving = false;
  return true;
}

export function confirmTutorialChapterSkip(
  dispatch: AppDispatch,
  scenarioId: number,
  nextScenarioId: number,
): void {
  dispatch(
    dialogOpen({
      title: "Skip this chapter?",
      message: tutorialChapterHandoff(scenarioId, nextScenarioId),
      open: true,
      actionLabel: "Skip chapter",
      action: () => continueTutorialCampaign(dispatch, nextScenarioId),
    }),
  );
}

export function confirmTutorialChapterAdvance(
  dispatch: AppDispatch,
  scenarioId: number,
  nextScenarioId: number,
): void {
  dispatch(
    dialogOpen({
      title: "Start the next chapter?",
      message: tutorialChapterHandoff(scenarioId, nextScenarioId),
      open: true,
      actionLabel: "Next chapter",
      action: () => continueTutorialCampaign(dispatch, nextScenarioId),
    }),
  );
}

export function restartTutorialChapter(dispatch: AppDispatch): void {
  void saveBeforeLeaving(dispatch, (session) => {
    if (session.opening) restoreCheckpoint(dispatch, session.opening);
  });
}

export function confirmTutorialChapterRestart(dispatch: AppDispatch): void {
  dispatch(
    dialogOpen({
      title: "Restart this chapter?",
      message:
        "Your grid returns to the start of this chapter. You’ll lose changes made in this chapter.",
      open: true,
      actionLabel: "Restart chapter",
      destructive: true,
      action: () => restartTutorialChapter(dispatch),
    }),
  );
}

export function isActiveTutorialCampaign(): boolean {
  return !!active && getStore().getState().game.tutorialCampaign === true;
}

export function hasTutorialPracticeGrid(): boolean {
  return !!active?.teachingGrid;
}

export function practiceTutorialGrid(dispatch: AppDispatch): void {
  void saveBeforeLeaving(dispatch, (session) => {
    const grid = session.teachingGrid;
    if (!grid) return;
    stopSaving(session);
    restoreCheckpoint(dispatch, {
      ...grid,
      game: {
        ...grid.game,
        tutorialCampaign: undefined,
        tutorialChapterFirstFacilityId: undefined,
        tutorialStep: TUTORIAL_PRACTICE_STEP,
      },
    });
  });
}
