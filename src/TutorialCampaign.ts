import { getNextTutorial, getScenario, TUTORIALS } from "./data/Scenarios";
import { logEvent } from "./Globals";
import { nextFacilityId } from "./helpers/FacilityIds";
import { SaveRepositoryError } from "./SaveModel";
import {
  quitSavedGame,
  runSaveTransition,
  saveRepository,
} from "./SaveSession";
import type { Dispatch } from "@reduxjs/toolkit";
import { getStore } from "./StoreRegistry";
import type { GameType } from "./Types";
import { navigate } from "./reducers/Card";
import { delta, setSpeed, startTutorial } from "./reducers/Game";
import { quit, resume } from "./reducers/GameActions";
import { delta as uiDelta, dialogClose, dialogOpen } from "./reducers/UI";

const CAMPAIGN_HINT_KEY = "electrify-tutorial-chapter";
// Authored scenario IDs, independent of the chapter sequence.
const ELECTRICITY = 0;
const GENERATORS = 1;

export const TUTORIAL_PRACTICE_STEP = -2;

interface CampaignSession {
  chapterId: number;
  // These snapshots support live exercises and the optional practice grid only.
  opening?: GameType;
  teachingGrid?: GameType;
  unsubscribe?: () => void;
  leaving?: boolean;
}

let active: CampaignSession | undefined;
let openingCampaign = false;
let pendingChapterWrite: Promise<void> | undefined;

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
    // IndexedDB remains the source of chapter progress.
  }
}

/** A native database restore may recover progress even if its localStorage hint is gone. */
export async function refreshTutorialCampaignHint(): Promise<void> {
  try {
    const marker = await saveRepository.readTutorialChapter();
    if (marker === undefined) localStorage.removeItem(CAMPAIGN_HINT_KEY);
    else rememberCampaign();
  } catch {
    // The menu's Tutorial button can still look up the restored chapter on demand.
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
    return "Your grid, fleet, and cash carry over if you keep playing.";
  if (onTeachingGrid(before))
    return "The next chapter uses its own grid. Practice on your grid stays available until you leave the tutorial.";
  return "The next chapter uses its own grid. You can revisit these instructions in Earlier chapters.";
}

export function tutorialChapterName(scenarioId: number): string {
  return (
    getScenario(scenarioId)?.name.replace(/^Mission /, "Chapter ") ?? "Tutorial"
  );
}

function tutorialChapterSaveError(error: unknown): string {
  return error instanceof SaveRepositoryError && error.code === "conflict"
    ? error.message
    : "Check that browser storage is available, then try again.";
}

function tutorialChapterId(value: unknown): number | undefined {
  return TUTORIALS.find(({ id }) => id === value)?.id;
}

function writeChapter(previous: unknown, chapterId: number): Promise<void> {
  const write = saveRepository.writeTutorialChapter(previous, chapterId);
  pendingChapterWrite = write;
  return write.then(rememberCampaign).finally(() => {
    if (pendingChapterWrite === write) pendingChapterWrite = undefined;
  });
}

function stopCampaign(session: CampaignSession): void {
  session.unsubscribe?.();
  if (active === session) active = undefined;
}

/** Await an in-flight chapter change before the native app mirrors IndexedDB. */
export function checkpointTutorialCampaignForExit(): Promise<void> {
  return pendingChapterWrite ?? Promise.resolve();
}

function monitorCampaign(session: CampaignSession): void {
  if (active) stopCampaign(active);
  active = session;
  session.unsubscribe = getStore().subscribe(() => {
    if (session.leaving) return;
    const { game } = getStore().getState();
    if (!game.tutorialCampaign) {
      stopCampaign(session);
      return;
    }
    if (game.inGame && game.tutorialStep >= 0) session.opening ??= game;
  });
}

function restoreLiveGrid(dispatch: Dispatch, game: GameType): void {
  dispatch(quit({ continueMusic: true }));
  dispatch(resume(game));
}

export async function openTutorialCampaign(
  dispatch: Dispatch,
  firstScenarioId: number,
  restart?: { marker: unknown },
): Promise<void> {
  if (openingCampaign) return;
  openingCampaign = true;
  const requestedFrom = getStore().getState().card;
  try {
    const marker = restart
      ? restart.marker
      : await saveRepository.readTutorialChapter();
    if (getStore().getState().card !== requestedFrom) return;
    const savedChapter = tutorialChapterId(marker);
    if (marker !== undefined && savedChapter === undefined && !restart) {
      dispatch(
        dialogOpen({
          title: "Could not open the tutorial",
          message:
            "This chapter is unavailable. Start over to open the tutorial.",
          open: true,
          destructive: true,
          actionLabel: "Start over",
          action: () =>
            void openTutorialCampaign(dispatch, firstScenarioId, { marker }),
        }),
      );
      return;
    }
    const chapterId = savedChapter ?? tutorialChapterId(firstScenarioId);
    if (chapterId === undefined) return;
    if (savedChapter === undefined) await writeChapter(marker, chapterId);
    else rememberCampaign();
    if (getStore().getState().card !== requestedFrom) return;
    await runSaveTransition(() => {
      startTutorial(dispatch, chapterId);
      dispatch(delta({ tutorialCampaign: true }));
      monitorCampaign({ chapterId });
    });
  } catch (error) {
    dispatch(
      dialogOpen({
        title: "Could not open the tutorial",
        message: tutorialChapterSaveError(error),
        open: true,
      }),
    );
  } finally {
    openingCampaign = false;
  }
}

export function leaveTutorialCampaign(dispatch: Dispatch): void {
  const session = active;
  if (!session) return;
  stopCampaign(session);
  dispatch(setSpeed("PAUSED"));
  void quitSavedGame();
}

export async function continueTutorialCampaign(
  dispatch: Dispatch,
  nextScenarioId: number,
): Promise<void> {
  const session = active;
  const { game } = getStore().getState();
  if (
    !session ||
    session.leaving ||
    !game.tutorialCampaign ||
    getNextTutorial(game.scenarioId)?.id !== nextScenarioId
  )
    return;
  session.leaving = true;
  dispatch(setSpeed("PAUSED"));
  try {
    await writeChapter(session.chapterId, nextScenarioId);
    // A user can leave while the chapter selection is committing.
    if (active !== session || !getStore().getState().game.tutorialCampaign)
      return;
    session.chapterId = nextScenarioId;
    session.opening = undefined;
    const paused = getStore().getState().game;
    if (carriesTutorialGrid(paused.scenarioId, nextScenarioId)) {
      dispatch(uiDelta({ tutorialReview: undefined }));
      dispatch(dialogClose());
      dispatch(navigate("FACILITIES"));
      dispatch(
        delta({
          scenarioId: nextScenarioId,
          tutorialStep: 0,
          tutorialChapterFirstFacilityId: nextFacilityId(paused),
        }),
      );
      session.opening = getStore().getState().game;
      // Carrying the live grid skips the loading screen that reports other starts.
      logEvent("scenario_start", {
        id: nextScenarioId,
        difficulty: session.opening.difficulty,
        resumed: false,
      });
      return;
    }
    if (onTeachingGrid(paused.scenarioId)) session.teachingGrid = paused;
    startTutorial(dispatch, nextScenarioId, true);
    dispatch(delta({ tutorialCampaign: true }));
  } catch (error) {
    if (active === session && getStore().getState().game.tutorialCampaign)
      dispatch(
        dialogOpen({
          title: "Could not save tutorial progress",
          message: tutorialChapterSaveError(error),
          open: true,
          actionLabel: "Retry",
          action: () => void continueTutorialCampaign(dispatch, nextScenarioId),
          secondaryLabel: "Main menu",
          secondaryAction: () => leaveTutorialCampaign(dispatch),
        }),
      );
  } finally {
    session.leaving = false;
    if (active === session && !getStore().getState().game.tutorialCampaign)
      stopCampaign(session);
  }
}

/** Keep capstone retries and authored exercise resets in the open campaign. */
export function resetTutorialCampaignExercise(
  dispatch: Dispatch,
  scenarioId: number,
  tutorialStep: number,
): boolean {
  const session = active;
  if (!session || session.leaving || !isActiveTutorialCampaign()) return false;
  session.leaving = true;
  const opening = session.opening;
  if (opening?.tutorialChapterFirstFacilityId !== undefined) {
    restoreLiveGrid(dispatch, { ...opening, tutorialStep });
  } else {
    startTutorial(dispatch, scenarioId, true);
    dispatch(delta({ tutorialCampaign: true, tutorialStep }));
  }
  session.leaving = false;
  return true;
}

export function confirmTutorialChapterAdvance(
  dispatch: Dispatch,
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

export function restartTutorialChapter(dispatch: Dispatch): void {
  const session = active;
  if (!session || session.leaving || !session.opening) return;
  session.leaving = true;
  restoreLiveGrid(dispatch, session.opening);
  session.leaving = false;
}

export function isActiveTutorialCampaign(): boolean {
  return !!active && getStore().getState().game.tutorialCampaign === true;
}

export function hasTutorialPracticeGrid(): boolean {
  return !!active?.teachingGrid;
}

export function practiceTutorialGrid(dispatch: Dispatch): void {
  const session = active;
  const grid = session?.teachingGrid;
  if (!session || session.leaving || !grid) return;
  stopCampaign(session);
  restoreLiveGrid(dispatch, {
    ...grid,
    tutorialCampaign: undefined,
    tutorialChapterFirstFacilityId: undefined,
    tutorialStep: TUTORIAL_PRACTICE_STEP,
  });
}
