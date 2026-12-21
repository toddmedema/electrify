import { loadSimulationData } from "../data/SimulationData";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { getDesktop } from "../Desktop";
import { firebaseAppAuth, login } from "../Globals";
import type { GameType } from "../Types";
import { CUSTOM_SCENARIO_ID } from "../data/Scenarios";
import { activeScenario } from "../helpers/GameSelectors";
import {
  coopScoreBoard,
  notifyCoopScoreSaved,
  winningScore,
} from "./Leaderboard";
import { store, useAppSelector } from "../Store";
import { multiplayerSnapshot, quit } from "../reducers/GameActions";
import { navigate } from "../reducers/Card";
import {
  delta as uiDelta,
  dialogClose,
  dialogOpen,
  snackbarOpen,
} from "../reducers/UI";
import { registerShutdownCheckpoint } from "../desktop/Shutdown";
import { crossplayFailure } from "./CrossplayApi";
import { HOST_LEFT, isConnectionLoss, MultiplayerSession } from "./Session";
import {
  registerCoopControls,
  registerLobbyOpener,
  registerMultiplayerRuntime,
} from "./Registry";
import Lobby from "./Lobby";
import SavesDialog from "./SavesDialog";
import CoopResult from "./Result";
import { runSaveTransition } from "../SaveSession";
import HostConnectionWarning from "./HostConnectionWarning";
import { selectionKey } from "./Browse";
import { coopSelection, hostSelection, isBrowseCard } from "./Choosing";
import { readSetupPreferences } from "./SetupPreferences";
import { useDesktopState } from "../DesktopState";
import { createCrossplayApi } from "./CrossplayApi";
import {
  captureCrossplayInvite,
  clearCrossplayInvite,
  clearDesktopUpdateInvite,
  crossplayInviteLink,
  restoreDesktopUpdateInvite,
  steamInviteLink,
} from "./CrossplayInvite";
import { onlineSessionServices } from "./OnlineSessionServices";

const CouchRoot =
  process.env.REACT_APP_DESKTOP === "true"
    ? lazy(() => import("../couch/Root"))
    : undefined;

/** Session lifetime follows the app; entering the normal game can unmount the main menu. */
export default function MultiplayerRoot() {
  const desktop = getDesktop();
  const canPlayLocally =
    desktop?.steamEdition === true && !!desktop.couchRequest;
  const [initialInvite] = useState(() =>
    desktop?.steamEdition
      ? restoreDesktopUpdateInvite()
      : captureCrossplayInvite(),
  );
  const [open, setOpen] = useState(!!initialInvite);
  const [entryInviteCode, setEntryInviteCode] = useState(initialInvite);
  const steam = useDesktopState()?.steam;
  const steamName = steam?.displayName;
  const canAuthenticate = desktop
    ? desktop.steamEdition === true &&
      !!desktop.crossplayRequest &&
      steam?.online === true
    : !!firebaseAppAuth;
  const currentSteamName = useRef(steamName);
  currentSteamName.current = steamName;
  const [couchOpen, setCouchOpen] = useState(false);
  const localSession = useRef(false);
  localSession.current = couchOpen;
  const deferredInvite = useRef<() => void>();
  const [savesOpen, setSavesOpen] = useState(false);
  // The host has opened the scenario screens for the lobby; guests follow once it publishes.
  const choosing = useRef(false);
  const [watching, setWatching] = useState<string>();
  const [scoreApi] = useState(createCrossplayApi);
  const [session] = useState(
    () =>
      new MultiplayerSession(
        onlineSessionServices(
          scoreApi,
          () => currentSteamName.current ?? store.getState().user.displayName,
        ),
        async () => (await import("./WorkerClient")).createMultiplayerWorker(),
        async () =>
          (await import("./WorkerClient")).createMultiplayerReplicaWorker(),
      ),
  );
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const hasView = !!state.view;
  const lobbyId = state.lobby.lobbyId;
  const pendingCampaignId = state.pendingCampaign?.id;
  const coop = useAppSelector((app) => app.ui.coop);
  const appDialogOpen = useAppSelector((app) => app.ui.dialog.open);
  const discardInvite = () => {
    clearCrossplayInvite();
    if (desktop?.steamEdition) clearDesktopUpdateInvite();
    setEntryInviteCode(undefined);
  };
  const reconnect = useCallback(() => {
    void session.reconnect();
  }, [session]);

  useEffect(() => {
    // Let the couch shell unmount and release its controls before joining online.
    if (!couchOpen && !lobbyId && !hasView && !state.busy)
      deferredInvite.current?.();
  }, [couchOpen, lobbyId, hasView, state.busy]);

  /** Choosing together ends with the lobby; scenario screens go back to single player. */
  const syncCoop = useCallback(() => {
    if (localSession.current) return;
    const current = session.getSnapshot();
    const app = store.getState();
    const { lobby, browse, view, pendingCampaign } = current;
    // A saved campaign replaces scenario selection; the previous screen must not republish it.
    if (pendingCampaign && !view) choosing.current = false;
    const host = !!lobby.lobbyId && lobby.hostId === lobby.selfId;
    const active =
      !!lobby.lobbyId && (host ? choosing.current : !!browse || !!view);
    if (!active) {
      if (app.ui.coop) {
        store.dispatch(uiDelta({ coop: undefined }));
        if (isBrowseCard(app.card.name)) store.dispatch(navigate("MAIN_MENU"));
      }
      return;
    }
    const next = coopSelection(
      current,
      host ? app.ui.coop?.custom : browse?.custom,
      host ? app.ui.coop?.modScenario : current.scenarioSnapshot,
    );
    if (host) next.buildStartingGrid = app.ui.coop?.buildStartingGrid;
    if (JSON.stringify(next) !== JSON.stringify(app.ui.coop))
      store.dispatch(
        uiDelta({
          coop: next,
          ...(host &&
            !app.ui.coop && {
              previewDifficulty:
                readSetupPreferences(false)?.difficulty ?? app.game.difficulty,
            }),
        }),
      );
    if (view) return;
    if (host) {
      if (isBrowseCard(app.card.name) && app.card.name !== "CUSTOM_GAME") {
        store.dispatch(navigate("CUSTOM_GAME"));
        return;
      }
      const selection = hostSelection(store.getState());
      if (selection && !next.starting) session.publishBrowse(selection);
    } else if (browse?.phase === "browsing") {
      // A guest follows the host's screen, scenario and difficulty.
      setOpen(false);
      if (app.card.name !== browse.card) store.dispatch(navigate(browse.card));
      if (
        app.ui.previewDifficulty !== browse.difficulty ||
        (browse.scenarioId !== undefined &&
          app.ui.scenarioPreview !== browse.scenarioId)
      )
        store.dispatch(
          uiDelta({
            previewDifficulty: browse.difficulty,
            scenarioPreview: browse.scenarioId ?? app.ui.scenarioPreview,
          }),
        );
    }
  }, [session]);

  useEffect(() => {
    if (pendingCampaignId && lobbyId && !hasView) setOpen(true);
  }, [pendingCampaignId, lobbyId, hasView]);

  const leaveLobby = useCallback(
    (skipSave = false) => {
      choosing.current = false;
      setOpen(false);
      setSavesOpen(false);
      return session.leave({ skipSave }).catch(() => undefined);
    },
    [session],
  );

  const [finishing, setFinishing] = useState(false);
  /**
   * Ends a finished match for the whole lobby. The host's players stay connected in the lobby,
   * whether the next game is the same one or a new one; a failure leaves them choosing a game.
   */
  const finishMatch = (transition: () => Promise<unknown>, failure: string) => {
    setFinishing(true);
    void transition()
      .catch((error) => {
        store.dispatch(
          dialogOpen({
            open: true,
            title: "Multiplayer save",
            message: crossplayFailure(error, failure),
            closeText: "OK",
          }),
        );
        if (!session.getSnapshot().view) startChoosing();
      })
      .finally(() => setFinishing(false));
  };

  const returnFromInterruption = async () => {
    if (!session.canLeaveInterruption()) return;
    await leaveLobby(true);
    requestAnimationFrame(() => {
      const { card, ui } = store.getState();
      if (card.name === "MAIN_MENU" && !ui.dialog.open)
        document
          .querySelector<HTMLElement>("#menuCard [data-multiplayer-entry]")
          ?.focus({ preventScroll: true });
    });
  };

  /** The host shows the scenario screens to the lobby, which friends can join meanwhile. */
  const startChoosing = useCallback(() => {
    setOpen(false);
    const { card } = store.getState();
    choosing.current = true;
    if (card.name !== "CUSTOM_GAME") store.dispatch(navigate("CUSTOM_GAME"));
    syncCoop();
    // The saves bar appears once this computer's multiplayer saves are known, including one
    // just written by the match that ended.
    void session.refreshSaves().catch(() => undefined);
  }, [session, syncCoop]);

  const copyCode = useCallback(() => {
    const code = session.getSnapshot().lobby.inviteCode;
    if (!code) return;
    const shown = () =>
      store.dispatch(
        dialogOpen({
          open: true,
          title: "Invite code",
          message: `Friends can enter ${code} in Play online to join.`,
          closeText: "OK",
        }),
      );
    if (!navigator.clipboard) return shown();
    navigator.clipboard.writeText(code).then(
      () =>
        store.dispatch(
          snackbarOpen({
            message: "Invite code copied",
            open: true,
            timeout: 4000,
          }),
        ),
      shown,
    );
  }, [session]);

  const copyLink = useCallback(async () => {
    const token = session.getSnapshot().lobby.inviteToken;
    if (!token) return;
    const link = crossplayInviteLink(token);
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      store.dispatch(
        snackbarOpen({
          message: "Invite link copied",
          open: true,
          timeout: 4000,
        }),
      );
    } catch {
      store.dispatch(
        dialogOpen({
          open: true,
          title: "Invite link",
          message: link,
          closeText: "OK",
        }),
      );
    }
  }, [session]);

  const authorize = useCallback(async () => {
    if (desktop?.steamEdition || !firebaseAppAuth) return;
    const token = await firebaseAppAuth.currentUser
      ?.getIdTokenResult()
      .catch(() => undefined);
    if (token?.signInProvider === "google.com") return;
    if (!(await login({ provider: "google" })))
      throw new Error("Sign in with Google to play online.");
  }, [desktop]);

  useEffect(() => {
    registerLobbyOpener((entry) => {
      if (entry === "local") {
        const online = session.getSnapshot();
        if (!canPlayLocally || online.busy || online.lobby.lobbyId) return;
        localSession.current = true;
        setOpen(false);
        setCouchOpen(true);
      } else if (!localSession.current) setOpen(true);
    });
    let live = true;
    let preparing: { key: string; ready: boolean } | undefined;
    let appliedGame: GameType | undefined;
    let appliedNoticeScope: string | undefined;
    const sync = () => {
      const { view } = session.getSnapshot();
      if (!view?.game) {
        preparing = undefined;
        if (appliedGame) {
          appliedGame = undefined;
          appliedNoticeScope = undefined;
          registerMultiplayerRuntime(undefined);
          store.dispatch(quit());
        }
        return;
      }
      const { game, matchId } = view;
      const { location } = game;
      const key = `${matchId}/${location.id}/${location.watershedId ?? ""}`;
      if (preparing?.key !== key) {
        const request = { key, ready: false };
        preparing = request;
        const current = () => live && preparing === request;
        const publish = () => {
          if (!current()) return;
          request.ready = true;
          if (!appliedGame) {
            registerMultiplayerRuntime({
              command: (command) => session.command(command),
              submit: (command) => session.submit(command),
              activity: (reason) => session.setActivity(reason),
              scenarioOutlook: (open) => session.setScenarioOutlook(open),
              leave: (options) => session.leave(options),
              exportSave: () => session.exportSave(),
            });
            setOpen(false);
          }
          sync();
        };
        void loadSimulationData(location)
          .then(async () => {
            if (!current()) return;
            if (appliedGame) publish();
            else if (!(await runSaveTransition(publish)) && current())
              preparing = undefined;
          })
          .catch((error) => {
            if (!current()) return;
            preparing = undefined;
            store.dispatch(
              dialogOpen({
                open: true,
                title: "Could not prepare multiplayer",
                message: crossplayFailure(
                  error,
                  "Could not prepare multiplayer.",
                ),
              }),
            );
          });
        return;
      }
      // Pending commands, lobby heartbeats and save status also notify this subscription.
      // They must not replay the previous grid and repaint the whole game before input is sent.
      const noticeScope = JSON.stringify([matchId, view.epoch]);
      const replacesNoticeScope = noticeScope !== appliedNoticeScope;
      if (!preparing.ready || (appliedGame === game && !replacesNoticeScope))
        return;
      appliedGame = game;
      appliedNoticeScope = noticeScope;
      store.dispatch(multiplayerSnapshot(game, replacesNoticeScope));
    };
    const stop = session.subscribe(sync);
    const stopCoop = session.subscribe(syncCoop);
    const stopStore = store.subscribe(syncCoop);
    registerCoopControls({
      readScores: (board, signal, retry) =>
        scoreApi.request("scores/read", board, { signal, userAction: retry }),
      start: (spec) => {
        if (
          spec.scenarioId !== CUSTOM_SCENARIO_ID ||
          !spec.customScenario ||
          spec.customScenario.mod
        )
          return;
        const selection = hostSelection(store.getState());
        if (selection)
          session.publishBrowse({ ...selection, phase: "playing" });
        void session.start({ spec }).catch((error) => {
          store.dispatch(
            dialogOpen({
              open: true,
              title: "Could not start the shared game",
              message: crossplayFailure(
                error,
                "Could not start the shared game.",
              ),
            }),
          );
          syncCoop();
        });
      },
      pickUtilityLogo: (logo, color) =>
        void session.selectUtilityLogo(logo, color),
      ready: (ready) => {
        const browse = session.getSnapshot().browse;
        void session
          .setReady(ready && browse ? selectionKey(browse) : "")
          .catch(() => undefined);
      },
      back: () => {
        store.dispatch(
          dialogOpen({
            open: true,
            title: "Leave this lobby?",
            message: "Are you sure you want to leave this multiplayer lobby?",
            closeText: "Stay",
            actionLabel: "Leave lobby",
            destructive: true,
            action: () => {
              store.dispatch(dialogClose());
              leaveLobby();
            },
          }),
        );
      },
      copyCode,
      copyLink,
      kick: (playerId) => {
        void session.removePlayer(playerId).catch((error) => {
          store.dispatch(
            dialogOpen({
              open: true,
              title: "Could not remove player",
              message: crossplayFailure(error, "Could not remove that player."),
              closeText: "OK",
            }),
          );
        });
      },
      openSaves: () => setSavesOpen(true),
    });
    const acceptInvite = (invite: string) => {
      if (!live) return;
      if (desktop?.steamEdition) clearDesktopUpdateInvite();
      const current = session.getSnapshot();
      if (
        localSession.current ||
        current.lobby.lobbyId ||
        current.view ||
        current.busy
      ) {
        deferredInvite.current = () => acceptInvite(invite);
        return;
      }
      deferredInvite.current = undefined;
      choosing.current = false;
      setOpen(true);
      setEntryInviteCode(invite);
    };
    const acceptWebInvite = () => {
      const invite = captureCrossplayInvite(true);
      if (invite) acceptInvite(invite);
    };
    window.addEventListener("hashchange", acceptWebInvite);
    desktop
      ?.takeCrossplayInvite?.()
      .then((invite) => {
        if (invite) acceptInvite(invite);
      })
      .catch(() => undefined);
    const stopInvites = desktop?.onCrossplayInvite?.(() => {
      void desktop
        .takeCrossplayInvite?.()
        .then((invite) => {
          if (invite) acceptInvite(invite);
        })
        .catch(() => undefined);
    });
    void session.initialize().catch(() => undefined);
    return () => {
      live = false;
      deferredInvite.current = undefined;
      stop();
      stopInvites?.();
      window.removeEventListener("hashchange", acceptWebInvite);
      stopCoop();
      stopStore();
      registerLobbyOpener(undefined);
      registerCoopControls(undefined);
      registerMultiplayerRuntime(undefined);
      session.dispose();
    };
  }, [
    session,
    scoreApi,
    syncCoop,
    leaveLobby,
    copyCode,
    copyLink,
    canPlayLocally,
    desktop,
  ]);
  useEffect(() => {
    if (!hasView) return;
    return registerShutdownCheckpoint((reason) => {
      if (reason === "quit" && state.lobby.hostId !== state.lobby.selfId)
        return Promise.resolve();
      return session.save(true, reason === "suspend");
    });
  }, [session, hasView, state.lobby.hostId, state.lobby.selfId]);
  const host =
    !!state.lobby.selfId && state.lobby.hostId === state.lobby.selfId;
  const canLeaveInterruption = session.canLeaveInterruption();
  const stoppedReplica = session.hasStoppedReplica();
  const connectionError = isConnectionLoss(state.error, state.lobby.error);
  const guestConnectionLost =
    canLeaveInterruption && connectionError && (hasView || (!!coop && !open));
  const confirmedRevision =
    state.checkpointRecovery?.confirmedRevision ??
    state.lobby.confirmedRevision;
  const endReason =
    state.checkpointRecovery || session.isWaitingForHostToResume()
      ? "checkpoint"
      : hasView && guestConnectionLost && !lobbyId
        ? "roomUnavailable"
        : undefined;
  const interrupted =
    !!endReason ||
    !!state.synchronizing ||
    (hasView && state.waitingForHost && canLeaveInterruption) ||
    guestConnectionLost;

  useEffect(() => {
    const error = state.error || state.lobby.error;
    if (error === HOST_LEFT && !open && !hasView) {
      store.dispatch(
        dialogOpen({
          open: true,
          title: "Multiplayer",
          message: error,
          closeText: "OK",
        }),
      );
      session.dismissError();
      return;
    }
    if (
      !error ||
      !(hasView || (coop && !open)) ||
      (interrupted && (connectionError || state.synchronizing))
    )
      return;
    store.dispatch(
      dialogOpen({
        open: true,
        title: "Multiplayer",
        message: error,
        closeText: "OK",
        ...((connectionError || stoppedReplica) && {
          closeText: "Close",
          actionLabel: "Reconnect",
          action: () => {
            store.dispatch(dialogClose());
            reconnect();
          },
        }),
      }),
    );
    session.dismissError();
  }, [
    session,
    state.error,
    state.lobby.error,
    state.synchronizing,
    hasView,
    coop,
    open,
    interrupted,
    connectionError,
    stoppedReplica,
    reconnect,
  ]);

  // Another company retiring is news while the rest of the lobby plays on.
  const results = useAppSelector((app) => app.game.multiplayer?.results);
  const ending = useAppSelector((app) => app.game.multiplayer?.ending);
  const announced = useRef(new Set<string>());
  useEffect(() => {
    if (!hasView) {
      announced.current = new Set();
      return;
    }
    for (const result of results ?? []) {
      if (announced.current.has(result.id)) continue;
      announced.current.add(result.id);
      if (result.id !== state.lobby.selfId && result.outcome !== "completed")
        store.dispatch(
          snackbarOpen({
            message: `${result.name}'s company retired: ${result.title}`,
            open: true,
            timeout: 8000,
          }),
        );
    }
  }, [results, hasView, state.lobby.selfId]);
  const complete =
    hasView &&
    !!state.view?.grids.length &&
    state.view.grids.every((g) => g.retired);
  const endingKey = ending ? `${state.view?.matchId}:${ending.month}` : "";
  const showResult =
    hasView &&
    !interrupted &&
    (complete || (!!ending && watching !== endingKey));
  const finishedView =
    host && complete && !interrupted ? state.view : undefined;
  const finishedGame = finishedView?.game;
  const playerCount = finishedView?.grids.length ?? 0;
  const board =
    finishedGame?.multiplayer?.standardSetup &&
    coopScoreBoard(
      activeScenario(finishedGame),
      finishedGame.difficulty,
      playerCount,
    );
  const entry =
    board &&
    winningScore(finishedGame?.multiplayer?.results ?? [], playerCount);
  const submission =
    entry &&
    board &&
    lobbyId &&
    JSON.stringify({
      ...board,
      ...entry,
      roomId: lobbyId,
      matchId: finishedView?.matchId,
    });
  const completedMatch = submission ? finishedView?.matchId : undefined;
  const scoreRetryMatch = useRef<string>();
  const [scoreAttempt, setScoreAttempt] = useState(0);
  const [scoreStatus, setScoreStatus] = useState<{
    matchId: string;
    state: "saving" | "saved" | "failed";
  }>();
  useEffect(() => {
    if (!submission || !completedMatch) return;
    const userAction = scoreRetryMatch.current === completedMatch;
    scoreRetryMatch.current = undefined;
    let active = true;
    setScoreStatus({ matchId: completedMatch, state: "saving" });
    // The service derives the ranking from this explicit, confirmed head.
    void session
      .save()
      .then(() =>
        scoreApi.request("scores/submit", JSON.parse(submission), {
          userAction,
        }),
      )
      .then(
        () => {
          notifyCoopScoreSaved();
          if (active)
            setScoreStatus({ matchId: completedMatch, state: "saved" });
        },
        () => {
          if (active)
            setScoreStatus({ matchId: completedMatch, state: "failed" });
        },
      );
    return () => {
      active = false;
    };
  }, [completedMatch, submission, scoreApi, scoreAttempt, session]);

  return (
    <>
      {couchOpen && CouchRoot && (
        <Suspense fallback={null}>
          <CouchRoot
            onClose={() => {
              setCouchOpen(false);
              syncCoop();
            }}
          />
        </Suspense>
      )}
      {/* Pause reasons can outlive a disconnect. Expose current membership separately. */}
      {state.view && (
        <span
          hidden
          data-multiplayer-connected={
            !interrupted &&
            !state.waitingForHost &&
            state.view.disconnected.length === 0
          }
        />
      )}
      <HostConnectionWarning
        open={interrupted && !appDialogOpen}
        endReason={endReason}
        canContinue={host}
        rollback={
          confirmedRevision !== undefined &&
          (state.view?.revision ?? 0) > confirmedRevision
        }
        waiting={state.waitingForHost}
        synchronizing={state.synchronizing}
        error={state.error || state.lobby.error}
        onReconnect={() => session.reconnect()}
        onReturnToMenu={
          canLeaveInterruption ? returnFromInterruption : undefined
        }
      />
      {open && !savesOpen && !state.view && !interrupted ? (
        <Lobby
          session={session}
          initialInviteCode={entryInviteCode}
          steamInvite={
            !desktop && entryInviteCode
              ? steamInviteLink(entryInviteCode)
              : undefined
          }
          canAuthenticate={canAuthenticate}
          onAuthorize={authorize}
          onJoined={discardInvite}
          onDiscardInvite={discardInvite}
          onHosted={startChoosing}
          onChooseNew={() => {
            session.cancelCampaign();
            startChoosing();
          }}
          onCopyCode={copyCode}
          onClose={() => {
            discardInvite();
            setOpen(false);
            if (!state.lobby.lobbyId) choosing.current = false;
          }}
          onLeave={() => leaveLobby()}
        />
      ) : null}
      {savesOpen && !state.view && (
        <SavesDialog
          session={session}
          onClose={() => {
            setSavesOpen(false);
            if (session.getSnapshot().lobby.campaignLocked) setOpen(true);
          }}
        />
      )}
      {showResult && (
        <CoopResult
          ending={ending}
          complete={complete}
          host={host}
          hostName={coop?.hostName ?? "The host"}
          selfId={state.lobby.selfId}
          onWatch={() => setWatching(endingKey)}
          working={finishing}
          scoreStatus={
            scoreStatus?.matchId === completedMatch
              ? scoreStatus?.state
              : undefined
          }
          onRetryScore={() => {
            if (!completedMatch) return;
            scoreRetryMatch.current = completedMatch;
            setScoreAttempt((attempt) => attempt + 1);
          }}
          onRestart={() =>
            finishMatch(
              () => session.restart(),
              "The game could not be restarted.",
            )
          }
          onReturnToLobby={() =>
            finishMatch(
              () => session.backToLobby().then(startChoosing),
              "The multiplayer save did not finish.",
            )
          }
          onLeave={() => leaveLobby(true)}
        />
      )}
    </>
  );
}
