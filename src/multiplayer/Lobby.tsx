import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Alert,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { ChevronLeftGlyph } from "../components/base/Glyphs";
import SignInButtons from "../components/base/SignInButtons";
import type { SignInOptions } from "../Globals";
import { APP_VERSION } from "../AppVersion";
import { getDesktop } from "../Desktop";
import { useConnectedController } from "../desktop/InputPresentation";
import { refreshToUpdate } from "../helpers/Cache";
import { companyDisplayName } from "../helpers/UtilityLogoAssignment";
import type { MultiplayerSession } from "./Session";
import { seatAssignments } from "./Slots";
import { crossplayFailure } from "./CrossplayApi";
import {
  parseCrossplayInvite,
  rememberCrossplayInvite,
  rememberDesktopUpdateInvite,
} from "./CrossplayInvite";
import { multiplayerUpdateRequired } from "./PublishedVersion";
import CoopInviteCode from "../components/base/CoopInviteCode";
import { focusInitialDialogAction } from "../components/base/dialogFocus";
import "./Lobby.css";

/**
 * Friends host or join here. A guest waits here until the host shows a game, and the whole lobby
 * gathers here to pick companies before resuming a multiplayer save.
 */
export default function Lobby({
  session,
  onHosted,
  onSignIn,
  webAuth,
  onJoined,
  onDiscardInvite,
  canAuthenticate = true,
  onChooseNew,
  onCopyCode,
  onClose,
  onLeave,
  initialInviteCode,
  steamInvite,
}: {
  session: MultiplayerSession;
  /** The host's new lobby goes straight to choosing a game. */
  onHosted?: () => void;
  webAuth?: "checking" | "sign-in" | "ready";
  onSignIn?: (options: SignInOptions) => Promise<boolean>;
  onJoined?: () => void;
  onDiscardInvite?: () => void;
  canAuthenticate?: boolean;
  /** Host: set the multiplayer save aside and choose a new game. */
  onChooseNew: () => void;
  onCopyCode: () => void;
  onClose: () => void;
  onLeave: () => void;
  initialInviteCode?: string;
  steamInvite?: string;
}) {
  const { lobby, pendingCampaign, busy, entryOperation, error } =
    useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [code, setCode] = useState("");
  const [failure, setFailure] = useState<string>();
  const [entryAttempt, setEntryAttempt] = useState<"host" | "join">();
  const entryVersion = useRef(0);
  const [authorizing, setAuthorizing] = useState(false);
  const desktop = getDesktop();
  const steam = desktop?.steamEdition === true;
  const controllerConnected = useConnectedController();
  const checkRelease =
    APP_VERSION !== "dev" && session.onlineCampaigns && (!desktop || steam);
  const [checkingRelease, setCheckingRelease] = useState(checkRelease);
  const [needsUpdate, setNeedsUpdate] = useState(false);
  const entering = !lobby.lobbyId && !entryOperation;
  useEffect(() => {
    if (!checkRelease || !entering) return;
    let live = true;
    void multiplayerUpdateRequired(steam).then((required) => {
      if (!live) return;
      setCheckingRelease(false);
      setNeedsUpdate(required);
    });
    return () => {
      live = false;
    };
  }, [checkRelease, entering, steam]);
  useEffect(
    () => () => {
      entryVersion.current++;
    },
    [],
  );
  useEffect(() => {
    entryVersion.current++;
    setAuthorizing(false);
  }, [initialInviteCode]);
  async function authorized(action: () => Promise<void> | void) {
    const attempt = ++entryVersion.current;
    setAuthorizing(true);
    try {
      if (checkRelease && (await multiplayerUpdateRequired(steam))) {
        if (attempt === entryVersion.current) setNeedsUpdate(true);
        return;
      }
      if (attempt === entryVersion.current) await action();
    } finally {
      if (attempt === entryVersion.current) setAuthorizing(false);
    }
  }
  function dismissEntry() {
    entryVersion.current++;
    onClose();
  }
  const mode =
    !lobby.lobbyId || entryOperation === "join"
      ? "entry"
      : pendingCampaign
        ? "campaign"
        : "waiting";
  const openedMode = useRef<typeof mode | null>(null);
  useEffect(() => {
    // The opening animation moves focus itself, and only when the player has not
    // already navigated. A later mode change moves to that mode's first action.
    if (openedMode.current === null) {
      openedMode.current = mode;
      return;
    }
    if (openedMode.current === mode) return;
    openedMode.current = mode;
    focusInitialDialogAction(
      document
        .getElementById("multiplayer-lobby-title")
        ?.closest<HTMLElement>('[role="dialog"]') ?? null,
      { force: true },
    );
  }, [mode]);
  const host = !!lobby.selfId && lobby.selfId === lobby.hostId;
  const hostName =
    lobby.members.find((member) => member.id === lobby.hostId)?.name ||
    "the host";
  const connected = (id: string) =>
    id === lobby.selfId || lobby.connected.includes(id);
  const run = (action: () => Promise<unknown>, attempt: "host" | "join") => {
    setEntryAttempt(attempt);
    setFailure(undefined);
    void action().catch((error) => {
      setFailure(crossplayFailure(error, "Try again."));
    });
  };
  const notice = failure || error || lobby.error;
  const invite = session.onlineCampaigns
    ? parseCrossplayInvite(initialInviteCode ?? code)
    : /^[0-9]{6}$/.test(code)
      ? code
      : undefined;
  const canConnect =
    canAuthenticate &&
    lobby.available &&
    !busy &&
    !authorizing &&
    !checkingRelease;
  const canJoin = canConnect && invite;
  function join() {
    if (!invite) return;
    run(
      () =>
        authorized(async () => {
          await session.join(invite);
          onJoined?.();
        }),
      "join",
    );
  }
  async function signIn(options: SignInOptions) {
    const attempt = ++entryVersion.current;
    setAuthorizing(true);
    try {
      if (!(await onSignIn?.(options))) return false;
    } finally {
      if (attempt === entryVersion.current) setAuthorizing(false);
    }
    if (attempt === entryVersion.current && initialInviteCode) join();
    return true;
  }
  const needsSignIn = webAuth === "checking" || webAuth === "sign-in";
  const entryReady = webAuth !== "checking" && canConnect;
  const enteredDialog = useRef<HTMLElement | null>(null);
  useEffect(() => {
    // Sign-in can finish after the opening animation or leave focus on the dialog.
    if (webAuth && entryReady) focusInitialDialogAction(enteredDialog.current);
  }, [webAuth, entryReady]);
  const joinFailed = entryAttempt === "join" && !!failure;
  const openInSteam = steamInvite && (
    <Button
      disabled={busy || authorizing}
      onClick={() => window.location.assign(steamInvite)}
    >
      Open in Steam
    </Button>
  );
  if (mode === "entry" && needsUpdate)
    return (
      <Dialog
        open
        fullWidth
        maxWidth="xs"
        onClose={dismissEntry}
        aria-labelledby="multiplayer-update-title"
        aria-describedby="multiplayer-update-message"
      >
        <DialogTitle id="multiplayer-update-title">Update required</DialogTitle>
        <DialogContent>
          <Typography id="multiplayer-update-message">
            {steam
              ? "To play online, quit and let Steam update Electrify. Then open the game again."
              : "Refresh Electrify to get the latest version and play online."}
            {steam &&
              desktop.couchRequest &&
              controllerConnected &&
              " To play locally, go back and choose Local Co-op on the main menu."}
          </Typography>
        </DialogContent>
        <DialogActions disableSpacing sx={{ flexWrap: "wrap", gap: 1 }}>
          <Button onClick={dismissEntry}>Back</Button>
          {openInSteam}
          <Button
            variant="contained"
            autoFocus
            onClick={() => {
              if (steam) {
                if (invite) rememberDesktopUpdateInvite(invite);
                void desktop.quit();
              } else {
                if (invite) rememberCrossplayInvite(invite);
                refreshToUpdate();
              }
            }}
          >
            {steam ? "Quit to update" : "Refresh to update"}
          </Button>
        </DialogActions>
      </Dialog>
    );
  return (
    <Dialog
      className="coopLobby"
      open
      fullWidth
      maxWidth="sm"
      onClose={
        busy
          ? undefined
          : mode === "entry"
            ? dismissEntry
            : mode === "campaign" && host
              ? onChooseNew
              : undefined
      }
      aria-labelledby="multiplayer-lobby-title"
      slotProps={{
        transition: {
          onEntered: (node: HTMLElement) => {
            // Replace MUI's container autofocus, preserving navigation during the animation.
            enteredDialog.current = node;
            if (!webAuth || entryReady) focusInitialDialogAction(node);
          },
        },
      }}
    >
      <DialogTitle
        component="div"
        // Only the heading inside names the dialog, not the Back button beside it.
        id="multiplayer-lobby-header"
        className={mode === "entry" ? "coopLobbyHeader" : undefined}
      >
        {mode === "entry" && (
          <IconButton
            aria-label="Back"
            edge="start"
            color="primary"
            disabled={busy}
            onClick={dismissEntry}
          >
            <ChevronLeftGlyph />
          </IconButton>
        )}
        <Typography
          component="h2"
          variant="h6"
          id="multiplayer-lobby-title"
          sx={{ overflowWrap: "anywhere", minWidth: 0 }}
        >
          {pendingCampaign ? "Pick your company" : "Play online"}
        </Typography>
      </DialogTitle>
      <DialogContent sx={{ position: "relative" }}>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {notice && (
            <Alert
              id="coop-lobby-notice"
              severity="warning"
              onClose={() => {
                setFailure(undefined);
                session.dismissError();
              }}
            >
              {notice}
            </Alert>
          )}
          {mode === "entry" &&
            (!lobby.available || !canAuthenticate) &&
            !notice && (
              <Typography variant="body2" color="text.secondary">
                Connect to Steam or open Electrify in your browser to play
                online.
              </Typography>
            )}
          {mode === "entry" && needsSignIn && (
            <>
              {webAuth === "checking" ? (
                <Typography role="status">Checking sign-in…</Typography>
              ) : (
                <Stack sx={{ alignItems: "center" }} spacing={1}>
                  <Typography>
                    {initialInviteCode
                      ? "Sign in to join the game."
                      : "Sign in to host or join a game."}
                  </Typography>
                  <SignInButtons
                    key={initialInviteCode}
                    disabled={!canConnect}
                    onSignIn={signIn}
                  />
                </Stack>
              )}
              {openInSteam}
            </>
          )}
          {mode === "entry" && !needsSignIn && (
            <>
              {!initialInviteCode && (
                <>
                  <Button
                    variant="contained"
                    size="large"
                    disabled={!canConnect}
                    onClick={() =>
                      run(
                        () =>
                          authorized(async () => {
                            await session.create();
                            onHosted?.();
                          }),
                        "host",
                      )
                    }
                  >
                    Host a game
                  </Button>
                  <Divider>Join a friend</Divider>
                </>
              )}
              <form
                className={initialInviteCode ? undefined : "coopJoinRow"}
                onSubmit={(event) => {
                  event.preventDefault();
                  if (canJoin) join();
                }}
              >
                {!initialInviteCode && (
                  <TextField
                    label={
                      session.onlineCampaigns
                        ? "Invite code"
                        : "6-digit invite code"
                    }
                    placeholder={
                      session.onlineCampaigns ? "6 characters" : undefined
                    }
                    value={code}
                    disabled={busy || authorizing}
                    error={joinFailed}
                    onChange={(event) => {
                      if (joinFailed) setFailure(undefined);
                      setCode(
                        session.onlineCampaigns
                          ? event.target.value.slice(0, 160)
                          : event.target.value
                              .replace(/[\s-]/g, "")
                              .slice(0, 6),
                      );
                    }}
                    autoComplete="off"
                    slotProps={{
                      htmlInput: {
                        inputMode: session.onlineCampaigns ? "text" : "numeric",
                        autoCapitalize: "off",
                        spellCheck: false,
                        "aria-describedby": joinFailed
                          ? "coop-lobby-notice"
                          : undefined,
                      },
                    }}
                  />
                )}
                <Button
                  type="submit"
                  variant={initialInviteCode ? "contained" : "outlined"}
                  fullWidth={!!initialInviteCode}
                  disabled={!canJoin}
                >
                  Join
                </Button>
              </form>
              {openInSteam}
              {initialInviteCode && joinFailed && (
                <Button
                  onClick={() => {
                    setCode("");
                    setFailure(undefined);
                    onDiscardInvite?.();
                  }}
                >
                  Enter another code
                </Button>
              )}
            </>
          )}
          {mode === "waiting" && lobby.campaignLocked && (
            <>
              {!host && <Typography>Waiting for the host.</Typography>}
              {host &&
              lobby.recoveryAvailable &&
              session.hasOnlineAuthority() ? (
                <Button
                  variant="contained"
                  disabled={!session.canRecover()}
                  onClick={() => run(() => session.recover(), "host")}
                >
                  Resume campaign
                </Button>
              ) : (
                <Button onClick={() => run(() => session.reconnect(), "join")}>
                  Reconnect
                </Button>
              )}
            </>
          )}
          {mode === "waiting" && !lobby.campaignLocked && (
            <Stack
              direction="row"
              spacing={1}
              role="status"
              sx={{ alignItems: "center" }}
            >
              <CircularProgress size={20} />
              <Typography>
                {host
                  ? "Opening your lobby…"
                  : connected(lobby.hostId!)
                    ? `Waiting for ${hostName} to share the custom setup…`
                    : `Connecting to ${hostName}…`}
              </Typography>
            </Stack>
          )}
          {mode === "waiting" &&
            session.onlineCampaigns &&
            !lobby.campaignLocked &&
            !session.hasOnlineAuthority() && (
              <Button
                variant="outlined"
                onClick={() => run(() => session.reconnect(), "join")}
              >
                Reconnect
              </Button>
            )}
          {mode === "campaign" && pendingCampaign && (
            <CampaignSlots
              session={session}
              host={host}
              hostName={hostName}
              onCopyCode={onCopyCode}
              onFailure={setFailure}
            />
          )}
          {busy && mode === "campaign" && (
            <CircularProgress size={20} aria-label="Loading multiplayer" />
          )}
        </Stack>
        {busy && mode === "entry" && (
          <Stack
            direction="row"
            spacing={1}
            role="status"
            sx={{
              // Cover the whole content so the modal keeps the size the form had before the
              // operation, instead of the spinner being appended beneath it.
              position: "absolute",
              inset: 0,
              alignItems: "center",
              justifyContent: "center",
              zIndex: 1,
              pointerEvents: "none",
              background:
                "color-mix(in srgb, var(--dialog-paper) 85%, transparent)",
            }}
          >
            <CircularProgress size={20} aria-hidden="true" />
            <Typography variant="body2">
              {entryOperation === "join" ? "Finding game…" : "Creating lobby…"}
            </Typography>
          </Stack>
        )}
      </DialogContent>
      {mode !== "entry" && (
        <DialogActions>
          {mode === "campaign" && host && (
            <Button disabled={busy} onClick={onChooseNew}>
              Choose a new game
            </Button>
          )}
          <Button disabled={busy} onClick={onLeave}>
            Leave lobby
          </Button>
        </DialogActions>
      )}
    </Dialog>
  );
}

/**
 * A lobby member can take an open company. Returning players keep their own unless they pick
 * another.
 */
function CampaignSlots({
  session,
  host,
  hostName,
  onCopyCode,
  onFailure,
}: {
  session: MultiplayerSession;
  host: boolean;
  hostName: string;
  onCopyCode: () => void;
  onFailure: (message?: string) => void;
}) {
  const { lobby, pendingCampaign, busy } = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
  );
  const campaign = pendingCampaign!;
  const { bySeat } = seatAssignments(campaign, lobby.members);
  const blocker = session.resumeBlocker();
  const connected = (id: string) =>
    id === lobby.selfId || lobby.connected.includes(id);
  const run = (action: () => Promise<unknown>) => {
    onFailure(undefined);
    void action().catch((error) =>
      onFailure(crossplayFailure(error, "Try again.")),
    );
  };
  return (
    <>
      <ul className="coopLobbyRoster coopSlots" aria-label="Companies">
        {campaign.players.map((player) => {
          const companyName = companyDisplayName(player);
          const retired = !campaign.requiredPlayerIds.includes(player.id);
          const occupant = bySeat.get(player.id);
          const mine = occupant?.id === lobby.selfId;
          const canTake = !occupant && (!retired || player.id === lobby.selfId);
          return (
            <li key={player.id} aria-label={`${companyName}'s company`}>
              <span className="coopSlotName">
                <Typography component="span" variant="subtitle2">
                  {companyName}
                </Typography>
                <Typography
                  component="span"
                  variant="body2"
                  color="text.secondary"
                >
                  {retired ? "Retired company" : "Saved company"}
                </Typography>
              </span>
              <span className="coopSlotState">
                {canTake ? (
                  <Button
                    size="small"
                    variant="outlined"
                    disabled={busy}
                    aria-label={`Take ${companyName}'s company`}
                    onClick={() => run(() => session.claimSlot(player.id))}
                  >
                    Take
                  </Button>
                ) : (
                  <Typography
                    component="span"
                    variant="body2"
                    color={
                      occupant || retired ? "text.secondary" : "warning.main"
                    }
                  >
                    {occupant
                      ? [
                          mine ? "You" : occupant.name,
                          connected(occupant.id) ? "" : "Connecting…",
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : retired
                        ? "Not needed"
                        : "Open"}
                  </Typography>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {blocker && (
        <Typography role="status" variant="body2" color="text.secondary">
          {blocker}
        </Typography>
      )}
      {host ? (
        <>
          {lobby.inviteCode && (
            <CoopInviteCode
              code={lobby.inviteCode}
              onCopy={onCopyCode}
              prominent={!!blocker}
              disabled={busy}
            />
          )}
          <Button
            variant="contained"
            size="large"
            disabled={busy || !!blocker}
            onClick={() =>
              run(() => session.start({ saved: true, id: campaign.id }))
            }
          >
            Resume game
          </Button>
        </>
      ) : (
        <Typography role="status" color="text.secondary">
          Waiting for {hostName} to resume…
        </Typography>
      )}
    </>
  );
}
