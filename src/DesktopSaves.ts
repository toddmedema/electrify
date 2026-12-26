import type { AppStore } from "./Store";
import { flushShutdownCheckpoints } from "./desktop/Shutdown";
import type { DesktopPowerState, DesktopState } from "./Desktop";
import { getDesktop } from "./Desktop";
import {
  DesktopSaveTransport,
  parseDesktopLibrary,
} from "./DesktopSaveTransport";
import { AUTO_CLOUD_SAVE_MS, CloudSaveSync } from "./CloudSaveSync";
import {
  saveRepository,
  checkpointForDesktopExit,
  releaseDesktopSaveWriter,
  renewDesktopSaveWriter,
  refreshSavedGames,
} from "./SaveSession";
import { sessionChanged } from "./SaveLibrary";
import { subscribeCloudSaveRequests } from "./SaveEffects";
import { pageHidden } from "./reducers/GameActions";
import {
  checkpointTutorialCampaignForExit,
  refreshTutorialCampaignHint,
} from "./TutorialCampaign";

// Saves already live in IndexedDB; this mirror guards against losing that database. Each write
// carries every save, so batch the 15-second play checkpoints rather than mirroring each one.
// Quitting always writes the latest state.
const DESKTOP_BACKUP_INTERVAL_MS = 60 * 1000;
const DESKTOP_BACKUP_DEBOUNCE_MS = 250;

let transport: DesktopSaveTransport | undefined;
let retry = () => {};
export function retryDesktopCloud(): void {
  retry();
}

/** Restore durable device files before the first menu can select or start a game. */
export async function initializeDesktopSaves(): Promise<void> {
  const desktop = getDesktop();
  if (!desktop) return;
  await saveRepository.initialize();
  // Unlike the browser, no other native writer can remain alive across startup. Recover
  // leases from a crashed process before the restored library becomes selectable.
  await saveRepository.recoverDesktopWriterLeases();
  const saved = await desktop.readSaveLibrary();
  transport = new DesktopSaveTransport(desktop, saveRepository);
  if (saved.local) {
    // A record this version can't read must not keep the player out of every other save.
    const library = parseDesktopLibrary(saved.local, {
      skipInvalidRecords: true,
    });
    if (library.repository)
      await saveRepository.restoreBackup(library.repository);
    transport.seed(library);
  }
  await saveRepository.markDesktopInitialized();
  await refreshTutorialCampaignHint();
}

export function startDesktopSaves(store: AppStore): () => void {
  const desktop = getDesktop();
  if (!desktop) return () => {};
  const currentTransport =
    transport ?? new DesktopSaveTransport(desktop, saveRepository);
  const sync = new CloudSaveSync(saveRepository, currentTransport);
  let stopped = false;
  let running: Promise<void> | undefined;
  let backupTail = Promise.resolve();
  let backupTimer: ReturnType<typeof setTimeout> | undefined;
  let lastBackupAt = -Infinity;
  const cancelBackup = () => {
    clearTimeout(backupTimer);
    backupTimer = undefined;
  };
  const persist = (exiting = false): Promise<void> => {
    lastBackupAt = Date.now();
    backupTail = backupTail
      .catch(() => undefined)
      .then(async () => {
        const state = await desktop.getState();
        const uid = state.steam.steamId && `steam:${state.steam.steamId}`;
        await currentTransport.checkpoint(
          uid || undefined,
          exiting && state.steam.cloudEnabled,
        );
      });
    return backupTail;
  };
  const reportDiskFailure = () => {
    store.dispatch(
      sessionChanged({
        saveState: "failed",
        saveError:
          "The desktop backup couldn't be written. Your game remains in device storage. Retry saving before quitting.",
      }),
    );
  };
  const changed = () => {
    // A scheduled write captures every change made before it runs.
    if (backupTimer !== undefined) return;
    backupTimer = setTimeout(
      () => {
        backupTimer = undefined;
        void persist().catch(reportDiskFailure);
      },
      Math.max(
        DESKTOP_BACKUP_DEBOUNCE_MS,
        lastBackupAt + DESKTOP_BACKUP_INTERVAL_MS - Date.now(),
      ),
    );
  };
  let requested = false;
  let notifiedSteam: DesktopState["steam"] | undefined;
  let syncingSteam: DesktopState["steam"] | undefined;
  const run = (): Promise<void> => {
    if (running) return running;
    requested = false;
    notifiedSteam = undefined;
    syncingSteam = undefined;
    running = (async () => {
      const state = await desktop.getState();
      if (stopped) return;
      syncingSteam = state.steam;
      const uid = state.steam.steamId
        ? `steam:${state.steam.steamId}`
        : undefined;
      if (store.getState().saves.cloudUid !== uid) {
        store.dispatch(
          sessionChanged({
            cloudUid: uid,
            cloudFailures: [],
            incompatibleCloudSaves: [],
            cloudConflicts: false,
            cloudError: undefined,
          }),
        );
      }
      if (!uid || !state.steam.online || !state.steam.cloudEnabled) {
        store.dispatch(
          sessionChanged({
            cloudUid: uid,
            cloudState: "offline",
            cloudError: !state.steam.cloudEnabled
              ? "Steam Cloud is disabled. Games save on this device."
              : "Steam is offline. Games save on this device.",
          }),
        );
        return;
      }
      store.dispatch(
        sessionChanged({
          cloudUid: uid,
          cloudState: "syncing",
          cloudError: undefined,
        }),
      );
      try {
        const result = await sync.sync(uid, () => !stopped);
        if (stopped) return;
        store.dispatch(
          sessionChanged({ cloudFailures: result.cloudFailures || [] }),
        );
        // Publish the merged catalog even when this pass only restored remote games.
        const committed = await currentTransport.publish(
          uid,
          await currentTransport.library(),
        );
        if (stopped) return;
        const partial = currentTransport.incompleteRead;
        store.dispatch(
          sessionChanged({
            cloudState:
              result.failed || committed.cloudState === "failed"
                ? "failed"
                : committed.cloudState !== "ready"
                  ? "offline"
                  : result.deferred
                    ? "syncing"
                    : "synced",
            cloudConflicts:
              result.conflicts || store.getState().saves.cloudConflicts,
            incompatibleCloudSaves: result.incompatibleCloudSaves || [],
            cloudError: partial
              ? `Steam Cloud read ${partial.readable.length} of ${partial.readable.length + partial.unreadable.length} device backups. Uploads are paused until all backups can be read.`
              : result.failed
                ? "Some Steam Cloud backups couldn't sync. Your device saves are still available."
                : undefined,
          }),
        );
      } catch {
        if (!stopped)
          store.dispatch(
            sessionChanged({
              cloudState: "failed",
              cloudError:
                "Steam Cloud couldn't finish. Your device saves are still available; sync will retry.",
            }),
          );
      } finally {
        await persist().catch(reportDiskFailure);
        await refreshSavedGames();
      }
    })()
      .catch(() => {
        if (!stopped) store.dispatch(sessionChanged({ cloudState: "offline" }));
      })
      .finally(() => {
        running = undefined;
        // A player request may have missed this pass's queue snapshot.
        // Unchanged native publication notifications must not cause a loop.
        if (
          !stopped &&
          (requested ||
            (notifiedSteam &&
              (notifiedSteam.steamId !== syncingSteam?.steamId ||
                notifiedSteam.online !== syncingSteam?.online ||
                notifiedSteam.cloudEnabled !== syncingSteam?.cloudEnabled)))
        )
          void run();
      });
    return running;
  };
  const unsubscribeRepository = saveRepository.subscribe(changed);
  const request = () => {
    if (running) requested = true;
    else void run();
  };
  const unsubscribeRequests = subscribeCloudSaveRequests(request);
  const unsubscribeState = desktop.onStateChanged(({ steam }) => {
    if (running) notifiedSteam = steam;
    else void run();
  });
  let powerGeneration = -1;
  let powerTail = Promise.resolve();
  const powerChanged = (power: DesktopPowerState) => {
    if (power.generation <= powerGeneration || power.phase === "awake") return;
    powerGeneration = power.generation;
    const resume = power.phase === "resuming";
    powerTail = powerTail
      .catch(() => undefined)
      .then(async () => {
        if (stopped) return;
        const shared = resume
          ? Promise.resolve()
          : flushShutdownCheckpoints("suspend");
        // Observe both failures immediately; one participant must not skip another's checkpoint.
        const sharedResult = shared.then(
          () => undefined,
          (error: unknown) => error,
        );
        try {
          if (resume) await renewDesktopSaveWriter();
          await Promise.all([
            checkpointForDesktopExit(),
            checkpointTutorialCampaignForExit(),
          ]);
          cancelBackup();
          await persist();
          if (await sharedResult) reportDiskFailure();
        } catch {
          if (!store.getState().saves.saveError) reportDiskFailure();
        } finally {
          if (resume && !stopped && powerGeneration === power.generation) {
            await refreshSavedGames().catch(() => undefined);
            // Main rejects this acknowledgement if another sleep has started in the meantime.
            await desktop.readyAfterResume?.(power.generation);
            void run();
          }
        }
      })
      .catch(() => {
        reportDiskFailure();
      });
  };
  const unsubscribePower = desktop.onPowerStateChanged?.(powerChanged);
  void desktop
    .getState()
    .then((state) => {
      if (state.power) powerChanged(state.power);
    })
    .catch(() => undefined);
  const beforeQuit = desktop.onBeforeQuit(() => {
    store.dispatch(pageHidden());
    void (async () => {
      // A failed co-op save must still report failure, but it must not skip this game's own
      // exit save, so both run and the co-op result is checked before quitting.
      const sharedCheckpoints = flushShutdownCheckpoints().then(
        () => undefined,
        (error: unknown) => error ?? new Error("Co-op save failed"),
      );
      try {
        await Promise.all([
          checkpointForDesktopExit(),
          checkpointTutorialCampaignForExit(),
        ]);
        cancelBackup();
        await persist(true).catch((error) => {
          reportDiskFailure();
          throw error;
        });
        const sharedFailure = await sharedCheckpoints;
        if (sharedFailure) throw sharedFailure;
        await releaseDesktopSaveWriter();
        desktop.readyToQuit(true);
      } catch {
        // The native quit warning offers retry, return, or quit; a second in-game dialog would
        // only repeat it. Returning leaves the failed save state in the app bar.
        desktop.readyToQuit(false);
      }
    })();
  });
  const timer = setInterval(() => void run(), AUTO_CLOUD_SAVE_MS);
  const wake = () => void run();
  window.addEventListener("focus", wake);
  retry = request;
  void run();
  return () => {
    stopped = true;
    retry = () => {};
    cancelBackup();
    clearInterval(timer);
    unsubscribeRepository();
    unsubscribeRequests();
    unsubscribeState();
    unsubscribePower?.();
    beforeQuit();
    window.removeEventListener("focus", wake);
  };
}
