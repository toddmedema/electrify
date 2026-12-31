import manifest from "../data/RunCompatibility.json";
import { CrossplayApiError, type CrossplayApi } from "./CrossplayApi";
import { PeerDisconnectedError } from "./SessionTransport";
import type {
  AuthorityWindow,
  LobbyState,
  SessionEvent,
  SessionReply,
  SessionRequest,
  SessionServices,
} from "./SessionTransport";
import { TurnPeers } from "./TurnPeers";
import {
  onlineCheckpoints,
  readTransfer,
  storeTransfer,
} from "./OnlineCheckpoints";

interface RoomAuthority {
  epoch: string;
  binding: string;
  presence?: string;
  hostBinding: string;
  leaseRemainingMs: number;
  settledRelays?: Record<string, string>;
  hostLeaseOpen?: boolean;
  requiredIds: string[];
  locked: boolean;
  head: {
    savedAt: number;
    revision: number;
    epoch: string;
    digest: string;
  } | null;
}

interface RoomReply {
  lobby: LobbyState;
  authority?: RoomAuthority | null;
}

const INPUT_EVENTS = ["pointerdown", "keydown", "wheel"] as const;
const INTERRUPTED = "Connection to the multiplayer service was interrupted.";
const POLL_MS = 1_500;
const MATCH_POLL_MS = 5_500;
const MAX_AUTHORITY_MS = 4_000;
const RECOVERY_MS = 1_000;
const MATCH_BACKOFF_START_MS = MAX_AUTHORITY_MS - RECOVERY_MS;
const INITIAL_LOBBY: LobbyState = {
  available: true,
  members: [],
  connected: [],
};

export function onlineSessionServices(
  platformApi: CrossplayApi,
  displayName: () => string | undefined,
): SessionServices {
  let lobby: LobbyState = INITIAL_LOBBY;
  let roomId: string | undefined;
  let authority: AuthorityWindow | undefined;
  let grantDurationMs = 0;
  let presence: string | undefined;
  let connected: string[] = [];
  let roster = new Set<string>();
  let refreshedInvite:
    | {
        code: string;
        token: string;
        expiresAt: number;
        version: string;
      }
    | undefined;
  let version = 0;
  let applied = 0;
  let lastRequest = 0;
  let pollBarriers = 0;
  let latestAction = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let lastInput = Date.now();
  let suspended = false;
  let returning = false;
  let hiddenRoster: string[] | undefined;
  let presenceSeq = 0;
  let active = false;
  const listeners = new Set<(event: SessionEvent) => void>();
  const remainingMs = () =>
    authority
      ? Math.min(
          authority.wallDeadline - Date.now(),
          authority.monotonicDeadline -
            (performance.timeOrigin + performance.now()),
        )
      : 0;
  const relayAuthority = () => (remainingMs() > 0 ? authority : undefined);
  const liveAuthority = () => (suspended ? undefined : relayAuthority());

  function publish(state: LobbyState) {
    lobby = state;
    for (const listener of listeners) listener({ kind: "state", state });
  }

  let bulkQueue: Promise<unknown> = Promise.resolve();
  let bulkPending = 0;
  const api: CrossplayApi = {
    async request<T>(
      operation: string,
      body: unknown,
      options?: Parameters<CrossplayApi["request"]>[2],
    ) {
      if (!operation.startsWith("transfer/") && !operation.startsWith("save/"))
        return platformApi.request<T>(operation, body, options);
      if (bulkPending >= 8) throw new CrossplayApiError("transfer-limit");
      bulkPending++;
      const transfer = bulkQueue
        .then(() => {
          options?.signal?.throwIfAborted();
          return platformApi.request<T>(operation, body, options);
        })
        .finally(() => bulkPending--);
      bulkQueue = transfer.catch(() => undefined);
      return transfer;
    },
  };

  const peers = new TurnPeers(api, {
    message: (sender, payload) => {
      if (
        !liveAuthority() ||
        !connected.includes(sender) ||
        (roster.size > 0 && !roster.has(sender))
      )
        return;
      for (const listener of listeners)
        listener({ kind: "message", sender, payload });
    },
    status: (ids) => {
      // Publish only reports changes, so a roster learned while hidden must be
      // stored and applied when the tab returns.
      if (suspended) {
        hiddenRoster = ids;
        return;
      }
      hiddenRoster = undefined;
      connected = ids;
      publish({ ...lobby, connected });
    },
    storeTransfer: (peer, payload, signal) =>
      storeTransfer(api, peer, payload, signal),
    readTransfer: (peer, reference, signal) =>
      readTransfer(api, peer, reference, signal),
  });

  function retainMembers(members: LobbyState["members"]) {
    if (!members.length) return;
    roster = new Set(members.map((member) => member.id));
    // A link can open before the peer is published as connected; close it too.
    for (const id of peers.retained()) if (!roster.has(id)) peers.forget(id);
  }

  function expire(error?: string) {
    clearTimeout(expiry);
    authority = undefined;
    connected = [];
    peers.close();
    if (lobby.lobbyId) publish({ ...lobby, connected: [], error });
  }

  function schedule(delay?: number) {
    clearTimeout(timer);
    if (!active || suspended || !roomId || lobby.idleExpired) return;
    // Measure cadence from dispatch. On a partial grant poll early enough
    // for a fresh reply and, when possible, a stalled read plus recovery.
    const left = remainingMs();
    const elapsed = grantDurationMs - left;
    const interval =
      lobby.campaignLocked && left > 0
        ? Math.max(
            0,
            Math.min(
              MATCH_POLL_MS - elapsed,
              Math.max(POLL_MS - elapsed, left - MAX_AUTHORITY_MS - POLL_MS),
            ),
          )
        : POLL_MS;
    const scheduled = setTimeout(() => {
      if (pollBarriers) return schedule(POLL_MS);
      const before = version;
      const sequence = lastRequest + 1;
      let wait: number | undefined;
      let retryAt = Infinity;
      if (lobby.campaignLocked) {
        const remaining = remainingMs();
        // Backoff starts during the last second of a slow read, but
        // never preempts an eligible reply or overlaps the live attempt.
        wait =
          remaining > 0
            ? Math.min(remaining, MAX_AUTHORITY_MS)
            : MAX_AUTHORITY_MS;
        if (remaining > MAX_AUTHORITY_MS)
          retryAt = performance.now() + MATCH_BACKOFF_START_MS + POLL_MS;
      }
      let retry: number | undefined;
      void roomRequest(
        "state",
        {
          roomId,
          // Older servers accept only the room ID.
          ...(lobby.allAway !== undefined && {
            background: document.visibilityState === "hidden",
            idleMs: Math.max(0, Date.now() - lastInput),
          }),
        },
        false,
        wait,
      )
        .catch((error: unknown) => {
          retry = Math.max(0, Math.min(POLL_MS, retryAt - performance.now()));
          if (
            before !== version ||
            sequence < applied ||
            sequence < latestAction ||
            !(error instanceof CrossplayApiError)
          )
            return;
          if (
            error.code === "invalid_invite" ||
            error.code === "room_unavailable"
          ) {
            version++;
            roomId = undefined;
            expire();
            publish({
              ...INITIAL_LOBBY,
              error: "This multiplayer room is no longer available.",
            });
          } else if (
            error.code === "unauthenticated" ||
            error.code === "seat_reclaim_required"
          ) {
            expire(
              "Your multiplayer seat needs to be reconnected on this device.",
            );
          }
        })
        .finally(() => {
          if (timer === scheduled && before === version) schedule(retry);
        });
    }, delay ?? interval);
    timer = scheduled;
  }

  async function roomRequest(
    operation: string,
    body: object,
    userAction = false,
    wait?: number,
  ) {
    const current = version;
    const sequence = ++lastRequest;
    const monotonic = performance.now();
    const wall = Date.now();
    const action = operation !== "state";
    // A locked host must keep renewing while an in-room roster update
    // is pending. Room and authority transitions still serialize with polls.
    const blocksPoll =
      action &&
      !(
        lobby.campaignLocked &&
        lobby.hostId === lobby.selfId &&
        (operation === "remove" || operation === "member")
      );
    if (action) latestAction = sequence;
    if (blocksPoll) pollBarriers++;
    let result: RoomReply;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const controller = wait !== undefined ? new AbortController() : undefined;
      const request = api.request<RoomReply>(`room/${operation}`, body, {
        userAction,
        signal: controller?.signal,
      });
      if (controller) {
        // Bound local waiting even when the underlying IPC ignores abort.
        result = await Promise.race([
          request,
          new Promise<never>((_, reject) => {
            timeout = setTimeout(() => {
              controller.abort();
              reject(new CrossplayApiError("cancelled"));
            }, wait);
          }),
        ]);
      } else result = await request;
    } finally {
      clearTimeout(timeout);
      if (blocksPoll) pollBarriers--;
    }
    if (
      !active ||
      current !== version ||
      sequence < applied ||
      (!action && sequence < latestAction)
    )
      return lobby;
    applied = sequence;
    roomId = result.lobby.lobbyId;
    const elapsed = Math.max(performance.now() - monotonic, Date.now() - wall);
    const fresh = elapsed < MAX_AUTHORITY_MS;
    // A late reply can predate a guest who has since joined and connected.
    if (fresh) retainMembers(result.lobby.members);
    const grant = result.authority;
    if (
      operation === "create" ||
      operation === "join" ||
      operation === "reconnect"
    ) {
      presence = grant?.presence;
      lastInput = Date.now();
    }
    if (
      result.lobby.inviteCode &&
      result.lobby.inviteToken &&
      result.lobby.inviteExpiresAt &&
      result.lobby.inviteVersion
    ) {
      refreshedInvite = {
        code: result.lobby.inviteCode,
        token: result.lobby.inviteToken,
        expiresAt: result.lobby.inviteExpiresAt,
        version: result.lobby.inviteVersion,
      };
    } else if (
      refreshedInvite?.version !== result.lobby.inviteVersion ||
      (refreshedInvite && refreshedInvite.expiresAt <= Date.now())
    ) {
      refreshedInvite = undefined;
    }
    const lobbyView = {
      ...result.lobby,
      restoreOnReturn:
        operation === "reconnect" &&
        roomId === lobby.lobbyId &&
        !!grant?.head &&
        grant.epoch !== grant.head.epoch,
      savedAt:
        lobby.lobbyId === result.lobby.lobbyId ? lobby.savedAt : undefined,
      sharedAt: grant?.head?.savedAt ?? result.lobby.sharedAt,
      confirmedRevision: grant?.head?.revision,
      inviteCode: refreshedInvite?.code,
      inviteToken: refreshedInvite?.token,
      authorityEpoch: grant?.epoch,
      campaignLocked: grant?.locked,
      hostLeaseOpen: grant?.hostLeaseOpen,
      requiredPlayers: grant?.requiredIds,
      recoveryAvailable: !!grant?.head && grant.head.epoch !== grant?.epoch,
    };
    if (result.lobby.idleExpired) {
      clearTimeout(timer);
      expire();
      publish({
        ...lobbyView,
        connected: [],
        error: "Nobody played for four hours. Reconnect to continue.",
      });
      return lobby;
    }
    const selfId = result.lobby.selfId;
    const hostId = result.lobby.hostId;
    const granted =
      fresh &&
      grant &&
      roomId &&
      selfId &&
      hostId &&
      grant.leaseRemainingMs > elapsed;
    if (granted && grant && roomId && selfId && hostId) {
      if (authority && authority.epoch !== grant.epoch) expire();
      const remaining = Math.min(12_000, grant.leaseRemainingMs);
      grantDurationMs = remaining;
      authority = {
        epoch: grant.epoch,
        monotonicDeadline: performance.timeOrigin + monotonic + remaining,
        wallDeadline: wall + remaining,
      };
      clearTimeout(expiry);
      expiry = setTimeout(
        () => {
          expire(
            document.visibilityState === "hidden" || suspended || returning
              ? undefined
              : INTERRUPTED,
          );
        },
        Math.max(0, remaining - elapsed),
      );
      publish({
        ...lobbyView,
        sharedAt: grant.head?.savedAt,
        recoveryAvailable: !!grant.head && grant.head.epoch !== grant.epoch,
        connected,
      });
      if (relayAuthority()) {
        peers.update(
          {
            roomId,
            selfId,
            hostId,
            epoch: grant.epoch,
            binding: grant.binding,
            leaseRemainingMs: remaining,
            settledRelays: grant.settledRelays,
          },
          monotonic,
        );
      }
    } else if (
      fresh ||
      (grant && authority && grant.epoch !== authority.epoch)
    ) {
      // A guest who stayed online while the host slept may have missed the
      // entire presence window. Rejoin once when the host reopens the room.
      const hostReturned =
        fresh &&
        operation === "state" &&
        selfId !== hostId &&
        lobby.hostLeaseOpen === false &&
        grant?.hostLeaseOpen;
      expire();
      publish({ ...lobbyView, connected: [] });
      if (hostReturned && !suspended) resume();
    } else if (relayAuthority()) {
      publish({ ...lobbyView, connected });
    } else {
      publish({ ...lobbyView, connected: [] });
    }
    return lobby;
  }

  function recordInput() {
    if (document.visibilityState !== "hidden") lastInput = Date.now();
  }

  function suspend() {
    if (suspended) return;
    suspended = true;
    clearTimeout(timer);
    // The relay stays up until the lease ends. After a long hide, the host
    // must reconnect to open the match again.
    if (roomId && presence)
      void api
        .request("room/suspend", {
          roomId,
          presence,
          seq: ++presenceSeq,
        })
        .catch(() => undefined);
  }

  function resume() {
    if (document.visibilityState === "hidden") return;
    recordInput();
    const wasSuspended = suspended;
    suspended = false;
    if (hiddenRoster) {
      connected = hiddenRoster;
      hiddenRoster = undefined;
      publish({ ...lobby, connected });
    }
    if (!roomId || returning || lobby.idleExpired) return;
    if (!presence || (!wasSuspended && liveAuthority())) {
      schedule(0);
      return;
    }

    // Browser freezes can outlast a lease. Only this exact presence may
    // reconnect silently. A different device requires an explicit action.
    returning = true;
    const current = version;
    clearTimeout(timer);
    void roomRequest("reconnect", {
      roomId,
      presence,
      rules: manifest.multiplayerCompatibilityId,
    })
      .catch(() => {
        if (active && current === version && !liveAuthority())
          expire(INTERRUPTED);
      })
      .finally(() => {
        returning = false;
        if (active && current === version) schedule();
      });
  }

  function onVisibility() {
    if (document.visibilityState === "hidden") schedule(0);
    else resume();
  }

  return {
    authority: liveAuthority,
    onlineCampaigns: true,
    checkpoints: onlineCheckpoints(
      api,
      () => ({ roomId, seatId: lobby.selfId }),
      (savedAt) => publish({ ...lobby, savedAt }),
      async ({ roomId, seatId, epoch, digest }) => {
        const monotonic = performance.now();
        const wall = Date.now();
        const { lobby, authority } = await api.request<RoomReply>(
          "room/state",
          { roomId },
        );
        const elapsed = Math.max(
          performance.now() - monotonic,
          Date.now() - wall,
        );
        if (
          elapsed >= MAX_AUTHORITY_MS ||
          lobby.lobbyId !== roomId ||
          lobby.selfId !== seatId ||
          lobby.hostId !== seatId ||
          !authority?.locked ||
          !authority.hostLeaseOpen ||
          authority.epoch !== epoch ||
          authority.binding !== authority.hostBinding ||
          authority.leaseRemainingMs <= elapsed
        )
          return;
        if (authority.head?.epoch !== epoch) return "missing";
        if (authority.head.digest === digest) return "confirmed";
      },
    ),
    transport: {
      subscribe(listener) {
        listeners.add(listener);
        active = true;
        for (const event of INPUT_EVENTS)
          document.addEventListener(event, recordInput, {
            passive: true,
            capture: true,
          });
        document.addEventListener("visibilitychange", onVisibility);
        window.addEventListener("online", resume);
        window.addEventListener("pagehide", suspend);
        window.addEventListener("pageshow", resume);
        return () => {
          listeners.delete(listener);
          if (listeners.size) return;
          active = false;
          version++;
          clearTimeout(timer);
          expire();
          for (const event of INPUT_EVENTS)
            document.removeEventListener(event, recordInput, true);
          document.removeEventListener("visibilitychange", onVisibility);
          window.removeEventListener("online", resume);
          window.removeEventListener("pagehide", suspend);
          window.removeEventListener("pageshow", resume);
        };
      },
      async request<Request extends SessionRequest>(
        input: Request,
      ): Promise<SessionReply<Request>> {
        type Reply = SessionReply<Request>;
        if (input.kind === "state") return lobby as Reply;
        if (input.kind === "send") {
          if (!liveAuthority() || (roster.size > 0 && !roster.has(input.to)))
            throw new PeerDisconnectedError();
          await peers.send(input.to, input.payload);
          return undefined as Reply;
        }
        if (input.kind === "leave") {
          const departed = roomId;
          version++;
          roomId = undefined;
          refreshedInvite = undefined;
          clearTimeout(timer);
          expire();
          publish(INITIAL_LOBBY);
          if (departed) await api.request("room/leave", { roomId: departed });
          return lobby as Reply;
        }
        if (input.kind === "create" || input.kind === "join") {
          version++;
          expire();
          roomId = undefined;
          refreshedInvite = undefined;
          const name =
            Array.from((displayName() ?? "").replace(/\p{Cc}/gu, "").trim())
              .slice(0, 20)
              .join("") || "Player";
          const joining = version;
          return (await roomRequest(
            input.kind,
            {
              rules: input.rules,
              name,
              ...(input.kind === "join" && { invite: input.lobbyId }),
            },
            true,
          ).finally(() => {
            if (version === joining) schedule();
          })) as Reply;
        }
        if (input.kind === "restart-host") {
          if (!roomId || !presence || lobby.hostId !== lobby.selfId)
            throw new CrossplayApiError("authority_changed");
          const campaign = roomId;
          const restartVersion = version;
          const action = ++lastRequest;
          latestAction = action;
          pollBarriers++;
          try {
            await api.request("room/leave", { roomId: campaign });
            if (
              !active ||
              restartVersion !== version ||
              latestAction !== action ||
              roomId !== campaign
            )
              return lobby as Reply;
            return (await roomRequest(
              "reconnect",
              {
                roomId: campaign,
                rules: manifest.multiplayerCompatibilityId,
              },
              true,
            )) as Reply;
          } finally {
            pollBarriers--;
            if (restartVersion === version) schedule();
          }
        }
        const current = version;
        const { kind, ...body } = input;
        return (await roomRequest(
          kind,
          {
            roomId,
            ...body,
            ...(input.kind === "reconnect" &&
              input.roomId &&
              roomId &&
              input.roomId !== roomId &&
              lobby.hostId === lobby.selfId &&
              !lobby.campaignLocked && { replaceLobby: roomId }),
            ...(kind === "reconnect" && {
              rules: manifest.multiplayerCompatibilityId,
            }),
          },
          kind === "reconnect",
        ).finally(() => {
          if (
            version === current &&
            (kind === "reconnect" || lobby.campaignLocked)
          )
            schedule();
        })) as Reply;
      },
    },
  };
}
