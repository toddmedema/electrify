import { TextEncoder } from "util";
import { crossplayPost } from "./CrossplayHttp";
import {
  CrossplayApiError,
  type CrossplayApi,
  type CrossplayRequestOptions,
} from "./CrossplayApi";
import { onlineSessionServices } from "./OnlineSessionServices";
import { PeerDisconnectedError } from "./SessionTransport";
import type { LobbyMember } from "./SessionTransport";
import { TurnPeers } from "./TurnPeers";
import type { World } from "./Types";
import { COOP_TEST_SPEC } from "../testing/MultiplayerFixtures";

jest.mock("./TurnPeers", () => ({ TurnPeers: jest.fn() }));
jest.mock("./WorkerClient", () => ({
  createSnapshotWorker: () => ({
    postMessage() {
      this.onmessage?.({
        data: { ok: true, value: { content: "payload", digest: "initial" } },
      });
    },
    onmessage: jest.fn(),
    terminate() {},
  }),
}));

const host = { id: "host", name: "Host" };
const guest = { id: "guest", name: "Guest" };
const authority = {
  epoch: "epoch",
  binding: "host-device",
  presence: "presence",
  hostBinding: "host-device",
  leaseRemainingMs: 12_000,
  requiredIds: [],
  locked: false,
  head: null,
};
const reply = (members: LobbyMember[]) => ({
  lobby: {
    available: true,
    lobbyId: "room",
    hostId: "host",
    selfId: "host",
    members,
    connected: [],
  },
  authority,
});

let links: string[];
let peers: {
  update: jest.Mock;
  forget: jest.Mock;
  close: jest.Mock;
  send: jest.Mock;
  retained: jest.Mock;
};

beforeEach(() => {
  jest.useFakeTimers();
  // Jest substitutes a function, which corrupts numeric authority deadlines.
  Object.defineProperty(performance, "timeOrigin", {
    value: 0,
    configurable: true,
  });
  links = [];
  peers = {
    update: jest.fn(),
    forget: jest.fn((id: string) => {
      links = links.filter((link) => link !== id);
    }),
    close: jest.fn(() => {
      links = [];
    }),
    send: jest.fn(async () => undefined),
    retained: jest.fn(() => [...links]),
  };
  (TurnPeers as unknown as jest.Mock).mockImplementation(() => peers);
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

/** A host room whose next `remove` reply is released by the test. */
function hostRoom() {
  let release!: (members: LobbyMember[]) => void;
  const request = jest.fn(async (operation: string) => {
    if (operation === "room/create") return reply([host, guest]);
    if (operation === "room/remove")
      return new Promise((resolve) => {
        release = (members) => resolve(reply(members));
      });
    return reply([host, guest]);
  });
  const services = onlineSessionServices(
    { request: request as CrossplayApi["request"] },
    () => "Host",
  );
  const unsubscribe = services.transport.subscribe(() => undefined);
  return {
    request,
    transport: services.transport,
    unsubscribe,
    async create() {
      await services.transport.request({ kind: "create", rules: "rules" });
    },
    async remove(after: number) {
      const removed = services.transport.request({
        kind: "remove",
        seatId: "guest",
      });
      await Promise.resolve();
      jest.advanceTimersByTime(after);
      release([host]);
      await removed;
    },
  };
}

test("a hidden host stays connected beyond a minute, but pagehide suspends immediately", async () => {
  const visibility = jest
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  const room = hostRoom();
  const show = (state: DocumentVisibilityState) => {
    visibility.mockReturnValue(state);
    document.dispatchEvent(new Event("visibilitychange"));
  };
  try {
    await room.create();
    const suspensions = () =>
      room.request.mock.calls.filter(
        ([operation]) => operation === "room/suspend",
      );
    show("hidden");
    expect(suspensions()).toHaveLength(0);
    show("visible");
    jest.advanceTimersByTime(60_000);
    expect(suspensions()).toHaveLength(0);
    show("hidden");
    jest.advanceTimersByTime(65_000);
    expect(suspensions()).toHaveLength(0);
    window.dispatchEvent(new Event("pagehide"));
    expect(suspensions()).toHaveLength(1);
    jest.advanceTimersByTime(60_000);
    expect(suspensions()).toHaveLength(1);

    show("visible");
    expect(room.request.mock.calls.map(([op]) => op)).toContain(
      "room/reconnect",
    );
  } finally {
    room.unsubscribe();
    visibility.mockRestore();
  }
});

test("a timed-out room stops polling and cannot reopen on a visibility event", async () => {
  const visibility = jest
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  const request = jest.fn(async (operation: string) => {
    const result = reply([host, guest]);
    return {
      ...result,
      lobby: {
        ...result.lobby,
        allAway: false,
        idleExpired: operation === "room/state",
      },
    };
  });
  const services = onlineSessionServices(
    { request: request as CrossplayApi["request"] },
    () => "Host",
  );
  let expired!: () => void;
  const closed = new Promise<void>((resolve) => {
    expired = resolve;
  });
  const unsubscribe = services.transport.subscribe((event) => {
    if (event.kind === "state" && event.state.idleExpired) expired();
  });
  try {
    await services.transport.request({ kind: "create", rules: "rules" });
    jest.advanceTimersByTime(1500);
    await closed;
    expect(services.authority?.()).toBeUndefined();
    document.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();
    jest.advanceTimersByTime(60_000);
    expect(request.mock.calls.map(([operation]) => operation)).toEqual([
      "room/create",
      "room/state",
    ]);
  } finally {
    unsubscribe();
    visibility.mockRestore();
  }
});

test("a locked room slows polling but retries failed renewals before expiry", async () => {
  const request = jest.fn(async (operation: string) => {
    if (operation === "room/state") throw new CrossplayApiError("unavailable");
    return {
      ...reply([host, guest]),
      authority: { ...authority, locked: true },
    };
  });
  const services = onlineSessionServices(
    { request: request as CrossplayApi["request"] },
    () => "Host",
  );
  const unsubscribe = services.transport.subscribe(() => undefined);
  try {
    await services.transport.request({ kind: "create", rules: "rules" });
    const polls = () =>
      request.mock.calls.filter(([op]) => op === "room/state").length;
    jest.advanceTimersByTime(4900);
    expect(polls()).toBe(0);
    jest.advanceTimersByTime(600);
    expect(polls()).toBe(1);
    for (let i = 0; i < 8; i++) await Promise.resolve();
    jest.advanceTimersByTime(1500);
    expect(polls()).toBe(2);
  } finally {
    unsubscribe();
  }
});

test("a hung match poll is abandoned in time to renew the lease", async () => {
  let polls = 0;
  const request = jest.fn(
    async (
      operation: string,
      _body: unknown,
      options?: CrossplayRequestOptions,
    ) => {
      if (operation === "room/state" && ++polls === 1)
        await new Promise((_resolve, reject) =>
          options?.signal?.addEventListener("abort", () =>
            reject(new CrossplayApiError("cancelled")),
          ),
        );
      return {
        ...reply([host, guest]),
        authority: { ...authority, locked: true },
      };
    },
  );
  const services = onlineSessionServices(
    { request: request as CrossplayApi["request"] },
    () => "Host",
  );
  const unsubscribe = services.transport.subscribe(() => undefined);
  try {
    await services.transport.request({ kind: "create", rules: "rules" });
    const closed = peers.close.mock.calls.length;
    // The first poll hangs at 5.5s. The lease from creation ends at 12s.
    for (const ms of [5500, 4000, 1500, 1500]) {
      jest.advanceTimersByTime(ms);
      for (let i = 0; i < 8; i++) await Promise.resolve();
    }
    expect(polls).toBe(2);
    expect(services.authority?.()).toBeDefined();
    expect(peers.close).toHaveBeenCalledTimes(closed);
  } finally {
    unsubscribe();
  }
});

async function tick() {
  jest.advanceTimersByTime(250);
  for (let i = 0; i < 16; i++) await Promise.resolve();
}

test.each([
  { label: "fresh join", delay: 0, lease: 12000 },
  { label: "one-second recovery", delay: 0, lease: 12000, recovery: 1000 },
  { label: "slow join", delay: 2500, lease: 12000 },
  { label: "partial guest grant", delay: 2500, lease: 8000 },
  {
    label: "partial guest late IPC success",
    delay: 2500,
    lease: 8000,
    late: "success",
  },
  {
    label: "partial guest late IPC rejection",
    delay: 2500,
    lease: 8000,
    late: "rejection",
  },
  { label: "slow host renewal", delay: 2500, lease: 12000, hosting: true },
  { label: "late IPC success", delay: 2500, lease: 12000, late: "success" },
  { label: "late IPC rejection", delay: 2500, lease: 12000, late: "rejection" },
])(
  "$label preserves the original relay through a stalled poll and retry",
  async ({ delay, lease, hosting, late, recovery = 500 }) => {
    const other = hosting ? guest.id : host.id;
    const initial = hosting ? 5500 : 0;
    const expiry = initial + lease;
    const polls: number[] = [];
    let aborted: number | undefined;
    let finish: (() => void) | undefined;
    const value = reply([host, guest]);
    const request = async (
      operation: string,
      body: unknown,
      options?: CrossplayRequestOptions,
    ) => {
      const state = operation === "room/state";
      if (state) polls.push(performance.now());
      const grant = hosting ? state && polls.length === 1 : !state;
      if (grant && delay)
        await new Promise((resolve) => setTimeout(resolve, delay));
      if (state && polls.length === (hosting ? 2 : 1)) {
        if (late) {
          options?.signal?.addEventListener("abort", () => {
            aborted = performance.now();
          });
          return new Promise((resolve, reject) => {
            finish = () =>
              late === "success"
                ? resolve(reply([host]))
                : reject(new CrossplayApiError("unauthenticated"));
          });
        }
        return crossplayPost(operation, body, {
          signal: options?.signal,
          fetcher: (_url, init) =>
            new Promise<Response>((_, reject) => {
              init?.signal?.addEventListener("abort", () => {
                aborted = performance.now();
                reject(new Error("aborted"));
              });
            }),
        });
      }
      if (state && !grant)
        await new Promise((resolve) => setTimeout(resolve, recovery));
      // The host has renewed by the time the guest retries.
      return {
        lobby: { ...value.lobby, selfId: hosting ? host.id : guest.id },
        authority: {
          ...authority,
          binding: hosting ? "host-device" : "guest-device",
          locked: true,
          leaseRemainingMs: grant ? lease : 12000,
        },
      };
    };
    const services = onlineSessionServices(
      { request: request as CrossplayApi["request"] },
      () => "Player",
    );
    const unsubscribe = services.transport.subscribe(() => undefined);
    const encoder = globalThis.TextEncoder;
    Object.assign(globalThis, { TextEncoder });
    try {
      const opening = services.transport.request(
        hosting
          ? { kind: "create", rules: "rules" }
          : { kind: "join", lobbyId: "invite", rules: "rules" },
      );
      if (!hosting) while (performance.now() < delay) await tick();
      await opening;
      links = [other];
      peers.close.mockClear();
      let renewed = Infinity;
      while (performance.now() < expiry) {
        await tick();
        expect(services.authority?.()?.epoch).toBe(authority.epoch);
        expect(links).toEqual([other]);
        if (peers.update.mock.calls.length === (hosting ? 3 : 2))
          renewed = Math.min(renewed, performance.now());
      }
      expect(renewed).toBeLessThan(expiry);
      expect(aborted).toBeDefined();
      expect(polls).toHaveLength(hosting ? 3 : 2);
      // The failure backoff starts at the soft timeout. The read remains
      // eligible for its final second, but must finish before the retry.
      const stalled = polls[hosting ? 1 : 0];
      expect(aborted).toBe(stalled + 4000);
      expect(polls[polls.length - 1]).toBe(stalled + 4500);
      expect(polls[polls.length - 1]).toBeGreaterThan(Number(aborted));
      expect(polls[0]).toBe(lease === 8000 ? 2500 : 5500);
      const deadline = services.authority?.()?.monotonicDeadline;
      const timers = jest.getTimerCount();
      finish?.();
      await tick();
      expect(services.authority?.()?.monotonicDeadline).toBe(deadline);
      expect(jest.getTimerCount()).toBe(timers);
      expect(peers.close).not.toHaveBeenCalled();
      expect(peers.update).toHaveBeenCalledTimes(hosting ? 3 : 2);
      expect(links).toEqual([other]);
    } finally {
      Object.assign(globalThis, { TextEncoder: encoder });
      unsubscribe();
    }
  },
);

test.each([3100, 3900])(
  "partial guest grants survive steady %i ms reads and recover normal cadence",
  async (latency) => {
    const polls: number[] = [];
    const request = async (operation: string) => {
      const state = operation === "room/state";
      if (state) polls.push(performance.now());
      await new Promise((resolve) =>
        setTimeout(resolve, state ? latency : 2500),
      );
      return {
        lobby: { ...reply([host, guest]).lobby, selfId: guest.id },
        authority: {
          ...authority,
          locked: true,
          binding: "guest-device",
          leaseRemainingMs: polls.length < 3 ? 8000 : 12000,
        },
      };
    };
    const services = onlineSessionServices(
      { request: request as CrossplayApi["request"] },
      () => "Guest",
    );
    const unsubscribe = services.transport.subscribe(() => undefined);
    try {
      const joining = services.transport.request({
        kind: "join",
        lobbyId: "invite",
        rules: "rules",
      });
      while (performance.now() < 2500) await tick();
      await joining;
      links = [host.id];
      peers.close.mockClear();
      while (performance.now() < 24000) {
        jest.advanceTimersByTime(100);
        for (let i = 0; i < 16; i++) await Promise.resolve();
        expect(links).toEqual([host.id]);
        expect(services.authority?.()?.epoch).toBe(authority.epoch);
      }
      expect(peers.close).not.toHaveBeenCalled();
      expect(peers.update.mock.calls.length).toBeGreaterThanOrEqual(5);
      // When another poll is already due Jest runs a zero timer on the next tick.
      expect(polls).toEqual([
        2500,
        2500 + latency,
        2500 + 2 * latency,
        8000 + 2 * latency,
        13500 + 2 * latency,
      ]);
    } finally {
      unsubscribe();
    }
  },
);

test.each(["retry at expiry", "unchanged deadline"])(
  "%s does not extend a partial guest grant",
  async (mode) => {
    const polls: number[] = [];
    const request = async (operation: string) => {
      const state = operation === "room/state";
      if (state) polls.push(performance.now());
      if (state && mode === "retry at expiry" && polls.length === 1)
        return new Promise(() => {});
      const remaining =
        mode === "unchanged deadline"
          ? 8000 - performance.now()
          : state
            ? 12000
            : 8000;
      await new Promise((resolve) => setTimeout(resolve, state ? 1000 : 2500));
      return {
        lobby: { ...reply([host, guest]).lobby, selfId: guest.id },
        authority: {
          ...authority,
          locked: true,
          binding: "guest-device",
          leaseRemainingMs: remaining,
        },
      };
    };
    const services = onlineSessionServices(
      { request: request as CrossplayApi["request"] },
      () => "Guest",
    );
    const unsubscribe = services.transport.subscribe(() => undefined);
    try {
      const joining = services.transport.request({
        kind: "join",
        lobbyId: "invite",
        rules: "rules",
      });
      while (performance.now() < 2500) await tick();
      await joining;
      links = [host.id];
      peers.close.mockClear();
      while (performance.now() < 8000) await tick();
      expect(services.authority?.()).toBeUndefined();
      expect(links).toEqual([]);
      expect(peers.close).toHaveBeenCalled();
      expect(polls).toEqual(
        mode === "retry at expiry" ? [2500, 7000] : [2500, 4000, 5500, 7000],
      );
    } finally {
      unsubscribe();
    }
  },
);

test.each([3100, 3900])(
  "steady %i ms host reads renew repeatedly without closing the relay",
  async (latency) => {
    const polls: number[] = [];
    const request = async (
      operation: string,
      _body: unknown,
      options?: CrossplayRequestOptions,
    ) => {
      if (operation === "room/state") {
        polls.push(performance.now());
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, latency);
          options?.signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(new CrossplayApiError("cancelled"));
          });
        });
      }
      return {
        ...reply([host, guest]),
        authority: { ...authority, locked: true },
      };
    };
    const services = onlineSessionServices(
      { request: request as CrossplayApi["request"] },
      () => "Host",
    );
    const unsubscribe = services.transport.subscribe(() => undefined);
    try {
      await services.transport.request({ kind: "create", rules: "rules" });
      links = [guest.id];
      peers.close.mockClear();
      while (performance.now() < 30000) {
        jest.advanceTimersByTime(100);
        for (let i = 0; i < 16; i++) await Promise.resolve();
        expect(services.authority?.()?.epoch).toBe(authority.epoch);
        expect(links).toEqual([guest.id]);
      }
      expect(peers.close).not.toHaveBeenCalled();
      expect(peers.update.mock.calls.length).toBeGreaterThanOrEqual(5);
      expect(polls[0]).toBe(5500);
      expect(polls).toEqual([5500, 11000, 16500, 22000, 27500]);
    } finally {
      unsubscribe();
    }
  },
);

test.each([
  "at freshness deadline",
  "after leave and rejoin",
  "with rejection after leave and rejoin",
])("a locked read finishing %s cannot replace the live epoch", async (mode) => {
  let release!: () => void;
  const request = async (operation: string) => {
    if (operation === "room/state")
      await new Promise<void>((resolve, reject) => {
        release = mode.startsWith("with rejection")
          ? () => reject(new CrossplayApiError("unauthenticated"))
          : resolve;
      });
    return {
      ...reply([host, guest]),
      authority: {
        ...authority,
        locked: true,
        leaseRemainingMs: 24000,
        epoch: operation === "room/state" ? "obsolete" : authority.epoch,
      },
    };
  };
  const services = onlineSessionServices(
    { request: request as CrossplayApi["request"] },
    () => "Host",
  );
  const unsubscribe = services.transport.subscribe(() => undefined);
  try {
    await services.transport.request({ kind: "create", rules: "rules" });
    expect(services.authority?.()?.monotonicDeadline).toBe(12000);
    jest.advanceTimersByTime(5500);
    if (mode !== "at freshness deadline") {
      await services.transport.request({ kind: "leave" });
      await services.transport.request({ kind: "create", rules: "rules" });
      jest.advanceTimersByTime(3900);
    } else jest.advanceTimersByTime(4000);
    peers.update.mockClear();
    peers.close.mockClear();
    links = [guest.id];
    release();
    for (let i = 0; i < 16; i++) await Promise.resolve();
    expect(services.authority?.()?.epoch).toBe(authority.epoch);
    expect(links).toEqual([guest.id]);
    expect(jest.getTimerCount()).toBe(2); // live lease expiry and next poll
    expect(peers.update).not.toHaveBeenCalled();
    expect(peers.close).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
  }
});

test.each(["wall jump", "stale reply", "wall rollback"])(
  "%s cannot extend authority",
  async (mode) => {
    const room = hostRoom();
    try {
      if (mode === "wall jump") {
        const creating = room.create();
        jest.setSystemTime(Date.now() + 4000);
        await creating;
      } else if (mode === "stale reply") {
        const creating = room.create();
        jest.advanceTimersByTime(4000);
        await creating;
      } else {
        await room.create();
        jest.setSystemTime(Date.now() - 12000);
        jest.advanceTimersByTime(12000);
      }
      expect(peers.update).toHaveBeenCalledTimes(
        mode === "wall rollback" ? 1 : 0,
      );
      await expect(
        room.transport.request({
          kind: "send",
          to: "guest",
          payload: { kind: "browse", browse: {} as never },
        }),
      ).rejects.toBeInstanceOf(PeerDisconnectedError);
      expect(peers.send).not.toHaveBeenCalled();
    } finally {
      room.unsubscribe();
    }
  },
);

test("a slow locked room removal preserves the host lease and remaining relay", async () => {
  const remaining = { id: "remaining", name: "Remaining guest" };
  const request = async (operation: string) => {
    if (operation === "room/remove")
      await new Promise<void>((resolve) => setTimeout(resolve, 7500));
    else if (operation === "room/state")
      await new Promise<void>((resolve) => setTimeout(resolve, 3100));
    return {
      ...reply(
        operation === "room/create"
          ? [host, guest, remaining]
          : [host, remaining],
      ),
      authority: { ...authority, locked: true },
    };
  };
  const services = onlineSessionServices(
    { request: request as CrossplayApi["request"] },
    () => "Host",
  );
  const unsubscribe = services.transport.subscribe(() => undefined);
  try {
    await services.transport.request({ kind: "create", rules: "rules" });
    links = [guest.id, remaining.id];
    while (performance.now() < 5000) await tick();
    const removal = services.transport.request({
      kind: "remove",
      seatId: guest.id,
    });
    while (performance.now() < 12500) await tick();
    await removal;
    expect(services.authority?.()?.epoch).toBe(authority.epoch);
    expect(links).toEqual([remaining.id]);
  } finally {
    unsubscribe();
  }
});

test("a host restart defers scheduled reads until reconnect and honors subsequent revocation", async () => {
  let release!: () => void;
  const operations: string[] = [];
  const request = async (operation: string) => {
    operations.push(operation);
    if (operation === "room/leave")
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    if (operation === "room/state")
      throw new CrossplayApiError("seat_reclaim_required");
    return {
      ...reply([host, guest]),
      authority: { ...authority, locked: true },
    };
  };
  const services = onlineSessionServices(
    { request: request as CrossplayApi["request"] },
    () => "Host",
  );
  const unsubscribe = services.transport.subscribe(() => undefined);
  try {
    await services.transport.request({ kind: "create", rules: "rules" });
    const restart = services.transport.request({ kind: "restart-host" });
    jest.advanceTimersByTime(6000);
    expect(operations).toEqual(["room/create", "room/leave"]);
    release();
    await restart;
    expect(services.authority?.()?.epoch).toBe(authority.epoch);
    jest.advanceTimersByTime(5250);
    expect(operations).toEqual(["room/create", "room/leave", "room/reconnect"]);
    await tick();
    expect(operations).toContain("room/state");
    expect(services.authority?.()).toBeUndefined();
  } finally {
    unsubscribe();
  }
});

test("removing a member closes its relay link before that link is published as connected", async () => {
  const room = hostRoom();
  await room.create();
  // The guest's data channel is negotiating, so status() never reported it.
  links = ["guest"];
  await room.remove(0);
  expect(peers.forget).toHaveBeenCalledWith("guest");
  await expect(
    room.transport.request({
      kind: "send",
      to: "guest",
      payload: { kind: "browse", browse: {} as never },
    }),
  ).rejects.toBeInstanceOf(PeerDisconnectedError);
  expect(peers.send).not.toHaveBeenCalled();
  room.unsubscribe();
});

test("a reply older than the authority window does not tear down relay links", async () => {
  const room = hostRoom();
  await room.create();
  links = ["guest"];
  await room.remove(5_000);
  expect(peers.forget).not.toHaveBeenCalled();
  room.unsubscribe();
});

test.each([
  {
    label: "the same epoch without a head",
    epoch: "epoch",
    head: null,
    retry: true,
  },
  {
    label: "a confirmed checkpoint after an unavailable head read",
    epoch: "epoch",
    head: { epoch: "epoch", digest: "initial", savedAt: 1, revision: 0 },
    retry: false,
    unavailableHeadRead: true,
  },
  {
    label: "a different epoch",
    epoch: "replacement",
    head: null,
    retry: false,
  },
  {
    label: "a different current head",
    epoch: "epoch",
    head: { epoch: "epoch", digest: "other", savedAt: 1, revision: 1 },
    retry: false,
  },
])(
  "an ambiguous initial upload checks the retry against $label",
  async ({ epoch, head, retry, unavailableHeadRead }) => {
    const failed = new CrossplayApiError("unavailable");
    const publish = jest
      .fn()
      .mockRejectedValueOnce(failed)
      .mockResolvedValue({});
    let headReads = 0;
    const request = jest.fn(async (operation: string, body: unknown) => {
      if (operation === "save/publish") return publish(body);
      if (
        operation === "room/state" &&
        ++headReads === 1 &&
        unavailableHeadRead
      )
        throw failed;
      const room = reply([host, guest]);
      return operation === "room/state"
        ? {
            ...room,
            authority: {
              ...authority,
              epoch,
              head,
              locked: true,
              hostLeaseOpen: true,
            },
          }
        : room;
    });
    const services = onlineSessionServices(
      { request: request as CrossplayApi["request"] },
      () => "Host",
    );
    const unsubscribe = services.transport.subscribe(() => undefined);
    try {
      await services.transport.request({ kind: "create", rules: "rules" });
      const start = services.checkpoints.write(
        { epoch: "epoch", spec: COOP_TEST_SPEC } as World,
        undefined,
        false,
        () => true,
      );
      const result = await start.catch((error: unknown) => error);
      expect(result).toBe(retry || unavailableHeadRead ? undefined : failed);
      expect(headReads).toBe(unavailableHeadRead ? 2 : 1);
      expect(publish).toHaveBeenCalledTimes(retry ? 2 : 1);
      const payloads = new Set(publish.mock.calls.map(([payload]) => payload));
      expect(payloads.size).toBe(1);
    } finally {
      unsubscribe();
    }
  },
);
