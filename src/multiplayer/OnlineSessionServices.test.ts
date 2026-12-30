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
  // Jest's fake clock makes timeOrigin a function, which would turn the lease
  // deadlines into strings.
  Object.defineProperty(performance, "timeOrigin", {
    value: 0,
    configurable: true,
  });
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
